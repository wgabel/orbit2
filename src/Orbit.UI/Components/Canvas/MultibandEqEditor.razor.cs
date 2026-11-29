using System.Globalization;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Snapshots;
using Orbit.Application.Models;
using Orbit.Application.Services;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Parameters;
using Orbit.Presentation.Canvas;
using Orbit.Presentation.Controls;
using Orbit.Presentation.Parameters;
using Orbit.UI.Components.Analysis;

namespace Orbit.UI.Components.Canvas;

/// <summary>Configured EQ response, selected-band editing and browser-owned spectrum overlays.</summary>
public partial class MultibandEqEditor : IAsyncDisposable
{
    [Inject] private IProcessorResponseAnalyzer Analyzer { get; set; } = default!;
    [Inject] private IJSRuntime JavaScript { get; set; } = default!;
    [Inject] private ISignalAnalysisService SignalAnalysis { get; set; } = default!;
    [Inject] private ScopeBrowserAssets BrowserAssets { get; set; } = default!;
    [Parameter, EditorRequired] public GraphNodeSnapshot Node { get; set; } = default!;
    [Parameter] public Guid PatchId { get; set; }
    [Parameter] public Guid GraphId { get; set; }
    [Parameter] public int? SampleRate { get; set; }
    [Parameter] public EventCallback<SetMultibandEqBandCommand> OnBandEdit { get; set; }
    [Parameter] public Func<Orbit.Application.Graphs.Commands.MoveMultibandEqBandCommand, Guid, Task<bool>>? DispatchEqBandMove { get; set; }
    [Parameter] public EventCallback<EqBandGestureEnd> OnEqGestureEnd { get; set; }
    [Parameter] public EventCallback<ParameterEditRequest> OnParameterEdit { get; set; }
    [Parameter] public EventCallback<Guid> OnParameterGestureEnded { get; set; }
    [Parameter] public IReadOnlyDictionary<ParameterAddress, ParameterRange?> ModulationRanges { get; set; } = new Dictionary<ParameterAddress, ParameterRange?>();
    [Parameter] public IReadOnlyDictionary<ParameterAddress, double> EffectiveValues { get; set; } = new Dictionary<ParameterAddress, double>();
    [Parameter] public IReadOnlyList<MacroOwnership> MacroOwnerships { get; set; } = [];

    private sealed record Band(int Number, double Enabled, double Frequency, double Gain, double Q, MultibandEqMode Mode)
    {
        public bool UsesGain => MultibandEqProcessor.UsesGain(Mode);
        public double PlotGain => UsesGain ? Gain : 0;
    }
    private static readonly (string Key, string Label, string Help)[] BandControls =
    [
        ("frequency", "F", "Frequency: center or cutoff of this filter, in Hz."),
        ("gain", "G", "Gain: boost or cut of the selected frequency region, in dB."),
        ("q", "Q", "Quality factor (Q): controls the filter bandwidth or resonance.")
    ];
    private static readonly int[] DbTicks = [18, 9, 0, -9, -18];
    private static readonly int[] SpectrumTicks = [0, -25, -50, -75, -100];
    private Band[] bands = [];
    private int selectedBand;
    private int previousRate;
    private string Curve { get; set; } = "";
    private ElementReference plot;
    private IJSObjectReference? module;
    private IJSObjectReference? controller;
    private IJSObjectReference? spectrumModule;
    private IJSObjectReference? spectrumView;
    private readonly Guid inputLease = Guid.NewGuid();
    private readonly Guid outputLease = Guid.NewGuid();
    private bool spectrumError;
    private DotNetObjectReference<MultibandEqEditor>? receiver;
    private Task? initialization;
    private bool disposed;
    private sealed record Drag(Guid Id, Band Last, bool Started);
    private Drag? activeDrag;

    private int Rate => SampleRate ?? ProcessorResponseCapabilities.ReferenceSampleRate;
    private double Maximum => Math.Min(MultibandEqPlotScale.MaximumFrequency, Rate / 2.0);
    private IEnumerable<Band> ActiveBands => bands.Where(band => band.Enabled > 0);
    private int NextBand => bands.FirstOrDefault(band => band.Enabled == 0)?.Number ?? 0;
    private Band? Selected => ActiveBands.FirstOrDefault(band => band.Number == selectedBand);
    private bool PointEditingBlocked => MacroOwnerships.Count != 0;
    private IndexedItemSelection BandSelection
    {
        get
        {
            var active = ActiveBands.ToArray();
            var index = Array.FindIndex(active, band => band.Number == selectedBand);
            return new(active.Length, index < 0 ? null : index);
        }
    }
    private string PlotHelp => PointEditingBlocked
        ? "Configured EQ response. Point editing is unavailable while a macro owns band parameters."
        : "Configured EQ gain in dB, clipped at ±18 dB. Add or move bands with the pointer, or use the controls below.";
    private IEnumerable<double> FrequencyTicks => new[] { 20.0, 100, 1000, 10000, Maximum }.Where(frequency => frequency <= Maximum).Distinct().Order();

