const RECONNECT_MS = 3000;

export function createAudioClient({ url, onStatus, getConfig } = {}) {
  let ws = null;
  let closedByUser = false;
  let reconnectTimer = null;
  let connected = false;
  const rms = new Map();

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
    if (closedByUser || !url) return;
    setStatus('audio: connecting…');
    try {
      ws = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    ws.onopen = () => {
      connected = true;
      setStatus('audio: connected');
      // restore after a bridge restart/reconnect: re-push the app's config so
      // captures come back. only push when inputs are actually configured —
      // an empty app config must not clobber the bridge's startup file.
      if (getConfig) {
        const cfg = getConfig();
        if (cfg && Array.isArray(cfg.inputs) && cfg.inputs.length) sendConfig(cfg);
      }
    };
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'audio') {
        for (const item of msg.inputs || []) rms.set(item.name, item.rms);
      }
    };
    ws.onclose = () => {
      connected = false;
      setStatus('audio: bridge unreachable, retrying…');
      scheduleReconnect();
    };
    ws.onerror = () => {};
  }

  function getRms(name) {
    return rms.get(name) || 0;
  }

  function sendConfig(config) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'config', rate: config.rate, inputs: config.inputs }));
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

  return { getRms, sendConfig, close, isConnected: () => connected };
}