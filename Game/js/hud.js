// Heads-up display: compass, awareness eye, threat arcs, minimap, prompts.
import { WORLD, roadZ, ROAD } from './layout.js';
import { TAU, clamp, wrapAngle, lerp } from './util.js';

const $ = (id) => document.getElementById(id);
const MAP_SCALE = 2; // metres per map pixel

export class Hud {
  constructor() {
    this.el = $('hud');
    this.compass = $('compass').getContext('2d');
    this.threat = $('threat').getContext('2d');
    this.map = $('map').getContext('2d');
    this.eye = $('eye'); this.eyeText = $('eyeText');
    this.subT = 0; this.toastT = 0; this.hintT = 0; this.hintsSeen = new Set(); this.lastEye = '';
  }

  show(on) { this.el.hidden = !on; }

  // Paint the whole world once: relief shading, water, road, buildings.
  buildMap(T, shapes) {
    const w = Math.round((WORLD.maxX - WORLD.minX) / MAP_SCALE), h = Math.round((WORLD.maxZ - WORLD.minZ) / MAP_SCALE);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'), img = x.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const wx = WORLD.minX + i * MAP_SCALE, wz = WORLD.minZ + j * MAP_SCALE;
      const e = T.heightAt(wx, wz), sh = clamp(0.5 + (T.heightAt(wx - 3, wz - 3) - T.heightAt(wx + 3, wz + 3)) * 0.09, 0.15, 1);
      const k = (j * w + i) * 4, hi = clamp(e / 140, 0, 1);
      let r = lerp(40, 74, hi) * sh * 1.5, g = lerp(52, 78, hi) * sh * 1.5, b = lerp(58, 92, hi) * sh * 1.5;
      if (T.waterDepth(wx, wz) > 0.05) { r = 36; g = 96; b = 138; }
      img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const mx = (v) => (v - WORLD.minX) / MAP_SCALE, mz = (v) => (v - WORLD.minZ) / MAP_SCALE;
    x.strokeStyle = '#b9b2a0'; x.lineWidth = ROAD.halfWidth * 2 / MAP_SCALE; x.beginPath();
    for (let px = WORLD.minX; px <= WORLD.maxX; px += 6) x.lineTo(mx(px), mz(roadZ(px)));
    x.stroke();
    for (const s of shapes) {
      x.save(); x.translate(mx(s.x), mz(s.z));
      if (s.t === 'circle') { x.fillStyle = '#c9bfa6'; x.beginPath(); x.arc(0, 0, s.r / MAP_SCALE, 0, TAU); x.fill(); }
      else if (s.t === 'tower') { x.fillStyle = '#ffd98a'; x.fillRect(-1.5, -1.5, 3, 3); }
      else { x.rotate(-s.rot); x.fillStyle = s.t === 'bridge' ? '#d4cdbb' : '#c9bfa6'; x.fillRect(-s.hw / MAP_SCALE, -s.hd / MAP_SCALE, (s.hw * 2) / MAP_SCALE, (s.hd * 2) / MAP_SCALE); }
      x.restore();
    }
    this.mapImg = c;
  }

  update(dt, s) {
    // ---- compass ----
    const c = this.compass, W = 600, H = 46, ppr = 170; // pixels per radian
    c.clearRect(0, 0, W, H);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const marks = [[Math.PI, 'ش'], [Math.PI / 2, 'ق'], [0, 'ج'], [-Math.PI / 2, 'غ']];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU, rel = wrapAngle(a - s.camYaw), x = W / 2 - rel * ppr;
      if (x < 20 || x > W - 20) continue;
      const fade = 1 - Math.abs(x - W / 2) / (W / 2);
      c.fillStyle = `rgba(219,229,246,${0.5 * fade})`;
      c.fillRect(x - 0.5, 26, 1, k % 6 === 0 ? 0 : k % 3 === 0 ? 9 : 5);
    }
    c.font = '700 17px Tajawal, Tahoma, sans-serif';
    for (const [a, label] of marks) {
      const rel = wrapAngle(a - s.camYaw), x = W / 2 - rel * ppr;
      if (x < 20 || x > W - 20) continue;
      c.fillStyle = `rgba(219,229,246,${1 - Math.abs(x - W / 2) / (W / 2)})`;
      c.fillText(label, x, 30);
    }
    // objective marker
    const dx = s.goal.x - s.x, dz = s.goal.z - s.z, dist = Math.hypot(dx, dz);
    const rel = wrapAngle(Math.atan2(dx, dz) - s.camYaw);
    const ox = clamp(W / 2 - rel * ppr, 26, W - 26);
    c.fillStyle = '#e9b452';
    c.beginPath(); c.moveTo(ox, 2); c.lineTo(ox + 7, 9); c.lineTo(ox, 16); c.lineTo(ox - 7, 9); c.closePath(); c.fill();
    c.font = '700 13px Tajawal, Tahoma, sans-serif'; c.direction = 'ltr';
    c.fillText(`${Math.round(dist)} م`, clamp(ox, 60, W - 60) + (ox > W / 2 ? -34 : 34), 10);
    c.fillStyle = 'rgba(219,229,246,0.9)'; c.fillRect(W / 2 - 0.75, 20, 1.5, 6);

    // ---- awareness eye ----
    const state = s.level === 2 ? 'alert' : s.detect > 0.08 || s.level === 1 ? 'watch' : 'hidden';
    const label = s.level === 2 ? 'مطاردة!' : s.detect > 0.55 ? 'قرّبوا يشوفونك' : s.detect > 0.08 ? 'أحد ينتبه' : s.level === 1 ? 'يدوّرون عليك' : s.cover ? 'مختبي' : 'ما أحد شايفك';
    this.eye.style.setProperty('--open', (0.12 + 0.88 * (s.level === 2 ? 1 : s.detect)).toFixed(3));
    if (state + label !== this.lastEye) { this.eye.dataset.state = state; this.eyeText.textContent = label; this.lastEye = state + label; }

