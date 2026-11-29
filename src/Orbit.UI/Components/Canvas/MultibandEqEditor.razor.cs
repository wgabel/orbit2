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
using Orbit.Presentation.Parameters;

namespace Orbit.UI.Components.Canvas;

/// <summary>Configured EQ response and selected-band editing. No capture lease or DSP ownership.</summary>
public partial class MultibandEqEditor : IAsyncDisposable
{
    [Inject] private IProcessorResponseAnalyzer Analyzer { get; set; } = default!;
    [Inject] private IJSRuntime JavaScript { get; set; } = default!;
    [Parameter, EditorRequired] public GraphNodeSnapshot Node { get; set; } = default!;
    [Parameter] public Guid GraphId { get; set; }
    [Parameter] public int? SampleRate { get; set; }
    [Parameter] public EventCallback<SetMultibandEqBandCommand> OnBandEdit { get; set; }
    [Parameter] public EventCallback<ParameterEditRequest> OnParameterEdit { get; set; }
    [Parameter] public EventCallback<Guid> OnParameterGestureEnded { get; set; }
    [Parameter] public IReadOnlyDictionary<ParameterAddress, ParameterRange?> ModulationRanges { get; set; } = new Dictionary<ParameterAddress, ParameterRange?>();
    [Parameter] public IReadOnlyDictionary<ParameterAddress, double> EffectiveValues { get; set; } = new Dictionary<ParameterAddress, double>();
    [Parameter] public IReadOnlyList<MacroOwnership> MacroOwnerships { get; set; } = [];

    private sealed record Band(int Number, double Enabled, double Frequency, double Gain, double Q);
    private static readonly int[] DbTicks = [18, 9, 0, -9, -18];
    private Band[] bands = [];
    private int selectedBand;
    private int previousRate;
    private string Curve { get; set; } = "";
    private ElementReference plot;
    private IJSObjectReference? module;
    private IJSObjectReference? controller;
    private DotNetObjectReference<MultibandEqEditor>? receiver;
    private Task? initialization;
    private bool disposed;

    private int Rate => SampleRate ?? ProcessorResponseCapabilities.ReferenceSampleRate;
    private double Maximum => Math.Min(MultibandEqPlotScale.MaximumFrequency, Rate / 2.0);
    private IEnumerable<Band> ActiveBands => bands.Where(band => band.Enabled > 0);
    private int NextBand => bands.FirstOrDefault(band => band.Enabled == 0)?.Number ?? 0;
    private Band? Selected => ActiveBands.FirstOrDefault(band => band.Number == selectedBand);
    private bool PointEditingBlocked => MacroOwnerships.Count != 0;
    private string Status => PointEditingBlocked ? "Point editing unavailable while a macro owns band parameters."
        : NextBand == 0 ? "8 / 8 bands used · select or remove a point."
        : $"{ActiveBands.Count()} / 8 bands · tap to add, drag to move.";
    private IEnumerable<double> FrequencyTicks => new[] { 20.0, 100, 1000, 10000, Maximum }.Where(frequency => frequency <= Maximum).Distinct().Order();

    protected override void OnParametersSet()
    {
        double Value(int number, string parameter) => Node.Parameters.Single(p => p.Definition.Key == Key(number, parameter)).BaseValue;
        var current = Enumerable.Range(1, MultibandEqProcessor.BandCount).Select(number => new Band(number,
            Value(number, "enabled"), Value(number, "frequency"), Value(number, "gain"), Value(number, "q"))).ToArray();
        if (previousRate != Rate || !bands.SequenceEqual(current))
        {
            bands = current;
            previousRate = Rate;
            var settings = ActiveBands.Select(band => new ProcessorResponseParameters(ProcessorResponseKind.Peaking,
                band.Frequency, band.Q, band.Gain * band.Enabled)).ToArray();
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
                Math.Round(MultibandEqPlotScale.GainAt(y), 2));
        if (!disposed) await InvokeAsync(StateHasChanged);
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
        selectedBand = 0;
        await EditAsync(band, false, band.Frequency, band.Gain);
    }

    private void SelectBand(ChangeEventArgs args)
    {
        if (int.TryParse(args.Value?.ToString(), out var number) && ActiveBands.Any(band => band.Number == number))
            selectedBand = number;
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
        try
        {
            if (initialization is not null) await initialization;
            if (controller is not null)
            {
                try { await controller.InvokeVoidAsync("dispose"); }
                finally { await controller.DisposeAsync(); }
            }
        }
        finally
        {
            receiver?.Dispose();
            if (module is not null) await module.DisposeAsync();
        }
    }
}
