import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/* ----------------------------------------------------------------------------
   Messy Room — a stylized 3D recreation of the reference image.
   Cartoon / cel look: MeshToonMaterial + inverted-hull black outlines.
   Everything is procedural (geometry + canvas textures), no external assets.
----------------------------------------------------------------------------- */

// ---------- Renderer / Scene / Camera ----------
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9aa1ab');

const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 200);
// View from the octant opposite the wall corner (corner is +X/-Z) so neither
// wall occludes the room — matches the reference's front-left isometric view.
const ISO = new THREE.Vector3(-20, 16, 24);
camera.position.copy(ISO);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 2.0, 1);
controls.minDistance = 10;
controls.maxDistance = 60;
controls.maxPolarAngle = Math.PI / 2.05;
controls.update();

// ---------- Toon shading helpers ----------
function gradientTex(stops = 4) {
  const c = document.createElement('canvas');
  c.width = stops; c.height = 1;
  const ctx = c.getContext('2d');
  for (let i = 0; i < stops; i++) {
    const v = Math.round((i / (stops - 1)) * 255);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(i, 0, 1, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
const GRAD = gradientTex(4);

const matCache = new Map();
function toon(color, opts = {}) {
  // Never cache mapped/unique materials — CanvasTextures serialize identically
  // and would otherwise collide (all posters would share one texture).
  const cacheable = !opts.map && !opts.unique;
  const key = color + JSON.stringify({ t: opts.transparent, o: opts.opacity, s: opts.side });
  if (cacheable && matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshToonMaterial({
    color: new THREE.Color(color),
    gradientMap: GRAD,
    map: opts.map || null,
    transparent: !!opts.transparent,
    opacity: opts.opacity ?? 1,
    side: opts.side || THREE.FrontSide,
  });
  if (cacheable) matCache.set(key, m);
  return m;
}

const OUTLINE_MAT = new THREE.MeshBasicMaterial({ color: 0x1a1614, side: THREE.BackSide });

// A group container that adds an inverted-hull outline for a cartoon edge.
function outlined(geometry, material, outlineScale = 0.045) {
  const g = new THREE.Group();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);

  // outline: scale geometry slightly along normals via a cheap uniform scale.
  const o = new THREE.Mesh(geometry, OUTLINE_MAT);
  const bb = new THREE.Box3().setFromObject(mesh);
  const size = new THREE.Vector3(); bb.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const s = 1 + (outlineScale * 2) / maxDim;
  o.scale.setScalar(s);
  // recenter outline on geometry center so uniform scale grows outward evenly
  const center = new THREE.Vector3(); bb.getCenter(center);
  o.position.copy(center).multiplyScalar(1 - s);
  g.add(o);

  g.userData.mesh = mesh;
  return g;
}

// quick box helper
function box(w, h, d, color, opts) {
  return outlined(new THREE.BoxGeometry(w, h, d), toon(color, opts), opts?.outline);
}
function plainBox(w, h, d, color, opts = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), toon(color, opts));
  m.castShadow = opts.cast ?? true; m.receiveShadow = true;
  return m;
}
function roundBox(w, h, d, radius, color, opts = {}) {
  const segs = opts.segs ?? 5;
  return outlined(
    new RoundedBoxGeometry(w, h, d, segs, radius),
    toon(color, opts),
    opts.outline,
  );
}

// ---------- Lights ----------
const hemi = new THREE.HemisphereLight('#c9d2dd', '#4a4640', 0.55);
scene.add(hemi);

const sun = new THREE.DirectionalLight('#fff3e0', 1.35);
sun.position.set(14, 22, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -20; sun.shadow.camera.right = 20;
sun.shadow.camera.top = 20; sun.shadow.camera.bottom = -20;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 70;
sun.shadow.bias = -0.0004;
scene.add(sun);

const fill = new THREE.DirectionalLight('#aac4ff', 0.35);
fill.position.set(-12, 8, -6);
scene.add(fill);

// ===========================================================================
//  ROOM SHELL
// ===========================================================================
const ROOM = { w: 22, d: 22, h: 9.5 };
// Bedroom walls (plan view): wall 1 = left (−Z), wall 2 = top (+X); corner at (+X, −Z).
const WALL_1 = 'back';
const WALL_2 = 'right';
// Inner faces of the 0.4-thick wall boxes (centered on ±ROOM/2).
const WALL_INNER = {
  backZ: -ROOM.d / 2 + 0.2,
  rightX: ROOM.w / 2 - 0.2,
  [WALL_1]: -ROOM.d / 2 + 0.2,
  [WALL_2]: ROOM.w / 2 - 0.2,
};
const WALL_ART_CLEARANCE = 0.07; // keep wall art in the room, not inside the wall
const WALL_GAP = 0.15; // furniture offset from a wall inner face
const room = new THREE.Group();
scene.add(room);

// Floor
const floor = new THREE.Mesh(
  new THREE.BoxGeometry(ROOM.w, 0.4, ROOM.d),
  toon('#9ca0a6')
);
floor.position.y = -0.2;
floor.receiveShadow = true;
room.add(floor);

// Wall 1 (−Z, left) and wall 2 (+X, top) — corner setup like the reference
const wallMat = toon('#aab1ba');

// Built-in recessed wardrobe niche cut into the back-left wall.
const NICHE = {
  cx: -8.1, w: 4.6,           // opening extent in X
  y0: 0.5, y1: 8.6,           // opening extent in Y
  front: -ROOM.d / 2 + 0.2,   // wall inner face (z = -10.8)
  depth: 2.2,                 // how deep the recess goes into the wall
};
NICHE.back = NICHE.front - NICHE.depth;
NICHE.cy = (NICHE.y0 + NICHE.y1) / 2;
NICHE.h = NICHE.y1 - NICHE.y0;
NICHE.x0 = NICHE.cx - NICHE.w / 2;
NICHE.x1 = NICHE.cx + NICHE.w / 2;

// Back wall is built from segments so the wardrobe opening stays hollow.
function wallSeg(w, h, cx, cy) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), wallMat);
  m.position.set(cx, cy, -ROOM.d / 2);
  m.receiveShadow = true;
  room.add(m);
}
wallSeg(NICHE.x0 + ROOM.w / 2, ROOM.h, (-ROOM.w / 2 + NICHE.x0) / 2, ROOM.h / 2); // left of opening
wallSeg(ROOM.w / 2 - NICHE.x1, ROOM.h, (ROOM.w / 2 + NICHE.x1) / 2, ROOM.h / 2);  // right of opening
wallSeg(NICHE.w, ROOM.h - NICHE.y1, NICHE.cx, (ROOM.h + NICHE.y1) / 2);           // above opening
wallSeg(NICHE.w, NICHE.y0, NICHE.cx, NICHE.y0 / 2);                               // below opening

// Recess shell (back panel + four returns) — same wall material, set into the wall.
(function nicheShell() {
  const zc = (NICHE.front + NICHE.back) / 2;
  const back = new THREE.Mesh(new THREE.BoxGeometry(NICHE.w, NICHE.h, 0.2), toon('#969da6'));
  back.position.set(NICHE.cx, NICHE.cy, NICHE.back);
  back.receiveShadow = true; room.add(back);
  const vGeo = new THREE.BoxGeometry(0.2, NICHE.h, NICHE.depth);
  const lS = new THREE.Mesh(vGeo, wallMat); lS.position.set(NICHE.x0, NICHE.cy, zc); lS.receiveShadow = true; room.add(lS);
  const rS = new THREE.Mesh(vGeo, wallMat); rS.position.set(NICHE.x1, NICHE.cy, zc); rS.receiveShadow = true; room.add(rS);
  const hGeo = new THREE.BoxGeometry(NICHE.w, 0.2, NICHE.depth);
  const tS = new THREE.Mesh(hGeo, wallMat); tS.position.set(NICHE.cx, NICHE.y1, zc); tS.receiveShadow = true; room.add(tS);
  const bS = new THREE.Mesh(hGeo, wallMat); bS.position.set(NICHE.cx, NICHE.y0, zc); bS.receiveShadow = true; room.add(bS);
})();

const wallRight = new THREE.Mesh(new THREE.BoxGeometry(0.4, ROOM.h, ROOM.d), wallMat);
wallRight.position.set(ROOM.w / 2, ROOM.h / 2, 0);
wallRight.receiveShadow = true;
room.add(wallRight);

// Baseboards
function baseboard(w, d, x, z, ry = 0) {
  const b = plainBox(w, 0.5, d, '#6d7078');
  b.position.set(x, 0.25, z);
  b.rotation.y = ry;
  room.add(b);
}
baseboard(ROOM.w, 0.18, 0, -ROOM.d / 2 + 0.3);
baseboard(0.18, ROOM.d, ROOM.w / 2 - 0.3, 0);