    protected override void OnParametersSet()
    {
        double Value(int number, string parameter) => Node.Parameters.Single(p => p.Definition.Key == Key(number, parameter)).BaseValue;
        var current = Enumerable.Range(1, MultibandEqProcessor.BandCount).Select(number => new Band(number,
            Value(number, "enabled"), Value(number, "frequency"), Value(number, "gain"), Value(number, "q"),
            (MultibandEqMode)Value(number, "mode"))).ToArray();
        if (previousRate != Rate || !bands.SequenceEqual(current))
        {
            bands = current;
            previousRate = Rate;
            var settings = ActiveBands.Select(band => ProcessorResponseParameters.EqBand(band.Mode,
                band.Frequency, band.Q, band.Gain, band.Enabled)).ToArray();
            Curve = string.Join(" ", Analyzer.CalculateCascade(settings, Rate)
                .Select(point => $"{Number(X(point.Frequency))},{Number(Y(point.Decibels))}"));
        }
        if (Selected is null) selectedBand = ActiveBands.FirstOrDefault()?.Number ?? 0;
    }

    protected override Task OnAfterRenderAsync(bool firstRender) =>
        firstRender ? initialization = InitializeAsync() : Task.CompletedTask;

    private async Task InitializeAsync()
    {
        module = await JavaScript.InvokeAsync<IJSObjectReference>("import", BrowserBuild.ModulePath("canvasDom.js"));
        if (disposed) return;
        receiver = DotNetObjectReference.Create(this);
        controller = await module.InvokeAsync<IJSObjectReference>("mountEqPlot", plot, receiver);
        if (disposed) return;
        try
        {
            spectrumModule = await JavaScript.InvokeAsync<IJSObjectReference>("import", BrowserBuild.ModulePath("eqSpectrumView.js"));
            if (disposed) return;
            spectrumView = await spectrumModule.InvokeAsync<IJSObjectReference>("mountEqSpectrum", plot,
                BrowserAssets.AudioModulePath, receiver, inputLease, outputLease);
        }
        catch (JSException)
        {
            spectrumError = true;
            if (!disposed) StateHasChanged();
        }
    }

    [JSInvokable]
    public SignalObservationBinding ResolveSpectrumBinding(bool output)
    {
        if (disposed) return new(SignalObservationAvailability.Inactive);
        var port = output ? Node.Outputs.Single() : Node.Inputs.Single();
        return SignalAnalysis.Resolve(new SignalObservationAddress(PatchId, GraphId, Node.Id, port.Id, port.Direction));
    }

    [JSInvokable]
    public async Task CommitPointAsync(int number, double x, double y, bool moved,
        double expectedEnabled, double expectedFrequency, double expectedGain)
    {
        if (disposed || PointEditingBlocked || !double.IsFinite(x) || !double.IsFinite(y)) return;
        var band = bands.FirstOrDefault(candidate => candidate.Number == number);
        if (band is null || band.Enabled != expectedEnabled ||
            (expectedEnabled > 0 && (band.Frequency != expectedFrequency || band.Gain != expectedGain))) return;
        selectedBand = number;
        if (moved || band.Enabled == 0)
            await EditAsync(band, true, Math.Round(MultibandEqPlotScale.FrequencyAt(x, Maximum), 2),
                band.UsesGain ? Math.Round(MultibandEqPlotScale.GainAt(y), 2) : band.Gain);
        if (!disposed) await InvokeAsync(StateHasChanged);
    }

