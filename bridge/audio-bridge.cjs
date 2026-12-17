const { spawn, spawnSync } = require('child_process');
const { WebSocketServer } = require('ws');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { toFloat32, computeRms, computeBandRms } = require('./audio-dsp.cjs');

function parseArgs(argv) {
  const args = {
    port: 8422,
    config: path.join(__dirname, '..', 'config', 'audio.json'),
    rate: 48000
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
    else if (argv[i] === '--config' && argv[i + 1]) args.config = argv[++i];
    else if (argv[i] === '--rate' && argv[i + 1]) args.rate = Number(argv[++i]);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

let config = { rate: args.rate, inputs: [] };
try {
  const file = JSON.parse(fs.readFileSync(args.config, 'utf8'));
  if (file && typeof file === 'object') {
    if (Number.isFinite(file.rate)) config.rate = file.rate;
    if (Array.isArray(file.inputs)) config.inputs = file.inputs;
  }
} catch {
  // no (readable) config file — start with no inputs
}

function detectBackend() {
  for (const probe of ['ffmpeg', 'parec', 'pw-record']) {
    const result = spawnSync('which', [probe], { encoding: 'utf8' });
    if (result.status === 0) return probe;
  }
  return null;
}

const backend = detectBackend();
const DEFAULT_TEMPLATES = {
  ffmpeg: 'ffmpeg -loglevel error -f pulse -i {source} -ar {rate} -ac 1 -f s16le -',
  parec: 'parec --raw --rate={rate} --format=s16le --device={source} -',
  'pw-record': 'pw-record --rate {rate} --format s16le -'
};

function buildCommand(input) {
  if (input && typeof input.command === 'string' && input.command.trim()) {
    return input.command.trim();
  }
  const template = DEFAULT_TEMPLATES[backend] || DEFAULT_TEMPLATES.ffmpeg;
  const source = input && input.source && String(input.source).trim() ? String(input.source).trim() : 'default';
  return template.replace(/\{source\}/g, source).replace(/\{rate\}/g, String(config.rate));
}

const WINDOW = 2048;
const BRIDGE_MARKER = 'BOTBOP_AUDIO_BRIDGE';
const PID_FILE = path.join(os.tmpdir(), `botbop-audio-bridge-${args.port}.pids.json`);
const inputs = new Map();

function stopInput(name) {
  const state = inputs.get(name);
  if (!state) return;
  inputs.delete(name);
  const { child } = state;
  const signal = (sig) => {
    if (state.exited) return;
    try {
      // detached: kill the whole process group (shell wrapper + capture process)
      process.kill(-child.pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        // already gone
      }
    }
  };
  signal('SIGTERM');
  const timer = setTimeout(() => signal('SIGKILL'), 1000);
  if (timer.unref) timer.unref();
}

function startInput(input) {
  if (!input || typeof input.name !== 'string' || !input.name) return;
  stopInput(input.name);
  const command = buildCommand(input);
  const child = spawn(command, {
    shell: true,
    detached: true,
    // marker env lets a future bridge run verify + reap orphans of this one
    env: { ...process.env, [BRIDGE_MARKER]: '1', BOTBOP_AUDIO_INPUT: input.name }
  });
  const state = { cfg: input, child, command, window: [], alive: true, exited: false };
  child.stdout.on('data', (chunk) => {
    if (!state.alive) return;
    const samples = toFloat32(chunk);
    for (let i = 0; i < samples.length; i++) state.window.push(samples[i]);
    if (state.window.length > WINDOW * 4) {
      state.window = state.window.slice(-WINDOW);
    }
  });
  child.stderr.on('data', () => {});
  child.on('error', (err) => {
    state.alive = false;
    console.error(`audio input "${input.name}": ${err.message}`);
  });
  child.on('close', () => {
    state.alive = false;
    state.exited = true;
  });
  inputs.set(input.name, state);
  console.log(`audio input "${input.name}": started`);
}

// diff-based: only stop removed inputs, only restart inputs whose capture
// command actually changed — repeated config pushes must not respawn captures
function applyConfig(next) {
  config = next;
  const wanted = new Map();
  for (const input of config.inputs) {
    if (input && typeof input.name === 'string' && input.name) wanted.set(input.name, input);
  }
  for (const name of [...inputs.keys()]) {
    if (!wanted.has(name)) {
      stopInput(name);
      console.log(`audio input "${name}": stopped (removed)`);
    }
  }
  for (const [name, input] of wanted) {
    const state = inputs.get(name);
    if (state && state.alive && state.command === buildCommand(input)) {
      state.cfg = input; // pick up band/gain changes without restarting
      continue;
    }
    startInput(input);
  }
  recordPids();
}

function recordPids() {
  const entries = [];
  for (const [name, state] of inputs) {
    if (state.child && state.child.pid) entries.push({ pid: state.child.pid, input: name });
  }
  try {
    fs.writeFileSync(PID_FILE, JSON.stringify(entries));
  } catch {
    // best effort
  }
}

// kill capture processes left behind by a previous (crashed / killed) bridge
// run — verified via the marker env in /proc so unrelated pids are never touched
function reapOrphans() {
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
  } catch {
    return;
  }
  try {
    fs.unlinkSync(PID_FILE);
  } catch {
    // ignore
  }
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    const pid = entry && entry.pid;
    if (!Number.isInteger(pid) || pid <= 0) continue;
    let owned = false;
    try {
      owned = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes(`${BRIDGE_MARKER}=1`);
    } catch {
      continue; // process gone or no /proc — leave it alone
    }
    if (!owned) continue;
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // gone
      }
    }
    console.log(`killed orphaned capture process ${pid} (input "${entry.input}")`);
  }
}