// ===========================================================================
//  CANVAS TEXTURE FACTORY (posters / rug / book covers)
// ===========================================================================
function makeCanvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// "The Sisters of Mercy" poster
const texSisters = makeCanvas(360, 520, (ctx, w, h) => {
  ctx.fillStyle = '#0c0c0e'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#2a2a30'; ctx.lineWidth = 6; ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.fillStyle = '#b51d22';
  ctx.textAlign = 'center'; ctx.font = 'bold 70px Georgia, serif';
  ctx.fillText('THE', w / 2, 150);
  ctx.font = 'bold 58px Georgia, serif';
  ctx.fillText('SISTERS', w / 2, 250);
  ctx.font = 'bold 50px Georgia, serif';
  ctx.fillText('OF', w / 2, 330);
  ctx.font = 'bold 64px Georgia, serif';
  ctx.fillText('MERCY', w / 2, 420);
});

// "bauhaus" poster (dark, abstract figure)
const texBauhaus = makeCanvas(360, 470, (ctx, w, h) => {
  ctx.fillStyle = '#3a4a3f'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1d2622';
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2 + 20, 95, 150, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f1512';
  for (let i = 0; i < 9; i++) {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate((i / 9) * Math.PI * 2);
    ctx.fillRect(-6, -150, 12, 80);
    ctx.restore();
  }
  ctx.fillStyle = '#cfd6cf';
  ctx.font = 'italic 44px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText('bauhaus', w / 2, h - 32);
});

// Swirl / spiral poster
const texSwirl = makeCanvas(420, 380, (ctx, w, h) => {
  ctx.fillStyle = '#7f8a86'; ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  ctx.strokeStyle = '#243a36'; ctx.lineWidth = 14; ctx.lineCap = 'round';
  ctx.beginPath();
  let r = 4, a = 0;
  ctx.moveTo(0, 0);
  for (let i = 0; i < 220; i++) { a += 0.32; r += 0.9; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  ctx.stroke();
  ctx.strokeStyle = '#0e1a18'; ctx.lineWidth = 5;
  ctx.beginPath(); r = 8; a = 0; ctx.moveTo(0, 0);
  for (let i = 0; i < 220; i++) { a += 0.32; r += 0.9; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  ctx.stroke();
});

// Comic / band poster (top-left)
const texPoster4 = makeCanvas(300, 420, (ctx, w, h) => {
  ctx.fillStyle = '#cfcabb'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#2b2b2b';
  ctx.font = 'bold 40px Impact, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('D-LUX', w / 2, 52);
  ctx.strokeStyle = '#222'; ctx.lineWidth = 3;
  for (let i = 0; i < 5; i++) { ctx.strokeRect(20 + i * 4, 80 + i * 4, w - 40 - i * 8, h - 130 - i * 8); }
  ctx.fillStyle = '#444';
  ctx.beginPath(); ctx.arc(w / 2, h / 2 + 10, 60, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#777';
  ctx.beginPath(); ctx.arc(w / 2 - 18, h / 2 - 6, 16, 0, Math.PI * 2); ctx.fill();
});

// Persian / oriental rug pattern
const texRug = makeCanvas(512, 360, (ctx, w, h) => {
  ctx.fillStyle = '#39434f'; ctx.fillRect(0, 0, w, h);
  // border bands
  const bands = ['#7d3f1e', '#b9682a', '#46525f', '#a8a08a'];
  let inset = 0;
  bands.forEach((col, i) => {
    ctx.strokeStyle = col; ctx.lineWidth = 14;
    ctx.strokeRect(inset + 8, inset + 8, w - (inset + 8) * 2, h - (inset + 8) * 2);
    inset += 16;
  });
  // central medallion (orange diamond starburst)
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.fillStyle = '#c8631f';
  ctx.beginPath();
  const pts = 8;
  for (let i = 0; i < pts * 2; i++) {
    const rad = i % 2 === 0 ? 95 : 42;
    const ang = (i / (pts * 2)) * Math.PI * 2;
    const px = Math.cos(ang) * rad, py = Math.sin(ang) * rad * 0.72;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e2a35a';
  ctx.beginPath(); ctx.ellipse(0, 0, 34, 24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#39434f';
  ctx.beginPath(); ctx.ellipse(0, 0, 14, 10, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // corner motifs
  ctx.fillStyle = '#b9682a';
  [[70, 60], [w - 70, 60], [70, h - 60], [w - 70, h - 60]].forEach(([x, y]) => {
    ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.fill();
  });
});

// ---------- Procedural walnut (1024² albedo + normal, FBM grain + knots) ----------
const walnutMapCache = new Map();

function seededRng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

function hash2(x, y, seed) {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 41.3) * 43758.5453;
  return n - Math.floor(n);
}

function smoothNoise(x, y, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x, y, octaves, seed) {
  let v = 0, amp = 0.5, freq = 1;
  for (let i = 0; i < octaves; i++) {
    v += smoothNoise(x * freq, y * freq, seed + i * 19.7) * amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return v;
}

function lerp3(t, a, b) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function walnutColor(t) {
  const dark = [88, 58, 36];
  const mid = [112, 76, 48];
  const warm = [128, 90, 60];
  const light = [142, 104, 72];
  if (t < 0.35) return lerp3(t / 0.35, dark, mid);
  if (t < 0.7) return lerp3((t - 0.35) / 0.35, mid, warm);
  return lerp3((t - 0.7) / 0.3, warm, light);
}

function makeWalnutWoodMaps(direction = 'h', seed = 42) {
  const key = `${direction}:${seed}`;
  if (walnutMapCache.has(key)) return walnutMapCache.get(key);

  const SIZE = 1024;
  const rnd = seededRng(seed);
  const knots = Array.from({ length: 2 }, () => ({
    x: 0.12 + rnd() * 0.76,
    y: 0.12 + rnd() * 0.76,
    r: 0.02 + rnd() * 0.03,
  }));

  const colorData = new Uint8ClampedArray(SIZE * SIZE * 4);
  const height = new Float32Array(SIZE * SIZE);
  const idx = (x, y) => y * SIZE + x;

  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const u = px / SIZE;
      const v = py / SIZE;
      const along = direction === 'h' ? u : v;
      const across = direction === 'h' ? v : u;

      const warp = fbm(across * 3.0, along * 8, 3, seed) * 0.03 - 0.015;
      const t = along + warp;
      const n1 = fbm(across * 7, along * 14, 3, seed + 31);
      const n2 = fbm(across * 16, along * 28, 2, seed + 67);

      let g = Math.sin((t * 18 + n1 * 1.2) * Math.PI * 2) * 0.18;
      g += Math.sin((t * 42 + n2 * 0.7) * Math.PI * 2) * 0.07;
      g += (n1 - 0.5) * 0.12 + (n2 - 0.5) * 0.05;

      const ku = direction === 'h' ? u : v;
      const kv = direction === 'h' ? v : u;
      for (const knot of knots) {
        const dx = ku - knot.x;
        const dy = kv - knot.y;
        const dist = Math.hypot(dx, dy);
        if (dist < knot.r) {
          const f = 1 - dist / knot.r;
          g -= Math.sin((dist / knot.r) * 10 * Math.PI) * f * 0.18;
          g -= f * f * 0.12;
        }
      }

      height[idx(px, py)] = g;

      const tone = Math.max(0, Math.min(1, g * 0.28 + 0.5));
      const [r, gr, b] = walnutColor(tone);
      const i4 = idx(px, py) * 4;
      colorData[i4] = r;
      colorData[i4 + 1] = gr;
      colorData[i4 + 2] = b;
      colorData[i4 + 3] = 255;
    }
  }

  const normalData = new Uint8ClampedArray(SIZE * SIZE * 4);
  const bump = 2.0;
  for (let py = 1; py < SIZE - 1; py++) {
    for (let px = 1; px < SIZE - 1; px++) {
      const dx = (height[idx(px + 1, py)] - height[idx(px - 1, py)]) * bump;
      const dy = (height[idx(px, py + 1)] - height[idx(px, py - 1)]) * bump;
      const nx = -dx, ny = -dy, nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      const i4 = idx(px, py) * 4;
      normalData[i4] = (nx / len * 0.5 + 0.5) * 255;
      normalData[i4 + 1] = (ny / len * 0.5 + 0.5) * 255;
      normalData[i4 + 2] = (nz / len * 0.5 + 0.5) * 255;
      normalData[i4 + 3] = 255;
    }
  }

  function texFrom(data) {
    const c = document.createElement('canvas');
    c.width = SIZE; c.height = SIZE;
    c.getContext('2d').putImageData(new ImageData(data, SIZE, SIZE), 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return t;
  }

  const maps = { color: texFrom(colorData), normal: texFrom(normalData) };
  maps.normal.colorSpace = THREE.NoColorSpace;
  walnutMapCache.set(key, maps);
  return maps;
}

function dresserWood(direction, repeatX, repeatY, seed = 1) {
  const { color, normal } = makeWalnutWoodMaps(direction, seed);
  color.repeat.set(repeatX, repeatY);
  normal.repeat.set(repeatX, repeatY);
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: color,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.2, 0.2),
    roughness: 0.68,
    metalness: 0.02,
  });
}

// generic book cover
function bookCover(c1, c2) {
  return makeCanvas(96, 128, (ctx, w, h) => {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = c2; ctx.fillRect(0, 8, w, 10);
    ctx.fillRect(0, h - 30, w, 8);
    ctx.fillStyle = 'rgba(255,255,255,.5)';
    for (let i = 0; i < 4; i++) ctx.fillRect(14, 40 + i * 12, w - 28, 4);
  });
}

// ---------- Floor clutter paper textures ----------
function drawStaff(ctx, x0, y0, width, gap = 8) {
  ctx.strokeStyle = '#2c2c30'; ctx.lineWidth = 1.2;
  for (let i = 0; i < 5; i++) {
    const y = y0 + i * gap;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + width, y); ctx.stroke();
  }
}

function drawNote(ctx, x, y, filled = true) {
  ctx.fillStyle = '#18181c'; ctx.strokeStyle = '#18181c'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.ellipse(x, y, 5.5, 4, -0.35, 0, Math.PI * 2);
  filled ? ctx.fill() : ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 4, y); ctx.lineTo(x + 4, y - 22); ctx.stroke();
}

