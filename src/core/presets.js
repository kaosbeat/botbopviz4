import drumcubeDefault from '../../config/presets/drumcube-default.json';
import particlesDefault from '../../config/presets/melody-particles-default.json';
import tunnelDefault from '../../config/presets/tunnel-default.json';
import { migrateLegacyCc, validateCcBindings } from './cc-bindings.js';

const STORAGE_KEY = 'botbop.presets';

export const PRESET_TYPES = {
  drumcube: { label: 'drumcube', bundled: drumcubeDefault },
  particles: { label: 'melody particles', bundled: particlesDefault },
  tunnel: { label: 'score tunnel', bundled: tunnelDefault }
};

export function deepMerge(target, source) {
  const out = Array.isArray(target) ? [...target] : { ...target };
  for (const [key, value] of Object.entries(source || {})) {
    if (value === undefined) continue;
    const sameKind =
      value && typeof value === 'object' && !Array.isArray(value) &&
      out[key] && typeof out[key] === 'object' && !Array.isArray(out[key]);
    out[key] = sameKind ? deepMerge(out[key], value) : value;
  }
  return out;
}

function writeStored(stored) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
}

function readStored() {
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    stored = {};
  }
  const values = Object.values(stored);
  const legacy =
    values.length > 0 &&
    values.every((v) => v && typeof v === 'object' && typeof v.name === 'string');
  if (legacy) {
    stored = { drumcube: stored };
    writeStored(stored);
  }
  return stored;
}

export function isBundled(type, name) {
  const t = PRESET_TYPES[type];
  return Boolean(t && t.bundled && t.bundled.name === name);
}

export function bundledPresets(type) {
  const t = PRESET_TYPES[type];
  return t ? { [t.bundled.name]: t.bundled } : {};
}

export function loadPresets(type) {
  const t = PRESET_TYPES[type];
  if (!t) return {};
  const stored = readStored()[type] || {};
  return { [t.bundled.name]: t.bundled, ...stored };
}

export function getResolvedPreset(type, name) {
  const t = PRESET_TYPES[type];
  if (!t) throw new Error(`unknown preset type "${type}"`);
  const presets = loadPresets(type);
  const preset = presets[name] || presets[t.bundled.name];
  const merged = deepMerge(t.bundled, preset || {});
  if (type === 'drumcube') migrateLegacyCc(merged);
  return merged;
}

export function savePreset(type, preset) {
  const t = PRESET_TYPES[type];
  if (!t) throw new Error(`unknown preset type "${type}"`);
  if (!preset || typeof preset.name !== 'string' || !preset.name) {
    throw new Error('preset needs a name');
  }
  if (isBundled(type, preset.name)) {
    throw new Error(`"${preset.name}" is a bundled ${t.label} preset and read-only; save under a new name`);
  }
  const stored = readStored();
  stored[type] = { ...(stored[type] || {}), [preset.name]: preset };
  writeStored(stored);
}

export function deletePreset(type, name) {
  if (isBundled(type, name)) throw new Error(`"${name}" is bundled and cannot be deleted`);
  const stored = readStored();
  const byType = stored[type] || {};
  if (!(name in byType)) throw new Error(`preset "${name}" not found`);
  delete byType[name];
  stored[type] = byType;
  writeStored(stored);
}

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isInt(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max;
}

