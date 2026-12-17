# Architecture

Live visualisation of live-coded MIDI (drums, melody, score channels) with a record/playback "score" on top and Ableton Link clock sync. Vite + vanilla JS (ES modules) + three.js. **Single-page app** (`index.html`) with three tabs — `viz` (canvas + live overlay), `setup` (system configuration), `visualizers` (scene composition) — no separate config page, no page requests.

## Structure

```
index.html            single page: tab bar, viz canvas, right overlay (midi status, score, link, camera, scene readout, event debug), setup + visualizers panels
bridge/
  link-bridge.cjs     Node companion: joins the Ableton Link session (native `abletonlink`
                      bindings), rebroadcasts tempo/beat/phase/transport over WebSocket
                      (ws://localhost:8421); `npm run bridge`
   audio-bridge.cjs    Node companion: captures N audio streams (spawns capture commands —
                      ffmpeg/parec/pw-record auto-detected, per-input `command` override),
                      computes per-input RMS (optionally band-filtered, Hann-windowed FFT),
                      broadcasts at 20 Hz over WebSocket (ws://localhost:8422); live-reconfigurable
                      from the browser — config pushes are **diffed**: removed inputs stop, only
                      inputs whose capture command changed restart, unchanged captures keep running
                      (band/gain tweaks apply without restart), so repeated setup edits never
                      respawn devices; captures are spawned detached with a marker env var and
                      killed per process group (SIGTERM → SIGKILL escalation); child pids are
                      recorded in a tmpdir pid file and **reaped at startup** (ownership verified
                      via the marker in /proc/<pid>/environ); at startup it also **sweeps stale
                      unmarked captures** whose cmdline matches our capture signatures
                      (ffmpeg/parec/pw-record + s16le) — leftovers from pre-marker bridge
                      versions; a second instance on the same port exits with a clear error;
                      crashes also shut down; startup config via --config
                      (default config/audio.json); `npm run audio-bridge`
  audio-dsp.cjs       pure DSP for the audio bridge: s16le decoding, time-domain RMS,
                      band-filtered RMS
config/
  setup.json          bundled defaults: channel groups, device bindings, Ableton Link + audio settings
  audio.json          audio bridge startup config (rate + inputs)
  visualizers.json    bundled defaults: scene background, camera, visualizer entries
  presets/
    drumcube-default.json         bundled drumcube preset (read-only; user presets save under new names)
    melody-particles-default.json bundled melody particles preset
    tunnel-default.json           bundled score tunnel preset
src/
  main.js             app orchestrator: tabs, config state, layer build/rebuild, MIDI, score, Link, panel wiring
  core/
    midi.js           Web MIDI: requestMIDIAccess, input enumeration, event parsing;
                      device roles/groups resolved via injected resolver (setup.devices owns bindings);
                      hot-plug via onstatechange
    store.js          global shared data model: per-channel state (last note, velocity,
                      CC values, last-event time) + named viz params; pub/sub for events
                      and params
    config.js         two-tier config: setup (groups/devices/link) + visualizers (background/entries);
                      localStorage persistence; one-shot migration from the legacy flat config;
                      validation helpers
    score.js          record (timestamped event buffer), playback (replay into store),
                      JSON export/import with validation
    clock.js          performance.now-based clock + cancellable scheduling for playback
    link.js           browser client for the Link bridge: WebSocket with auto-reconnect,
                      local beat interpolation between 20 Hz updates, graceful degradation
    audio.js          browser client for the audio bridge: WebSocket with auto-reconnect,
                      latest per-input RMS map, sendConfig for live bridge reconfiguration
    presets.js        preset storage, shared by preset-driven layers: preset types
                      (`drumcube`, `particles`, `tunnel`) each with a bundled default + localStorage
                      presets (namespaced per type, legacy flat storage auto-migrated);
                      deep-merge resolution; per-type validation
    cc-bindings.js    MIDI-learn runtime: `CC_PARAMS` registry (learnable preset paths per
                      preset type with min/max + lin/exp curve), CC→value curve mapping,
                      path application into the live preset, per-layer binding subscription,
                      legacy `param.cc`/`ccRange` migration to bindings, binding validation
    midi-learn.js     learn-mode capture: while active, the next CC from a controller-role
                      device is handed to the requesting UI (preset learn buttons)
  viz/
    renderer.js       three.js scene/camera/resize/render loop; register/unregister/clear layers;
                      camera modes: preset views (tunnel, fixed score side view, animated
                      travel), blender-style orbit (left-drag rotate, right-drag pan, wheel
                      zoom, spherical coords around the last look target) and quake-style fly
                      (pointer-lock mouse look + WASD/space/C, shift boost); all input handled
                      on the canvas/window, mode init from the current camera pose
    layer.js          BaseLayer: subscribes to store events filtered by channel group and
                      optional device bindings; dispose on rebuild
    models.js         per-channel viz model registry (shared with the visualizers panel):
                      subtypes + default params; resolveViz(group, channel)
    drumsLayer.js     placeholder: sphere flash per note-on, fades out
    melodyLayer.js    placeholder: dot per note (size = velocity), CC2 tint hook
    scoreLayer.js     per-channel shapes: resolves the channel's assigned viz model
                      (e.g. score/cube with color/size params) via models.js,
                      falls back to a wireframe box; shapes move with events
    drumcubeLayer.js  multichannel drum cube: one cube driven by several drum channels —
                      size envelope, rotation (spring/stay), vertex noise, shake multi-effect;
                      every param has an A/R envelope, velocity scaling and an optional CC mapping
    particlesLayer.js melody particle generator: particles spew from a *position* while
                      notes are held (pitch → position along the emitter axis inside a
                      bounds cube); velocity scales rate/speed/size/life. The preset's base
                      shapes are particle *types*, picked by weight: dot (point sprite),
                      line (seeded 3D polyline, orthogonal or free angles, inside a cube),
                      parallels (parallel lines), plane (quad); per-type scale + strict/free
                      orientation. Three render paths: points shader (dots), one shared
                      LineSegments buffer (line/parallels templates transformed per particle),
                      InstancedMesh (planes); per-particle fade + CC2 hue shift on all paths.
    tunnelLayer.js   score-as-tunnel timeline: the score channels form a tunnel along -Z;
                      the timeline is a **beat grid locked to Ableton Link** — one ring per
                      beat, bar rings (every `beatsPerBar`, brighter + larger) mark the
                      downbeats so measures are visible; `main.js` publishes a continuous
                      `link.beat` store param every frame (Link-synced while playing, virtual
                      free-run at the last tempo otherwise) and the layer reads it per frame;
                      notes quantize to the nearest beat ring and recede into fog. each
                      channel has a lane on the ring;
                       every note writes a node (pitch weaves the node around the lane angle)
                       and the channel's nodes are connected to the previous node by a line
                       (vertex colours react to velocity). Notes also add a shape whose length
                       equals the note duration (× the derived flow speed); held notes extend
                       live. Rings use a **spawn model**: a ring spawns at the mouth
                       (zNear) when its beat starts and then flows back at the constant
                       `speed`; its gap to the previous ring is frozen at spawn time
                       (speed × 60/tempo in effect), so a tempo change leaves a visible
                       spacing seam in the already-drawn timeline. Missed beats (stalls)
                       stack at the current gap; rings are culled beyond the fog.
                       Camera modes (`tunnel`, fixed `score` side view, `travel`, `orbit`,
                       `fly`) are chosen from overlay buttons and persisted in the visualizers
                       config; fog is enabled while a tunnel entry exists. Per-channel node
                       style (wire/solid + color/size) comes from the visuals assignment system.
    controls.js       controller input -> store params (example: CC1 master.intensity,
                      CC2 melody.glow)
  ui/
    dom.js            tiny DOM builder helpers shared by the panels
    midiPanel.js      read-only MIDI input list with bindings (management lives in the setup tab)
    setup.js          setup tab panel: channel groups (name + MIDI device dropdown + 16 channel
                      toggles), controller device assignment, Ableton Link + audio bridge
    visualizers.js    visualizers tab panel: scene entries (layer/source/preset/color),
                      per-entry per-channel model assignments, preset editor (entry context,
                      channel dropdowns from the source group, sliders + MIDI-learn buttons)
                      + preset management
```