function drawTrebleClef(ctx, x, y, scale = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
  ctx.strokeStyle = '#141418'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 18); ctx.bezierCurveTo(8, 8, 14, -2, 6, -14);
  ctx.bezierCurveTo(-2, -24, -10, -10, 0, 0);
  ctx.bezierCurveTo(10, 10, 16, 24, 4, 32);
  ctx.bezierCurveTo(-6, 38, -12, 28, -4, 20);
  ctx.stroke();
  ctx.restore();
}

const texPartiture = makeCanvas(300, 400, (ctx, w, h) => {
  ctx.fillStyle = '#f3efe4'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(0,0,0,.04)';
  for (let i = 0; i < 6; i++) ctx.fillRect(0, i * 68, w, 1);
  drawStaff(ctx, 36, 52, w - 56, 9);
  drawTrebleClef(ctx, 52, 88, 0.85);
  [[118, 70], [148, 79], [178, 61], [208, 88], [248, 75], [278, 66]].forEach(([x, y]) => drawNote(ctx, x, y));
  drawStaff(ctx, 36, 152, w - 56, 9);
  drawTrebleClef(ctx, 52, 188, 0.85);
  [[120, 179], [155, 170], [190, 188], [225, 161], [260, 175]].forEach(([x, y]) => drawNote(ctx, x, y));
  drawStaff(ctx, 36, 252, w - 56, 9);
  [[100, 270], [130, 288], [165, 261], [200, 279], [235, 252], [270, 270]].forEach(([x, y]) => drawNote(ctx, x, y));
  ctx.fillStyle = '#888'; ctx.font = 'italic 16px Georgia, serif';
  ctx.fillText('Allegro moderato', 38, 370);
});

const texGuitarRiff = makeCanvas(320, 420, (ctx, w, h) => {
  ctx.fillStyle = '#f7f4ec'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1e1e22'; ctx.font = 'bold 22px monospace'; ctx.textAlign = 'left';
  ctx.fillText('RIFF — intro', 28, 36);
  ctx.strokeStyle = '#bbb'; ctx.lineWidth = 1; ctx.strokeRect(20, 48, w - 40, h - 68);
  const strings = ['e', 'B', 'G', 'D', 'A', 'E'];
  const tab = [
    ['0', '—', '—', '3', '5', '5', '3', '0', '—', '—'],
    ['1', '3', '5', '5', '5', '3', '1', '—', '—', '—'],
    ['0', '0', '2', '2', '0', '—', '—', '—', '2', '0'],
    ['2', '2', '2', '0', '—', '—', '2', '2', '2', '0'],
    ['3', '3', '—', '—', '3', '3', '—', '—', '3', '—'],
    ['—', '—', '—', '—', '—', '—', '3', '3', '—', '—'],
  ];
  const x0 = 34, y0 = 72, dx = 24, dy = 22;
  strings.forEach((s, si) => {
    ctx.fillStyle = '#666'; ctx.font = '14px monospace';
    ctx.fillText(s, 18, y0 + si * dy + 5);
    ctx.strokeStyle = '#ccc'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(x0, y0 + si * dy); ctx.lineTo(x0 + tab[0].length * dx, y0 + si * dy); ctx.stroke();
    tab[si].forEach((fret, fi) => {
      if (fret !== '—') {
        ctx.fillStyle = '#1a1a1e'; ctx.font = 'bold 15px monospace'; ctx.textAlign = 'center';
        ctx.fillText(fret, x0 + fi * dx + dx / 2, y0 + si * dy + 5);
      }
    });
  });
  ctx.fillStyle = '#888'; ctx.font = 'italic 14px Georgia, serif'; ctx.textAlign = 'left';
  ctx.fillText('repeat ×4', 28, h - 22);
});

const texChordChart = makeCanvas(280, 360, (ctx, w, h) => {
  ctx.fillStyle = '#faf6ee'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#222'; ctx.font = 'bold 20px sans-serif'; ctx.textAlign = 'left';
  ctx.fillText('CHORDS', 24, 38);
  const chords = [
    { name: 'Am', dots: [[1, 2], [2, 3], [3, 2]] },
    { name: 'G', dots: [[0, 3], [1, 2], [2, 0], [3, 0], [4, 0], [5, 3]] },
    { name: 'F', dots: [[0, 1], [1, 3], [2, 3], [3, 3], [4, 1], [5, 1]] },
    { name: 'C', dots: [[1, 1], [2, 0], [3, 2], [4, 3]] },
  ];
  chords.forEach((ch, ci) => {
    const ox = 24 + (ci % 2) * 130, oy = 58 + Math.floor(ci / 2) * 150;
    ctx.strokeStyle = '#333'; ctx.lineWidth = 1.5;
    ctx.strokeRect(ox, oy, 90, 110);
    ctx.fillStyle = '#222'; ctx.font = 'bold 18px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(ch.name, ox + 45, oy - 8);
    for (let s = 0; s < 6; s++) {
      ctx.strokeStyle = '#aaa'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(ox + 12 + s * 13, oy + 8); ctx.lineTo(ox + 12 + s * 13, oy + 98); ctx.stroke();
    }
    for (let f = 0; f < 5; f++) {
      ctx.beginPath(); ctx.moveTo(ox + 8, oy + 12 + f * 18); ctx.lineTo(ox + 82, oy + 12 + f * 18); ctx.stroke();
    }
    ch.dots.forEach(([s, f]) => {
      ctx.fillStyle = '#1a1a1e';
      ctx.beginPath(); ctx.arc(ox + 12 + s * 13, oy + 12 + (f - 0.5) * 18, 5, 0, Math.PI * 2); ctx.fill();
    });
  });
});

