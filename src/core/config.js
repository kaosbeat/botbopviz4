import bundledSetup from '../../config/setup.json';
import bundledVisualizers from '../../config/visualizers.json';
import { audioParamsFor } from './audio-params.js';

const SETUP_KEY = 'botbop.setup';
const VISUALIZERS_KEY = 'botbop.visualizers';
const LEGACY_CONFIG_KEY = 'botbop.config';
const LEGACY_ROLES_KEY = 'botbop.deviceRoles';
const MIGRATED_FLAG = 'botbop.migrated.v2';

function deepMerge(target, source) {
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

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function migrateLegacy() {
  if (localStorage.getItem(MIGRATED_FLAG)) return false;
  const legacyConfig = readJson(LEGACY_CONFIG_KEY);
  const legacyRoles = readJson(LEGACY_ROLES_KEY);
  if (!legacyConfig && !legacyRoles) {
    localStorage.setItem(MIGRATED_FLAG, '1');
    return false;
  }

  const groups = [];
  const entries = [];
  if (legacyConfig && Array.isArray(legacyConfig.channels)) {
    for (const group of legacyConfig.channels) {
      if (!group || typeof group.id !== 'string' || !Array.isArray(group.channels)) continue;
      const existing = groups.find((g) => g.id === group.id);
      if (existing) {
        for (const ch of group.channels) {
          if (!existing.channels.includes(ch)) existing.channels.push(ch);
        }
      } else {
        groups.push({ id: group.id, channels: [...group.channels] });
      }
      if (typeof group.layer === 'string') {
        entries.push({
          id: group.id,
          layer: group.layer,
          source: group.id,
          color: group.color,
          preset: group.preset,
          visuals: group.visuals
        });
      }
    }
  }

  const devices = [];
  if (legacyRoles && typeof legacyRoles === 'object') {
    for (const [inputId, role] of Object.entries(legacyRoles)) {
      if (role === 'music' || role === 'controller') {
        devices.push({ inputId, name: null, role, group: null });
      }
    }
  }

  const setup = {
    groups: groups.length ? groups : bundledSetup.groups,
    devices,
    link: (legacyConfig && legacyConfig.link) || bundledSetup.link
  };
  const visualizers = {
    background: (legacyConfig && legacyConfig.global && legacyConfig.global.background) || bundledVisualizers.background,
    entries: entries.length ? entries : bundledVisualizers.entries
  };
  localStorage.setItem(SETUP_KEY, JSON.stringify(setup));
  localStorage.setItem(VISUALIZERS_KEY, JSON.stringify(visualizers));
  localStorage.setItem(MIGRATED_FLAG, '1');
  return true;
}

export function loadSetup() {
  migrateLegacy();
  const stored = readJson(SETUP_KEY);
  return deepMerge(bundledSetup, stored || {});
}

export function saveSetup(setup) {
  localStorage.setItem(SETUP_KEY, JSON.stringify(setup));
}

export function loadVisualizers() {
  migrateLegacy();
  const stored = readJson(VISUALIZERS_KEY);
  const merged = deepMerge(bundledVisualizers, stored || {});
  if (typeof merged.camera === 'string') {
    merged.camera = { view: merged.camera };
  }
  for (const entry of merged.entries || []) {
    if (entry && entry.audio && entry.audio.input && !entry.audio.mappings) {
      const params = audioParamsFor(entry.layer);
      entry.audio = params.length
        ? {
            mappings: [
              {
                input: entry.audio.input,
                param: params[0].id,
                amount: entry.audio.amount === undefined ? 1 : entry.audio.amount
              }
            ]
          }
        : undefined;
    }
  }
  return merged;
}

export function saveVisualizers(visualizers) {
  localStorage.setItem(VISUALIZERS_KEY, JSON.stringify(visualizers));
}

export function parseChannelList(text) {
  const parts = String(text)
    .split(/[,;\s]+/)
    .filter((p) => p !== '');
  const channels = [];
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      throw new Error(`invalid channel "${part}"`);
    }
    if (!channels.includes(n)) channels.push(n);
  }
  if (channels.length === 0) throw new Error('no channels');
  return channels.sort((a, b) => a - b);
}