function validateDrumcube(preset) {
  const errors = [];
  const cube = preset.cube || {};
  if (!isNum(cube.size) || cube.size <= 0) errors.push('cube.size must be a number > 0');
  if (typeof cube.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(cube.color)) errors.push('cube.color must be #rrggbb');
  if (!Array.isArray(cube.position) || cube.position.length !== 3 || !cube.position.every(isNum)) {
    errors.push('cube.position must be [x, y, z]');
  }
  if (!isNum(cube.spin)) errors.push('cube.spin must be a number');
  if (!isNum(cube.scale) || cube.scale <= 0) errors.push('cube.scale must be > 0');
  errors.push(...validateCcBindings(preset, 'drumcube'));

  for (const key of ['size', 'rotation', 'noise', 'shake']) {
    const p = preset.params && preset.params[key];
    if (!p || typeof p !== 'object') {
      errors.push(`params.${key} missing`);
      continue;
    }
    const trig = p.trigger || {};
    if (!isInt(trig.channel, 1, 16)) errors.push(`params.${key}.trigger.channel must be 1-16`);
    if (trig.note != null && !isInt(trig.note, 0, 127)) errors.push(`params.${key}.trigger.note must be 0-127 or null`);
    if (!isNum(p.attack) || p.attack < 0) errors.push(`params.${key}.attack must be >= 0`);
    if (!isNum(p.release) || p.release < 0) errors.push(`params.${key}.release must be >= 0`);
    if (p.cc != null) {
      const cc = p.cc;
      if (!isInt(cc.channel, 1, 16)) errors.push(`params.${key}.cc.channel must be 1-16`);
      if (!isInt(cc.number, 0, 127)) errors.push(`params.${key}.cc.number must be 0-127`);
    }
    if (p.ccRange != null && (!Array.isArray(p.ccRange) || p.ccRange.length !== 2 || !p.ccRange.every(isNum))) {
      errors.push(`params.${key}.ccRange must be [min, max] or null`);
    }
  }

  const rot = preset.params.rotation || {};
  if (!['spring', 'stay'].includes(rot.mode)) errors.push('params.rotation.mode must be "spring" or "stay"');
  if (!Array.isArray(rot.axis) || rot.axis.length !== 3 || !rot.axis.every(isNum)) {
    errors.push('params.rotation.axis must be [x, y, z]');
  }
  if (!isNum(rot.springDecay) || rot.springDecay <= 0) errors.push('params.rotation.springDecay must be > 0');
  if (!isNum(rot.springFreq) || rot.springFreq < 0) errors.push('params.rotation.springFreq must be >= 0');

  const noise = preset.params.noise || {};
  if (!isInt(noise.vertex, 0, 7)) errors.push('params.noise.vertex must be 0-7');
  if (!isNum(noise.scale) || noise.scale < 0) errors.push('params.noise.scale must be >= 0');

  const shake = preset.params.shake || {};
  if (!isNum(shake.amount) || shake.amount < 0) errors.push('params.shake.amount must be >= 0');
  if (!isNum(shake.freq) || shake.freq <= 0) errors.push('params.shake.freq must be > 0');
  if (!isInt(shake.ghosts, 0, 8)) errors.push('params.shake.ghosts must be 0-8');
  if (!isNum(shake.ghostOpacity) || shake.ghostOpacity < 0 || shake.ghostOpacity > 1) {
    errors.push('params.shake.ghostOpacity must be 0-1');
  }
  if (!isNum(shake.colorShift) || shake.colorShift < 0 || shake.colorShift > 360) {
    errors.push('params.shake.colorShift must be 0-360');
  }
  return errors;
}

function validateParticles(preset) {
  const errors = [];
  const e = preset.emitter || {};
  if (!Array.isArray(e.center) || e.center.length !== 3 || !e.center.every(isNum)) {
    errors.push('emitter.center must be [x, y, z]');
  }
  if (!isNum(e.bounds) || e.bounds <= 0) errors.push('emitter.bounds must be > 0');
  if (!Array.isArray(e.axis) || e.axis.length !== 3 || !e.axis.every(isNum)) {
    errors.push('emitter.axis must be [x, y, z]');
  } else if (Math.hypot(e.axis[0], e.axis[1], e.axis[2]) < 1e-6) {
    errors.push('emitter.axis must not be zero');
  }

  if (!Array.isArray(preset.types) || preset.types.length === 0) {
    errors.push('types must be a non-empty array');
  } else {
    preset.types.forEach((t, i) => {
      const label = `types[${i}]`;
      if (!t || !['dot', 'line', 'parallels', 'plane'].includes(t.type)) {
        errors.push(`${label}.type must be dot, line, parallels or plane`);
        return;
      }
      if (t.weight !== undefined && (!isNum(t.weight) || t.weight < 0)) {
        errors.push(`${label}.weight must be >= 0`);
      }
      if (t.type === 'dot' && (!isNum(t.size) || t.size <= 0)) {
        errors.push(`${label}.size must be > 0`);
      }
      if (t.type !== 'dot' && (!isNum(t.scale) || t.scale <= 0)) {
        errors.push(`${label}.scale must be > 0`);
      }
      if (t.type === 'line') {
        if (!['orthogonal', 'free'].includes(t.angles)) errors.push(`${label}.angles must be orthogonal or free`);
        if (!isInt(t.segments, 1, 64)) errors.push(`${label}.segments must be 1-64`);
        if (!isInt(t.seed, 0, 999999)) errors.push(`${label}.seed must be 0-999999`);
      }
      if (t.type === 'parallels' && !isInt(t.count, 1, 32)) {
        errors.push(`${label}.count must be 1-32`);
      }
      if (t.type !== 'dot') {
        if (!['strict', 'free'].includes(t.orientation)) errors.push(`${label}.orientation must be strict or free`);
        if (!Array.isArray(t.rotation) || t.rotation.length !== 3 || !t.rotation.every(isNum)) {
          errors.push(`${label}.rotation must be [x, y, z]`);
        }
      }
    });
  }

  const p = preset.particles || {};
  if (!isInt(p.max, 10, 20000)) errors.push('particles.max must be 10-20000');
  for (const k of ['speed', 'life']) {
    if (!isNum(p[k]) || p[k] <= 0) errors.push(`particles.${k} must be > 0`);
  }
  if (!isNum(p.rate) || p.rate < 0) errors.push('particles.rate must be >= 0');
  if (!isNum(p.spread) || p.spread < 0 || p.spread > 1) errors.push('particles.spread must be 0-1');
  if (!Array.isArray(p.gravity) || p.gravity.length !== 3 || !p.gravity.every(isNum)) {
    errors.push('particles.gravity must be [x, y, z]');
  }
  if (typeof p.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(p.color)) errors.push('particles.color must be #rrggbb');
  for (const k of ['rateVelScale', 'speedVelScale', 'sizeVelScale', 'lifeVelScale']) {
    if (!isNum(p[k]) || p[k] < 0) errors.push(`particles.${k} must be >= 0`);
  }
  if (!isNum(p.cc2HueShift) || p.cc2HueShift < 0 || p.cc2HueShift > 360) {
    errors.push('particles.cc2HueShift must be 0-360');
  }

  const m = preset.mapping || {};
  if (!isInt(m.noteMin, 0, 127)) errors.push('mapping.noteMin must be 0-127');
  if (!isInt(m.noteMax, 0, 127)) errors.push('mapping.noteMax must be 0-127');
  if (isInt(m.noteMin, 0, 127) && isInt(m.noteMax, 0, 127) && m.noteMin >= m.noteMax) {
    errors.push('mapping.noteMin must be < noteMax');
  }
  errors.push(...validateCcBindings(preset, 'particles'));
  return errors;
}

