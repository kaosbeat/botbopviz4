import { now, schedule } from './clock.js';

const VERSION = 1;
const TYPES = ['noteon', 'noteoff', 'cc'];

export function createScore({ onReplay }) {
  let events = [];
  let recording = false;
  let playing = false;
  let t0 = 0;
  let timers = [];

  function isRecording() {
    return recording;
  }

  function isPlaying() {
    return playing;
  }

  function eventCount() {
    return events.length;
  }

  function startRecording() {
    if (recording || playing) return false;
    events = [];
    t0 = now();
    recording = true;
    return true;
  }

  function stopRecording() {
    recording = false;
  }

  function record(event) {
    if (!recording) return;
    events.push({
      t: event.t - t0,
      type: event.type,
      channel: event.channel,
      data: event.data,
      inputId: event.inputId || null
    });
  }

  function play() {
    if (recording || playing || events.length === 0) return false;
    playing = true;
    for (const ev of events) {
      timers.push(
        schedule(ev.t, () => {
          onReplay({ ...ev, t: now() });
        })
      );
    }
    const last = events[events.length - 1];
    timers.push(
      schedule(last.t + 500, () => {
        playing = false;
        timers = [];
      })
    );
    return true;
  }

  function stopPlayback() {
    for (const timer of timers) timer.cancel();
    timers = [];
    playing = false;
  }

  function exportJSON() {
    const payload = {
      version: VERSION,
      exported: new Date().toISOString(),
      events
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `botbop-score-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importJSON(file) {
    const text = await file.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error('invalid JSON');
    }
    if (!payload || payload.version !== VERSION || !Array.isArray(payload.events)) {
      throw new Error('unrecognised score format');
    }
    for (const ev of payload.events) {
      if (
        typeof ev.t !== 'number' ||
        !TYPES.includes(ev.type) ||
        typeof ev.channel !== 'number' ||
        !Array.isArray(ev.data)
      ) {
        throw new Error('malformed event in score file');
      }
    }
    events = payload.events;
    return events.length;
  }

  function clear() {
    stopPlayback();
    events = [];
  }

  return {
    isRecording,
    isPlaying,
    eventCount,
    startRecording,
    stopRecording,
    record,
    play,
    stopPlayback,
    exportJSON,
    importJSON,
    clear
  };
}