// Procedural textures drawn to canvases, so the game ships no image files.
import * as THREE from 'three';
import { mulberry32 } from './util.js';

// Tileable fractal value noise, values 0..1.
function tileNoise(size, seed, baseCells = 4, octaves = 5) {
  const rnd = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1, total = 0, cells = baseCells;
  for (let o = 0; o < octaves; o++) {
    const lat = new Float32Array(cells * cells);
    for (let i = 0; i < lat.length; i++) lat[i] = rnd();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * cells, y0 = Math.floor(fy), ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty), ya = y0 % cells, yb = (y0 + 1) % cells;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells, x0 = Math.floor(fx), tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx), xa = x0 % cells, xb = (x0 + 1) % cells;
        const a = lat[ya * cells + xa], b = lat[ya * cells + xb];
        const c = lat[yb * cells + xa], d = lat[yb * cells + xb];
        out[y * size + x] += amp * (a + (b - a) * sx + (c - a + (a - b - c + d) * sx) * sy);
      }
    }
    total += amp; amp *= 0.55; cells *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function finish(c, { srgb = true, repeat = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

// Cut-out textures thin out or turn into solid squares in their small mip
// levels. This builds the chain by hand, rescaling alpha at each level so the
// share of texels above the cut-off stays the same as in the full image.
function coverageMips(tex, cutoff) {
  const base = tex.image, levels = [base];
  const covOf = (d, k) => { let n = 0; const lim = cutoff * 255; for (let i = 3; i < d.length; i += 4) if (d[i] * k > lim) n++; return n / (d.length / 4); };
  const target = covOf(base.getContext('2d').getImageData(0, 0, base.width, base.height).data, 1);
  let raw = base;
  for (let size = base.width >> 1; size >= 1; size >>= 1) {
    const r = canvas(size, size), rc = r.getContext('2d');
    rc.imageSmoothingEnabled = true; rc.imageSmoothingQuality = 'high';
    rc.drawImage(raw, 0, 0, size, size);
    raw = r;
    const out = canvas(size, size), oc = out.getContext('2d');
    const img = rc.getImageData(0, 0, size, size), d = img.data;
    let lo = 0.2, hi = 8;
    for (let it = 0; it < 14; it++) { const mid = (lo + hi) / 2; if (covOf(d, mid) > target) hi = mid; else lo = mid; }
    const k = size <= 2 ? 0 : (lo + hi) / 2;
    for (let i = 3; i < d.length; i += 4) d[i] = Math.min(255, d[i] * k);
    oc.putImageData(img, 0, 0);
    levels.push(out);
  }
  tex.mipmaps = levels; tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

// Three independent noise fields packed into r, g, b.
export function detailTexture() {
  const s = 256, c = canvas(s, s), ctx = c.getContext('2d');
  const img = ctx.createImageData(s, s);
  const a = tileNoise(s, 11, 8, 5), b = tileNoise(s, 23, 4, 5), d = tileNoise(s, 37, 32, 3);
  for (let i = 0; i < s * s; i++) {
    img.data[i * 4] = a[i] * 255; img.data[i * 4 + 1] = b[i] * 255; img.data[i * 4 + 2] = d[i] * 255; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return finish(c, { srgb: false });
}

// Tangent-space normal map from a noise height field.
export function normalTexture(seed = 5, cells = 8, strength = 2.2) {
  const s = 256, c = canvas(s, s), ctx = c.getContext('2d');
  const img = ctx.createImageData(s, s);
  const h = tileNoise(s, seed, cells, 5);
  const at = (x, y) => h[((y + s) % s) * s + ((x + s) % s)];
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength * 8;
    const dy = (at(x, y + 1) - at(x, y - 1)) * strength * 8;
    const inv = 1 / Math.hypot(dx, dy, 1), i = (y * s + x) * 4;
    img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
    img.data[i + 1] = (-dy * inv * 0.5 + 0.5) * 255;
    img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return finish(c, { srgb: false });
}

// A cluster of small leaves on a clear background. The top-left corner is a
// solid patch that trunks and branches map to.
export function leafTexture(seed = 3, fine = false) {
  const s = 256, c = canvas(s, s), ctx = c.getContext('2d');
  const rnd = mulberry32(seed);
  const count = fine ? 420 : 170;
  for (let i = 0; i < count; i++) {
    const ang = rnd() * Math.PI * 2, rad = Math.sqrt(rnd()) * 116;
    const x = 128 + Math.cos(ang) * rad, y = 128 + Math.sin(ang) * rad;
    const L = fine ? 5 + rnd() * 5 : 12 + rnd() * 10, Wd = fine ? 2 + rnd() * 1.6 : 4.5 + rnd() * 4;
    const hue = 74 + rnd() * 34, lig = 17 + rnd() * 22, sat = 22 + rnd() * 20;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rnd() * Math.PI * 2);
    ctx.fillStyle = `hsl(${hue} ${sat}% ${lig}%)`;
    ctx.beginPath(); ctx.ellipse(0, 0, L, Wd, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `hsl(${hue} ${sat}% ${lig * 0.6}%)`; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(-L, 0); ctx.lineTo(L, 0); ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 14, 14);
  return coverageMips(finish(c, { repeat: false, aniso: 4 }), 0.38);
}

export function grassTexture() {
  const w = 128, h = 128, c = canvas(w, h), ctx = c.getContext('2d');
  const rnd = mulberry32(9);
  for (let i = 0; i < 26; i++) {
    const x = 8 + rnd() * (w - 16), lean = (rnd() - 0.5) * 46, top = 8 + rnd() * 70;
    const dry = rnd() < 0.45;
    const hue = dry ? 46 + rnd() * 14 : 78 + rnd() * 26, lig = dry ? 30 + rnd() * 18 : 18 + rnd() * 18;
    const g = ctx.createLinearGradient(0, h, 0, top);
    g.addColorStop(0, `hsl(${hue} 34% ${lig * 0.5}%)`); g.addColorStop(1, `hsl(${hue} 40% ${lig}%)`);
    ctx.fillStyle = g;
    const bw = 2.2 + rnd() * 2.6;
    ctx.beginPath();
    ctx.moveTo(x - bw, h);
    ctx.quadraticCurveTo(x - bw * 0.5 + lean * 0.4, (h + top) / 2, x + lean, top);
    ctx.quadraticCurveTo(x + bw * 0.5 + lean * 0.4, (h + top) / 2, x + bw, h);
    ctx.fill();
  }
  return coverageMips(finish(c, { repeat: false, aniso: 2 }), 0.35);
}

export function glowTexture() {
  const s = 128, c = canvas(s, s), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  return finish(c, { repeat: false, aniso: 1 });
}

export function mistTexture() {
  const s = 128, c = canvas(s, s), ctx = c.getContext('2d');
  const img = ctx.createImageData(s, s);
  const n = tileNoise(s, 81, 3, 4);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const r = Math.hypot(x - 64, y - 64) / 64;
    const a = Math.max(0, 1 - r) ** 1.6 * (0.35 + 0.65 * n[y * s + x]);
    const i = (y * s + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = a * 255;
  }
  ctx.putImageData(img, 0, 0);
  return finish(c, { repeat: false, aniso: 1 });
}

export function roadTexture() {
  const w = 256, h = 256, c = canvas(w, h), ctx = c.getContext('2d');
  const n = tileNoise(256, 55, 32, 3);
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = 34 + n[i] * 34;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v * 1.04; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  ctx.fillStyle = 'rgba(214,208,190,0.85)';
  ctx.fillRect(14, 0, 6, h); ctx.fillRect(w - 20, 0, 6, h);
  ctx.fillStyle = 'rgba(222,178,60,0.9)';
  ctx.fillRect(w / 2 - 3, 0, 6, h * 0.55);
  // worn tyre tracks
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(58, 0, 34, h); ctx.fillRect(w - 92, 0, 34, h);
  const t = finish(c);
  return t;
}

// Stucco / stone wall with a soft grime gradient.
export function wallTexture(seed = 14) {
  const s = 256, c = canvas(s, s), ctx = c.getContext('2d');
  const n = tileNoise(s, seed, 6, 5), m = tileNoise(s, seed + 1, 48, 2);
  const img = ctx.createImageData(s, s);
  for (let i = 0; i < s * s; i++) {
    const v = 170 + n[i] * 60 + (m[i] - 0.5) * 34;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return finish(c);
}

// A sign board with Arabic lettering.
export function signTexture(lines, { bg = '#1c4a2c', fg = '#f1ead6', w = 512, h = 256 } = {}) {
  const c = canvas(w, h), ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = fg; ctx.lineWidth = 8; ctx.strokeRect(12, 12, w - 24, h - 24);
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
  const size = Math.min(h / (lines.length + 0.6), 86);
  ctx.font = `700 ${size}px "Tajawal", "Cairo", "Noto Kufi Arabic", "Segoe UI", Tahoma, sans-serif`;
  lines.forEach((t, i) => ctx.fillText(t, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.12, w - 48));
  return finish(c, { repeat: false });
}
