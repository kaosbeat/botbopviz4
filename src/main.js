import {
  loadSetup,
  saveSetup,
  loadVisualizers,
  saveVisualizers,
  validateSetup,
  validateVisualizers
} from './core/config.js';
import { createStore } from './core/store.js';
import { initMidi } from './core/midi.js';
import { createScore } from './core/score.js';
import { createLinkClient } from './core/link.js';
import { createAudioClient } from './core/audio.js';
import { createMidiLearn } from './core/midi-learn.js';
import { getResolvedPreset, PRESET_TYPES } from './core/presets.js';
import { createRenderer, CAMERA_VIEWS } from './viz/renderer.js';
import { createControls } from './viz/controls.js';
import { DrumsLayer } from './viz/drumsLayer.js';
import { MelodyLayer } from './viz/melodyLayer.js';
import { ScoreLayer } from './viz/scoreLayer.js';
import { DrumcubeLayer } from './viz/drumcubeLayer.js';
import { MelodyParticlesLayer } from './viz/particlesLayer.js';
import { TunnelLayer } from './viz/tunnelLayer.js';
import { createMidiPanel } from './ui/midiPanel.js';
import { createSetupPanel } from './ui/setup.js';
import { createVisualizersPanel } from './ui/visualizers.js';

const LAYER_TYPES = {
  drums: DrumsLayer,
  melody: MelodyLayer,
  score: ScoreLayer,
  drumcube: DrumcubeLayer,
  particles: MelodyParticlesLayer,
  tunnel: TunnelLayer
};
const KNOWN_LAYERS = Object.keys(LAYER_TYPES);

let setup = loadSetup();
let visualizers = loadVisualizers();

const store = createStore();
const midiLearn = createMidiLearn({ store });
const controls = createControls({ store });
const score = createScore({ onReplay: (event) => store.applyEvent(event) });
const renderer = createRenderer(document.getElementById('viz'), {
  background: visualizers.background
});

const overlayEl = document.getElementById('overlay');
const midiPanelEl = document.getElementById('midi-panel');
const midiStatusEl = document.getElementById('midi-status');
const midiRetryBtn = document.getElementById('midi-retry');
const sceneEl = document.getElementById('scene');
const debugEl = document.getElementById('debug');
const linkStatusEl = document.getElementById('link-status');
const linkDotEl = document.getElementById('link-dot');
const linkInfoEl = document.getElementById('link-info');
const setupPanelEl = document.getElementById('setup-panel');
const visualizersPanelEl = document.getElementById('visualizers-panel');

const midiPanel = createMidiPanel(midiPanelEl);

function renderScene() {
  sceneEl.replaceChildren();
  for (const entry of visualizers.entries) {
    const src = setup.groups.find((g) => g.id === entry.source);
    const known = Boolean(LAYER_TYPES[entry.layer]) && src;
    const row = document.createElement('div');
    row.className = 'group-row' + (known ? '' : ' warn');
    const name = document.createElement('b');
    name.textContent = entry.id;
    row.appendChild(name);
    row.appendChild(
      document.createTextNode(
        ` → ${entry.layer}${entry.preset ? ' · ' + entry.preset : ''}` +
          (src ? ` · ch ${src.channels.join(',')}` : ' · missing source') +
          (known ? '' : ' !')
      )
    );
    sceneEl.appendChild(row);
  }
}

function resolveAudioParams(entry) {
  const params = {};
  for (const m of (entry.audio && entry.audio.mappings) || []) {
    if (!m || !m.input || !m.param) continue;
    const amount = m.amount === undefined ? 1 : m.amount;
    params[m.param] = () => (audioClient ? audioClient.getRms(m.input) * amount : 0);
  }
  return params;
}

