// Faust's physical modal model of a marimba bar, with audio-rate excitation.
// Frequency (Hz) and excitation are host-provided; strike location is fixed for this prototype.
import("stdfaust.lib");
process(freq, excitation) = excitation : pm.marimbaBarModel(freq, 2, 0.1, 1, 1);