## Two-tier config model

**Setup tier** (`config/setup.json` → localStorage `botbop.setup`) describes the *inputs*:
- `groups`: named MIDI channel groups, e.g. `{ id: "drums", channels: [1,2,3,4] }` (channels may be empty mid-edit). The setup tab edits each group as one row: **name**, **MIDI device** (dropdown of detected inputs — binds the device to the group) and **16 channel toggles**. Renaming a group rebinds its device; removing a group unbinds it.
- `devices`: bindings per detected MIDI input — `{ inputId, name, role: "music"|"controller", group }`. Bindings are per (input, group) pair: **one device can feed several groups** (same or different channels) by having one music entry per group; a group's dropdown replaces only that group's binding. A music device bound to a group restricts that group's data to that device; a group without device bindings accepts any music device on its channels. Controllers feed `controls.js` and MIDI-learn capture (their CCs bind to preset params); the setup tab lists unbound inputs with an unassigned/controller dropdown.
- `link`: `{ enabled, url }` for the Ableton Link bridge.

**Visualizers tier** (`config/visualizers.json` → localStorage `botbop.visualizers`) describes the *scene*:
- `background`: scene colour.
- `entries`: visualizer entries — `{ id, layer, source, color, preset, visuals }`. `layer` picks the viz type (`drums`, `melody`, `score`, `drumcube`, `particles`); `source` references a setup group (channels + device filtering come from it); `preset` references a preset for preset-driven layers; `visuals` holds per-channel model assignments (see below).