function validateTunnel(preset) {
  const errors = [];
  const t = preset.tunnel || {};
  if (!isInt(t.beatsPerBar, 1, 16)) errors.push('tunnel.beatsPerBar must be 1-16');
  if (!isNum(t.speed) || t.speed <= 0) errors.push('tunnel.speed must be > 0');
  if (!isNum(t.radius) || t.radius <= 0) errors.push('tunnel.radius must be > 0');
  if (!isNum(t.zNear) || t.zNear < 0) errors.push('tunnel.zNear must be >= 0');
  if (!isNum(t.fogNear) || t.fogNear < 0) errors.push('tunnel.fogNear must be >= 0');
  if (!isNum(t.fogFar) || t.fogFar <= 0) errors.push('tunnel.fogFar must be > 0');
  if (!isInt(t.pitchMin, 0, 127)) errors.push('tunnel.pitchMin must be 0-127');
  if (!isInt(t.pitchMax, 0, 127)) errors.push('tunnel.pitchMax must be 0-127');
  if (isInt(t.pitchMin, 0, 127) && isInt(t.pitchMax, 0, 127) && t.pitchMin >= t.pitchMax) {
    errors.push('tunnel.pitchMin must be < pitchMax');
  }
  if (!isNum(t.pitchSpread) || t.pitchSpread <= 0) errors.push('tunnel.pitchSpread must be > 0');
  if (!isNum(t.nodeSize) || t.nodeSize <= 0) errors.push('tunnel.nodeSize must be > 0');
  if (!isNum(t.noteThickness) || t.noteThickness <= 0) errors.push('tunnel.noteThickness must be > 0');
  if (!isNum(t.reactivity) || t.reactivity < 0) errors.push('tunnel.reactivity must be >= 0');
  if (typeof t.ringColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(t.ringColor)) {
    errors.push('tunnel.ringColor must be #rrggbb');
  }
  errors.push(...validateCcBindings(preset, 'tunnel'));
  return errors;
}

const VALIDATORS = {
  drumcube: validateDrumcube,
  particles: validateParticles,
  tunnel: validateTunnel
};

export function validatePreset(type, input) {
  const t = PRESET_TYPES[type];
  if (!t) return { ok: false, errors: [`unknown preset type "${type}"`], preset: input };
  const preset = deepMerge(t.bundled, input || {});
  const errors = VALIDATORS[type](preset);
  if (errors.length) return { ok: false, errors, preset };
  return { ok: true, errors: [], preset };
}