    // ---- threat arcs around the screen centre ----
    const t = this.threat; t.clearRect(0, 0, 420, 420);
    for (const th of s.threats) {
      const a = -Math.PI / 2 - wrapAngle(Math.atan2(th.x - s.x, th.z - s.z) - s.camYaw);
      const v = clamp(th.v, 0, 1);
      t.strokeStyle = v >= 1 ? `rgba(255,77,58,0.95)` : `rgba(233,180,82,${0.35 + v * 0.6})`;
      t.lineWidth = 5; t.lineCap = 'round';
      t.beginPath(); t.arc(210, 210, 170, a - 0.09 - v * 0.2, a + 0.09 + v * 0.2); t.stroke();
    }

    // ---- minimap ----
    const m = this.map, R = 100, view = 78, sc = R / view;
    m.save(); m.clearRect(0, 0, 200, 200);
    m.beginPath(); m.arc(R, R, R - 1, 0, TAU); m.clip();
    m.fillStyle = '#0b1220'; m.fillRect(0, 0, 200, 200);
    m.translate(R, R); m.rotate(s.camYaw - Math.PI); m.scale(sc, sc);
    m.imageSmoothingEnabled = true;
    m.globalAlpha = 0.85;
    m.drawImage(this.mapImg, WORLD.minX - s.x, WORLD.minZ - s.z, WORLD.maxX - WORLD.minX, WORLD.maxZ - WORLD.minZ);
    m.globalAlpha = 1;
    if (s.showGuards) for (const g of s.guards) {
      const gx = g.x - s.x, gz = g.z - s.z;
      if (Math.hypot(gx, gz) > view + 8) continue;
      const hot = g.state === 'chase' ? '#ff4d3a' : g.state === 'patrol' || g.state === 'return' ? '#f1ead6' : '#e9b452';
      const a = Math.PI / 2 - g.view; // canvas angle of the facing (x right, z down)
      m.fillStyle = g.state === 'chase' ? 'rgba(255,77,58,0.25)' : 'rgba(241,234,214,0.16)';
      m.beginPath(); m.moveTo(gx, gz); m.arc(gx, gz, g.range, a - g.half, a + g.half); m.closePath(); m.fill();
      m.fillStyle = hot; m.beginPath(); m.arc(gx, gz, 2.2, 0, TAU); m.fill();
    }
    // goal: on the map, or pinned to the rim pointing the way
    {
      let gx = s.goal.x - s.x, gz = s.goal.z - s.z; const d = Math.hypot(gx, gz);
      if (d > view - 7) { gx *= (view - 7) / d; gz *= (view - 7) / d; }
      m.fillStyle = '#5fe39a'; m.beginPath(); m.arc(gx, gz, 3.4, 0, TAU); m.fill();
      m.strokeStyle = 'rgba(95,227,154,0.5)'; m.lineWidth = 1.2; m.beginPath(); m.arc(gx, gz, 6 + (s.time * 6) % 5, 0, TAU); m.stroke();
    }
    m.restore();
    // the player: an arrow showing which way the body faces
    m.save(); m.translate(R, R); m.rotate(-(s.yaw - s.camYaw));
    m.fillStyle = '#e9b452'; m.beginPath(); m.moveTo(0, -8); m.lineTo(5.5, 6); m.lineTo(0, 3); m.lineTo(-5.5, 6); m.closePath(); m.fill();
    m.restore();

    // ---- status ----
    const st = $('stamina');
    st.style.transform = `scaleX(${(s.stamina / 100).toFixed(3)})`;
    st.classList.toggle('low', s.tired);
    $('chipStance').textContent = s.crouch ? 'منحني' : s.sprint ? 'يركض' : 'واقف';
    $('chipCover').hidden = !s.cover;
    $('chipLight').hidden = s.lit < 0.5;
    $('zone').textContent = s.zone;

    if (this.subT > 0) { this.subT -= dt; if (this.subT <= 0) $('sub').hidden = true; }
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) $('toast').hidden = true; }
    if (this.hintT > 0) { this.hintT -= dt; if (this.hintT <= 0) $('hint').hidden = true; }
  }

  subtitle(who, text) { $('subWho').textContent = who; $('subText').textContent = text; $('sub').hidden = false; this.subT = 3.6; }
  toast(text) { const t = $('toast'); t.hidden = true; void t.offsetWidth; t.textContent = text; t.hidden = false; this.toastT = 3.2; }
  // One-time tips. Returns false if this tip was already shown.
  hint(id, key, text) {
    if (this.hintsSeen.has(id) || this.hintT > 0.5) return false;
    this.hintsSeen.add(id);
    $('hintKey').textContent = key; $('hintText').textContent = text;
    const h = $('hint'); h.hidden = true; void h.offsetWidth; h.hidden = false; this.hintT = 7;
    return true;
  }
  prompt(text, fill = 0, key = 'E') {
    const p = $('prompt');
    if (!text) { p.hidden = true; return; }
    p.hidden = false; $('promptText').textContent = text; $('promptKey').textContent = key;
    $('promptFill').style.transform = `scaleX(${fill.toFixed(3)})`;
  }
  caption(title, sub) {
    const c = $('caption');
    if (!title) { c.hidden = true; return; }
    $('capTitle').textContent = title; $('capSub').textContent = sub || '';
    c.hidden = true; void c.offsetWidth; c.hidden = false;
  }
  bars(on) { $('bars').classList.toggle('on', on); }
}