At runtime `main.js` resolves each entry against the setup tier; config persists are **diffed** — layers are only torn down and rebuilt when the visualizer *entries* (or setup *groups/devices*) actually change, so camera, background, audio and link tweaks never wipe accumulated viz state (live, no reload). The score buffer, MIDI and Link connections survive rebuilds. The viz tab's scene readout lists `entry → layer · preset · channels`.

**Migration:** on first load, legacy data (`botbop.config` flat groups + `botbop.deviceRoles`) is migrated once into the two tiers (`botbop.migrated.v2` flag): legacy groups split into setup groups + visualizer entries, legacy role assignments become device bindings without a group.

**Persistence trade-off:** the Vite dev server cannot write files without a plugin, so config edits persist to **localStorage** and the panels offer **JSON download** of presets and the audio config. Bundled `config/*.json` are the defaults; loading prefers stored config (deep-merged) over bundled defaults.

**Camera:** `visualizers.camera` = `{ view: 'tunnel'|'score'|'travel'|'orbit'|'fly', travelPeriod, travelZoom }` (a legacy string value migrates to `{view}`). All preset views are relative to a camera **center**, which follows the drumcube entry's preset cube position (`cube.position × cube.scale`, origin when no drumcube). `score` is a **fixed side view** from +X at mid tunnel depth, looking straight at the tunnel axis so measures read like a score. `travel` animates in the render loop: the camera ping-pongs between the tunnel and score viewpoints while a slower sinusoid dollies in/out (zoom), always looking at the center. `orbit` and `fly` are free-navigation modes (state lives in the renderer, initialized from the current camera pose; the mode choice persists, the navigation itself is session-only): **orbit** — left-drag rotates around the last look target, right-drag pans, wheel zooms (spherical coords, phi clamped); **fly** — click the canvas for pointer-lock mouse look, WASD moves relative to yaw, space/C up/down, shift ×3 boost (keys ignored while typing in form fields). The overlay has a five-button row (`#cam-buttons`) with a per-mode hint; the visualizers tab has view/period/zoom fields — both apply live without rebuilding layers.

## Data flow

1. `midi.js` parses Web MIDI messages into `{ type, channel (1-indexed), data, t, inputId, inputName, role, group }`. `role`/`group` come from the setup device bindings (injected resolver):
   - `music` inputs → `store.applyEvent()` + appended to the score buffer when recording.
   - `controller` inputs → `controls.js` updates named params, and events are also applied to the store (preset CC mappings); never recorded into the score.
   - unassigned inputs are ignored.
2. Layers filter store events by their entry's channels **and** (when the source group has device bindings) by bound device input ids; events without an input id (legacy/imported scores) pass.
3. Playback replays recorded events directly into the store (same pipeline as live input); controller input stays live during playback. Recording is disallowed while playing and vice versa.
4. `renderer.js` runs a rAF loop; each layer reads store state / reacts to events. Layers are per visualizer entry, sharing the global store, so e.g. ch1 data could later drive ch2 colors.

## Per-channel viz model assignments

An entry may carry a `visuals` array — one entry per channel: `{ channel, type, subtype, params }` (e.g. `{ "channel": 5, "type": "score", "subtype": "cube", "params": { "color": "#33aaff", "size": 0.6 } }`). `type` must match the entry's `layer`; `subtype` must exist in `src/viz/models.js`. Resolved per channel at layer construction; unknown subtypes/channels fall back to the layer default. The visualizers tab renders a structured editor per entry ("visuals" toggle → add channel viz, subtype select, param key/value editor with colour swatches).

