const { WebSocketServer } = require('ws');

function parseArgs(argv) {
  const args = { port: 8421, bpm: 120, quantum: 4 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
    else if (argv[i] === '--bpm' && argv[i + 1]) args.bpm = Number(argv[++i]);
    else if (argv[i] === '--quantum' && argv[i + 1]) args.quantum = Number(argv[++i]);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

let AbletonLink;
try {
  AbletonLink = require('abletonlink');
} catch (err) {
  console.error('abletonlink bindings not available:', err.message);
  console.error('install them with: npm install abletonlink (requires g++, python3, node-gyp)');
  process.exit(1);
}

const link = new AbletonLink(args.bpm, args.quantum, true);
link.enablePlayStateSync();

const wss = new WebSocketServer({ port: args.port });

function stateMessage() {
  return JSON.stringify({
    type: 'link',
    tempo: link.bpm,
    beat: link.beat,
    phase: link.phase,
    playing: link.isPlaying,
    peers: link.numPeers
  });
}

function broadcast() {
  const msg = stateMessage();
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

link.startUpdate(50, broadcast);

wss.on('connection', (socket) => {
  socket.send(stateMessage());
  socket.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === 'setTempo' && typeof msg.bpm === 'number' && msg.bpm >= 20 && msg.bpm <= 500) {
      link.bpm = msg.bpm;
    } else if (msg.type === 'setPlaying' && typeof msg.playing === 'boolean') {
      if (msg.playing) link.play();
      else link.stop();
    }
  });
});

console.log(`botbop link bridge: ws://localhost:${args.port} (initial bpm ${args.bpm}, quantum ${args.quantum})`);
console.log('joining Ableton Link session on the local network…');

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  link.stopUpdate();
  link.disable();
  for (const client of wss.clients) client.terminate();
  wss.close();
  process.kill(process.pid, 'SIGKILL');
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);