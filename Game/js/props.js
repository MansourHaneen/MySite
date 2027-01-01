// Everything man-made: road, bridge, village, camp, towers, fence.
import * as THREE from 'three';
import { Geo, C } from './build.js';
import { signTexture } from './textures.js';
import {
  WORLD, wadiX, P, ROAD, roadZ, BRIDGE, VILLAGE, CAMP, START, BORDER_Z, DEALER, DEALER_DOOR,
  CHECKPOST, TOWERS, FAYFA_HOUSES,
} from './layout.js';
import { TAU, lerp } from './util.js';

const WARM = C('#ffb45a', 3.2), WARM_DIM = C('#ff9a3c', 1.3), COOL = C('#cfe0ff', 4.5), GREEN = C('#49ff8a', 2.6);
const RED = C('#ff2a1a', 4), DARK_GLASS = C('#0c1118');

export function buildProps(scene, T, tex, rnd) {
  const solid = new Geo(), glow = new Geo();
  const out = { lights: [], cones: [], towers: [], shapes: [], blinkers: [], parked: [], fire: null, signs: [] };
  const H = (x, z) => T.heightAt(x, z);
  const rot = (lx, lz, ry) => [lx * Math.cos(ry) + lz * Math.sin(ry), -lx * Math.sin(ry) + lz * Math.cos(ry)];

  // ---------------------------------------------------------------- road
  {
    const pos = [], uv = [], nor = [], idx = [];
    let n = 0;
    for (let x = WORLD.minX; x <= WORLD.maxX; x += 4) {
      const z = roadZ(x), dzdx = 0.12 * Math.cos(x * 0.012 + 1);
      const inv = 1 / Math.hypot(1, dzdx), nx = -dzdx * inv, nz = inv;
      const y = ROAD.height + 0.06;
      pos.push(x + nx * ROAD.halfWidth, y, z + nz * ROAD.halfWidth, x - nx * ROAD.halfWidth, y, z - nz * ROAD.halfWidth);
      nor.push(0, 1, 0, 0, 1, 0); uv.push(0, x / 9, 1, x / 9);
      if (n > 0) { const a = (n - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      n++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const road = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex.road, roughness: 0.72, metalness: 0.05, side: THREE.DoubleSide }));
    road.receiveShadow = true;
    scene.add(road);
  }

  // -------------------------------------------------------------- bridge
  {
    const bx = BRIDGE.x, bz = roadZ(bx), ry = -Math.atan(0.12 * Math.cos(bx * 0.012 + 1));
    const conc = C('#7d7a72'), concD = C('#5c5a55');
    solid.box(BRIDGE.half * 2 + 2, 0.8, ROAD.halfWidth * 2 + 1.4, bx, ROAD.height - 0.4, bz, conc, ry);
    for (const s of [-1, 1]) {
      const [ox, oz] = rot(0, s * (ROAD.halfWidth + 0.45), ry);
      solid.box(BRIDGE.half * 2 + 2, 0.85, 0.32, bx + ox, ROAD.height + 0.45, bz + oz, conc, ry);
      for (let k = -4; k <= 4; k++) {
        const [px, pz] = rot(k * 4.4, s * (ROAD.halfWidth + 0.45), ry);
        solid.box(0.4, 1.15, 0.42, bx + px, ROAD.height + 0.55, bz + pz, concD, ry);
      }
    }
    for (const s of [-1, 1]) {
      const [px, pz] = rot(s * 7.5, 0, ry);
      const base = H(bx + px, bz + pz) - 0.5;
      solid.box(1.3, ROAD.height - 0.7 - base, 8.6, bx + px, (ROAD.height - 0.7 + base) / 2, bz + pz, concD, ry);
      solid.box(2.2, 0.6, 9.6, bx + px, ROAD.height - 1.0, bz + pz, conc, ry);
      T.addBox(bx + px, bz + pz, 0.65, 4.3, ry, 8, true);
    }
    out.shapes.push({ t: 'bridge', x: bx, z: bz, hw: BRIDGE.half + 1, hd: ROAD.halfWidth, rot: ry });
  }

  // --------------------------------------------------------- power line
  {
    const tops = [];
    const wood = C('#3a2c20');
    for (let x = -308; x <= 308; x += 44) {
      if (Math.abs(x - BRIDGE.x) < 26) { tops.push(null); continue; }
      const z = roadZ(x) - 10.5, y = H(x, z);
      solid.cyl(0.09, 0.13, 8.6, x, y - 0.3, z, wood, 6);
      solid.box(0.12, 0.12, 2.4, x, y + 7.9, z, wood);
      tops.push([x, y + 8.0, z]);
      T.addCircle(x, z, 0.2, 8, false);
    }
    const lp = [];
    for (let i = 0; i < tops.length - 1; i++) {
      let a = tops[i], b = tops[i + 1];
      if (!a) continue;
      if (!b) { b = tops[i + 2]; if (!b) continue; }
      for (const off of [-1.05, 0, 1.05]) for (let s = 0; s < 10; s++) {
        const t0 = s / 10, t1 = (s + 1) / 10;
        const sag = (t) => -1.5 * 4 * t * (1 - t);
        lp.push(lerp(a[0], b[0], t0), lerp(a[1], b[1], t0) + sag(t0), lerp(a[2], b[2], t0) + off,
          lerp(a[0], b[0], t1), lerp(a[1], b[1], t1) + sag(t1), lerp(a[2], b[2], t1) + off);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    scene.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x05070a })));
  }

  // ---------------------------------------------------------- checkpoint
  {
    const cx = CHECKPOST.x, cz = CHECKPOST.z, y = ROAD.height;
    const white = C('#d8d4c8'), red = C('#a3261c'), steel = C('#4a4d52');
    // booth
    solid.box(2.6, 2.7, 2.6, cx + 1, y + 1.35, cz + 9, white);
    solid.box(3.0, 0.18, 3.0, cx + 1, y + 2.8, cz + 9, C('#2f4a3a'));
    glow.box(1.5, 0.8, 0.06, cx + 1, y + 1.7, cz + 7.68, WARM);
    T.addBox(cx + 1, cz + 9, 1.4, 1.4, 0, 3);
    out.shapes.push({ t: 'box', x: cx + 1, z: cz + 9, hw: 1.4, hd: 1.4, rot: 0 });
    // chicane barriers, red and white
    const barrier = (bx, bz) => {
      for (let k = 0; k < 4; k++) solid.box(0.95, 0.85, 0.5, bx - 1.45 + k * 0.97, y + 0.43, bz, k % 2 ? white : red);
      T.addBox(bx, bz, 1.95, 0.32, 0, 0.9, false);
    };
    barrier(cx - 7, cz - 2.3); barrier(cx + 7, cz + 2.3); barrier(cx - 14, cz + 2.6); barrier(cx + 14, cz - 2.6);
    // boom gate
    solid.cyl(0.12, 0.12, 1.2, cx - 1.5, y, cz + 4.9, steel, 8);
    for (let k = 0; k < 6; k++) solid.box(0.1, 0.1, 0.9, cx - 1.5, y + 1.1, cz + 4.4 - k * 0.9, k % 2 ? white : red);
    // traffic cones
    for (const [ox, oz] of [[-10, 0.2], [-4, -3.5], [4, 3.6], [10, -0.3]]) {
      solid.cone(0.2, 0.55, cx + ox, y, cz + oz, C('#d85a1a'), 8);
    }
    // floodlights
    for (const [ox, oz] of [[-11, 8.5], [11, -8.5]]) {
      const px = cx + ox, pz = cz + oz, py = H(px, pz);
      solid.cyl(0.1, 0.15, 9.5, px, py - 0.2, pz, steel, 8);
      solid.box(1.4, 0.3, 0.5, px, py + 9.3, pz, steel);
      glow.box(1.2, 0.1, 0.36, px, py + 9.1, pz, COOL);
      T.addCircle(px, pz, 0.25, 9, false);
      const dir = new THREE.Vector3(cx - px, -(py + 9 - y), cz - pz).normalize();
      out.lights.push({ kind: 'spot', x: px, y: py + 9, z: pz, dir, color: 0xd8e6ff, intensity: 900, range: 46, angle: 0.95, prio: 2 });
      out.cones.push({ x: px, y: py + 9, z: pz, dir, len: 17, angle: 0.62, color: 0xc9dcff, k: 0.22 });
    }
    T.addLit(cx, cz, 26, 1);
    // sign boards facing both approaches
    for (const s of [-1, 1]) {
      const sx = cx + s * 24, sz = cz + 7.6, sy = H(sx, sz);
      solid.cyl(0.06, 0.06, 2.6, sx - 0.9, sy, sz, steel, 6); solid.cyl(0.06, 0.06, 2.6, sx + 0.9, sy, sz, steel, 6);
      out.signs.push({ x: sx, y: sy + 2.2, z: sz, ry: s * Math.PI / 2, w: 2.4, h: 1.2, lines: ['نقطة تفتيش', 'خفّف السرعة'] });
    }
    out.parked.push({ kind: 'police', x: cx + 4, z: cz + 6.3, y, yaw: Math.PI / 2 + 0.12, flashing: true });
  }

  // ---------------------------------------------------------------- camp
  {
    const cx = CAMP.x, cz = CAMP.z, y = H(cx, cz);
    const khaki = C('#6a6244'), khakiD = C('#4f4a33'), wood = C('#4a3524'), crate = C('#5b5138');
    const tent = (x, z, ry) => {
      const R = 1.7, g = new THREE.CylinderGeometry(R, R, 4.4, 3);
      solid.add(g, solid._mat(x, y + R * 0.5 - 0.02, z, -Math.PI / 2, ry, 0), khaki);
      solid.box(0.06, 2.6, 0.06, x + Math.sin(ry) * 2.2, y + 1.3, z + Math.cos(ry) * 2.2, wood);
      T.addBox(x, z, 1.5, 2.2, ry, 2.5);
      out.shapes.push({ t: 'box', x, z, hw: 1.5, hd: 2.2, rot: ry });
    };
    tent(cx + 6.5, cz - 4, 0.5); tent(cx + 7.5, cz + 4.5, -0.4);
    // fire ring
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * TAU;
      solid.sphere(0.2, cx + Math.cos(a) * 0.75, y + 0.08, cz + Math.sin(a) * 0.75, C('#3b3936'), 1.2, 0.8, 1, 6);
    }
    for (let k = 0; k < 4; k++) solid.cyl(0.07, 0.08, 0.95, cx, y + 0.05, cz, C('#1c130d'), 6, 1.05, k * 1.6, 0);
    out.fire = { x: cx, y: y + 0.3, z: cz };
    out.lights.push({ kind: 'point', x: cx, y: y + 1.1, z: cz, color: 0xff8a3a, intensity: 55, range: 22, flicker: true, prio: 2 });
    T.addLit(cx, cz, 10.5, 0.9);
    T.addCircle(cx, cz, 0.9, 0.6, false);
    // crates, barrel, mast
    solid.box(1.1, 0.8, 0.8, cx - 3.2, y + 0.4, cz + 5.2, crate, 0.3); solid.box(0.9, 0.7, 0.9, cx - 2.2, y + 0.35, cz + 6.1, crate, -0.2);
    solid.box(0.9, 0.6, 0.7, cx - 2.9, y + 1.1, cz + 5.4, khakiD, 0.5);
    solid.cyl(0.32, 0.32, 0.95, cx - 4.4, y, cz + 4.4, C('#2f3d46'), 12);
    T.addBox(cx - 3, cz + 5.5, 1.3, 1.0, 0.2, 1.4);
    solid.cyl(0.04, 0.06, 9, cx + 10, y, cz + 0.5, C('#555a60'), 6);
    T.addCircle(cx + 10, cz + 0.5, 0.15, 9, false);
    out.blinkers.push({ x: cx + 10, y: y + 9.1, z: cz + 0.5, color: 0xff2211, period: 1.6 });
    out.parked.push({ kind: 'border', x: cx - 2.5, z: cz - 9.5, y: H(cx - 2.5, cz - 9.5), yaw: 1.9, flashing: false });
  }

  // -------------------------------------------------------------- towers
  for (const t of TOWERS) {
    const y = H(t.x, t.z), steel = C('#3d4043'), deck = C('#4d4638');
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      solid.cyl(0.09, 0.12, 8.8, t.x + sx * 1.35, y - 0.5, t.z + sz * 1.35, steel, 6);
      solid.cyl(0.05, 0.05, 2.6, t.x + sx * 1.45, y + 8.2, t.z + sz * 1.45, steel, 5);
    }
    for (let k = 0; k < 3; k++) {
      const yy = y + 1.2 + k * 2.5;
      solid.box(2.9, 0.07, 0.07, t.x, yy, t.z - 1.35, steel); solid.box(2.9, 0.07, 0.07, t.x, yy, t.z + 1.35, steel);
      solid.box(0.07, 0.07, 2.9, t.x - 1.35, yy, t.z, steel); solid.box(0.07, 0.07, 2.9, t.x + 1.35, yy, t.z, steel);
      solid.box(3.9, 0.06, 0.06, t.x, yy + 1.25, t.z - 1.35, steel, 0, 0, k % 2 ? 0.7 : -0.7);
      solid.box(3.9, 0.06, 0.06, t.x, yy + 1.25, t.z + 1.35, steel, 0, 0, k % 2 ? -0.7 : 0.7);
    }
    solid.box(3.5, 0.2, 3.5, t.x, y + 8.2, t.z, deck);
    for (const [ox, oz, w, d] of [[0, -1.7, 3.5, 0.08], [0, 1.7, 3.5, 0.08], [-1.7, 0, 0.08, 3.5], [1.7, 0, 0.08, 3.5]]) {
      solid.box(w, 0.9, d, t.x + ox, y + 8.75, t.z + oz, deck);
    }
    const roof = new THREE.ConeGeometry(2.9, 1.1, 4); roof.rotateY(Math.PI / 4); roof.translate(0, 0.55, 0);
    solid.add(roof, solid._mat(t.x, y + 10.75, t.z), C('#33382f'));
    T.addCircle(t.x, t.z, 2.0, 9, false);
    out.shapes.push({ t: 'tower', x: t.x, z: t.z });
    out.towers.push({ ...t, y: y + 9.9, ground: y });
  }

  // -------------------------------------------------------- border fence
  {
    const steel = C('#55585c'), wire = C('#2b2d30');
    const x0 = START.x - 118, x1 = START.x + 118, gap = START.x + 1.5;
    let prev = null;
    for (let x = x0; x <= x1; x += 4) {
      const y = H(x, BORDER_Z);
      const inGap = Math.abs(x - gap) < 3.5;
      const cur = [x, y];
      if (!inGap || Math.abs(x - gap) > 1.5) {
        solid.cyl(0.05, 0.06, 2.9, x, y - 0.2, BORDER_Z, steel, 5, inGap ? 0.5 : 0, 0, inGap ? 0.3 : 0);
        if (!inGap) solid.box(0.05, 0.05, 0.7, x, y + 2.75, BORDER_Z - 0.28, steel, 0, 0.7, 0);
      }
      if (prev && !(inGap || prev.gap)) {
        const dx = x - prev[0], dy = y - prev[1], len = Math.hypot(dx, dy), rz = Math.atan2(dy, dx);
        for (const hgt of [0.35, 0.85, 1.35, 1.85, 2.35, 2.75]) {
          solid.box(len, 0.025, 0.025, (x + prev[0]) / 2, (y + prev[1]) / 2 + hgt, BORDER_Z, wire, 0, 0, rz);
        }
        solid.box(len, 0.025, 0.025, (x + prev[0]) / 2, (y + prev[1]) / 2 + 2.95, BORDER_Z - 0.5, wire, 0, 0, rz);
        T.addBox((x + prev[0]) / 2, BORDER_Z, 2.05, 0.2, 0, 3.2, false);
      }
      cur.gap = inGap; prev = cur;
    }
    // cut strands hanging at the breach
    for (const [ox, rz] of [[-3.2, -1.0], [-3.0, -1.25], [3.6, 1.1], [3.4, 1.35]]) {
      const y = H(gap + ox, BORDER_Z);
      solid.box(2.2, 0.025, 0.025, gap + ox + Math.sign(ox) * -0.8, y + 0.9, BORDER_Z + 0.1, wire, 0, 0, rz);
    }
    // marker pillar and warning board
    const mx = START.x - 7, my = H(mx, BORDER_Z - 3);
    solid.cyl(0.28, 0.4, 1.5, mx, my, BORDER_Z - 3, C('#cfc9b8'), 4);
    solid.cone(0.3, 0.4, mx, my + 1.5, BORDER_Z - 3, C('#cfc9b8'), 4);
    const sx = START.x + 9, sy = H(sx, BORDER_Z - 2);
    solid.cyl(0.05, 0.05, 2.5, sx - 1, sy, BORDER_Z - 2, steel, 5); solid.cyl(0.05, 0.05, 2.5, sx + 1, sy, BORDER_Z - 2, steel, 5);
    out.signs.push({ x: sx, y: sy + 2.1, z: BORDER_Z - 2.06, ry: Math.PI, w: 2.6, h: 1.3, lines: ['منطقة حدودية', 'ممنوع الاقتراب'], bg: '#7a1d14' });
  }

  // -------------------------------------------- round stone tower houses
  FAYFA_HOUSES.forEach((p, i) => {
    const y = H(p.x, p.z) - 0.6, stone = C('#8d7d6a'), lime = C('#e2dccb'), dark = C('#14110e');
    const hgt = 7.2 + (i % 2) * 1.6;
    solid.cyl(3.0, 3.5, hgt, p.x, y, p.z, stone, 20);
    solid.cyl(3.12, 3.1, 0.55, p.x, y + hgt - 0.1, p.z, lime, 20);
    solid.cyl(3.16, 3.18, 0.22, p.x, y + hgt * 0.55, p.z, lime, 20);
    solid.cyl(2.1, 2.5, hgt * 0.55, p.x + 3.6, y, p.z + 1.6, stone, 16);
    solid.cyl(2.2, 2.18, 0.4, p.x + 3.6, y + hgt * 0.55 - 0.1, p.z + 1.6, lime, 16);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + i, r = 3.22 - 0.24 * ((k % 2 ? 0.7 : 0.4));
      const wy = y + hgt * (k % 2 ? 0.72 : 0.36);
      const litWin = i === 1 && k === 2 || i === 3 && k === 4;
      (litWin ? glow : solid).box(0.5, 0.7, 0.14, p.x + Math.sin(a) * r, wy, p.z + Math.cos(a) * r, litWin ? WARM_DIM : dark, a);
      solid.box(0.74, 0.1, 0.18, p.x + Math.sin(a) * r, wy + 0.42, p.z + Math.cos(a) * r, lime, a);
    }
    T.addCircle(p.x, p.z, 3.5, hgt); T.addCircle(p.x + 3.6, p.z + 1.6, 2.5, hgt * 0.55);
    out.shapes.push({ t: 'circle', x: p.x, z: p.z, r: 3.4 }, { t: 'circle', x: p.x + 3.6, z: p.z + 1.6, r: 2.4 });
  });

  // ------------------------------------------------- thatched plain huts
  for (const p of [P(-214, -50), P(-226, -62), P(-262, 50), P(-292, -72), P(-300, 40), P(-196, 84)]) {
    const y = H(p.x, p.z) - 0.2, mud = C('#6e5a44'), straw = C('#7d6a3c');
    solid.cyl(2.5, 2.7, 1.7, p.x, y, p.z, mud, 14);
    solid.cone(3.3, 3.4, p.x, y + 1.6, p.z, straw, 14);
    solid.cyl(0.12, 0.2, 0.7, p.x, y + 4.85, p.z, straw, 6);
    solid.box(0.9, 1.4, 0.1, p.x, y + 0.75, p.z + 2.62, C('#1a120c'));
    T.addCircle(p.x, p.z, 2.8, 4.5);
    out.shapes.push({ t: 'circle', x: p.x, z: p.z, r: 2.7 });
  }

  // ------------------------------------------------------------- village
  const walls = ['#d6cab4', '#cbbfa2', '#e0d6c2', '#c6b397', '#d4bea5', '#bcc3bf', '#d9c9ae'].map((h) => C(h));
  const accents = ['#6d4a3a', '#3f5d52', '#7a5a3c', '#495a6e', '#7c3b30'].map((h) => C(h));
  function house(x, z, w, d, h, ry, opts = {}) {
    const y = H(x, z) - 0.25;
    const wall = opts.wall || walls[Math.floor(rnd() * walls.length)], acc = opts.accent || accents[Math.floor(rnd() * accents.length)];
    const at = (lx, lz) => { const [ox, oz] = rot(lx, lz, ry); return [x + ox, z + oz]; };
    solid.box(w, h, d, x, y + h / 2, z, wall, ry);
    solid.box(w + 0.08, 0.9, d + 0.08, x, y + 0.6, z, acc, ry);
    // parapet
    for (const [lx, lz, bw, bd] of [[0, d / 2 - 0.12, w, 0.24], [0, -d / 2 + 0.12, w, 0.24], [w / 2 - 0.12, 0, 0.24, d], [-w / 2 + 0.12, 0, 0.24, d]]) {
      const [px, pz] = at(lx, lz);
      solid.box(bw, 0.7, bd, px, y + h + 0.35, pz, wall, ry);
    }
    // door with a step and a small canopy
    {
      const [px, pz] = at(opts.doorX || 0, d / 2 + 0.04);
      solid.box(1.15, 2.1, 0.1, px, y + 1.3, pz, opts.door || acc, ry);
      const [sx, sz] = at(opts.doorX || 0, d / 2 + 0.5);
      solid.box(1.8, 0.25, 1.0, sx, y + 0.27, sz, C('#8b857a'), ry);
      solid.box(2.0, 0.1, 1.1, sx, y + 2.6, sz, acc, ry);
    }
    // windows on all four sides, each floor
    const floors = h > 4.6 ? 2 : 1;
    for (let f = 0; f < floors; f++) {
      const wy = y + 1.9 + f * 3.0;
      const row = (len, fx, fz, face) => {
        const count = Math.max(1, Math.floor(len / 3.2));
        for (let k = 0; k < count; k++) {
          const t = (k + 0.5) / count - 0.5;
          if (face === 0 && f === 0 && Math.abs(t * len - (opts.doorX || 0)) < 1.4) continue;
          const lx = fx !== null ? fx : t * len, lz = fz !== null ? fz : t * len;
          const [px, pz] = at(lx, lz);
          const lit = rnd() < (opts.litChance ?? 0.28);
          const wr = ry + (fx !== null ? Math.PI / 2 : 0);
          (lit ? glow : solid).box(0.95, 1.05, 0.12, px, wy, pz, lit ? (rnd() < 0.8 ? WARM : C('#bfe0ff', 2.4)) : DARK_GLASS, wr);
          solid.box(1.15, 0.1, 0.2, px, wy - 0.6, pz, acc, wr);
        }
      };
      row(w, null, d / 2 + 0.02, 0); row(w, null, -d / 2 - 0.02, 1);
      row(d, w / 2 + 0.02, null, 2); row(d, -w / 2 - 0.02, null, 3);
    }
    // roof clutter
    const [tx, tz] = at(w * 0.25, -d * 0.2);
    solid.cyl(0.55, 0.55, 1.1, tx, y + h + 0.3, tz, C('#d9d9d4'), 12);
    const [ax, az] = at(-w * 0.28, d * 0.18);
    solid.box(0.9, 0.55, 0.7, ax, y + h + 0.3, az, C('#9da3a6'), ry);
    T.addBox(x, z, w / 2, d / 2, ry, h + 0.8);
    out.shapes.push({ t: 'box', x, z, hw: w / 2, hd: d / 2, rot: ry });
    return y;
  }

  {
    const vx = VILLAGE.x, vz = VILLAGE.z;
    const cols = [-45, -27, -9, 9, 27, 45], rows = [-36, -12, 12, 36];
    for (const r of rows) for (const c of cols) {
      if (r === -12 && (c === 9 || c === 27)) continue; // mosque plot
      if (r === 12 && c === -9) continue; // small square, left open
      const w = 9.5 + rnd() * 3.5, d = 7 + rnd() * 3.5, h = rnd() < 0.42 ? 6.4 + rnd() * 0.8 : 3.5 + rnd() * 0.6;
      const facing = r < 0 ? 0 : Math.PI; // doors face the middle street
      house(vx + c + (rnd() - 0.5) * 2, vz + r + (rnd() - 0.5) * 2, w, d, h, facing + (rnd() - 0.5) * 0.08);
    }
    // mosque
    {
      const mx = vx + 18, mz = vz - 12, y = H(mx, mz) - 0.2, white = C('#e6e1d3'), trim = C('#2c6b4a');
      solid.box(16, 6, 10, mx, y + 3, mz, white);
      solid.box(16.3, 0.5, 10.3, mx, y + 6.1, mz, trim);
      solid.cyl(3.0, 3.0, 1.2, mx - 2, y + 6.2, mz, white, 20);
      solid.sphere(3.0, mx - 2, y + 7.4, mz, C('#cdd8cf'), 1, 0.95, 1, 20);
      solid.cyl(0.05, 0.05, 1.2, mx - 2, y + 10.2, mz, C('#c9b46a'), 5);
      for (let k = 0; k < 5; k++) glow.box(1.0, 2.3, 0.1, mx - 6 + k * 3, y + 2.8, mz + 5.03, C('#ffe2b0', 1.5));
      solid.box(1.6, 2.6, 0.12, mx + 6.4, y + 1.5, mz + 5.05, trim);
      // minaret
      const nx = mx + 6.5, nz = mz - 3.4;
      solid.box(2.4, 7, 2.4, nx, y + 3.5, nz, white);
      solid.cyl(0.9, 1.05, 10.5, nx, y + 7, nz, white, 14);
      solid.cyl(1.5, 1.1, 0.5, nx, y + 17.2, nz, white, 14);
      solid.cyl(1.55, 1.55, 0.7, nx, y + 17.7, nz, trim, 14);
      glow.cyl(1.58, 1.58, 0.14, nx, y + 17.45, nz, GREEN, 14);
      solid.cyl(0.65, 0.7, 2.8, nx, y + 18.4, nz, white, 12);
      solid.cone(0.85, 2.6, nx, y + 21.2, nz, trim, 12);
      glow.sphere(0.16, nx, y + 24.0, nz, GREEN);
      T.addBox(mx, mz, 8, 5, 0, 7); T.addBox(nx, nz, 1.2, 1.2, 0, 22);
      out.shapes.push({ t: 'box', x: mx, z: mz, hw: 8, hd: 5, rot: 0 });
      out.lights.push({ kind: 'point', x: nx, y: y + 18, z: nz, color: 0x4dff96, intensity: 40, range: 30, prio: 0.5 });
    }
    // the dealer's house: ochre walls, blue door, green lantern
    {
      const y = house(DEALER.x, DEALER.z, 10.5, 9, 4.3, 0, { wall: C('#b98b4e'), accent: C('#5a3a22'), door: C('#1f5f8b'), litChance: 0.7 });
      solid.box(4.2, 2.9, 4.2, DEALER.x - 2.6, y + 4.3 + 1.45, DEALER.z - 1.8, C('#b98b4e'));
      glow.box(0.9, 0.9, 0.1, DEALER.x - 2.6, y + 6.0, DEALER.z + 0.33, WARM);
      // lantern by the door
      const lx = DEALER.x + 1.25, lz = DEALER.z + 4.72;
      solid.box(0.06, 0.06, 0.4, lx, y + 2.75, lz, C('#222'));
      glow.box(0.24, 0.34, 0.24, lx, y + 2.5, lz + 0.14, GREEN);
      out.lights.push({ kind: 'point', x: lx, y: y + 2.5, z: lz + 0.5, color: 0x46ff8c, intensity: 7, range: 13, prio: 3 });
      // a bench and a rug where buyers sit
      solid.box(2.6, 0.45, 0.8, DEALER.x - 3.2, y + 0.45, DEALER.z + 5.2, C('#5a3a22'));
      solid.box(3.0, 0.04, 2.0, DEALER.x + 3.4, y + 0.28, DEALER.z + 6.2, C('#7c2f2a'));
      solid.box(2.6, 0.045, 1.6, DEALER.x + 3.4, y + 0.282, DEALER.z + 6.2, C('#b08a4a'));
      out.door = { x: DEALER_DOOR.x, z: DEALER_DOOR.z, y: y + 0.28 };
    }
    // street lamps
    for (const [ox, oz] of [[-36, -24], [0, -24], [36, -24], [-18, 0], [18, 0], [-36, 24], [0, 24], [36, 24], [54, 0]]) {
      const lx = vx + ox, lz = vz + oz + 4.6, y = H(lx, lz), steel = C('#3c4045');
      solid.cyl(0.07, 0.11, 5.6, lx, y - 0.1, lz, steel, 8);
      solid.box(0.08, 0.08, 1.5, lx, y + 5.45, lz - 0.7, steel);
      solid.box(0.32, 0.12, 0.6, lx, y + 5.4, lz - 1.4, steel);
      glow.box(0.24, 0.05, 0.5, lx, y + 5.32, lz - 1.4, C('#ffc27a', 5));
      T.addCircle(lx, lz, 0.2, 5, false);
      T.addLit(lx, lz - 1.4, 8.5, 1);
      const dir = new THREE.Vector3(0, -1, 0);
      out.lights.push({ kind: 'spot', x: lx, y: y + 5.3, z: lz - 1.4, dir, color: 0xffb566, intensity: 260, range: 17, angle: 1.05, prio: 1 });
      out.cones.push({ x: lx, y: y + 5.3, z: lz - 1.4, dir, len: 5.4, angle: 0.8, color: 0xffb566, k: 0.13 });
    }
  }

  const solidMesh = new THREE.Mesh(solid.build(), new THREE.MeshStandardMaterial({ vertexColors: true, map: tex.wall, roughness: 0.9, metalness: 0.02 }));
  solidMesh.castShadow = solidMesh.receiveShadow = true;
  solidMesh.frustumCulled = false;
  const glowMesh = new THREE.Mesh(glow.build(), new THREE.MeshBasicMaterial({ vertexColors: true, fog: true }));
  glowMesh.frustumCulled = false;
  scene.add(solidMesh, glowMesh);

  for (const s of out.signs) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), new THREE.MeshStandardMaterial({
      map: signTexture(s.lines, { bg: s.bg }), roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0.06,
    }));
    m.material.emissiveMap = m.material.map;
    m.position.set(s.x, s.y, s.z); m.rotation.y = s.ry;
    // plain steel on the reverse, so the lettering is never seen mirrored
    const back = new THREE.Mesh(m.geometry, new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.7 }));
    back.position.copy(m.position); back.rotation.y = s.ry + Math.PI;
    scene.add(m, back);
  }
  return out;
}

