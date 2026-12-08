(() => {
'use strict';
const $ = id => document.getElementById(id);
const MPH = 2.23694, MI = 1609.344, G = 16, WL = 0, GO = 0.1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sm = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
const hs = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const soft = (h, f, k) => (h > f ? h : f + (h - f) * k);
const rnd = (a, b) => a + Math.random() * (b - a);
const fmt = t => { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2); };
const fmt3 = t => { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3); };
const LANE = [3.8, 7.4, 11.0]; // heist and motorway: lane centres, fast lane first
const MODES = ['free', 'race', 'heist', 'motorway'];
const PALETTE = [
  { name: 'Red', hex: 0xd7261e }, { name: 'Orange', hex: 0xff7a1a }, { name: 'Yellow', hex: 0xf5c400 },
  { name: 'Green', hex: 0x2aa84a }, { name: 'Light blue', hex: 0x5bbcf0 }, { name: 'Dark blue', hex: 0x14378c },
  { name: 'Purple', hex: 0x8a3fd0 }, { name: 'Pink', hex: 0xff6fb5 }, { name: 'Grey', hex: 0x7d838a },
  { name: 'White', hex: 0xf4f4f4 }, { name: 'Black', hex: 0x141414 }
];

// ---------- game state ----------
let MODE = 'free', WLV = WL, MAXMPH = 250, MAX = MAXMPH / MPH, HW = 6.4, RP = 12;
let phase = 'title', state = 'run', carIdx = 0, pendingMode = 'free', paint = null, placeLocked = 0;
let runT = 0, rt = 0, countT = 0, timeLeft = 180, endT = 0, endFn = null, bigT = -1, time = 0, raceTime = 0, shake = 0;
let TH = null, bS = 0, bL = 0; // bS / bL: snow and lake weights from the most recent biome() call
let curS = 0, curL = 0;        // snow and lake weights where the car is right now
let trafficOn = true, mwTop = 0, admLast = 0; // motorway: traffic switch and top speed; admin acceleration shown on the HUD
const keys = {};
const inp = { gas: false, brake: false, hb: false, steer: 0, endBrake: false, adm: 0 }; // this frame's driving input

// ---------- world shape (depends on the mode) ----------
const biome = (x, z) => {
  const s = z / 2200 + x / 4000 + 0.25 * Math.sin(x / 1000) + 0.2, p = ((s % 3) + 3) % 3;
  bS = sm(0.85, 1.15, p) * (1 - sm(1.85, 2.15, p));
  bL = sm(1.85, 2.15, p) * (1 - sm(2.85, 3, p));
};
// race and motorway are dead straight; free roam and heist wind about
const roadX = z => MODE === 'free' ? Math.sin(z * 0.004) * 140 + Math.sin(z * 0.0113) * 45
  : MODE === 'heist' ? Math.sin(z * 0.0012) * 180 + Math.sin(z * 0.0031) * 40 : 0;
const roadBase = z => MODE === 'free' ? Math.sin(z * 0.0031) * 14 + Math.sin(z * 0.009) * 5 + Math.sin(z * 0.045) * 1.1
  : MODE === 'heist' ? Math.sin(z * 0.0017) * 9 + Math.sin(z * 0.0041) * 3 : 0;
const roadH = z => {
  if (MODE !== 'free') return roadBase(z);
  biome(roadX(z), z); // in the lake district the road becomes a low causeway
  return roadBase(z) * (1 - bL) + (2.4 + Math.sin(z * 0.045) * 0.25) * bL;
};
const roadLen = z => Math.hypot(roadX(z + 1) - roadX(z), 1);
const roadYaw = z => Math.atan2(roadX(z + 1) - roadX(z), 1);
const hills = (x, z) => Math.sin(x * 0.0057 + 1) * Math.sin(z * 0.0049) * 34 + Math.sin(x * 0.013 + z * 0.009) * 9 + Math.sin(x * 0.031) * Math.cos(z * 0.027) * 3 + 8;
const height = (x, z) => {
  const r = roadH(z), d = Math.abs(x - roadX(z));
  if (MODE !== 'free') { bS = 0; bL = 0; return r + (soft(hills(x, z), 3, 0.1) - r) * sm(MODE === 'race' ? 24 : 30, 120, d); }
  biome(x, z);
  const wS = bS, wL = bL, wG = 1 - wS - wL, hl = hills(x, z);
  const grassH = soft(hl, 3, 0.1);
  const snowH = soft(hl * 1.5 + 14 + Math.abs(Math.sin(x * 0.011) * Math.sin(z * 0.013)) * 30, 4, 0.1);
  const n = Math.sin(x * 0.021 + 1) * Math.sin(z * 0.019) + Math.sin(x * 0.047) * Math.sin(z * 0.041) * 0.6 + Math.sin(x * 0.09 + z * 0.07) * 0.3;
  const lakeH = -7 + sm(0.3, 0.55, n) * (8 + 2 * n);
  // a little fine ripple so the ground is not billiard-smooth under the wheels
  const rip = (Math.sin(x * 0.19 + z * 0.13) * Math.sin(z * 0.23 - x * 0.07)) * 0.18 * (1 - wL);
  return r + (grassH * wG + snowH * wS + lakeH * wL + rip - r) * sm(12, 70, d);
};
const groundAt = (x, z) => Math.max(height(x, z), WLV);

// ---------- renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('game').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const horizon = new THREE.Color(0xdceff7);
scene.fog = new THREE.Fog(0xdceff7, 220, 780);
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.5, 2600);

const gcache = {}, mcache = {};
const GB = (w, h, d) => gcache[w + '_' + h + '_' + d] || (gcache[w + '_' + h + '_' + d] = new THREE.BoxGeometry(w, h, d));
const MP = (c, em = 0) => mcache[c + '_' + em] || (mcache[c + '_' + em] = new THREE.MeshPhongMaterial({ color: c, emissive: em, shininess: 60, specular: 0x333333 }));
const tb = (g, w, h, d, c, x, y, z, em) => { const m = new THREE.Mesh(GB(w, h, d), MP(c, em || 0)); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
const disposeGroup = g => g.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose()); });
const textTex = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t; };

// ---------- themes: each mode has its own sky and light ----------
const THEMES = {
  free:  { top: 0x3f8fe0, mid: 0x8fc4ea, hor: 0xdceff7, sun: 0xfff1d0, disc: 0xfff6d5, sunI: 1.0, hemS: 0xbfe3ff, hemG: 0x3a5a2a, hemI: 0.85, sd: [-0.5, 0.8, 0.45], fogN: 220, fogF: 780, cloud: 0xffffff },
  race:  { top: 0x2e82e4, mid: 0x86c3f0, hor: 0xe3f2fa, sun: 0xfff6e0, disc: 0xfffbe8, sunI: 1.1, hemS: 0xcde8ff, hemG: 0x3f6a2e, hemI: 0.9, sd: [-0.35, 0.85, 0.4], fogN: 300, fogF: 800, cloud: 0xffffff },
  heist: { top: 0x23366f, mid: 0xc4785a, hor: 0xffc58b, sun: 0xffa95a, disc: 0xffd9a0, sunI: 1.0, hemS: 0xffcfa0, hemG: 0x4a3a30, hemI: 0.75, sd: [0.35, 0.42, 0.85], fogN: 240, fogF: 800, cloud: 0xffcaa0, sunS: 1.45 },
  motorway: { top: 0x2c7ede, mid: 0x86c2f0, hor: 0xe0f0f8, sun: 0xfff4dc, disc: 0xfffbea, sunI: 1.1, hemS: 0xcde8ff, hemG: 0x3f6a2e, hemI: 0.9, sd: [-0.3, 0.7, 0.6], fogN: 300, fogF: 800, cloud: 0xffffff }
};
const skyGeo = new THREE.SphereGeometry(1900, 32, 20);
skyGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(skyGeo.attributes.position.count * 3), 3));
const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
scene.add(sky);
function bakeSky(t) {
  const p = skyGeo.attributes.position, a = skyGeo.attributes.color.array;
  const top = new THREE.Color(t.top), mid = new THREE.Color(t.mid), hor = new THREE.Color(t.hor), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const k = clamp(p.getY(i) / 1500, 0, 1);
    if (k < 0.3) c.copy(hor).lerp(mid, k / 0.3); else c.copy(mid).lerp(top, (k - 0.3) / 0.7);
    a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b;
  }
  skyGeo.attributes.color.needsUpdate = true;
}

// distant mountain ridges: two hazy layers that fade into the horizon colour, so the world has depth
const ridges = [];
function mkRidge(radius, base, amp, seed, shade) {
  const geo = new THREE.CylinderGeometry(radius, radius, 1, 160, 1, true), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    if (p.getY(i) > 0) {
      const n = Math.abs(Math.sin(a * 3 + seed)) * 0.5 + Math.sin(a * 7 + seed * 2) * 0.28 + Math.sin(a * 17 + seed * 3) * 0.14 + Math.sin(a * 43 + seed) * 0.06 + 0.3;
      p.setY(i, base + amp * Math.max(n, 0.05));
    } else p.setY(i, -150);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
  m.userData.shade = shade; m.frustumCulled = false; scene.add(m); ridges.push(m); return m;
}
mkRidge(1650, 40, 190, 1.3, 0.8); mkRidge(1780, 70, 240, 4.1, 0.9);

// the sun: a crisp glowing disc, a corona with rays and a soft halo (all camera-facing sprites, so it never looks like a lumpy ball)
function sunTex(kind) {
  const S = 256, h = S / 2, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), gr = g.createRadialGradient(h, h, 0, h, h, h);
  if (kind === 'core') {
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.27, 'rgba(246,246,246,1)'); gr.addColorStop(0.31, 'rgba(236,236,236,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
  } else if (kind === 'corona') {
    gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.5)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.14)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    g.globalCompositeOperation = 'lighter'; g.translate(h, h);
    for (let i = 0; i < 36; i++) {
      const a = i / 36 * 6.2832 + hs(i, 3) * 0.1, len = h * (0.55 + 0.45 * hs(i, 7)), w = 0.012 + 0.03 * hs(i, 11);
      const lg = g.createLinearGradient(0, 0, len, 0); lg.addColorStop(0, 'rgba(255,255,255,0.45)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
      g.save(); g.rotate(a); g.fillStyle = lg; g.beginPath(); g.moveTo(h * 0.2, -len * w); g.lineTo(len, 0); g.lineTo(h * 0.2, len * w); g.closePath(); g.fill(); g.restore();
    }
  } else {
    gr.addColorStop(0, 'rgba(255,255,255,0.4)'); gr.addColorStop(0.15, 'rgba(255,255,255,0.2)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.05)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
  }
  return new THREE.CanvasTexture(c);
}
const mkSun = (kind, add, order) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex(kind), blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, transparent: true, depthWrite: false, fog: false })); s.renderOrder = order; scene.add(s); return s; };
const sunHalo = mkSun('halo', true, 1), sunCorona = mkSun('corona', true, 2), sunCore = mkSun('core', false, 3);
sunHalo.material.opacity = 0.55; sunCorona.material.opacity = 0.8;

// clouds: soft, flat-bottomed puffs that drift slowly round the sky
const cloudMats = [0, 1, 2].map(k => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  for (let i = 0; i < 18; i++) {
    const cx = 40 + hs(i, k + 1) * 176, cy = 70 + (hs(i, k + 5) - 0.5) * 40 - Math.abs(cx - 128) * 0.15, r = 22 + hs(i, k + 9) * 30;
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
  g.globalCompositeOperation = 'source-atop';
  const sh = g.createLinearGradient(0, 30, 0, 110); sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(150,165,190,0.55)');
  g.fillStyle = sh; g.fillRect(0, 0, 256, 128);
  return new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, fog: false, opacity: 0.9 });
});
const clouds = new THREE.Group();
for (let i = 0; i < 42; i++) {
  const s = new THREE.Sprite(cloudMats[i % 3]), a = hs(i, 1) * 6.283, r = 450 + hs(i, 2) * 1050, w = 320 + hs(i, 3) * 520;
  s.scale.set(w, w * 0.5, 1); s.position.set(Math.cos(a) * r, 330 + hs(i, 4) * 300, Math.sin(a) * r); clouds.add(s);
}
scene.add(clouds);
const hemi = new THREE.HemisphereLight(0xbfe3ff, 0x3a5a2a, 0.85); scene.add(hemi);
const sunLight = new THREE.DirectionalLight(0xfff1d0, 1); sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
Object.assign(sunLight.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 20, far: 520 });
sunLight.shadow.camera.updateProjectionMatrix();
sunLight.shadow.bias = -0.0004; sunLight.shadow.normalBias = 0.5;
scene.add(sunLight, sunLight.target);
const sunDir = new THREE.Vector3(), sunPos = new THREE.Vector3();
function applyTheme(t) {
  TH = t; sunDir.set(t.sd[0], t.sd[1], t.sd[2]).normalize(); bakeSky(t); horizon.setHex(t.hor);
  hemi.color.setHex(t.hemS); hemi.groundColor.setHex(t.hemG); hemi.intensity = t.hemI;
  sunLight.color.setHex(t.sun); sunLight.intensity = t.sunI;
  const S = t.sunS || 1;
  sunCore.scale.set(366 * S, 366 * S, 1); sunCorona.scale.set(1500 * S, 1500 * S, 1); sunHalo.scale.set(4200 * S, 4200 * S, 1);
  sunCore.material.color.setHex(t.disc); sunCorona.material.color.setHex(t.sun); sunHalo.material.color.setHex(t.sun);
  cloudMats.forEach(m => m.color.setHex(t.cloud));
  const hor = new THREE.Color(t.hor), mid = new THREE.Color(t.mid), top = new THREE.Color(), c = new THREE.Color();
  ridges.forEach(r => { // bottom edge = horizon colour (so it melts into the haze), top edge = a bluer, darker ridge
    top.copy(hor).lerp(mid, 0.55).multiplyScalar(r.userData.shade);
    const pos = r.geometry.attributes.position, arr = r.geometry.attributes.color.array;
    for (let i = 0; i < pos.count; i++) { c.copy(pos.getY(i) > -100 ? top : hor); arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    r.geometry.attributes.color.needsUpdate = true;
  });
}

// ---------- terrain (re-centred on the car, snapped to a grid) ----------
const CELL = 8, SEG = 170, NV = SEG + 1, SIZE = CELL * SEG;
const tg = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); tg.rotateX(-Math.PI / 2);
const tp = tg.attributes.position, tcol = new Float32Array(tp.count * 3);
tg.setAttribute('color', new THREE.BufferAttribute(tcol, 3));
const lx = new Float32Array(tp.count), lz = new Float32Array(tp.count);
const hA = new Float32Array(tp.count), sA = new Float32Array(tp.count), lA = new Float32Array(tp.count);
for (let i = 0; i < tp.count; i++) { lx[i] = tp.getX(i); lz[i] = tp.getZ(i); }
const dc = document.createElement('canvas'); dc.width = dc.height = 256;
{ // ground detail texture: several sizes of speckle so the grass and rock do not look like flat paint
  const g = dc.getContext('2d'); g.fillStyle = '#e2e2e2'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 40; i++) { const v = 205 + Math.random() * 50 | 0, r = 14 + Math.random() * 30; g.fillStyle = `rgba(${v},${v},${v},0.35)`; g.beginPath(); g.arc(Math.random() * 256, Math.random() * 256, r, 0, 6.2832); g.fill(); }
  for (let i = 0; i < 6000; i++) { const v = 180 + Math.random() * 75 | 0; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 3, 1 + Math.random() * 3); }
}
const detail = new THREE.CanvasTexture(dc); detail.wrapS = detail.wrapT = THREE.RepeatWrapping; detail.repeat.set(SEG / 1.5, SEG / 1.5); detail.anisotropy = 8;
const terrain = new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ vertexColors: true, map: detail }));
terrain.frustumCulled = false; terrain.receiveShadow = true; scene.add(terrain);
const col = new THREE.Color(), cg = new THREE.Color(), cs = new THREE.Color(), cl = new THREE.Color();
const rock = new THREE.Color(0x8a8a80), rockD = new THREE.Color(0.5, 0.5, 0.52), mud = new THREE.Color(0.55, 0.62, 0.58), peak = new THREE.Color(0x77777a);
const dry = new THREE.Color(0.42, 0.4, 0.18), gravel = new THREE.Color(0.43, 0.4, 0.35);
const sand = new THREE.Color(0.86, 0.8, 0.58), isl = new THREE.Color(0.2, 0.48, 0.16);
function buildTerrain(cx, cz) {
  terrain.position.set(cx, 0, cz);
  for (let i = 0; i < tp.count; i++) { const h = height(cx + lx[i], cz + lz[i]); hA[i] = h; sA[i] = bS; lA[i] = bL; tp.setY(i, h); }
  for (let i = 0; i < tp.count; i++) {
    const ix = i % NV, iy = (i / NV) | 0, x = cx + lx[i], z = cz + lz[i], h = hA[i];
    const hl = hA[ix > 0 ? i - 1 : i], hr = hA[ix < SEG ? i + 1 : i], hd = hA[iy > 0 ? i - NV : i], hu = hA[iy < SEG ? i + NV : i];
    const slope = Math.hypot(hr - hl, hu - hd) / (2 * CELL), curv = (hl + hr + hd + hu) / 4 - h; // steepness, and valley (+) or crest (-)
    const wS = sA[i], wL = lA[i], wG = 1 - wS - wL;
    const n = hs(Math.round(x / CELL), Math.round(z / CELL)), meadow = sm(-5, 22, h);
    const patch = Math.sin(x * 0.011 + 1) * Math.sin(z * 0.009) * 0.5 + 0.5, patch2 = Math.sin(x * 0.037 + z * 0.021) * Math.sin(z * 0.031 - x * 0.013) * 0.5 + 0.5;
    const ao = 1 - clamp(curv * 0.035, -0.1, 0.22); // valleys a little darker, crests a little lighter
    cg.setRGB(0.13 + 0.07 * n + 0.12 * meadow + 0.05 * patch, 0.36 + 0.14 * n + 0.1 * meadow + 0.07 * patch + 0.04 * patch2, 0.1 + 0.05 * n)
      .lerp(dry, patch2 * 0.3 * sm(6, 26, h)).lerp(rock, sm(0.38, 0.8, slope)).lerp(rock, sm(30, 48, h + n * 6)).multiplyScalar(ao);
    const k = 0.92 + 0.08 * n;
    cs.setRGB(0.93 * k, 0.96 * k, k).lerp(mud, 1 - sm(2, 9, h)).lerp(rockD, sm(0.5, 0.95, slope)).lerp(peak, sm(55, 75, h + n * 8)).multiplyScalar(0.9 + 0.1 * ao);
    cl.setRGB(0.1, 0.3, 0.36).lerp(sand, sm(-0.5, 0.1, h)).lerp(isl, sm(1, 2.2, h)).lerp(rock, sm(0.5, 0.9, slope) * sm(1, 3, h));
    col.setRGB(cg.r * wG + cs.r * wS + cl.r * wL, cg.g * wG + cs.g * wS + cl.g * wL, cg.b * wG + cs.b * wS + cl.b * wL);
    const verge = (1 - sm(HW + 0.5, HW + 9, Math.abs(x - roadX(z)))) * 0.55; // worn gravel verge along the road edge
    if (verge > 0.01) col.lerp(gravel, verge);
    tcol[i * 3] = col.r; tcol[i * 3 + 1] = col.g; tcol[i * 3 + 2] = col.b;
  }
  tp.needsUpdate = true; tg.attributes.color.needsUpdate = true; tg.computeVertexNormals();
}

