import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createTimeOfDaySystem } from './timeOfDay.js';
import { createClockUI } from './clockUI.js';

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
renderer.sortObjects = true;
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

const timeOfDay = createTimeOfDaySystem({ scene, sun, hemi, fill, lerpMs: 320 });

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
  leftX: -ROOM.w / 2 + 0.2,
  frontZ: ROOM.d / 2 - 0.2,
  [WALL_1]: -ROOM.d / 2 + 0.2,
  [WALL_2]: ROOM.w / 2 - 0.2,
};
const WALL_ART_CLEARANCE = 0.07; // keep wall art in the room, not inside the wall
const WALL_GAP = 0.15; // furniture offset from a wall inner face
const room = new THREE.Group();
scene.add(room);

// Wall faces fade between solid and translucent when the camera orbits through them.
const WALL_COLOR = '#aab1ba';
const _wallCam = new THREE.Vector3();
const _wallTgt = new THREE.Vector3();
const WALL_FACES = [];

function createWallFace(anchor, normal) {
  const mat = toon(WALL_COLOR, { transparent: true, opacity: 1, unique: true });
  const face = {
    anchor,
    normal: normal.clone().normalize(),
    plane: anchor.dot(normal),
    mat,
    linkedMats: [],
    meshes: [],
  };
  WALL_FACES.push(face);
  return face;
}

function updateWallFades(dt) {
  _wallCam.copy(camera.position);
  _wallTgt.copy(controls.target);
  const lerpK = 1 - Math.exp(-dt * 0.007);

  for (const face of WALL_FACES) {
    const camSide = _wallCam.dot(face.normal) - face.plane;
    const tgtSide = _wallTgt.dot(face.normal) - face.plane;
    let targetOpacity = 1;

    if (camSide * tgtSide < 0) {
      const exterior = Math.max(0, -camSide);
      targetOpacity = THREE.MathUtils.clamp(1 - exterior * 0.24, 0.1, 0.38);
    }

    face.mat.opacity = THREE.MathUtils.lerp(face.mat.opacity, targetOpacity, lerpK);
    face.mat.transparent = face.mat.opacity < 0.995;
    face.mat.depthWrite = face.mat.opacity > 0.5;
    face.mat.side = face.mat.opacity < 0.92 ? THREE.DoubleSide : THREE.FrontSide;
    for (const mat of face.linkedMats) {
      mat.opacity = face.mat.opacity;
      mat.transparent = face.mat.transparent;
      mat.depthWrite = face.mat.depthWrite;
      mat.side = face.mat.side;
    }
  }
}

function addWallMesh(face, geometry, x, y, z, material = face.mat) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  face.meshes.push(mesh);
  room.add(mesh);
  return mesh;
}

// Floor — subtle laminate planks (toon + canvas grain)
const texFloor = makeCanvas(512, 512, (ctx, w, h) => {
  const plankH = 48;
  for (let row = 0; row < Math.ceil(h / plankH); row++) {
    const y = row * plankH;
    const base = row % 2 === 0 ? '#9a9ea4' : '#94989e';
    ctx.fillStyle = base;
    ctx.fillRect(0, y, w, plankH - 2);
    ctx.strokeStyle = 'rgba(40,38,36,.18)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, y + plankH - 1); ctx.lineTo(w, y + plankH - 1); ctx.stroke();
    for (let px = 0; px < w; px += 3) {
      const n = Math.sin(px * 0.04 + row * 1.7) * 0.5 + 0.5;
      ctx.fillStyle = `rgba(${80 + n * 30 | 0},${74 + n * 24 | 0},${68 + n * 18 | 0},0.06)`;
      ctx.fillRect(px, y + 2, 2, plankH - 6);
    }
    if (row % 3 === 1) {
      ctx.fillStyle = 'rgba(255,255,255,.04)';
      ctx.fillRect(w * 0.35, y + 8, 2, plankH - 16);
    }
  }
});
texFloor.wrapS = texFloor.wrapT = THREE.RepeatWrapping;
texFloor.repeat.set(4, 4);
const floor = new THREE.Mesh(
  new THREE.BoxGeometry(ROOM.w, 0.4, ROOM.d),
  toon('#9ca0a6', { map: texFloor, unique: true }),
);
floor.position.y = -0.2;
floor.receiveShadow = true;
room.add(floor);

// Four walls — back & right were already present; left & front complete the room.
const wallBack = createWallFace(
  new THREE.Vector3(0, ROOM.h / 2, -ROOM.d / 2),
  new THREE.Vector3(0, 0, 1),
);
const wallRightFace = createWallFace(
  new THREE.Vector3(ROOM.w / 2, ROOM.h / 2, 0),
  new THREE.Vector3(-1, 0, 0),
);
const wallLeft = createWallFace(
  new THREE.Vector3(-ROOM.w / 2, ROOM.h / 2, 0),
  new THREE.Vector3(1, 0, 0),
);
const wallFront = createWallFace(
  new THREE.Vector3(0, ROOM.h / 2, ROOM.d / 2),
  new THREE.Vector3(0, 0, -1),
);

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
  addWallMesh(wallBack, new THREE.BoxGeometry(w, h, 0.4), cx, cy, -ROOM.d / 2);
}
wallSeg(NICHE.x0 + ROOM.w / 2, ROOM.h, (-ROOM.w / 2 + NICHE.x0) / 2, ROOM.h / 2); // left of opening
wallSeg(ROOM.w / 2 - NICHE.x1, ROOM.h, (ROOM.w / 2 + NICHE.x1) / 2, ROOM.h / 2);  // right of opening
wallSeg(NICHE.w, ROOM.h - NICHE.y1, NICHE.cx, (ROOM.h + NICHE.y1) / 2);           // above opening
wallSeg(NICHE.w, NICHE.y0, NICHE.cx, NICHE.y0 / 2);                               // below opening

// Recess shell (back panel + four returns) — fades with the back wall.
(function nicheShell() {
  const zc = (NICHE.front + NICHE.back) / 2;
  const nicheMat = toon('#969da6', { transparent: true, opacity: 1, unique: true });
  wallBack.linkedMats.push(nicheMat);
  addWallMesh(wallBack, new THREE.BoxGeometry(NICHE.w, NICHE.h, 0.2), NICHE.cx, NICHE.cy, NICHE.back, nicheMat);
  const vGeo = new THREE.BoxGeometry(0.2, NICHE.h, NICHE.depth);
  addWallMesh(wallBack, vGeo, NICHE.x0, NICHE.cy, zc);
  addWallMesh(wallBack, vGeo, NICHE.x1, NICHE.cy, zc);
  const hGeo = new THREE.BoxGeometry(NICHE.w, 0.2, NICHE.depth);
  addWallMesh(wallBack, hGeo, NICHE.cx, NICHE.y1, zc);
  addWallMesh(wallBack, hGeo, NICHE.cx, NICHE.y0, zc);
})();

addWallMesh(wallRightFace, new THREE.BoxGeometry(0.4, ROOM.h, ROOM.d), ROOM.w / 2, ROOM.h / 2, 0);
addWallMesh(wallLeft, new THREE.BoxGeometry(0.4, ROOM.h, ROOM.d), -ROOM.w / 2, ROOM.h / 2, 0);
addWallMesh(wallFront, new THREE.BoxGeometry(ROOM.w, ROOM.h, 0.4), 0, ROOM.h / 2, ROOM.d / 2);

// Baseboards
function baseboard(w, d, x, z, ry = 0) {
  const b = plainBox(w, 0.5, d, '#6d7078');
  b.position.set(x, 0.25, z);
  b.rotation.y = ry;
  room.add(b);
}
baseboard(ROOM.w, 0.18, 0, -ROOM.d / 2 + 0.3);
baseboard(0.18, ROOM.d, ROOM.w / 2 - 0.3, 0);
baseboard(0.18, ROOM.d, -ROOM.w / 2 + 0.3, 0);
baseboard(ROOM.w, 0.18, 0, ROOM.d / 2 - 0.3);

updateWallFades(16);

// ===========================================================================
//  CANVAS TEXTURE FACTORY (posters / rug / book covers)
// ===========================================================================

