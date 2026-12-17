import * as THREE from 'three';

export class BaseLayer {
  constructor({ group, store, devices }) {
    this.group = group;
    this.store = store;
    this.channels = new Set(group.channels);
    this.devices = devices && devices.size ? devices : null;
    this.group3d = new THREE.Group();
    this.group3d.name = group.id;
    this.color = new THREE.Color(group.color || '#ffffff');
    this._unsub = store.onEvent((event) => {
      if (!this.channels.has(event.channel)) return;
      if (this.devices && event.inputId && !this.devices.has(event.inputId)) return;
      this.onStoreEvent(event);
    });
  }

  onStoreEvent(event) {}

  update(dt, t) {}

  dispose() {
    this._unsub();
    if (this._ccUnsub) this._ccUnsub();
    this.group3d.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) obj.material.dispose();
    });
  }
}