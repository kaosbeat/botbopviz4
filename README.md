# live visualisation for botbob + 4TET

botbop viz is a system for live visualisation of live coded music and a live score on top.
The score is generated out of the live coded data outside this project, this project is just viualising the data.


## config

for now three distinct groups, the groups here are an initial configuration, a config tab or page makes this adaptable to whatever situatioon occurs, other channels, other instruments, different combinations. the system needds to be flexible
1 DRUMS > midi channels 1-4 are drum data
2 Melody > 10-114 are melodic data. Some expressive CC data is also send (CH10 CC2 and ch11 CC2)
3 midi channels 5-8 are used for visualising a score. Not with musical notes, but in different timebased creative visualisatuons

extra midi controller groups to allow playing with the viz
4

# viz
the main componennts are midi visualisers. some groups that might share some architetcural components are:
- particle systems (every note = new particle with decay time etc, parameters in teh config page, and dynamic with midi controller)
- fixed shapes that change size/position etc
- 3D shapes, generated on the fly
- time based visualisation (maybe particles) that are drawn in a space and can be scrolled in/out, like a score
all in all flexible componennts that we will define piece by piece, details to be added in this file as they are developed


# time component

a record button allows recording data, a playback button allows playing the data back. We can then dysnamically still use the midicontroller to change the visualisation. This is the score


# manual

## requirements

- node 20+ and npm
- a chromium-based browser (chrome/edge) for the Web MIDI API; firefox shows a "not available" status but the app keeps running
- for ableton link sync: g++, python3 and a C toolchain (the `abletonlink` native bindings compile at install; if they fail, everything except link sync still works)

## install + run

```
npm install
npm run dev        # viz app on http://localhost:5173
```

`npm run build` produces a static bundle in `dist/`, `npm run preview` serves it.

## ableton link clock sync

browsers cannot join a Link session directly (Link uses UDP multicast), so a small local bridge process relays it:

```
npm run bridge     # ws://localhost:8421 by default
```

- run the bridge on the same machine (or LAN) as Ableton Live or any Link-enabled app; it joins the session automatically and broadcasts tempo/beat/phase/transport to the browser at 20 Hz
- options: `npm run bridge -- --port 8421 --bpm 120 --quantum 4`
- the viz overlay shows link status, a beat pulse, bpm, bar position and peer count; layers receive `link.tempo`, `link.playing`, `link.peers`, `link.connected` through the global store
- if the bridge is not running, the app retries every 3 s and never crashes
- disable with `link.enabled: false` in the global config (config page)

## midi devices

- grant MIDI permission when the browser asks; detected inputs are listed in the overlay
- assign each input a role: `music` (note/CC data drives the visuals and the score) or `controller` (drives viz parameters, stays live during playback); unassigned inputs are ignored
- assignments persist in localStorage; hot-plugged devices are picked up automatically

## score (record / playback)

- `record` captures all music-input events with timestamps (disabled while playing)
- `play` replays the buffer through the same pipeline as live input; `stop` ends playback early
- `export` downloads the buffer as `botbop-score-<date>.json`; `import` restores one (validated, malformed files are rejected)

## config: setup + visualizers tabs

the app is a single page with three tabs: `viz`, `setup` and `visualizers` — no separate config page, no page requests. changes apply live (the scene rebuilds instantly; the score buffer and MIDI connections survive).

**setup tab** — the system: channel groups — each group is one row with a **name**, a **MIDI device** dropdown (detected inputs; binding a device restricts the group to that device — the same device can feed **several groups**, e.g. different channels of one interface) and **16 channel toggles** (e.g. "drums" = device + channels 1–4). inputs not bound to a group get an **unassigned/controller** dropdown (controllers drive the visuals and their CCs can be midi-learned). plus Ableton Link (enable + bridge url). edits persist to localStorage and override the bundled `config/setup.json` defaults.

**visualizers tab** — the scene: add visualizers, each picking a layer type (`drums`, `melody`, `score`, `drumcube`, `particles`), a source group from setup, a preset (for preset-driven layers) and a colour; per-channel model assignments ("visuals") and the full preset editor (save/delete/download/import, multiple presets per track) live here too. the scene background is set here.

