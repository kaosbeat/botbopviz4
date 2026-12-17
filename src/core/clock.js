export function now() {
  return performance.now();
}

export function schedule(delayMs, fn) {
  const id = setTimeout(fn, Math.max(0, delayMs));
  return {
    cancel() {
      clearTimeout(id);
    }
  };
}