// "The Sisters of Mercy" poster — readable gothic typography
const texSisters = makeCanvas(400, 560, (ctx, w, h) => {
  ctx.fillStyle = '#0a0a0c'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#8a1a1e'; ctx.lineWidth = 3; ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.fillStyle = '#c41e24';
  ctx.textAlign = 'center';
  ctx.font = 'bold 52px "Times New Roman", Georgia, serif';
  ctx.fillText('THE', w / 2, 108);
  ctx.font = 'bold 64px "Times New Roman", Georgia, serif';
  ctx.fillText('SISTERS', w / 2, 195);
  ctx.font = 'bold 48px "Times New Roman", Georgia, serif';
  ctx.fillText('OF', w / 2, 268);
  ctx.font = 'bold 72px "Times New Roman", Georgia, serif';
  ctx.fillText('MERCY', w / 2, 365);
  ctx.fillStyle = '#6a1014'; ctx.font = '18px Georgia, serif';
  ctx.fillText('FIRST AND LAST AND ALWAYS', w / 2, h - 48);
});
const texJarFlies = makeCanvas(600, 800, (ctx, w, h) => {
  // Album-style still life: muted sepia photo, jar on debris (Jar of Flies).
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.55);
  sky.addColorStop(0, '#d4cec4');
  sky.addColorStop(1, '#a8a090');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  const ground = ctx.createLinearGradient(0, h * 0.45, 0, h);
  ground.addColorStop(0, '#8a7e6e');
  ground.addColorStop(1, '#5c5248');
  ctx.fillStyle = ground;
  ctx.fillRect(0, h * 0.48, w, h * 0.52);

  for (let i = 0; i < 18; i++) {
    ctx.strokeStyle = `rgba(45,38,28,${0.25 + Math.random() * 0.35})`;
    ctx.lineWidth = 1.5 + Math.random() * 3;
    ctx.beginPath();
    const x = 40 + Math.random() * (w - 80);
    const y = h * 0.55 + Math.random() * h * 0.35;
    ctx.moveTo(x, y);
    ctx.lineTo(x + (Math.random() - 0.5) * 90, y + (Math.random() - 0.5) * 40);
    ctx.stroke();
  }
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = `rgba(55,48,32,${0.35 + Math.random() * 0.4})`;
    ctx.beginPath();
    ctx.ellipse(60 + Math.random() * (w - 120), h * 0.62 + Math.random() * h * 0.28, 8 + Math.random() * 14, 4 + Math.random() * 6, Math.random(), 0, Math.PI * 2);
    ctx.fill();
  }

  const jx = w * 0.5;
  const jy = h * 0.52;
  ctx.fillStyle = 'rgba(70,62,48,0.5)';
  ctx.beginPath();
  ctx.ellipse(jx, jy + 95, 95, 28, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(180,175,160,0.35)';
  ctx.beginPath();
  ctx.ellipse(jx, jy - 55, 72, 22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(200,195,180,0.25)';
  ctx.fillRect(jx - 58, jy - 75, 116, 18);

  const jarGrad = ctx.createLinearGradient(jx - 70, jy - 80, jx + 70, jy + 100);
  jarGrad.addColorStop(0, 'rgba(220,215,200,0.55)');
  jarGrad.addColorStop(0.45, 'rgba(160,155,140,0.35)');
  jarGrad.addColorStop(1, 'rgba(120,115,100,0.45)');
  ctx.fillStyle = jarGrad;
  ctx.beginPath();
  ctx.moveTo(jx - 68, jy - 70);
  ctx.lineTo(jx - 75, jy + 85);
  ctx.quadraticCurveTo(jx, jy + 105, jx + 75, jy + 85);
  ctx.lineTo(jx + 68, jy - 70);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(90,85,75,0.6)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(jx - 25, jy - 10, 35, -0.8, 0.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(jx + 30, jy + 30, 22, 0.5, 2.2);
  ctx.stroke();

  ctx.fillStyle = '#1a1610';
  for (let i = 0; i < 28; i++) {
    const fx = jx + (Math.random() - 0.5) * 100;
    const fy = jy + (Math.random() - 0.5) * 120;
    if (Math.hypot(fx - jx, fy - jy) < 65) {
      ctx.beginPath();
      ctx.ellipse(fx, fy, 2 + Math.random() * 3, 1.5 + Math.random() * 2, Math.random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#2a2218';
  ctx.beginPath();
  ctx.ellipse(jx + 15, jy + 20, 8, 5, 0.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(80,60,40,0.12)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,240,200,0.08)';
  ctx.fillRect(0, 0, w, h * 0.4);

  ctx.fillStyle = '#2a2420';
  ctx.textAlign = 'center';
  ctx.font = '22px Georgia, serif';
  ctx.fillText('alice in chains', w / 2, h - 78);
  ctx.font = 'italic 42px Georgia, serif';
  ctx.fillText('Jar of Flies', w / 2, h - 32);
});

const texCreep = makeCanvas(600, 800, (ctx, w, h) => {
  // Creep single art: underwater swimmer, deep blue, dreamlike haze.
  const water = ctx.createLinearGradient(0, 0, 0, h);
  water.addColorStop(0, '#4a8ab0');
  water.addColorStop(0.35, '#2a6088');
  water.addColorStop(0.7, '#1a4060');
  water.addColorStop(1, '#0c2840');
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 9; i++) {
    const x = w * 0.15 + i * w * 0.09;
    const ray = ctx.createLinearGradient(x, 0, x + 40, h);
    ray.addColorStop(0, 'rgba(255,255,255,0.18)');
    ray.addColorStop(0.5, 'rgba(200,230,255,0.06)');
    ray.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 55 + i * 8, 0);
    ctx.lineTo(x + 25, h);
    ctx.lineTo(x - 30, h);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  for (let i = 0; i < 80; i++) {
    ctx.beginPath();
    ctx.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 0, Math.PI * 2);
    ctx.fill();
  }

  const sx = w * 0.52;
  const sy = h * 0.48;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(-0.15);
  ctx.fillStyle = 'rgba(230,235,240,0.92)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 38, 52, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(210,218,225,0.88)';
  ctx.beginPath();
  ctx.ellipse(-55, 8, 18, 12, -0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(55, 8, 18, 12, 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(200,208,218,0.85)';
  ctx.fillRect(-22, 45, 44, 75);
  ctx.beginPath();
  ctx.moveTo(-22, 120);
  ctx.lineTo(-8, 165);
  ctx.lineTo(8, 165);
  ctx.lineTo(22, 120);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-22, 55);
  ctx.lineTo(-75, 25);
  ctx.lineTo(-70, 12);
  ctx.lineTo(-18, 48);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(22, 55);
  ctx.lineTo(78, 30);
  ctx.lineTo(72, 18);
  ctx.lineTo(18, 48);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const haze = ctx.createRadialGradient(sx, sy, 40, sx, sy, 280);
  haze.addColorStop(0, 'rgba(100,160,200,0.15)');
  haze.addColorStop(1, 'rgba(10,30,50,0.45)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.textAlign = 'center';
  ctx.font = 'bold 20px Arial, sans-serif';
  ctx.fillText('STONE TEMPLE PILOTS', w / 2, 52);
  ctx.font = 'bold 88px "Arial Black", Impact, sans-serif';
  ctx.fillText('Creep', w / 2, h - 68);
  ctx.font = '16px Arial, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillText('unplugged session', w / 2, h - 38);
});

const texUnpluggedShow = makeCanvas(600, 800, (ctx, w, h) => {
  // Gig poster announcing an acoustic unplugged night.
  ctx.fillStyle = '#12100e';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1e1a16';
  ctx.fillRect(24, 24, w - 48, h - 48);
  ctx.strokeStyle = '#c8a040';
  ctx.lineWidth = 4;
  ctx.strokeRect(30, 30, w - 60, h - 60);

  ctx.fillStyle = '#f0e8d0';
  ctx.textAlign = 'center';
  ctx.font = 'bold 28px Impact, sans-serif';
  ctx.fillText('PRESENTS', w / 2, 78);
  ctx.font = 'bold 72px Impact, "Arial Black", sans-serif';
  ctx.fillText('UNPLUGGED', w / 2, 155);
  ctx.fillStyle = '#c8a040';
  ctx.font = 'bold 34px Impact, sans-serif';
  ctx.fillText('LIVE & ACOUSTIC', w / 2, 200);

  ctx.strokeStyle = 'rgba(240,232,208,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(80, 228);
  ctx.lineTo(w - 80, 228);
  ctx.stroke();

  ctx.fillStyle = '#e8e0c8';
  ctx.font = 'bold 38px Georgia, serif';
  ctx.fillText('ONE NIGHT ONLY', w / 2, 280);
  ctx.font = '26px Georgia, serif';
  ctx.fillText('FRIDAY  •  DOORS 8 PM', w / 2, 330);

  ctx.fillStyle = 'rgba(200,160,80,0.2)';
  ctx.beginPath();
  ctx.arc(w / 2, h * 0.52, 110, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#c8a040';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.strokeStyle = '#d8ccb0';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(w / 2 - 30, h * 0.5, 38, 0.4, Math.PI - 0.4);
  ctx.stroke();
  ctx.fillStyle = '#2a2420';
  ctx.fillRect(w / 2 - 8, h * 0.5 - 55, 16, 95);
  ctx.beginPath();
  ctx.arc(w / 2, h * 0.5 + 42, 14, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f0e8d0';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText('PARAMOUNT THEATRE', w / 2, h - 118);
  ctx.font = '22px sans-serif';
  ctx.fillStyle = '#c8a040';
  ctx.fillText('SEATTLE, WA', w / 2, h - 82);
  ctx.fillStyle = 'rgba(240,232,208,0.7)';
  ctx.font = '18px sans-serif';
  ctx.fillText('TICKETS AT THE DOOR  •  ALL AGES', w / 2, h - 48);
});

// Target / bullseye poster
const texTarget = makeCanvas(360, 470, (ctx, w, h) => {
  ctx.fillStyle = '#e8e2d4'; ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2 - 10);
  const rings = ['#c41e24', '#f0ece4', '#1a1a1e', '#f0ece4', '#c41e24'];
  const radii = [130, 105, 80, 55, 28];
  rings.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(0, 0, radii[i], 0, Math.PI * 2); ctx.fill();
  });
  ctx.fillStyle = '#1a1a1e';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = 'bold 36px Impact, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('TARGET', w / 2, h - 36);
});

// Beetle / abstract art poster
const texBeetle = makeCanvas(360, 470, (ctx, w, h) => {
  ctx.fillStyle = '#2a3d32'; ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  ctx.fillStyle = '#1a2820';
  ctx.beginPath(); ctx.ellipse(0, 10, 72, 110, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#0f1814';
  ctx.beginPath(); ctx.ellipse(0, -55, 38, 42, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#4a6a52'; ctx.lineWidth = 3;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 28, -20); ctx.quadraticCurveTo(i * 90, -60, i * 110, -100);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i * 28, 20); ctx.quadraticCurveTo(i * 85, 70, i * 95, 120);
    ctx.stroke();
  }
  ctx.fillStyle = '#c8a040';
  ctx.beginPath(); ctx.arc(-14, -58, 6, 0, Math.PI * 2); ctx.arc(14, -58, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(200,180,120,.25)';
  for (let i = 0; i < 5; i++) {
    ctx.beginPath(); ctx.ellipse(0, -30 + i * 28, 55 - i * 6, 12, 0, 0, Math.PI * 2); ctx.fill();
  }
});

// Swirl / spiral poster — sharper concentric strokes
const texSwirl = makeCanvas(480, 420, (ctx, w, h) => {
  ctx.fillStyle = '#6f7d78'; ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2);
  for (let pass = 0; pass < 2; pass++) {
    ctx.strokeStyle = pass === 0 ? '#1a2e28' : '#0a1410';
    ctx.lineWidth = pass === 0 ? 16 : 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    let r = 6, a = 0;
    ctx.moveTo(0, 0);
    for (let i = 0; i < 280; i++) { a += 0.28; r += 0.85; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.stroke();
  }
  ctx.fillStyle = '#8a9892';
  ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
});

// Comic / band poster removed — replaced by target poster

// Sunburst / starburst rug with fringe border
const texRug = makeCanvas(640, 480, (ctx, w, h) => {
  ctx.fillStyle = '#2e3844'; ctx.fillRect(0, 0, w, h);
  const bands = ['#6b3018', '#a85a28', '#3a4654', '#8a8070', '#c87830'];
  bands.forEach((col, i) => {
    ctx.strokeStyle = col; ctx.lineWidth = 10;
    ctx.strokeRect(10 + i * 12, 10 + i * 12, w - 20 - i * 24, h - 20 - i * 24);
  });
  ctx.save();
  ctx.translate(w / 2, h / 2);
  const rays = 24;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    ctx.fillStyle = i % 2 === 0 ? '#d07028' : '#e8a048';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a - 0.06) * 120, Math.sin(a - 0.06) * 90);
    ctx.lineTo(Math.cos(a + 0.06) * 120, Math.sin(a + 0.06) * 90);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#c06020';
  ctx.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rad = i % 2 === 0 ? 55 : 28;
    const px = Math.cos(a) * rad, py = Math.sin(a) * rad * 0.75;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f0c878';
  ctx.beginPath(); ctx.ellipse(0, 0, 22, 16, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2e3844';
  ctx.beginPath(); ctx.ellipse(0, 0, 8, 6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // fringe tassels
  ctx.fillStyle = '#a06028';
  const fringeStep = 14;
  for (let x = 20; x < w - 20; x += fringeStep) {
    ctx.fillRect(x, h - 18, 3, 10);
    ctx.fillRect(x, 8, 3, 10);
  }
  for (let y = 20; y < h - 20; y += fringeStep) {
    ctx.fillRect(8, y, 10, 3);
    ctx.fillRect(w - 18, y, 10, 3);
  }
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

// ---------- Media shelf textures (vinyl sleeves, jewel cases, disc surfaces) ----------
function kraftPaperTex(seed = 1) {
  const rnd = seededRng(seed);
  return makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#b8a88a';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const x = rnd() * w, y = rnd() * h;
      ctx.fillStyle = `rgba(${90 + rnd() * 40 | 0},${72 + rnd() * 30 | 0},${48 + rnd() * 24 | 0},${0.04 + rnd() * 0.08})`;
      ctx.fillRect(x, y, 1 + rnd() * 2, 1 + rnd() * 3);
    }
    for (let y = 0; y < h; y += 3) {
      ctx.strokeStyle = `rgba(60,48,32,${0.03 + rnd() * 0.04})`;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y + rnd() * 2); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    ctx.fillRect(0, 0, w, 6); ctx.fillRect(0, h - 8, w, 8);
  });
}

function albumSleeveTex(seed, title, palette) {
  const rnd = seededRng(seed);
  const [c1, c2, c3] = palette;
  return makeCanvas(300, 300, (ctx, w, h) => {
    const grd = ctx.createLinearGradient(0, 0, w, h);
    grd.addColorStop(0, c1); grd.addColorStop(0.55, c2); grd.addColorStop(1, c3);
    ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = `rgba(255,255,255,${0.08 + rnd() * 0.12})`;
      ctx.lineWidth = 8 + rnd() * 18;
      ctx.beginPath();
      ctx.moveTo(rnd() * w, rnd() * h);
      ctx.bezierCurveTo(rnd() * w, rnd() * h, rnd() * w, rnd() * h, rnd() * w, rnd() * h);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    ctx.fillRect(0, h - 42, w, 42);
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.font = 'bold 22px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText(title, 16, h - 14);
    ctx.fillStyle = 'rgba(0,0,0,.1)'; ctx.fillRect(0, 0, 8, h);
    ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(w - 10, 0, 10, h);
  });
}

function cdDiscTex(seed = 1) {
  const rnd = seededRng(seed);
  return makeCanvas(256, 256, (ctx, w, h) => {
    const cx = w / 2, cy = h / 2, r = w * 0.48;
    for (let a = 0; a < Math.PI * 2; a += 0.02) {
      const hue = (a * 57 + seed * 13) % 360;
      const x1 = cx + Math.cos(a) * r, y1 = cy + Math.sin(a) * r;
      const x2 = cx + Math.cos(a + 0.02) * r, y2 = cy + Math.sin(a + 0.02) * r;
      ctx.strokeStyle = `hsla(${hue}, 55%, ${58 + rnd() * 12}%, 0.55)`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    const base = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
    base.addColorStop(0, '#d8dce4'); base.addColorStop(0.7, '#a8b0bc'); base.addColorStop(1, '#88909c');
    ctx.fillStyle = base; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 40; i++) {
      const ang = rnd() * Math.PI * 2, rad = rnd() * r * 0.9;
      ctx.strokeStyle = `rgba(255,255,255,${0.08 + rnd() * 0.15})`;
      ctx.lineWidth = 0.5 + rnd();
      ctx.beginPath();
      ctx.arc(cx, cy, rad, ang, ang + 0.4 + rnd());
      ctx.stroke();
    }
    ctx.fillStyle = '#1a1c22';
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.12, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.beginPath(); ctx.arc(cx - r * 0.08, cy - r * 0.08, r * 0.22, 0, Math.PI * 2); ctx.fill();
  });
}

function jewelCaseTex(seed = 1) {
  const rnd = seededRng(seed);
  return makeCanvas(128, 128, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(220,228,238,0.35)';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 30; i++) {
      ctx.strokeStyle = `rgba(255,255,255,${0.12 + rnd() * 0.2})`;
      ctx.lineWidth = 0.6;
      const x = rnd() * w, y = rnd() * h;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + rnd() * 40 - 20, y + rnd() * 8); ctx.stroke();
    }
    const grd = ctx.createLinearGradient(0, 0, w, h);
    grd.addColorStop(0, 'rgba(255,255,255,0.22)');
    grd.addColorStop(0.45, 'rgba(180,200,230,0.08)');
    grd.addColorStop(1, 'rgba(255,255,255,0.18)');
    ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h);
  });
}