### viz models

per channel you can assign a viz model with parameters: in the visualizers tab, open an entry's `visuals` editor, `add channel viz`, choose the subtype (e.g. `score` → `cube`) and set params (e.g. `color`, default blue `#33aaff`, plus `size`). assigned channels render the model; channels without an assignment keep the layer default. available subtypes and their default params are defined in `src/viz/models.js` — add new entries there to extend the system.

### drumcube + presets

`drumcube` is a multichannel drum visualiser: one cube driven by several drum channels at once. set a visualizer entry's `layer` to `drumcube` (the preset editor's "apply preset to visualizer" does this) and reference a preset. the cube's **position is normalized**: each axis runs -1..1 (0 = center, -1/+1 = screen edges, z = depth) and the world position is `position × scale`. it has four params, each with its own trigger (channel — a dropdown listing the entry's source-group channels, defaulting to the first — plus note; leave the note blank to trigger on *any* note of that channel), attack/release envelope and velocity scaling. the bundled `default` preset maps one param per drum channel:

1. **size** — any note on ch1 scales the cube (envelope attack/release, `hitScale` = how much)
2. **rotation** — any note on ch2 rotates the cube; mode `spring` bounces back (decay/freq configurable) or `stay` keeps accumulating the rotation; axis or random axis
3. **noise** — any note on ch3 displaces one vertex randomly (`scale`); it returns to the origin or stays at the new location; the displacement follows the cube's scale/rotation
4. **shake** — any note on ch4: multi-effect — positional jitter (`amount`, `freq`), additive ghost copies as a blur (`ghosts`, `ghostOpacity`), and a hue color-shift (`colorShift`)

triggers are per param: set the **channel** dropdown (populated from the selected visualizer's source group) and optionally a specific `note` (blank = any) in the preset editor to re-map them.

**midi learn:** most sliders (attack, release, hit scale, amounts, cube size/position/spin, particle rate/speed/life/spread, tunnel reactivity/radius…) have a `learn` button. pick the visualizer entry in the preset editor's "for" dropdown, press `learn`, then send a CC on your **controller** device — the CC (0-127) is bound to that parameter and maps onto its range live (exponential curve for time/size/rate params, linear for bipolar/spatial ones). the binding shows on the button (`cc 7·7`), `×` removes it; **save** the preset (bundled ones are read-only) — saving while an entry is selected applies it to that entry immediately. presets are JSON: `save` (localStorage), `download`/`import` files, multiple presets per track, switch via the preset dropdown.

### melody particles

a particle generator for melody sources: set a visualizer entry's `layer` to `particles` (the preset editor's "apply preset to visualizer" does this) and pick a preset. while notes are held, particles are spewed from a **position** — note pitch maps along the emitter `axis` inside the `bounds` cube around `center` (`noteMin`/`noteMax`). velocity scales rate, speed, size and life.

the preset's **base shapes** are the types of particle you can add, picked by `weight` when particles spawn:

- `dot` — point sprite (`size`)
- `line` — a sequence of lines in 3D (`segments`), `angles: orthogonal` (right angles only) or `free` (any angle), generated deterministically by `seed`, always within a cube
- `parallels` — a set of `count` parallel lines
- `plane` — a quad

every non-dot type has a `scale` and an `orientation`: `strict` (axis-aligned) or `free` (tilted by `rotation` degrees). shared particle params: pool `max`, `speed`, `rate`/s, `life`, `spread`, gravity, color, fade, additive glow, per-parameter velocity scales (rate/speed/size/life) and a CC2 hue shift (the expressive CC from ch10/11). the original dot-based melody viz stays available as `layer: "melody"`.

### score tunnel

