// Height field, ground queries, colliders and line-of-sight tests.
import * as THREE from 'three';
import { makeNoise, smoothstep, lerp, clamp, saturate } from './util.js';
import { WORLD, wadiX, ROAD, roadZ, BRIDGE, VILLAGE, CAMP, BORDER_Z } from './layout.js';

const N = makeNoise(20270101);
const N2 = makeNoise(777);

// How far the mountains have risen at a point (0 on the valley floor).
function mountainMask(x, z) {
  const d = Math.abs(x - wadiX(z));
  const w = 24 + 40 * (1 - smoothstep(-60, 380, z));
  return { d, w, m: smoothstep(w, w + 150, d) };
}
const mountainAmount = (z) => smoothstep(-175, 30, z);
const streamAmount = (z) => 1 - smoothstep(120, 190, z);

function rawHeight(x, z) {
  const { d, m } = mountainMask(x, z);
  const A = mountainAmount(z);
  const t = smoothstep(-150, 430, z);
  let h = 100 * Math.pow(t, 1.15);
  h += A * m * (55 + 75 * N.ridged(x * 0.006 + 3.1, z * 0.006, 4));
  h += N.fbm(x * 0.012, z * 0.012, 4) * (3 + 22 * m * A);
  h += N.fbm(x * 0.055 + 9, z * 0.055, 3) * (0.5 + 3.2 * m * A);
  h += N2.fbm(x * 0.02, z * 0.02, 3) * 1.5 * (1 - A);
  // Rising ground beyond the border so the pass reads as a saddle.
  h += smoothstep(BORDER_Z + 8, 440, z) * 26;

  // Farm terraces on the middle slopes.
  const tm = smoothstep(0.07, 0.17, m) * (1 - smoothstep(0.42, 0.58, m)) *
    smoothstep(135, 165, z) * (1 - smoothstep(318, 345, z)) *
    smoothstep(-0.25, 0.1, N2.noise(x * 0.013, z * 0.013));
  if (tm > 0.001) {
    const s = 2.7, q = h / s, f = q - Math.floor(q);
    h = lerp(h, (Math.floor(q) + smoothstep(0.78, 1, f)) * s, tm);
  }

  // Stream bed cut into the wadi floor.
  h -= (1 - smoothstep(2.5, 9.5, d)) * 2.6 * streamAmount(z);

  // Road embankment across the plain, open where the bridge spans the wadi.
  const dz = Math.abs(z - roadZ(x));
  if (dz < 30) {
    const f = (1 - smoothstep(7, 26, dz)) * smoothstep(BRIDGE.half - 8, BRIDGE.half + 3, Math.abs(x - BRIDGE.x));
    h = lerp(h, ROAD.height, f);
  }
  // Level ground for the village and the camp.
  const dv = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
  if (dv < VILLAGE.r + 30) h = lerp(h, 1.3, 1 - smoothstep(VILLAGE.r - 18, VILLAGE.r + 25, dv));
  const dc = Math.hypot(x - CAMP.x, z - CAMP.z);
  if (dc < CAMP.r + 16) h = lerp(h, campLevel, 1 - smoothstep(CAMP.r - 2, CAMP.r + 14, dc));
  return h;
}
// The camp sits on a levelled bench; its height is the average of the slope
// just outside the levelled disc (those samples do not read campLevel).
let campLevel = 0;
campLevel = (rawHeight(CAMP.x - CAMP.r - 20, CAMP.z) + rawHeight(CAMP.x + CAMP.r + 20, CAMP.z)) * 0.5;

