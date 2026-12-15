// Arme en 3D à la première personne (three.js), dessinée par-dessus la caméra.

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/three/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../vendor/three/libs/meshopt_decoder.module.js';

const MODELS = {
  pistol: { url: 'assets/models/pistol.glb', scale: 1.0 },
  rifle: { url: 'assets/models/rifle.glb', scale: 1.0 },
  sniper: { url: 'assets/models/sniper.glb', scale: 0.9 },
};

const REST = { x: 0.28, y: -0.23, z: -0.58, ry: 0.16, rx: 0.03 };
const AIM = { x: 0.0, y: -0.19, z: -0.5, ry: 0, rx: 0 };

function flashTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,225,140,.95)');
  g.addColorStop(0.55, 'rgba(255,130,30,.55)'); g.addColorStop(1, 'rgba(255,90,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = 'destination-in';
  x.beginPath();
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, r = i % 2 ? 26 : 64; x.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
  x.fill();
  return new THREE.CanvasTexture(c);
}

export function createWeaponView(canvas) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  } catch {
    canvas.style.display = 'none';
    const noop = () => {};
    return { setWeapon: noop, fire: noop, setReloading: noop, setAim: noop, swap: noop, update: noop, setVisible: noop };
  }
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 10);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4150, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(-1.5, 3, 2); scene.add(sun);
  const flashLight = new THREE.PointLight(0xffb050, 0, 2); scene.add(flashLight);

  const rig = new THREE.Group(); scene.add(rig);
  const flash = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.34),
    new THREE.MeshBasicMaterial({ map: flashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false }),
  );
  flash.visible = false; flash.renderOrder = 10; rig.add(flash);

  const holders = {};
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  for (const [key, def] of Object.entries(MODELS)) {
    const holder = new THREE.Group(); holder.visible = false; rig.add(holder);
    holders[key] = { group: holder, muzzle: new THREE.Vector3(0, 0.05, -0.6) };
    loader.loadAsync(def.url).then((gltf) => {
      const model = gltf.scene;
      model.scale.setScalar(def.scale);
      const box = new THREE.Box3().setFromObject(model);
      // Origine à l'arrière de l'arme : le canon pointe vers -Z (devant la caméra).
      model.position.set(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -box.max.z);
      holder.add(model);
      holders[key].muzzle.set(0, (box.max.y - box.min.y) * 0.18, -(box.max.z - box.min.z) - 0.04);
    }).catch(() => {});
  }

  const st = { key: 'rifle', kick: 0, reload: 0, reloading: false, swap: 0, aim: 0, aiming: false, scoped: false, flashUntil: 0, last: 0, w: 0, h: 0, visible: true };

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || (w === st.w && h === st.h)) return;
    st.w = w; st.h = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }

  return {
    setWeapon(key) {
      st.key = key;
      for (const [k, h] of Object.entries(holders)) h.group.visible = k === key;
    },
    fire(strength = 1) {
      st.kick = Math.min(1.6, st.kick + strength);
      st.flashUntil = performance.now() + 55;
      flash.rotation.z = Math.random() * Math.PI; flash.scale.setScalar(0.8 + Math.random() * 0.5 + strength * 0.2);
    },
    setReloading(on) { st.reloading = on; },
    setAim(aiming, scoped) { st.aiming = aiming; st.scoped = scoped; },
    swap() { st.swap = 1; },
    setVisible(v) { st.visible = v; },
    update(now) {
      resize();
      const dt = Math.min(0.05, (now - (st.last || now)) / 1000); st.last = now;
      const ease = (cur, target, speed) => cur + (target - cur) * Math.min(1, dt * speed);
      st.kick = ease(st.kick, 0, 14);
      st.reload = ease(st.reload, st.reloading ? 1 : 0, 9);
      st.swap = ease(st.swap, 0, 7);
      st.aim = ease(st.aim, st.aiming ? 1 : 0, 12);
      const a = st.aim, lerp = (p, q) => p + (q - p) * a;
      const sway = Math.sin(now / 900) * 0.004 * (1 - a);
      rig.position.set(
        lerp(REST.x, AIM.x),
        lerp(REST.y, AIM.y) + sway - st.reload * 0.24 - st.swap * 0.45 + st.kick * 0.012,
        lerp(REST.z, AIM.z) + st.kick * 0.055,
      );
      rig.rotation.set(lerp(REST.rx, AIM.rx) + st.kick * 0.11 - st.reload * 0.55, lerp(REST.ry, AIM.ry), st.reload * 0.5);
      const m = holders[st.key].muzzle;
      const flashing = now < st.flashUntil;
      flash.visible = flashing; flash.position.copy(m);
      flashLight.intensity = flashing ? 3 : 0; flashLight.position.copy(rig.localToWorld(m.clone()));
      const show = st.visible && !(st.scoped && st.aim > 0.5);
      canvas.style.opacity = show ? 1 : 0;
      if (show || flashing) renderer.render(scene, camera);
    },
  };
}