the `tunnel` layer turns the score channels (5–8 by default) into a **timeline you fly through**: set a visualizer entry's `layer` to `tunnel`. the timeline is a **beat grid locked to Ableton Link**: a ring spawns at the mouth of the tunnel as each beat starts, then flows back into the mist at the constant `speed` — so the **spacing between rings is speed × beat duration**, and every `beatsPerBar`-th beat (the downbeat) gets a **brighter, larger bar ring — so you can see the measures** as 1-2-3-4. because each ring's spacing is frozen when it spawns, a **tempo change shows up as a spacing seam**: faster tempo → the next rings sit closer together, slower → further apart, and looking back you see the old spacing where the old tempo was — the tunnel records what happened. without Link (or while stopped) a virtual clock free-runs at the last known tempo (120 bpm default). notes land on the ring of the beat they sounded in and write into the timeline:

- each channel has a lane on the tunnel ring; a note places a **node** on its lane, and pitch weaves the node around the lane (`pitchMin`/`pitchMax`/`pitchSpread`)
- a channel's nodes are **connected to the previous node by a line** — the line's brightness reacts to note velocity, and to audio level when an audio input is assigned (see below)
- every note also adds a **shape whose length equals the note's duration** (`speed` = depth units per second); held notes extend live until note-off
- nodes recede and dissolve in the mist; old beats are pruned automatically

the **camera** buttons (viz overlay) pick the view: `tunnel` (inside the tunnel), `score` — a **fixed side view** from outside the tunnel, looking straight at its axis so the measures read like a score — `travel` (an animated view that flies between the two while zooming in and out, centered on the drumcube's position; period/zoom configurable in the visualizers tab), plus two free-navigation modes: `orbit` (blender-style — left-drag orbits, right-drag pans, wheel zooms) and `fly` (quake-style — click the scene to capture the mouse, WASD to move, space/C up/down, shift to boost, esc to release). the choice persists; orbit/fly navigation itself is session-only. per-channel node styles (wireframe/solid + color/size) use the same visuals assignment system as the other layers. all tunnel params live in the `tunnel` preset (**speed** — the flow in world units per second, which sets the ring spacing at the current tempo: spacing = speed × 60/bpm — plus beats per bar, radius, fog, pitch weave, node size, reactivity) — editable in the preset editor, one preset per track.

### audio reactivity

the `audio-bridge` app (`npm run audio-bridge`) is a separate node process that captures audio streams — attach streams to it with pipewire/wireplumber/qpwgraph on linux as you see fit. it has a **configurable number of inputs**; each input captures a stream (backend auto-detected: ffmpeg → parec → pw-record, or set a custom `command`), optionally **filters a frequency band** (`minHz`/`maxHz`, Hann-windowed FFT) and applies a `gain`, then sends its **RMS over websocket** (`ws://localhost:8422`) at 20 Hz.

the bridge is configured entirely from the **setup tab → audio bridge** section: bridge url, sample rate, and the input list (name, source, band filter, gain — add/remove as many as you need). each input row shows a live **VU meter** so you can see audio data arriving at a glance. changes are pushed **live** to a running bridge — the bridge **diffs** configs, so unchanged captures keep running (band/gain tweaks even apply without a restart) and only changed/removed inputs restart; editing setup never spawns extra capture devices. captures are killed as whole process groups, pids are recorded, and leftovers are cleaned automatically: at every startup the bridge **reaps orphans of previous runs** and **sweeps stale unmarked capture processes** matching its ffmpeg/parec/pw-record signatures — so no stray capture devices pile up in your pipewire graph, even after crashes or upgrades from an older bridge. `download audio.json` saves the config as the bridge's startup file (`config/audio.json`, used with `--config`).

in the **visualizers tab**, visualizer entries that have audio parameters get an `audio` editor: add a mapping — pick the configured **input**, the **parameter** it should drive, and an **amount**. the input's RMS (× amount) then multiplies the parameter live by `(1 + rms × amount × 2)`. available parameters per layer: drumcube **cube size**, tunnel **reactivity** (node/line/note response), particles **emission rate** and **speed**, melody **note size**, drums **blip fade**. the parameter registry lives in `src/core/audio-params.js` — add entries there to expose more knobs. with no mapping selected everything stays MIDI-driven; with no bridge running the app keeps working (status shows reconnecting).