function texMusicMag(title, sub, bg, accent) {
  return makeCanvas(280, 380, (ctx, w, h) => {
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = accent; ctx.fillRect(0, 0, w, 58);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 28px Impact, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(title, w / 2, 40);
    ctx.fillStyle = '#1a1a1e';
    ctx.beginPath(); ctx.moveTo(30, 78); ctx.lineTo(w - 30, 78); ctx.lineTo(w - 50, h - 50);
    ctx.lineTo(50, h - 50); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#3a3a42';
    ctx.beginPath(); ctx.ellipse(w / 2, h / 2 + 10, 70, 90, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5a5a62';
    ctx.beginPath(); ctx.arc(w / 2 - 20, h / 2 - 20, 18, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = accent; ctx.font = 'bold 22px sans-serif';
    ctx.fillText(sub, w / 2, h - 22);
    ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.fillRect(0, h - 70, w, 70);
  });
}

const texMagRolling = texMusicMag('ROLLING', 'STONE', '#b81c1c', '#f0e8d8');
const texMagNME = texMusicMag('NME', 'NEW MUSIC', '#f5c518', '#1a1a1e');
const texMagMojo = texMusicMag('MOJO', 'CLASSIC ROCK', '#4a2d6e', '#e8c84a');

function texStyleMag(title, tagline, bg, textCol) {
  return makeCanvas(260, 360, (ctx, w, h) => {
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = textCol; ctx.font = 'bold 52px Didot, Georgia, serif'; ctx.textAlign = 'center';
    ctx.fillText(title, w / 2, 72);
    ctx.strokeStyle = textCol; ctx.lineWidth = 2; ctx.strokeRect(18, 18, w - 36, h - 36);
    ctx.fillStyle = '#2a2a30';
    ctx.fillRect(40, 100, w - 80, h - 160);
    ctx.fillStyle = '#4a4a52';
    ctx.beginPath(); ctx.moveTo(w / 2, 110); ctx.lineTo(w - 50, h - 70); ctx.lineTo(50, h - 70); ctx.closePath(); ctx.fill();
    ctx.fillStyle = textCol; ctx.font = 'italic 18px Georgia, serif';
    ctx.fillText(tagline, w / 2, h - 28);
    ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.font = '12px sans-serif';
    ctx.fillText('SPRING ISSUE', w / 2, 96);
  });
}

const texMagVogue = texStyleMag('VOGUE', 'street style', '#f8f4ee', '#1a1a1e');
const texMagDazed = texStyleMag('DAZED', 'youth & music', '#e8e0f0', '#2a1848');
const texMagID = texStyleMag('i-D', 'the fashion issue', '#ff6b4a', '#fff');

// ===========================================================================
//  WALL ART
// ===========================================================================
function poster(tex, w, h, pos, wall) {
  const g = new THREE.Group();
  const paperMat = toon('#ffffff', { map: tex, unique: true });
  paperMat.polygonOffset = true;
  paperMat.polygonOffsetFactor = -1;
  paperMat.polygonOffsetUnits = -4;
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(w, h), paperMat);
  paper.renderOrder = 2;
  g.add(paper);
  // thin backing strip — stays in front of the wall plane, never coplanar with it
  const backMat = new THREE.MeshBasicMaterial({
    color: 0x14110f, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
  });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.15, h + 0.15), backMat);
  back.position.z = -0.015;
  back.renderOrder = 1;
  g.add(back);

  const inset = WALL_ART_CLEARANCE;
  if (wall === WALL_1) { g.position.set(pos.x, pos.y, WALL_INNER[WALL_1] + inset); }
  else { g.position.set(WALL_INNER[WALL_2] - inset, pos.y, pos.x); g.rotation.y = -Math.PI / 2; }
  if (pos.rot) g.rotation.z = pos.rot;
  room.add(g);
  return g;
}

poster(texPoster4, 2.8, 4.0, { x: -3.9, y: 6.4 }, WALL_1);
poster(texSwirl, 3.8, 3.4, { x: 0.2, y: 6.6, rot: 0.05 }, WALL_1);
poster(texBauhaus, 2.8, 3.7, { x: 4.6, y: 6.3, rot: -0.04 }, WALL_1);
poster(texSisters, 3.0, 4.4, { x: -2.5, y: 6.0 }, WALL_2);

// Mirror on wall 2 (slightly tilted, broken-glass vibe)
(function mirror() {
  const g = new THREE.Group();
  const frame = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.6), new THREE.MeshBasicMaterial({ color: 0x141414 }));
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.2),
    new THREE.MeshStandardMaterial({ color: 0x9fb6c8, metalness: 0.6, roughness: 0.25 }));
  glass.position.z = 0.01;
  g.add(frame, glass);
  g.position.set(WALL_INNER.rightX - WALL_ART_CLEARANCE, 6.2, 6.2);
  g.rotation.y = -Math.PI / 2;
  g.rotation.z = 0.08;
  room.add(g);
})();

// ===========================================================================
//  RUG
// ===========================================================================
(function rug() {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 6),
    toon('#ffffff', { map: texRug }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(-6.5, 0.02, 4.2);
  m.rotation.z = 0.12;
  m.receiveShadow = true;
  room.add(m);
})();

// ===========================================================================
//  BED  (+ sleeping figure)
// ===========================================================================
(function bed() {
  const g = new THREE.Group();
  const bedLen = 8.4;
  const bedWid = 5.4;
  const frameH = 1.1;
  const frameY = 1.0;
  const dresserWidth = 4.6;
  const bedGap = 0.35;
  const dresserZ = WALL_INNER[WALL_1] + WALL_GAP + dresserWidth / 2;
  const bedZ = dresserZ + dresserWidth / 2 + bedGap + bedWid / 2 + ROOM.d * 0.06;
  // Pillow end (local −X) against wall 2 (+X); beside dresser at the wall-1/wall-2 corner.
  g.position.set(
    WALL_INNER[WALL_2] - WALL_GAP - bedLen / 2,
    frameH / 2 - frameY,
    bedZ,
  );
  g.rotation.y = Math.PI;

  // mattress base / frame
  const frame = box(8.4, 1.1, 5.4, '#5a3322');
  frame.position.y = 1.0;
  g.add(frame);

  // green sheet (visible top edge)
  const sheet = box(8.2, 0.5, 5.2, '#5f6a36');
  sheet.position.y = 1.7;
  g.add(sheet);

  // mauve duvet — lumpy blanket via a few stacked boxes
  const duvet = new THREE.Group();
  const dColor = '#7a4f60';
  const d1 = box(7.6, 1.0, 4.6, dColor); d1.position.set(0.2, 2.15, 0.1); duvet.add(d1);
  const d2 = box(3.2, 0.9, 4.2, '#6e4456'); d2.position.set(-2.0, 2.5, 0.0); d2.rotation.z = 0.05; duvet.add(d2);
  const d3 = box(2.4, 0.8, 3.8, '#84596b'); d3.position.set(2.2, 2.45, 0.2); duvet.add(d3);
  g.add(duvet);

  // pillow
  const pillow = box(2.4, 0.6, 3.6, '#cfc7b4');
  pillow.position.set(-3.0, 2.2, 0.1);
  g.add(pillow);

  // ---- sleeping figure (face-down, arm hanging off) ----
  const person = new THREE.Group();
  person.position.set(-2.4, 2.55, 0.2);

  const skin = '#d8a07a';
  const shirt = '#cfc9bb';

  const torso = box(2.6, 0.9, 2.4, shirt);
  torso.rotation.y = 0.1;
  person.add(torso);

  const head = outlined(new THREE.SphereGeometry(0.85, 18, 14), toon(skin));
  head.position.set(-1.7, 0.05, 0.3);
  person.add(head);

  // dark messy hair (top cap)
  const hair = outlined(new THREE.SphereGeometry(0.92, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), toon('#221c1a'));
  hair.position.set(-1.72, 0.18, 0.25);
  hair.rotation.x = -0.5;
  person.add(hair);

  // arm hanging off the bed edge (front, +z)
  const upperArm = box(0.7, 0.7, 2.2, shirt);
  upperArm.position.set(0.2, -0.1, 1.7);
  person.add(upperArm);
  const foreArm = outlined(new THREE.CylinderGeometry(0.32, 0.3, 2.0, 12), toon(skin));
  foreArm.position.set(0.4, -0.9, 2.6);
  foreArm.rotation.x = 0.5;
  person.add(foreArm);
  const hand = outlined(new THREE.SphereGeometry(0.36, 12, 10), toon(skin));
  hand.position.set(0.45, -1.85, 2.85);
  person.add(hand);

  g.add(person);
  scene.add(g);
})();

