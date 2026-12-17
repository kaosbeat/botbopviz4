export function createStore() {
  const channels = new Map();
  const params = new Map();
  const eventSubs = new Set();
  const paramSubs = new Set();

  function channelState(channel) {
    if (!channels.has(channel)) {
      channels.set(channel, {
        note: null,
        velocity: 0,
        noteOnAt: 0,
        lastEventAt: 0,
        cc: new Map()
      });
    }
    return channels.get(channel);
  }

  function applyEvent(event) {
    const st = channelState(event.channel);
    st.lastEventAt = performance.now();
    if (event.type === 'noteon') {
      st.note = event.data[0];
      st.velocity = event.data[1];
      st.noteOnAt = performance.now();
    } else if (event.type === 'noteoff') {
      if (st.note === event.data[0]) st.note = null;
    } else if (event.type === 'cc') {
      st.cc.set(event.data[0], event.data[1]);
    }
    for (const fn of eventSubs) fn(event);
  }

  function setParam(name, value) {
    params.set(name, value);
    for (const fn of paramSubs) fn(name, value);
  }

  return {
    applyEvent,
    channelState,
    setParam,
    getParam: (name) => params.get(name),
    onEvent(fn) {
      eventSubs.add(fn);
      return () => eventSubs.delete(fn);
    },
    onParam(fn) {
      paramSubs.add(fn);
      return () => paramSubs.delete(fn);
    }
  };
}