// ------------------------------------------------------------------ cars
// Patrol pickup ('border') or SUV ('police'). Local +Z is forward.
export function buildVehicle(kind) {
  const g = new Geo(), gl = new Geo();
  const body = kind === 'police' ? C('#d9dcd8') : C('#8a7d58');
  const stripe = kind === 'police' ? C('#1f5a3a') : C('#4b4630');
  const dark = C('#0d0f12');
  g.box(1.95, 0.62, 4.7, 0, 0.78, 0, body);
  g.box(1.97, 0.16, 4.72, 0, 0.72, 0, stripe);
  g.box(1.8, 0.28, 1.35, 0, 1.2, 1.55, body);          // bonnet
  if (kind === 'police') {
    g.box(1.78, 0.72, 2.7, 0, 1.44, -0.45, body);       // cabin
    g.box(1.8, 0.46, 2.5, 0, 1.47, -0.45, dark);        // side glass
    g.box(1.66, 0.5, 0.1, 0, 1.47, 0.93, dark, 0, -0.35); // windscreen
    g.box(1.7, 0.08, 2.6, 0, 1.83, -0.45, body);
  } else {
    g.box(1.78, 0.72, 1.5, 0, 1.44, 0.15, body);
    g.box(1.8, 0.44, 1.32, 0, 1.47, 0.15, dark);
    g.box(1.66, 0.5, 0.1, 0, 1.47, 0.93, dark, 0, -0.35);
    g.box(1.7, 0.08, 1.45, 0, 1.83, 0.15, body);
    for (const sx of [-0.93, 0.93]) g.box(0.08, 0.42, 1.85, sx, 1.28, -1.4, body); // bed sides
    g.box(1.9, 0.42, 0.08, 0, 1.28, -2.3, body);
    g.box(1.6, 0.06, 0.06, 0, 1.95, -0.55, dark); g.box(0.06, 0.8, 0.06, -0.8, 1.55, -0.55, dark); g.box(0.06, 0.8, 0.06, 0.8, 1.55, -0.55, dark);
  }
  g.box(2.0, 0.26, 0.22, 0, 0.55, 2.38, dark); g.box(2.0, 0.26, 0.22, 0, 0.55, -2.38, dark);
  g.box(1.3, 0.3, 0.06, 0, 0.95, 2.36, dark);
  for (const sx of [-0.7, 0.7]) { gl.box(0.36, 0.2, 0.06, sx, 0.98, 2.37, C('#fff3d6', 7)); gl.box(0.3, 0.16, 0.06, sx, 0.95, -2.37, RED); }
  const wheels = [];
  const wheelGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.3, 16); wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.85 });
  const group = new THREE.Group();
  for (const [sx, sz] of [[-0.95, 1.5], [0.95, 1.5], [-0.95, -1.5], [0.95, -1.5]]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat); w.position.set(sx, 0.4, sz); w.castShadow = true;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.32, 10).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6b6e72, roughness: 0.4, metalness: 0.6 }));
    w.add(hub); group.add(w); wheels.push(w);
  }
  const mesh = new THREE.Mesh(g.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 }));
  mesh.castShadow = mesh.receiveShadow = true;
  const lamps = new THREE.Mesh(gl.build(), new THREE.MeshBasicMaterial({ vertexColors: true }));
  group.add(mesh, lamps);
  // roof light bar, two halves that alternate
  const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.08, 0.34), new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.5 }));
  const barY = 1.92;
  barBase.position.set(0, barY, kind === 'police' ? 0.15 : 0.3);
  const red = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.14, 0.3), new THREE.MeshBasicMaterial({ color: 0xff2211 }));
  const blue = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.14, 0.3), new THREE.MeshBasicMaterial({ color: 0x2255ff }));
  red.position.set(-0.31, 0.1, 0); blue.position.set(0.31, 0.1, 0);
  barBase.add(red, blue); group.add(barBase);
  return { group, wheels, red, blue, barBase };
}