// ===========================================================================
//  DRESSER (wall-1 / wall-2 corner, aligned on wall 2 beside the bed)
// ===========================================================================
(function dresser() {
  const g = new THREE.Group();
  const D = 3.0;
  const W = 4.6;
  const H = 3.9; // ~19% lower than the original 4.8
  const cornerR = 0.1;
  const panelT = 0.22;
  const kickH = 0.14;
  // Back against wall 2 (+X), side near wall 1 (−Z); drawers face into the room.
  g.position.set(
    WALL_INNER[WALL_2] - WALL_GAP - D / 2,
    0,
    WALL_INNER[WALL_1] + WALL_GAP + W / 2 + ROOM.d * 0.03,
  );
  g.rotation.y = -Math.PI / 2;

  const sideWood = dresserWood('v', 1.2, 1.8, 101);
  const faceWood = dresserWood('h', 1.6, 0.45, 202);
  const topWood = dresserWood('h', 1.4, 0.35, 303);
  const innerWood = dresserWood('v', 0.9, 1.3, 505);
  const silverMat = new THREE.MeshStandardMaterial({ color: 0xc4c8cc, metalness: 0.92, roughness: 0.26 });

  const carcassH = H - kickH;
  const carcassY = kickH + carcassH / 2;
  const innerW = W - panelT * 2;
  const innerD = D - panelT;

  // solid-wood carcass — side panels, back, bottom (vertical grain on sides/back)
  const leftSide = outlined(
    new RoundedBoxGeometry(panelT, carcassH, D, 4, cornerR * 0.7),
    sideWood,
    0.038,
  );
  leftSide.position.set(-W / 2 + panelT / 2, carcassY, 0);
  g.add(leftSide);

  const rightSide = leftSide.clone();
  rightSide.position.x = W / 2 - panelT / 2;
  g.add(rightSide);

  const back = outlined(
    new RoundedBoxGeometry(innerW, carcassH, panelT, 4, cornerR * 0.5),
    sideWood,
    0.038,
  );
  back.position.set(0, carcassY, -D / 2 + panelT / 2);
  g.add(back);

  const bottom = outlined(
    new RoundedBoxGeometry(innerW, panelT, innerD, 4, cornerR * 0.4),
    innerWood,
    0.035,
  );
  bottom.position.set(0, kickH + panelT / 2, -panelT / 2);
  g.add(bottom);

  // toe-kick — same walnut, horizontal grain
  const kick = outlined(
    new RoundedBoxGeometry(W - 0.18, kickH, D - 0.32, 3, cornerR * 0.5),
    faceWood,
    0.03,
  );
  kick.position.set(0, kickH / 2, -0.1);
  g.add(kick);

  const stileW = 0.1;
  const reveal = 0.012;
  const drawerH = 0.96;
  const drawerGap = 0.055;
  const drawerD = 0.3;
  const frameD = 0.2;
  const frameZ = D / 2 - frameD / 2 - 0.015;
  const drawerZ = D / 2 - drawerD / 2 + 0.012;
  const drawerW = innerW - stileW * 2 - reveal * 2;
  const railW = innerW - stileW * 2;
  const bankBot = kickH + panelT + 0.12;
  const firstY = bankBot + drawerH / 2;
  const step = drawerH + drawerGap;
  const bankTop = bankBot + drawerH * 3 + drawerGap * 2;
  const bankH = bankTop - bankBot;
  const bankCy = (bankTop + bankBot) / 2;
  const divDepth = innerD - 0.22;
  const divZ = -D / 2 + panelT + divDepth / 2 + 0.1;
  const cavityBackZ = -D / 2 + panelT + 0.14;

  function framePiece(w, h, d, x, y, z, mat = faceWood) {
    const piece = outlined(
      new RoundedBoxGeometry(w, h, d, 3, Math.min(0.022, cornerR * 0.25)),
      mat,
      0.028,
    );
    piece.position.set(x, y, z);
    g.add(piece);
  }

  // front face frame — stiles + rails fill every gap around the drawers
  framePiece(stileW, bankH, frameD, -innerW / 2 + stileW / 2, bankCy, frameZ);
  framePiece(stileW, bankH, frameD, innerW / 2 - stileW / 2, bankCy, frameZ);

  const botRailH = bankBot - kickH - 0.05;
  framePiece(railW, botRailH, frameD, 0, kickH + 0.05 + botRailH / 2, frameZ);

  const topRailH = H - bankTop;
  framePiece(railW, topRailH, frameD, 0, bankTop + topRailH / 2, frameZ);

  for (let i = 0; i < 2; i++) {
    const gapY = firstY + i * step + drawerH / 2 + drawerGap / 2;
    framePiece(railW, drawerGap, frameD, 0, gapY, frameZ);
    // interior shelf behind the gap — blocks the hole into the carcass
    framePiece(innerW - 0.06, panelT * 0.65, divDepth, 0, gapY, divZ, innerWood);
  }

  // back panel behind the drawer bank
  framePiece(innerW - 0.06, bankH, 0.18, 0, bankCy, cavityBackZ, innerWood);

  for (let i = 0; i < 3; i++) {
    const y = firstY + i * step;
    const boxD = divDepth - 0.12;
    const boxZ = cavityBackZ + 0.1 + boxD / 2;

    const drFront = outlined(
      new RoundedBoxGeometry(drawerW, drawerH, drawerD, 4, cornerR * 0.55),
      faceWood,
      0.03,
    );
    drFront.position.set(0, y, drawerZ);
    g.add(drFront);

    // drawer box sides + bottom so the interior reads solid, not hollow
    framePiece(0.12, drawerH - 0.06, boxD, -drawerW / 2 + 0.06, y, boxZ, innerWood);
    framePiece(0.12, drawerH - 0.06, boxD, drawerW / 2 - 0.06, y, boxZ, innerWood);
    framePiece(drawerW - 0.18, 0.1, boxD, 0, y - drawerH / 2 + 0.05, boxZ, innerWood);

    const pull = outlined(
      new RoundedBoxGeometry(0.68, 0.1, 0.1, 8, 0.05),
      silverMat,
      0.014,
    );
    pull.position.set(0, y, drawerZ + drawerD / 2 + 0.08);
    g.add(pull);
  }

  // top slab — solid walnut, slight overhang
  const top = outlined(
    new RoundedBoxGeometry(W + 0.12, 0.16, D + 0.1, 4, cornerR * 0.8),
    topWood,
    0.03,
  );
  top.position.y = H + 0.08;
  g.add(top);

  const topY = H + 0.2;
  const trinket = outlined(
    new RoundedBoxGeometry(1.15, 0.75, 0.85, 4, 0.05),
    dresserWood('v', 0.45, 0.4, 606),
    0.03,
  );
  trinket.position.set(1.15, topY + 0.38, 0);
  g.add(trinket);
  const paper = plainBox(1.35, 0.05, 0.95, '#e8e3d6');
  paper.position.set(-0.75, topY + 0.09, 0.15);
  paper.rotation.y = 0.4;
  g.add(paper);

  scene.add(g);
})();

// ===========================================================================
//  BUILT-IN WARDROBE (recessed into the back-left wall: open shelves + clothes)
// ===========================================================================
(function wardrobe() {
  const g = new THREE.Group();
  // Contents sit toward the back of the recess so they read as inset in the wall.
  const zc = NICHE.back + 1.0;
  const shelfColors = ['#3a5a6b', '#7d3f1e', '#4a6b3a', '#8a7a4a', '#6b3a52'];
  const clothesCols = ['#7a3b4a', '#3f5a72', '#7d6a3a', '#4a4438', '#80553f'];

  // divide the recess: open shelves on the left, hanging clothes on the right
  const split = NICHE.cx + 0.3;
  const shW = (split - NICHE.x0) - 0.4;
  const shCx = (NICHE.x0 + split) / 2;
  const shelfYs = [1.2, 3.0, 4.8, 6.6, 8.0];

  shelfYs.forEach((y, si) => {
    const board = new THREE.Mesh(new THREE.BoxGeometry(shW, 0.16, NICHE.depth - 0.4), toon('#43321f'));
    board.position.set(shCx, y, zc); board.castShadow = true; board.receiveShadow = true;
    g.add(board);
    if (si < shelfYs.length - 1) {
      let x = shCx - shW / 2 + 0.2;
      while (x < shCx + shW / 2 - 0.3) {
        const bh = 1.0 + Math.random() * 0.5;
        const bw = 0.22 + Math.random() * 0.3;
        const b = plainBox(bw, bh, 1.3, shelfColors[Math.floor(Math.random() * shelfColors.length)]);
        b.position.set(x + bw / 2, y + 0.08 + bh / 2, zc);
        b.rotation.z = (Math.random() - 0.5) * 0.1;
        g.add(b);
        x += bw + 0.05;
      }
    }
  });

  // folded-clothes stacks on a couple of shelves
  [[1.36, 0], [4.96, 2]].forEach(([y, ci]) => {
    for (let k = 0; k < 3; k++) {
      const f = plainBox(shW * 0.55, 0.3, NICHE.depth - 0.7, clothesCols[(ci + k) % clothesCols.length]);
      f.position.set(shCx + 0.25, y + 0.2 + k * 0.32, zc);
      f.rotation.y = (Math.random() - 0.5) * 0.08;
      g.add(f);
    }
  });

  // hanging clothes on the right side of the recess
  const hangW = NICHE.x1 - split - 0.3;
  const hangCx = (split + NICHE.x1) / 2;
  const rod = outlined(new THREE.CylinderGeometry(0.08, 0.08, hangW + 0.2, 12), toon('#cfcabc'));
  rod.rotation.z = Math.PI / 2;
  rod.position.set(hangCx, NICHE.y1 - 0.7, zc);
  g.add(rod);
  const nG = 5;
  for (let i = 0; i < nG; i++) {
    const gx = split + 0.25 + (i + 0.5) * (hangW / nG);
    const gh = 3.0 + Math.random() * 1.3;
    const garment = box(hangW / nG - 0.06, gh, 0.9, clothesCols[i % clothesCols.length]);
    garment.position.set(gx, NICHE.y1 - 0.7 - gh / 2, zc + 0.1);
    g.add(garment);
    const top = plainBox(hangW / nG - 0.2, 0.18, 0.7, clothesCols[i % clothesCols.length]);
    top.position.set(gx, NICHE.y1 - 0.8, zc + 0.1);
    g.add(top);
  }
  room.add(g);
})();

