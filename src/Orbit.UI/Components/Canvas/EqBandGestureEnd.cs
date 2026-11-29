namespace Orbit.UI.Components.Canvas;

/// <summary>Finish or roll back only the identified point gesture.</summary>
public sealed record EqBandGestureEnd(Guid GestureId, bool Cancel);
