import { h, button, textInput, numberInput, checkbox, select, sectionBox, row, hint } from './dom.js';

export function createSetupPanel({ el, getState, getInputs, getRms, persist }) {
  const statusEl = h('div', { class: 'panel-status' });
  const audioStatusEl = h('div', { class: 'panel-status' });
  let vuMeters = [];

  function setStatus(text) {
    statusEl.textContent = text || '';
  }

  function setAudioStatus(text) {
    audioStatusEl.textContent = text || '';
  }

  function updateVU() {
    for (const meter of vuMeters) {
      const value = getRms ? getRms(meter.name) : 0;
      meter.fill.style.width = `${Math.min(100, value * 100)}%`;
      meter.fill.style.background =
        value > 0.85 ? '#ff5533' : value > 0.6 ? '#ffee33' : '#33cc66';
      meter.val.textContent = value.toFixed(2);
    }
  }

  function setGroupDevice(groupId, inputId) {
    const state = getState();
    const inputs = getInputs();
    // replace only this group's music binding — the same device may stay
    // bound to other groups (one entry per group)
    let devices = state.devices.filter((d) => !(d.role === 'music' && d.group === groupId));
    if (inputId) {
      devices = devices.filter((d) => !(d.inputId === inputId && d.role === 'controller'));
      const input = inputs.find((i) => i.id === inputId);
      devices.push({ inputId, name: input ? input.name : null, role: 'music', group: groupId });
    }
    persist({ ...state, devices });
  }

  function toggleChannel(gi, ch) {
    const state = getState();
    const groups = state.groups.map((g, i) => {
      if (i !== gi) return g;
      const has = g.channels.includes(ch);
      const channels = has
        ? g.channels.filter((c) => c !== ch)
        : [...g.channels, ch].sort((a, b) => a - b);
      return { ...g, channels };
    });
    persist({ ...state, groups });
  }

  function renameGroup(gi, oldId, value) {
    const state = getState();
    const newId = value.trim();
    const groups = state.groups.map((g, i) => (i === gi ? { ...g, id: newId } : g));
    const devices = state.devices.map((d) => (d.group === oldId ? { ...d, group: newId } : d));
    persist({ ...state, groups, devices });
  }

  function setController(input, isController) {
    const state = getState();
    const devices = state.devices.filter((d) => d.inputId !== input.id);
    if (isController) {
      devices.push({ inputId: input.id, name: input.name, role: 'controller', group: null });
    }
    persist({ ...state, devices });
  }

  function render() {
    const setup = getState();
    el.replaceChildren();
    vuMeters = [];

    const inputs = getInputs();

    const groupRows = setup.groups.map((group, gi) => {
      const bound = setup.devices.find((d) => d.role === 'music' && d.group === group.id);
      const deviceOptions = [['', 'unassigned']];
      for (const i of inputs) deviceOptions.push([i.id, i.name]);
      if (bound && !inputs.some((i) => i.id === bound.inputId)) {
        deviceOptions.push([bound.inputId, `${bound.name || bound.inputId} (missing)`]);
      }
      const toggles = h('span', { class: 'ch-toggles' });
      for (let ch = 1; ch <= 16; ch++) {
        toggles.appendChild(
          button(String(ch), () => toggleChannel(gi, ch), {
            class: 'ch-toggle' + (group.channels.includes(ch) ? ' on' : ''),
            title: `toggle channel ${ch}`
          })
        );
      }
      return row(
        textInput(group.id, (v) => renameGroup(gi, group.id, v), { placeholder: 'group name' }),
        select(deviceOptions, bound ? bound.inputId : '', (v) => setGroupDevice(group.id, v)),
        toggles,
        button('remove', () => {
          const state = getState();
          persist({
            ...state,
            groups: state.groups.filter((_, i) => i !== gi),
            devices: state.devices.filter((d) => d.group !== group.id)
          });
        })
      );
    });
    el.appendChild(
      sectionBox(
        'channel groups',
        hint('each group binds one MIDI device for music data and the channels it carries — toggle channels 1–16 on or off. groups are the sources for visualizer entries.'),
        ...groupRows,
        button('add group', () => {
          const state = getState();
          persist({
            ...state,
            groups: [...state.groups, { id: `group-${state.groups.length + 1}`, channels: [] }]
          });
        })
      )
    );

    const musicIds = new Set(
      setup.devices.filter((d) => d.role === 'music').map((d) => d.inputId)
    );
    const controllerRows = [];
    for (const input of inputs) {
      if (musicIds.has(input.id)) continue;
      const device = setup.devices.find((d) => d.inputId === input.id);
      const isCtrl = Boolean(device && device.role === 'controller');
      controllerRows.push(
        row(
          h('span', { class: 'panel-label', title: input.name }, input.name),
          select(
            [['', 'unassigned'], ['controller', 'controller']],
            isCtrl ? 'controller' : '',
            (v) => setController(input, v === 'controller')
          )
        )
      );
    }
    if (!inputs.length) {
      controllerRows.push(hint('no MIDI inputs detected — connect a device or grant MIDI permission'));
    }
    el.appendChild(
      sectionBox(
        'controller devices',
        hint('MIDI devices that drive the visuals instead of music data. their CCs can be midi-learned onto preset parameters in the visualizers tab.'),
        ...controllerRows
      )
    );

    const link = setup.link || {};
    el.appendChild(
      sectionBox(
        'ableton link',
        hint('the link bridge (npm run bridge) syncs tempo/beat with Ableton and other Link apps. changing the url restarts the client.'),
        row(
          checkbox(link.enabled !== false, (checked) => {
            const state = getState();
            persist({ ...state, link: { ...(state.link || {}), enabled: checked } });
          }),
          h('span', {}, 'enabled')
        ),
        row(
          h('span', { class: 'panel-label' }, 'bridge url'),
          textInput(link.url || 'ws://localhost:8421', (value) => {
            const state = getState();
            persist({ ...state, link: { ...(state.link || {}), url: value.trim() } });
          })
        )
      )
    );

    const audio = setup.audio || {};
    const audioInputs = audio.inputs || [];
    const updateAudio = (patch, inputs) => {
      const state = getState();
      const next = { ...(state.audio || {}), ...patch };
      if (inputs !== undefined) next.inputs = inputs;
      persist({ ...state, audio: next });
    };
    const updateInput = (i, patch) => {
      updateAudio({}, audioInputs.map((it, j) => (j === i ? { ...it, ...patch } : it)));
    };

    el.appendChild(
      sectionBox(
        'audio bridge',
        hint(
          'the audio bridge (npm run audio-bridge) is a separate app that captures audio streams — attach streams to it with pipewire/wireplumber/qpwgraph as you like. each input sends RMS over websocket; min/max Hz filter a frequency band out of the stream, gain scales it. config is pushed live to a running bridge; download audio.json to use it as the bridge startup config.'
        ),
        row(
          h('span', { class: 'panel-label' }, 'bridge url'),
          textInput(audio.url || 'ws://localhost:8422', (value) => {
            updateAudio({ url: value.trim() });
          })
        ),
        row(
          h('span', { class: 'panel-label' }, 'sample rate'),
          numberInput(audio.rate === undefined ? 48000 : audio.rate, (v) => {
            updateAudio({ rate: v });
          }, { min: 8000, max: 192000, step: 1000 })
        ),
        ...audioInputs.map((input, i) => {
          const fill = h('div', { class: 'vu-fill' });
          const val = h('span', { class: 'vu-val' }, '0.00');
          const meter = h('div', { class: 'vu', title: 'input level (RMS)' }, fill);
          vuMeters.push({ name: input.name, fill, val });
          return row(
            textInput(input.name, (v) => updateInput(i, { name: v.trim() }), { placeholder: 'name' }),
            textInput(input.source || '', (v) => updateInput(i, { source: v.trim() || null }), { placeholder: 'source' }),
            numberInput(input.minHz, (v) => updateInput(i, { minHz: v }), { min: 0, max: 96000, step: 10, nullable: true, placeholder: 'min Hz' }),
            numberInput(input.maxHz, (v) => updateInput(i, { maxHz: v }), { min: 0, max: 96000, step: 10, nullable: true, placeholder: 'max Hz' }),
            numberInput(input.gain === undefined ? 1 : input.gain, (v) => updateInput(i, { gain: v }), { min: 0, max: 10, step: 0.1 }),
            meter,
            val,
            button('remove', () => {
              updateAudio({}, audioInputs.filter((_, j) => j !== i));
            })
          );
        }),
        row(
          button('add audio input', () => {
            updateAudio({}, [
              ...audioInputs,
              { name: `input-${audioInputs.length + 1}`, source: null, minHz: null, maxHz: null, gain: 1 }
            ]);
          }),
          button('download audio.json', () => {
            const blob = new Blob(
              [JSON.stringify({ rate: audio.rate, inputs: audioInputs }, null, 2)],
              { type: 'application/json' }
            );
            const url = URL.createObjectURL(blob);
            const a = h('a');
            a.href = url;
            a.download = 'audio.json';
            a.click();
            URL.revokeObjectURL(url);
            setStatus('downloaded audio.json — place it in config/ for the bridge startup config');
          })
        ),
        audioStatusEl
      )
    );

    el.appendChild(statusEl);
  }

  return { render, setStatus, setAudioStatus, updateVU };
}