// ===========================================================================
//  AMPLIFIER (right side, dark teal with grille)
// ===========================================================================
(function amp() {
  const g = new THREE.Group();
  g.position.set(8.4, 0, 4.6);
  g.rotation.y = -0.32;

  const cab = box(3.4, 4.6, 2.8, '#2c3d44');
  cab.position.y = 2.3; g.add(cab);

  // speaker grille (front face, +x-ish toward camera)
  const grille = plainBox(2.6, 3.0, 0.12, '#0e1416');
  grille.position.set(0, 2.1, 1.45); g.add(grille);
  // grille cloth lines
  for (let i = -3; i <= 3; i++) {
    const l = plainBox(2.5, 0.05, 0.05, '#27343a');
    l.position.set(0, 2.1 + i * 0.4, 1.52); g.add(l);
  }
  // control panel on top
  const panel = plainBox(3.0, 0.2, 0.9, '#1a2429');
  panel.position.set(0, 4.65, -0.8); g.add(panel);
  for (let i = 0; i < 5; i++) {
    const knob = outlined(new THREE.CylinderGeometry(0.13, 0.13, 0.18, 12), toon('#c9c2b0'));
    knob.position.set(-1.0 + i * 0.5, 4.8, -0.8); g.add(knob);
  }
  scene.add(g);
})();

// ===========================================================================
//  TURNTABLE / RECORD PLAYER (right of bed)
// ===========================================================================
(function turntable() {
  const g = new THREE.Group();
  g.position.set(5.4, 0, 5.0);
  g.rotation.y = -0.2;

  const base = box(3.2, 1.6, 2.6, '#cfcabc');
  base.position.y = 0.8; g.add(base);
  const lid = box(3.2, 0.25, 2.6, '#b9b3a3');
  lid.position.y = 1.7; g.add(lid);
  // platter
  const platter = outlined(new THREE.CylinderGeometry(0.9, 0.9, 0.1, 24), toon('#1b1b1b'));
  platter.position.set(0, 1.85, 0); g.add(platter);
  const label = outlined(new THREE.CylinderGeometry(0.3, 0.3, 0.12, 20), toon('#c25a2a'));
  label.position.set(0, 1.87, 0); g.add(label);
  // front vents
  for (let i = 0; i < 4; i++) {
    const v = plainBox(0.5, 0.9, 0.05, '#8f8a7c');
    v.position.set(-1.1 + i * 0.7, 0.8, 1.32); g.add(v);
  }
  scene.add(g);
})();

// ===========================================================================
//  ACOUSTIC GUITAR (lying on floor) + helper builder
// ===========================================================================
// Wood-grain canvas texture (vertical streaks → grain runs along the body).
function woodTex(base, dark, lines = 60) {
  const t = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < lines; i++) {
      const x = Math.random() * w;
      ctx.strokeStyle = dark;
      ctx.globalAlpha = 0.05 + Math.random() * 0.22;
      ctx.lineWidth = 0.6 + Math.random() * 2.2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      // gently wavering vertical grain line
      let cx = x;
      for (let y = 0; y <= h; y += 16) {
        cx += (Math.random() - 0.5) * 3;
        ctx.lineTo(cx, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Tweed / tolex vinyl weave for guitar cases.
function tolexTex(base, dark = 'rgba(35,30,18,0.22)') {
  const t = makeCanvas(128, 128, (ctx, w, h) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = dark; ctx.lineWidth = 1;
    for (let i = -h; i < w + h; i += 5) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke();
    }
    for (let i = -h; i < w + h; i += 5) {
      ctx.beginPath(); ctx.moveTo(i, h); ctx.lineTo(i + h, 0); ctx.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Plush velvet nap for case lining.
function velvetTex(base) {
  const t = makeCanvas(96, 96, (ctx, w, h) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.12)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1 + Math.random() * 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Guitar-case outer silhouette (body + neck pocket).
function guitarCaseOutline(s = 0.78) {
  const nw = 0.42 * s;
  const neckEnd = -7.0 * s;
  const shape = new THREE.Shape();
  shape.moveTo(0, 2.55 * s);
  shape.bezierCurveTo(1.05 * s, 2.62 * s, 1.70 * s, 1.95 * s, 1.68 * s, 1.20 * s);
  shape.bezierCurveTo(1.66 * s, 0.70 * s, 1.15 * s, 0.35 * s, 1.02 * s, -0.05 * s);
  shape.bezierCurveTo(0.92 * s, -0.35 * s, 1.02 * s, -0.85 * s, 1.22 * s, -1.20 * s);
  shape.bezierCurveTo(1.40 * s, -1.55 * s, 1.32 * s, -2.05 * s, 0.95 * s, -2.35 * s);
  shape.bezierCurveTo(0.78 * s, -2.50 * s, 0.62 * s, -2.55 * s, nw, -2.58 * s);
  shape.lineTo(nw, neckEnd);
  shape.lineTo(-nw, neckEnd);
  shape.lineTo(-nw, -2.58 * s);
  shape.bezierCurveTo(-0.62 * s, -2.55 * s, -0.78 * s, -2.50 * s, -0.95 * s, -2.35 * s);
  shape.bezierCurveTo(-1.32 * s, -2.05 * s, -1.40 * s, -1.55 * s, -1.22 * s, -1.20 * s);
  shape.bezierCurveTo(-1.02 * s, -0.85 * s, -0.92 * s, -0.35 * s, -1.02 * s, -0.05 * s);
  shape.bezierCurveTo(-1.15 * s, 0.35 * s, -1.66 * s, 0.70 * s, -1.68 * s, 1.20 * s);
  shape.bezierCurveTo(-1.70 * s, 1.95 * s, -1.05 * s, 2.62 * s, 0, 2.55 * s);
  return shape;
}

function extrudeCaseShell(shape, depth, bevel = 0.045) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 2, curveSegments: 22,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildGuitarCase() {
  const g = new THREE.Group();
  const S = 0.78;
  const zHead = 7.0 * S;
  const zTail = -2.55 * S;
  const zCenter = (zHead + zTail) / 2;
  const xHinge = 1.68 * S; // widest bout — hinge runs along +X edge

  const extTop = toon('#8f8356', { map: tolexTex('#8f8356'), unique: true });
  const extSide = toon('#6f6440', { map: tolexTex('#6f6440', 'rgba(25,22,12,0.28)'), unique: true });
  const plush = toon('#9c2f2f', { map: velvetTex('#9c2f2f'), unique: true });
  const plushHi = toon('#b33a3a', { map: velvetTex('#b33a3a'), unique: true });
  const binding = toon('#3d3420');
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, metalness: 0.88, roughness: 0.38 });
  const rubberMat = toon('#1a1a1a');

  const outline = guitarCaseOutline(S);
  const BOTTOM_H = 0.32;
  const BEVEL = 0.018;
  const LID_H = 0.22;

  const baseG = new THREE.Group();

  // ---- bottom shell (flat on floor) ----
  const bottom = outlined(extrudeCaseShell(outline, BOTTOM_H, BEVEL), [extTop, extSide], 0.04);
  baseG.add(bottom);

  // lift base so the lowest point of the shell sits on y = 0
  const baseBB = new THREE.Box3().setFromObject(bottom);
  const floorY = -baseBB.min.y;
  baseG.position.y = floorY;
  g.add(baseG);

  const RIM = BOTTOM_H + 0.01; // local Y inside baseG

  const rimGeo = extrudeCaseShell(guitarCaseOutline(S * 0.985), 0.05, 0.01);
  const rim = new THREE.Mesh(rimGeo, binding);
  rim.position.y = RIM - 0.02;
  rim.castShadow = true; baseG.add(rim);

  const floorPad = outlined(extrudeCaseShell(guitarCaseOutline(S * 0.93), 0.07, 0.01), plush, 0.03);
  floorPad.position.y = RIM - 0.05;
  baseG.add(floorPad);

  const neckPad = outlined(new THREE.BoxGeometry(0.62 * S, 0.14, 3.8 * S), plushHi, 0.03);
  neckPad.position.set(0, RIM + 0.04, 4.6 * S); baseG.add(neckPad);

  const bodyPad = outlined(new THREE.SphereGeometry(1.1, 14, 10), plushHi, 0.03);
  bodyPad.scale.set(1.35 * S, 0.22, 1.1 * S);
  bodyPad.position.set(0, RIM + 0.06, -0.9 * S); baseG.add(bodyPad);

  const accLid = outlined(new THREE.BoxGeometry(0.9 * S, 0.06, 0.55 * S), plush, 0.02);
  accLid.position.set(0, RIM + 0.02, zHead - 0.45 * S);
  accLid.rotation.x = 0.35; baseG.add(accLid);

  // rubber feet on the underside
  [[zTail + 0.5 * S, -1.1 * S], [zTail + 0.5 * S, 1.1 * S], [zHead - 0.6 * S, 0]].forEach(([z, x]) => {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 10), rubberMat);
    foot.position.set(x, 0.025, z);
    foot.castShadow = true; baseG.add(foot);
  });

  // latches at the head end (opposite the tail hinge)
  [-0.55 * S, 0.55 * S].forEach(x => {
    const latch = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.12), metalMat);
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.06), metalMat);
    clasp.position.y = 0.05;
    latch.add(plate, clasp);
    latch.position.set(x, RIM + 0.04, zHead - 0.12);
    baseG.add(latch);
  });

  // handle on the outer side
  const handle = new THREE.Group();
  const mountL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.08), metalMat);
  const mountR = mountL.clone();
  mountL.position.set(-0.32, 0, 0);
  mountR.position.set(0.32, 0, 0);
  const grip = outlined(new THREE.TorusGeometry(0.28, 0.05, 8, 16, Math.PI), metalMat, 0.02);
  grip.rotation.z = Math.PI / 2;
  grip.position.y = -0.12;
  handle.add(mountL, mountR, grip);
  handle.position.set(xHinge + 0.08, BOTTOM_H * 0.5, 0.8 * S);
  handle.rotation.y = Math.PI / 2;
  baseG.add(handle);

  // hinges along the tail edge
  [-0.55 * S, 0.55 * S].forEach(x => {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.18, 10), metalMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(x, RIM, zTail + 0.04);
    barrel.castShadow = true; baseG.add(barrel);
  });

  // ---- open lid: hinged at the tail, propped open (shows plush interior) ----
  const lidG = new THREE.Group();
  lidG.position.set(0, floorY + RIM, zTail);

  const lidZOff = zTail - zCenter;
  const lidShell = outlined(extrudeCaseShell(outline, LID_H, BEVEL), [extTop, extSide], 0.04);
  lidShell.position.z = lidZOff;
  lidG.add(lidShell);

  const lidPlush = outlined(extrudeCaseShell(guitarCaseOutline(S * 0.93), 0.04, 0.008), plush, 0.025);
  lidPlush.position.set(0, -LID_H + 0.03, lidZOff);
  lidG.add(lidPlush);

  lidG.rotation.x = 1.12;
  g.add(lidG);

  return g;
}

