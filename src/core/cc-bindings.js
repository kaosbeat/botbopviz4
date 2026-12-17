export const CC_PARAMS = {
  drumcube: {
    'cube.size': { label: 'cube size', min: 0.1, max: 5, type: 'exp' },
    'cube.position.0': { label: 'pos x', min: -1, max: 1, type: 'lin' },
    'cube.position.1': { label: 'pos y', min: -1, max: 1, type: 'lin' },
    'cube.position.2': { label: 'pos z', min: -1, max: 1, type: 'lin' },
    'cube.spin': { label: 'spin', min: -5, max: 5, type: 'lin' },
    'params.size.attack': { label: 'attack', min: 0.01, max: 4, type: 'exp' },
    'params.size.release': { label: 'release', min: 0.01, max: 4, type: 'exp' },
    'params.size.hitScale': { label: 'hit scale', min: -5, max: 5, type: 'lin' },
    'params.rotation.attack': { label: 'attack', min: 0.01, max: 4, type: 'exp' },
    'params.rotation.release': { label: 'release', min: 0.01, max: 4, type: 'exp' },
    'params.rotation.amount': { label: 'amount', min: 0, max: 12.57, type: 'lin' },
    'params.noise.attack': { label: 'attack', min: 0.01, max: 4, type: 'exp' },
    'params.noise.release': { label: 'release', min: 0.01, max: 4, type: 'exp' },
    'params.noise.scale': { label: 'scale', min: 0, max: 2, type: 'lin' },
    'params.shake.attack': { label: 'attack', min: 0.01, max: 4, type: 'exp' },
    'params.shake.release': { label: 'release', min: 0.01, max: 4, type: 'exp' },
    'params.shake.amount': { label: 'amount', min: 0, max: 1, type: 'lin' },
    'params.shake.freq': { label: 'freq', min: 1, max: 120, type: 'lin' }
  },
  particles: {
    'particles.rate': { label: 'rate', min: 1, max: 500, type: 'exp' },
    'particles.speed': { label: 'speed', min: 0.1, max: 10, type: 'lin' },
    'particles.life': { label: 'life', min: 0.05, max: 5, type: 'exp' },
    'particles.spread': { label: 'spread', min: 0, max: 1, type: 'lin' },
    'particles.gravity.1': { label: 'gravity y', min: -10, max: 10, type: 'lin' },
    'particles.cc2HueShift': { label: 'hue shift', min: 0, max: 360, type: 'lin' },
    'emitter.bounds': { label: 'bounds', min: 0.5, max: 20, type: 'lin' }
  },
  tunnel: {
    'tunnel.reactivity': { label: 'reactivity', min: 0, max: 3, type: 'lin' },
    'tunnel.speed': { label: 'speed', min: 0.1, max: 20, type: 'lin' },
    'tunnel.radius': { label: 'radius', min: 0.5, max: 10, type: 'lin' },
    'tunnel.noteThickness': { label: 'note thickness', min: 0.01, max: 1, type: 'lin' },
    'tunnel.pitchSpread': { label: 'pitch spread', min: 0.1, max: 6.28, type: 'lin' }
  }
};

const DRUMCUBE_AMOUNT_FIELD = { size: 'hitScale', rotation: 'amount', noise: 'scale', shake: 'amount' };

export function ccParamSpec(type, path) {
  const table = CC_PARAMS[type];
  return table && table[path] ? table[path] : null;
}

export function curveMap(ccValue, curve) {
  const t = Math.max(0, Math.min(127, Number(ccValue) || 0)) / 127;
  if (!curve || typeof curve.min !== 'number' || typeof curve.max !== 'number') return t;
  const { min, max, type } = curve;
  if (type === 'exp' && min > 0 && max > min) return min * Math.pow(max / min, t);
  return min + (max - min) * t;
}

export function setPresetPath(root, path, value) {
  const keys = String(path).split('.');
  let cur = root;
  for (let i = 0; i < keys.length - 1; i++) {
    if (cur[keys[i]] == null || typeof cur[keys[i]] !== 'object') cur[keys[i]] = {};
    cur = cur[keys[i]];
  }
  cur[keys[keys.length - 1]] = value;
}

export function initCcBindings(layer, store, preset) {
  layer.presetRoot = preset || null;
  layer.ccBindings = preset && Array.isArray(preset.ccBindings) ? preset.ccBindings : [];
  if (!layer.ccBindings.length || !layer.presetRoot) return;
  layer._ccUnsub = store.onEvent((event) => {
    if (event.type !== 'cc') return;
    for (const b of layer.ccBindings) {
      if (b.channel === event.channel && b.number === event.data[0]) {
        setPresetPath(layer.presetRoot, b.path, curveMap(event.data[1], b.curve));
        if (typeof layer.syncPreset === 'function') layer.syncPreset();
      }
    }
  });
}

export function migrateLegacyCc(preset) {
  if (!preset || !preset.params) return preset;
  const bindings = Array.isArray(preset.ccBindings) ? [...preset.ccBindings] : [];
  let changed = false;
  for (const [key, p] of Object.entries(preset.params)) {
    if (!p || !p.cc || (p.cc.channel == null && p.cc.number == null)) continue;
    const field = DRUMCUBE_AMOUNT_FIELD[key];
    if (!field) continue;
    const spec = ccParamSpec('drumcube', `params.${key}.${field}`);
    const curve =
      Array.isArray(p.ccRange) && p.ccRange.length === 2 && typeof p.ccRange[0] === 'number'
        ? { min: p.ccRange[0], max: p.ccRange[1], type: 'lin' }
        : spec
          ? { min: spec.min, max: spec.max, type: spec.type }
          : null;
    bindings.push({
      path: `params.${key}.${field}`,
      channel: p.cc.channel,
      number: p.cc.number,
      curve
    });
    delete p.cc;
    delete p.ccRange;
    changed = true;
  }
  if (changed) preset.ccBindings = bindings;
  return preset;
}

export function validateCcBindings(preset, type) {
  const errors = [];
  if (preset.ccBindings === undefined) return errors;
  if (!Array.isArray(preset.ccBindings)) {
    errors.push('ccBindings must be an array');
    return errors;
  }
  preset.ccBindings.forEach((b, i) => {
    const label = `ccBindings[${i}]`;
    if (!b || typeof b !== 'object') {
      errors.push(`${label} must be an object`);
      return;
    }
    if (typeof b.path !== 'string' || !ccParamSpec(type, b.path)) {
      errors.push(`${label} needs a known path for ${type}`);
    }
    if (!Number.isInteger(b.channel) || b.channel < 1 || b.channel > 16) {
      errors.push(`${label}.channel must be 1-16`);
    }
    if (!Number.isInteger(b.number) || b.number < 0 || b.number > 127) {
      errors.push(`${label}.number must be 0-127`);
    }
    const c = b.curve;
    if (c != null) {
      if (
        !c ||
        typeof c !== 'object' ||
        typeof c.min !== 'number' ||
        typeof c.max !== 'number' ||
        !(c.max > c.min)
      ) {
        errors.push(`${label}.curve must be {min, max} with max > min`);
      } else if (c.type != null && !['lin', 'exp'].includes(c.type)) {
        errors.push(`${label}.curve.type must be lin or exp`);
      }
    }
  });
  return errors;
}