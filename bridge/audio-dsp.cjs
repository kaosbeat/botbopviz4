// Pure DSP for the audio bridge: s16le decoding, time-domain RMS, FFT band-filtered RMS.

const FULL_SCALE = 32768;

function toFloat32(buffer) {
  const out = new Float32Array(Math.floor(buffer.length / 2));
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true);
  return out;
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j++) {
        const aRe = re[i + j];
        const aIm = im[i + j];
        const bRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
        const bIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
        re[i + j] = aRe + bRe;
        im[i + j] = aIm + bIm;
        re[i + j + half] = aRe - bRe;
        im[i + j + half] = aIm - bIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

function computeRms(samples) {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length) / FULL_SCALE;
}

function computeBandRms(samples, rate, minHz, maxHz, windowSize = 2048) {
  if (!samples || samples.length === 0) return 0;
  const n = nextPow2(Math.min(windowSize, Math.max(256, samples.length)));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const start = Math.max(0, samples.length - n);
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    re[i] = (samples[start + i] || 0) * w;
  }
  fftRadix2(re, im);
  const lo = minHz == null ? 0 : minHz;
  const hi = maxHz == null ? rate / 2 : maxHz;
  const kMin = Math.max(1, Math.floor((lo * n) / rate));
  const kMax = Math.min(n / 2 - 1, Math.ceil((hi * n) / rate));
  let energy = 0;
  for (let k = kMin; k <= kMax; k++) {
    energy += re[k] * re[k] + im[k] * im[k];
  }
  if (kMin > 0 && kMax < n / 2 - 1) energy *= 2;
  return Math.sqrt(energy) / n / FULL_SCALE;
}

module.exports = { toFloat32, computeRms, computeBandRms, fftRadix2 };