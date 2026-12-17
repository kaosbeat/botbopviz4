import * as THREE from 'three';
import { BaseLayer } from './layer.js';
import { getResolvedPreset } from '../core/presets.js';
import { initCcBindings } from '../core/cc-bindings.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function randomUnit(rnd) {
  for (;;) {
    const v = new THREE.Vector3(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
    const len = v.length();
    if (len > 0.25 && len <= 1) return v.normalize();
  }
}

function rayExit(p, d, half) {
  let t = Infinity;
  for (const axis of ['x', 'y', 'z']) {
    const dv = d[axis];
    if (Math.abs(dv) < 1e-9) continue;
    const bound = dv > 0 ? half : -half;
    const ti = (bound - p[axis]) / dv;
    if (ti < t) t = ti;
  }
  return Number.isFinite(t) ? t : half;
}

const AXES = [
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)
];

export function generateLineTemplate(entry) {
  const rnd = mulberry32(Math.round(entry.seed || 1));
  const segments = clamp(Math.round(entry.segments || 4), 1, 64);
  const pts = [
    new THREE.Vector3((rnd() * 2 - 1) * 0.7, (rnd() * 2 - 1) * 0.7, (rnd() * 2 - 1) * 0.7)
  ];
  for (let i = 0; i < segments; i++) {
    const dir = entry.angles === 'free' ? randomUnit(rnd) : AXES[Math.floor(rnd() * 6)].clone();
    const desired = 2 * (0.25 + 0.5 * rnd());
    const len = Math.min(desired, rayExit(pts[i], dir, 1) * 0.85);
    pts.push(pts[i].clone().addScaledVector(dir, len));
  }
  const verts = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    verts.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
  }
  return new Float32Array(verts);
}

export function generateParallelsTemplate(entry) {
  const count = clamp(Math.round(entry.count || 4), 1, 32);
  const verts = [];
  for (let i = 0; i < count; i++) {
    const x = -1 + (2 * (i + 0.5)) / count;
    verts.push(x, -1, 0, x, 1, 0);
  }
  return new Float32Array(verts);
}

const VERT = `
attribute float aSize;
attribute vec3 aColor;
attribute float aOpacity;
uniform float uHueShift;
varying vec3 vColor;
varying float vOpacity;
vec3 hueShift(vec3 color, float a) {
  const vec3 k = vec3(0.57735);
  float c = cos(a);
  float s = sin(a);
  return color * c + cross(k, color) * s + k * dot(k, color) * (1.0 - c);
}
void main() {
  vColor = hueShift(aColor, uHueShift);
  vOpacity = aOpacity;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(aSize * (600.0 / max(0.1, -mv.z)), 64.0);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = `
