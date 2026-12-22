// Arme en 3D à la première personne (three.js), dessinée par-dessus la caméra.
// Les modèles sont repeints ici (métal sombre + couleur d'accent par arme) et
// éclairés par un petit studio virtuel pour obtenir de vrais reflets.

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/three/loaders/GLTFLoader.js';

// length : longueur à l'écran (m). grip : position de la poignée le long de l'arme
// (0 = crosse, 1 = bouche du canon). rest / aim : position au repos et en visée.
const MODELS = {
  rifle: {
    url: 'assets/models/rifle.glb', length: 0.74, grip: 0.3, accent: 0xff5a1f,
    rest: { x: 0.125, y: -0.075, z: -0.27, ry: 0.11, rx: 0.05 }, aim: { x: 0, y: -0.062, z: -0.22 },
    skin: { Main: 'body', MainDark: 'polymer', MainLight: 'accent' }, kick: 1, eject: true,
  },
  sniper: {
    url: 'assets/models/sniper.glb', length: 1.08, grip: 0.3, accent: 0x35d6ff,
    rest: { x: 0.13, y: -0.07, z: -0.3, ry: 0.1, rx: 0.05 }, aim: { x: 0, y: -0.075, z: -0.24 },
    skin: { Green: 'paint', Black: 'polymer', DarkMetal: 'body', Grey: 'steel', Glass: 'glass' }, kick: 1.7, eject: false,
  },
  pistol: {
    url: 'assets/models/pistol.glb', length: 0.25, grip: 0.22, accent: 0xffc247,
    rest: { x: 0.115, y: -0.06, z: -0.36, ry: 0.12, rx: 0.06 }, aim: { x: 0, y: -0.043, z: -0.3 },
    skin: { LightMetal: 'steel', Black: 'polymer', Metal: 'body' }, kick: 1.25, eject: true,
  },
};

function materials(accent) {
  return {
    body: new THREE.MeshStandardMaterial({ color: 0x2b2f38, metalness: 0.85, roughness: 0.36 }),
    polymer: new THREE.MeshStandardMaterial({ color: 0x14161b, metalness: 0.15, roughness: 0.62 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xaeb6c2, metalness: 1, roughness: 0.24 }),
    paint: new THREE.MeshStandardMaterial({ color: 0xe6e9ee, metalness: 0.25, roughness: 0.42 }),
    accent: new THREE.MeshStandardMaterial({ color: accent, metalness: 0.35, roughness: 0.38, emissive: accent, emissiveIntensity: 0.12 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x06121c, metalness: 1, roughness: 0.05, emissive: accent, emissiveIntensity: 0.55 }),
  };
}

// Studio virtuel : un ciel dégradé et quelques panneaux lumineux, uniquement pour les reflets.
function studio(renderer) {
  const env = new THREE.Scene();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(10, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec3 p; void main(){ float h = normalize(p).y * 0.5 + 0.5; vec3 c = mix(vec3(0.05, 0.055, 0.07), vec3(0.55, 0.62, 0.74), smoothstep(0.35, 1.0, h)); gl_FragColor = vec4(c, 1.0); }',
    }),
  );
  env.add(sky);
  const panel = (color, intensity, x, y, z, w, h) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
  };
  panel(0xffffff, 9, -3, 5, 2, 5, 3);
  panel(0xffe2c4, 5, 5, 2, -1, 3, 4);
  panel(0x9fc8ff, 4, -4, 0.5, -4, 4, 2);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(env, 0.03).texture;
  pmrem.dispose();
  return tex;
}

function flashTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.22, 'rgba(255,232,160,.95)');
  g.addColorStop(0.55, 'rgba(255,140,40,.55)'); g.addColorStop(1, 'rgba(255,90,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = 'destination-in';
  x.beginPath();
  for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2, r = i % 2 ? 20 + Math.random() * 10 : 46 + Math.random() * 18; x.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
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
    return { setWeapon: noop, fire: noop, setReloading: noop, setAim: noop, swap: noop, update: noop, setVisible: noop, setSway: noop };
  }
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  scene.environment = studio(renderer);
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 10);
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(-1.5, 3, 2); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fc8ff, 0.9); rim.position.set(2, 0.5, -2); scene.add(rim);
  const flashLight = new THREE.PointLight(0xffb050, 0, 2.5); scene.add(flashLight);

  const rig = new THREE.Group(); scene.add(rig);
  const flashMat = new THREE.MeshBasicMaterial({ map: flashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  const flash = new THREE.Group(); flash.visible = false; rig.add(flash);
  const flashA = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), flashMat); flashA.renderOrder = 10; flash.add(flashA);
  // Second plan le long du canon : la flamme reste visible vue de derrière.
  const flashB = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.12), flashMat); flashB.rotation.y = Math.PI / 2; flashB.position.z = -0.1; flashB.renderOrder = 10; flash.add(flashB);

  // Douilles éjectées
  const brass = new THREE.MeshStandardMaterial({ color: 0xd8a54a, metalness: 1, roughness: 0.3 });
  const shellGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 8);
  const shells = Array.from({ length: 8 }, () => {
    const m = new THREE.Mesh(shellGeo, brass); m.visible = false; scene.add(m);
    return { mesh: m, v: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 };
  });
  let shellIdx = 0;

  const holders = {};
  const loader = new GLTFLoader();
  for (const [name, def] of Object.entries(MODELS)) {
    const holder = new THREE.Group(); holder.visible = false; rig.add(holder);
    holders[name] = { group: holder, muzzle: new THREE.Vector3(0, 0.02, -def.length * (1 - def.grip)), port: new THREE.Vector3(0.02, 0.03, -def.length * 0.1), def };
    loader.loadAsync(def.url).then((gltf) => {
      const model = gltf.scene, mats = materials(def.accent);
      model.traverse((o) => { if (o.isMesh) o.material = mats[def.skin[o.name]] || mats.body; });
      // Dans le fichier, le canon pointe vers +X : on le tourne vers -Z (devant la caméra).
      model.rotation.y = Math.PI / 2;
      const raw = new THREE.Box3().setFromObject(model);
      const s = def.length / (raw.max.z - raw.min.z);
      model.scale.setScalar(s);
      const box = new THREE.Box3().setFromObject(model);
      // Origine : sur la poignée, à hauteur des organes de visée.
      const z = box.max.z - (box.max.z - box.min.z) * def.grip;
      model.position.set(-(box.min.x + box.max.x) / 2, -box.max.y, -z);
      holder.add(model);
      const h = box.max.y - box.min.y;
      holders[name].muzzle.set(0, -h * (name === 'sniper' ? 0.42 : name === 'pistol' ? 0.18 : 0.3), box.min.z - z - 0.03);
      holders[name].port.set(0.03, -h * 0.25, -def.length * 0.12);
    }).catch(() => {});
  }

  const st = { key: 'rifle', kick: 0, kickV: 0, yaw: 0, reload: 0, reloading: false, swap: 0, aim: 0, aiming: false, scoped: false, flashUntil: 0, last: 0, w: 0, h: 0, visible: true, swayX: 0, swayY: 0, sx: 0, sy: 0, bolt: 0 };

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || (w === st.w && h === st.h)) return;
    st.w = w; st.h = h;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }

  function eject(h) {
    const s = shells[shellIdx++ % shells.length];
    s.mesh.position.copy(rig.localToWorld(h.port.clone()));
    s.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    s.v.set(0.9 + Math.random() * 0.5, 1.1 + Math.random() * 0.5, 0.15 + Math.random() * 0.3);
    s.spin.set(Math.random() * 30 - 15, Math.random() * 30 - 15, Math.random() * 30 - 15);
    s.life = 0.7; s.mesh.visible = true;
  }

  return {
    setWeapon(name) {
      st.key = name;
      for (const [k, h] of Object.entries(holders)) h.group.visible = k === name;
    },
    fire(strength = 1) {
      const h = holders[st.key];
      st.kickV += 9 * strength * h.def.kick;
      st.yaw = (Math.random() - 0.5) * 0.05 * strength;
      st.flashUntil = performance.now() + 60;
      flash.rotation.z = Math.random() * Math.PI; flash.scale.setScalar(0.75 + Math.random() * 0.5 + strength * 0.25);
      if (h.def.eject) eject(h); else st.bolt = 1;
    },
    setReloading(on) { st.reloading = on; },
    setAim(aiming, scoped) { st.aiming = aiming; st.scoped = scoped; },
    swap() { st.swap = 1; },
    setVisible(v) { st.visible = v; },
    // Vitesse de rotation de la caméra (degrés par image) : l'arme traîne un peu derrière.
    setSway(dx, dy) { st.swayX = Math.max(-1, Math.min(1, dx / 4)); st.swayY = Math.max(-1, Math.min(1, dy / 4)); },
    update(now) {
      resize();
      const dt = Math.min(0.05, (now - (st.last || now)) / 1000); st.last = now;
      const ease = (cur, target, speed) => cur + (target - cur) * Math.min(1, dt * speed);
      // Recul : un ressort amorti, plus vivant qu'un simple retour à zéro.
      st.kickV += (-st.kick * 260 - st.kickV * 22) * dt; st.kick += st.kickV * dt;
      st.kick = Math.max(-0.3, Math.min(1.8, st.kick));
      st.reload = ease(st.reload, st.reloading ? 1 : 0, 8);
      st.swap = ease(st.swap, 0, 7);
      st.aim = ease(st.aim, st.aiming ? 1 : 0, 13);
      st.bolt = ease(st.bolt, 0, 3.2);
      st.sx = ease(st.sx, st.swayX, 9); st.sy = ease(st.sy, st.swayY, 9);
      st.swayX *= 0.8; st.swayY *= 0.8;
      const h = holders[st.key], R = h.def.rest, A = h.def.aim;
      const a = st.aim, lerp = (p, q) => p + (q - p) * a, loose = 1 - a * 0.85;
      const breathe = Math.sin(now / 1100) * 0.0035 * loose, drift = Math.cos(now / 1700) * 0.0025 * loose;
      // Sniper : après le tir, l'arme bascule le temps de manœuvrer la culasse.
      const bolt = Math.sin(Math.min(1, st.bolt * 1.6) * Math.PI) * (st.bolt > 0.02 ? 1 : 0);
      rig.position.set(
        lerp(R.x, A.x) + drift - st.sx * 0.02 * loose,
        lerp(R.y, A.y) + breathe - st.reload * 0.2 - st.swap * 0.42 + st.kick * 0.008 + st.sy * 0.014 * loose - bolt * 0.02,
        lerp(R.z, A.z) + st.kick * 0.05,
      );
      rig.rotation.set(
        lerp(R.rx, 0) + st.kick * 0.085 - st.reload * 0.6 + st.swap * 0.5 + st.sy * 0.03 * loose,
        lerp(R.ry, 0) + st.yaw * st.kick - st.sx * 0.05 * loose + st.reload * 0.25,
        st.reload * 0.45 + bolt * 0.22 - st.sx * 0.04 * loose,
      );
      const flashing = now < st.flashUntil;
      flash.visible = flashing; flash.position.copy(h.muzzle);
      flashLight.intensity = flashing ? 4 : 0; flashLight.position.copy(rig.localToWorld(h.muzzle.clone()));
      let flying = false;
      for (const s of shells) {
        if (s.life <= 0) continue;
        s.life -= dt; flying = true;
        s.v.y -= 6 * dt;
        s.mesh.position.addScaledVector(s.v, dt);
        s.mesh.rotation.x += s.spin.x * dt; s.mesh.rotation.y += s.spin.y * dt; s.mesh.rotation.z += s.spin.z * dt;
        if (s.life <= 0) s.mesh.visible = false;
      }
      const show = st.visible && !(st.scoped && st.aim > 0.5);
      canvas.style.opacity = show ? 1 : 0;
      if (show || flashing || flying) renderer.render(scene, camera);
    },
  };
}