function buildGuitar() {
  const g = new THREE.Group();

  const topMat  = toon('#e7c79a', { map: woodTex('#e3c089', '#b48a4e', 70), unique: true }); // pale spruce soundboard
  const sideMat = toon('#7a4a26', { map: woodTex('#7a4a26', '#3f2412', 48), unique: true }); // rosewood sides
  const neckMat = toon('#6e4524', { map: woodTex('#6e4524', '#3a2310', 40), unique: true });
  const fbMat   = toon('#241712'); // ebony fretboard
  const darkMat = toon('#1c130c');
  const boneMat = toon('#e9e2cf');
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xcfd2d6, metalness: 0.9, roughness: 0.35 });

  // ---- BODY: figure-8 silhouette, extruded with a soft bevel ----
  const shape = new THREE.Shape();
  shape.moveTo(0, 2.55);
  shape.bezierCurveTo(1.05, 2.62, 1.70, 1.95, 1.68, 1.20);   // tail → lower bout
  shape.bezierCurveTo(1.66, 0.70, 1.15, 0.35, 1.02, -0.05);  // lower bout → waist
  shape.bezierCurveTo(0.92, -0.35, 1.02, -0.85, 1.22, -1.20); // waist → upper bout
  shape.bezierCurveTo(1.40, -1.55, 1.32, -2.05, 0.95, -2.35); // upper bout → shoulder
  shape.bezierCurveTo(0.78, -2.50, 0.62, -2.55, 0.45, -2.58); // shoulder → neck join
  shape.lineTo(-0.45, -2.58);
  shape.bezierCurveTo(-0.62, -2.55, -0.78, -2.50, -0.95, -2.35);
  shape.bezierCurveTo(-1.32, -2.05, -1.40, -1.55, -1.22, -1.20);
  shape.bezierCurveTo(-1.02, -0.85, -0.92, -0.35, -1.02, -0.05);
  shape.bezierCurveTo(-1.15, 0.35, -1.66, 0.70, -1.68, 1.20);
  shape.bezierCurveTo(-1.70, 1.95, -1.05, 2.62, 0, 2.55);

  // soundhole cut clean through the soundboard
  const soundholeR = 0.5, soundholeV = -1.05;
  const sh = new THREE.Path();
  sh.absarc(0, soundholeV, soundholeR, 0, Math.PI * 2, true);
  shape.holes.push(sh);

  const bodyGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.42, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08,
    bevelSegments: 3, curveSegments: 24,
  });
  bodyGeo.rotateX(-Math.PI / 2);   // lay flat: soundboard faces +Y, length along Z
  bodyGeo.computeVertexNormals();
  const body = outlined(bodyGeo, [topMat, sideMat], 0.05);
  g.add(body);
  const TOP = 0.5; // approx soundboard surface height in local space

  // dark cavity floor so you can't see through the soundhole
  const cavity = new THREE.Mesh(new THREE.CircleGeometry(soundholeR + 0.02, 24), darkMat);
  cavity.rotation.x = -Math.PI / 2; cavity.position.set(0, TOP - 0.28, -soundholeV);
  g.add(cavity);

  // rosette ring around the soundhole
  const rosette = new THREE.Mesh(new THREE.RingGeometry(soundholeR + 0.02, soundholeR + 0.14, 28), toon('#3a2a18'));
  rosette.rotation.x = -Math.PI / 2; rosette.position.set(0, TOP + 0.005, -soundholeV);
  g.add(rosette);

  // pickguard (dark teardrop beside the soundhole)
  const pick = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24), toon('#241813'));
  pick.scale.set(0.75, 1.25, 1);
  pick.rotation.x = -Math.PI / 2; pick.position.set(0.78, TOP + 0.004, -soundholeV + 0.35);
  g.add(pick);

  // ---- NECK + HEEL ----
  const neck = box(0.52, 0.34, 3.7, '#6e4524');
  neck.userData.mesh.material = neckMat;
  neck.position.set(0, 0.30, 4.15); g.add(neck);
  const heel = box(0.6, 0.5, 0.7, '#5e3a1d');
  heel.position.set(0, 0.22, 2.55); g.add(heel);

  // ---- FRETBOARD ----
  const FB_Z0 = 2.35, FB_Z1 = 5.95, FB_LEN = FB_Z1 - FB_Z0;
  const fb = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.08, FB_LEN), fbMat);
  fb.position.set(0, TOP + 0.02, (FB_Z0 + FB_Z1) / 2);
  fb.castShadow = true; g.add(fb);
  const fbTop = TOP + 0.06;

  // frets + position-marker inlays (equal-temperament spacing from the nut)
  const scaleLen = FB_Z1 + 0.85;
  const markers = { 3: 1, 5: 1, 7: 1, 9: 1 };
  for (let n = 1; n <= 14; n++) {
    const z = FB_Z1 - scaleLen * (1 - Math.pow(2, -n / 12));
    if (z < FB_Z0 + 0.05) break;
    const fret = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.03, 0.035), metalMat);
    fret.position.set(0, fbTop, z); g.add(fret);
    if (markers[n]) {
      const zPrev = FB_Z1 - scaleLen * (1 - Math.pow(2, -(n - 1) / 12));
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.05, 12), boneMat);
      dot.rotation.x = -Math.PI / 2; dot.position.set(0, fbTop + 0.005, (z + zPrev) / 2);
      g.add(dot);
    }
  }

  // nut
  const nut = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.08), boneMat);
  nut.position.set(0, fbTop, FB_Z1 + 0.05); g.add(nut);

  // ---- BRIDGE + pins + saddle (on the lower bout) ----
  const bridgeZ = -0.85;
  const bridge = box(1.05, 0.13, 0.42, '#2a1a10');
  bridge.position.set(0, TOP + 0.06, bridgeZ); g.add(bridge);
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.08, 0.05), boneMat);
  saddle.position.set(0, TOP + 0.14, bridgeZ + 0.12); g.add(saddle);
  for (let i = 0; i < 6; i++) {
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.1, 8), boneMat);
    pin.position.set(-0.37 + i * 0.148, TOP + 0.14, bridgeZ - 0.08); g.add(pin);
  }

  // ---- HEADSTOCK + tuning machines ----
  const headZ = 6.55;
  const head = box(0.78, 0.22, 1.1, '#241712');
  head.position.set(0, TOP - 0.04, headZ);
  head.rotation.x = -0.12; g.add(head);
  for (let s = 0; s < 6; s++) {
    const side = s < 3 ? -1 : 1;
    const zk = headZ - 0.35 + (s % 3) * 0.35;
    // string post
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.18, 8), metalMat);
    post.position.set(side * 0.18, TOP + 0.12, zk); g.add(post);
    // tuner button sticking out the side
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.18, 10), toon('#d9d2c2'));
    btn.rotation.z = Math.PI / 2;
    btn.position.set(side * 0.5, TOP - 0.04, zk); g.add(btn);
  }

  // ---- STRINGS (bronze bass → silver treble) ----
  const stringX = [-0.34, -0.205, -0.07, 0.07, 0.205, 0.34];
  const stringCol = ['#b08d57', '#bd9a64', '#c9a877', '#d7d9dc', '#dde0e3', '#e3e6e9'];
  const sZ0 = bridgeZ + 0.12, sZ1 = FB_Z1 + 0.1, sLen = sZ1 - sZ0;
  stringX.forEach((x, i) => {
    const str = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011 + (i < 3 ? 0.005 : 0), 0.011 + (i < 3 ? 0.005 : 0), sLen, 6),
      new THREE.MeshStandardMaterial({ color: new THREE.Color(stringCol[i]), metalness: 0.85, roughness: 0.3 })
    );
    str.rotation.x = Math.PI / 2;
    str.position.set(x, fbTop + 0.06, (sZ0 + sZ1) / 2);
    g.add(str);
  });

  g.scale.setScalar(0.6);
  return g;
}
(function guitarOnFloor() {
  const g = buildGuitar();
  g.position.set(2.6, 0.1, 6.4);
  g.rotation.set(0, -0.6, 0);
  scene.add(g);
})();

