export const VIZ_MODELS = {
  score: {
    label: 'score',
    subtypes: {
      cube: {
        label: 'cube',
        defaults: { color: '#33aaff', size: 0.6 }
      }
    }
  },
  tunnel: {
    label: 'tunnel',
    subtypes: {
      wire: {
        label: 'wire',
        defaults: { color: '#33aaff', size: 0.18 }
      },
      solid: {
        label: 'solid',
        defaults: { color: '#33aaff', size: 0.18 }
      }
    }
  }
};

export function findVizEntry(group, channel) {
  const entries = (group && group.visuals) || [];
  return entries.find((entry) => entry.channel === channel) || null;
}

export function resolveViz(group, channel) {
  const entry = findVizEntry(group, channel);
  if (!entry) return null;
  const layer = VIZ_MODELS[entry.type];
  const subtype = layer && layer.subtypes[entry.subtype];
  if (!subtype) return null;
  return {
    type: entry.type,
    subtype: entry.subtype,
    params: { ...subtype.defaults, ...(entry.params || {}) }
  };
}