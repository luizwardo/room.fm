/**
 * Time-of-day lighting for Messy Room.
 *
 * Time is stored as minutes 0–1439 (00:00–23:59). Normalized t = minutes / 1440.
 *
 * Sun arc (spherical, east → overhead → west):
 *   azimuth = lerp(-0.55π, 0.55π, smoothstep(5h, 19h, hour))
 *   elevation = sin(π * clamp((hour - 5) / 14, 0, 1)) * 0.85 + 0.08
 *   position = (cos(az)*R*cos(el), sin(el)*R + 6, sin(az)*R*cos(el))
 *
 * Curves (piecewise by hour):
 *   00–05  night: cool ambient, dim blue fill, no direct sun
 *   05–08  dawn: warm low sun, long shadows, rose/gold
 *   08–11  morning: neutral-warm, rising sun
 *   11–14  noon: bright neutral sun, short shadows, cool-neutral ambient
 *   14–17  afternoon: warm-neutral
 *   17–20  golden hour: amber sun, strong warm fill, long shadows
 *   20–24  night: moonlit cool fill, dim ambient
 *
 * Background/fog tint follows the same keyframes (night slate → dawn peach → noon gray-blue → dusk orange → night).
 * Shadow softness scales inversely with sun elevation (soft at dawn/dusk, tighter at noon).
 */
import * as THREE from 'three';

const MINUTES_PER_DAY = 24 * 60;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpColor(c0, c1, t, out = new THREE.Color()) {
  return out.copy(c0).lerp(c1, t);
}

const KEY_BG = [
  { h: 0, c: '#1a2230' },
  { h: 5, c: '#3d4a5c' },
  { h: 6.5, c: '#c9a88a' },
  { h: 8, c: '#a8b4c4' },
  { h: 12, c: '#9aa1ab' },
  { h: 17.5, c: '#b8a090' },
  { h: 19, c: '#c47850' },
  { h: 21, c: '#3a4558' },
  { h: 24, c: '#1a2230' },
];

const KEY_SUN_COL = [
  { h: 0, c: '#6a7a9a', i: 0 },
  { h: 5.5, c: '#ffb88a', i: 0.15 },
  { h: 7, c: '#ffd4a8', i: 0.55 },
  { h: 10, c: '#fff3e0', i: 1.15 },
  { h: 12, c: '#fff8f0', i: 1.45 },
  { h: 16, c: '#fff0d8', i: 1.25 },
  { h: 18.5, c: '#ffaa66', i: 1.05 },
  { h: 20, c: '#e87850', i: 0.45 },
  { h: 22, c: '#8090b0', i: 0.08 },
  { h: 24, c: '#6a7a9a', i: 0 },
];

const KEY_HEMI = [
  { h: 0, sky: '#2a3548', ground: '#1a1816', i: 0.22 },
  { h: 6, sky: '#e8c4a8', ground: '#5a4a3a', i: 0.42 },
  { h: 12, sky: '#c9d2dd', ground: '#4a4640', i: 0.58 },
  { h: 18.5, sky: '#e8b890', ground: '#4a3a30', i: 0.48 },
  { h: 22, sky: '#3a4a62', ground: '#1e1c1a', i: 0.2 },
  { h: 24, sky: '#2a3548', ground: '#1a1816', i: 0.22 },
];

const KEY_FILL = [
  { h: 0, c: '#506080', i: 0.28 },
  { h: 7, c: '#c8a888', i: 0.22 },
  { h: 12, c: '#aac4ff', i: 0.32 },
  { h: 18.5, c: '#ffb878', i: 0.42 },
  { h: 22, c: '#6078a0', i: 0.3 },
  { h: 24, c: '#506080', i: 0.28 },
];

function sampleKeyframes(keys, hour, prop) {
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].h <= hour) i++;
  const a = keys[i];
  const b = keys[Math.min(i + 1, keys.length - 1)];
  if (a.h === b.h) return a[prop];
  const t = (hour - a.h) / (b.h - a.h);
  if (prop === 'c' || prop === 'sky' || prop === 'ground') {
    const ca = new THREE.Color(a[prop]);
    const cb = new THREE.Color(b[prop]);
    return ca.lerp(cb, t);
  }
  return lerp(a[prop], b[prop], t);
}

function sunPositionFromHour(hour) {
  const dayT = smoothstep(5, 19, hour);
  const az = lerp(-0.55 * Math.PI, 0.55 * Math.PI, dayT);
  const elT = Math.max(0, Math.min(1, (hour - 5) / 14));
  const el = Math.sin(elT * Math.PI) * 0.82 + 0.06;
  const R = 28;
  const y = Math.sin(el) * R + 4;
  const horiz = Math.cos(el) * R;
  return new THREE.Vector3(Math.cos(az) * horiz, y, Math.sin(az) * horiz * 0.65 + 6);
}

