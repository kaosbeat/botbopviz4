import * as THREE from 'three';
import { BaseLayer } from './layer.js';
import { getResolvedPreset } from '../core/presets.js';
import { initCcBindings } from '../core/cc-bindings.js';

const CORNERS = [
  [-0.5, -0.5, -0.5],
  [0.5, -0.5, -0.5],
  [0.5, 0.5, -0.5],
  [-0.5, 0.5, -0.5],
  [-0.5, -0.5, 0.5],
  [0.5, -0.5, 0.5],
  [0.5, 0.5, 0.5],
  [-0.5, 0.5, 0.5]
];

const FACES = [
  4, 5, 6, 4, 6, 7,
  1, 0, 3, 1, 3, 2,
  7, 6, 2, 7, 2, 3,
  0, 1, 5, 0, 5, 4,
  5, 1, 2, 5, 2, 6,
  0, 4, 7, 0, 7, 3
];

const AXIS_Y = new THREE.Vector3(0, 1, 0);

const AMOUNT_FIELD = { size: 'hitScale', rotation: 'amount', noise: 'scale', shake: 'amount' };

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function ramp(tSec, attack) {
  if (tSec < 0) return 0;
  if (attack <= 0) return 1;
  return Math.min(1, tSec / attack);
}

function decayShape(tSec, attack, release) {
  if (tSec < 0) return 0;
  if (tSec <= attack) return ramp(tSec, attack);
  if (release <= 0) return 1;
  return Math.exp((-4 * (tSec - attack)) / release);
}

function springShape(tSec, attack, decay, freq) {
  if (tSec < 0) return 0;
  if (tSec <= attack) return ramp(tSec, attack);
  const tr = tSec - attack;
  return Math.exp(-decay * tr) * Math.cos(2 * Math.PI * freq * tr);
}

function randomAxis() {
  const v = new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1));
  return v.lengthSq() < 1e-6 ? new THREE.Vector3(0, 1, 0) : v.normalize();
}

