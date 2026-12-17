import * as THREE from 'three';

export const CAMERA_PRESETS = {
  tunnel: { position: [0, 0, 6], target: [0, 0, -10] },
  // fixed side view: from +X at the middle of the default tunnel depth,
  // looking straight at the tunnel axis so measures read like a score
  score: { position: [18, 4, -19], target: [0, 0, -19] }
};
export const CAMERA_VIEWS = ['tunnel', 'score', 'travel', 'orbit', 'fly'];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function createRenderer(container, { background = '#101014' } = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);

  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.z = 10;

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  container.appendChild(renderer.domElement);

  const layers = [];

  function resize() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  function registerLayer(layer) {
    layers.push(layer);
    scene.add(layer.group3d);
  }

  function unregisterLayer(layer) {
    const i = layers.indexOf(layer);
    if (i >= 0) layers.splice(i, 1);
    scene.remove(layer.group3d);
    layer.dispose();
  }

  function clearLayers() {
    for (const layer of [...layers]) unregisterLayer(layer);
  }

  function setBackground(color) {
    scene.background.set(color);
  }

  let cameraConfig = { view: 'tunnel', travelPeriod: 12, travelZoom: 0.35 };
  const cameraCenter = new THREE.Vector3(0, 0, 0);

  // free-navigation state (orbit / fly modes)
  const canvas = renderer.domElement;
  const lastLookTarget = new THREE.Vector3(0, 0, -10);
  const orbit = { target: new THREE.Vector3() };
  const orbitSph = new THREE.Spherical(14, 1.2, 0.6);
  const fly = { yaw: 0, pitch: 0, locked: false, keys: new Set() };
  let dragState = null;
  const _v1 = new THREE.Vector3();
  const _v2 = new THREE.Vector3();
  const _v3 = new THREE.Vector3();

  function releasePointerLock() {
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  }

  function applyCameraStatic() {
    if (cameraConfig.view === 'travel' || cameraConfig.view === 'orbit' || cameraConfig.view === 'fly') {
      return;
    }
    const preset = CAMERA_PRESETS[cameraConfig.view] || CAMERA_PRESETS.tunnel;
    camera.position.set(
      cameraCenter.x + preset.position[0],
      cameraCenter.y + preset.position[1],
      cameraCenter.z + preset.position[2]
    );
    camera.lookAt(
      cameraCenter.x + preset.target[0],
      cameraCenter.y + preset.target[1],
      cameraCenter.z + preset.target[2]
    );
    lastLookTarget.set(
      cameraCenter.x + preset.target[0],
      cameraCenter.y + preset.target[1],
      cameraCenter.z + preset.target[2]
    );
  }

  function setCameraConfig(cfg) {
    cameraConfig = { ...cameraConfig, ...cfg };
    if (!CAMERA_VIEWS.includes(cameraConfig.view)) cameraConfig.view = 'tunnel';
    const view = cameraConfig.view;
    if (view === 'orbit') {
      // anchor the orbit on whatever the previous view was looking at
      orbit.target.copy(lastLookTarget);
      _v1.copy(camera.position).sub(orbit.target);
      if (_v1.lengthSq() < 1e-6) _v1.set(0, 2, 14);
      orbitSph.setFromVector3(_v1);
      dragState = null;
      releasePointerLock();
    } else if (view === 'fly') {
      const dir = camera.getWorldDirection(_v1);
      fly.yaw = Math.atan2(-dir.x, -dir.z);
      fly.pitch = Math.asin(clamp(dir.y, -1, 1));
      fly.keys.clear();
      dragState = null;
      releasePointerLock();
    } else {
      releasePointerLock();
      applyCameraStatic();
    }
  }

  function setCameraCenter(x, y, z) {
    cameraCenter.set(x || 0, y || 0, z || 0);
    applyCameraStatic();
  }

  function setCameraView(name) {
    setCameraConfig({ view: name });
  }

  // --- orbit controls (blender-style): left-drag orbit, right-drag pan, wheel zoom ---
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    if (cameraConfig.view === 'fly') {
      if (!fly.locked && canvas.requestPointerLock) canvas.requestPointerLock();
      return;
    }
    if (cameraConfig.view !== 'orbit') return;
    dragState = { button: e.button, x: e.clientX, y: e.clientY };
    if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!dragState || cameraConfig.view !== 'orbit') return;
    const dx = e.clientX - dragState.x;
    const dy = e.clientY - dragState.y;
    dragState.x = e.clientX;
    dragState.y = e.clientY;
    if (dragState.button === 0) {
      orbitSph.theta -= dx * 0.005;
      orbitSph.phi = clamp(orbitSph.phi - dy * 0.005, 0.05, Math.PI - 0.05);
    } else {
      const panSpeed = orbitSph.radius * 0.0015;
      _v1.setFromMatrixColumn(camera.matrix, 0);
      _v2.setFromMatrixColumn(camera.matrix, 1);
      orbit.target.addScaledVector(_v1, -dx * panSpeed).addScaledVector(_v2, dy * panSpeed);
      lastLookTarget.copy(orbit.target);
    }
  });

  const endDrag = () => {
    dragState = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener(
    'wheel',
    (e) => {
      if (cameraConfig.view !== 'orbit') return;
      e.preventDefault();
      orbitSph.radius = clamp(orbitSph.radius * (e.deltaY > 0 ? 1.1 : 0.9), 0.5, 300);
    },
    { passive: false }
  );

  // --- fly controls (quake-style): pointer-lock mouse look + WASD ---
  document.addEventListener('pointerlockchange', () => {
    fly.locked = document.pointerLockElement === canvas;
  });

  document.addEventListener('mousemove', (e) => {
    if (cameraConfig.view !== 'fly' || !fly.locked) return;
    fly.yaw -= e.movementX * 0.0022;
    fly.pitch = clamp(fly.pitch - e.movementY * 0.0022, -1.55, 1.55);
  });

  const FLY_KEYS = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyC', 'ShiftLeft', 'ShiftRight'
  ]);
  window.addEventListener('keydown', (e) => {
    if (cameraConfig.view !== 'fly' || !FLY_KEYS.has(e.code)) return;
    const tag = (e.target && e.target.tagName) || '';
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag)) return;
    fly.keys.add(e.code);
    if (e.code === 'Space') e.preventDefault();
  });
  window.addEventListener('keyup', (e) => fly.keys.delete(e.code));
  window.addEventListener('blur', () => fly.keys.clear());

  function applyOrbit() {
    camera.position
      .setFromSphericalCoords(orbitSph.radius, orbitSph.phi, orbitSph.theta)
      .add(orbit.target);
    camera.lookAt(orbit.target);
    lastLookTarget.copy(orbit.target);
  }

  function applyFly(dt) {
    camera.rotation.order = 'YXZ';
    camera.rotation.set(fly.pitch, fly.yaw, 0);
    const boost = fly.keys.has('ShiftLeft') || fly.keys.has('ShiftRight') ? 3 : 1;
    const speed = 8 * boost * dt;
    _v1.set(-Math.sin(fly.yaw), 0, -Math.cos(fly.yaw));
    _v2.set(Math.cos(fly.yaw), 0, -Math.sin(fly.yaw));
    _v3.set(0, 0, 0);
    if (fly.keys.has('KeyW')) _v3.add(_v1);
    if (fly.keys.has('KeyS')) _v3.sub(_v1);
    if (fly.keys.has('KeyD')) _v3.add(_v2);
    if (fly.keys.has('KeyA')) _v3.sub(_v2);
    if (fly.keys.has('Space')) _v3.y += 1;
    if (fly.keys.has('KeyC')) _v3.y -= 1;
    if (_v3.lengthSq() > 0) camera.position.addScaledVector(_v3.normalize(), speed);
    camera.getWorldDirection(_v1);
    lastLookTarget.copy(camera.position).addScaledVector(_v1, 10);
  }

  function setFog(near, far, color) {
    scene.fog = new THREE.Fog(color, near, far);
  }

  function clearFog() {
    scene.fog = null;
  }

  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const t = performance.now();
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;

    const view = cameraConfig.view;
    if (view === 'travel') {
      const sec = t / 1000;
      const period = Math.max(1, cameraConfig.travelPeriod);
      const s = 0.5 - 0.5 * Math.cos((2 * Math.PI * sec) / period);
      const zoom =
        1 + cameraConfig.travelZoom * Math.sin((2 * Math.PI * sec) / Math.max(2, period / 3));
      const from = CAMERA_PRESETS.tunnel.position;
      const to = CAMERA_PRESETS.score.position;
      camera.position.set(
        cameraCenter.x + (from[0] + (to[0] - from[0]) * s) * zoom,
        cameraCenter.y + (from[1] + (to[1] - from[1]) * s) * zoom,
        cameraCenter.z + (from[2] + (to[2] - from[2]) * s) * zoom
      );
      camera.lookAt(cameraCenter);
      lastLookTarget.copy(cameraCenter);
    } else if (view === 'orbit') {
      applyOrbit();
    } else if (view === 'fly') {
      applyFly(dt);
    }

    for (const layer of layers) layer.update(dt, t);
    renderer.render(scene, camera);
  });

  return {
    scene,
    camera,
    renderer,
    registerLayer,
    unregisterLayer,
    clearLayers,
    setBackground,
    setCameraConfig,
    setCameraCenter,
    setCameraView,
    setFog,
    clearFog
  };
}