varying vec3 vColor;
varying float vOpacity;
void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float d = length(uv);
  if (d > 0.5) discard;
  float alpha = vOpacity * smoothstep(0.5, 0.15, d);
  gl_FragColor = vec4(vColor, alpha);
}
`;

const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);

export class MelodyParticlesLayer extends BaseLayer {
  constructor(opts) {
    super(opts);
    this.preset = opts.preset || getResolvedPreset('particles', 'default');
    const { emitter, types, particles, mapping } = this.preset;
    this.p = particles;
    this.emitter = emitter;
    this.noteMin = mapping.noteMin;
    this.noteMax = mapping.noteMax;
    this.center = new THREE.Vector3(...(emitter.center || [0, 0, 0]));
    this.axis = new THREE.Vector3(...(emitter.axis || [1, 0, 0]));
    if (this.axis.lengthSq() < 1e-9) this.axis.set(1, 0, 0);
    this.axis.normalize();

    const rawTypes =
      Array.isArray(types) && types.length
        ? types
        : [{ type: 'dot', weight: 1, size: 0.1 }];
    const deg = (d) => ((d || 0) * Math.PI) / 180;
    this.types = rawTypes.map((t) => ({
      ...t,
      weight: t.weight === undefined ? 1 : Math.max(0, t.weight),
      template:
        t.type === 'line'
          ? generateLineTemplate(t)
          : t.type === 'parallels'
            ? generateParallelsTemplate(t)
            : null,
      quat: new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          t.orientation === 'free' ? deg(t.rotation && t.rotation[0]) : 0,
          t.orientation === 'free' ? deg(t.rotation && t.rotation[1]) : 0,
          t.orientation === 'free' ? deg(t.rotation && t.rotation[2]) : 0
        )
      ),
      scale: t.type === 'dot' ? (t.size === undefined ? 0.1 : t.size) : (t.scale === undefined ? 0.3 : t.scale)
    }));
    this.totalWeight = this.types.reduce((sum, t) => sum + t.weight, 0) || 1;

    this.max = clamp(Math.round(particles.max), 10, 20000);
    this.blending = particles.additive === false ? THREE.NormalBlending : THREE.AdditiveBlending;

    this.positions = new Float32Array(this.max * 3);
    this.colors = new Float32Array(this.max * 3);
    this.sizes = new Float32Array(this.max);
    this.opacities = new Float32Array(this.max);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aOpacity', new THREE.BufferAttribute(this.opacities, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uHueShift: { value: 0 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: this.blending
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.group3d.add(this.points);

    this.vertsPerParticle = this.types.reduce(
      (max, t) => Math.max(max, t.template ? t.template.length / 3 : 0),
      0
    );
    this.hasLines = this.vertsPerParticle > 0;
    this.hasPlanes = this.types.some((t) => t.type === 'plane');

    if (this.hasLines) {
      this.linePositions = new Float32Array(this.max * this.vertsPerParticle * 3);
      this.lineColors = new Float32Array(this.max * this.vertsPerParticle * 3);
      this.lineGeometry = new THREE.BufferGeometry();
      this.lineGeometry.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3).setUsage(THREE.DynamicDrawUsage));
      this.lineGeometry.setAttribute('aColor', new THREE.BufferAttribute(this.lineColors, 3).setUsage(THREE.DynamicDrawUsage));
      this.lineMaterial = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: this.blending
      });
      this.lineSegments = new THREE.LineSegments(this.lineGeometry, this.lineMaterial);
      this.lineSegments.frustumCulled = false;
      this.group3d.add(this.lineSegments);
    }

    if (this.hasPlanes) {
      this.planeGeometry = new THREE.PlaneGeometry(2, 2);
      this.planeMaterial = new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: this.blending
      });
      this.planeMesh = new THREE.InstancedMesh(this.planeGeometry, this.planeMaterial, this.max);
      this.planeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.planeMesh.frustumCulled = false;
      const black = new THREE.Color(0, 0, 0);
      for (let i = 0; i < this.max; i++) {
        this.planeMesh.setMatrixAt(i, ZERO_MATRIX);
        this.planeMesh.setColorAt(i, black);
      }
      this.group3d.add(this.planeMesh);
    }

    this.pool = Array.from({ length: this.max }, () => ({
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0, life: 1,
      typeIdx: 0,
      sizeFactor: 1,
      jitter: 1
    }));
    this.cursor = 0;
    this.activeNotes = new Map();
    this.baseColor = new THREE.Color(particles.color || '#ffee33');
    this.baseHsl = { h: 0, s: 0, l: 0 };
    this.baseColor.getHSL(this.baseHsl);
    this.shifted = new THREE.Color();
    this._emitPos = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._outward = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._c = new THREE.Color();
    this.audioParams = opts.audioParams || {};
    initCcBindings(this, this.store, this.preset);
  }

  audioValue(key) {
    return typeof this.audioParams[key] === 'function' ? this.audioParams[key]() : 0;
  }

  noteToT(note) {
    const range = Math.max(1, this.noteMax - this.noteMin);
    return clamp((note - this.noteMin) / range, 0, 1);
  }

  noteToPosition(t, out) {
    const bounds = Math.max(0.1, this.emitter.bounds || 3);
    return out.copy(this.center).addScaledVector(this.axis, (clamp(t, 0, 1) - 0.5) * bounds);
  }

  pickType() {
    let r = Math.random() * this.totalWeight;
    for (let i = 0; i < this.types.length; i++) {
      r -= this.types[i].weight;
      if (r <= 0) return i;
    }
    return this.types.length - 1;
  }

  onStoreEvent(event) {
    if (event.type === 'noteon') {
      const key = `${event.channel}:${event.data[0]}`;
      const vel = event.data[1] / 127;
      const existing = this.activeNotes.get(key);
      if (existing) existing.vel = vel;
      else this.activeNotes.set(key, { t: this.noteToT(event.data[0]), vel, acc: 0 });
    } else if (event.type === 'noteoff') {
      this.activeNotes.delete(`${event.channel}:${event.data[0]}`);
    }
  }

  emit(pos, vel) {
    const p = this.p;
    let slot = -1;
    for (let tries = 0; tries < this.max; tries++) {
      const i = (this.cursor + tries) % this.max;
      if (!this.pool[i].active) {
        slot = i;
        break;
      }
    }
    if (slot === -1) slot = this.cursor;
    this.cursor = (slot + 1) % this.max;

    const pt = this.pool[slot];
    pt.active = true;
    pt.age = 0;
    pt.typeIdx = this.pickType();
    pt.life = Math.max(0.05, p.life * (1 + p.lifeVelScale * vel) * (0.7 + 0.6 * Math.random()));
    pt.sizeFactor = (1 + p.sizeVelScale * vel) * (0.7 + 0.6 * Math.random());
    pt.jitter = 0.85 + 0.3 * Math.random();

    this._dir.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
    if (this._dir.lengthSq() < 1e-6) this._dir.set(0, 1, 0);
    else this._dir.normalize();
    this._outward.copy(pos).sub(this.center);
    if (this._outward.lengthSq() < 1e-6) this._outward.copy(this._dir);
    else this._outward.normalize();
    const spread = clamp(p.spread === undefined ? 1 : p.spread, 0, 1);
    this._dir
      .multiplyScalar(spread)
      .addScaledVector(this._outward, 1 - spread)
      .normalize();
    const speed = Math.max(
      0,
      p.speed *
        (1 + p.speedVelScale * vel) *
        (0.6 + 0.8 * Math.random()) *
        (1 + this.audioValue('speed') * 2)
    );
    pt.vx = this._dir.x * speed;
    pt.vy = this._dir.y * speed;
    pt.vz = this._dir.z * speed;
    pt.x = pos.x + (Math.random() - 0.5) * 0.02;
    pt.y = pos.y + (Math.random() - 0.5) * 0.02;
    pt.z = pos.z + (Math.random() - 0.5) * 0.02;
  }

  update(dt) {
    const p = this.p;
    const rateMult = 1 + this.audioValue('rate') * 2;
    for (const note of this.activeNotes.values()) {
      const rate = p.rate * (1 + p.rateVelScale * note.vel) * rateMult;
      note.acc += rate * dt;
      let n = Math.floor(note.acc);
      note.acc -= n;
      n = Math.min(n, 64);
      this.noteToPosition(note.t, this._emitPos);
      for (let i = 0; i < n; i++) this.emit(this._emitPos, note.vel);
    }

    let cc2 = 0;
    for (const channel of this.channels) {
      const v = this.store.channelState(channel).cc.get(2);
      if (v !== undefined) cc2 = Math.max(cc2, v);
    }
    const hueDeg = (cc2 / 127) * (p.cc2HueShift || 0);
    this.material.uniforms.uHueShift.value = (hueDeg * Math.PI) / 180;
    this.shifted.setHSL(
      (this.baseHsl.h + hueDeg / 360) % 1,
      this.baseHsl.s,
      this.baseHsl.l
    );

    if (this.hasLines) {
      this.linePositions.fill(0);
      this.lineColors.fill(0);
    }
    let planesDirty = false;
    const g = p.gravity || [0, 0, 0];

    for (let i = 0; i < this.max; i++) {
      const pt = this.pool[i];
      if (!pt.active) {
        this.sizes[i] = 0;
        this.opacities[i] = 0;
        continue;
      }
      pt.age += dt;
      if (pt.age >= pt.life) {
        pt.active = false;
        this.sizes[i] = 0;
        this.opacities[i] = 0;
        if (this.hasPlanes) {
          this.planeMesh.setMatrixAt(i, ZERO_MATRIX);
          planesDirty = true;
        }
        continue;
      }
      pt.vx += g[0] * dt;
      pt.vy += g[1] * dt;
      pt.vz += g[2] * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.z += pt.vz * dt;

      const type = this.types[pt.typeIdx];
      const fade = p.fade === false ? 1 : 1 - pt.age / pt.life;
      const cr = this.shifted.r * pt.jitter;
      const cg = this.shifted.g * pt.jitter;
      const cb = this.shifted.b * pt.jitter;
      const k = i * 3;

      if (type.type === 'dot') {
        this.positions[k] = pt.x;
        this.positions[k + 1] = pt.y;
        this.positions[k + 2] = pt.z;
        this.colors[k] = cr;
        this.colors[k + 1] = cg;
        this.colors[k + 2] = cb;
        this.sizes[i] = type.scale * pt.sizeFactor;
        this.opacities[i] = fade;
      } else if (type.template) {
        const base = i * this.vertsPerParticle * 3;
        const s = type.scale * pt.sizeFactor;
        const template = type.template;
        const tv = template.length / 3;
        const fr = cr * fade;
        const fg = cg * fade;
        const fb = cb * fade;
        for (let v = 0; v < tv; v++) {
          this._v
            .set(template[v * 3], template[v * 3 + 1], template[v * 3 + 2])
            .multiplyScalar(s)
            .applyQuaternion(type.quat);
          const o = base + v * 3;
          this.linePositions[o] = pt.x + this._v.x;
          this.linePositions[o + 1] = pt.y + this._v.y;
          this.linePositions[o + 2] = pt.z + this._v.z;
          this.lineColors[o] = fr;
          this.lineColors[o + 1] = fg;
          this.lineColors[o + 2] = fb;
        }
      } else if (type.type === 'plane') {
        this._m.compose(
          this._v.set(pt.x, pt.y, pt.z),
          type.quat,
          this._s.setScalar(Math.max(0.001, type.scale * pt.sizeFactor))
        );
        this.planeMesh.setMatrixAt(i, this._m);
        this.planeMesh.setColorAt(i, this._c.setRGB(cr * fade, cg * fade, cb * fade));
        planesDirty = true;
      }
    }

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aColor.needsUpdate = true;
    this.geometry.attributes.aSize.needsUpdate = true;
    this.geometry.attributes.aOpacity.needsUpdate = true;
    if (this.hasLines) {
      this.lineGeometry.attributes.position.needsUpdate = true;
      this.lineGeometry.attributes.aColor.needsUpdate = true;
    }
    if (this.hasPlanes && planesDirty) {
      this.planeMesh.instanceMatrix.needsUpdate = true;
      if (this.planeMesh.instanceColor) this.planeMesh.instanceColor.needsUpdate = true;
    }
  }
}