export class DrumcubeLayer extends BaseLayer {
  constructor(opts) {
    super(opts);
    this.preset = opts.preset || getResolvedPreset('drumcube', 'default');
    const { cube, params } = this.preset;
    this.cube = cube;
    this.params = params;

    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(24);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setIndex(FACES);

    this.baseColor = new THREE.Color(cube.color || '#ff5533');
    this.hsl = { h: 0, s: 0, l: 0 };
    this.baseColor.getHSL(this.hsl);

    this.material = new THREE.MeshBasicMaterial({
      color: this.baseColor.clone(),
      wireframe: !!cube.wireframe,
      side: THREE.DoubleSide
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.position.set(...(cube.position || [0, 0, 0]));
    this.group3d.add(this.mesh);

    this.ghosts = [];
    const ghostCount = clamp(Math.round(params.shake.ghosts || 0), 0, 8);
    for (let i = 0; i < ghostCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: this.baseColor.clone(),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const ghost = new THREE.Mesh(this.geometry, mat);
      ghost.frustumCulled = false;
      ghost.visible = false;
      this.group3d.add(ghost);
      this.ghosts.push(ghost);
    }

    this.env = {
      size: { t: -1e9, vel: 1 },
      shake: { t: -1e9, vel: 1 }
    };
    this.noiseState = {
      target: new THREE.Vector3(),
      current: new THREE.Vector3(),
      start: -1e9
    };
    this.rotationImpulses = [];
    this.baseQuat = new THREE.Quaternion();
    this.spinAngle = 0;
    this.audioParams = opts.audioParams || {};
    initCcBindings(this, this.store, this.preset);
    this._q = new THREE.Quaternion();
    this._impulseQuat = new THREE.Quaternion();
  }

  effectiveAmount(key, param) {
    return param[AMOUNT_FIELD[key]] || 0;
  }

  onStoreEvent(event) {
    if (event.type !== 'noteon') return;
    const note = event.data[0];
    const vel = event.data[1] / 127;
    const now = performance.now();
    for (const key of Object.keys(this.params)) {
      const param = this.params[key];
      const trig = param.trigger || {};
      if (trig.channel !== event.channel) continue;
      if (trig.note != null && trig.note !== note) continue;
      this.hit(key, param, vel, now);
    }
  }

  hit(key, param, vel, now) {
    const strength = param.useVelocity === false ? 1 : vel;
    if (key === 'size') {
      this.env.size = { t: now, vel: strength };
    } else if (key === 'shake') {
      this.env.shake = { t: now, vel: strength };
    } else if (key === 'rotation') {
      const amount = this.effectiveAmount('rotation', param) * strength;
      if (amount !== 0) {
        let axis;
        if (param.randomAxis) {
          axis = randomAxis();
        } else {
          axis = new THREE.Vector3(...(param.axis || [0, 1, 0]));
          if (axis.lengthSq() < 1e-6) axis = new THREE.Vector3(0, 1, 0);
          axis.normalize();
        }
        this.rotationImpulses.push({ t: now, axis, amount, mode: param.mode || 'spring' });
      }
    } else if (key === 'noise') {
      const scale = this.effectiveAmount('noise', param) * strength;
      this.noiseState.target
        .set(rand(-1, 1), rand(-1, 1), rand(-1, 1))
        .normalize()
        .multiplyScalar(scale);
      this.noiseState.start = now;
    }
  }

  update(dt) {
    const now = performance.now();
    const { cube, params } = this;
    const tSec = now / 1000;

    const sizeT = (now - this.env.size.t) / 1000;
    const sizeEnv = decayShape(sizeT, params.size.attack, params.size.release) * this.env.size.vel;
    const audioSize =
      typeof this.audioParams.size === 'function' ? this.audioParams.size() : 0;
    const scale = Math.max(
      0.01,
      (cube.size || 1) *
        (1 + audioSize * 2) *
        (1 + this.effectiveAmount('size', params.size) * sizeEnv)
    );

    this._q.copy(this.baseQuat);
    const keep = [];
    const springDecay = params.rotation.springDecay || 4;
    for (const imp of this.rotationImpulses) {
      const tr = (now - imp.t) / 1000;
      if (imp.mode === 'stay') {
        const shape = ramp(tr, params.rotation.attack);
        if (shape >= 0.999) {
          this.baseQuat.multiply(this._impulseQuat.setFromAxisAngle(imp.axis, imp.amount));
          continue;
        }
        this._q.multiply(this._impulseQuat.setFromAxisAngle(imp.axis, imp.amount * shape));
        keep.push(imp);
      } else {
        const shape = springShape(tr, params.rotation.attack, springDecay, params.rotation.springFreq || 2.5);
        if (tr > params.rotation.attack + 8 / Math.max(0.1, springDecay)) continue;
        if (shape !== 0) {
          this._q.multiply(this._impulseQuat.setFromAxisAngle(imp.axis, imp.amount * shape));
          keep.push(imp);
        }
      }
    }
    this.rotationImpulses = keep;

    if (cube.spin) {
      this.spinAngle += cube.spin * dt;
      this._q.multiply(this._impulseQuat.setFromAxisAngle(AXIS_Y, this.spinAngle));
    }
    this.mesh.quaternion.copy(this._q);
    this.mesh.scale.setScalar(scale);

    const noiseParam = params.noise;
    const vi = clamp(Math.round(noiseParam.vertex || 0), 0, 7);
    const noiseT = (now - this.noiseState.start) / 1000;
    if (noiseParam.returnToOrigin === false) {
      const rate = Math.min(1, dt / Math.max(0.01, noiseParam.attack || 0.05));
      this.noiseState.current.lerp(this.noiseState.target, rate);
    } else {
      const shape = decayShape(noiseT, noiseParam.attack, noiseParam.release);
      this.noiseState.current.copy(this.noiseState.target).multiplyScalar(shape);
    }
    const d = this.noiseState.current;
    for (let i = 0; i < 8; i++) {
      const displaced = i === vi;
      this.positions[i * 3] = CORNERS[i][0] + (displaced ? d.x : 0);
      this.positions[i * 3 + 1] = CORNERS[i][1] + (displaced ? d.y : 0);
      this.positions[i * 3 + 2] = CORNERS[i][2] + (displaced ? d.z : 0);
    }
    this.geometry.attributes.position.needsUpdate = true;

    const shakeT = (now - this.env.shake.t) / 1000;
    const shakeEnv = decayShape(shakeT, params.shake.attack, params.shake.release) * this.env.shake.vel;
    const shakeAmount = this.effectiveAmount('shake', params.shake) * shakeEnv;
    const w = 2 * Math.PI * (params.shake.freq || 30) * tSec;
    const base = cube.position || [0, 0, 0];
    const worldScale = typeof cube.scale === 'number' ? cube.scale : 4;
    const ax = typeof this.audioParams.posx === 'function' ? this.audioParams.posx() : 0;
    const ay = typeof this.audioParams.posy === 'function' ? this.audioParams.posy() : 0;
    const az = typeof this.audioParams.posz === 'function' ? this.audioParams.posz() : 0;
    const jx = Math.sin(w) * shakeAmount;
    const jy = Math.sin(w + 2.1) * shakeAmount;
    const jz = Math.sin(w + 4.2) * shakeAmount;
    this.mesh.position.set(
      (base[0] + ax) * worldScale + jx,
      (base[1] + ay) * worldScale + jy,
      (base[2] + az) * worldScale + jz
    );

    if (params.shake.colorShift) {
      const hue = (this.hsl.h + (params.shake.colorShift / 360) * clamp(shakeEnv, 0, 1)) % 1;
      this.material.color.setHSL(hue, this.hsl.s, this.hsl.l);
    }

    const ghostOpacity = (params.shake.ghostOpacity || 0) * clamp(shakeEnv, 0, 1);
    for (let i = 0; i < this.ghosts.length; i++) {
      const ghost = this.ghosts[i];
      ghost.material.opacity = ghostOpacity;
      ghost.visible = ghostOpacity > 0.01;
      if (!ghost.visible) continue;
      const phase = i * 1.7;
      const spread = 1 + i * 0.4;
      ghost.position.set(
        this.mesh.position.x + Math.sin(w + phase) * shakeAmount * spread,
        this.mesh.position.y + Math.sin(w + phase + 2.1) * shakeAmount * spread,
        this.mesh.position.z + Math.sin(w + phase + 4.2) * shakeAmount * spread
      );
      ghost.quaternion.copy(this.mesh.quaternion);
      ghost.scale.copy(this.mesh.scale);
      ghost.material.color.copy(this.material.color);
    }
  }
}