function cdInsertTex(seed, title, color) {
  const rnd = seededRng(seed);
  return makeCanvas(140, 140, (ctx, w, h) => {
    ctx.fillStyle = color; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.fillRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(title, 14, h / 2);
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = `rgba(255,255,255,${rnd() * 0.08})`;
      ctx.fillRect(rnd() * w, rnd() * h, 1, 1);
    }
  });
}

function mapMat(tex, opts = {}) {
  const t = tex;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: t,
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.04,
    transparent: !!opts.transparent,
    opacity: opts.opacity ?? 1,
  });
}

// generic book cover with spine title bands
function bookCover(c1, c2, title = '') {
  return makeCanvas(96, 128, (ctx, w, h) => {
    ctx.fillStyle = c1; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = c2; ctx.fillRect(0, 6, w, 8);
    ctx.fillRect(0, h - 24, w, 6);
    ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.fillRect(0, 0, 6, h);
    ctx.fillStyle = 'rgba(255,255,255,.45)';
    for (let i = 0; i < 5; i++) ctx.fillRect(12, 28 + i * 14, w - 22, 3);
    if (title) {
      ctx.save();
      ctx.translate(10, h - 8); ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.font = 'bold 9px sans-serif';
      ctx.fillText(title.slice(0, 14), 0, 0);
      ctx.restore();
    }
  });
}

const texPolaroid = makeCanvas(128, 148, (ctx, w, h) => {
  ctx.fillStyle = '#f5f0e6'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#3a4858';
  ctx.fillRect(10, 10, w - 20, h - 38);
  ctx.fillStyle = '#6a8098';
  ctx.beginPath(); ctx.arc(w / 2, h / 2 - 8, 22, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#88a0b8';
  ctx.fillRect(w / 2 - 18, h / 2 - 20, 36, 24);
});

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
  const frameMat = toon('#2a2420');
  const frameT = 0.12;
  const frameW = w + frameT * 2;
  const frameH = h + frameT * 2;
  // thin wood frame — four strips
  const strips = [
    [frameW, frameT, 0, h / 2 + frameT / 2],
    [frameW, frameT, 0, -h / 2 - frameT / 2],
    [frameT, frameH, -w / 2 - frameT / 2, 0],
    [frameT, frameH, w / 2 + frameT / 2, 0],
  ];
  strips.forEach(([fw, fh, fx, fy]) => {
    const f = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, 0.08), frameMat);
    f.position.set(fx, fy, -0.02);
    g.add(f);
  });
  const paperMat = toon('#ffffff', { map: tex, unique: true });
  paperMat.polygonOffset = true;
  paperMat.polygonOffsetFactor = -1;
  paperMat.polygonOffsetUnits = -4;
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(w, h), paperMat);
  paper.renderOrder = 2;
  g.add(paper);
  const backMat = new THREE.MeshBasicMaterial({
    color: 0x14110f, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
  });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(frameW + 0.05, frameH + 0.05), backMat);
  back.position.z = -0.04;
  back.renderOrder = 1;
  g.add(back);

  const inset = WALL_ART_CLEARANCE + 0.02;
  if (wall === WALL_1) { g.position.set(pos.x, pos.y, WALL_INNER[WALL_1] + inset); }
  else if (wall === WALL_2) { g.position.set(WALL_INNER[WALL_2] - inset, pos.y, pos.x); g.rotation.y = -Math.PI / 2; }
  else if (wall === 'left') { g.position.set(WALL_INNER.leftX + inset, pos.y, pos.x); g.rotation.y = Math.PI / 2; }
  if (pos.rot) g.rotation.z = pos.rot;
  room.add(g);
  return g;
}