function shadowRadiusFromElevation(elevation) {
  return lerp(8, 2.5, Math.pow(Math.max(0, elevation), 0.55));
}

export function minutesToLabel(minutes) {
  const m = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function labelToMinutes(label) {
  const [h, min] = label.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(min)) return 0;
  return Math.max(0, Math.min(MINUTES_PER_DAY - 1, h * 60 + min));
}

/**
 * @param {{ scene: THREE.Scene, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, fill: THREE.DirectionalLight, lerpMs?: number }} opts
 */
export function createTimeOfDaySystem({ scene, sun, hemi, fill, lerpMs = 300 }) {
  let targetMinutes = 14 * 60 + 35;
  let currentMinutes = targetMinutes;
  let lastSnap = performance.now();

  const _sunCol = new THREE.Color();
  const _bg = new THREE.Color();
  const _hemiSky = new THREE.Color();
  const _hemiGround = new THREE.Color();
  const _fillCol = new THREE.Color();

  function createState() {
    return {
      sunPosition: new THREE.Vector3(),
      sunColor: new THREE.Color(),
      background: new THREE.Color(),
      hemiSky: new THREE.Color(),
      hemiGround: new THREE.Color(),
      fillColor: new THREE.Color(),
      sunIntensity: 0,
      hemiIntensity: 0,
      fillIntensity: 0,
      shadowRadius: 0,
    };
  }

  function evaluate(minutes, out) {
    const hour = minutes / 60;
    const sunPos = sunPositionFromHour(hour);
    const el = sunPos.y / 32;

    _sunCol.copy(sampleKeyframes(KEY_SUN_COL, hour, 'c'));
    const sunI = sampleKeyframes(KEY_SUN_COL, hour, 'i');
    _bg.copy(sampleKeyframes(KEY_BG, hour, 'c'));
    _hemiSky.copy(sampleKeyframes(KEY_HEMI, hour, 'sky'));
    _hemiGround.copy(sampleKeyframes(KEY_HEMI, hour, 'ground'));
    const hemiI = sampleKeyframes(KEY_HEMI, hour, 'i');
    _fillCol.copy(sampleKeyframes(KEY_FILL, hour, 'c'));
    const fillI = sampleKeyframes(KEY_FILL, hour, 'i');

    const shadowR = shadowRadiusFromElevation(el);

    out.sunPosition.copy(sunPos);
    out.sunColor.copy(_sunCol);
    out.sunIntensity = sunI;
    out.background.copy(_bg);
    out.hemiSky.copy(_hemiSky);
    out.hemiGround.copy(_hemiGround);
    out.hemiIntensity = hemiI;
    out.fillColor.copy(_fillCol);
    out.fillIntensity = fillI;
    out.shadowRadius = shadowR;
    return out;
  }

  const targetState = createState();
  const currentState = createState();
  evaluate(targetMinutes, targetState);
  evaluate(currentMinutes, currentState);

  function applyState(state) {
    sun.position.copy(state.sunPosition);
    sun.color.copy(state.sunColor);
    sun.intensity = state.sunIntensity;
    sun.shadow.radius = state.shadowRadius;
    hemi.color.copy(state.hemiSky);
    hemi.groundColor.copy(state.hemiGround);
    hemi.intensity = state.hemiIntensity;
    fill.color.copy(state.fillColor);
    fill.intensity = state.fillIntensity;
    scene.background.copy(state.background);
  }

  function setMinutes(minutes, instant = false) {
    targetMinutes = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    evaluate(targetMinutes, targetState);
    if (instant) {
      currentMinutes = targetMinutes;
      evaluate(targetMinutes, currentState);
      applyState(currentState);
    }
    lastSnap = performance.now();
  }

  function getMinutes() {
    return Math.round(currentMinutes);
  }

  function update(dt) {
    if (Math.abs(currentMinutes - targetMinutes) < 0.5) {
      currentMinutes = targetMinutes;
      evaluate(targetMinutes, currentState);
    } else {
      const blend = Math.min(1, dt / lerpMs);
      currentMinutes = lerp(currentMinutes, targetMinutes, blend);
      evaluate(currentMinutes, currentState);
    }
    applyState(currentState);
  }

  setMinutes(targetMinutes, true);

  return { setMinutes, getMinutes, update, minutesToLabel };
}

export const TIME_PRESETS = [
  { label: 'Dawn', minutes: 6 * 60 },
  { label: 'Noon', minutes: 12 * 60 },
  { label: 'Golden hour', minutes: 18 * 60 + 30 },
  { label: 'Night', minutes: 22 * 60 },
];
