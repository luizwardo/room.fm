/**
 * Analog clock + presets for time-of-day control.
 * Drag hour or minute hand (or scrub the dial ring) to set scene time.
 */
import { minutesToLabel, TIME_PRESETS } from './timeOfDay.js';

export function createClockUI(panelEl, { onTimeChange, initialMinutes = 14 * 60 + 35 }) {
  let minutes = initialMinutes;
  let dragging = null; // 'minute' | 'hour' | 'ring'

  const section = document.createElement('div');
  section.className = 'panel-section';
  section.innerHTML = `
    <div class="section-title">Time of day</div>
    <div class="clock-wrap">
      <svg class="clock" viewBox="0 0 120 120" aria-label="Time of day clock">
        <circle class="clock-face" cx="60" cy="60" r="54" />
        <g class="clock-ticks"></g>
        <circle class="clock-ring-hit" cx="60" cy="60" r="48" />
        <line class="hand hour-hand" x1="60" y1="60" x2="60" y2="34" />
        <line class="hand minute-hand" x1="60" y1="60" x2="60" y2="22" />
        <circle class="hand-hub" cx="60" cy="60" r="4" />
        <circle class="hand-hit hour-hit" cx="60" cy="34" r="9" />
        <circle class="hand-hit minute-hit" cx="60" cy="22" r="9" />
      </svg>
      <div class="time-label">14:35</div>
      <div class="presets"></div>
      <input type="range" class="time-scrub" min="0" max="1439" value="875" aria-label="Scrub time of day" />
    </div>
  `;
  panelEl.appendChild(section);

  const svg = section.querySelector('.clock');
  const ticksG = section.querySelector('.clock-ticks');
  const hourHand = section.querySelector('.hour-hand');
  const minuteHand = section.querySelector('.minute-hand');
  const hourHit = section.querySelector('.hour-hit');
  const minuteHit = section.querySelector('.minute-hit');
  const ringHit = section.querySelector('.clock-ring-hit');
  const timeLabel = section.querySelector('.time-label');
  const scrub = section.querySelector('.time-scrub');
  const presetsEl = section.querySelector('.presets');

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    const x1 = 60 + Math.cos(a) * 46;
    const y1 = 60 + Math.sin(a) * 46;
    const x2 = 60 + Math.cos(a) * (i % 3 === 0 ? 38 : 42);
    const y2 = 60 + Math.sin(a) * (i % 3 === 0 ? 38 : 42);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', x1); line.setAttribute('y1', y1);
    line.setAttribute('x2', x2); line.setAttribute('y2', y2);
    line.setAttribute('class', i % 3 === 0 ? 'tick major' : 'tick');
    ticksG.appendChild(line);
  }

  TIME_PRESETS.forEach(({ label, minutes: m }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.textContent = label;
    btn.addEventListener('click', () => setMinutes(m));
    presetsEl.appendChild(btn);
  });

  function setMinutes(m, fromScrub = false) {
    minutes = ((m % 1440) + 1440) % 1440;
    if (!fromScrub) scrub.value = minutes;
    renderHands();
    timeLabel.textContent = minutesToLabel(minutes);
    onTimeChange(minutes);
  }

  function renderHands() {
    const h = minutes / 60;
    const min = minutes % 60;
    const minAng = (min / 60) * Math.PI * 2 - Math.PI / 2;
    const hourAng = ((h % 12) / 12) * Math.PI * 2 + (min / 60) * (Math.PI * 2 / 12) - Math.PI / 2;
    const mx = 60 + Math.cos(minAng) * 34;
    const my = 60 + Math.sin(minAng) * 34;
    const hx = 60 + Math.cos(hourAng) * 22;
    const hy = 60 + Math.sin(hourAng) * 22;
    minuteHand.setAttribute('x2', mx);
    minuteHand.setAttribute('y2', my);
    hourHand.setAttribute('x2', hx);
    hourHand.setAttribute('y2', hy);
    minuteHit.setAttribute('cx', mx);
    minuteHit.setAttribute('cy', my);
    hourHit.setAttribute('cx', hx);
    hourHit.setAttribute('cy', hy);
  }

  function pointerToMinutes(clientX, clientY) {
    const pt = svg.createSVGPoint();
    pt.x = clientX; pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return minutes;
    const loc = pt.matrixTransform(ctm.inverse());
    const dx = loc.x - 60;
    const dy = loc.y - 60;
    let ang = Math.atan2(dy, dx) + Math.PI / 2;
    if (ang < 0) ang += Math.PI * 2;
    const totalMin = (ang / (Math.PI * 2)) * 1440;
    return Math.round(totalMin) % 1440;
  }

  function onPointerDown(e, mode) {
    e.preventDefault();
    dragging = mode;
    svg.setPointerCapture(e.pointerId);
    if (mode === 'ring' || mode === 'minute') setMinutes(pointerToMinutes(e.clientX, e.clientY));
  }

  function onPointerMove(e) {
    if (!dragging) return;
    let m = pointerToMinutes(e.clientX, e.clientY);
    if (dragging === 'hour') {
      const minPart = minutes % 60;
      const h = Math.floor(m / 60) % 24;
      m = h * 60 + minPart;
    }
    setMinutes(m);
  }

  function onPointerUp(e) {
    if (!dragging) return;
    dragging = null;
    try { svg.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
  }

  minuteHit.addEventListener('pointerdown', (e) => onPointerDown(e, 'minute'));
  hourHit.addEventListener('pointerdown', (e) => onPointerDown(e, 'hour'));
  ringHit.addEventListener('pointerdown', (e) => onPointerDown(e, 'ring'));
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerUp);

  scrub.addEventListener('input', () => setMinutes(Number(scrub.value), true));

  setMinutes(initialMinutes);

  return {
    setMinutes,
    getMinutes: () => minutes,
  };
}