poster(texTarget, 2.6, 3.6, { x: -3.9, y: 6.4 }, WALL_1);
poster(texSwirl, 3.6, 3.2, { x: 0.2, y: 6.6, rot: 0.05 }, WALL_1);
poster(texBeetle, 2.8, 3.7, { x: 4.6, y: 6.3, rot: -0.04 }, WALL_1);
poster(texSisters, 3.2, 4.6, { x: -2.5, y: 6.0 }, WALL_2);
// Left wall, between wardrobe/closet area and amplifier: grunge-inspired posters.
poster(texJarFlies, 2.9, 3.9, { x: -6.7, y: 6.0, rot: -0.02 }, 'left');
poster(texCreep, 2.8, 3.8, { x: -3.5, y: 6.2, rot: 0.03 }, 'left');
poster(texUnpluggedShow, 2.6, 3.6, { x: -0.7, y: 6.1, rot: -0.01 }, 'left');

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
  const rugG = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(8.5, 6, 12, 8),
    toon('#ffffff', { map: texRug, unique: true }),
  );
  m.rotation.x = -Math.PI / 2;
  m.receiveShadow = true;
  // slight conform to floor — bow center down at edges
  const pos = m.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const d = Math.hypot(x / 4.25, z / 3);
    pos.setY(i, -d * d * 0.018);
  }
  pos.needsUpdate = true;
  m.geometry.computeVertexNormals();
  rugG.add(m);
  rugG.position.set(-6.5, 0.025, 4.2);
  rugG.rotation.z = 0.12;
  room.add(rugG);
})();

// Soft cotton blanket — off-white with pale blue stripes and cloudy nap.
function softBlanketTex(stripe = '#b4d0e4', base = '#f0ede6') {
  const t = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) {
      const g = 228 + Math.random() * 28;
      ctx.fillStyle = `rgba(${g},${g - 1},${g - 5},${0.06 + Math.random() * 0.14})`;
      const r = 2 + Math.random() * 10;
      ctx.beginPath();
      ctx.arc(Math.random() * w, Math.random() * h, r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let y = 0; y < h; y += 3) {
      ctx.fillStyle = `rgba(0,0,0,${y % 6 ? 0.018 : 0.028})`;
      ctx.fillRect(0, y, w, 1);
    }
    const stripeW = 20;
    for (let x = 0; x < w + stripeW; x += stripeW * 2) {
      ctx.fillStyle = stripe;
      ctx.globalAlpha = 0.28 + Math.random() * 0.18;
      ctx.fillRect(x, 0, stripeW * 0.65, h);
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < 500; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.04)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1 + Math.random() * 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2.4, 1.8);
  return t;
}