export class Terrain {
  constructor() {
    const { minX, maxX, minZ, maxZ, cell } = WORLD;
    this.nx = Math.round((maxX - minX) / cell) + 1;
    this.nz = Math.round((maxZ - minZ) / cell) + 1;
    this.h = new Float32Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < this.nx; i++) {
        this.h[j * this.nx + i] = rawHeight(minX + i * cell, minZ + j * cell);
      }
    }
    this.colliders = new Map(); // spatial hash of solid things
    this.bushes = new Map();
    this.lit = []; // static pools of light {x,z,r,k}
    this.cellSize = 12;
    this.bridgeY = ROAD.height + 0.05;
  }

  heightAt(x, z) {
    const { minX, minZ, cell } = WORLD;
    let fx = (x - minX) / cell, fz = (z - minZ) / cell;
    fx = clamp(fx, 0, this.nx - 1.001); fz = clamp(fz, 0, this.nz - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const u = fx - i, v = fz - j, k = j * this.nx + i;
    const h = this.h;
    return lerp(lerp(h[k], h[k + 1], u), lerp(h[k + this.nx], h[k + this.nx + 1], u), v);
  }

  // Gradient of the height field (rise per metre along x and z).
  gradAt(x, z, out) {
    const e = 1.25;
    out.x = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    out.z = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return out;
  }

  onBridge(x, z) {
    return Math.abs(x - BRIDGE.x) < BRIDGE.half + 1 && Math.abs(z - roadZ(x)) < ROAD.halfWidth;
  }

  // Walkable surface under a body whose feet are at height y.
  groundAt(x, z, y = -1e9) {
    const g = this.heightAt(x, z);
    if (y > this.bridgeY - 1.3 && this.onBridge(x, z)) return Math.max(g, this.bridgeY);
    return g;
  }

  // Depth of stream water at a point (0 when dry).
  waterDepth(x, z) {
    const s = streamAmount(z);
    if (s < 0.05) return 0;
    const d = Math.abs(x - wadiX(z));
    if (d > 7) return 0;
    const surface = this.heightAt(wadiX(z), z) + 0.55;
    return Math.max(0, surface - this.heightAt(x, z));
  }
  waterLevel(z) { return this.heightAt(wadiX(z), z) + 0.55; }

  info(x, z) {
    const mm = mountainMask(x, z);
    return { ...mm, A: mountainAmount(z), stream: streamAmount(z), roadDz: Math.abs(z - roadZ(x)) };
  }

  // ---- solid obstacles -------------------------------------------------
  _key(cx, cz) { return cx * 4096 + cz; }
  _insert(map, x, z, r, item) {
    const c = this.cellSize;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c);
    const z0 = Math.floor((z - r) / c), z1 = Math.floor((z + r) / c);
    for (let a = x0; a <= x1; a++) for (let b = z0; b <= z1; b++) {
      const k = this._key(a, b);
      let list = map.get(k);
      if (!list) map.set(k, (list = []));
      list.push(item);
    }
  }
  addCircle(x, z, r, h = 3, sight = true) {
    this._insert(this.colliders, x, z, r, { t: 0, x, z, r, top: this.heightAt(x, z) + h, sight });
  }
  addBox(x, z, hw, hd, rot = 0, h = 4, sight = true) {
    const item = { t: 1, x, z, hw, hd, c: Math.cos(rot), s: Math.sin(rot), top: this.heightAt(x, z) + h, sight };
    this._insert(this.colliders, x, z, Math.hypot(hw, hd), item);
  }
  addBush(x, z, r) { this._insert(this.bushes, x, z, r, { x, z, r }); }
  addLit(x, z, r, k = 1) { this.lit.push({ x, z, r, k }); }

  // Push a circle of radius rad out of anything solid. Mutates pos (x,z).
  resolve(pos, rad, feetY) {
    const c = this.cellSize;
    const list = this.colliders.get(this._key(Math.floor(pos.x / c), Math.floor(pos.z / c)));
    if (!list) return false;
    let hit = false;
    for (let n = 0; n < list.length; n++) {
      const o = list[n];
      if (feetY > o.top - 0.2) continue;
      if (o.t === 0) {
        const dx = pos.x - o.x, dz = pos.z - o.z, rr = o.r + rad;
        const d2 = dx * dx + dz * dz;
        if (d2 < rr * rr) {
          const d = Math.sqrt(d2) || 0.001;
          pos.x = o.x + (dx / d) * rr; pos.z = o.z + (dz / d) * rr; hit = true;
        }
      } else {
        const dx = pos.x - o.x, dz = pos.z - o.z;
        const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c;
        const px = o.hw + rad - Math.abs(lx), pz = o.hd + rad - Math.abs(lz);
        if (px > 0 && pz > 0) {
          let nx = lx, nz = lz;
          if (px < pz) nx = Math.sign(lx || 1) * (o.hw + rad); else nz = Math.sign(lz || 1) * (o.hd + rad);
          pos.x = o.x + nx * o.c + nz * o.s; pos.z = o.z - nx * o.s + nz * o.c; hit = true;
        }
      }
    }
    return hit;
  }

  _insideSolid(x, y, z) {
    const c = this.cellSize;
    const list = this.colliders.get(this._key(Math.floor(x / c), Math.floor(z / c)));
    if (!list) return false;
    for (let n = 0; n < list.length; n++) {
      const o = list[n];
      if (!o.sight || y > o.top) continue;
      const dx = x - o.x, dz = z - o.z;
      if (o.t === 0) { if (dx * dx + dz * dz < o.r * o.r) return true; }
      else {
        const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c;
        if (Math.abs(lx) < o.hw && Math.abs(lz) < o.hd) return true;
      }
    }
    return false;
  }

  // True when nothing solid lies between two points.
  clearLine(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.max(2, Math.ceil(len / 0.9));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = ax + dx * t, y = ay + dy * t, z = az + dz * t;
      if (this.heightAt(x, z) > y) return false;
      if (this._insideSolid(x, y, z)) return false;
    }
    return true;
  }

  // First point where a ray meets the ground. Returns distance or -1.
  rayGround(ox, oy, oz, dx, dy, dz, maxDist, step = 1) {
    let prev = 0;
    for (let t = step; t <= maxDist; t += step) {
      const y = oy + dy * t;
      if (y <= this.heightAt(ox + dx * t, oz + dz * t)) {
        let lo = prev, hi = t;
        for (let k = 0; k < 5; k++) {
          const mid = (lo + hi) / 2;
          if (oy + dy * mid <= this.heightAt(ox + dx * mid, oz + dz * mid)) hi = mid; else lo = mid;
        }
        return hi;
      }
      prev = t;
    }
    return -1;
  }

  bushAt(x, z) {
    const c = this.cellSize;
    const list = this.bushes.get(this._key(Math.floor(x / c), Math.floor(z / c)));
    if (!list) return false;
    for (let n = 0; n < list.length; n++) {
      const o = list[n], dx = x - o.x, dz = z - o.z;
      if (dx * dx + dz * dz < o.r * o.r) return true;
    }
    return false;
  }

  // Strength of fixed lighting at a point, 0..1.
  litAt(x, z) {
    let v = 0;
    for (let n = 0; n < this.lit.length; n++) {
      const o = this.lit[n];
      const d = Math.hypot(x - o.x, z - o.z);
      if (d < o.r) v = Math.max(v, o.k * (1 - smoothstep(o.r * 0.55, o.r, d)));
    }
    return v;
  }

  // ---- mesh ------------------------------------------------------------
  buildMesh(detailTex, normalTex) {
    const { minX, minZ, cell } = WORLD;
    const { nx, nz } = this;
    const pos = new Float32Array(nx * nz * 3);
    const nor = new Float32Array(nx * nz * 3);
    const col = new Float32Array(nx * nz * 3);
    const uv = new Float32Array(nx * nz * 2);
    const g = { x: 0, z: 0 };
    const rock = [0.13, 0.115, 0.105], earth = [0.24, 0.185, 0.13], sand = [0.27, 0.215, 0.15];
    const grass = [0.1, 0.15, 0.06], gravel = [0.27, 0.255, 0.23], terr = [0.08, 0.14, 0.05];
    const c = [0, 0, 0];
    const mix = (a, t) => { c[0] = lerp(c[0], a[0], t); c[1] = lerp(c[1], a[1], t); c[2] = lerp(c[2], a[2], t); };
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i, x = minX + i * cell, z = minZ + j * cell;
        pos[k * 3] = x; pos[k * 3 + 1] = this.h[k]; pos[k * 3 + 2] = z;
        this.gradAt(x, z, g);
        const inv = 1 / Math.hypot(g.x, 1, g.z);
        nor[k * 3] = -g.x * inv; nor[k * 3 + 1] = inv; nor[k * 3 + 2] = -g.z * inv;
        uv[k * 2] = x / 7; uv[k * 2 + 1] = z / 7;
        const slope = 1 - inv;
        const inf = this.info(x, z);
        c[0] = earth[0]; c[1] = earth[1]; c[2] = earth[2];
        mix(sand, (1 - inf.A) * 0.85);
        const gn = N2.fbm(x * 0.03 + 40, z * 0.03, 3);
        mix(grass, saturate(gn * 1.6 + 0.25) * (0.35 + 0.4 * inf.A) * (1 - smoothstep(0.1, 0.3, slope)));
        // Flat shelves in the terrace band are planted.
        const band = smoothstep(0.07, 0.17, inf.m) * (1 - smoothstep(0.42, 0.58, inf.m)) * smoothstep(135, 165, z) * (1 - smoothstep(318, 345, z));
        mix(terr, band * (1 - smoothstep(0.02, 0.12, slope)) * 0.8);
        mix(grass, (1 - smoothstep(6, 22, inf.d)) * inf.stream * 0.55);
        mix(gravel, (1 - smoothstep(3, 9, inf.d)) * (0.5 + 0.5 * inf.stream) * 0.8);
        mix(rock, smoothstep(0.16, 0.36, slope));
        const v = 0.86 + 0.28 * N.fbm(x * 0.09, z * 0.09, 2);
        col[k * 3] = c[0] * v; col[k * 3 + 1] = c[1] * v; col[k * 3 + 2] = c[2] * v;
      }
    }
    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
    let q = 0;
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, d = a + nx, e = d + 1;
      idx[q++] = a; idx[q++] = d; idx[q++] = b; idx[q++] = b; idx[q++] = d; idx[q++] = e;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, map: detailTex, normalMap: normalTex, roughness: 0.96, metalness: 0,
      normalScale: new THREE.Vector2(0.7, 0.7),
    });
    // Two scales of the detail texture hide the tiling.
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
        #ifdef USE_MAP
          float d1 = texture2D(map, vMapUv).r;
          float d2 = texture2D(map, vMapUv * 0.137 + 0.31).g;
          float d3 = texture2D(map, vMapUv * 4.3).b;
          diffuseColor.rgb *= mix(0.78, 1.18, d1) * mix(0.74, 1.2, d2) * mix(0.9, 1.08, d3);
        #endif`);
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }
}