function buildLayers() {
  renderer.clearLayers();
  for (const entry of visualizers.entries) {
    const LayerClass = LAYER_TYPES[entry.layer];
    if (!LayerClass) continue;
    const sourceGroup = setup.groups.find((g) => g.id === entry.source);
    if (!sourceGroup) continue;
    const deviceIds = new Set(
      setup.devices
        .filter((d) => d.role !== 'controller' && d.group === sourceGroup.id)
        .map((d) => d.inputId)
    );
    renderer.registerLayer(
      new LayerClass({
        group: {
          id: entry.id,
          channels: sourceGroup.channels,
          color: entry.color,
          visuals: entry.visuals || []
        },
        store,
        devices: deviceIds.size ? deviceIds : null,
        audioParams: resolveAudioParams(entry),
        preset:
          entry.preset && PRESET_TYPES[entry.layer]
            ? getResolvedPreset(entry.layer, entry.preset)
            : null
      })
    );
  }
  const tunnelEntry = visualizers.entries.find((e) => e.layer === 'tunnel');
  if (tunnelEntry) {
    const p = getResolvedPreset('tunnel', tunnelEntry.preset);
    renderer.setFog(p.tunnel.fogNear, p.tunnel.fogFar, visualizers.background);
  } else {
    renderer.clearFog();
  }
  applyCameraCenter();
  renderScene();
}

function persistSetup(next) {
  const errors = validateSetup(next);
  if (errors.length) {
    setupPanel.setStatus(errors.join('; '));
    return;
  }
  const prev = setup;
  setup = next;
  saveSetup(setup);
  startLink();
  startAudio();
  const audioConfig = setup.audio || {};
  if (audioClient) {
    audioClient.sendConfig({ rate: audioConfig.rate, inputs: audioConfig.inputs || [] });
  }
  const layersChanged =
    JSON.stringify(prev.groups) !== JSON.stringify(setup.groups) ||
    JSON.stringify(prev.devices) !== JSON.stringify(setup.devices);
  if (layersChanged) buildLayers();
  renderMidiInputs();
  setupPanel.render();
  visualizersPanel.render();
  setupPanel.setStatus('');
}

function persistVisualizers(next) {
  const errors = validateVisualizers(next, KNOWN_LAYERS);
  if (errors.length) {
    visualizersPanel.setStatus(errors.join('; '));
    return;
  }
  const prev = visualizers;
  visualizers = next;
  saveVisualizers(visualizers);
  renderer.setBackground(visualizers.background);
  const entriesChanged =
    JSON.stringify(prev.entries) !== JSON.stringify(visualizers.entries);
  if (entriesChanged) buildLayers();
  applyCamera();
  setupPanel.render();
  visualizersPanel.render();
  visualizersPanel.setStatus('');
}

const setupPanel = createSetupPanel({
  el: setupPanelEl,
  getState: () => setup,
  getInputs: () => (midi ? midi.listInputs() : []),
  getRms: (name) => (audioClient ? audioClient.getRms(name) : 0),
  persist: persistSetup
});

const visualizersPanel = createVisualizersPanel({
  el: visualizersPanelEl,
  getVisualizers: () => visualizers,
  getSetup: () => setup,
  persist: persistVisualizers,
  saveOnly: (vis) => saveVisualizers(vis),
  onPresetsChanged: () => buildLayers(),
  knownLayers: KNOWN_LAYERS,
  midiLearn
});

let midi = null;
let latestInputs = [];

function resolveDevice(inputId) {
  return setup.devices.find((d) => d.inputId === inputId) || null;
}

function renderMidiInputs() {
  midiPanel.render(
    latestInputs.map((input) => {
      const device = setup.devices.find((d) => d.inputId === input.id);
      return {
        ...input,
        role: device ? device.role : null,
        groups: setup.devices
          .filter((d) => d.inputId === input.id && d.role === 'music')
          .map((d) => d.group)
      };
    })
  );
}

async function bootMidi() {
  midiRetryBtn.hidden = true;
  midiStatusEl.textContent = 'requesting MIDI access…';
  const result = await initMidi({
    onEvent: handleEvent,
    onInputs: (inputs) => {
      latestInputs = inputs;
      renderMidiInputs();
      setupPanel.render();
    },
    resolveDevice,
    resolveGroups: (inputId) =>
      setup.devices
        .filter((d) => d.inputId === inputId && d.role === 'music')
        .map((d) => d.group)
  });
  if (!result.ok) {
    midiStatusEl.textContent = result.reason;
    midiRetryBtn.hidden = false;
    return;
  }
  midi = result;
  midiStatusEl.textContent = 'MIDI ready';
}