// ---------- water (free roam only) ----------
const wcv = document.createElement('canvas'); wcv.width = wcv.height = 128;
{
  const g = wcv.getContext('2d'); g.fillStyle = '#3a86b8'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 160; i++) {
    g.strokeStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.12})`; g.lineWidth = 1 + Math.random() * 1.5;
    const x = Math.random() * 128, y = Math.random() * 128, w = 6 + Math.random() * 16;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 3, x + w, y); g.stroke();
  }
}
const wtex = new THREE.CanvasTexture(wcv); wtex.wrapS = wtex.wrapT = THREE.RepeatWrapping; wtex.repeat.set(85, 85);
const water = new THREE.Mesh(new THREE.PlaneGeometry(3400, 3400).rotateX(-Math.PI / 2),
  new THREE.MeshPhongMaterial({ map: wtex, bumpMap: wtex, bumpScale: 1.4, transparent: true, opacity: 0.8, shininess: 120, specular: 0xaaccee, depthWrite: false }));
water.frustumCulled = false; scene.add(water);

// ---------- road ribbon: a painted texture for each mode ----------
function roadTexture(kind) {
  const W = kind === 'free' ? 128 : kind === 'race' ? 256 : 512, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = kind === 'free' ? '#2b2c30' : '#303136'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < W * 14; i++) { const v = 28 + Math.random() * 34 | 0; g.fillStyle = `rgb(${v},${v},${v + 3})`; g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
  g.lineCap = 'round';
  for (let i = 0; i < W / 10; i++) { // hairline cracks
    g.strokeStyle = 'rgba(8,8,10,' + (0.25 + Math.random() * 0.3) + ')'; g.lineWidth = 0.7 + Math.random(); g.beginPath();
    let x = rnd(8, W - 8), y = rnd(8, H - 70); g.moveTo(x, y);
    for (let k = 0; k < 4; k++) { x += rnd(-9, 9); y += rnd(4, 16); g.lineTo(x, y); }
    g.stroke();
  }
  for (let i = 0; i < W / 40; i++) { // repaired patches
    g.fillStyle = Math.random() < 0.5 ? 'rgba(10,10,12,.22)' : 'rgba(70,70,76,.16)'; g.fillRect(rnd(0, W - 30), rnd(0, H - 52), rnd(10, 30), rnd(14, 50));
  }
  const line = (x, w, color, frac) => { g.fillStyle = color; g.fillRect(x - w / 2, 0, w, H * frac); };
  const wear = (x, w) => { g.fillStyle = 'rgba(0,0,0,.14)'; g.fillRect(x - w / 2, 0, w, H); };
  if (kind === 'free') { line(8, 4, '#e8e8e8', 1); line(W - 8, 4, '#e8e8e8', 1); line(W / 2, 4, '#e8b923', 0.5); wear(W * 0.3, 12); wear(W * 0.7, 12); }
  else if (kind === 'race') {
    line(6, 4, '#e8e8e8', 1); line(W - 6, 4, '#e8e8e8', 1);
    [64, 128, 192].forEach(x => line(x, 4, '#e8e8e8', 0.34));
    [32, 96, 160, 224].forEach(x => { wear(x - 11, 9); wear(x + 11, 9); });
  } else {
    const px = m => (m + 15.8) * 16.2;
    g.fillStyle = '#8f9296'; g.fillRect(px(-2), 0, px(2) - px(-2), H);
    [-2.3, 2.3, -12.8, 12.8].forEach(m => line(px(m), 4, '#e8e8e8', 1));
    [-5.6, 5.6, -9.2, 9.2].forEach(m => line(px(m), 4, '#e8e8e8', 0.34));
    [-3.8, 3.8, -7.4, 7.4, -11, 11].forEach(m => { wear(px(m) - 13, 12); wear(px(m) + 13, 12); });
  }
  const t = new THREE.CanvasTexture(c); t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
const roadTex = { free: roadTexture('free'), race: roadTexture('race'), heist: roadTexture('heist') };
roadTex.motorway = roadTex.heist; // the motorway uses the same three-lane dual carriageway paint as the heist
const ROWS = 180, RSTEP = 8;
const rg = new THREE.BufferGeometry(), rpos = new Float32Array(ROWS * 6), ruv = new Float32Array(ROWS * 4), ridx = [];
for (let r = 0; r < ROWS - 1; r++) { const a = r * 2; ridx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
rg.setAttribute('position', new THREE.BufferAttribute(rpos, 3));
rg.setAttribute('uv', new THREE.BufferAttribute(ruv, 2)); rg.setIndex(ridx);
const road = new THREE.Mesh(rg, new THREE.MeshLambertMaterial({ map: roadTex.free, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
road.frustumCulled = false; road.receiveShadow = true; scene.add(road);
function buildRoad(cz) {
  const z0 = Math.floor((cz - ROWS * RSTEP / 2) / RSTEP) * RSTEP;
  for (let r = 0; r < ROWS; r++) {
    const z = z0 + r * RSTEP, x = roadX(z), dx = roadX(z + 1) - x, len = Math.hypot(dx, 1), nx = 1 / len, nz = -dx / len, y = roadH(z) + 0.12;
    rpos.set([x - HW * nx, y, z - HW * nz, x + HW * nx, y, z + HW * nz], r * 6);
    ruv.set([0, z / RP, 1, z / RP], r * 4);
  }
  rg.attributes.position.needsUpdate = true; rg.attributes.uv.needsUpdate = true; rg.computeVertexNormals();
}

// ---------- trees, bushes and rocks ----------
const TC = 30, TR = 22, MAXT = (2 * TR + 1) ** 2;
const mkTrees = (geo, color, flat) => { const m = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color, flatShading: !!flat }), MAXT); m.frustumCulled = false; m.castShadow = true; scene.add(m); return m; };
const trunkM = mkTrees(new THREE.CylinderGeometry(0.35, 0.5, 3, 6), 0x5b3d24);
const pineM = mkTrees(new THREE.ConeGeometry(2.6, 7, 7), 0xffffff);
const pineTopM = mkTrees(new THREE.ConeGeometry(1.9, 5, 7), 0xffffff);
const leafM = mkTrees(new THREE.IcosahedronGeometry(2.8, 1), 0xffffff, true);
const bushM = mkTrees(new THREE.IcosahedronGeometry(1, 1), 0xffffff, true);
const rockM = mkTrees(new THREE.DodecahedronGeometry(1, 0), 0xffffff, true);
const dummy = new THREE.Object3D(), tc = new THREE.Color();
function buildTrees(cx, cz) {
  const ix = Math.round(cx / TC), iz = Math.round(cz / TC), clear = MODE === 'free' ? 20 : 36; let nt = 0, np = 0, nb = 0, nu = 0, nr = 0;
  for (let a = -TR; a <= TR; a++) for (let b = -TR; b <= TR; b++) {
    const gx = ix + a, gz = iz + b, r = hs(gx, gz);
    const x = gx * TC + (hs(gz, gx) - 0.5) * TC * 0.9, z = gz * TC + (hs(gx + 7, gz + 3) - 0.5) * TC * 0.9;
    if (Math.abs(x - roadX(z)) < (r < 0.35 ? clear - 8 : clear)) continue;
    if (MODE === 'race' && z > -150 && z < MI + 150 && Math.abs(x) < 70) continue;
    const h = height(x, z), wS = bS, wL = bL;
    if (h < WLV + 0.9 || h > 40 + wS * 20) continue;
    if (r < 0.35) { // the gaps between trees: scrub bushes, and boulders on high or snowy ground
      const q = hs(gx + 11, gz + 17);
      if (wL > 0.5 || q < 0.55) continue;
      const rocky = h > 24 || wS > 0.4 || q > 0.9;
      if (rocky) {
        const s = 0.8 + q * 1.6; dummy.rotation.set(hs(gx, gz + 3) * 3, r * 20, hs(gz, gx + 9) * 3);
        dummy.scale.set(s * (1 + hs(gx + 2, gz) * 0.8), s * 0.6, s * (1 + hs(gx, gz + 2) * 0.8)); dummy.position.set(x, h + 0.25 * s, z); dummy.updateMatrix();
        rockM.setMatrixAt(nr, dummy.matrix); rockM.setColorAt(nr++, tc.setHSL(0.1, 0.05, 0.38 + 0.2 * hs(gz, gx + 7) + wS * 0.25));
      } else {
        const s = 0.7 + q; dummy.rotation.set(0, r * 20, 0); dummy.scale.set(s * 1.2, s * 0.8, s * 1.2); dummy.position.set(x, h + 0.5 * s, z); dummy.updateMatrix();
        bushM.setMatrixAt(nu, dummy.matrix); bushM.setColorAt(nu++, tc.setHSL(0.24 + 0.07 * hs(gz, gx + 5), 0.5, 0.2 + 0.1 * r));
      }
      continue;
    }
    if (wL > 0.5 && r < 0.75) continue;
    const s = 0.8 + hs(gx + 1, gz + 9) * 1.1 + wS * 0.3, broad = wS < 0.3 && wL < 0.3 && hs(gx + 3, gz + 5) < 0.45;
    dummy.rotation.set(0, r * 6, 0); dummy.scale.setScalar(s);
    dummy.position.set(x, h + 1.5 * s, z); dummy.updateMatrix(); trunkM.setMatrixAt(nt++, dummy.matrix);
    if (broad) { dummy.position.y = h + 4.4 * s; dummy.updateMatrix(); leafM.setMatrixAt(nb, dummy.matrix); leafM.setColorAt(nb++, tc.setHSL(0.22 + 0.06 * hs(gz, gx + 5), 0.5, 0.26 + 0.12 * r)); }
    else {
      const lum = 0.16 + 0.1 * r + wS * 0.6, hue = 0.27 + 0.07 * hs(gz, gx + 5), sat = 0.55 * (1 - wS) + 0.1 * wS;
      dummy.position.y = h + 6 * s; dummy.updateMatrix(); pineM.setMatrixAt(np, dummy.matrix); pineM.setColorAt(np, tc.setHSL(hue, sat, lum));
      dummy.position.y = h + 9.6 * s; dummy.updateMatrix(); pineTopM.setMatrixAt(np, dummy.matrix); pineTopM.setColorAt(np++, tc.setHSL(hue, sat, Math.min(0.9, lum + 0.03)));
    }
  }
  trunkM.count = nt; pineM.count = np; pineTopM.count = np; leafM.count = nb; bushM.count = nu; rockM.count = nr;
  [trunkM, pineM, pineTopM, leafM, bushM, rockM].forEach(m => { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; });
}

// ---------- road furniture: motorway barriers, rails, lamps and gantries; roadside posts in free roam ----------
const steelMat = new THREE.MeshPhongMaterial({ color: 0xaab0b6, shininess: 60, specular: 0x444444 });
const mkInst = (geo, mat, n) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; m.count = 0; scene.add(m); return m; };
const barrierM = mkInst(new THREE.BoxGeometry(0.6, 0.85, 8.2), new THREE.MeshPhongMaterial({ color: 0xb9bbb8, shininess: 20 }), ROWS);
const railM = mkInst(new THREE.BoxGeometry(0.16, 0.5, 8.2), steelMat, ROWS * 2);
const postM = mkInst(new THREE.BoxGeometry(0.12, 0.8, 0.12), steelMat, ROWS * 2);
const poleM = mkInst(new THREE.CylinderGeometry(0.1, 0.14, 9, 6), steelMat, 40);
const headM = mkInst(new THREE.BoxGeometry(0.7, 0.18, 1.3), new THREE.MeshBasicMaterial({ color: 0xfff2c0 }), 80);
const delM = mkInst(new THREE.BoxGeometry(0.14, 1, 0.14), new THREE.MeshLambertMaterial({ color: 0xf2f2ee }), ROWS);
const d2 = new THREE.Object3D(); d2.rotation.order = 'YXZ';
function buildFurniture(cz) {
  const all = [barrierM, railM, postM, poleM, headM, delM], mwy = MODE === 'heist' || MODE === 'motorway';
  if (!mwy && MODE !== 'free') { all.forEach(m => m.count = 0); return; }
  const z0 = Math.floor((cz - ROWS * RSTEP / 2) / RSTEP) * RSTEP; let nb = 0, nr = 0, np = 0, nl = 0, nh = 0, nd = 0;
  for (let r = 0; r < ROWS; r++) {
    const z = z0 + r * RSTEP, zm = z + RSTEP / 2, cx = roadX(zm), len = roadLen(zm), yaw = roadYaw(zm), y = roadH(zm), pitch = -Math.atan2(roadH(z + RSTEP) - roadH(z), RSTEP);
    const put = (mesh, idx, off, dy) => { d2.position.set(cx + off * len, y + dy, zm); d2.rotation.set(pitch, yaw, 0); d2.updateMatrix(); mesh.setMatrixAt(idx, d2.matrix); };
    if (mwy) {
      put(barrierM, nb++, 0, 0.55);
      put(railM, nr++, 16.2, 0.77); put(railM, nr++, -16.2, 0.77);
      put(postM, np++, 16.2, 0.52); put(postM, np++, -16.2, 0.52);
      if (((Math.round(z / RSTEP) % 6) + 6) % 6 === 0) { put(poleM, nl++, 0, 4.6); put(headM, nh++, 1.1, 9); put(headM, nh++, -1.1, 9); }
    } else if (((Math.round(z / RSTEP) % 5) + 5) % 5 === 0) { put(delM, nd++, HW + 1, 0.62); put(delM, nd++, -(HW + 1), 0.62); }
  }
  barrierM.count = nb; railM.count = nr; postM.count = np; poleM.count = nl; headM.count = nh; delM.count = nd;
  all.forEach(m => { m.instanceMatrix.needsUpdate = true; });
}
const signTex = lines => textTex(512, 160, (g, w, h) => {
  g.fillStyle = '#0b4ea2'; g.fillRect(0, 0, w, h); g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = '#fff'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center';
  lines.forEach((t, i) => g.fillText(t, w / 2, 70 + i * 64));
});
const signTexs = [signTex(['Swindon  3', 'Bristol  42']), signTex(['London  71', 'Services  2']), signTex(['No speed limit', 'Services  12'])];
const gantries = [];
for (let i = 0; i < 3; i++) {
  const g = new THREE.Group();
  [-17.2, 17.2].forEach(x => { const p = new THREE.Mesh(GB(0.5, 9, 0.5), steelMat); p.position.set(x, 4.5, 0); p.castShadow = true; g.add(p); });
  const beam = new THREE.Mesh(GB(35, 0.6, 0.6), steelMat); beam.position.set(0, 8.9, 0); beam.castShadow = true; g.add(beam);
  [-8, 8].forEach((x, k) => {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.8), new THREE.MeshBasicMaterial({ map: signTexs[(i + k) % 3], side: THREE.DoubleSide }));
    s.position.set(x, 7.2, 0); s.rotation.y = Math.PI; g.add(s);
  });
  g.visible = false; scene.add(g); gantries.push(g);
}

// ---------- race track props: gantries, barriers, stands, mile boards ----------
const raceProps = new THREE.Group(); raceProps.visible = false; scene.add(raceProps);
{
  const white = MP(0xf2f2f2);
  const bannerTex = (text, checker) => textTex(1024, 140, (g, w, h) => {
    g.fillStyle = checker ? '#111' : '#d7261e'; g.fillRect(0, 0, w, h);
    if (checker) for (let i = 0; i < 64; i++) for (let j = 0; j < 9; j++) if ((i + j) % 2 === 0 && (j < 2 || j > 6)) { g.fillStyle = '#fff'; g.fillRect(i * 16, j * 16, 16, 16); }
    g.fillStyle = '#fff'; g.font = 'bold 84px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (checker) { g.fillStyle = '#111'; g.fillRect(w / 2 - 190, 28, 380, h - 56); g.fillStyle = '#fff'; }
    g.fillText(text, w / 2, h / 2 + 4);
  });
  const gantry = (z, tex) => {
    const g = new THREE.Group();
    [-10, 10].forEach(x => { const p = new THREE.Mesh(GB(0.7, 8.5, 0.7), white); p.position.set(x, 4.25, 0); p.castShadow = true; g.add(p); });
    const beam = new THREE.Mesh(GB(21, 0.8, 0.8), white); beam.position.set(0, 8.4, 0); g.add(beam);
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(19.4, 2.6), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
    ban.position.set(0, 6.8, 0); ban.rotation.y = Math.PI; g.add(ban);
    g.position.set(0, 0.12, z); raceProps.add(g);
  };
  gantry(0, bannerTex('START', false)); gantry(MI, bannerTex('FINISH', true));
  const line = (z, w, d, tex, color) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: tex || null, color, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.rotation.x = -Math.PI / 2; m.position.set(0, 0.14, z); raceProps.add(m);
  };
  const chk = textTex(256, 32, g => { for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(i * 16, j * 16, 16, 16); } });
  line(0, 16.8, 0.6, null, 0xffffff); line(MI, 16.8, 2, chk, 0xffffff);
  const bcv = document.createElement('canvas'); bcv.width = 64; bcv.height = 16;
  { const g = bcv.getContext('2d'); g.fillStyle = '#d7261e'; g.fillRect(0, 0, 32, 16); g.fillStyle = '#f4f4f4'; g.fillRect(32, 0, 32, 16); }
  const bt = new THREE.CanvasTexture(bcv); bt.wrapS = bt.wrapT = THREE.RepeatWrapping; bt.repeat.set((MI + 600) / 6, 1);
  [-8.9, 8.9].forEach(x => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, MI + 600), new THREE.MeshPhongMaterial({ map: bt, shininess: 30 }));
    b.position.set(x, 0.62, (MI + 200) / 2); b.castShadow = b.receiveShadow = true; raceProps.add(b);
  });
  const crowd = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.9, 0.4), new THREE.MeshLambertMaterial({ color: 0xffffff }), 360);
  let nc = 0; const pal = [0xe63946, 0xf1c40f, 0x2a9df4, 0xffffff, 0x2ecc71, 0xff8c42, 0x9b59b6];
  [-1, 1].forEach(side => {
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.2 * (i + 1), 90), MP(0xb9bec6));
      b.position.set(side * (13 + i * 2.4), 0.6 * (i + 1), MI - 20); b.castShadow = b.receiveShadow = true; raceProps.add(b);
      for (let j = 0; j < 44; j++) {
        dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1);
        dummy.position.set(side * (13 + i * 2.4) + rnd(-0.7, 0.7), 1.2 * (i + 1) + 0.5, MI - 65 + j * 2.05); dummy.updateMatrix();
        crowd.setMatrixAt(nc, dummy.matrix); crowd.setColorAt(nc++, tc.setHex(pal[Math.floor(Math.random() * pal.length)]));
      }
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(11, 0.3, 92), MP(0x2c5fa8)); roof.position.set(side * 16.5, 8.2, MI - 20); roof.castShadow = true; raceProps.add(roof);
    for (let j = 0; j < 4; j++) { const p = new THREE.Mesh(GB(0.3, 8, 0.3), white); p.position.set(side * 11.4, 4, MI - 62 + j * 28); raceProps.add(p); }
  });
  crowd.count = nc; crowd.castShadow = true; raceProps.add(crowd);
  [['1/4 MILE', 0.25], ['1/2 MILE', 0.5], ['3/4 MILE', 0.75]].forEach(([label, f]) => {
    const tex = textTex(256, 120, (g, w, h) => { g.fillStyle = '#0b4ea2'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'bold 50px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, w / 2, h / 2); });
    [-1, 1].forEach(side => {
      const pole = new THREE.Mesh(GB(0.15, 2.8, 0.15), steelMat); pole.position.set(side * 9.8, 1.4, MI * f); raceProps.add(pole);
      const s = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.2), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
      s.position.set(side * 9.8, 3.2, MI * f); s.rotation.y = Math.PI; raceProps.add(s);
    });
  });
}

// ---------- particles: tyre smoke, sparks, impact dust ----------
const SMOKE_N = 60, smoke = [], sg = new THREE.SphereGeometry(0.5, 6, 5);
for (let i = 0; i < SMOKE_N; i++) {
  const m = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: 0xe6e6e6, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; m.userData = { life: 0, max: 1, size: 1, op: 0.45 }; scene.add(m); smoke.push(m);
}
let smokeI = 0, smokeT = 0;
function puff(x, y, z, color = 0xe6e6e6, size = 1, op = 0.45, life = 0) {
  const m = smoke[smokeI++ % SMOKE_N], u = m.userData;
  m.position.set(x, y, z); u.life = u.max = life || rnd(0.8, 1.3); u.size = size; u.op = op;
  m.material.color.setHex(color); m.scale.setScalar(0.5 * size); m.visible = true;
}
function updateSmoke(dt) {
  for (const m of smoke) {
    const u = m.userData; if (u.life <= 0) continue;
    u.life -= dt; if (u.life <= 0) { m.visible = false; continue; }
    const k = 1 - u.life / u.max;
    m.scale.setScalar((0.6 + k * 2.8) * u.size); m.position.y += dt * 1.2 * u.size; m.material.opacity = u.op * (1 - k);
  }
}

// ---------- car building helpers and the first three cars (c = paint colour) ----------
const part = (g, w, h, d, color, x, y, z, rx = 0, em = 0, ry = 0, rz = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshPhongMaterial({ color, emissive: em, shininess: 80, specular: 0x555555 }));
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = true; g.add(m); return m;
};
const glassPart = (...a) => { const m = part(...a); m.material.specular.setHex(0xffffff); m.material.shininess = 170; return m; };
function addWheels(g, r, w, x, zf, zr, spokes, rimColor) {
  const out = [], tire = new THREE.MeshLambertMaterial({ color: 0x151515 }), rim = new THREE.MeshPhongMaterial({ color: rimColor, shininess: 100, specular: 0x888888 });
  [[-1, zf], [1, zf], [-1, zr], [1, zr]].forEach(([sx, z]) => {
    const pivot = new THREE.Group(); pivot.position.set(sx * x, r, z);
    const wh = new THREE.Group(), tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 16), tire); tyre.castShadow = true; wh.add(tyre);
    if (spokes) {
      wh.add(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.66, r * 0.66, w + 0.02, 16), rim));
      for (let k = 0; k < 5; k++) { const s = new THREE.Mesh(new THREE.BoxGeometry(r * 1.2, w + 0.04, 0.05), tire); s.rotation.y = k * Math.PI / 5; wh.add(s); }
    }
    wh.rotation.z = Math.PI / 2; pivot.add(wh); g.add(pivot); out.push({ pivot, w: wh, front: z > 0 });
  });
  return out;
}
function buildClassic(c = 0xd7261e) {
  const g = new THREE.Group(), tails = [];
  part(g, 1.9, 0.55, 4.3, c, 0, 0.65, 0); part(g, 1.6, 0.5, 2.0, c, 0, 1.15, -0.2);
  glassPart(g, 1.62, 0.4, 0.05, 0x1b2a38, 0, 1.16, 0.82, -0.5); glassPart(g, 1.62, 0.38, 0.05, 0x1b2a38, 0, 1.16, -1.22);
  part(g, 1.4, 0.05, 0.8, 0x151515, 0, 1.0, 2.0);
  [-1, 1].forEach(s => { part(g, 0.4, 0.18, 0.06, 0xfff6c0, s * 0.65, 0.7, 2.16, 0, 0xfff0a0); tails.push(part(g, 0.4, 0.16, 0.06, 0xff2020, s * 0.65, 0.72, -2.16, 0, 0x660000)); });
  part(g, 1.7, 0.08, 0.4, 0x151515, 0, 1.4, -2.0);
  return { group: g, tails, wheels: addWheels(g, 0.38, 0.3, 1.0, 1.3, -1.3, false, 0), hood: [1.45, 0.4], wingY: 1.05, roof: 1.45 };
}
function buildSport(c = 0xc9cdd2) {
  const g = new THREE.Group(), glass = 0x14202b, dark = 0x101010, chrome = 0xe6e6e6, tails = [];
  part(g, 1.92, 0.5, 4.5, c, 0, 0.62, 0); part(g, 1.8, 0.22, 1.7, c, 0, 0.9, 1.25, 0.06);
  part(g, 1.56, 0.42, 1.55, c, 0, 1.08, -0.55); part(g, 1.4, 0.05, 1.3, c, 0, 1.32, -0.58);
  glassPart(g, 1.58, 0.24, 1.2, glass, 0, 1.1, -0.55); glassPart(g, 1.5, 0.45, 0.05, glass, 0, 1.07, 0.3, -0.62); glassPart(g, 1.5, 0.42, 0.05, glass, 0, 1.06, -1.35, 0.7);
  part(g, 1.8, 0.2, 1.0, c, 0, 0.88, -1.75, -0.08); part(g, 1.6, 0.05, 0.3, c, 0, 0.99, -2.1);
  part(g, 1.1, 0.22, 0.06, dark, 0, 0.62, 2.27); part(g, 1.3, 0.1, 0.05, dark, 0, 0.44, 2.26);
  tails.push(part(g, 1.5, 0.1, 0.05, 0xff2020, 0, 0.82, -2.27, 0, 0x660000)); part(g, 1.5, 0.12, 0.3, dark, 0, 0.36, -2.15);
  [-1, 1].forEach(s => {
    part(g, 0.5, 0.09, 0.06, 0xffffff, s * 0.7, 0.8, 2.27, 0, 0xcfe8ff, s * 0.25);
    part(g, 0.06, 0.12, 2.6, dark, s * 0.97, 0.4, 0); part(g, 0.2, 0.1, 0.12, c, s * 1.0, 1.0, 0.2);
    part(g, 0.3, 0.12, 0.95, c, s * 1.0, 0.76, 1.4); part(g, 0.3, 0.12, 0.95, c, s * 1.0, 0.76, -1.4);
  });
  const chromeMat = new THREE.MeshPhongMaterial({ color: chrome, emissive: 0x222222, shininess: 120 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.016, 8, 24), chromeMat); ring.position.set(0, 0.64, 2.31); g.add(ring);
  for (let k = 0; k < 3; k++) { const a = Math.PI / 2 + k * 2 * Math.PI / 3; part(g, 0.016, 0.12, 0.012, chrome, Math.cos(a) * 0.06, 0.64 + Math.sin(a) * 0.06, 2.315, 0, 0x222222, 0, a - Math.PI / 2); }
  [-0.62, -0.4, 0.4, 0.62].forEach(x => { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.25, 10), new THREE.MeshPhongMaterial({ color: 0x5a5a5a })); e.rotation.x = Math.PI / 2; e.position.set(x, 0.4, -2.3); g.add(e); });
  return { group: g, tails, wheels: addWheels(g, 0.4, 0.3, 1.0, 1.4, -1.4, true, 0xd0d4d8), hood: [1.12, 0.05], wingY: 1.05, roof: 1.35 };
}
function buildHyper(c = 0xf5c400) {
  const g = new THREE.Group(), glass = 0x101a24, dark = 0x0d0d0d, tails = [];
  part(g, 2.0, 0.34, 4.3, c, 0, 0.5, 0); part(g, 1.9, 0.1, 1.5, c, 0, 0.64, 1.55, 0.1);
  part(g, 1.5, 0.3, 1.9, c, 0, 0.88, -0.25); part(g, 1.3, 0.04, 1.0, c, 0, 1.05, -0.1);
  glassPart(g, 1.52, 0.18, 1.2, glass, 0, 0.92, -0.2); glassPart(g, 1.4, 0.55, 0.05, glass, 0, 0.88, 0.65, -1.15);
  part(g, 1.8, 0.14, 1.6, c, 0, 0.8, -1.4, -0.12);
  [-0.95, -1.25, -1.55, -1.85].forEach(z => part(g, 1.2, 0.025, 0.1, dark, 0, 0.89 + 0.12 * (z + 1.4), z, -0.12));
  part(g, 1.9, 0.05, 0.4, dark, 0, 0.33, 2.25); part(g, 1.1, 0.12, 0.06, dark, 0, 0.45, 2.17);
  part(g, 1.5, 0.15, 0.4, dark, 0, 0.36, -2.1); part(g, 1.9, 0.05, 0.5, dark, 0, 1.1, -2.05, 0.08);
  [-1, 1].forEach(s => {
    part(g, 0.06, 0.2, 0.9, dark, s * 1.0, 0.6, -0.9); part(g, 0.7, 0.1, 0.07, dark, s * 0.62, 0.6, 2.29);
    part(g, 0.6, 0.05, 0.06, 0xffffff, s * 0.62, 0.6, 2.33, 0, 0xffffff);
    tails.push(part(g, 0.7, 0.08, 0.05, 0xff2020, s * 0.55, 0.6, -2.17, 0, 0x660000));
    part(g, 0.26, 0.08, 0.14, c, s * 0.9, 0.85, 0.5); part(g, 0.34, 0.14, 0.95, c, s * 1.0, 0.72, 1.4); part(g, 0.34, 0.14, 0.95, c, s * 1.0, 0.72, -1.35);
    part(g, 0.06, 0.4, 0.2, dark, s * 0.7, 0.88, -1.95); part(g, 0.05, 0.22, 0.5, dark, s * 0.95, 1.1, -2.05);
  });
  [-0.3, 0.3].forEach(x => { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.25, 10), new THREE.MeshPhongMaterial({ color: 0x666666 })); e.rotation.x = Math.PI / 2; e.position.set(x, 0.5, -2.22); g.add(e); });
  return { group: g, tails, wheels: addWheels(g, 0.37, 0.32, 1.0, 1.4, -1.35, true, 0x9aa0a8), hood: [0.97, 0.3], wingY: 0.9, roof: 1.07 };
}
// (the CARS list, with the three new cars, comes after updateMotorway below)

// the player's car: chosen model + buoys + wings + police lights
const car3d = new THREE.Group(), body = new THREE.Group(); car3d.add(body); car3d.visible = false;
let model = null, wheels = [], hood = [1.45, 0.4], tails = [];
const buoys = new THREE.Group(); body.add(buoys);
{
  const orange = new THREE.MeshPhongMaterial({ color: 0xff7a1a }), white = new THREE.MeshPhongMaterial({ color: 0xf4f4f4 });
  [-1, 1].forEach(s => {
    const pont = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 3.2, 12), orange); pont.rotation.x = Math.PI / 2; pont.position.set(s * 2.0, 0.08, 0); buoys.add(pont);
    [1.6, -1.6].forEach(z => { const cap = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), orange); cap.position.set(s * 2.0, 0.08, z); buoys.add(cap); });
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.315, 0.315, 0.5, 12), white); band.rotation.x = Math.PI / 2; band.position.set(s * 2.0, 0.08, 0.6); buoys.add(band);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.09, 0.14), new THREE.MeshPhongMaterial({ color: 0x2a2a2a })); arm.position.set(s * 1.45, 0.45, 0.6); buoys.add(arm);
    const arm2 = arm.clone(); arm2.position.z = -0.9; buoys.add(arm2);
  });
}
buoys.scale.setScalar(0.001); buoys.visible = false;
let wingG = 0, wingsOut = false, buoyG = 0;
const wings = [];
{
  const white = new THREE.MeshPhongMaterial({ color: 0xf2f2f2 }), red = new THREE.MeshPhongMaterial({ color: 0xd7261e });
  [-1, 1].forEach(s => {
    const w = new THREE.Group(); w.position.set(s * 0.95, 1.05, -0.2); w.rotation.set(0, s * 0.3, s * 0.06);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.08, 1.5), white); panel.position.set(s * 2.2, 0, 0); w.add(panel);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.09, 0.2), red); stripe.position.set(s * 2.2, 0, 0.65); w.add(stripe);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.6, 0.7), red); tip.position.set(s * 4.4, 0.3, -0.2); w.add(tip);
    w.scale.set(0.001, 0.3, 0.3); w.visible = false; body.add(w); wings.push(w);
  });
}
const bar = new THREE.Group(), barR = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.3), new THREE.MeshPhongMaterial({ color: 0xff2020, emissive: 0x220000 }));
const barB = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.3), new THREE.MeshPhongMaterial({ color: 0x2050ff, emissive: 0x000022 }));
barR.position.set(0.3, 0, -0.2); barB.position.set(-0.3, 0, -0.2); bar.add(barR, barB); bar.visible = false; body.add(bar);
scene.add(car3d);

// ---------- traffic ----------
const TCOL = [0xc0392b, 0x2c6fd8, 0xe8e8e8, 0x2b2b2b, 0x8c9399, 0x1f7a4d, 0xe0b030, 0x6a3fb5, 0xf0f0f0, 0x142a52];
function trafficModel(kind) {
  const g = new THREE.Group(), c = TCOL[Math.floor(Math.random() * TCOL.length)], tire = 0x151515, glass = 0x14202b;
  let len, w;
  if (kind === 'lorry') {
    len = 11.8; w = 2.55;
    tb(g, 2.3, 0.5, 11.8, 0x2a2a2a, 0, 0.75, 0); tb(g, 2.4, 2.5, 2.4, c, 0, 1.95, 4.6); tb(g, 2.2, 1.0, 0.1, glass, 0, 2.4, 5.82);
    tb(g, 2.55, 3.2, 9.2, 0xeeeeee, 0, 2.35, -1.5);
    [[-1, 4.4], [1, 4.4], [-1, -2.2], [1, -2.2], [-1, -4.2], [1, -4.2]].forEach(([s, z]) => tb(g, 0.35, 0.9, 0.9, tire, s * 1.1, 0.45, z));
  } else if (kind === 'van') {
    len = 5.2; w = 2.0;
    tb(g, 2.0, 1.9, 3.5, c, 0, 1.55, -0.8); tb(g, 1.95, 1.2, 1.6, c, 0, 1.1, 1.75); tb(g, 1.8, 0.5, 0.08, glass, 0, 1.45, 2.56);
    [[-1, 1.7], [1, 1.7], [-1, -1.6], [1, -1.6]].forEach(([s, z]) => tb(g, 0.3, 0.76, 0.76, tire, s * 0.95, 0.38, z));
  } else {
    len = 4.3; w = 1.8;
    tb(g, 1.8, 0.6, 4.3, c, 0, 0.65, 0); tb(g, 1.55, 0.5, 2.1, c, 0, 1.15, -0.2); tb(g, 1.57, 0.3, 1.5, glass, 0, 1.17, -0.2);
    [[-1, 1.3], [1, 1.3], [-1, -1.3], [1, -1.3]].forEach(([s, z]) => tb(g, 0.28, 0.66, 0.66, tire, s * 0.92, 0.33, z));
  }
  [-1, 1].forEach(s => { tb(g, 0.4, 0.16, 0.06, 0xff2020, s * (w / 2 - 0.35), 0.95, -len / 2, 0x770000); tb(g, 0.4, 0.16, 0.06, 0xfff6c0, s * (w / 2 - 0.35), 0.8, len / 2, 0xcfc080); });
  return { g, len, w };
}
const TN = 26, KINDS = ['car', 'car', 'car', 'car', 'car', 'car', 'van', 'lorry'], traffic = [];
function initTraffic() {
  if (traffic.length) return;
  for (let i = 0; i < TN; i++) {
    const kind = KINDS[i % KINDS.length], m = trafficModel(kind); m.g.visible = false; scene.add(m.g);
    traffic.push({ g: m.g, len: m.len, w: m.w, kind, dir: 1, lane: 0, z: 0, v: 0, cruise: 0, wx: 0, y: 0, active: false, wob: 0 });
  }
}

// ---------- the criminal's black van ----------
const VAN_BASE = 74; // m/s (about 165 mph). Raise it to make the chase harder.
const van = { g: new THREE.Group(), z: 0, off: LANE[1], lane: 1, v: 0, t: 2, boost: 0, bt: 10, hit: false, spin: 0, slide: 0, yawOff: 0, wx: 0, y: 0, w: 2.1, len: 5.8 };
{
  const g = van.g, black = 0x15161a;
  tb(g, 2.1, 1.9, 3.9, black, 0, 1.55, -0.95); tb(g, 2.0, 1.25, 1.8, black, 0, 1.15, 1.9);
  tb(g, 1.8, 0.55, 0.08, 0x0a1218, 0, 1.4, 2.82); tb(g, 2.02, 0.45, 0.9, 0x0a1218, 0, 1.4, 1.9);
  tb(g, 2.1, 0.35, 0.3, 0x0a0a0a, 0, 0.5, 2.95); tb(g, 0.04, 1.7, 0.04, 0x333333, 0, 1.55, -2.93);
  [-1, 1].forEach(s => { tb(g, 0.4, 0.2, 0.06, 0xff2020, s * 0.8, 0.95, -2.93, 0xaa0000); tb(g, 0.2, 0.12, 0.06, 0xffa000, s * 0.4, 2.4, -2.93, 0x884400); tb(g, 0.4, 0.2, 0.06, 0xfff6c0, s * 0.7, 0.8, 2.98, 0xcfc080); });
  [[-1, 2.0], [1, 2.0], [-1, -1.8], [1, -1.8]].forEach(([s, z]) => tb(g, 0.32, 0.76, 0.76, 0x111111, s * 1.0, 0.38, z));
  g.visible = false; scene.add(g);
}
function placeVan() {
  const z = van.z, len = roadLen(z);
  van.wx = roadX(z) + van.off * len; van.y = roadH(z) + 0.12;
  van.g.position.set(van.wx, van.y, z);
  van.g.rotation.set(-Math.atan2(roadH(z + 2) - roadH(z - 2), 4), roadYaw(z) + van.yawOff + van.spin, 0, 'YXZ');
}
const laneClear = (L, ahead) => !traffic.some(c => c.active && c.dir > 0 && c.lane === L && c.z > van.z - (c.len / 2 + 6) && c.z < van.z + ahead + c.len / 2);
function updateVan(dt) {
  if (van.hit) {
    van.v *= Math.exp(-1.2 * dt); van.spin += dt * 2.4 * Math.sign(van.slide); van.off += van.slide * dt * 0.4; van.slide *= Math.exp(-1.5 * dt);
  } else {
    const pLat = (car.x - roadX(car.z)) / roadLen(car.z), dist = van.z - car.z, here = van.lane;
    van.t -= dt;
    const blocked = !laneClear(here, 25 + van.v * 0.9);
    const pressed = dist < 90 && dist > -20 && Math.abs(pLat - LANE[here]) < 2.6;
    if (blocked || pressed || van.t <= 0) {
      const opts = [here - 1, here + 1].filter(L => L >= 0 && L <= 2 && laneClear(L, 30 + van.v * 0.7));
      if (opts.length && (blocked || pressed || Math.random() < 0.55)) {
        opts.sort((a, b) => Math.abs(LANE[b] - pLat) - Math.abs(LANE[a] - pLat));
        van.lane = (pressed || blocked) ? opts[0] : opts[Math.floor(Math.random() * opts.length)];
      }
      van.t = rnd(1.4, 3.2);
    }
    van.bt -= dt; if (van.bt < 0) { van.boost = rnd(2.5, 4); van.bt = rnd(12, 20); }
    van.boost = Math.max(0, van.boost - dt);
    let target = VAN_BASE + 14 * clamp(1 - dist / 260, 0, 1) + (van.boost > 0 ? 11 : 0), lead = null, lg = 1e9;
    for (const c of traffic) if (c.active && c.dir > 0 && c.lane === van.lane) { const g = c.z - van.z - (c.len + van.len) / 2; if (g > -1 && g < lg) { lg = g; lead = c; } }
    if (lead && lg < 40) target = Math.min(target, lead.v + (lg - 12) * 0.6);
    van.v += clamp(target - van.v, -30 * dt, 22 * dt);
    const prev = van.off; van.off += clamp(LANE[van.lane] - van.off, -4.5 * dt, 4.5 * dt);
    van.yawOff = Math.atan2((van.off - prev) / Math.max(dt, 1e-4), Math.max(van.v, 10));
  }
  van.z += van.v * dt; placeVan();
}

// ---------- race rivals ----------
const aiCars = [];
function makeRivals() {
  aiCars.forEach(a => { scene.remove(a.g); disposeGroup(a.g); }); aiCars.length = 0;
  const lanes = [6.3, 2.1, -6.3], cols = PALETTE.map(p => p.hex).filter(h => h !== paint).sort(() => Math.random() - 0.5);
  lanes.forEach((x, k) => {
    const m = CARS[(carIdx + 1 + k) % CARS.length].build(cols[k]); scene.add(m.group); m.group.position.set(x, 0.12, -8);
    // rivals are a little slower than a clean 250 mph run, so the best driver wins
    aiCars.push({ g: m.group, m, lane: x, z: -8, v: 0, top: rnd(232, 248) / MPH, acc: rnd(0.9, 1.0), delay: rnd(0.15, 0.45), wr: 0, fin: false, time: 0 });
  });
}
function updateRace(dt) {
  if (state === 'count') return;
  // the race clock keeps running after you cross the line (runT stops), so rivals who finish later get the right time
  if (state === 'run') rt = runT; else rt += dt;
  for (const a of aiCars) {
    if (!a.fin && rt > a.delay) {
      const top = Math.min(MAX, a.top * (1 + clamp((car.z - a.z) / 3000, -0.02, 0.02)));
      a.v += (8 + 34 * (1 - Math.pow(Math.min(a.v / top, 1), 3))) * a.acc * dt; a.v = Math.min(a.v, top);
    }
    if (a.fin) a.v = Math.max(0, a.v - 34 * dt);
    a.z += a.v * dt; a.g.position.set(a.lane, 0.12, a.z);
    a.wr += a.v * dt / 0.38; a.m.wheels.forEach(o => { o.w.rotation.x = a.wr; });
    if (!a.fin && a.z + 2.2 >= MI) {
      a.fin = true; a.time = rt - (a.z + 2.2 - MI) / Math.max(a.v, 1);
      if (state === 'end') a.time = Math.max(a.time, raceTime + 0.001); // crossed after you, so it ranks behind you
    }
  }
  if (state === 'run' && car.z + 2.2 >= MI) {
    raceTime = rt - (car.z + 2.2 - MI) / Math.max(car.vz, 1);
    placeLocked = 1 + aiCars.filter(a => a.fin && a.time < raceTime).length; // your place is fixed the moment you cross the line
    big('FINISH!', true);
    finish(raceResults, 3.2);
  }
}
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : Math.min(n % 10, 4) % 4] || 'th');
function raceResults() {
  const rivals = aiCars.map((a, i) => ({ n: 'Rival ' + (i + 1), t: a.fin ? a.time : rt + (MI - 2.2 - a.z) / Math.max(a.v, 20), est: !a.fin }));
  rivals.sort((a, b) => a.t - b.t);
  const rows = rivals.slice(); rows.splice(Math.max(0, placeLocked - 1), 0, { n: 'You', t: raceTime, you: true });
  const place = Math.max(1, placeLocked);
  showResult(place === 1 ? 'You won!' : ordinal(place) + ' place', 'Your time over the mile: ' + fmt3(raceTime),
    rows.map((r, i) => ({ text: (i + 1) + '.  ' + r.n + '   ' + fmt3(r.t) + (r.est ? ' (est.)' : ''), you: r.you })), 'Race again');
}

// ---------- traffic behaviour ----------
function respawn(c, init) {
  c.dir = Math.random() < 0.6 || c.kind === 'lorry' ? 1 : -1;
  c.lane = c.kind === 'lorry' ? 2 : Math.floor(Math.random() * 3);
  c.cruise = c.dir > 0 ? [40, 33, 27][c.lane] + rnd(-3, 3) : -([36, 32, 28][c.lane] + rnd(-1.5, 1.5));
  if (c.kind === 'lorry') c.cruise = 24 + rnd(-1, 1);
  c.v = c.cruise;
  for (let t = 0; t < 10; t++) {
    const z = init ? car.z + rnd(70, 1200) : (c.dir < 0 || c.v < car.vz) ? car.z + rnd(650, 1300) : car.z - rnd(250, 420);
    c.z = z;
    if (!traffic.some(o => o !== c && o.active && o.dir === c.dir && o.lane === c.lane && Math.abs(o.z - z) < (o.len + c.len) / 2 + 40) && !(MODE === 'heist' && c.dir > 0 && c.lane === van.lane && Math.abs(z - van.z) < 40)) break;
  }
  c.active = true; c.wob = 0; c.g.visible = true;
}
function updateTraffic(dt) {
  for (const c of traffic) {
    if (!c.active) continue;
    const s = c.dir; let lead = null, gap = 1e9;
    for (const o of traffic) if (o !== c && o.active && o.dir === s && o.lane === c.lane) {
      const g = (o.z - c.z) * s - (o.len + c.len) / 2; if (g > -0.5 && g < gap) { gap = g; lead = o; }
    }
    let sp = c.v * s, tsp = c.cruise * s;
    if (lead && gap < 38) tsp = Math.min(tsp, lead.v * s - Math.max(0, 14 - gap) * 0.5);
    sp += (tsp - sp) * Math.min(1, 2.5 * dt); c.v = sp * s;
    if (lead && gap < 6) c.z = lead.z - s * ((lead.len + c.len) / 2 + 6);
    c.z += c.v * dt;
    const rel = c.z - car.z;
    if (c.dir < 0 ? rel < -450 : ((rel < -460 && c.v <= car.vz + 1) || rel > 1500)) respawn(c, false);
    const len = roadLen(c.z), off = (c.dir > 0 ? 1 : -1) * LANE[c.lane];
    c.wx = roadX(c.z) + off * len; c.y = roadH(c.z) + 0.12;
    c.g.position.set(c.wx, c.y, c.z);
    c.g.rotation.set(-Math.atan2(roadH(c.z + 2) - roadH(c.z - 2), 4) * c.dir, roadYaw(c.z) + (c.dir < 0 ? Math.PI : 0), Math.sin(time * 40) * c.wob * 0.06, 'YXZ');
    c.wob = Math.max(0, c.wob - dt * 1.2);
  }
}
// hits between your car and the traffic. The check sweeps along the whole distance you moved this frame, so even 1000 mph cannot slip through a car.
function trafficHits(dt) {
  car.hitCd = Math.max(0, car.hitCd - dt);
  if (car.hitCd > 0) return;
  const lo = Math.min(car.pz, car.z), hi = Math.max(car.pz, car.z);
  for (const c of traffic) {
    if (!c.active) continue;
    const hh = (c.len + 4.4) / 2, dz = c.z - car.z, dx = c.wx - car.x;
    if (c.z > lo - hh && c.z < hi + hh && Math.abs(dx) < (c.w + 1.9) / 2 && Math.abs(c.y - car.y) < 2) {
      car.hitCd = 0.5; c.wob = 1; shake = 1;
      if (!inp.adm) { // the admin's acceleration setting means nothing can slow you down, traffic included
        const k = c.dir > 0 ? 0.6 : 0.3;
        car.vx = car.vx * k + (dx > 0 ? -6 : 6); car.vz *= k;
        if (c.dir > 0 && dz > 0 && Math.abs(dx) < 1.6) car.z = c.z - hh - 0.2;
        c.v *= 0.8;
      }
      for (let i = 0; i < 6; i++) puff(car.x + dx * 0.5 + rnd(-1, 1), car.y + 0.6, car.z + dz * 0.5, 0xffb347, 0.35, 0.9, 0.35);
      break;
    }
  }
}
function updateHeist(dt) {
  updateTraffic(dt); updateVan(dt); trafficHits(dt);
  if (state === 'run' && !van.hit) {
    const dz = van.z - car.z, dx = van.wx - car.x;
    if (Math.abs(dz) < (van.len + 4.4) / 2 && Math.abs(dx) < (van.w + 1.9) / 2 && Math.abs(van.y - car.y) < 2.5) {
      van.hit = true; van.slide = dx > 0 ? 6 : -6; flash(0.85); shake = 1.4;
      for (let i = 0; i < 16; i++) puff(van.wx + rnd(-1, 1), van.y + rnd(0.3, 1.5), van.z + rnd(-2, 2), i % 2 ? 0xffb347 : 0xbbbbbb, i % 2 ? 0.4 : 1.4, 0.8, 0.6);
      const left = timeLeft;
      finish(() => showResult('Got him!', 'You rammed the van with ' + fmt(left) + ' left on the clock.', [], 'Play again'), 1.6);
    }
  }
}
// motorway: a dead-straight road, no rules, and the traffic is optional
function updateMotorway(dt) { if (trafficOn) { updateTraffic(dt); trafficHits(dt); } }

// ---------- the three new cars ----------
function buildMuscle(c = 0x2a6fd8) { // muscle car: racing stripes, hood scoop and a chrome supercharger
  const g = new THREE.Group(), glass = 0x14202b, dark = 0x101010, chrome = 0xe2e2e2, stripe = 0xf4f4f4, tails = [];
  const chromeMat = new THREE.MeshPhongMaterial({ color: chrome, shininess: 120, specular: 0xffffff });
  part(g, 2.0, 0.6, 4.7, c, 0, 0.7, 0);
  part(g, 1.9, 0.16, 1.7, c, 0, 1.06, 1.45);
  part(g, 1.64, 0.5, 1.8, c, 0, 1.3, -0.55);
  part(g, 1.5, 0.05, 1.5, c, 0, 1.57, -0.55);
  glassPart(g, 1.66, 0.3, 1.5, glass, 0, 1.32, -0.55);
  glassPart(g, 1.5, 0.42, 0.05, glass, 0, 1.3, 0.4, -0.7);
  glassPart(g, 1.5, 0.38, 0.05, glass, 0, 1.3, -1.5, 0.7);
  part(g, 1.9, 0.14, 0.9, c, 0, 1.0, -1.95);
  part(g, 1.8, 0.07, 0.35, c, 0, 1.14, -2.25, 0.12);
  [-0.22, 0.22].forEach(x => {
    part(g, 0.2, 0.02, 1.7, stripe, x, 1.15, 1.45); part(g, 0.2, 0.02, 1.5, stripe, x, 1.6, -0.55); part(g, 0.2, 0.02, 0.9, stripe, x, 1.08, -1.95);
  });
  part(g, 0.7, 0.24, 0.9, dark, 0, 1.26, 1.3);
  part(g, 0.5, 0.14, 0.5, chrome, 0, 1.42, 1.3);
  part(g, 2.02, 0.14, 0.14, chrome, 0, 0.48, 2.4); part(g, 2.02, 0.14, 0.14, chrome, 0, 0.48, -2.4);
  part(g, 1.3, 0.22, 0.06, dark, 0, 0.72, 2.37);
  [-1, 1].forEach(s => {
    part(g, 0.32, 0.3, 0.08, 0xfff6c0, s * 0.72, 0.8, 2.37, 0, 0xfff0a0);
    tails.push(part(g, 0.6, 0.22, 0.06, 0xff2020, s * 0.6, 0.86, -2.37, 0, 0x660000));
    part(g, 0.3, 0.14, 1.2, c, s * 1.02, 0.88, 1.5); part(g, 0.34, 0.16, 1.3, c, s * 1.02, 0.88, -1.45);
    const e = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.2, 8), chromeMat);
    e.rotation.x = Math.PI / 2; e.position.set(s * 1.0, 0.36, -0.2); g.add(e);
  });
  return { group: g, tails, wheels: addWheels(g, 0.42, 0.38, 1.0, 1.55, -1.5, true, 0xcfcfcf), hood: [1.5, 0.15], wingY: 1.12, roof: 1.62 };
}
function buildProto(c = 0x2aa84a) { // Le Mans-style prototype: long tail, shark fin and a huge rear wing
  const g = new THREE.Group(), glass = 0x0f1a24, dark = 0x0d0d0d, white = 0xf4f4f4, tails = [];
  part(g, 1.95, 0.3, 4.6, c, 0, 0.45, 0);
  part(g, 1.6, 0.14, 1.9, c, 0, 0.6, 2.2, 0.08);
  part(g, 0.9, 0.1, 0.8, c, 0, 0.55, 3.05, 0.12);
  part(g, 0.3, 0.02, 1.8, white, 0, 0.7, 2.2, 0.08);
  part(g, 1.5, 0.34, 1.9, c, 0, 0.78, -0.1);
  glassPart(g, 1.2, 0.3, 1.5, glass, 0, 1.02, 0.0);
  part(g, 1.1, 0.05, 1.2, c, 0, 1.19, -0.05);
  glassPart(g, 1.2, 0.4, 0.05, glass, 0, 1.0, 0.85, -0.95);
  part(g, 1.55, 0.26, 2.2, c, 0, 0.8, -1.7, -0.1);
  part(g, 0.06, 0.6, 2.3, c, 0, 1.25, -1.75, -0.1);
  part(g, 2.0, 0.05, 0.6, dark, 0, 0.3, 2.7);
  part(g, 2.1, 0.06, 0.6, dark, 0, 1.3, -2.8, 0.08);
  part(g, 1.3, 0.15, 0.5, dark, 0, 0.36, -2.5);
  tails.push(part(g, 1.3, 0.06, 0.05, 0xff2020, 0, 0.72, -2.83, 0, 0x660000));
  [-1, 1].forEach(s => {
    part(g, 0.4, 0.3, 1.8, c, s * 0.95, 0.62, -0.3);
    part(g, 0.3, 0.2, 0.05, dark, s * 0.95, 0.66, 0.62);
    part(g, 0.5, 0.24, 1.1, c, s * 1.0, 0.86, 1.7); part(g, 0.55, 0.28, 1.3, c, s * 1.0, 0.88, -1.7);
    part(g, 0.05, 0.5, 0.8, c, s * 1.05, 1.1, -2.8);
    part(g, 0.08, 0.5, 0.2, dark, s * 0.5, 1.0, -2.6);
    part(g, 0.45, 0.07, 0.06, 0xffffff, s * 0.55, 0.62, 3.14, 0, 0xffffff);
  });
  return { group: g, tails, wheels: addWheels(g, 0.4, 0.42, 1.0, 1.7, -1.7, true, 0xe8e8e8), hood: [1.12, -0.1], wingY: 1.0, roof: 1.25 };
}
function buildNeon(c = 0x14378c) { // neon wedge hypercar: glowing light strips and underglow
  const g = new THREE.Group(), glass = 0x0b141c, dark = 0x0d0d0d, neon = 0x30e0ff, tails = [];
  part(g, 2.05, 0.3, 4.5, c, 0, 0.48, 0);
  part(g, 1.95, 0.1, 1.9, c, 0, 0.62, 1.7, 0.13);
  part(g, 1.55, 0.3, 2.0, c, 0, 0.84, -0.15);
  glassPart(g, 1.57, 0.2, 1.4, glass, 0, 0.88, -0.15);
  glassPart(g, 1.4, 0.58, 0.05, glass, 0, 0.86, 0.85, -1.2);
  part(g, 1.3, 0.04, 1.2, c, 0, 1.01, -0.2);
  part(g, 1.9, 0.18, 1.9, c, 0, 0.72, -1.6, -0.13);
  part(g, 2.1, 0.03, 4.4, neon, 0, 0.24, 0, 0, neon);
  part(g, 1.7, 0.05, 0.06, neon, 0, 0.64, 2.66, 0, neon);
  part(g, 0.1, 0.02, 1.2, neon, 0, 1.04, -0.2, 0, neon);
  part(g, 2.0, 0.05, 0.4, dark, 0, 0.3, 2.6);
  part(g, 1.95, 0.05, 0.55, dark, 0, 1.12, -2.35, 0.1);
  part(g, 1.95, 0.02, 0.05, neon, 0, 1.15, -2.62, 0, neon);
  part(g, 1.5, 0.15, 0.4, dark, 0, 0.33, -2.4);
  tails.push(part(g, 1.7, 0.06, 0.05, 0xff2060, 0, 0.7, -2.56, 0, 0x660022));
  [-1, 1].forEach(s => {
    part(g, 0.04, 0.05, 3.4, neon, s * 1.03, 0.52, -0.1, 0, neon);
    part(g, 0.06, 0.2, 0.8, dark, s * 1.02, 0.62, -0.7);
    part(g, 0.45, 0.04, 0.3, dark, s * 0.98, 0.42, 2.2);
    part(g, 0.34, 0.14, 1.0, c, s * 1.02, 0.72, 1.4); part(g, 0.36, 0.16, 1.1, c, s * 1.02, 0.74, -1.35);
    part(g, 0.24, 0.07, 0.14, c, s * 0.92, 0.88, 0.45);
    part(g, 0.06, 0.42, 0.2, dark, s * 0.6, 0.9, -2.2);
  });
  [-0.3, 0.3].forEach(x => part(g, 0.16, 0.16, 0.2, 0x333333, x, 0.45, -2.5, 0, 0xff6a00));
  return { group: g, tails, wheels: addWheels(g, 0.38, 0.36, 1.0, 1.4, -1.4, true, 0x30e0ff), hood: [0.98, 0.3], wingY: 0.95, roof: 1.08 };
}
// max = top speed in MPH in free roam and motorway (race and heist cap every car at 250)
const CARS = [
  { build: buildClassic, max: 250 }, { build: buildSport, max: 250 }, { build: buildHyper, max: 400 },
  { build: buildMuscle, max: 250 }, { build: buildProto, max: 300 }, { build: buildNeon, max: 350 }
];

// ---------- the secret 1000 mph hypercar (only the admin, and players the admin gives it to) ----------
function buildSuper(c = 0xf4f4f4) { // jet-style body, twin afterburners and glowing trim
  const g = new THREE.Group(), glass = 0x0a1118, dark = 0x0b0b0e, hot = 0xff7a1a, ice = 0x7fe9ff, tails = [];
  part(g, 2.0, 0.32, 5.2, c, 0, 0.5, 0);
  part(g, 1.7, 0.1, 2.2, c, 0, 0.62, 2.7, 0.1);
  part(g, 0.8, 0.08, 1.0, c, 0, 0.6, 3.9, 0.14);
  part(g, 1.5, 0.3, 2.3, c, 0, 0.84, -0.2);
  glassPart(g, 1.2, 0.26, 1.7, glass, 0, 0.98, -0.1);
  glassPart(g, 1.25, 0.5, 0.05, glass, 0, 0.92, 0.95, -1.15);
  part(g, 1.1, 0.04, 1.4, c, 0, 1.14, -0.25);
  part(g, 1.8, 0.2, 2.2, c, 0, 0.74, -2.0, -0.1);
  part(g, 0.08, 0.7, 2.4, c, 0, 1.3, -2.0, -0.12);
  part(g, 2.1, 0.05, 0.5, dark, 0, 0.3, 3.0);
  part(g, 1.5, 0.04, 0.05, ice, 0, 0.66, 2.5, 0, ice);
  tails.push(part(g, 0.5, 0.06, 0.05, 0xff2040, 0, 0.72, -3.12, 0, 0x660011));
  const steel = new THREE.MeshPhongMaterial({ color: 0x2a2a2e, shininess: 100, specular: 0x777777 });
  const fire = new THREE.MeshBasicMaterial({ color: 0xffa040 });
  const flame = new THREE.MeshBasicMaterial({ color: 0xff6a10, transparent: true, opacity: 0.55, depthWrite: false });
  [-1, 1].forEach(s => {
    part(g, 0.08, 0.8, 1.1, c, s * 0.95, 1.2, -2.6, -0.1, 0, 0, s * 0.18);
    part(g, 0.5, 0.06, 1.8, c, s * 1.15, 0.58, -1.5);
    part(g, 0.05, 0.05, 1.8, hot, s * 1.4, 0.58, -1.5, 0, hot);
    part(g, 0.04, 0.05, 3.8, ice, s * 1.02, 0.5, 0.3, 0, ice);
    part(g, 0.06, 0.22, 0.9, dark, s * 1.02, 0.62, -0.9);
    part(g, 0.5, 0.04, 0.3, dark, s * 1.0, 0.42, 2.6);
    part(g, 0.4, 0.05, 0.05, 0xffffff, s * 0.4, 0.62, 3.6, 0.1, 0xffffff);
    part(g, 0.36, 0.14, 1.1, c, s * 1.03, 0.72, 1.7); part(g, 0.38, 0.16, 1.2, c, s * 1.03, 0.74, -1.7);
    const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.7, 14), steel);
    noz.rotation.x = Math.PI / 2; noz.position.set(s * 0.62, 0.64, -3.3); g.add(noz);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.08, 14), fire);
    core.rotation.x = Math.PI / 2; core.position.set(s * 0.62, 0.64, -3.66); g.add(core);
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.27, 1.8, 12), flame);
    fl.rotation.x = -Math.PI / 2; fl.position.set(s * 0.62, 0.64, -4.55); g.add(fl);
  });
  return { group: g, tails, wheels: addWheels(g, 0.36, 0.34, 1.0, 1.7, -1.7, true, 0xffa040), hood: [0.98, 0.15], wingY: 1.0, roof: 1.2 };
}
const ALL = CARS.concat([{ build: buildSuper, max: 1000, secret: true }]); // ALL[6] is the secret car
const hasSuper = () => !!(window.ORO && ORO.perks().super);

// ---------- HUD helpers ----------
const el = { timer: $('timer'), sub: $('sub'), track: $('raceTrack'), tag: $('vanTag'), big: $('bigText'), biome: $('biome'), hint: $('hint'), speed: $('speed'), fill: $('fill'), limit: $('limit'), vig: $('vignette'), flash: $('flash'), bar: $('raceBar'), back: $('backBtn') };
const HINTS = {
  free: 'C camera · R reset · M map · Space + A/D drift · Esc menu',
  race: 'W go · S brake · C camera · R restart · Esc menu',
  heist: 'W go · A/D steer · Space + A/D drift · C camera · R restart · Esc menu',
  motorway: 'W go · A/D steer · Space + A/D drift · T traffic on/off · C camera · R restart · Esc menu'
};
const limitText = () => (MODE === 'motorway' ? 'Top speed ' : 'Limit ') + MAXMPH + ' mph' + (admLast ? ' · admin accel' : '');
const dots = [0, 1, 2, 3].map(i => { const d = document.createElement('i'); if (i === 0) d.className = 'you'; el.track.appendChild(d); return d; });
function big(text, short) { el.big.textContent = text; el.big.classList.remove('pop'); void el.big.offsetWidth; el.big.classList.add('pop'); bigT = short ? 0.9 : -1; }
function flash(a) { el.flash.style.transition = 'none'; el.flash.style.opacity = a; void el.flash.offsetWidth; el.flash.style.transition = 'opacity .7s'; el.flash.style.opacity = 0; }
const SCREENS = ['start', 'modes', 'name', 'pick', 'result'];
const show = id => SCREENS.forEach(s => $(s).classList.toggle('hidden', s !== id));
function showResult(title, text, rows, label) {
  $('resTitle').textContent = title; $('resText').textContent = text;
  const ul = $('resList'); ul.innerHTML = '';
  rows.forEach(r => { const li = document.createElement('li'); li.textContent = r.text; if (r.you) li.className = 'you'; ul.appendChild(li); });
  $('again').textContent = label || 'Play again'; show('result'); $('again').focus();
}
function finish(fn, delay) { state = 'end'; endFn = fn; endT = delay; }
function stepState(dt) {
  if (bigT > 0) { bigT -= dt; if (bigT <= 0) el.big.textContent = ''; }
  if (state === 'count') {
    const before = Math.ceil(countT); countT -= dt;
    if (countT <= 0) { state = 'run'; runT = 0; big(MODE === 'heist' ? 'CHASE!' : 'GO!', true); }
    else if (Math.ceil(countT) !== before) big(String(Math.ceil(countT)));
  } else if (state === 'run') {
    runT += dt;
    if (MODE === 'heist') { timeLeft -= dt; if (timeLeft <= 0) { timeLeft = 0; finish(() => showResult('He got away', 'The van vanished into the traffic. You ran out of time.', [], 'Try again'), 1.2); } }
  } else if (state === 'end' && endFn) { endT -= dt; if (endT <= 0) { const f = endFn; endFn = null; f(); } }
}
const v3 = new THREE.Vector3();
function updateHud(speedNow) {
  const mph = Math.round(speedNow * MPH); el.speed.textContent = mph; el.fill.style.width = Math.min(100, mph / MAXMPH * 100) + '%';
  if (MODE === 'race') {
    el.timer.textContent = fmt(state === 'end' ? raceTime : runT);
    // once you cross the line your place is locked, so slowing down can't change it
    const place = state === 'end' ? placeLocked : 1 + aiCars.filter(a => a.z > car.z).length;
    el.sub.textContent = 'Position ' + place + ' / 4';
    dots[0].style.left = clamp(car.z / MI, 0, 1) * 100 + '%';
    aiCars.forEach((a, i) => { dots[i + 1].style.left = clamp(a.z / MI, 0, 1) * 100 + '%'; });
  } else if (MODE === 'heist') {
    const s = Math.ceil(timeLeft); el.timer.textContent = Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
    el.timer.classList.toggle('urgent', timeLeft < 30 && state === 'run');
    const d = van.z - car.z; el.sub.textContent = van.hit ? 'Caught!' : d >= 0 ? 'Van ' + Math.round(d) + ' m ahead' : 'Van ' + Math.round(-d) + ' m behind you';
    v3.set(van.wx, van.y + 3.4, van.z).project(camera);
    if (!van.hit && v3.z < 1 && Math.abs(v3.x) < 1.05 && Math.abs(v3.y) < 1.05) { el.tag.style.display = 'block'; el.tag.style.left = (v3.x * 0.5 + 0.5) * innerWidth + 'px'; el.tag.style.top = (-v3.y * 0.5 + 0.5) * innerHeight + 'px'; }
    else el.tag.style.display = 'none';
  } else if (MODE === 'motorway') {
    el.timer.textContent = (Math.max(0, car.z) / MI).toFixed(2) + ' mi';
    el.sub.textContent = 'Top speed ' + Math.round(mwTop * MPH) + ' mph';
  }
}

// ---------- minimap (free roam): press M for the big map ----------
const OFF_N = 192, OFF_CELL = 100, OFF_R = OFF_N * OFF_CELL / 2;
const offc = document.createElement('canvas'); offc.width = offc.height = OFF_N;
const offx = offc.getContext('2d'), offImg = offx.createImageData(OFF_N, OFF_N);
const MAP_G = [96, 168, 76], MAP_S = [236, 243, 250], MAP_L = [64, 150, 200];
let mcx = 1e9, mcz = 1e9, bigMap = false, mapPx = 0, mapDpr = 1;
const mapEl = $('map'), mctx = mapEl.getContext('2d');
function sizeMap() {
  mapDpr = Math.min(window.devicePixelRatio || 1, 2);
  const small = innerWidth < 600, css = bigMap ? Math.round(Math.min(innerWidth, innerHeight) * 0.82) : (innerWidth < 700 ? 130 : 200);
  mapPx = Math.round(css * mapDpr); mapEl.width = mapEl.height = mapPx;
  mapEl.style.width = mapEl.style.height = css + 'px';
  mapEl.style.left = (bigMap || !small) ? '50%' : '12px';
  mapEl.style.top = bigMap ? '50%' : 'auto';
  mapEl.style.bottom = bigMap ? 'auto' : (small ? '12px' : '24px');
  mapEl.style.transform = bigMap ? 'translate(-50%,-50%)' : small ? 'none' : 'translateX(-50%)';
  mapEl.style.opacity = bigMap ? '0.96' : '1';
}
function bakeMap(cx, cz) {
  mcx = cx; mcz = cz; const d = offImg.data;
  for (let j = 0; j < OFF_N; j++) for (let i = 0; i < OFF_N; i++) {
    const x = cx + OFF_R - (i + 0.5) * OFF_CELL, z = cz + OFF_R - (j + 0.5) * OFF_CELL;
    biome(x, z);
    const wS = bS, wL = bL, wG = 1 - wS - wL, k = 0.95 + 0.05 * hs(Math.floor(x / OFF_CELL), Math.floor(z / OFF_CELL)), p = (j * OFF_N + i) * 4;
    d[p] = (MAP_G[0] * wG + MAP_S[0] * wS + MAP_L[0] * wL) * k; d[p + 1] = (MAP_G[1] * wG + MAP_S[1] * wS + MAP_L[1] * wL) * k;
    d[p + 2] = (MAP_G[2] * wG + MAP_S[2] * wS + MAP_L[2] * wL) * k; d[p + 3] = 255;
  }
  offx.putImageData(offImg, 0, 0);
}
const MAP_FONT = '"Bahnschrift", "Segoe UI", system-ui, sans-serif';
function drawMap() {
  const W = mapPx, R = bigMap ? 9000 : 3300, sc = W / (2 * R), u = mapDpr, g = mctx;
  if (Math.hypot(car.x - mcx, car.z - mcz) > 500) bakeMap(Math.round(car.x / OFF_CELL) * OFF_CELL, Math.round(car.z / OFF_CELL) * OFF_CELL);
  const X = x => W / 2 - (x - car.x) * sc, Z = z => W / 2 - (z - car.z) * sc;
  g.clearRect(0, 0, W, W); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  const sw = 2 * R / OFF_CELL;
  g.drawImage(offc, (mcx + OFF_R - car.x - R) / OFF_CELL, (mcz + OFF_R - car.z - R) / OFF_CELL, sw, sw, 0, 0, W, W);
  g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = u; g.beginPath();
  for (let x = Math.ceil((car.x - R) / 1000) * 1000; x <= car.x + R; x += 1000) { g.moveTo(X(x), 0); g.lineTo(X(x), W); }
  for (let z = Math.ceil((car.z - R) / 1000) * 1000; z <= car.z + R; z += 1000) { g.moveTo(0, Z(z)); g.lineTo(W, Z(z)); }
  g.stroke();
  const rp = new Path2D(), step = R / 120; let first = true;
  for (let z = car.z - R; z <= car.z + R + step; z += step) { const px = X(roadX(z)), py = Z(z); if (first) { rp.moveTo(px, py); first = false; } else rp.lineTo(px, py); }
  g.lineJoin = 'round'; g.lineCap = 'round';
  g.strokeStyle = 'rgba(255,255,255,.65)'; g.lineWidth = 4.5 * u; g.stroke(rp); g.strokeStyle = '#2a2a30'; g.lineWidth = 2.2 * u; g.stroke(rp);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3 * u; g.strokeStyle = 'rgba(0,0,0,.55)'; g.fillStyle = '#fff';
  if (bigMap) {
    const x0 = car.x + R * 0.5, C = x0 / 4000 + 0.25 * Math.sin(x0 / 1000) + 0.2; g.font = `bold ${14 * u}px ${MAP_FONT}`;
    [['Starter fields', 0.46], ['Snowy peaks', 1.5], ['Lake district', 2.46]].forEach(([name, pc]) => {
      const k0 = Math.floor(((car.z - R) / 2200 + C - pc) / 3), k1 = Math.ceil(((car.z + R) / 2200 + C - pc) / 3);
      for (let k = k0; k <= k1; k++) { const my = Z(2200 * (pc + 3 * k - C)); if (my > 24 * u && my < W - 24 * u) { g.strokeText(name, X(x0), my); g.fillText(name, X(x0), my); } }
    });
    g.font = `${12 * u}px ${MAP_FONT}`; g.strokeText('Press M to close', W / 2, W - 14 * u); g.fillText('Press M to close', W / 2, W - 14 * u);
  }
  g.font = `bold ${(bigMap ? 14 : 11) * u}px ${MAP_FONT}`; g.strokeText('N', W / 2, 13 * u); g.fillText('N', W / 2, 13 * u);
  if (window.ORO) ORO.drawMap(g, X, Z, u, bigMap, W); // the other players' dots, with their names underneath
  g.save(); g.translate(W / 2, W / 2); g.rotate(-car.yaw);
  const a = (bigMap ? 9 : 8) * u;
  g.beginPath(); g.moveTo(0, -a); g.lineTo(a * 0.75, a * 0.85); g.lineTo(0, a * 0.4); g.lineTo(-a * 0.75, a * 0.85); g.closePath();
  g.fillStyle = '#ffd34d'; g.strokeStyle = '#1a1a1a'; g.lineWidth = 1.6 * u; g.fill(); g.stroke(); g.restore();
}

// ---------- the player's car state ----------
const car = { x: 0, z: 0, pz: 0, yaw: 0, vx: 0, vz: 0, vy: 0, steer: 0, pitch: 0, roll: 0, y: 0, air: false, wet: false, drift: 0, hitCd: 0, sF: 0, sL: 0, axSm: 0 };
let susY = 0, susV = 0; // body suspension: a little spring that squashes on landings and bumps
function resetCar() {
  car.vx = car.vz = car.vy = 0; car.steer = 0; car.air = false; car.wet = false; car.drift = 0; car.pitch = car.roll = 0; car.hitCd = 0; car.sF = car.sL = car.axSm = 0; susY = susV = 0;
  if (MODE === 'race') { car.z = -8; car.x = -2.1; car.yaw = 0; }
  else if (MODE === 'heist' || MODE === 'motorway') { car.z = 0; car.x = roadX(0) + LANE[0] * roadLen(0); car.yaw = roadYaw(0); }
  else { car.x = roadX(car.z); car.yaw = roadYaw(car.z); }
  car.pz = car.z; car.y = Math.max(height(car.x, car.z) + GO, WLV + 0.22);
}
let lastCx = 1e9, lastCz = 1e9, camYaw = 0, camPos = new THREE.Vector3(0, 10, -15), wheelRot = 0, camMode = 0, glideMsg = false;
function rebuild(cx, cz) {
  lastCx = cx; lastCz = cz;
  buildTerrain(Math.round(cx / CELL) * CELL, Math.round(cz / CELL) * CELL);
  buildRoad(cz); buildTrees(cx, cz); buildFurniture(cz);
}

// ---------- menus and starting a game ----------
function setTraffic(on) { // motorway: cars on the road, or just you
  trafficOn = on; const t = 'Traffic: ' + (on ? 'On' : 'Off');
  $('trafficBtn').textContent = t; $('trafficPick').textContent = t;
  if (MODE === 'motorway' && phase === 'play') {
    initTraffic();
    traffic.forEach(c => { if (on) respawn(c, true); else { c.active = false; c.g.visible = false; } });
    if (on) updateTraffic(0);
  }
}
function toModes() { // the Back button, and the Esc key
  phase = 'modes'; state = 'run'; endFn = null; bigT = -1;
  for (const k in keys) keys[k] = false;
  show('modes'); $('hud').classList.add('hidden'); $('trafficBtn').style.display = 'none';
  el.big.textContent = ''; el.tag.style.display = 'none'; el.timer.classList.remove('urgent');
  if (window.ORO) ORO.leave(); // frees your name and removes the other players' cars
}
function toPick() { applyPerks(); $('trafficPick').classList.toggle('hidden', pendingMode !== 'motorway'); phase = 'select'; show('pick'); }
function chooseMode(m) {
  pendingMode = m;
  if ((m === 'free' || m === 'motorway') && window.ORO && ORO.ready()) { // free roam: choose a name first (the motorway lets the admin sign in too)
    $('nameNote').textContent = m === 'free' ? 'Letters and numbers only, 3 to 12 characters. Everyone online will see it.'
      : 'The motorway is a solo mode, so nobody else sees you. Sign in with your name to use admin or super car perks, or play offline.';
    phase = 'name'; show('name'); ORO.openNameScreen();
  } else toPick();
}
function pickCar(i) { if (!ALL[i] || (ALL[i].secret && !hasSuper())) return; carIdx = i; launch(); }
function launch() {
  MODE = pendingMode; const free = MODE === 'free', mw = MODE === 'motorway';
  if (ALL[carIdx].secret && !hasSuper()) carIdx = 0; // the secret car is only for people who have it
  WLV = free ? WL : -1e4; MAXMPH = (free || mw) ? ALL[carIdx].max : 250; MAX = MAXMPH / MPH; // the motorway never caps a car: 250 stays 250, the 1000 mph car stays 1000
  HW = { free: 6.4, race: 8.4, heist: 15.8, motorway: 15.8 }[MODE]; RP = free ? 12 : 18;
  road.material.map = roadTex[MODE]; road.material.needsUpdate = true;
  water.visible = free; raceProps.visible = MODE === 'race'; gantries.forEach(g => { g.visible = MODE === 'heist' || mw; });
  applyTheme(THEMES[MODE]);
  if (model) { body.remove(model.group); disposeGroup(model.group); }
  model = ALL[carIdx].build(paint); body.add(model.group); wheels = model.wheels; hood = model.hood; tails = model.tails;
  wings.forEach(w => { w.position.y = model.wingY; }); bar.position.y = model.roof + 0.07; bar.visible = MODE === 'heist';
  car3d.visible = true;
  if (free) car.z = 0;
  resetCar();
  van.g.visible = MODE === 'heist'; traffic.forEach(c => { c.active = false; c.g.visible = false; });
  aiCars.forEach(a => { scene.remove(a.g); disposeGroup(a.g); }); aiCars.length = 0;
  if (MODE === 'race') makeRivals();
  if (MODE === 'heist') {
    initTraffic(); timeLeft = 180;
    Object.assign(van, { z: 350, off: LANE[1], lane: 1, v: VAN_BASE, t: 2, boost: 0, bt: rnd(8, 14), hit: false, spin: 0, slide: 0, yawOff: 0 });
    traffic.forEach(c => respawn(c, true)); updateTraffic(0); placeVan();
  }
  if (mw) { initTraffic(); if (trafficOn) { traffic.forEach(c => respawn(c, true)); updateTraffic(0); } }
  rebuild(car.x, car.z);
  camYaw = car.yaw; camPos.set(car.x - Math.sin(car.yaw) * 11, car.y + 4.2, car.z - Math.cos(car.yaw) * 11);
  wingG = 0; wingsOut = false; buoyG = 0; shake = 0; endFn = null; runT = 0; rt = 0; placeLocked = 0; raceTime = 0; glideMsg = false; mwTop = 0; admLast = 0;
  state = (free || mw) ? 'run' : 'count'; countT = 3; el.big.textContent = ''; if (!(free || mw)) big('3');
  el.limit.textContent = limitText(); el.hint.textContent = HINTS[MODE];
  el.timer.textContent = ''; el.timer.classList.remove('urgent'); el.sub.textContent = ''; el.tag.style.display = 'none';
  el.bar.style.display = MODE === 'race' ? 'block' : 'none'; el.biome.style.display = free ? 'block' : 'none'; mapEl.style.display = free ? 'block' : 'none';
  $('trafficBtn').style.display = mw ? 'block' : 'none'; setTraffic(trafficOn);
  bigMap = false; sizeMap();
  for (const k in keys) keys[k] = false;
  show(null); $('hud').classList.remove('hidden'); if (document.activeElement) document.activeElement.blur();
  phase = 'play';
  if (window.ORO) { if (free) ORO.enter(carIdx, paintIdx); else ORO.leave(); } // join (or leave) the shared online free roam
}

// ---------- input ----------
addEventListener('keydown', e => {
  if (phase === 'title') { phase = 'modes'; show('modes'); e.preventDefault(); return; }
  if (phase === 'name') { // typing a name or the admin password: the game ignores every other key
    if (e.key === 'Escape') { const pw = $('pw'); if (pw && !pw.classList.contains('hidden')) $('pwCancel').click(); else toModes(); }
    return;
  }
  if (phase === 'modes') { const i = '1234'.indexOf(e.key); if (i >= 0 && e.key.length === 1) chooseMode(MODES[i]); return; }
  if (phase === 'select') { const i = '1234567'.indexOf(e.key); if (i >= 0 && e.key.length === 1) pickCar(i); else if (e.key === 'Escape' || e.key === 'Backspace') toModes(); return; }
  if (e.target && e.target.tagName === 'INPUT') { if (e.key === 'Escape') e.target.blur(); return; } // typing in the admin box: no driving
  if (e.code === 'Escape') { toModes(); return; }
  if (!$('result').classList.contains('hidden')) return; // result buttons use Enter and Space
  keys[e.code] = true;
  if (e.code === 'KeyC') camMode = (camMode + 1) % 3;
  if (e.code === 'KeyR' && !e.repeat) { if (MODE === 'free') resetCar(); else launch(); }
  if (e.code === 'KeyM' && !e.repeat && MODE === 'free') { bigMap = !bigMap; sizeMap(); }
  if (e.code === 'KeyT' && !e.repeat && MODE === 'motorway') setTraffic(!trafficOn);
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('focusin', e => { if (e.target && e.target.tagName === 'INPUT') for (const k in keys) keys[k] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); sizeMap(); });
document.querySelectorAll('#modes .mode').forEach(c => c.querySelector('button').addEventListener('click', () => chooseMode(c.dataset.mode)));
$('backToModes').addEventListener('click', toModes);
$('backBtn').addEventListener('click', toModes);
$('again').addEventListener('click', launch);
$('changeMode').addEventListener('click', toModes);
$('trafficBtn').addEventListener('click', () => { setTraffic(!trafficOn); $('trafficBtn').blur(); });
$('trafficPick').addEventListener('click', () => { setTraffic(!trafficOn); $('trafficPick').blur(); });
$('start').addEventListener('click', () => { if (phase === 'title') { phase = 'modes'; show('modes'); } });

// ---------- car selection: the rotating previews and the colour picker ----------
const PW = 440, PH = 280, carRow = $('carRow'), cards = [];
ALL.forEach((c, i) => {
  const card = document.createElement('div'); card.className = 'card car' + (c.secret ? ' secret' : '');
  const cvs = document.createElement('canvas'); cvs.width = PW; cvs.height = PH;
  cvs.setAttribute('role', 'img'); cvs.setAttribute('aria-label', 'Car option ' + (i + 1));
  const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Pick'; btn.setAttribute('aria-label', 'Pick car ' + (i + 1));
  btn.addEventListener('click', () => pickCar(i));
  if (c.secret) card.style.display = 'none'; // hidden until you have it
  card.append(cvs, btn); carRow.appendChild(card); cards.push({ ctx: cvs.getContext('2d'), el: card, on: !c.secret });
});
function applyPerks() { // shows the secret car's card only to people who have it
  const ok = hasSuper();
  ALL.forEach((c, i) => { if (c.secret && cards[i]) { cards[i].on = ok; cards[i].el.style.display = ok ? '' : 'none'; } });
}
const pr = new THREE.WebGLRenderer({ antialias: true, alpha: true }); pr.setSize(PW, PH); pr.setClearColor(0x000000, 0);
const pScene = new THREE.Scene(), pCam = new THREE.PerspectiveCamera(30, PW / PH, 0.5, 50);
pCam.position.set(5.0, 2.5, 7.4); pCam.lookAt(0, 0.65, 0);
pScene.add(new THREE.HemisphereLight(0xdfefff, 0x445544, 0.95));
const pLight = new THREE.DirectionalLight(0xffffff, 0.9); pLight.position.set(3, 6, 4); pScene.add(pLight);
const pGround = new THREE.Mesh(new THREE.CircleGeometry(3.4, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }));
pGround.position.y = 0.01; pScene.add(pGround);
let pModels = [];
function rebuildPreviews() { // rebuilds the preview cars in the chosen colour
  pModels.forEach(m => { pScene.remove(m.group); disposeGroup(m.group); });
  pModels = ALL.map(c => { const m = c.build(paint); m.group.visible = false; pScene.add(m.group); return m; });
}
function renderPreviews(t) {
  cards.forEach((c, i) => {
    if (!c.on) return;
    pModels.forEach((m, j) => { m.group.visible = j === i; }); pModels[i].group.rotation.y = t * 0.6 + 0.6;
    pr.render(pScene, pCam); c.ctx.clearRect(0, 0, PW, PH); c.ctx.drawImage(pr.domElement, 0, 0);
  });
}
const swBtns = []; let paintIdx = 0;
function setPaint(i) {
  paint = PALETTE[i].hex; paintIdx = i;
  swBtns.forEach((b, j) => { b.classList.toggle('on', j === i); b.setAttribute('aria-pressed', j === i ? 'true' : 'false'); });
  rebuildPreviews();
}
PALETTE.forEach((p, i) => {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'sw';
  b.style.background = '#' + p.hex.toString(16).padStart(6, '0'); b.title = p.name; b.setAttribute('aria-label', 'Colour: ' + p.name);
  b.addEventListener('click', () => setPaint(i)); $('swatches').appendChild(b); swBtns.push(b);
});

// ---------- main update ----------
const tint = new THREE.Color(), tintSnow = new THREE.Color(0.82, 0.86, 0.95), tintLake = new THREE.Color(0.88, 0.98, 1);
const clock = new THREE.Clock(), smokeV = new THREE.Vector3();
let biomeName = '';
function wallCheck() { // concrete and steel keep you on the track and motorway
  if (MODE === 'free') return;
  const len = roadLen(car.z), lat = (car.x - roadX(car.z)) / len;
  const lim = MODE === 'race' ? 7.65 : 15.1, mid = MODE === 'race' ? 0 : 1.3;
  let tgt = lat; if (Math.abs(lat) > lim) tgt = Math.sign(lat) * lim; else if (Math.abs(lat) < mid) tgt = (lat >= 0 ? 1 : -1) * mid;
  if (tgt === lat) return;
  const n = Math.sign(tgt - lat), nx = 1 / len, nz = -(roadX(car.z + 1) - roadX(car.z)) / len;
  car.x += (tgt - lat) * len;
  const vlat = car.vx * nx + car.vz * nz;
  if (vlat * n < 0) {
    if (inp.adm) { // admin acceleration: you slide along the wall at full speed, nothing slows you
      const sp = Math.hypot(car.vx, car.vz); car.vx -= vlat * nx; car.vz -= vlat * nz;
      const s2 = Math.hypot(car.vx, car.vz); if (s2 > 1) { const k = sp / s2; car.vx *= k; car.vz *= k; }
    } else {
      car.vx -= 1.35 * vlat * nx; car.vz -= 1.35 * vlat * nz;
      const scrub = clamp(Math.abs(vlat) * 0.01, 0, 0.15); car.vx *= 1 - scrub; car.vz *= 1 - scrub;
    }
    car.yaw += (roadYaw(car.z) - car.yaw) * 0.15;
    if (Math.abs(vlat) > 4) { shake = Math.max(shake, Math.min(1, Math.abs(vlat) / 12)); for (let i = 0; i < 4; i++) puff(car.x - n * 1.1 * nx, car.y + 0.5, car.z - n * 1.1 * nz, 0xffb347, 0.3, 0.9, 0.3); }
  }
}

// One small slice of car physics (the game runs several of these every frame, so it behaves the same at 30 or 144 fps).
// Tyres have a grip limit that grows with speed (downforce) and shrinks on grass, snow and water; hills pull you up and down;
// aero drag, rolling resistance and weight all act on the car. inp.adm (the admin acceleration, in m/s²) switches the engine to a
// constant push and removes every force that could slow you, so only the brakes and handbrake can stop you.
function physStep(h, playing) {
  const free = MODE === 'free', adm = inp.adm, gas = inp.gas, brake = inp.brake, hb = inp.hb, endBrake = inp.endBrake, steerIn = inp.steer;
  const onRoad = Math.abs((car.x - roadX(car.z)) / roadLen(car.z)) <= HW + 0.5;
  const gliding = car.air && wingsOut && wingG > 0.5, superCar = MAXMPH > 500;
  const mu = car.wet ? 0.5 : onRoad ? 1 : 0.78 - 0.33 * curS;      // surface grip: road 1, grass 0.78, snow 0.45, water 0.5
  const traction = adm ? 1 : 0.4 + 0.6 * mu;                         // how much of the engine and brakes the surface lets you use
  const fx0 = Math.sin(car.yaw), fz0 = Math.cos(car.yaw);
  let vf = car.vx * fx0 + car.vz * fz0, vl = car.vx * fz0 - car.vz * fx0;
  const sp0 = Math.hypot(vf, vl);

  // steering: slower to turn in at speed, quick to centre, and limited by what the tyres can hold
  car.steer += (steerIn - car.steer) * Math.min(1, (steerIn ? 7 / (1 + sp0 * 0.004) : 10) * h);
  const wantDrift = hb && Math.abs(car.steer) > 0.25 && sp0 > 12 && vf > 6 && !car.air && !car.wet;
  car.drift += ((wantDrift ? 1 : 0) - car.drift) * Math.min(1, (wantDrift ? 8 : 4) * h);
  const dr = car.drift, steerBite = clamp(Math.abs(vf) / 8, 0, 1) * Math.sign(vf), authority = car.air ? (gliding ? 1 : 0.25) : 1;
  let yawRate = car.steer * (Math.max(1.8 / (1 + sp0 * 0.04), superCar ? 0.22 : 0) * (1 - dr) + (1.7 / (1 + sp0 * 0.006)) * dr);
  if (dr > 0.01 && car.steer * vl < 0) yawRate *= 1 - dr * sm(0.5, 0.95, Math.atan2(Math.abs(vl), Math.max(vf, 1)));
  if (gliding) yawRate = car.steer * 1.1 / (1 + sp0 * 0.006); // wings turn much better than a car in the air
  const maxLat = (22 + 0.0016 * sp0 * sp0) * mu;               // sideways grip in m/s²: 22 plus downforce that grows with speed squared
  if (!car.air) { const lim = maxLat / Math.max(sp0, 1) * (1 + 2 * dr); yawRate = clamp(yawRate, -lim, lim); } // past the limit the car pushes wide
  car.yaw += yawRate * steerBite * authority * h;
  const nfx = Math.sin(car.yaw), nfz = Math.cos(car.yaw);
  vf = car.vx * nfx + car.vz * nfz; vl = car.vx * nfz - car.vz * nfx;
  const vf0 = vf;

  // engine, brakes, grip
  if (!car.air) {
    const sp = Math.hypot(vf, vl), boost = superCar ? 2 : 1;
    if (adm) { if (gas && vf >= -0.5) vf += adm * h; }
    else if (gas && vf >= -0.5) vf += (8 + 34 * (1 - Math.pow(sp / MAX, 3))) * traction * boost * h;
    if (brake) vf -= (vf > 1 ? 45 * (0.35 + 0.65 * mu) : 14) * h;
    if (endBrake) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 38 * h);
    if (hb) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 30 * (1 - dr) * h);
    if (!adm) {
      vf -= vf * 0.012 * h; // air drag
      const rr = 0.6 * h; vf = Math.abs(vf) <= rr ? 0 : vf - Math.sign(vf) * rr; // rolling resistance (and the car really does stop)
      vf -= vf * 0.12 * dr * h;
      vf -= 9.8 * car.sF / Math.sqrt(1 + car.sF * car.sF) * h;  // hills: uphill slows you, downhill speeds you up
      vl += 9.8 * car.sL * 0.25 * h;                              // side slopes slide you downhill
    }
    if (car.wet) { if (!adm) vf -= vf * Math.abs(vf) * 0.004 * h; vl *= Math.exp(-3 * h); }
    else {
      if (!onRoad && !adm) { const k = Math.exp(-(0.4 + 0.3 * curS) * h); vf *= k; vl *= k; }
      const rate = (hb ? 1.5 : 7 - 3 * curS) * (1 - dr) + 0.9 * dr;
      const kill = vl * (1 - Math.exp(-rate * h)), cap = maxLat * h * (1 + 1.5 * dr), kl = clamp(kill, -cap, cap);
      vl -= kl; if (!adm) vf -= Math.sign(vf) * Math.abs(kl) * 0.03; // fighting a slide scrubs off a little speed
    }
  } else {
    vf -= vf * 0.004 * h; vl *= Math.exp(-0.4 * h); // in the air: no engine, no grip, almost no drag
    if (gliding) {
      vl *= Math.exp(-2.5 * h);          // the wings stop you sliding sideways
      if (brake) vf += 12 * h;           // S: a dive picks up speed
      else if (gas && !adm) vf += 4 * h; // W: holds your speed
    }
    if (adm && gas) vf += adm * h; // admin acceleration keeps pushing in the air, gliding or not
  }
  const spTot = Math.hypot(vf, vl); if (spTot > MAX) { const k = MAX / spTot; vf *= k; vl *= k; }
  vf = Math.max(vf, -14);
  car.axSm += ((vf - vf0) / h - car.axSm) * Math.min(1, 8 * h);
  car.vx = nfx * vf + nfz * vl; car.vz = nfz * vf - nfx * vl;
  car.x += car.vx * h; car.z += car.vz * h;
  if (playing) wallCheck();

  // vertical physics (water counts as ground in free roam)
  const terr = height(car.x, car.z), wetNow = free && terr < WL - 0.05, bob = wetNow ? Math.sin(time * 2.2 + car.x * 0.04) * 0.06 : 0;
  const gY = Math.max(terr + GO, WLV + 0.22 + bob);
  if (!car.air) {
    if (car.y + car.vy * h - 0.5 * G * h * h > gY + 0.001) { car.air = true; car.vy -= G * h; car.y += car.vy * h; }
    else { const nvy = clamp((gY - car.y) / h, -80, 80); susV -= clamp(nvy - car.vy, -8, 8) * 0.12; car.vy = nvy; car.y = gY; }
  } else {
    if (gliding) { // with wings out you steer your fall: S dives, W glides level, no key sinks gently
      const sink = brake ? -34 : gas ? -1.5 : -7;
      car.vy += (sink - car.vy) * Math.min(1, (brake ? 3 : 1.6) * h);
    } else car.vy -= G * h;
    car.y += car.vy * h;
    if (car.y <= gY) {
      if (!adm) vf *= 1 - clamp((-car.vy - 10) / 100, 0, 0.25) * (wetNow ? 0.4 : 1);
      susV -= clamp(-car.vy * 0.3, 0, 6); // the body squashes down on the springs when you land
      car.vx = nfx * vf + nfz * vl; car.vz = nfz * vf - nfx * vl; car.y = gY; car.vy = 0; car.air = false;
    }
  }
  car.wet = wetNow;
}
function update(dt) {
  time += dt;
  const free = MODE === 'free', playing = phase === 'play';
  if (free) biome(car.x, car.z); else { bS = 0; bL = 0; }
  curS = bS; curL = bL; const cS = curS, cL = curL;
  if (playing) stepState(dt);

  const live = state === 'run' || (free && playing);
  inp.gas = !!(live && (keys.KeyW || keys.ArrowUp)); inp.brake = !!(live && (keys.KeyS || keys.ArrowDown)); inp.hb = !!(live && keys.Space);
  inp.steer = live ? ((keys.KeyA || keys.ArrowLeft) ? 1 : 0) - ((keys.KeyD || keys.ArrowRight) ? 1 : 0) : 0;
  inp.endBrake = state === 'end'; // after the finish line (or a win) the car slows down on its own
  inp.adm = (playing && live && window.ORO && ORO.accel) ? ORO.accel() : 0; // the admin's custom acceleration (0 = off)
  const admNow = inp.adm > 0 ? 1 : 0; if (admNow !== admLast) { admLast = admNow; el.limit.textContent = limitText(); }

  car.pz = car.z;
  const nSub = Math.max(1, Math.ceil(dt / 0.0085)), hStep = dt / nSub; // fixed small physics steps
  for (let s = 0; s < nSub; s++) physStep(hStep, playing);

  // the rest of the world
  if (playing && state !== 'count') { if (MODE === 'race') updateRace(dt); else if (MODE === 'heist') updateHeist(dt); else if (MODE === 'motorway') updateMotorway(dt); }

  const nfx = Math.sin(car.yaw), nfz = Math.cos(car.yaw), vf = car.vx * nfx + car.vz * nfz, dr = car.drift;
  const gliding = car.air && wingsOut && wingG > 0.5;

  // tilt: follow the slope on land, follow the flight path in the air, bank into turns when gliding
  const hF = groundAt(car.x + nfx * 2, car.z + nfz * 2), hB = groundAt(car.x - nfx * 2, car.z - nfz * 2);
  const hR = groundAt(car.x + nfz * 1.5, car.z - nfx * 1.5), hL = groundAt(car.x - nfz * 1.5, car.z + nfx * 1.5);
  car.sF = (hF - hB) / 4; car.sL = (hL - hR) / 3; // slopes ahead and to the side, used by the physics next frame
  let tPitch, tRoll, rate;
  if (car.air) {
    tPitch = -Math.atan2(car.vy, Math.max(Math.abs(vf), 8)); tRoll = 0; rate = 3;
    if (gliding) { tPitch *= 1.2; tRoll = -car.steer * 0.55; rate = 4; }
  } else { tPitch = Math.atan2(hB - hF, 4) + (car.wet ? Math.sin(time * 1.3) * 0.025 : 0); tRoll = Math.atan2(hR - hL, 3) + (car.wet ? Math.sin(time * 1.7 + 1) * 0.03 : 0); rate = 10; }
  car.pitch += (tPitch - car.pitch) * Math.min(1, rate * dt); car.roll += (tRoll - car.roll) * Math.min(1, rate * dt);
  car3d.position.set(car.x, car.y, car.z); car3d.rotation.set(car.pitch, car.yaw, car.roll, 'YXZ');
  // body suspension: squat when accelerating, dive when braking, bounce on bumps and landings
  susV += (-170 * susY - 16 * susV) * dt; susY = clamp(susY + susV * dt, -0.35, 0.2); body.position.y = susY;
  body.rotation.x = -clamp(car.axSm * 0.0022, -0.05, 0.05);
  body.rotation.z = -car.steer * Math.min(1, Math.max(vf, 0) / MAX) * 0.06 - car.steer * dr * 0.05;

  // buoys on water, wings in the air, brake lights, police lights
  buoyG += ((car.wet ? 1 : 0) - buoyG) * Math.min(1, 4 * dt); buoys.scale.setScalar(Math.max(buoyG, 0.001)); buoys.visible = buoyG > 0.02;
  const alt = car.y - groundAt(car.x, car.z);
  if (alt > 30.48) wingsOut = true; else if (alt < 8) wingsOut = false; // out above 100 ft, folded away about 26 ft above the ground
  wingG += ((wingsOut ? 1 : 0) - wingG) * Math.min(1, 5 * dt);
  wings.forEach(w => { w.scale.set(Math.max(wingG, 0.001), 0.3 + 0.7 * wingG, 0.3 + 0.7 * wingG); w.visible = wingG > 0.02; });
  const gm = free && wingG > 0.6;
  if (gm !== glideMsg) { glideMsg = gm; el.sub.textContent = gm ? 'Gliding · W level · S dive · A D turn' : ''; }
  const braking = inp.brake || inp.endBrake || inp.hb; tails.forEach(m => m.material.emissive.setHex(braking ? 0xff3030 : 0x660000));
  if (bar.visible) { const f = Math.floor(time * 8) % 2; barR.material.emissive.setHex(f ? 0xff1010 : 0x220000); barB.material.emissive.setHex(f ? 0x000022 : 0x1030ff); }
  wheelRot += vf * dt / 0.38; wheels.forEach(o => { o.w.rotation.x = wheelRot; if (o.front) o.pivot.rotation.y = car.steer * 0.4; });

  // tyre smoke while drifting
  if (playing && dr > 0.5 && !car.air) {
    smokeT += dt; car3d.updateMatrixWorld(true);
    while (smokeT > 0.035) { smokeT -= 0.035; smokeV.set(Math.random() < 0.5 ? -1 : 1, 0.25, -1.35); car3d.localToWorld(smokeV); puff(smokeV.x, smokeV.y, smokeV.z); }
  } else smokeT = 0;
  updateSmoke(dt);

  // the other online players (free roam only)
  if (window.ORO && free && playing) ORO.tick(dt);

  // keep the world around the car (rebuilds less often at very high speed, so the 1000 mph car stays smooth)
  if (Math.hypot(car.x - lastCx, car.z - lastCz) > Math.min(120, 45 + Math.hypot(car.vx, car.vz) * 0.2)) rebuild(car.x, car.z);
  if (MODE === 'heist' || MODE === 'motorway') gantries.forEach((g, i) => { const z = (Math.floor(car.z / 600) + i) * 600 + 350; g.position.set(roadX(z), roadH(z) + 0.12, z); g.rotation.y = roadYaw(z); });
  water.position.set(Math.round(car.x / 40) * 40, WL, Math.round(car.z / 40) * 40); wtex.offset.set(time * 0.012, time * 0.007);

  // snow, sky and fog
  snow.visible = free && cS > 0.05; snow.material.opacity = cS * 0.9;
  if (snow.visible) {
    for (let i = 0; i < SN; i++) {
      const i3 = i * 3; const x = snowPos[i3] + 1.5 * dt, y = snowPos[i3 + 1] - 7 * dt, z = snowPos[i3 + 2];
      snowPos[i3] = wrap(x, car.x, SR); snowPos[i3 + 2] = wrap(z, car.z, SR); snowPos[i3 + 1] = ((y - car.y + 8) % 44 + 44) % 44 - 8 + car.y;
    }
    snowGeo.attributes.position.needsUpdate = true;
  }
  tint.set(0xffffff).lerp(tintSnow, cS).lerp(tintLake, cL);
  sky.material.color.copy(tint); scene.fog.color.copy(horizon).multiply(tint);
  // trees are placed out to about 600 m, so free roam, heist and motorway fade to full fog by then and nothing can pop in view
  scene.fog.near = TH.fogN - 120 * cS; scene.fog.far = (MODE === 'race' ? TH.fogF : Math.min(TH.fogF, 600)) - 220 * cS;
  if (free) { const name = cL > 0.5 ? 'Lake district' : cS > 0.5 ? 'Snowy peaks' : 'Starter fields'; if (name !== biomeName) { biomeName = name; el.biome.textContent = name; } }

  // camera (follows closer at high speed than before, so the car stays big on screen)
  const speedNow = Math.hypot(car.vx, car.vz), spd = clamp(speedNow / MAX, 0, 1);
  if (MODE === 'motorway') mwTop = Math.max(mwTop, speedNow);
  camYaw += Math.atan2(Math.sin(car.yaw - camYaw), Math.cos(car.yaw - camYaw)) * Math.min(1, 4 * dt);
  if (camMode === 2) {
    car3d.updateMatrixWorld(); const p = new THREE.Vector3(0, hood[0], hood[1]).applyMatrix4(car3d.matrixWorld);
    camera.position.copy(p);
  } else {
    const dist = camMode === 0 ? 11 + spd * 4 : 7, hgt = camMode === 0 ? 4.2 : 2.6, camRate = 14 + 14 * Math.min(speedNow / 111, 2);
    camPos.lerp(new THREE.Vector3(car.x - Math.sin(camYaw) * dist, car.y + hgt, car.z - Math.cos(camYaw) * dist), Math.min(1, camRate * dt));
    camera.position.copy(camPos); camera.position.y = Math.max(camera.position.y, groundAt(camPos.x, camPos.z) + 1.5);
  }
  shake = Math.max(0, shake - dt * 2.5);
  const amp = shake * 0.35 + spd * spd * 0.04; camera.position.x += rnd(-amp, amp); camera.position.y += rnd(-amp, amp);
  if (camMode === 2) camera.lookAt(camera.position.x + nfx * 20, camera.position.y + 0.3, camera.position.z + nfz * 20);
  else camera.lookAt(car.x + nfx * 6, car.y + 1.4, car.z + nfz * 6);
  camera.fov = 62 + spd * 26; camera.updateProjectionMatrix();
  el.vig.style.opacity = playing ? (0.05 + 0.75 * spd * spd).toFixed(2) : 0;

  // sun, sky dome, ridges and shadows follow the car
  sky.position.set(car.x, 0, car.z); clouds.position.set(car.x, 0, car.z); clouds.rotation.y = time * 0.004;
  ridges.forEach(r => { r.position.set(car.x, 0, car.z); r.material.color.copy(tint); });
  sunPos.set(car.x + sunDir.x * 1700, sunDir.y * 1700, car.z + sunDir.z * 1700);
  sunCore.position.copy(sunPos); sunCorona.position.copy(sunPos); sunHalo.position.copy(sunPos);
  sunCorona.material.rotation = time * 0.01;
  sunLight.position.set(car.x + sunDir.x * 250, car.y + sunDir.y * 250, car.z + sunDir.z * 250);
  sunLight.target.position.set(car.x, car.y, car.z);

  updateHud(speedNow);
  if (playing && free) drawMap();
}

// ---------- falling snow (free roam, snowy biome) ----------
const SN = 900, SR = 70, snowPos = new Float32Array(SN * 3);
for (let i = 0; i < SN; i++) {
  snowPos[i * 3] = (Math.random() * 2 - 1) * SR;
  snowPos[i * 3 + 1] = Math.random() * 40;
  snowPos[i * 3 + 2] = (Math.random() * 2 - 1) * SR;
}
const snowGeo = new THREE.BufferGeometry();
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.5, transparent: true, opacity: 0, depthWrite: false }));
snow.frustumCulled = false; snow.visible = false; scene.add(snow);
const wrap = (v, c, R) => ((v - c + R) % (2 * R) + 2 * R) % (2 * R) - R + c;

// ---------- main loop ----------
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  update(phase === 'play' ? dt : 0.0001);
  renderer.render(scene, camera);
  if (phase === 'select') renderPreviews(performance.now() / 1000);
});

// ---------- connect the online code (online.js) to the game ----------
if (window.ORO) {
  ORO.attach({ getCar: () => car, CARS: ALL, PALETTE, scene, camera, dispose: disposeGroup, toPick, toModes, mode: () => MODE });
  if (ORO.onPerks) ORO.onPerks(applyPerks); // when you get the secret car, its card appears
}

// ---------- boot: build the free-roam world behind the menus ----------
applyTheme(THEMES.free);
resetCar();
rebuild(car.x, car.z);
sizeMap();
setPaint(0); // starts on red; click a colour on the car screen to change it
window.focus();
})();
