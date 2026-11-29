# Musical structure and time slices

[Music creation index](README.md) · [Music theory and sound design](music-theory-and-sound-design.md) · [Compositional development](compositional-development.md) · [Musical quality and expectation](musical-quality-and-expectation.md) · [Incremental composition and analysis](incremental-composition-and-analysis.md)

**Purpose:** A theoretical model of what a piece of music consists of, based on the discussion of 2026-11-29. It is an analytical framework for composition and understanding music, not an engine specification, mandatory arrangement template, measured result or listener-validated experiment.

Music can be understood as a multidimensional structure evolving through time. Its **vertical dimension** describes simultaneous relationships between sounds; its **horizontal dimension** describes relationships between sounds over time. Neither alone fully describes music.

## 1. Vertical dissection

Imagine a multitrack score or arrangement cut across all voices at the same time. A vertical slice contains every active musical layer within the selected time interval, including silence, sustained notes, overlapping attacks, tails and continuous modulation.

```text
                         Time →
                         | slice |
Melody        ──●───●────|──●────|───●──
Countermelody ─────●─────|────●──|──────
Harmony       ═══════════|═══════|══════
Bass          ●─────●────|●──────|●─────
Percussion    ●·●·●·●·●·|●·●·●·|●·●·●·
Atmosphere    ~~~~~~~~~~~|~~~~~~~|~~~~~~
                         |       |
```

A slice can be described along several interacting dimensions:

| Dimension | What it describes |
| --- | --- |
| Harmony | Relationships between simultaneous pitches |
| Melody | Foreground musical ideas and their current state |
| Countermelody | Secondary musical ideas |
| Bass | Low-register musical foundation |
| Rhythm | Distribution of musical events within the window and its context |
| Timbre | Character and colour of sounds |
| Texture | Interaction and density of layers |
| Dynamics | Loudness and intensity |
| Articulation | How sounds are played |
| Space | Depth, stereo position and reverberation |
| Tension | Stability, dissonance and expectation in context |

These dimensions are not necessarily separate tracks or instruments. A single instrument may perform several functions, and one function may involve several voices. A single instantaneous sample cannot establish melody, rhythm, timbre or expectation by itself.

## 2. Choose a scale of slicing

Music has a hierarchy of timescales, analogous to letters, words, sentences and paragraphs in language. Do not select one universal slice size.

| Scale | Illustrative duration | What becomes visible |
| --- | --- | --- |
| Complete composition | Minutes or longer | Overall form, emotional journey and development |
| Section | Often 16–64 bars | Introduction, development, climax, breakdown, resolution or other structural functions |
| Phrase | Often 2–8 bars | Musical thoughts, questions, answers and direction |
| Measure | One bar | Harmonic movement, rhythmic patterns and accents |
| Beat and subdivision | Fractions of a second to seconds | Pulse, groove and timing relationships |
| Sound event or gesture | Variable | Notes, drum hits, transitions and articulations |
| Acoustic structure | Milliseconds and longer windows as needed | Waveforms, transients, harmonics and envelopes |

These are examples, not mandatory lengths or a strict nesting rule. Phrases may cross measures, gestures may overlap, and unmetered or drone music may have no meaningful beat grid. A 10 ms acoustic window can reveal some transient or waveform properties but cannot reliably resolve low pitches or establish a melody. An eight-bar slice can expose melodic ideas while abstracting away detailed acoustics.

### How to cut a piece

- Use structural boundaries for sections, phrases, motifs and harmonic changes.
- Use beat-aligned windows for metered rhythm and groove.
- Use event boundaries (onsets, releases, changes of state) for exact score relationships and articulations; preserve overlapping sustained events.
- Use time-based, potentially overlapping analysis windows for continuous textures and acoustic features. Choose window lengths according to the phenomenon being examined.
- Retain each slice's original time, neighboring context and active voices. Analysis boundaries do not imply that audio should be physically cut or restarted; reverb, delay, modulation, phase and sustained sounds can carry across them.