export function validateSetup(setup) {
  const errors = [];
  if (!Array.isArray(setup.groups)) errors.push('groups must be an array');
  else {
    const ids = new Set();
    for (const group of setup.groups) {
      if (!group || typeof group.id !== 'string' || !group.id) errors.push('group needs an id');
      else if (ids.has(group.id)) errors.push(`duplicate group id "${group.id}"`);
      else ids.add(group.id);
      if (!Array.isArray(group.channels)) {
        errors.push(`group "${(group && group.id) || '?'}" channels must be an array`);
      } else {
        for (const ch of group.channels) {
          if (!Number.isInteger(ch) || ch < 1 || ch > 16) {
            errors.push(`group "${group.id}" has invalid channel ${ch}`);
          }
        }
      }
    }
  }
  if (!Array.isArray(setup.devices)) errors.push('devices must be an array');
  else {
    for (const device of setup.devices) {
      if (!device || typeof device.inputId !== 'string') errors.push('device needs an inputId');
      if (device.role !== 'music' && device.role !== 'controller') {
        errors.push(`device "${(device && device.inputId) || '?'}" role must be music or controller`);
      }
      if (device.group != null && !setup.groups.some((g) => g.id === device.group)) {
        errors.push(`device "${device.inputId}" references unknown group "${device.group}"`);
      }
    }
  }
  if (setup.link != null && typeof setup.link !== 'object') errors.push('link must be an object');

  const audio = setup.audio;
  if (audio != null) {
    if (typeof audio !== 'object' || Array.isArray(audio)) {
      errors.push('audio must be an object');
    } else {
      if (typeof audio.url !== 'string') errors.push('audio.url must be a string');
      if (!Number.isInteger(audio.rate) || audio.rate < 8000 || audio.rate > 192000) {
        errors.push('audio.rate must be 8000-192000');
      }
      if (!Array.isArray(audio.inputs)) errors.push('audio.inputs must be an array');
      else {
        const names = new Set();
        audio.inputs.forEach((input, i) => {
          const label = `audio.inputs[${i}]`;
          if (!input || typeof input !== 'object') {
            errors.push(`${label} must be an object`);
            return;
          }
          if (typeof input.name !== 'string' || !input.name) errors.push(`${label} needs a name`);
          else if (names.has(input.name)) errors.push(`duplicate audio input "${input.name}"`);
          else names.add(input.name);
          if (input.source != null && typeof input.source !== 'string') {
            errors.push(`${label}.source must be a string`);
          }
          if (input.command != null && typeof input.command !== 'string') {
            errors.push(`${label}.command must be a string`);
          }
          if (input.minHz != null && (!Number.isFinite(input.minHz) || input.minHz < 0)) {
            errors.push(`${label}.minHz must be >= 0 or null`);
          }
          if (input.maxHz != null && (!Number.isFinite(input.maxHz) || input.maxHz <= 0)) {
            errors.push(`${label}.maxHz must be > 0 or null`);
          }
          if (input.gain != null && (!Number.isFinite(input.gain) || input.gain < 0)) {
            errors.push(`${label}.gain must be >= 0 or null`);
          }
        });
      }
    }
  }
  return errors;
}

export function validateVisualizers(visualizers, knownLayers) {
  const errors = [];
  if (typeof visualizers.background !== 'string' || !/^#[0-9a-f]{6}$/i.test(visualizers.background)) {
    errors.push('background must be #rrggbb');
  }
  if (!Array.isArray(visualizers.entries)) errors.push('entries must be an array');
  else {
    const ids = new Set();
    for (const entry of visualizers.entries) {
      if (!entry || typeof entry.id !== 'string' || !entry.id) errors.push('entry needs an id');
      else if (ids.has(entry.id)) errors.push(`duplicate entry id "${entry.id}"`);
      else ids.add(entry.id);
      if (!entry || typeof entry.layer !== 'string' || !entry.layer) {
        errors.push(`entry "${(entry && entry.id) || '?'}" needs a layer`);
      } else if (knownLayers && !knownLayers.includes(entry.layer)) {
        errors.push(`entry "${entry.id}" has unknown layer "${entry.layer}"`);
      }
      if (!entry || typeof entry.source !== 'string' || !entry.source) {
        errors.push(`entry "${(entry && entry.id) || '?'}" needs a source group`);
      }
      if (entry && entry.visuals !== undefined && !Array.isArray(entry.visuals)) {
        errors.push(`entry "${entry.id}" visuals must be an array`);
      }
      if (entry && entry.audio !== undefined) {
        if (!entry.audio || typeof entry.audio !== 'object' || Array.isArray(entry.audio)) {
          errors.push(`entry "${entry.id}" audio must be an object`);
        } else if (entry.audio.mappings !== undefined) {
          if (!Array.isArray(entry.audio.mappings)) {
            errors.push(`entry "${entry.id}" audio.mappings must be an array`);
          } else {
            const validParams = audioParamsFor(entry.layer).map((p) => p.id);
            entry.audio.mappings.forEach((m, mi) => {
              const label = `entry "${entry.id}" audio.mappings[${mi}]`;
              if (!m || typeof m !== 'object') {
                errors.push(`${label} must be an object`);
                return;
              }
              if (typeof m.input !== 'string' || !m.input) errors.push(`${label} needs an input`);
              if (typeof m.param !== 'string' || !validParams.includes(m.param)) {
                errors.push(`${label} needs a known param for layer "${entry.layer}"`);
              }
              if (
                m.amount !== undefined &&
                (!Number.isFinite(m.amount) || m.amount < 0 || m.amount > 2)
              ) {
                errors.push(`${label}.amount must be 0-2`);
              }
            });
          }
        }
      }
    }
  }
  return errors;
}