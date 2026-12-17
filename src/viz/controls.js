export function createControls({ store }) {
  return {
    handle(event) {
      if (event.type !== 'cc') return;
      if (event.data[0] === 1) store.setParam('master.intensity', event.data[1] / 127);
      if (event.data[0] === 2) store.setParam('melody.glow', event.data[1] / 127);
    }
  };
}