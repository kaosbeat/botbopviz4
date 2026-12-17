const RECONNECT_MS = 3000;

export function createLinkClient({ url = 'ws://localhost:8421', onStatus } = {}) {
  let ws = null;
  let closedByUser = false;
  let reconnectTimer = null;
  const state = {
    connected: false,
    tempo: 120,
    beat: 0,
    phase: 0,
    playing: false,
    peers: 0,
    receivedAt: 0
  };

  function setStatus(text) {
    if (onStatus) onStatus(text);
  }

  function scheduleReconnect() {
    if (closedByUser || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, RECONNECT_MS);
  }

  function connect() {
    if (closedByUser) return;
    setStatus('link: connecting…');
    try {
      ws = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    ws.onopen = () => {
      state.connected = true;
      setStatus('link: connected');
    };
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type !== 'link') return;
      state.tempo = msg.tempo;
      state.beat = msg.beat;
      state.phase = msg.phase;
      state.playing = !!msg.playing;
      state.peers = msg.peers;
      state.receivedAt = performance.now();
    };
    ws.onclose = () => {
      state.connected = false;
      setStatus('link: bridge unreachable, retrying…');
      scheduleReconnect();
    };
    ws.onerror = () => {};
  }

  function getSnapshot() {
    let beat = state.beat;
    if (state.connected && state.playing) {
      beat += ((performance.now() - state.receivedAt) / 1000) * (state.tempo / 60);
    }
    return {
      connected: state.connected,
      tempo: state.tempo,
      beat,
      phase: ((beat % 1) + 1) % 1,
      barPhase: (((beat / 4) % 1) + 1) % 1,
      playing: state.playing,
      peers: state.peers
    };
  }

  function setTempo(bpm) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'setTempo', bpm }));
    }
  }

  function close() {
    closedByUser = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
  }

  connect();

  return { getSnapshot, setTempo, close };
}