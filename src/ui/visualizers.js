import { VIZ_MODELS } from '../viz/models.js';
import { audioParamsFor } from '../core/audio-params.js';
import { ccParamSpec } from '../core/cc-bindings.js';
import {
  PRESET_TYPES,
  loadPresets,
  getResolvedPreset,
  savePreset,
  deletePreset,
  isBundled,
  validatePreset,
  bundledPresets
} from '../core/presets.js';
import { h, button, textInput, numberInput, colorInput, checkbox, select, sectionBox, row, hint } from './dom.js';

export function createVisualizersPanel({
  el,
  getVisualizers,
  getSetup,
  persist,
  saveOnly,
  onPresetsChanged,
  knownLayers,
  midiLearn
}) {
  const statusEl = h('div', { class: 'panel-status' });
  const sceneEl = h('div');
  const presetBarEl = h('div', { class: 'preset-bar' });
  const presetEditorEl = h('div');
  const presetTypeEl = h('select');
  const presetSelectEl = h('select');
  const presetNameEl = textInput('', null, { placeholder: 'preset name' });
  const presetSaveEl = button('save');
  const presetDeleteEl = button('delete');
  const presetDownloadEl = button('download');
  const presetImportBtnEl = button('import');
  const presetImportEl = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  const presetResetEl = button('load bundled default');
  const assignSelectEl = h('select');
  const presetAssignBtnEl = button('apply preset to visualizer');
  const entrySelectEl = h('select');

  let presetType = 'drumcube';
  let presetDraft = getResolvedPreset('drumcube', 'default');
  let presetEntryId = '';
  let learningPath = null;
  const expanded = new Set();
  const audioExpanded = new Set();

  function setStatus(text) {
    statusEl.textContent = text || '';
  }

  // ---------- scene ----------

  function updateEntry(ei, patch) {
    const vis = getVisualizers();
    const entries = vis.entries.map((e, i) => (i === ei ? { ...e, ...patch } : e));
    persist({ ...vis, entries });
  }

  function mutateVisuals(entry, visuals) {
    entry.visuals = visuals;
    saveOnly(getVisualizers());
  }

  function updateMapping(ei, mi, patch) {
    const entry = getVisualizers().entries[ei];
    const mappings = ((entry.audio && entry.audio.mappings) || []).map((m, i) =>
      i === mi ? { ...m, ...patch } : m
    );
    updateEntry(ei, { audio: { mappings } });
  }

  function removeMapping(ei, mi) {
    const entry = getVisualizers().entries[ei];
    const mappings = ((entry.audio && entry.audio.mappings) || []).filter((_, i) => i !== mi);
    updateEntry(ei, { audio: mappings.length ? { mappings } : undefined });
  }

  function renderAudioEditor(entry, ei) {
    const box = h('div', { class: 'viz-subeditor' });
    const params = audioParamsFor(entry.layer);
    const audioNames = ((getSetup().audio || {}).inputs || []).map((i) => i.name);
    const mappings = (entry.audio && entry.audio.mappings) || [];
    box.appendChild(
      hint('attach an audio input to a layer parameter — the input RMS (scaled by amount) drives it live. params available per layer are defined in src/core/audio-params.js.')
    );
    if (!audioNames.length) {
      box.appendChild(
        hint('no audio inputs configured — add them in the setup tab (audio bridge section) first.')
      );
    }
    mappings.forEach((m, mi) => {
      const inputOptions =
        !m.input || audioNames.includes(m.input)
          ? audioNames.map((n) => [n, n])
          : [[m.input, `${m.input} (missing)`], ...audioNames.map((n) => [n, n])];
      const rowEl = h('div', { class: 'viz-row' });
      rowEl.append(
        h('span', { class: 'viz-type' }, 'input'),
        select(inputOptions, m.input || '', (value) => updateMapping(ei, mi, { input: value })),
        h('span', { class: 'viz-type' }, 'param'),
        select(
          params.map((p) => [p.id, p.label]),
          m.param,
          (value) => updateMapping(ei, mi, { param: value })
        ),
        h('span', {}, 'amount'),
        numberInput(m.amount === undefined ? 1 : m.amount, (v) => {
          updateMapping(ei, mi, { amount: v });
        }, { min: 0, max: 2, step: 0.05 }),
        button('remove', () => removeMapping(ei, mi))
      );
      box.appendChild(rowEl);
    });
    box.appendChild(
      button('add audio mapping', () => {
        const next = mappings.map((m) => ({ ...m }));
        next.push({ input: audioNames[0] || '', param: params[0].id, amount: 1 });
        updateEntry(ei, { audio: { mappings: next } });
      })
    );
    return box;
  }

  function renderVisualsEditor(entry, ei) {
    const box = h('div', { class: 'viz-subeditor' });
    const models = VIZ_MODELS[entry.layer];
    if (!models) {
      box.appendChild(hint(`layer "${entry.layer}" has no per-channel models`));
      return box;
    }
    const setup = getSetup();
    const sourceGroup = setup.groups.find((g) => g.id === entry.source);
    const visuals = entry.visuals || [];

    visuals.forEach((vizEntry, vi) => {
      const rowEl = h('div', { class: 'viz-row' });
      const chInput = numberInput(vizEntry.channel, (value) => {
        const next = visuals.map((v, i) => (i === vi ? { ...v, channel: value } : v));
        updateEntry(ei, { visuals: next });
      }, { min: 1, max: 16, step: 1 });
      const typeLabel = h('span', { class: 'viz-type' }, `type: ${entry.layer}`);
      const subtypeSelect = select(
        Object.keys(models.subtypes).map((k) => [k, k]),
        vizEntry.subtype,
        (value) => {
          const next = visuals.map((v, i) =>
            i === vi
              ? {
                  ...v,
                  subtype: value,
                  params: Object.fromEntries(
                    Object.entries(models.subtypes[value].defaults).map(([k, val]) => [k, String(val)])
                  )
                }
              : v
          );
          updateEntry(ei, { visuals: next });
        }
      );
      const paramsEl = h('span', { class: 'viz-params' });
      renderParams(vizEntry, paramsEl, () => {
        const next = visuals.slice();
        next[vi] = vizEntry;
        mutateVisuals(entry, next);
      });
      const addParamBtn = button('+ param', () => {
        vizEntry.params = { ...(vizEntry.params || {}), '': '' };
        mutateVisuals(entry, visuals.slice());
        render();
      });
      const removeBtn = button('remove', () => {
        updateEntry(ei, { visuals: visuals.filter((_, i) => i !== vi) });
      });
      rowEl.append(
        h('span', { class: 'viz-ch-label' }, 'ch'),
        chInput,
        typeLabel,
        subtypeSelect,
        paramsEl,
        addParamBtn,
        removeBtn
      );
      box.appendChild(rowEl);
    });

    const sourceChannels = sourceGroup ? sourceGroup.channels : [];
    const used = new Set(visuals.map((v) => v.channel));
    const freeChannel = sourceChannels.find((ch) => !used.has(ch));
    box.appendChild(
      button('add channel viz', () => {
        const subtype = Object.keys(models.subtypes)[0];
        const entryNext = {
          channel: freeChannel === undefined ? (sourceChannels[0] || 1) : freeChannel,
          type: entry.layer,
          subtype,
          params: Object.fromEntries(
            Object.entries(models.subtypes[subtype].defaults).map(([k, v]) => [k, String(v)])
          )
        };
        updateEntry(ei, { visuals: [...visuals, entryNext] });
      })
    );
    return box;
  }

  function renderParams(vizEntry, container, onChanged) {
    container.replaceChildren();
    const params = vizEntry.params || {};
    for (const [key, value] of Object.entries(params)) {
      const wrap = h('span', { class: 'viz-param' });
      const keyInput = textInput(key, (newValue) => {
        const newKey = newValue.trim();
        const rebuilt = {};
        let replaced = false;
        for (const [k, v] of Object.entries(vizEntry.params || {})) {
          if (k === key && !replaced) {
            rebuilt[newKey] = v;
            replaced = true;
          } else rebuilt[k] = v;
        }
        vizEntry.params = rebuilt;
        onChanged();
        render();
      }, { placeholder: 'key' });
      const valueInput = textInput(String(value), (newValue) => {
        vizEntry.params[key] = newValue;
        onChanged();
      }, { placeholder: 'value' });
      valueInput.addEventListener('input', () => {
        vizEntry.params[key] = valueInput.value;
        onChanged();
      });
      wrap.append(keyInput, valueInput);
      if (/^#[0-9a-f]{6}$/i.test(String(value))) {
        const swatch = h('input', { type: 'color' });
        swatch.value = String(value);
        swatch.addEventListener('input', () => {
          valueInput.value = swatch.value;
          vizEntry.params[key] = swatch.value;
          onChanged();
        });
        wrap.append(swatch);
      }
      wrap.append(
        button('×', () => {
          delete vizEntry.params[key];
          onChanged();
          render();
        }, { title: 'remove parameter' })
      );
      container.appendChild(wrap);
    }
  }

  function renderScene() {
    const vis = getVisualizers();
    const setup = getSetup();
    sceneEl.replaceChildren();

    const cam = vis.camera || {};
    sceneEl.appendChild(
      row(
        h('span', { class: 'panel-label' }, 'camera'),
        select(
          [
            ['tunnel', 'tunnel'],
            ['score', 'score'],
            ['travel', 'travel'],
            ['orbit', 'orbit'],
            ['fly', 'fly']
          ],
          cam.view || 'tunnel',
          (value) => persist({ ...vis, camera: { ...cam, view: value } })
        ),
        h('span', {}, 'travel period (s)'),
        numberInput(cam.travelPeriod === undefined ? 12 : cam.travelPeriod, (v) => {
          persist({ ...vis, camera: { ...cam, travelPeriod: v } });
        }, { min: 1, max: 120, step: 1 }),
        h('span', {}, 'zoom'),
        numberInput(cam.travelZoom === undefined ? 0.35 : cam.travelZoom, (v) => {
          persist({ ...vis, camera: { ...cam, travelZoom: v } });
        }, { min: 0, max: 2, step: 0.05 }),
        h('span', { class: 'panel-hint' }, 'travel flies between the views, zooming in/out, centered on the drumcube position; score is a fixed side view; orbit/fly navigate freely (buttons in the viz overlay)')
      )
    );

    sceneEl.appendChild(
      row(
        h('span', { class: 'panel-label' }, 'background'),
        colorInput(vis.background, (value) => {
          persist({ ...vis, background: value });
        })
      )
    );

    vis.entries.forEach((entry, ei) => {
      const layerOptions = knownLayers.map((l) => [l, l]);
      const sourceOptions = setup.groups.map((g) => [g.id, g.id]);
      if (entry.source && !sourceOptions.some(([v]) => v === entry.source)) {
        sourceOptions.push([entry.source, `${entry.source} (missing)`]);
      }
      const hasPresets = Boolean(PRESET_TYPES[entry.layer]);
      const presetOptions = hasPresets
        ? [['', 'layer default'], ...Object.keys(loadPresets(entry.layer)).map((n) => [n, n])]
        : [];

      const mainRow = h('div', { class: 'panel-row entry-row' });
      mainRow.append(
        textInput(entry.id, (value) => updateEntry(ei, { id: value.trim() }), { placeholder: 'id' }),
        select(layerOptions, entry.layer, (value) => updateEntry(ei, { layer: value })),
        select(sourceOptions, entry.source, (value) => updateEntry(ei, { source: value })),
        hasPresets
          ? select(presetOptions, entry.preset || '', (value) => updateEntry(ei, { preset: value || undefined }))
          : null,
        colorInput(entry.color || '#ffffff', (value) => updateEntry(ei, { color: value })),
        VIZ_MODELS[entry.layer]
          ? button(expanded.has(entry.id) ? 'hide visuals' : 'visuals', () => {
              if (expanded.has(entry.id)) expanded.delete(entry.id);
              else expanded.add(entry.id);
              render();
            })
          : null,
        audioParamsFor(entry.layer).length
          ? button(audioExpanded.has(entry.id) ? 'hide audio' : 'audio', () => {
              if (audioExpanded.has(entry.id)) audioExpanded.delete(entry.id);
              else audioExpanded.add(entry.id);
              render();
            })
          : null,
        button('remove', () => {
          const next = getVisualizers();
          persist({ ...next, entries: next.entries.filter((_, i) => i !== ei) });
        })
      );
      sceneEl.appendChild(mainRow);

      if (expanded.has(entry.id) && VIZ_MODELS[entry.layer]) {
        sceneEl.appendChild(renderVisualsEditor(entry, ei));
      }
      if (audioExpanded.has(entry.id) && audioParamsFor(entry.layer).length) {
        sceneEl.appendChild(renderAudioEditor(entry, ei));
      }
    });

    sceneEl.appendChild(
      button('add visualizer', () => {
        const next = getVisualizers();
        const id = `viz-${next.entries.length + 1}`;
        persist({
          ...next,
          entries: [
            ...next.entries,
            {
              id,
              layer: knownLayers[0],
              source: setup.groups[0] ? setup.groups[0].id : '',
              color: '#ffffff'
            }
          ]
        });
      })
    );
  }

  // ---------- presets ----------

  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }

  function setPath(obj, path, value) {
    const keys = path.split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      if (cur[keys[i]] == null || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {};
      cur = cur[keys[i]];
    }
    cur[keys[keys.length - 1]] = value;
  }

  function channelOptions() {
    const entry = getVisualizers().entries.find((e) => e.id === presetEntryId);
    if (entry) {
      const g = getSetup().groups.find((g) => g.id === entry.source);
      if (g && g.channels.length) {
        return [...g.channels].sort((a, b) => a - b).map((ch) => [String(ch), `ch ${ch}`]);
      }
    }
    return Array.from({ length: 16 }, (_, i) => [String(i + 1), `ch ${i + 1}`]);
  }

  function getBinding(path) {
    return (presetDraft.ccBindings || []).find((b) => b.path === path) || null;
  }

  function bindCc(path, cc) {
    const spec = ccParamSpec(presetType, path);
    const bindings = (presetDraft.ccBindings || []).filter((b) => b.path !== path);
    bindings.push({
      path,
      channel: cc.channel,
      number: cc.number,
      curve: spec ? { min: spec.min, max: spec.max, type: spec.type } : null
    });
    presetDraft.ccBindings = bindings;
  }

  function cancelLearn() {
    if (learningPath != null && midiLearn) midiLearn.cancel();
    learningPath = null;
  }

  function startLearn(path) {
    if (!midiLearn) return;
    if (learningPath === path) {
      cancelLearn();
      renderPresetEditor();
      setStatus('learn cancelled');
      return;
    }
    if (!getSetup().devices.some((d) => d.role === 'controller')) {
      setStatus('no controller device assigned — set one in the setup tab first');
      return;
    }
    cancelLearn();
    learningPath = path;
    renderPresetEditor();
    setStatus(`listening — send a CC on your controller for "${ccParamSpec(presetType, path).label}"`);
    midiLearn.start(({ channel, number }) => {
      learningPath = null;
      bindCc(path, { channel, number });
      renderPresetEditor();
      setStatus(`learned cc ${channel}·${number} → ${path} — save the preset to apply`);
    });
  }

  function learnControl(path) {
    const spec = ccParamSpec(presetType, path);
    if (!spec || !midiLearn) return null;
    const binding = getBinding(path);
    const learning = learningPath === path;
    const wrap = h('span', { class: 'learn-wrap' });
    wrap.appendChild(
      button(
        learning ? 'listening…' : binding ? `cc ${binding.channel}·${binding.number}` : 'learn',
        () => startLearn(path),
        {
          class: 'learn' + (learning ? ' learning' : ''),
          title: `midi learn "${spec.label}" — listen for a CC on a controller device (maps 0-127 to ${spec.min}-${spec.max}, ${spec.type} curve)`
        }
      )
    );
    if (binding && !learning) {
      wrap.appendChild(
        button('×', () => {
          presetDraft.ccBindings = (presetDraft.ccBindings || []).filter((b) => b.path !== path);
          renderPresetEditor();
          setStatus(`removed cc binding for ${path}`);
        }, { title: 'remove cc binding' })
      );
    }
    return wrap;
  }

  function makeField(spec) {
    const wrap = h('label', { class: 'pf' }, h('span', {}, spec.label));
    const value = getPath(presetDraft, spec.path);
    if (spec.type === 'checkbox') {
      wrap.appendChild(checkbox(!!value, (checked) => setPath(presetDraft, spec.path, checked)));
    } else if (spec.type === 'select') {
      wrap.appendChild(
        select(spec.opts.options.map((o) => [o, o]), value, (v) => setPath(presetDraft, spec.path, v))
      );
    } else if (spec.type === 'color') {
      wrap.appendChild(colorInput(value, (v) => setPath(presetDraft, spec.path, v)));
    } else if (spec.type === 'slider') {
      const range = h('input', {
        type: 'range',
        min: spec.opts.min,
        max: spec.opts.max,
        step: spec.opts.step
      });
      range.value = value == null ? String(spec.opts.min) : String(value);
      const out = h('span', { class: 'slider-val' }, range.value);
      range.addEventListener('input', () => {
        out.textContent = range.value;
        setPath(presetDraft, spec.path, Number(range.value));
      });
      wrap.append(range, out);
      const lc = learnControl(spec.path);
      if (lc) wrap.appendChild(lc);
    } else if (spec.type === 'channel') {
      const opts = channelOptions();
      let val = Number(value);
      if (!opts.some(([v]) => v === String(val))) {
        val = Number(opts[0][0]);
        setPath(presetDraft, spec.path, val);
      }
      wrap.appendChild(select(opts, String(val), (v) => setPath(presetDraft, spec.path, Number(v))));
    } else {
      wrap.appendChild(
        numberInput(value, (v) => setPath(presetDraft, spec.path, v), {
          min: spec.opts && spec.opts.min,
          max: spec.opts && spec.opts.max,
          step: spec.opts && spec.opts.step,
          placeholder: spec.opts && spec.opts.placeholder,
          nullable: spec.opts && spec.opts.nullable
        })
      );
    }
    return wrap;
  }

  function commonParamFields(key) {
    return [
      { label: 'channel', path: `params.${key}.trigger.channel`, type: 'channel' },
      { label: 'note', path: `params.${key}.trigger.note`, type: 'number', opts: { min: 0, max: 127, step: 1, nullable: true, placeholder: 'any' } },
      { label: 'attack', path: `params.${key}.attack`, type: 'slider', opts: { min: 0.01, max: 4, step: 0.01 } },
      { label: 'release', path: `params.${key}.release`, type: 'slider', opts: { min: 0.01, max: 4, step: 0.01 } },
      { label: 'velocity', path: `params.${key}.useVelocity`, type: 'checkbox' }
    ];
  }

  const PARAM_SECTIONS = [
    {
      title: 'cube (pos -1..1 = screen edges, 0 = center, z = depth; world pos = pos × scale)',
      fields: [
        { label: 'size', path: 'cube.size', type: 'slider', opts: { min: 0.1, max: 5, step: 0.05 } },
        { label: 'pos x', path: 'cube.position.0', type: 'slider', opts: { min: -1, max: 1, step: 0.01 } },
        { label: 'pos y', path: 'cube.position.1', type: 'slider', opts: { min: -1, max: 1, step: 0.01 } },
        { label: 'pos z', path: 'cube.position.2', type: 'slider', opts: { min: -1, max: 1, step: 0.01 } },
        { label: 'scale', path: 'cube.scale', type: 'number', opts: { min: 0.5, max: 20, step: 0.5 } },
        { label: 'color', path: 'cube.color', type: 'color' },
        { label: 'spin', path: 'cube.spin', type: 'slider', opts: { min: -5, max: 5, step: 0.1 } },
        { label: 'wireframe', path: 'cube.wireframe', type: 'checkbox' }
      ]
    },
    {
      title: 'param 1 · size (envelope scales the cube)',
      fields: [
        ...commonParamFields('size'),
        { label: 'hit scale', path: 'params.size.hitScale', type: 'slider', opts: { min: -5, max: 5, step: 0.05 } }
      ]
    },
    {
      title: 'param 2 · rotation',
      fields: [
        ...commonParamFields('rotation'),
        { label: 'amount (rad)', path: 'params.rotation.amount', type: 'slider', opts: { min: 0, max: 12.57, step: 0.01 } },
        { label: 'mode', path: 'params.rotation.mode', type: 'select', opts: { options: ['spring', 'stay'] } },
        { label: 'axis x', path: 'params.rotation.axis.0', type: 'number', opts: { min: -1, max: 1, step: 0.1 } },
        { label: 'axis y', path: 'params.rotation.axis.1', type: 'number', opts: { min: -1, max: 1, step: 0.1 } },
        { label: 'axis z', path: 'params.rotation.axis.2', type: 'number', opts: { min: -1, max: 1, step: 0.1 } },
        { label: 'random axis', path: 'params.rotation.randomAxis', type: 'checkbox' },
        { label: 'spring decay', path: 'params.rotation.springDecay', type: 'number', opts: { min: 0.1, max: 30, step: 0.1 } },
        { label: 'spring freq', path: 'params.rotation.springFreq', type: 'number', opts: { min: 0, max: 10, step: 0.1 } }
      ]
    },
    {
      title: 'param 3 · noise (vertex displacement)',
      fields: [
        ...commonParamFields('noise'),
        { label: 'vertex', path: 'params.noise.vertex', type: 'number', opts: { min: 0, max: 7, step: 1 } },
        { label: 'scale', path: 'params.noise.scale', type: 'slider', opts: { min: 0, max: 2, step: 0.01 } },
        { label: 'return to origin', path: 'params.noise.returnToOrigin', type: 'checkbox' }
      ]
    },
    {
      title: 'param 4 · shake (jitter + blur ghosts + color shift)',
      fields: [
        ...commonParamFields('shake'),
        { label: 'amount', path: 'params.shake.amount', type: 'slider', opts: { min: 0, max: 1, step: 0.01 } },
        { label: 'freq (hz)', path: 'params.shake.freq', type: 'slider', opts: { min: 1, max: 120, step: 1 } },
        { label: 'ghosts', path: 'params.shake.ghosts', type: 'number', opts: { min: 0, max: 8, step: 1 } },
        { label: 'ghost opacity', path: 'params.shake.ghostOpacity', type: 'number', opts: { min: 0, max: 0.8, step: 0.01 } },
        { label: 'color shift (deg)', path: 'params.shake.colorShift', type: 'number', opts: { min: 0, max: 360, step: 1 } }
      ]
    }
  ];

  const PARTICLE_SECTIONS = [
    {
      title: 'emitter (position)',
      fields: [
        { label: 'center x', path: 'emitter.center.0', type: 'number', opts: { min: -10, max: 10, step: 0.1 } },
        { label: 'center y', path: 'emitter.center.1', type: 'number', opts: { min: -10, max: 10, step: 0.1 } },
        { label: 'center z', path: 'emitter.center.2', type: 'number', opts: { min: -10, max: 10, step: 0.1 } },
        { label: 'bounds', path: 'emitter.bounds', type: 'slider', opts: { min: 0.5, max: 20, step: 0.5 } },
        { label: 'axis x', path: 'emitter.axis.0', type: 'number', opts: { min: -1, max: 1, step: 0.1 } },
        { label: 'axis y', path: 'emitter.axis.1', type: 'number', opts: { min: -1, max: 1, step: 0.1 } },
        { label: 'axis z', path: 'emitter.axis.2', type: 'number', opts: { min: -1, max: 1, step: 0.1 } }
      ]
    },
    {
      title: 'particles',
      fields: [
        { label: 'max', path: 'particles.max', type: 'number', opts: { min: 10, max: 20000, step: 10 } },
        { label: 'speed', path: 'particles.speed', type: 'slider', opts: { min: 0.1, max: 10, step: 0.1 } },
        { label: 'rate /s', path: 'particles.rate', type: 'slider', opts: { min: 1, max: 500, step: 1 } },
        { label: 'life (s)', path: 'particles.life', type: 'slider', opts: { min: 0.05, max: 5, step: 0.05 } },
        { label: 'spread', path: 'particles.spread', type: 'slider', opts: { min: 0, max: 1, step: 0.05 } },
        { label: 'grav x', path: 'particles.gravity.0', type: 'number', opts: { min: -10, max: 10, step: 0.1 } },
        { label: 'grav y', path: 'particles.gravity.1', type: 'slider', opts: { min: -10, max: 10, step: 0.1 } },
        { label: 'grav z', path: 'particles.gravity.2', type: 'number', opts: { min: -10, max: 10, step: 0.1 } },
        { label: 'color', path: 'particles.color', type: 'color' },
        { label: 'fade', path: 'particles.fade', type: 'checkbox' },
        { label: 'additive', path: 'particles.additive', type: 'checkbox' },
        { label: 'rate vel', path: 'particles.rateVelScale', type: 'number', opts: { min: 0, max: 5, step: 0.1 } },
        { label: 'speed vel', path: 'particles.speedVelScale', type: 'number', opts: { min: 0, max: 5, step: 0.1 } },
        { label: 'size vel', path: 'particles.sizeVelScale', type: 'number', opts: { min: 0, max: 5, step: 0.1 } },
        { label: 'life vel', path: 'particles.lifeVelScale', type: 'number', opts: { min: 0, max: 5, step: 0.1 } },
        { label: 'cc2 hue°', path: 'particles.cc2HueShift', type: 'slider', opts: { min: 0, max: 360, step: 1 } }
      ]
    },
    {
      title: 'note mapping',
      fields: [
        { label: 'note min', path: 'mapping.noteMin', type: 'number', opts: { min: 0, max: 127, step: 1 } },
        { label: 'note max', path: 'mapping.noteMax', type: 'number', opts: { min: 0, max: 127, step: 1 } }
      ]
    }
  ];

  const TUNNEL_SECTIONS = [
    {
      title: 'tunnel',
      fields: [
        { label: 'beats / bar', path: 'tunnel.beatsPerBar', type: 'number', opts: { min: 1, max: 16, step: 1 } },
        { label: 'speed (u/s)', path: 'tunnel.speed', type: 'slider', opts: { min: 0.1, max: 20, step: 0.1 } },
        { label: 'radius', path: 'tunnel.radius', type: 'slider', opts: { min: 0.5, max: 10, step: 0.1 } },
        { label: 'z near', path: 'tunnel.zNear', type: 'number', opts: { min: 0, max: 10, step: 0.1 } },
        { label: 'fog near', path: 'tunnel.fogNear', type: 'number', opts: { min: 0, max: 50, step: 1 } },
        { label: 'fog far', path: 'tunnel.fogFar', type: 'number', opts: { min: 5, max: 200, step: 1 } },
        { label: 'pitch min', path: 'tunnel.pitchMin', type: 'number', opts: { min: 0, max: 127, step: 1 } },
        { label: 'pitch max', path: 'tunnel.pitchMax', type: 'number', opts: { min: 0, max: 127, step: 1 } },
        { label: 'pitch spread', path: 'tunnel.pitchSpread', type: 'slider', opts: { min: 0.1, max: 6.28, step: 0.05 } },
        { label: 'node size', path: 'tunnel.nodeSize', type: 'number', opts: { min: 0.01, max: 2, step: 0.01 } },
        { label: 'note thickness', path: 'tunnel.noteThickness', type: 'slider', opts: { min: 0.01, max: 1, step: 0.01 } },
        { label: 'ring color', path: 'tunnel.ringColor', type: 'color' },
        { label: 'reactivity', path: 'tunnel.reactivity', type: 'slider', opts: { min: 0, max: 3, step: 0.05 } }
      ]
    }
  ];

  function renderTypesSection() {
    const box = h('div', { class: 'preset-section' }, h('h3', {}, 'base shapes (particle types)'));
    box.appendChild(
      hint('particles spawn from a position (note pitch maps along the emitter axis inside the bounds cube) and take one of these forms, picked by weight. lines: a 3D sequence of segments (orthogonal or free angles) inside a cube; parallels: a set of parallel lines; plane: a quad; dot: a point sprite. orientation strict = axis-aligned, free = tilted by rotation.')
    );
    const types = presetDraft.types || [];
    types.forEach((t, ti) => {
      const rowEl = h('div', { class: 'viz-row' });
      rowEl.append(
        h('span', { class: 'viz-type' }, 'type'),
        select(
          [['dot', 'dot'], ['line', 'line'], ['parallels', 'parallels'], ['plane', 'plane']],
          t.type,
          (value) => {
            const next = { type: value, weight: t.weight === undefined ? 1 : t.weight };
            if (value === 'dot') {
              next.size = t.size === undefined ? 0.1 : t.size;
            } else {
              next.scale = t.scale === undefined ? 0.3 : t.scale;
              next.orientation = t.orientation || 'strict';
              next.rotation = t.rotation ? [...t.rotation] : [0, 0, 0];
              if (value === 'line') {
                next.angles = t.angles || 'orthogonal';
                next.segments = t.segments === undefined ? 4 : t.segments;
                next.seed = t.seed === undefined ? 1 : t.seed;
              }
              if (value === 'parallels') next.count = t.count === undefined ? 4 : t.count;
            }
            types[ti] = next;
            renderPresetEditor();
          }
        )
      );
      rowEl.append(
        h('span', {}, 'weight'),
        numberInput(t.weight === undefined ? 1 : t.weight, (v) => {
          t.weight = v;
        }, { min: 0, max: 10, step: 0.5 })
      );
      if (t.type === 'dot') {
        rowEl.append(
          h('span', {}, 'size'),
          numberInput(t.size === undefined ? 0.1 : t.size, (v) => {
            t.size = v;
          }, { min: 0.01, max: 1, step: 0.01 })
        );
      } else {
        rowEl.append(
          h('span', {}, 'scale'),
          numberInput(t.scale === undefined ? 0.3 : t.scale, (v) => {
            t.scale = v;
          }, { min: 0.05, max: 5, step: 0.05 }),
          h('span', {}, 'orient'),
          select(
            [['strict', 'strict'], ['free', 'free']],
            t.orientation || 'strict',
            (v) => {
              t.orientation = v;
              renderPresetEditor();
            }
          )
        );
        if (t.orientation === 'free') {
          rowEl.append(
            h('span', {}, 'rot°'),
            numberInput((t.rotation || [0, 0, 0])[0], (v) => {
              t.rotation = t.rotation || [0, 0, 0];
              t.rotation[0] = v;
            }, { min: -180, max: 180, step: 1 }),
            numberInput((t.rotation || [0, 0, 0])[1], (v) => {
              t.rotation = t.rotation || [0, 0, 0];
              t.rotation[1] = v;
            }, { min: -180, max: 180, step: 1 }),
            numberInput((t.rotation || [0, 0, 0])[2], (v) => {
              t.rotation = t.rotation || [0, 0, 0];
              t.rotation[2] = v;
            }, { min: -180, max: 180, step: 1 })
          );
        }
        if (t.type === 'line') {
          rowEl.append(
            h('span', {}, 'angles'),
            select(
              [['orthogonal', 'orthogonal'], ['free', 'free']],
              t.angles || 'orthogonal',
              (v) => {
                t.angles = v;
              }
            ),
            h('span', {}, 'segments'),
            numberInput(t.segments === undefined ? 4 : t.segments, (v) => {
              t.segments = v;
            }, { min: 1, max: 64, step: 1 }),
            h('span', {}, 'seed'),
            numberInput(t.seed === undefined ? 1 : t.seed, (v) => {
              t.seed = v;
            }, { min: 0, max: 999999, step: 1 })
          );
        }
        if (t.type === 'parallels') {
          rowEl.append(
            h('span', {}, 'lines'),
            numberInput(t.count === undefined ? 4 : t.count, (v) => {
              t.count = v;
            }, { min: 1, max: 32, step: 1 })
          );
        }
      }
      rowEl.append(
        button('remove', () => {
          types.splice(ti, 1);
          renderPresetEditor();
        }, { title: 'remove type' })
      );
      box.appendChild(rowEl);
    });
    box.appendChild(
      button('add particle type', () => {
        types.push({ type: 'dot', weight: 1, size: 0.1 });
        renderPresetEditor();
      })
    );
    return box;
  }

  function renderPresetEditor() {
    const sections =
      presetType === 'particles'
        ? PARTICLE_SECTIONS
        : presetType === 'tunnel'
          ? TUNNEL_SECTIONS
          : PARAM_SECTIONS;
    presetEditorEl.replaceChildren();
    for (const section of sections) {
      const box = h('div', { class: 'preset-section' }, h('h3', {}, section.title));
      for (const spec of section.fields) {
        box.appendChild(makeField(spec));
      }
      presetEditorEl.appendChild(box);
    }
    if (presetType === 'particles') {
      presetEditorEl.appendChild(renderTypesSection());
    }
  }

  function renderEntrySelect() {
    entrySelectEl.replaceChildren();
    const standalone = h('option', { value: '' }, 'standalone');
    if (!presetEntryId) standalone.selected = true;
    entrySelectEl.appendChild(standalone);
    const entries = getVisualizers().entries;
    if (presetEntryId && !entries.some((e) => e.id === presetEntryId)) presetEntryId = '';
    for (const e of entries) {
      const opt = h('option', { value: e.id }, `${e.id} (${e.layer})`);
      if (e.id === presetEntryId) opt.selected = true;
      entrySelectEl.appendChild(opt);
    }
  }

  function renderPresetControls() {
    presetTypeEl.replaceChildren();
    for (const [key, t] of Object.entries(PRESET_TYPES)) {
      const opt = h('option', { value: key }, t.label);
      if (key === presetType) opt.selected = true;
      presetTypeEl.appendChild(opt);
    }

    const currentPreset = presetSelectEl.value;
    presetSelectEl.replaceChildren();
    for (const name of Object.keys(loadPresets(presetType))) {
      const opt = h('option', { value: name }, name + (isBundled(presetType, name) ? ' (bundled)' : ''));
      presetSelectEl.appendChild(opt);
    }
    if (currentPreset && [...presetSelectEl.options].some((o) => o.value === currentPreset)) {
      presetSelectEl.value = currentPreset;
    }

    assignSelectEl.replaceChildren();
    for (const entry of getVisualizers().entries) {
      const opt = h('option', { value: entry.id }, entry.id);
      assignSelectEl.appendChild(opt);
    }
    renderEntrySelect();
  }

  function loadPresetIntoDraft(name) {
    presetDraft = getResolvedPreset(presetType, name);
    presetNameEl.value = presetDraft.name;
    renderPresetEditor();
  }

  entrySelectEl.addEventListener('change', () => {
    cancelLearn();
    presetEntryId = entrySelectEl.value;
    const entry = getVisualizers().entries.find((e) => e.id === presetEntryId);
    if (!entry) {
      renderPresetEditor();
      return;
    }
    if (!PRESET_TYPES[entry.layer]) {
      setStatus(`layer "${entry.layer}" has no presets — pick a drumcube / particles / tunnel entry`);
      renderPresetEditor();
      return;
    }
    presetType = entry.layer;
    renderPresetControls();
    loadPresetIntoDraft(entry.preset || Object.keys(loadPresets(presetType))[0]);
    setStatus('');
  });

  presetTypeEl.addEventListener('change', () => {
    cancelLearn();
    presetType = presetTypeEl.value;
    presetEntryId = '';
    renderPresetControls();
    loadPresetIntoDraft(presetSelectEl.value || Object.keys(loadPresets(presetType))[0]);
    setStatus('');
  });

  presetSelectEl.addEventListener('change', () => {
    cancelLearn();
    loadPresetIntoDraft(presetSelectEl.value);
    setStatus('');
  });

  presetSaveEl.addEventListener('click', () => {
    const name = presetNameEl.value.trim();
    if (!name) {
      setStatus('preset needs a name');
      return;
    }
    const result = validatePreset(presetType, { ...presetDraft, name });
    if (!result.ok) {
      setStatus(`invalid preset: ${result.errors.join('; ')}`);
      return;
    }
    try {
      savePreset(presetType, result.preset);
    } catch (err) {
      setStatus(err.message);
      return;
    }
    presetDraft = result.preset;
    renderPresetControls();
    presetSelectEl.value = name;
    const entry = getVisualizers().entries.find((e) => e.id === presetEntryId);
    if (entry && entry.preset !== name) {
      const vis = getVisualizers();
      persist({
        ...vis,
        entries: vis.entries.map((e) => (e.id === entry.id ? { ...e, preset: name } : e))
      });
      setStatus(`saved preset "${name}" — applied to "${entry.id}"`);
    } else {
      onPresetsChanged();
      setStatus(`saved preset "${name}"`);
    }
  });

  presetDeleteEl.addEventListener('click', () => {
    const name = presetSelectEl.value;
    cancelLearn();
    try {
      deletePreset(presetType, name);
    } catch (err) {
      setStatus(err.message);
      return;
    }
    renderPresetControls();
    loadPresetIntoDraft(presetSelectEl.value || Object.keys(bundledPresets(presetType))[0]);
    onPresetsChanged();
    setStatus(`deleted preset "${name}"`);
  });

  presetDownloadEl.addEventListener('click', () => {
    const result = validatePreset(presetType, presetDraft);
    if (!result.ok) {
      setStatus(`invalid preset: ${result.errors.join('; ')}`);
      return;
    }
    const blob = new Blob([JSON.stringify(result.preset, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a');
    a.href = url;
    a.download = `${presetType}-${result.preset.name}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatus('downloaded preset JSON');
  });

  presetImportBtnEl.addEventListener('click', () => presetImportEl.click());

  presetImportEl.addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const result = validatePreset(presetType, parsed);
      if (!result.ok) {
        setStatus(`import failed: ${result.errors.join('; ')}`);
        return;
      }
      presetDraft = result.preset;
      presetNameEl.value = presetDraft.name;
      renderPresetControls();
      renderPresetEditor();
      setStatus(`imported "${result.preset.name}" (not saved yet — press save)`);
    } catch {
      setStatus('import failed: invalid JSON');
    }
    ev.target.value = '';
  });

  presetResetEl.addEventListener('click', () => {
    loadPresetIntoDraft(Object.keys(bundledPresets(presetType))[0]);
    setStatus('loaded bundled default into editor');
  });

  presetAssignBtnEl.addEventListener('click', () => {
    const entryId = assignSelectEl.value;
    const vis = getVisualizers();
    const ei = vis.entries.findIndex((e) => e.id === entryId);
    if (ei < 0) {
      setStatus('no visualizer selected');
      return;
    }
    const entries = vis.entries.map((e, i) =>
      i === ei ? { ...e, layer: presetType, preset: presetDraft.name } : e
    );
    persist({ ...vis, entries });
    setStatus(`"${entryId}" now uses ${presetType} preset "${presetDraft.name}"`);
  });

  // ---------- layout ----------

  function buildLayout() {
    el.replaceChildren();
    el.appendChild(sectionBox('scene', hint('each visualizer picks a layer type, a source channel group from the setup tab, and its parameters. changes apply live.'), sceneEl));
    presetBarEl.replaceChildren(
      h('span', {}, 'for'),
      entrySelectEl,
      h('span', {}, 'type'),
      presetTypeEl,
      h('span', {}, 'preset'),
      presetSelectEl,
      h('span', {}, 'name'),
      presetNameEl,
      presetSaveEl,
      presetDeleteEl,
      presetDownloadEl,
      presetImportBtnEl,
      presetImportEl,
      presetResetEl
    );
    el.appendChild(
      sectionBox(
        'presets',
        hint('preset-driven layers: drumcube, melody particles, score tunnel. pick a visualizer entry to edit its preset — channel dropdowns then list that entry\'s source-group channels. press "learn" next to a slider and send a CC on your controller device to bind it (0-127 maps onto the slider range, exponential for time/size/rate params). saved presets live in localStorage; downloading/importing JSON keeps them portable. saving while an entry is selected applies it to that entry.'),
        presetBarEl,
        row(h('span', {}, 'apply to'), assignSelectEl, presetAssignBtnEl),
        presetEditorEl
      )
    );
    el.appendChild(statusEl);
  }

  function render() {
    buildLayout();
    renderScene();
    renderPresetControls();
  }

  render();

  return { render, setStatus };
}