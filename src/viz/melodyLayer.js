import * as THREE from 'three';
import { BaseLayer } from './layer.js';

export class MelodyLayer extends BaseLayer {
  constructor(opts) {
    super(opts);
    this.meshes = new Map();
    this.tint = new THREE.Color('#ffffff');
    this.audioParams = opts.audioParams || {};
  }

  onStoreEvent(event) {
    const key = `${event.channel}:${event.data[0]}`;
    if (event.type === 'noteon') {
      const size = 0.15 + (event.data[1] / 127) * 0.35;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(size, 12, 12),
        new THREE.MeshBasicMaterial({ color: this.color, transparent: true, opacity: 0.9 })
      );
      const index = [...this.channels].sort((a, b) => a - b).indexOf(event.channel);
      mesh.position.set(index * 1.5 - 3, 0, 0);
      this.group3d.add(mesh);
      this.meshes.set(key, mesh);
    } else if (event.type === 'noteoff') {
      const mesh = this.meshes.get(key);
      if (mesh) {
        this.group3d.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        this.meshes.delete(key);
      }
    }
  }

  update() {
    let tintAmount = 0;
    for (const channel of this.channels) {
      const cc2 = this.store.channelState(channel).cc.get(2);
      if (cc2 !== undefined) tintAmount = Math.max(tintAmount, cc2 / 255);
    }
    this.tint.copy(this.color).lerp(new THREE.Color('#ffffff'), tintAmount * 0.35);
    const audioSize =
      typeof this.audioParams.size === 'function' ? this.audioParams.size() : 0;
    const scale = 1 + audioSize * 2;
    for (const mesh of this.meshes.values()) {
      mesh.material.color.copy(this.tint);
      mesh.scale.setScalar(scale);
    }
  }
}