function pillowTex(base = '#ebe8e0') {
  const t = makeCanvas(128, 128, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 600; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.05)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1 + Math.random() * 2);
    }
    for (let y = 10; y < h; y += 18) {
      for (let x = 10; x < w; x += 18) {
        ctx.fillStyle = 'rgba(0,0,0,0.035)';
        ctx.beginPath();
        ctx.arc(x, y, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Woven cotton — fitted sheet / pillowcase nap.
function fittedSheetTex(base = '#4a5230', thread = '#5a6438') {
  const rnd = seededRng(418);
  const t = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const warp = (x + y * 3) % 5 === 0;
        const weft = (x * 2 - y) % 5 === 0;
        if (warp || weft) {
          ctx.fillStyle = warp && weft ? thread : (warp ? '#556030' : '#4e5828');
          ctx.globalAlpha = 0.1 + rnd() * 0.1;
          ctx.fillRect(x, y, 2, 2);
        }
      }
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < 10; i++) {
      ctx.strokeStyle = `rgba(30,28,22,${0.025 + rnd() * 0.035})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      let px = rnd() * w, py = rnd() * h;
      ctx.moveTo(px, py);
      for (let j = 0; j < 5; j++) {
        px += (rnd() - 0.5) * 36;
        py += (rnd() - 0.5) * 28;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)';
      ctx.fillRect(rnd() * w, rnd() * h, 1, 1 + rnd() * 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3.2, 2.4);
  return t;
}

function linenFoldNoise(x, z, seed = 1) {
  return (
    Math.sin(x * 0.82 + z * 0.38 + seed * 1.7) * 0.052 +
    Math.sin(x * 1.85 - z * 1.25 + seed * 2.3) * 0.026 +
    Math.sin(x * 3.1 + z * 2.6 + seed) * 0.013 +
    Math.cos(x * 0.42 - z * 0.58 + seed * 0.5) * 0.034
  );
}

function buildDrapedLinen(w, d, segX, segZ, heightFn, color, matOpts = {}, outline = 0.024) {
  const geo = new THREE.PlaneGeometry(w, d, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, heightFn(x, z));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return outlined(geo, toon(color, matOpts), outline);
}

function buildWorldDrapedLinen(cx, cz, w, d, segX, segZ, worldHeightFn, color, matOpts, outline, rotZ = 0, rotY = 0) {
  const geo = new THREE.PlaneGeometry(w, d, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const cosZ = Math.cos(rotZ), sinZ = Math.sin(rotZ);
  const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), lz = pos.getZ(i);
    let rx = lx * cosY - lz * sinY;
    let rz = lx * sinY + lz * cosY;
    const wx = cx + rx * cosZ - rz * sinZ;
    const wz = cz + rx * sinZ + rz * cosZ;
    pos.setX(i, wx);
    pos.setY(i, worldHeightFn(wx, wz, lx, lz));
    pos.setZ(i, wz);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return outlined(geo, toon(color, matOpts), outline);
}

// ===========================================================================
//  BED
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
    WALL_INNER[WALL_2] - WALL_GAP - bedLen / 2 - 0.12,
    frameH / 2 - frameY,
    bedZ,
  );
  g.rotation.y = Math.PI;

  // mattress base / frame
  const frame = box(8.4, 1.1, 5.4, '#5a3322');
  frame.position.y = 1.0;
  g.add(frame);

  const MATTRESS_TOP = 1.725;
  const MATT_HW = 4.1;
  const MATT_HD = 2.6;

  function mattressTop(x, z) {
    const nx = x / MATT_HW, nz = z / MATT_HD;
    if (Math.abs(nx) > 1.08 || Math.abs(nz) > 1.08) return MATTRESS_TOP - 0.1;
    const dome = (1 - nx * nx) * (1 - nz * nz) * 0.035;
    return MATTRESS_TOP + dome;
  }

  const PILLOWS = [
    { cx: -3.0, cz: 0.15, hw: 1.05, hd: 1.65, base: 1.88, peak: 2.48 },
    { cx: -3.12, cz: -0.32, hw: 0.95, hd: 1.55, base: 2.05, peak: 2.66 },
  ];

  function pillowSurface(x, z) {
    let h = -Infinity;
    for (const p of PILLOWS) {
      const dx = (x - p.cx) / p.hw;
      const dz = (z - p.cz) / p.hd;
      const d2 = dx * dx + dz * dz;
      if (d2 < 1) {
        const cap = Math.sqrt(1 - d2);
        h = Math.max(h, p.base + (p.peak - p.base) * cap);
      }
    }
    return h;
  }

  function bedSurface(x, z) {
    return Math.max(mattressTop(x, z), pillowSurface(x, z));
  }

  // mattress volume (mostly hidden under the fitted sheet)
  const mattress = box(8.2, 0.35, 5.2, '#3d4428');
  mattress.position.y = 1.55;
  g.add(mattress);

  // fitted sheet — woven texture, tucks at edges, follows mattress dome
  const sheetOpts = { map: fittedSheetTex(), unique: true };
  const fitted = buildDrapedLinen(8.3, 5.28, 32, 24, (x, z) => {
    let y = mattressTop(x, z) + 0.018;
    y += linenFoldNoise(x, z, 0.4) * 0.014;
    const ex = Math.abs(x) / 4.15, ez = Math.abs(z) / 2.64;
    const edge = Math.max(ex, ez);
    if (edge > 0.9) y -= (edge - 0.9) * 0.42;
    return y;
  }, '#4a5230', sheetOpts, 0.018);
  g.add(fitted);

  // soft rumpled blanket — draped layers that conform to mattress + pillows
  const blanketOpts = { map: softBlanketTex(), unique: true };
  const blanketHiOpts = { map: softBlanketTex('#c8dce8', '#f5f3ed'), unique: true };
  const blanketLoOpts = { map: softBlanketTex('#a8c4dc', '#e8e5de'), unique: true };
  const bedding = new THREE.Group();

  function blanketLayer(cx, cz, w, d, yLift, foldSeed, foldAmp, color, opts, rotZ = 0, rotY = 0) {
    return buildWorldDrapedLinen(
      cx, cz, w, d, 24, 18,
      (wx, wz, lx, lz) => {
        const ex = Math.abs(lx) / (w * 0.5);
        const ez = Math.abs(lz) / (d * 0.5);
        const edge = THREE.MathUtils.smoothstep(1.05, 0.5, Math.max(ex, ez));
        return bedSurface(wx, wz) + yLift + linenFoldNoise(wx, wz, foldSeed) * foldAmp * edge;
      },
      color, opts, 0.02, rotZ, rotY,
    );
  }

  bedding.add(blanketLayer(0.25, 0.12, 7.5, 4.5, 0.05, 1.1, 0.09, '#f0ede6', blanketOpts));
  bedding.add(blanketLayer(-2.0, 0.02, 3.8, 4.1, 0.11, 2.4, 0.1, '#f5f3ed', blanketHiOpts, 0.09));
  bedding.add(blanketLayer(2.3, 0.22, 2.8, 3.7, 0.09, 3.2, 0.085, '#ebe8e0', blanketLoOpts, -0.05));
  bedding.add(blanketLayer(1.6, 0.45, 5.0, 3.3, 0.16, 4.5, 0.11, '#f2f0ea', blanketHiOpts, -0.16, 0.12));
  bedding.add(blanketLayer(2.8, 0.65, 2.4, 2.6, 0.22, 5.8, 0.095, '#f5f3ed', blanketOpts, -0.22, 0.18));
  bedding.add(blanketLayer(-0.4, -0.15, 1.6, 2.0, 0.13, 6.6, 0.08, '#eceae3', blanketLoOpts, 0.1, 0.04));
  g.add(bedding);

  // soft puffy pillows — volume + draped pillowcase that follows the puff
  const pillowOpts = { map: pillowTex(), unique: true };
  const pillowHiOpts = { map: pillowTex('#f2efe8'), unique: true };

  function pillowCase(cx, cz, w, d, hw, hd, base, peak, color, opts, rotZ = 0, rotY = 0) {
    return buildWorldDrapedLinen(cx, cz, w, d, 18, 14, (wx, wz, lx, lz) => {
      const ex = Math.abs(lx) / (w * 0.48), ez = Math.abs(lz) / (d * 0.48);
      const edge = THREE.MathUtils.smoothstep(1.08, 0.35, Math.max(ex, ez));
      const dx = (wx - cx) / hw, dz = (wz - cz) / hd;
      const d2 = dx * dx + dz * dz;
      const cap = d2 < 1 ? Math.sqrt(1 - d2) : 0;
      const h = base + (peak - base) * cap;
      return h + 0.028 + linenFoldNoise(wx, wz, cx * 3.1 + cz) * 0.014 * edge;
    }, color, opts, 0.016, rotZ, rotY);
  }

  const pillow1 = roundBox(2.2, 0.62, 3.4, 0.3, '#d8d4ca', { outline: 0.028, segs: 8 });
  pillow1.position.set(-3.0, 2.18, 0.15);
  pillow1.rotation.z = 0.06;
  g.add(pillow1);
  g.add(pillowCase(-3.0, 0.15, 2.2, 3.4, 1.05, 1.65, 1.88, 2.48, '#ebe8e0', pillowOpts, 0.06));

  const pillow2 = roundBox(2.0, 0.56, 3.2, 0.28, '#d0ccc4', { outline: 0.026, segs: 8 });
  pillow2.position.set(-3.12, 2.38, -0.32);
  pillow2.rotation.set(-0.07, 0.05, 0.11);
  g.add(pillow2);
  g.add(pillowCase(-3.12, -0.32, 2.0, 3.2, 0.95, 1.55, 2.05, 2.66, '#e6e3db', pillowHiOpts, 0.11, 0.05));
  const crease = roundBox(1.7, 0.05, 0.1, 0.02, '#d8d4ca', { outline: 0.02, segs: 4 });
  crease.position.set(-3.0, 2.46, 0.2);
  crease.rotation.z = 0.06;
  g.add(crease);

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
  const paper1 = plainBox(1.35, 0.05, 0.95, '#e8e3d6');
  paper1.position.set(-0.75, topY + 0.09, 0.15);
  paper1.rotation.y = 0.4;
  g.add(paper1);
  const paper2 = plainBox(1.1, 0.04, 0.8, '#ddd8cc');
  paper2.position.set(-0.55, topY + 0.16, 0.2);
  paper2.rotation.y = 0.55;
  g.add(paper2);
  const pen = outlined(new THREE.CylinderGeometry(0.04, 0.04, 0.9, 8), toon('#1a3a6a'), 0.012);
  pen.rotation.z = Math.PI / 2;
  pen.position.set(0.4, topY + 0.12, 0.55);
  pen.rotation.y = 0.3;
  g.add(pen);
  const wear = new THREE.Mesh(
    new THREE.BoxGeometry(W - 0.1, 0.02, 0.4),
    toon('#6a5038', { transparent: true, opacity: 0.35 }),
  );
  wear.position.set(0, H + 0.11, D / 2 - 0.2);
  g.add(wear);

  scene.add(g);
})();

// ===========================================================================
//  BUILT-IN WARDROBE (recessed into the back-left wall: open shelves + clothes)
// ===========================================================================
(function wardrobe() {
  const g = new THREE.Group();
  const zc = NICHE.back + 1.0;
  const shelfColors = ['#3a5a6b', '#7d3f1e', '#4a6b3a', '#8a7a4a', '#6b3a52', '#5a4a38', '#8b4545'];
  const bookTitles = ['JOY', 'WAVES', 'DRIFT', 'ECHO', 'RUST', 'NOIR'];
  const clothesCols = ['#7a3b4a', '#3f5a72', '#7d6a3a', '#4a4438'];

  const split = NICHE.cx + 0.3;
  const shW = (split - NICHE.x0) - 0.4;
  const shCx = (NICHE.x0 + split) / 2;
  const shelfYs = [1.15, 2.85, 4.55, 6.25, 7.85];

  shelfYs.forEach((y, si) => {
    const board = outlined(
      new THREE.BoxGeometry(shW, 0.14, NICHE.depth - 0.35),
      toon('#3d2e1c'),
      0.025,
    );
    board.position.set(shCx, y, zc);
    g.add(board);
    const bracket = plainBox(0.08, 0.22, 0.08, '#2a2018');
    [-1, 1].forEach(side => {
      const br = bracket.clone();
      br.position.set(shCx + side * (shW / 2 - 0.15), y - 0.12, zc - NICHE.depth / 2 + 0.5);
      g.add(br);
    });
    if (si < shelfYs.length - 1) {
      const bookSpecs = [
        { w: 0.28, h: 1.15, tilt: 0.14 },
        { w: 0.2, h: 0.85, tilt: -0.08 },
        { w: 0.32, h: 1.35, tilt: 0.05 },
        { w: 0.24, h: 1.0, tilt: -0.18 },
        { w: 0.18, h: 0.75, tilt: 0.22 },
        { w: 0.26, h: 1.2, tilt: 0 },
        { w: 0.22, h: 0.95, tilt: -0.12 },
      ];
      let x = shCx - shW / 2 + 0.18;
      bookSpecs.forEach((spec, bi) => {
        const col = shelfColors[bi % shelfColors.length];
        const tex = bookCover(col, '#2a2a30', bookTitles[bi % bookTitles.length]);
        const bMat = toon('#ffffff', { map: tex, unique: true });
        const b = outlined(new THREE.BoxGeometry(spec.w, spec.h, 1.25), bMat, 0.02);
        b.position.set(x + spec.w / 2, y + 0.1 + spec.h / 2, zc);
        b.rotation.z = spec.tilt;
        g.add(b);
        x += spec.w + 0.04;
      });
    }
  });

  [[1.31, 0], [4.71, 2]].forEach(([y, ci]) => {
    for (let k = 0; k < 3; k++) {
      const f = plainBox(shW * 0.52, 0.28, NICHE.depth - 0.75, clothesCols[(ci + k) % clothesCols.length]);
      f.position.set(shCx + 0.2, y + 0.18 + k * 0.3, zc);
      f.rotation.y = (k - 1) * 0.06;
      g.add(f);
    }
  });

  const hangW = NICHE.x1 - split - 0.3;
  const hangCx = (split + NICHE.x1) / 2;
  const rod = outlined(new THREE.CylinderGeometry(0.07, 0.07, hangW + 0.2, 12), toon('#b8b0a0'));
  rod.rotation.z = Math.PI / 2;
  rod.position.set(hangCx, NICHE.y1 - 0.65, zc);
  g.add(rod);
  const garments = [
    { col: '#6a3848', h: 3.4, type: 'jacket' },
    { col: '#3a5068', h: 3.1, type: 'shirt' },
  ];
  garments.forEach((gar, i) => {
    const gx = hangCx - 0.35 + i * 0.7;
    const gh = gar.h;
    const garment = box(hangW / 2.5, gh, 0.85, gar.col);
    garment.position.set(gx, NICHE.y1 - 0.65 - gh / 2, zc + 0.08);
    g.add(garment);
    const hanger = new THREE.Group();
    const hook = plainBox(0.06, 0.2, 0.06, '#c8c0b0');
    hook.position.y = 0.12;
    const bar = plainBox(0.45, 0.04, 0.04, '#c8c0b0');
    hanger.add(hook, bar);
    hanger.position.set(gx, NICHE.y1 - 0.55, zc + 0.05);
    g.add(hanger);
    if (gar.type === 'jacket') {
      const lapel = plainBox(0.35, 0.5, 0.06, gar.col);
      lapel.position.set(gx, NICHE.y1 - 1.2, zc + 0.42);
      g.add(lapel);
    }
  });
  room.add(g);
})();

// ===========================================================================
//  AMPLIFIER (left wall — opposite Sisters of Mercy poster on the right)
// ===========================================================================
(function amp() {
  const g = new THREE.Group();
  const audioX = WALL_INNER.leftX + WALL_GAP + 2.1;
  g.position.set(audioX, 0, 3.0);
  g.rotation.y = THREE.MathUtils.degToRad(270);

  const cab = box(3.4, 4.6, 2.8, '#2c3d44');
  cab.position.y = 2.3; g.add(cab);

  const grille = plainBox(2.6, 3.0, 0.12, '#0e1416');
  grille.position.set(0, 2.1, 1.45); g.add(grille);
  for (let row = -4; row <= 4; row++) {
    for (let col = -5; col <= 5; col++) {
      const dot = plainBox(0.18, 0.18, 0.04, '#1a2428');
      dot.position.set(col * 0.22, 2.1 + row * 0.32, 1.54);
      g.add(dot);
    }
  }
  for (let i = -3; i <= 3; i++) {
    const l = plainBox(2.5, 0.04, 0.05, '#27343a');
    l.position.set(0, 2.1 + i * 0.4, 1.52); g.add(l);
  }
  const panel = plainBox(3.0, 0.2, 0.9, '#1a2429');
  panel.position.set(0, 4.65, -0.8); g.add(panel);
  for (let i = 0; i < 5; i++) {
    const knob = outlined(new THREE.CylinderGeometry(0.13, 0.13, 0.18, 12), toon('#c9c2b0'));
    knob.position.set(-1.0 + i * 0.5, 4.8, -0.8); g.add(knob);
    const ind = plainBox(0.06, 0.06, 0.04, '#2a3538');
    ind.position.set(-1.0 + i * 0.5, 4.72, -0.35); g.add(ind);
  }
  const vent = plainBox(2.2, 0.35, 0.08, '#1e282c');
  vent.position.set(0, 0.55, 1.42); g.add(vent);
  for (let i = 0; i < 8; i++) {
    const slot = plainBox(0.2, 0.04, 0.04, '#0a1012');
    slot.position.set(-0.95 + i * 0.27, 0.55, 1.48); g.add(slot);
  }
  const led = outlined(new THREE.SphereGeometry(0.08, 10, 8), toon('#3ae85a'), 0.01);
  led.position.set(1.35, 4.75, -0.35);
  g.add(led);
  const ledGlow = plainBox(0.12, 0.04, 0.04, '#2a8040');
  ledGlow.position.set(1.35, 4.68, -0.35);
  g.add(ledGlow);

  // power cable to floor + plug
  const cableCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1.5, 0.2, -1.2),
    new THREE.Vector3(2.2, 0.08, -0.5),
    new THREE.Vector3(2.8, 0.06, 0.8),
    new THREE.Vector3(3.0, 0.05, 2.2),
    new THREE.Vector3(2.6, 0.04, 3.6),
  ]);
  const powerCable = new THREE.Mesh(new THREE.TubeGeometry(cableCurve, 32, 0.06, 6), toon('#1a1a1a'));
  powerCable.castShadow = true;
  g.add(powerCable);
  const plug = box(0.35, 0.2, 0.5, '#2a2a2a');
  plug.position.set(2.8, 0.1, 3.8);
  g.add(plug);
  const prong = plainBox(0.06, 0.04, 0.18, '#b8b8b8');
  prong.position.set(2.8, 0.08, 4.02);
  g.add(prong);

  scene.add(g);
})();

// ===========================================================================
//  TURNTABLE / RECORD PLAYER (left wall, beside amp)
// ===========================================================================
(function turntable() {
  const g = new THREE.Group();
  const audioX = WALL_INNER.leftX + WALL_GAP + 2.1;
  g.position.set(audioX, 0, 8.0);
  g.rotation.y = Math.PI + 0.2;

  // stand legs
  [[-1.2, -0.9], [1.2, -0.9], [-1.2, 0.9], [1.2, 0.9]].forEach(([lx, lz]) => {
    const leg = outlined(new THREE.CylinderGeometry(0.08, 0.1, 0.55, 8), toon('#8a8478'), 0.015);
    leg.position.set(lx, 0.28, lz);
    g.add(leg);
    const foot = plainBox(0.2, 0.04, 0.2, '#3a3830');
    foot.position.set(lx, 0.02, lz);
    g.add(foot);
  });

  const base = box(3.2, 0.35, 2.6, '#cfcabc');
  base.position.y = 0.55; g.add(base);
  const body = box(3.0, 0.9, 2.4, '#b9b3a3');
  body.position.y = 1.15; g.add(body);

  const platter = outlined(new THREE.CylinderGeometry(0.95, 0.95, 0.08, 32), toon('#1b1b1b'));
  platter.position.set(0.15, 1.62, 0); g.add(platter);
  const vinyl = outlined(new THREE.CylinderGeometry(0.88, 0.88, 0.04, 32), toon('#0a0a0a'));
  vinyl.position.set(0.15, 1.66, 0); g.add(vinyl);
  const label = outlined(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 20), toon('#c25a2a'));
  label.position.set(0.15, 1.68, 0); g.add(label);
  const spindle = outlined(new THREE.CylinderGeometry(0.04, 0.04, 0.12, 8), toon('#d0d0d0'), 0.008);
  spindle.position.set(0.15, 1.72, 0); g.add(spindle);

  // tonearm
  const armBase = outlined(new THREE.CylinderGeometry(0.12, 0.14, 0.15, 12), toon('#2a2a2a'), 0.012);
  armBase.position.set(-0.95, 1.62, 0.55); g.add(armBase);
  const arm = box(0.08, 0.08, 1.1, '#3a3a3a');
  arm.position.set(-0.55, 1.72, 0.2);
  arm.rotation.y = 0.35;
  g.add(arm);
  const headshell = box(0.12, 0.06, 0.18, '#1a1a1a');
  headshell.position.set(-0.05, 1.72, -0.25);
  headshell.rotation.y = 0.35;
  g.add(headshell);

  const speedKnob = outlined(new THREE.CylinderGeometry(0.14, 0.14, 0.1, 14), toon('#d8d0c0'), 0.01);
  speedKnob.position.set(-1.1, 1.62, -0.7); g.add(speedKnob);

  for (let i = 0; i < 4; i++) {
    const v = plainBox(0.45, 0.06, 0.05, '#8f8a7c');
    v.position.set(-1.0 + i * 0.65, 1.0, 1.22); g.add(v);
  }
  scene.add(g);
})();

// ===========================================================================
//  CD / VINYL STORAGE (left wall, walnut shelf + IRL sleeve textures)
// ===========================================================================
(function mediaStorage() {
  const g = new THREE.Group();
  const unitD = 0.42;
  const unitW = 1.45;
  const unitH = 4.35;
  const faceX = unitD / 2 - 0.04;
  g.position.set(WALL_INNER.leftX + WALL_GAP + unitD / 2, 0, 5.6);

  const wood = dresserWood('v', 0.55, 1.1, 808);
  const woodTop = dresserWood('h', 0.5, 0.35, 809);

  const side = plainBox(0.04, unitH, unitW, '#5a4030');
  side.material = wood;
  side.position.set(-unitD / 2 + 0.02, unitH / 2, 0);
  side.castShadow = true; g.add(side);
  const sideR = side.clone();
  sideR.position.x = unitD / 2 - 0.02;
  g.add(sideR);

  const back = plainBox(unitD - 0.04, unitH, 0.04, '#4a3428');
  back.material = wood;
  back.position.set(-unitD / 2 + 0.02, unitH / 2, 0);
  g.add(back);

  const shelfYs = [0.08, 1.55, 2.95, 4.05];
  shelfYs.forEach((y, i) => {
    const slab = plainBox(unitD, 0.05, unitW - 0.04, '#6a5038');
    slab.material = i === shelfYs.length - 1 ? woodTop : wood;
    slab.position.set(0, y, 0);
    slab.castShadow = true; g.add(slab);
  });

  const vinylAlbums = [
    { title: 'UNKNOWN', colors: ['#1a2838', '#3a5878', '#8aa0b8'] },
    { title: 'NIGHT DRIVE', colors: ['#2a1438', '#6a2878', '#c878a8'] },
    { title: 'STATIC', colors: ['#282820', '#585840', '#a8a890'] },
    { title: 'COAST', colors: ['#143848', '#287888', '#78c8d8'] },
    { title: 'ROOM FM', colors: ['#381818', '#883838', '#d8a070'] },
    { title: 'ECHOES', colors: ['#182818', '#386838', '#88b878'] },
  ];

  const vinylH = 0.31;
  const vinylW = 0.31;
  const vinylD = 0.018;
  let vx = -unitW / 2 + 0.2;
  vinylAlbums.forEach((album, i) => {
    const sleeveTex = albumSleeveTex(40 + i, album.title, album.colors);
    const coverMat = mapMat(sleeveTex, { roughness: 0.78 });
    const spineMat = mapMat(kraftPaperTex(20 + i), { roughness: 0.9 });
    const record = new THREE.Group();
    const cover = new THREE.Mesh(new THREE.BoxGeometry(vinylD, vinylH, vinylW), coverMat);
    cover.position.set(faceX - vinylD / 2, vinylH / 2 + shelfYs[2] + 0.03, 0);
    cover.castShadow = true;
    const spine = new THREE.Mesh(new THREE.BoxGeometry(vinylD * 0.85, vinylH * 0.96, 0.012), spineMat);
    spine.position.set(faceX - vinylD * 0.42, vinylH / 2 + shelfYs[2] + 0.03, vinylW / 2 - 0.006);
    record.add(cover, spine);
    record.position.z = vx;
    vx += vinylW + 0.018;
    g.add(record);
  });

  const discEdge = new THREE.Mesh(
    new THREE.CylinderGeometry(vinylH * 0.46, vinylH * 0.46, 0.006, 32),
    new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.35, metalness: 0.15 }),
  );
  discEdge.rotation.z = Math.PI / 2;
  discEdge.position.set(faceX - 0.02, shelfYs[2] + vinylH * 0.55, -unitW / 2 + 0.34);
  g.add(discEdge);

  const cdTitles = ['MIX 01', 'LIVE', 'DEMO', '1998', 'B-SIDES', 'RADIO', 'SOUL', 'WAVES'];
  const cdColors = ['#8a3038', '#2a4858', '#6a5838', '#3a3868', '#4a6848', '#784838', '#384878', '#585858'];
  let cx = -unitW / 2 + 0.14;
  cdTitles.forEach((title, i) => {
    const caseW = 0.142;
    const caseH = 0.125;
    const caseD = 0.01;
    const cdG = new THREE.Group();
    const caseBack = new THREE.Mesh(
      new THREE.BoxGeometry(caseD, caseH, caseW),
      mapMat(jewelCaseTex(30 + i), { roughness: 0.18, metalness: 0.08, transparent: true, opacity: 0.88 }),
    );
    caseBack.position.set(faceX, caseH / 2 + shelfYs[0] + 0.03, 0);
    const insert = new THREE.Mesh(
      new THREE.BoxGeometry(caseD * 0.35, caseH * 0.88, caseW * 0.88),
      mapMat(cdInsertTex(50 + i, title, cdColors[i]), { roughness: 0.8 }),
    );
    insert.position.set(faceX - caseD * 0.35, caseH / 2 + shelfYs[0] + 0.03, 0);
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(caseH * 0.42, caseH * 0.42, 0.004, 32),
      mapMat(cdDiscTex(60 + i), { roughness: 0.12, metalness: 0.72 }),
    );
    disc.rotation.x = Math.PI / 2;
    disc.position.set(faceX - caseD * 0.52, caseH / 2 + shelfYs[0] + 0.03, 0);
    cdG.add(caseBack, insert, disc);
    cdG.position.z = cx;
    cx += caseW + 0.012;
    g.add(cdG);
  });

  for (let i = 0; i < 4; i++) {
    const lean = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, vinylH * 0.92, vinylW * 0.92),
      mapMat(albumSleeveTex(70 + i, 'ARCHIVE', ['#303030', '#606060', '#909090']), { roughness: 0.82 }),
    );
    lean.position.set(faceX - 0.02, shelfYs[1] + vinylH * 0.5 + 0.04, -unitW / 2 + 0.28 + i * 0.08);
    lean.rotation.y = -0.22 - i * 0.04;
    lean.castShadow = true;
    g.add(lean);
  }

  scene.add(g);
})();

// ===========================================================================
//  ELECTRIC GUITAR (white/red, leaning against dresser)
// ===========================================================================
function buildElectricGuitar() {
  const g = new THREE.Group();
  const white = toon('#f0ece6');
  const red = toon('#c42828');
  const dark = toon('#1a1a1a');
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xc0c4c8, metalness: 0.9, roughness: 0.35 });

  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(0, 1.8);
  bodyShape.bezierCurveTo(1.4, 2.0, 1.6, 0.8, 1.3, 0);
  bodyShape.bezierCurveTo(1.1, -0.6, 0.5, -1.0, 0, -1.1);
  bodyShape.bezierCurveTo(-0.7, -0.9, -1.0, -0.3, -1.1, 0.4);
  bodyShape.bezierCurveTo(-1.2, 1.2, -0.6, 1.7, 0, 1.8);
  const cut1 = new THREE.Path();
  cut1.absarc(0.55, 0.2, 0.42, 0, Math.PI * 2, true);
  const cut2 = new THREE.Path();
  cut2.absarc(-0.55, 0.2, 0.38, 0, Math.PI * 2, true);
  bodyShape.holes.push(cut1, cut2);

  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 0.35, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 2, curveSegments: 20,
  });
  bodyGeo.rotateX(-Math.PI / 2);
  const body = outlined(bodyGeo, [white, red], 0.04);
  g.add(body);

  const pickguard = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20), red);
  pickguard.rotation.x = -Math.PI / 2;
  pickguard.position.set(0, 0.38, 0.35);
  g.add(pickguard);

  for (let i = 0; i < 3; i++) {
    const pu = outlined(new THREE.BoxGeometry(0.55, 0.06, 0.22), dark, 0.01);
    pu.position.set(-0.35 + i * 0.35, 0.4, -0.35 - i * 0.35);
    g.add(pu);
  }

  const neck = box(0.42, 0.2, 2.8, '#3a2818');
  neck.position.set(0, 0.28, 2.5); g.add(neck);
  const fretboard = plainBox(0.44, 0.06, 2.6, '#1a1410');
  fretboard.position.set(0, 0.38, 2.5); g.add(fretboard);

  const head = box(0.5, 0.12, 0.75, '#2a2018');
  head.position.set(0, 0.35, 4.0); g.add(head);

  for (let i = 0; i < 6; i++) {
    const x = -0.15 + i * 0.06;
    const str = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.008, 3.8, 4),
      metalMat,
    );
    str.rotation.x = Math.PI / 2;
    str.position.set(x, 0.42, 1.8);
    g.add(str);
  }

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.15), metalMat);
  bridge.position.set(0, 0.4, -0.55);
  bridge.castShadow = true;
  g.add(bridge);

  g.scale.setScalar(0.85);
  return g;
}

(function electricGuitar() {
  const g = buildElectricGuitar();
  g.position.set(7.2, 0, -6.2);
  g.rotation.set(-0.15, 0.85, 0.72);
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

  const extTop = toon('#9a8f62', { map: tolexTex('#9a8f62'), unique: true });
  const extSide = toon('#756a44', { map: tolexTex('#756a44', 'rgba(25,22,12,0.28)'), unique: true });
  const plush = toon('#8f2828', { map: velvetTex('#8f2828'), unique: true });
  const plushHi = toon('#a83232', { map: velvetTex('#a83232'), unique: true });
  const binding = toon('#2e2818');
  const piping = toon('#e8dcc0');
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

  // cream edge piping (classic tweed-case trim)
  const pipeGeo = extrudeCaseShell(guitarCaseOutline(S * 1.008), 0.028, 0.006);
  const pipe = new THREE.Mesh(pipeGeo, piping);
  pipe.position.y = RIM + 0.01;
  pipe.castShadow = true; baseG.add(pipe);

  const floorPad = outlined(extrudeCaseShell(guitarCaseOutline(S * 0.93), 0.07, 0.01), plush, 0.03);
  floorPad.position.y = RIM - 0.05;
  baseG.add(floorPad);

  // neck cradle — tapered block, wider at the body joint
  const neckPad = outlined(new THREE.BoxGeometry(0.62 * S, 0.14, 3.8 * S), plushHi, 0.03);
  neckPad.position.set(0, RIM + 0.04, 4.6 * S); baseG.add(neckPad);
  const neckRamp = outlined(new THREE.BoxGeometry(0.48 * S, 0.1, 1.4 * S), plush, 0.025);
  neckRamp.position.set(0, RIM + 0.02, 2.7 * S); baseG.add(neckRamp);

  // headstock block at the neck pocket end
  const headBlock = outlined(new THREE.BoxGeometry(0.72 * S, 0.18, 0.55 * S), plushHi, 0.03);
  headBlock.position.set(0, RIM + 0.07, zHead - 0.28 * S); baseG.add(headBlock);

  const bodyPad = outlined(new THREE.SphereGeometry(1.1, 14, 10), plushHi, 0.03);
  bodyPad.scale.set(1.35 * S, 0.22, 1.1 * S);
  bodyPad.position.set(0, RIM + 0.06, -0.9 * S); baseG.add(bodyPad);

  // waist-side body bumpers (keeps the guitar from shifting)
  [-1, 1].forEach(side => {
    const bumper = outlined(new THREE.BoxGeometry(0.14 * S, 0.16, 1.1 * S), plush, 0.02);
    bumper.position.set(side * 0.95 * S, RIM + 0.05, 0.15 * S);
    baseG.add(bumper);
  });

  // accessory tray in the head pocket (strings packet, cloth)
  const accTray = outlined(new THREE.BoxGeometry(0.9 * S, 0.06, 0.55 * S), plush, 0.02);
  accTray.position.set(0, RIM + 0.02, zHead - 0.45 * S);
  accTray.rotation.x = 0.35; baseG.add(accTray);
  const stringPack = plainBox(0.22 * S, 0.04, 0.32 * S, '#d8cdb8');
  stringPack.position.set(0.18 * S, RIM + 0.08, zHead - 0.42 * S);
  stringPack.rotation.x = 0.35; baseG.add(stringPack);

  // rubber feet on the underside (four corners + one under the neck)
  [
    [zTail + 0.45 * S, -1.05 * S],
    [zTail + 0.45 * S, 1.05 * S],
    [zHead - 0.55 * S, -0.35 * S],
    [zHead - 0.55 * S, 0.35 * S],
    [zHead - 0.2 * S, 0],
  ].forEach(([z, x]) => {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.06, 10), rubberMat);
    foot.position.set(x, 0.01, z);
    foot.castShadow = true; baseG.add(foot);
  });

  // metal corner protectors (hardshell cases always have these)
  [[zTail + 0.2 * S, -xHinge], [zTail + 0.2 * S, xHinge], [zHead - 0.35 * S, -0.38 * S], [zHead - 0.35 * S, 0.38 * S]].forEach(([z, x]) => {
    const cap = new THREE.Group();
    const legA = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.1), metalMat);
    const legB = legA.clone();
    legA.position.set(x > 0 ? 0.05 : -0.05, BOTTOM_H * 0.45, 0);
    legB.position.set(0, BOTTOM_H * 0.45, z > zCenter ? 0.05 : -0.05);
    cap.add(legA, legB);
    cap.position.set(x, 0, z);
    cap.castShadow = true; baseG.add(cap);
  });

  // three front latches with hasp plates (neck end, opposite the hinge)
  function addLatch(x) {
    const latch = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.14), metalMat);
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.09, 0.07), metalMat);
    clasp.position.y = 0.055;
    const hasp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.04), metalMat);
    hasp.position.set(0, 0.025, 0.09);
    latch.add(plate, clasp, hasp);
    latch.position.set(x, RIM + 0.04, zHead - 0.12);
    baseG.add(latch);
  }
  [-0.72 * S, 0, 0.72 * S].forEach(addLatch);

  // handle on the outer side (mid-body, where you actually grab it)
  const handle = new THREE.Group();
  const mountL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, 0.08), metalMat);
  const mountR = mountL.clone();
  mountL.position.set(-0.32, 0, 0);
  mountR.position.set(0.32, 0, 0);
  const grip = outlined(new THREE.TorusGeometry(0.28, 0.05, 8, 16, Math.PI), metalMat, 0.02);
  grip.rotation.z = Math.PI / 2;
  grip.position.y = -0.12;
  handle.add(mountL, mountR, grip);
  handle.position.set(xHinge + 0.08, BOTTOM_H * 0.5, 0.35 * S);
  handle.rotation.y = Math.PI / 2;
  baseG.add(handle);

  // manufacturer sticker near the handle
  const sticker = plainBox(0.42 * S, 0.02, 0.22 * S, '#c8b888');
  sticker.position.set(xHinge + 0.04, RIM + 0.02, -0.55 * S);
  sticker.rotation.y = Math.PI / 2;
  baseG.add(sticker);

  // hinges along the tail edge (barrel + leaf plates)
  [-0.72 * S, 0, 0.72 * S].forEach(x => {
    const hinge = new THREE.Group();
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.2, 10), metalMat);
    barrel.rotation.x = Math.PI / 2;
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.1), metalMat);
    leaf.position.set(0, -0.04, -0.06);
    hinge.add(barrel, leaf);
    hinge.position.set(x, RIM, zTail + 0.04);
    hinge.castShadow = true; baseG.add(hinge);
  });

  // ---- open lid: hinged at the tail, propped open (shows plush interior) ----
  const lidG = new THREE.Group();
  lidG.position.set(0, floorY + RIM, zTail);

  const lidZOff = zTail - zCenter;
  const lidShell = outlined(extrudeCaseShell(outline, LID_H, BEVEL), [extTop, extSide], 0.04);
  lidShell.position.z = lidZOff;
  lidG.add(lidShell);

  // arched dome over the body bout (acoustic cases bulge here)
  const dome = outlined(new THREE.SphereGeometry(1.05 * S, 14, 10), extTop, 0.035);
  dome.scale.set(1.25, 0.38, 1.05);
  dome.position.set(0, LID_H + 0.04, lidZOff - 0.85 * S);
  lidG.add(dome);

  const lidPlush = outlined(extrudeCaseShell(guitarCaseOutline(S * 0.93), 0.04, 0.008), plush, 0.025);
  lidPlush.position.set(0, -LID_H + 0.03, lidZOff);
  lidG.add(lidPlush);

  // lid accessory pocket — picks, tuner, coiled cable
  const lidPocket = outlined(new THREE.BoxGeometry(1.1 * S, 0.05, 0.7 * S), plushHi, 0.02);
  lidPocket.position.set(0, -LID_H + 0.06, lidZOff + 1.8 * S);
  lidG.add(lidPocket);
  for (let i = 0; i < 3; i++) {
    const pick = plainBox(0.08 * S, 0.012, 0.1 * S, ['#1a1a1a', '#c0392b', '#f0e6c8'][i]);
    pick.position.set(-0.2 * S + i * 0.2 * S, -LID_H + 0.1, lidZOff + 1.8 * S);
    lidG.add(pick);
  }
  const tuner = plainBox(0.18 * S, 0.05, 0.12 * S, '#2a2a2a');
  tuner.position.set(0.35 * S, -LID_H + 0.1, lidZOff + 1.65 * S);
  lidG.add(tuner);

  // coiled cable resting in the lid
  const cableCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.35 * S, -LID_H + 0.08, lidZOff + 0.5 * S),
    new THREE.Vector3(-0.15 * S, -LID_H + 0.1, lidZOff + 0.65 * S),
    new THREE.Vector3(0.1 * S, -LID_H + 0.08, lidZOff + 0.5 * S),
    new THREE.Vector3(0.3 * S, -LID_H + 0.1, lidZOff + 0.7 * S),
    new THREE.Vector3(0.05 * S, -LID_H + 0.07, lidZOff + 0.85 * S),
  ]);
  const cable = new THREE.Mesh(new THREE.TubeGeometry(cableCurve, 24, 0.035, 6), toon('#141414'));
  cable.castShadow = true; lidG.add(cable);

  // leather lid-support strap (props the lid open)
  const strap = plainBox(0.08 * S, 0.02, 0.55 * S, '#4a3520');
  strap.position.set(xHinge + 0.15, -LID_H * 0.3, lidZOff - 0.3 * S);
  strap.rotation.x = -0.4;
  lidG.add(strap);

  lidG.rotation.x = 1.05; // ~60° — typical resting open angle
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

// Guitar case (open hardshell flat on the floor, hinge against back wall near the amp)
(function guitarCase() {
  const g = buildGuitarCase();
  const caseRotY = 0.28;
  const caseBackExtent = 7.0 * 0.78 * Math.cos(caseRotY);
  g.position.set(
    6.2,
    0,
    WALL_INNER[WALL_1] + WALL_GAP + caseBackExtent,
  );
  g.rotation.y = caseRotY;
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

// Polaroids scattered on floor
[[-4.2, 6.2, 0.8], [1.8, 8.4, -0.4], [4.0, 5.5, 1.2]].forEach(([x, z, ry]) => {
  flatPaper(x, z, ry, 0.22, 0.26, texPolaroid);
});

// passport-sized purple booklet
(function passport() {
  const book = outlined(new THREE.BoxGeometry(0.42, 0.06, 0.58), toon('#5a3080'), 0.012);
  book.position.set(-2.8, 0.05, 7.2);
  book.rotation.y = 0.65;
  clutter.add(book);
  const emblem = plainBox(0.18, 0.02, 0.18, '#8a58a8');
  emblem.position.set(-2.75, 0.09, 7.25);
  emblem.rotation.y = 0.65;
  clutter.add(emblem);
})();

// floor cushions — seam lines, soft squash at base
function floorCushion(x, z, ry, col) {
  const cg = new THREE.Group();
  cg.position.set(x, 0, z);
  cg.rotation.y = ry;
  const body = outlined(
    new RoundedBoxGeometry(1.6, 0.38, 1.6, 6, 0.12),
    toon(col),
    0.03,
  );
  body.position.y = 0.16;
  body.scale.y = 0.85;
  cg.add(body);
  const seam1 = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.02, 0.04),
    toon('#2a2830', { transparent: true, opacity: 0.35 }),
  );
  seam1.position.set(0, 0.32, 0);
  cg.add(seam1);
  const seam2 = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.02, 1.5),
    toon('#2a2830', { transparent: true, opacity: 0.35 }),
  );
  seam2.position.set(0, 0.32, 0);
  cg.add(seam2);
  const squash = plainBox(1.7, 0.06, 1.7, col);
  squash.position.y = 0.03;
  squash.scale.set(1, 0.5, 1);
  squash.material = toon(col, { transparent: true, opacity: 0.5 });
  cg.add(squash);
  clutter.add(cg);
}
floorCushion(-7.2, 2.8, 0.35, '#6a4858');
floorCushion(-5.0, 5.5, -0.2, '#4a5868');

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
  const frontZ = WALL_INNER.frontZ - WALL_GAP;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(2.4, 0.1, 10.2),
    new THREE.Vector3(1.0, 0.1, frontZ),
    new THREE.Vector3(0.2, 0.1, frontZ - 0.15),
    new THREE.Vector3(-1.2, 0.1, frontZ - 0.35),
    new THREE.Vector3(-1.8, 0.1, 9.8),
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
  iso: document.getElementById('iso'),
};

const clockUI = createClockUI(document.getElementById('clock-mount'), {
  initialMinutes: 14 * 60 + 35,
  onTimeChange: (m) => timeOfDay.setMinutes(m),
});

ui.iso.addEventListener('click', () => {
  camera.position.copy(ISO);
  controls.target.set(0, 2.0, 1);
  controls.update();
});

let lastFrame = performance.now();
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const loaderEl = document.getElementById('loader');
let started = false;
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(now - lastFrame, 50);
  lastFrame = now;
  try {
    timeOfDay.update(dt);
    if (ui.spin.checked) {
      const t = controls.getAzimuthalAngle();
      controls.setAzimuthalAngle(t + 0.0025);
    }
    controls.update();
    updateWallFades(dt);
    renderer.render(scene, camera);
  } catch (err) {
    console.error(err);
    loaderEl.textContent = 'Render error: ' + err.message;
    return;
  }
  if (!started) { started = true; loaderEl.classList.add('hide'); }
}
animate(lastFrame);