// captures spawned before the marker/pid-file scheme (old bridge versions)
// carry no marker — sweep unmarked processes whose cmdline matches one of our
// capture signatures. marked processes belong to a current bridge run and are
// handled by reapOrphans (or a live bridge on another port) instead.
function isCaptureCommand(cmdline) {
  return (
    (cmdline.startsWith('ffmpeg -loglevel error -f pulse ') && cmdline.includes('-f s16le')) ||
    (cmdline.startsWith('parec --raw') && cmdline.includes('s16le')) ||
    (cmdline.startsWith('pw-record') && cmdline.includes('s16le'))
  );
}

function sweepStaleCaptures() {
  let procDirs;
  try {
    procDirs = fs.readdirSync('/proc');
  } catch {
    return; // no /proc (non-Linux) — best effort only
  }
  for (const dir of procDirs) {
    if (!/^\d+$/.test(dir)) continue;
    const pid = Number(dir);
    if (pid === process.pid) continue;
    let cmdline;
    try {
      cmdline = fs.readFileSync(`/proc/${dir}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
    } catch {
      continue;
    }
    if (!isCaptureCommand(cmdline)) continue;
    let environ = '';
    try {
      environ = fs.readFileSync(`/proc/${dir}/environ`, 'utf8');
    } catch {
      continue;
    }
    if (environ.includes(`${BRIDGE_MARKER}=1`)) continue;
    try {
      process.kill(pid, 'SIGKILL');
      console.log(`swept stale capture process ${pid}: ${cmdline}`);
    } catch {
      // gone
    }
  }
}

const wss = new WebSocketServer({ port: args.port });

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(data);
  }
}

function configMessage() {
  return { type: 'audio-config', rate: config.rate, inputs: config.inputs, backend };
}

wss.on('connection', (socket) => {
  socket.send(JSON.stringify(configMessage()));
  socket.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'config' && Array.isArray(msg.inputs)) {
      applyConfig({
        rate: Number.isFinite(msg.rate) ? msg.rate : config.rate,
        inputs: msg.inputs
      });
      broadcast(configMessage());
    }
  });
});

setInterval(() => {
  const results = [];
  for (const [name, state] of inputs) {
    let rms = 0;
    if (state.alive && state.window.length > 0) {
      const window = state.window.slice(-WINDOW);
      const { minHz, maxHz, gain } = state.cfg;
      if (minHz != null || maxHz != null) {
        rms = computeBandRms(window, config.rate, minHz, maxHz);
      } else {
        rms = computeRms(window);
      }
      if (Number.isFinite(gain)) rms *= gain;
      rms = Math.max(0, Math.min(1, rms));
    }
    results.push({ name, rms });
  }
  broadcast({ type: 'audio', inputs: results, t: Date.now() });
}, 50);

wss.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(
      `audio bridge: port ${args.port} already in use — another bridge instance is running; stop it first`
    );
    process.exit(1);
  }
  console.error('audio bridge server error:', err);
});

wss.on('listening', () => {
  sweepStaleCaptures();
  reapOrphans();
  applyConfig(config);
  console.log(
    `botbop audio bridge: ws://localhost:${args.port} (backend: ${backend || 'none — set per-input commands'})`
  );
  console.log(`config: ${args.config} (${config.inputs.length} inputs)`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const name of [...inputs.keys()]) stopInput(name);
  try {
    fs.unlinkSync(PID_FILE);
  } catch {
    // ignore
  }
  for (const client of wss.clients) client.terminate();
  wss.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// a crash must not leave capture processes (and their graph nodes) behind
process.on('uncaughtException', (err) => {
  console.error('audio bridge crash:', err);
  shutdown();
});
process.on('unhandledRejection', (err) => {
  console.error('audio bridge rejection:', err);
  shutdown();
});