## Preset-driven layers

Entries with `layer: "drumcube"`, `layer: "particles"` or `layer: "tunnel"` reference a preset by name via `preset: "<name>"` (all fall back to their bundled `default`). Preset types are keyed by layer name (`PRESET_TYPES` in `src/core/presets.js`); storage is namespaced per type in localStorage (`botbop.presets`), bundled `default`s are read-only, and presets validate per type on save/import. The visualizers tab has a **"for" entry selector** (picking an entry loads its layer + preset and makes channel dropdowns list that entry's source-group channels, defaulting to the first), a type selector, a structured editor per type, save/delete/download/import, and "apply preset to visualizer". Saving while an entry is selected applies the saved preset to that entry immediately.

**MIDI learn:** learnable preset paths are declared per type in the `CC_PARAMS` registry (`src/core/cc-bindings.js`) with a label and a CC curve (`min`/`max`, `lin` or `exp` — exponential for perceptual ranges like attack/release/rate/size, linear for bipolar/spatial ones). Pressing **learn** next to a slider arms capture (`src/core/midi-learn.js`); the next CC from a *controller-role* device is stored as a `ccBindings` entry `{ path, channel, number, curve }` in the preset draft. At runtime each preset layer subscribes to unfiltered store CC events and writes `curveMap(cc, curve)` into the live preset via `setPresetPath` (drumcube/particles read preset refs live; tunnel re-syncs instance fields in `syncPreset`). Legacy `params.X.cc`/`ccRange` fields migrate to bindings on resolution. Learnable: drumcube cube size/pos x/y/z/spin + every param's attack/release/amount/hitScale/noise scale/shake freq; particles rate/speed/life/spread/gravity y/hue shift/emitter bounds; tunnel reactivity/radius/note thickness/pitch spread.

- **Drumcube preset:** `cube` (size 0.1-5, color, **normalized position** — each axis -1..1 where 0 is center, -1/+1 are screen edges and z is depth; world position = `position × scale` (default 4), `scale`, idle spin, wireframe) + four params — `size` (trigger → A/R envelope scales the cube by `hitScale` -5..5), `rotation` (`mode: "spring"` bounces back with `springDecay`/`springFreq`, `mode: "stay"` accumulates and holds; axis or random axis), `noise` (trigger → random displacement of one vertex by `scale`; `returnToOrigin` decays back or the offset stays), `shake` (trigger → positional jitter at `freq`, additive ghost copies as blur, hue `colorShift`). Every param: `trigger {channel, note|null=any note}` (channel picked from the entry's source-group channels), `attack`/`release` (sliders 0.01-4, exponential CC curves), `useVelocity`. Bundled `default`: ch1 any note → size, ch2 → rotation, ch3 → noise, ch4 → shake. Cube position axes are additionally audio-mappable (`posx`/`posy`/`posz` audio params add RMS×amount to the normalized position).
- **Melody particles preset:** `emitter` (`center`, `bounds`, `axis` — emission is position-only: pitch maps along the axis inside the bounds cube) + `types[]` (base shapes = particle types picked by `weight`: `dot` with `size`; `line` with `angles orthogonal|free`, `segments`, `seed`; `parallels` with `count`; `plane`; non-dot types carry `scale` + `orientation strict|free` + `rotation` degrees) + `particles` (max, speed, rate, life, spread, gravity, color, fade, additive, velocity scales, `cc2HueShift`) + `mapping` (`noteMin`/`noteMax`). Old shape-based (v1) presets deep-merge into v2: legacy emitter fields are ignored and the bundled types apply. The dot-based `melody` layer remains available.
- **Tunnel preset:** `tunnel` — `beatsPerBar` (1-16, default 4: bar rings mark downbeats), **`speed`** (constant flow in world units per second; ring spacing = speed × 60/tempo, frozen per ring at spawn time so tempo changes leave visible spacing seams; sustained-note bars also flow at this speed), `radius`, `zNear`, `fogNear`/`fogFar` (the mist), `pitchMin`/`pitchMax`/`pitchSpread` (pitch → node angle weave), `nodeSize`, `noteThickness`, `ringColor`, `reactivity` (velocity → node size/line brightness/note intensity). Rings are pooled (160) with notes/lines pooled (≤640) — extreme settings degrade gracefully (extra rings/nodes skipped). The legacy `segmentTime`/`measureSize` fields are ignored. `speed` is CC-learnable (flow control).

## Audio reactivity (audio bridge)

MIDI devices send performance data, not sound — real audio reactivity goes through a separate capture app (`bridge/audio-bridge.cjs`, `npm run audio-bridge`):

```
audio streams (pipewire/wireplumber/qpwgraph-attached)
        → audio-bridge.cjs (N inputs, spawn capture commands: ffmpeg/parec/pw-record)
        → per-input RMS (full-band or Hann-windowed FFT band filter, gain)
        → ws://localhost:8422 @ 20 Hz  →  src/core/audio.js  →  layers via audioParams getters
```

- **Config lives in the setup tab** (`setup.audio`: bridge url, sample rate, inputs). Each input: `name`, `source` (capture source name; empty = default), optional `command` override (template with `{source}`/`{rate}`), `minHz`/`maxHz` band filter, `gain`. Config is pushed **live** to a running bridge over WebSocket (`{type:'config', rate, inputs}` → diffed: unchanged captures keep running, only changed/removed inputs are restarted/stopped); `download audio.json` exports the startup config for the bridge's `--config` (default `config/audio.json`).
- **Protocol:** bridge broadcasts `{type:'audio', inputs:[{name, rms}], t}` at 20 Hz and `{type:'audio-config', ...}` on connect/config change.
- **Viz side:** each visualizer entry can map audio inputs to layer parameters: `entry.audio: { mappings: [{ input, param, amount }] }`, edited in the entry's `audio` editor (visualizers tab). Parameters are declared per layer in `src/core/audio-params.js` — drumcube `size`, tunnel `reactivity`, particles `rate` + `speed`, melody `size`, drums `fade`; each mapping multiplies the parameter by `(1 + rms × amount × 2)` live. `main.js` resolves mappings into per-param getters passed to layers as `audioParams`; legacy `{input, amount}` entries migrate to a mapping on the layer's first param. Layers without mappings simply don't react to audio.
- **VU meters:** the setup tab shows a live RMS bar + value per configured audio input (polled from the audio client at 20 Hz) so audio arrival is visible while configuring.
- Capture backends are auto-detected (`ffmpeg` → `parec` → `pw-record`); with `pw-record` there is no CLI source selection — attach streams via qpwgraph/pw-link, or set a per-input `command`.

## Ableton Link clock sync

Browsers cannot speak Link directly (it uses UDP multicast), so sync goes through a local bridge:

```
Ableton Live / other Link apps  <->  bridge/link-bridge.cjs  <->  browser (src/core/link.js)
                                       joins Link session,          ws://localhost:8421 (setup tab),
                                       broadcasts 20 Hz             interpolates beats locally
```

- Run the bridge on the same machine/network as Ableton: `npm run bridge` (options: `--port`, `--bpm`, `--quantum`).
- Bridge protocol (JSON over WebSocket): server broadcasts `{type:'link', tempo, beat, phase, playing, peers}` at 20 Hz and on connect; clients may send `{type:'setTempo', bpm}` and `{type:'setPlaying', playing}`.
- The browser client interpolates beat position between updates; it reconnects every 3 s if the bridge is down and never crashes the app. Enabled/url configured in the **setup tab**; changing them restarts the client.
- Link state reaches layers via the store: `link.tempo`, `link.playing`, `link.peers`, `link.connected` params (updated on change). Beat/phase for per-frame use come from `link.getSnapshot()`.
- `abletonlink` is an **optionalDependency** (native compile, needs g++/python3); the bridge exits with a clear message if it is missing.
- Shutdown quirk: the `abletonlink` addon aborts at process exit (static non-detached thread), so the bridge exits via SIGKILL after cleanup.

## Failure modes

- Browser without Web MIDI (e.g. Firefox) or denied permission: status message + retry button in the viz overlay; the app keeps running.
- Device hot-plug: `onstatechange` re-enumerates; bindings re-apply by input id (stored bindings for absent devices persist and re-apply on re-plug).
- Visualizer entry with unknown layer or missing source group: skipped at build time, flagged in the scene readout.
- Malformed score JSON on import: validated (version, event shape) and rejected with a message.
- Config validation errors (bad channels, duplicate ids, invalid presets): surfaced in the panel status line; the model is not persisted until valid.

## Known quirks

- README lists melody channels as "10-114"; treated as a typo for 10-14 in the bundled defaults. Config-driven ranges make this a non-issue.
- Web MIDI requires HTTPS or localhost.
- Device bindings filter by `inputId`, which is stable per device+browser but not guaranteed across browsers/machines.