midiRetryBtn.addEventListener('click', bootMidi);

let debugLines = [];

function updateDebug(event) {
  const source = event.inputName || 'playback';
  debugLines.unshift(`${event.type} ch${event.channel} [${event.data.join(',')}] ${source}`);
  debugLines = debugLines.slice(0, 6);
  debugEl.textContent = debugLines.join('\n');
}

function handleEvent(event) {
  if (event.role === 'controller') {
    controls.handle(event);
    store.applyEvent(event);
  } else if (event.role === 'music') {
    store.applyEvent(event);
    score.record(event);
    updateDebug(event);
  }
}

let link = null;
let linkKey = '';

let audioClient = null;
let audioKey = null;

function startAudio() {
  const ac = setup.audio || {};
  const url = ac.url || '';
  if (url === audioKey && audioClient) return;
  audioKey = url;
  if (audioClient) audioClient.close();
  audioClient = url
    ? createAudioClient({
        url,
        onStatus: (text) => setupPanel.setAudioStatus(text),
        getConfig: () => {
          const ac = setup.audio || {};
          return { rate: ac.rate, inputs: ac.inputs || [] };
        }
      })
    : null;
  if (!url) setupPanel.setAudioStatus('audio bridge url not set');
}

function startLink() {
  const lc = setup.link || {};
  const key = `${lc.enabled !== false}|${lc.url || 'ws://localhost:8421'}`;
  if (key === linkKey) return;
  linkKey = key;
  if (link) {
    link.close();
    link = null;
  }
  if (lc.enabled === false) {
    linkStatusEl.textContent = 'link disabled in setup';
    return;
  }
  link = createLinkClient({
    url: lc.url || 'ws://localhost:8421',
    onStatus: (text) => {
      linkStatusEl.textContent = text;
    }
  });
}

let lastLinkKey = '';
let lastLinkBeat = 0;
let linkBeatAnchor = null;

function tickLink() {
  requestAnimationFrame(tickLink);
  const nowSec = performance.now() / 1000;
  let tempo = null;
  let beat = null;
  if (link) {
    const snap = link.getSnapshot();
    const pulse = snap.playing ? 1 - snap.phase : 0;
    linkDotEl.style.transform = `scale(${0.6 + pulse * 0.9})`;
    linkDotEl.style.opacity = snap.connected ? String(0.25 + pulse * 0.75) : '0.15';
    linkInfoEl.textContent = snap.connected
      ? `${snap.tempo.toFixed(1)} bpm · beat ${Math.floor(snap.beat % 4) + 1}/4 · ${snap.peers} peer${snap.peers === 1 ? '' : 's'}${snap.playing ? '' : ' · stopped'}`
      : '';
    tempo = snap.tempo;
    if (snap.connected && snap.playing && Number.isFinite(snap.beat)) {
      beat = snap.beat;
      lastLinkBeat = snap.beat;
    }
    const key = `${snap.tempo}|${snap.playing}|${snap.peers}|${snap.connected}`;
    if (key !== lastLinkKey) {
      lastLinkKey = key;
      store.setParam('link.tempo', snap.tempo);
      store.setParam('link.playing', snap.playing);
      store.setParam('link.peers', snap.peers);
      store.setParam('link.connected', snap.connected);
    }
  }
  // continuous beat clock for rhythm-synced visuals (tunnel rings): follows
  // Link while playing, otherwise free-runs at the last known tempo (120 default)
  if (beat == null) {
    if (!linkBeatAnchor) linkBeatAnchor = { t: nowSec, b: lastLinkBeat };
    const rate = (Number.isFinite(tempo) && tempo > 0 ? tempo : 120) / 60;
    beat = linkBeatAnchor.b + (nowSec - linkBeatAnchor.t) * rate;
  } else {
    linkBeatAnchor = null;
  }
  store.setParam('link.beat', beat);
}

const recordBtn = document.getElementById('record');
const playBtn = document.getElementById('play');
const stopBtn = document.getElementById('stop');
const exportBtn = document.getElementById('export');
const importBtn = document.getElementById('import-btn');
const importInput = document.getElementById('import');
const scoreStatusEl = document.getElementById('score-status');