    [JSInvokable]
    public async Task<bool> MovePointAsync(Guid gestureId, int number, double x, double y,
        double expectedEnabled, double expectedFrequency, double expectedGain)
    {
        if (disposed || PointEditingBlocked || DispatchEqBandMove is null ||
            !double.IsFinite(x) || !double.IsFinite(y)) return false;
        if (activeDrag is null)
        {
            var band = bands.FirstOrDefault(candidate => candidate.Number == number);
            if (band is null || band.Enabled <= 0 || band.Enabled != expectedEnabled ||
                band.Frequency != expectedFrequency || band.Gain != expectedGain) return false;
            activeDrag = new Drag(gestureId, band, false);
        }
        if (activeDrag is not { } drag || drag.Id != gestureId || drag.Last.Number != number) return false;
        if (bands.FirstOrDefault(band => band.Number == number)?.Mode != drag.Last.Mode) return false;
        var frequency = Math.Round(MultibandEqPlotScale.FrequencyAt(x, Maximum), 2);
        var gain = drag.Last.UsesGain ? Math.Round(MultibandEqPlotScale.GainAt(y), 2) : drag.Last.Gain;
        selectedBand = number;
        if (frequency == drag.Last.Frequency && gain == drag.Last.Gain) return true;
        var command = new MoveMultibandEqBandCommand(GraphId, Node.Id, number, drag.Last.Enabled,
            drag.Last.Frequency, drag.Last.Gain, frequency, gain, drag.Started);
        if (!await DispatchEqBandMove(command, gestureId)) return false;
        // A collapse/dispose may occur while the workspace callback is rendering.
        // Do not resurrect a disposed or cancelled gesture.
        if (disposed || activeDrag?.Id != gestureId)
        {
            await OnEqGestureEnd.InvokeAsync(new EqBandGestureEnd(gestureId, true));
            return false;
        }
        activeDrag = new Drag(gestureId, drag.Last with { Frequency = frequency, Gain = gain }, true);
        await InvokeAsync(StateHasChanged);
        return true;
    }

    [JSInvokable]
    public async Task FinishPointAsync(Guid gestureId, bool cancel)
    {
        if (activeDrag?.Id != gestureId) return;
        activeDrag = null;
        await OnEqGestureEnd.InvokeAsync(new EqBandGestureEnd(gestureId, cancel));
    }

    private Task EditAsync(Band band, bool enabled, double frequency, double gain) =>
        OnBandEdit.InvokeAsync(new SetMultibandEqBandCommand(GraphId, Node.Id, band.Number,
            band.Enabled, band.Frequency, band.Gain, enabled, frequency, gain));

    private async Task AddBandAsync()
    {
        if (PointEditingBlocked || NextBand == 0) return;
        var band = bands.Single(candidate => candidate.Number == NextBand);
        selectedBand = band.Number;
        await EditAsync(band, true, 1000, 0);
    }

    private async Task RemoveBandAsync()
    {
        if (PointEditingBlocked || Selected is not { } band) return;
        // Prefer the next enabled slot, then the previous one; never use frequency order.
        selectedBand = ActiveBands.FirstOrDefault(candidate => candidate.Number > band.Number)?.Number
            ?? ActiveBands.LastOrDefault(candidate => candidate.Number < band.Number)?.Number ?? 0;
        await EditAsync(band, false, band.Frequency, band.Gain);
    }

    private void SelectBand(int index)
    {
        var active = ActiveBands.ToArray();
        if (index >= 0 && index < active.Length) selectedBand = active[index].Number;
    }

    private static string Key(int number, string parameter) => MultibandEqProcessor.BandKey(number, parameter);
    private double X(double frequency) => 300 * MultibandEqPlotScale.FrequencyPosition(frequency, Maximum);
    private static double Y(double gain) => 160 * MultibandEqPlotScale.GainPosition(gain);
    private static string Number(double value) => value.ToString("0.###", CultureInfo.InvariantCulture);
    private static string Exact(double value) => value.ToString("R", CultureInfo.InvariantCulture);
    private static string FrequencyLabel(double frequency) => frequency >= 1000 ? $"{Number(frequency / 1000)}k" : Number(frequency);

    public async ValueTask DisposeAsync()
    {
        disposed = true;
        if (activeDrag is { } drag) await FinishPointAsync(drag.Id, true);
        try
        {
            if (initialization is not null) await initialization;
            if (spectrumView is not null)
            {
                try { await spectrumView.InvokeVoidAsync("dispose"); }
                finally { await spectrumView.DisposeAsync(); }
            }
            if (controller is not null)
            {
                try { await controller.InvokeVoidAsync("dispose"); }
                finally { await controller.DisposeAsync(); }
            }
        }
        finally
        {
            receiver?.Dispose();
            if (spectrumModule is not null) await spectrumModule.DisposeAsync();
            if (module is not null) await module.DisposeAsync();
        }
    }
}
