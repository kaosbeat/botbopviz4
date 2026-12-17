export async function initMidi({ onEvent, onInputs, resolveDevice, resolveGroups }) {
  if (!navigator.requestMIDIAccess) {
    return { ok: false, reason: 'Web MIDI API not available in this browser' };
  }

  let access;
  try {
    access = await navigator.requestMIDIAccess();
  } catch (err) {
    return { ok: false, reason: 'MIDI permission denied', error: err };
  }

  const inputs = new Map();

  function deviceInfo(inputId) {
    if (!resolveDevice) return { role: null, group: null, groups: [] };
    const device = resolveDevice(inputId);
    const groups = resolveGroups
      ? resolveGroups(inputId)
      : device && device.group
        ? [device.group]
        : [];
    return device
      ? { role: device.role || null, group: groups[0] || device.group || null, groups }
      : { role: null, group: null, groups: [] };
  }

  function listInputs() {
    return [...inputs.keys()].map((id) => {
      const entry = inputs.get(id);
      const info = deviceInfo(id);
      return { id, name: entry.name, role: info.role, group: info.group, groups: info.groups };
    });
  }

  function handle(msg, input) {
    const status = msg.data[0] >> 4;
    const channel = (msg.data[0] & 0x0f) + 1;
    let event = null;
    if (status === 0x9 && msg.data[2] > 0) {
      event = { type: 'noteon', channel, data: [msg.data[1], msg.data[2]] };
    } else if (status === 0x8 || (status === 0x9 && msg.data[2] === 0)) {
      event = { type: 'noteoff', channel, data: [msg.data[1], msg.data[2] || 0] };
    } else if (status === 0xb) {
      event = { type: 'cc', channel, data: [msg.data[1], msg.data[2]] };
    }
    if (!event) return;
    event.t = performance.now();
    event.inputId = input.id;
    event.inputName = input.name;
    const info = deviceInfo(input.id);
    event.role = info.role;
    event.group = info.group;
    onEvent(event);
  }

  function enumerate() {
    inputs.clear();
    for (const input of access.inputs.values()) {
      input.onmidimessage = (msg) => handle(msg, input);
      inputs.set(input.id, { input, name: input.name || input.id });
    }
    onInputs(listInputs());
  }

  access.onstatechange = () => enumerate();
  enumerate();

  return { ok: true, access, listInputs, refresh: enumerate };
}