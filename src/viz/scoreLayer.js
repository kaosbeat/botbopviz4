import * as THREE from 'three';
import { BaseLayer } from './layer.js';
import { resolveViz } from './models.js';

const MODEL_FACTORIES = {
  'score/cube': (params) => {
    const size = Number(params.size) > 0 ? Number(params.size) : 0.6;
    return new THREE.Mesh(
      new THREE.BoxGeometry(size, size, size),
      new THREE.MeshBasicMaterial({ color: params.color || '#33aaff' })
    );
  }
};

function createMesh(viz, fallbackColor) {
  const factory = viz && MODEL_FACTORIES[`${viz.type}/${viz.subtype}`];
  if (factory) return factory(viz.params);
  return new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.6, 0.6),
    new THREE.MeshBasicMaterial({ color: fallbackColor, wireframe: true })
  );
}

export class ScoreLayer extends BaseLayer {
  constructor(opts) {
    super(opts);
    this.shapes = new Map();
    const channels = [...this.channels].sort((a, b) => a - b);
    channels.forEach((channel, i) => {
      const mesh = createMesh(resolveViz(this.group, channel), this.color);
      const x = -4 + i * 2;
      mesh.position.set(x, 0, 0);
      this.group3d.add(mesh);
      this.shapes.set(channel, { mesh, x });
    });
  }

  onStoreEvent(event) {
    const shape = this.shapes.get(event.channel);
    if (!shape) return;
    if (event.type === 'noteon') {
      shape.x += 0.5;
      if (shape.x > 4.5) shape.x = -4.5;
    } else if (event.type === 'cc') {
      shape.mesh.scale.setScalar(0.5 + event.data[1] / 127);
    }
  }

  update(dt) {
    for (const shape of this.shapes.values()) {
      shape.mesh.position.x += (shape.x - shape.mesh.position.x) * Math.min(1, dt * 6);
      shape.mesh.rotation.y += dt * 0.5;
    }
  }
}