function refreshScoreUI() {
  recordBtn.textContent = score.isRecording() ? 'stop rec' : 'record';
  recordBtn.disabled = score.isPlaying();
  playBtn.disabled = score.isRecording() || score.isPlaying() || score.eventCount() === 0;
  stopBtn.disabled = !score.isPlaying();
  exportBtn.disabled = score.eventCount() === 0;
}

recordBtn.addEventListener('click', () => {
  if (score.isRecording()) {
    score.stopRecording();
    scoreStatusEl.textContent = `recorded ${score.eventCount()} events`;
  } else {
    score.startRecording();
    scoreStatusEl.textContent = 'recording…';
  }
  refreshScoreUI();
});

playBtn.addEventListener('click', () => {
  if (score.play()) scoreStatusEl.textContent = 'playing…';
  refreshScoreUI();
});

stopBtn.addEventListener('click', () => {
  score.stopPlayback();
  scoreStatusEl.textContent = 'stopped';
  refreshScoreUI();
});

exportBtn.addEventListener('click', () => score.exportJSON());

importBtn.addEventListener('click', () => importInput.click());

importInput.addEventListener('change', async () => {
  const file = importInput.files[0];
  if (!file) return;
  try {
    const count = await score.importJSON(file);
    scoreStatusEl.textContent = `imported ${count} events`;
  } catch (err) {
    scoreStatusEl.textContent = `import failed: ${err.message}`;
  }
  importInput.value = '';
  refreshScoreUI();
});

const camButtons = [...document.querySelectorAll('#cam-buttons button')];
const camHintEl = document.getElementById('cam-hint');
const CAM_HINTS = {
  orbit: 'left-drag: orbit · right-drag: pan · wheel: zoom',
  fly: 'click the scene to capture the mouse · WASD: move · space/C: up/down · shift: boost · esc: release'
};

function applyCamera() {
  const cam = visualizers.camera || {};
  const view = CAMERA_VIEWS.includes(cam.view) ? cam.view : 'tunnel';
  renderer.setCameraConfig({
    view,
    travelPeriod: cam.travelPeriod,
    travelZoom: cam.travelZoom
  });
  for (const btn of camButtons) btn.classList.toggle('active', btn.dataset.view === view);
  camHintEl.textContent = CAM_HINTS[view] || '';
}

function applyCameraCenter() {
  const drumEntry = visualizers.entries.find((e) => e.layer === 'drumcube');
  if (drumEntry) {
    const p = getResolvedPreset('drumcube', drumEntry.preset);
    const pos = p.cube && Array.isArray(p.cube.position) ? p.cube.position : null;
    if (pos) {
      const s = typeof p.cube.scale === 'number' ? p.cube.scale : 4;
      renderer.setCameraCenter(pos[0] * s, pos[1] * s, pos[2] * s);
    }
  } else {
    renderer.setCameraCenter(0, 0, 0);
  }
}

for (const btn of camButtons) {
  btn.addEventListener('click', () => {
    const cam = visualizers.camera || {};
    visualizers.camera = { ...cam, view: btn.dataset.view };
    saveVisualizers(visualizers);
    applyCamera();
    visualizersPanel.render();
  });
}

const tabButtons = [...document.querySelectorAll('#tabs button')];

function showTab(name) {
  for (const btn of tabButtons) btn.classList.toggle('active', btn.dataset.tab === name);
  overlayEl.hidden = name !== 'viz';
  setupPanelEl.hidden = name !== 'setup';
  visualizersPanelEl.hidden = name !== 'visualizers';
}

for (const btn of tabButtons) {
  btn.addEventListener('click', () => showTab(btn.dataset.tab));
}

window.addEventListener('storage', (ev) => {
  if (ev.key !== 'botbop.setup' && ev.key !== 'botbop.visualizers') return;
  if (score.isRecording() || score.isPlaying()) {
    scoreStatusEl.textContent = 'config changed in another tab — stop score to auto-reload';
    return;
  }
  location.reload();
});

buildLayers();
renderMidiInputs();
setupPanel.render();
applyCamera();
startLink();
startAudio();
setInterval(() => setupPanel.updateVU(), 50);
requestAnimationFrame(tickLink);
refreshScoreUI();
bootMidi();