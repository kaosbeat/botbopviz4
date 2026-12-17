export function createMidiLearn({ store }) {
  let pending = null;
  const unsub = store.onEvent((event) => {
    if (!pending) return;
    if (event.type !== 'cc' || event.role !== 'controller') return;
    const cb = pending;
    pending = null;
    cb({ channel: event.channel, number: event.data[0], value: event.data[1] });
  });
  return {
    start(callback) {
      pending = callback;
    },
    cancel() {
      pending = null;
    },
    isPending: () => Boolean(pending),
    dispose: unsub
  };
}