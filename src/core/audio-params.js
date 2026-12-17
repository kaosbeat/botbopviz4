export const AUDIO_PARAMS = {
  drumcube: [
    { id: 'size', label: 'cube size' },
    { id: 'posx', label: 'pos x' },
    { id: 'posy', label: 'pos y' },
    { id: 'posz', label: 'pos z' }
  ],
  tunnel: [{ id: 'reactivity', label: 'reactivity' }],
  particles: [
    { id: 'rate', label: 'emission rate' },
    { id: 'speed', label: 'speed' }
  ],
  melody: [{ id: 'size', label: 'note size' }],
  drums: [{ id: 'fade', label: 'blip fade' }]
};

export function audioParamsFor(layer) {
  return AUDIO_PARAMS[layer] || [];
}