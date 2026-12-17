import * as THREE from 'three';
import { BaseLayer } from './layer.js';
import { getResolvedPreset } from '../core/presets.js';
import { resolveViz } from './models.js';
import { initCcBindings } from '../core/cc-bindings.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function beatsPerBar(v) {
  return Number.isInteger(v) && v >= 1 && v <= 16 ? v : 4;
}

const NOTE_POOL_SIZE = 256;
const RING_POOL_SIZE = 160;
const NODE_POOL_MAX = 640;

export class TunnelLayer extends BaseLayer {
  constructor(opts) {
    super(opts);
    this.preset = opts.preset || getResolvedPreset('tunnel', 'default');
    const t = this.preset.tunnel;
    this.beatsPerBar = beatsPerBar(t.beatsPerBar);
    this.speed = t.speed;
    this.radius = t.radius;
    this.zNear = t.zNear;
    this.fogFar = t.fogFar;
    this.pitchMin = t.pitchMin;
    this.pitchMax = t.pitchMax;
    this.pitchSpread = t.pitchSpread;
    this.nodeSize = t.nodeSize;
    this.noteThickness = t.noteThickness;
    this.reactivity = t.reactivity;
    this.ringColor = new THREE.Color(t.ringColor || '#2a3a4a');

    this.channelList = [...this.channels].sort((a, b) => a - b);
    this.laneAngle = {};
    this.channelList.forEach((ch, i) => {
      this.laneAngle[ch] = (i / this.channelList.length) * Math.PI * 2 + Math.PI / 4;
    });

    this.channelStyle = {};
    for (const ch of this.channelList) {
      const viz = resolveViz(this.group, ch);
      this.channelStyle[ch] = {
        wireframe: viz ? viz.subtype !== 'solid' : true,
        color: new THREE.Color(viz && viz.params.color ? viz.params.color : this.color),
        size: viz && Number(viz.params.size) > 0 ? Number(viz.params.size) : this.nodeSize
      };
    }

    // spawn model: a ring spawns at the mouth (zNear) when its beat starts and
    // then flows back at the constant `speed`. the gap to the previous ring is
    // frozen at spawn time (speed × beat duration of the tempo in effect), so
    // a tempo change shows up as a spacing seam in the notes already in the
    // tunnel — the score records what happened, live.
    this.liveRings = []; // ascending by beat k: { k, z, bar, slot }
    this.freeSlots = [];
    this.lastBeatInt = null;
    this.segments = new Map();
    this.notes = [];

    this.ringGeometry = new THREE.TorusGeometry(this.radius, 0.015, 6, 40);
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: this.ringColor,
      transparent: true,
      opacity: 0.45
    });
    // bar rings (downbeats) are brighter + slightly larger so measures read
    this.barMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(this.ringColor).lerp(new THREE.Color('#ffffff'), 0.55),
      transparent: true,
      opacity: 0.85
    });
    this.ringMeshes = [];
    for (let i = 0; i < RING_POOL_SIZE; i++) {
      const ring = new THREE.Mesh(this.ringGeometry, this.ringMaterial);
      ring.visible = false;
      this.group3d.add(ring);
      this.ringMeshes.push(ring);
      this.freeSlots.push(i);
    }

    this.nodeGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.nodePool = [];
    this.nodePoolSize = Math.min(NODE_POOL_MAX, RING_POOL_SIZE * this.channelList.length);
    for (let i = 0; i < this.nodePoolSize; i++) {
      const mesh = new THREE.Mesh(this.nodeGeometry, new THREE.MeshBasicMaterial({ transparent: true }));
      mesh.visible = false;
      this.group3d.add(mesh);
      this.nodePool.push(mesh);
    }

    this.lines = {};
    for (const ch of this.channelList) {
      const positions = new Float32Array(this.nodePoolSize * 3);
      const colors = new Float32Array(this.nodePoolSize * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage));
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true })
      );
      line.frustumCulled = false;
      this.group3d.add(line);
      this.lines[ch] = { line, geo, positions, colors };
    }

    this.noteGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.notePool = [];
    this.noteOwners = [];
    for (let i = 0; i < NOTE_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.noteGeometry, new THREE.MeshBasicMaterial({ transparent: true }));
      mesh.visible = false;
      this.group3d.add(mesh);
      this.notePool.push(mesh);
      this.noteOwners.push(-1);
    }

    this._pos = new THREE.Vector3();
    this.audioParams = opts.audioParams || {};
    initCcBindings(this, this.store, this.preset);
  }

  syncPreset() {
    const t = this.preset.tunnel;
    this.speed = t.speed;
    this.radius = t.radius;
    this.reactivity = t.reactivity;
    this.noteThickness = t.noteThickness;
    this.pitchMin = t.pitchMin;
    this.pitchMax = t.pitchMax;
    this.pitchSpread = t.pitchSpread;
  }

  // continuous beat clock: Link-synced while playing (main.js publishes
  // 'link.beat' every frame), virtual free-run otherwise
  beatClock(nowSec) {
    const tempo = this.store.getParam('link.tempo');
    const rate = Number.isFinite(tempo) && tempo > 0 ? tempo / 60 : 2;
    const beat = this.store.getParam('link.beat');
    return { beat: Number.isFinite(beat) ? beat : nowSec * rate, rate };
  }

  isBarBeat(k) {
    return ((k % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar === 0;
  }

  audioReact() {
    const v = typeof this.audioParams.reactivity === 'function' ? this.audioParams.reactivity() : 0;
    return this.reactivity * (1 + v * 2);
  }

  zOf(t, now) {
    return (t - now) * this.speed + this.zNear;
  }

  angleFor(ch, pitch) {
    const pitchNorm = clamp(
      (pitch - this.pitchMin) / Math.max(1, this.pitchMax - this.pitchMin),
      0,
      1
    );
    return this.laneAngle[ch] + (pitchNorm - 0.5) * this.pitchSpread;
  }

  nodePosition(ch, pitch, z, out) {
    const angle = this.angleFor(ch, pitch);
    return out.set(Math.cos(angle) * this.radius, Math.sin(angle) * this.radius, z);
  }

  onStoreEvent(event) {
    const t = event.t / 1000;
    if (event.type === 'noteon') {
      const now = performance.now() / 1000;
      const { beat, rate } = this.beatClock(now);
      // the note belongs to the beat interval it sounded in — that ring
      const k = Math.floor(beat + (t - now) * rate);
      let seg = this.segments.get(k);
      if (!seg) {
        seg = {};
        this.segments.set(k, seg);
      }
      const vel = event.data[1] / 127;
      seg[event.channel] = { pitch: event.data[0], vel };
      this.openNote(event.channel, event.data[0], vel, t);
    } else if (event.type === 'noteoff') {
      for (let i = this.notes.length - 1; i >= 0; i--) {
        const note = this.notes[i];
        if (note.tEnd === null && note.ch === event.channel && note.pitch === event.data[0]) {
          note.tEnd = t;
          break;
        }
      }
    }
  }

  openNote(ch, pitch, vel, tStart) {
    const slot = this.noteOwners.indexOf(-1);
    if (slot === -1) return;
    this.noteOwners[slot] = this.notes.length;
    this.notes.push({ ch, pitch, vel, tStart, tEnd: null, slot });
  }

  update(dt) {
    const now = performance.now() / 1000;
    const step = Number.isFinite(dt) ? dt : 1 / 60;
    const react = this.audioReact();
    const { beat, rate } = this.beatClock(now);
    const b = Math.floor(beat);
    const gap = this.speed / rate;

    if (this.lastBeatInt === null) this.lastBeatInt = b - 1;
    else if (b < this.lastBeatInt) this.lastBeatInt = b;

    // 1. flow + cull existing rings
    const live = this.liveRings;
    for (let i = live.length - 1; i >= 0; i--) {
      const r = live[i];
      r.z -= this.speed * step;
      if (r.z < -this.fogFar - 2) {
        this.freeSlots.push(r.slot);
        live.splice(i, 1);
      }
    }

    // 2. spawn rings for beats that started (missed beats stack at the gap)
    while (b > this.lastBeatInt) {
      this.lastBeatInt++;
      const slot = this.freeSlots.pop();
      if (slot === undefined) break;
      live.push({
        k: this.lastBeatInt,
        z: this.zNear - (b - this.lastBeatInt) * gap,
        bar: this.isBarBeat(this.lastBeatInt),
        slot
      });
    }

    // 3. ring meshes
    for (const mesh of this.ringMeshes) mesh.visible = false;
    for (const r of live) {
      const mesh = this.ringMeshes[r.slot];
      mesh.visible = true;
      mesh.position.set(0, 0, r.z);
      mesh.material = r.bar ? this.barMaterial : this.ringMaterial;
      mesh.scale.setScalar(r.bar ? 1.06 : 1);
    }

    // 4. nodes + lines (carry each channel's last node forward across rings)
    for (const mesh of this.nodePool) mesh.visible = false;
    let nodeCursor = 0;
    const current = {};
    for (const ch of this.channelList) this.lines[ch].geo.setDrawRange(0, 0);

    const headK = live.length ? live[0].k : this.lastBeatInt;
    for (const k of this.segments.keys()) {
      if (k < headK) this.segments.delete(k);
    }

    for (const r of live) {
      const seg = this.segments.get(r.k);
      for (let ci = 0; ci < this.channelList.length; ci++) {
        const ch = this.channelList[ci];
        if (seg && seg[ch]) current[ch] = seg[ch];
        const node = current[ch];
        if (!node) continue;
        if (nodeCursor >= this.nodePool.length) continue;
        const style = this.channelStyle[ch];
        const pos = this.nodePosition(ch, node.pitch, r.z, this._pos);

        const mesh = this.nodePool[nodeCursor++];
        mesh.visible = true;
        mesh.position.copy(pos);
        mesh.scale.setScalar(style.size * (0.6 + react * node.vel));
        mesh.material.wireframe = style.wireframe;
        mesh.material.color.copy(style.color);
        mesh.material.opacity = 0.35 + 0.65 * node.vel;

        const entry = this.lines[ch];
        const n = entry.geo.drawRange.count;
        entry.positions[n * 3] = pos.x;
        entry.positions[n * 3 + 1] = pos.y;
        entry.positions[n * 3 + 2] = pos.z;
        const bright = Math.min(1, 0.4 + react * node.vel);
        entry.colors[n * 3] = style.color.r * bright;
        entry.colors[n * 3 + 1] = style.color.g * bright;
        entry.colors[n * 3 + 2] = style.color.b * bright;
        entry.geo.setDrawRange(0, n + 1);
        entry.geo.attributes.position.needsUpdate = true;
        entry.geo.attributes.color.needsUpdate = true;
      }
    }

    // 5. sustained note bars (time-based, flow at the constant speed)
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const note = this.notes[i];
      const tEnd = note.tEnd === null ? now : note.tEnd;
      const zStart = this.zOf(note.tStart, now);
      const zEnd = this.zOf(tEnd, now);
      const mesh = this.notePool[note.slot];
      if (zEnd < -this.fogFar) {
        mesh.visible = false;
        this.noteOwners[note.slot] = -1;
        this.notes.splice(i, 1);
        continue;
      }
      const angle = this.angleFor(note.ch, note.pitch);
      const length = Math.max(0.01, zEnd - zStart);
      mesh.visible = true;
      mesh.position.set(
        Math.cos(angle) * this.radius,
        Math.sin(angle) * this.radius,
        (zStart + zEnd) / 2
      );
      mesh.scale.set(this.noteThickness, this.noteThickness, length);
      const style = this.channelStyle[note.ch];
      mesh.material.color
        .copy(style.color)
        .multiplyScalar(Math.min(1, 0.5 + react * note.vel));
      mesh.material.opacity = 0.3 + 0.7 * note.vel;
    }
  }
}