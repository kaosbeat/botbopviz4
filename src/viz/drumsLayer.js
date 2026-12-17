import * as THREE from 'three';
import { BaseLayer } from './layer.js';

export class DrumsLayer extends BaseLayer {
  constructor(opts) {
    super(opts);
    this.geometry = new THREE.SphereGeometry(0.25, 12, 12);
    this.blips = [];
    this.audioParams = opts.audioParams || {};
  }

  onStoreEvent(event) {
    if (event.type !== 'noteon') return;
    const material = new THREE.MeshBasicMaterial({
      color: this.color,
      transparent: true,
      opacity: 1
    });
    const mesh = new THREE.Mesh(this.geometry, material);
    mesh.position.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 5, 0);
    this.group3d.add(mesh);
    this.blips.push({ mesh, life: 1 });
  }

  update(dt) {
    const intensity = this.store.getParam('master.intensity');
    const audioFade =
      typeof this.audioParams.fade === 'function' ? this.audioParams.fade() : 0;
    const speed =
      (intensity === undefined ? 1.5 : 0.5 + intensity * 2) * (1 + audioFade * 2);
    for (let i = this.blips.length - 1; i >= 0; i--) {
      const blip = this.blips[i];
      blip.life -= dt * speed;
      blip.mesh.material.opacity = Math.max(0, blip.life);
      blip.mesh.scale.setScalar(1 + (1 - blip.life) * 0.8);
      if (blip.life <= 0) {
        this.group3d.remove(blip.mesh);
        blip.mesh.material.dispose();
        this.blips.splice(i, 1);
      }
    }
  }
}