// Guitar case (open hardshell, left side)
(function guitarCase() {
  const g = buildGuitarCase();
  g.position.set(-9.0, 0, 2.5);
  g.rotation.y = 0.5;
  scene.add(g);
})();

// ===========================================================================
//  SMALL CLUTTER  (books, papers, headphones)
// ===========================================================================
const clutter = new THREE.Group();
scene.add(clutter);

function openBook(x, z, ry, c1, c2) {
  const g = new THREE.Group();
  const left = plainBox(1.0, 0.08, 1.4, '#efe9da');
  const right = plainBox(1.0, 0.08, 1.4, '#efe9da');
  left.position.set(-0.52, 0, 0); left.rotation.z = 0.12;
  right.position.set(0.52, 0, 0); right.rotation.z = -0.12;
  // lines
  g.add(left, right);
  g.position.set(x, 0.08, z); g.rotation.y = ry;
  clutter.add(g);
}
openBook(-1.2, 8.2, 0.4);
openBook(1.0, 9.0, -0.3);

function flatPaper(x, z, ry, w, d, tex) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = ry;
  const mat = toon('#ffffff', { map: tex, unique: true });
  const page = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
  page.rotation.x = -Math.PI / 2;
  page.position.y = 0.028;
  page.receiveShadow = true;
  g.add(page);
  const edge = plainBox(w, 0.018, d, '#e8e3d6');
  edge.position.y = 0.009;
  edge.castShadow = false;
  g.add(edge);
  clutter.add(g);
}

// scatter papers around the floor — sheet music, riffs, music & style mags
const floorPapers = [
  { x: -3.5, z: 5.8, tex: texPartiture, w: 0.75, d: 1.0, ry: 0.3 },
  { x: -2.0, z: 7.5, tex: texGuitarRiff, w: 0.8, d: 1.05, ry: -0.5 },
  { x: 0.4, z: 7.8, tex: texMagRolling, w: 0.7, d: 0.95, ry: 1.1 },
  { x: 3.5, z: 8.5, tex: texChordChart, w: 0.65, d: 0.85, ry: 0.8 },
  { x: 5.5, z: 7.0, tex: texMagNME, w: 0.72, d: 0.98, ry: -0.2 },
  { x: -5.5, z: 6.5, tex: texGuitarRiff, w: 0.85, d: 1.1, ry: 2.4 },
  { x: -4.6, z: -2.5, tex: texMagVogue, w: 0.68, d: 0.94, ry: 0.6 },
  { x: 4.5, z: -3.0, tex: texPartiture, w: 0.7, d: 0.92, ry: -1.0 },
  { x: -8.0, z: -1.0, tex: texMagMojo, w: 0.74, d: 1.0, ry: 0.15 },
  { x: 3.2, z: 4.5, tex: texMagDazed, w: 0.66, d: 0.9, ry: -0.7 },
  { x: -1.0, z: 9.5, tex: texMagID, w: 0.64, d: 0.88, ry: 1.6 },
  { x: 6.5, z: 8.0, tex: texChordChart, w: 0.6, d: 0.8, ry: 0.45 },
];
floorPapers.forEach(({ x, z, tex, w, d, ry }) => flatPaper(x, z, ry, w, d, tex));

// headphones (cup + cup + band)
(function headphones() {
  const g = new THREE.Group();
  const c1 = outlined(new THREE.CylinderGeometry(0.4, 0.4, 0.3, 16), toon('#161616'));
  c1.rotation.z = Math.PI / 2; c1.position.set(-0.6, 0.2, 0);
  const c2 = c1.clone(); c2.position.x = 0.6;
  const band = outlined(new THREE.TorusGeometry(0.6, 0.08, 8, 20, Math.PI), toon('#222'));
  band.position.set(0, 0.2, 0);
  g.add(c1, c2, band);
  g.position.set(2.4, 0, 10.2); g.rotation.x = -0.3;
  clutter.add(g);
})();

// a cable snaking on floor (from headphones)
(function cable() {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(2.4, 0.1, 10.2),
    new THREE.Vector3(1.0, 0.1, 10.8),
    new THREE.Vector3(0.2, 0.1, 11.6),
    new THREE.Vector3(-1.2, 0.1, 11.2),
    new THREE.Vector3(-1.8, 0.1, 10.0),
  ]);
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.07, 8), toon('#141414'));
  tube.castShadow = true;
  clutter.add(tube);
})();

// a few crumpled clothes (dark lumps) and misc boxes near corners
function lump(x, z, s, color) {
  const m = outlined(new THREE.IcosahedronGeometry(s, 1), toon(color));
  m.position.set(x, s * 0.55, z);
  m.scale.set(1, 0.55, 1.1);
  clutter.add(m);
}
lump(-9.0, 7.5, 1.1, '#3b3b3b');
lump(-8.0, 9.0, 0.9, '#4a4438');
lump(7.0, -3.0, 1.0, '#2f2f33');
lump(-4.2, 8.6, 0.7, '#5a4a3a');

// open backpack lower-right
(function backpack() {
  const g = new THREE.Group();
  const body = outlined(new THREE.SphereGeometry(1.1, 14, 12), toon('#7a4a22'));
  body.scale.set(1, 1.1, 0.8);
  const flap = box(1.4, 0.5, 1.0, '#5e3818'); flap.position.set(0, 0.9, 0.4); flap.rotation.x = 0.4;
  g.add(body, flap);
  g.position.set(8.6, 1.0, -2.8);
  scene.add(g);
})();

// drumstick / pencils near book
(function sticks() {
  for (let i = 0; i < 2; i++) {
    const s = outlined(new THREE.CylinderGeometry(0.06, 0.05, 1.6, 8), toon('#caa066'));
    s.rotation.z = Math.PI / 2; s.rotation.y = 0.4 + i * 0.3;
    s.position.set(-2.0 + i * 0.2, 0.07, 4.2 + i * 0.3);
    clutter.add(s);
  }
})();

// ===========================================================================
//  UI / LOOP
// ===========================================================================
const ui = {
  spin: document.getElementById('spin'),
  time: document.getElementById('time'),
  iso: document.getElementById('iso'),
};
ui.iso.addEventListener('click', () => {
  camera.position.copy(ISO);
  controls.target.set(0, 2.0, 1);
  controls.update();
});
ui.time.addEventListener('input', () => {
  const t = ui.time.value / 100;          // 0..1
  const ang = (t - 0.5) * Math.PI * 0.9;
  sun.position.set(Math.sin(ang) * 22, 8 + Math.cos(ang) * 18, 10);
  sun.intensity = 0.5 + t * 1.0;
  hemi.intensity = 0.35 + t * 0.4;
  const warm = new THREE.Color('#fff3e0').lerp(new THREE.Color('#ffd2a0'), 1 - t);
  sun.color.copy(warm);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const loaderEl = document.getElementById('loader');
let started = false;
function animate() {
  requestAnimationFrame(animate);
  if (ui.spin.checked) {
    const t = controls.getAzimuthalAngle();
    controls.setAzimuthalAngle(t + 0.0025);
  }
  controls.update();
  renderer.render(scene, camera);
  if (!started) { started = true; loaderEl.classList.add('hide'); }
}
animate();