Use these approaches together where meaningful. For instance, investigate a phrase as a whole, its beat-level interactions and the short acoustic windows around a significant accent.

## 3. Functional layers

Divide a piece by musical purpose rather than by instrument names alone.

| Layer | Musical purpose |
| --- | --- |
| Foundation | Establish tonal or other organizing stability |
| Pulse | Establish the perception of time |
| Groove | Create rhythmic movement |
| Harmonic | Establish emotional and tonal context |
| Lead | Communicate the main musical idea |
| Supporting voices | Complement or respond to the lead |
| Textural | Create richness and atmosphere |
| Accent | Emphasize important moments |
| Transitional | Connect different musical ideas |
| Spatial | Create a sense of environment |
| Expressive | Introduce performance variation and expression |

The layers are functional categories, not a required checklist of instruments. Silence and deliberately missing roles may be essential. Spatial and expressive functions may be properties of other layers rather than independent signals.

## 4. Music as a sequence of changing states

Each slice can be characterized by properties such as energy, tension, density, brightness, rhythmic activity, harmonic complexity, predictability, repetition, consonance, roughness, spectral richness and perceived motion.

Illustrative trajectories (qualitative, not measured):

| Property | Intro | Build | Develop | Climax | Release |
| --- | --- | --- | --- | --- | --- |
| Energy | Low | Rising | Medium | High | Falling |
| Tension | Low | Rising | Variable | High | Resolving |
| Density | Sparse | Increasing | Medium | Dense | Sparse |

These properties can evolve independently. Tension can increase while loudness decreases. An arrangement can become more intense while becoming less dense. The meaning of an observed state depends on genre, musical intent and what the listener has heard so far.

## 5. Relationships between slices

Music is not merely a collection of good-sounding slices. Their relationships give them direction and meaning.

| Relationship | Purpose |
| --- | --- |
| Repetition | Establish familiarity |
| Variation | Maintain interest |
| Contrast | Introduce change |
| Development | Expand existing ideas |
| Anticipation | Create expectations |
| Resolution | Satisfy expectations |
| Interruption | Break expectations |
| Call and response | Create musical dialogue |
| Continuity | Maintain coherence |
| Transformation | Gradually change an existing idea |

A pleasant vertical slice repeated indefinitely may become boring, or may serve an intentionally static or meditative piece. A dissonant slice may be compelling because of its preparation and resolution. A series of individually successful slices does not necessarily form a successful composition.

## 6. Five interconnected systems

```text
                      FORM
                       |
                 MUSICAL IDEAS
                   /        \
      VERTICAL STRUCTURE   HORIZONTAL STRUCTURE
                   \        /
              PERFORMANCE AND EXPRESSION
                       |
               ACOUSTIC REALIZATION
```

- **Form:** overall structure and emotional direction.
- **Musical ideas:** themes, motifs, patterns and their development.
- **Vertical and horizontal structure:** simultaneous and temporal relationships, respectively.
- **Performance and expression:** timing, articulation, dynamics and variation.
- **Acoustic realization:** timbre, synthesis, instruments, effects and space.

This model can describe classical music, ambient drones, jazz, techno and experimental electronic music without requiring all genres to share the same organization.

## 7. Implications for composition and analysis in Orbit 2

Use the model as a conceptual lens alongside the existing [incremental workflow](incremental-composition-and-analysis.md), [composition validation gates](musical-composition-validation.md) and [compositional development guide](compositional-development.md).

A score or patch can reveal structural information such as note durations, known event overlap, planned roles, repeated motifs, routing and scheduled changes when those facts are available. Actual acoustic properties require audio samples; listener experience requires listening evidence. Do not assume that a scheduled event is audible, that a parameter value proves perceived loudness, or that a successful local analysis proves whole-piece quality. This theoretical model does not introduce a new analyzer, patch format, rendering capability or required workflow.

**Conclusion:** Music consists of sounds, relationships between sounds, and relationships between those relationships at different scales of time. The sounds are the lowest-level building blocks; their organization and evolution make them a composition.
