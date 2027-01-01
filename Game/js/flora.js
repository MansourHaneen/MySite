// Trees, bushes, grass, rocks, the stream and the ground mist.
import * as THREE from 'three';
import { WORLD, wadiX, roadZ, ROAD, BRIDGE, VILLAGE, CAMP, START, SAVES, TOWERS, PATROLS, DEALER_DOOR, BORDER_Z, FAYFA_HOUSES } from './layout.js';
import { TAU, lerp, smoothstep, makeNoise } from './util.js';

export const wind = { value: 0 };
const SOLID_UV = [0.025, 0.975];

// A soup of leaf cards with ball-shaped normals, plus solid branches.
class Plant {
  constructor(rnd) { this.rnd = rnd; this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; this.count = 0; }
  cards(count, cx, cy, cz, rx, ry, rz, size, tint, hemi = false) {
    const r = this.rnd;
    for (let k = 0; k < count; k++) {
      let dx = r() * 2 - 1, dy = hemi ? r() : r() * 2 - 1, dz = r() * 2 - 1;
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      const f = 0.5 + 0.5 * Math.sqrt(r());
      const px = cx + dx * rx * f, py = cy + dy * ry * f, pz = cz + dz * rz * f;
      // card plane: partly facing out, partly random, so every view has cover
      let qx = dx * 0.5 + (r() * 2 - 1), qy = dy * 0.5 + (r() * 2 - 1) * 0.8 + 0.25, qz = dz * 0.5 + (r() * 2 - 1);
      const ql = Math.hypot(qx, qy, qz) || 1; qx /= ql; qy /= ql; qz /= ql;
      let ax = -qz, az = qx; // a horizontal tangent of the card plane
      const ay = 0;
      let al = Math.hypot(ax, az);
      if (al < 0.05) { ax = 1; az = 0; al = 1; }
      ax /= al; az /= al;
      const bx = qy * az - qz * ay, by = qz * ax - qx * az, bz = qx * ay - qy * ax;
      const s = size * (0.75 + r() * 0.5) * 0.5;
      // outward normal, lifted so tops catch the moon
      let nx = dx, ny = dy + 0.45, nz = dz; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      const shade = lerp(0.5, 1.05, smoothstep(-1, 0.8, dy)) * (0.85 + r() * 0.3);
      const corners = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
      for (const [a, b, u, v] of corners) {
        this.p.push(px + (ax * a + bx * b) * s, py + (ay * a + by * b) * s, pz + (az * a + bz * b) * s);
        this.n.push(nx, ny, nz); this.u.push(u, v);
        this.c.push(tint[0] * shade, tint[1] * shade, tint[2] * shade);
      }
      const o = this.count; this.i.push(o, o + 1, o + 2, o, o + 2, o + 3); this.count += 4;
    }
    return this;
  }
  // Tapered limb between two points.
  limb(ax, ay, az, bx, by, bz, ra, rb, color, seg = 6) {
    const g = new THREE.CylinderGeometry(rb, ra, 1, seg, 1, true);
    g.translate(0, 0.5, 0);
    const dir = new THREE.Vector3(bx - ax, by - ay, bz - az), len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const m = new THREE.Matrix4().compose(new THREE.Vector3(ax, ay, az), q, new THREE.Vector3(1, len, 1));
    const nm = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3();
    const pos = g.attributes.position, nor = g.attributes.normal;
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k).applyMatrix4(m); this.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(nor, k).applyMatrix3(nm).normalize(); this.n.push(v.x, v.y, v.z);
      this.u.push(SOLID_UV[0], SOLID_UV[1]);
      const sh = 0.8 + 0.4 * this.rnd();
      this.c.push(color[0] * sh, color[1] * sh, color[2] * sh);
    }
    for (let k = 0; k < g.index.count; k++) this.i.push(g.index.getX(k) + this.count);
    this.count += pos.count;
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    return g;
  }
}

function foliageMaterial(map, base, k) {
  const mat = new THREE.MeshStandardMaterial({
    map, alphaTest: 0.38, side: THREE.DoubleSide, vertexColors: true, roughness: 0.82, metalness: 0,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = wind;
    sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        float wph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
      #else
        float wph = 0.0;
      #endif
      float wamp = max(position.y - ${base.toFixed(2)}, 0.0) * ${k.toFixed(3)};
      transformed.x += sin(uWind * 1.15 + wph + position.y * 0.7) * wamp;
      transformed.z += cos(uWind * 0.9 + wph * 1.3 + position.x * 0.6) * wamp * 0.7;`);
    // Cards are lit by their ball normal from both sides.
    sh.fragmentShader = sh.fragmentShader.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;');
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.38, side: THREE.DoubleSide });
  return { mat, depth };
}

export function buildFlora(scene, T, tex, rnd) {
  const H = (x, z) => T.heightAt(x, z);
  const N = makeNoise(4242);
  const g2 = { x: 0, z: 0 };
  const slopeAt = (x, z) => { T.gradAt(x, z, g2); return 1 - 1 / Math.hypot(g2.x, 1, g2.z); };
  // Keep routes, spawn points and doorways free of trunks and boulders.
  const keep = [START, ...SAVES, DEALER_DOOR, ...TOWERS.map((t) => ({ x: t.x, z: t.z, r: 4 }))];
  for (const p of PATROLS) for (const w of p.route) keep.push({ x: w.x, z: w.z, r: 2.6 });
  for (const f of FAYFA_HOUSES) keep.push({ x: f.x + 1.5, z: f.z, r: 7 });
  const clearOf = (x, z, pad = 0) => {
    for (const k of keep) if (Math.hypot(x - k.x, z - k.z) < (k.r || 3) + pad) return false;
    return true;
  };
  const ok = (x, z, o = {}) => {
    if (x < WORLD.minX + 4 || x > WORLD.maxX - 4 || z < WORLD.minZ + 4 || z > WORLD.maxZ - 4) return false;
    if (Math.abs(z - roadZ(x)) < (o.road ?? 9)) return false;
    if (!o.village && Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE.r - 6) return false;
    if (Math.hypot(x - CAMP.x, z - CAMP.z) < CAMP.r + 1) return false;
    const inf = T.info(x, z);
    if (inf.stream > 0.3 && inf.d < (o.stream ?? 5.5)) return false;
    if (slopeAt(x, z) > (o.slope ?? 0.3)) return false;
    return clearOf(x, z, o.pad || 0);
  };
  const dummy = new THREE.Object3D(), col = new THREE.Color();
  function instanced(geo, mats, list, { shadow = true, tintVar = 0.18 } = {}) {
    const mesh = new THREE.InstancedMesh(geo, mats.mat || mats, list.length);
    list.forEach((it, i) => {
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0);
      dummy.scale.set(it.sx ?? it.s ?? 1, it.sy ?? it.s ?? 1, it.sz ?? it.s ?? 1);
      dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
      const v = 1 - tintVar + rnd() * tintVar * 2;
      mesh.setColorAt(i, col.setRGB(v * (it.tr ?? 1), v, v * (it.tb ?? 1)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.frustumCulled = false;
    if (mats.depth && shadow) mesh.customDepthMaterial = mats.depth;
    scene.add(mesh);
    return mesh;
  }

  const bark = [0.16, 0.12, 0.09], leafA = [0.8, 0.95, 0.62], leafB = [0.62, 0.86, 0.5], leafQ = [0.72, 1.12, 0.55];
  const matFine = foliageMaterial(tex.leafFine, 1.4, 0.022);
  const matLeaf = foliageMaterial(tex.leaf, 0.3, 0.03);
  const matBig = foliageMaterial(tex.leaf, 1.8, 0.018);

  // ---- acacia: bent trunk, three boughs, flat umbrella crown ----------
  const acaciaGeo = (() => {
    const p = new Plant(rnd);
    p.limb(0, -0.3, 0, 0.18, 1.7, 0.05, 0.24, 0.17, bark, 7);
    const ends = [[1.5, 3.25, 0.5], [-1.1, 3.4, 0.9], [-0.3, 3.5, -1.4], [0.5, 3.8, 0.1]];
    for (const [x, y, z] of ends) {
      p.limb(0.18, 1.65, 0.05, x * 0.6, y * 0.8, z * 0.6, 0.15, 0.1, bark, 5);
      p.limb(x * 0.6, y * 0.8, z * 0.6, x, y, z, 0.1, 0.05, bark, 5);
      p.cards(13, x, y + 0.2, z, 1.5, 0.4, 1.5, 1.35, leafA);
    }
    p.cards(30, 0.1, 3.95, 0, 2.7, 0.5, 2.7, 1.45, leafA);
    return p.build();
  })();
  const acacias = [];
  for (let k = 0; k < 900 && acacias.length < 330; k++) {
    const z = lerp(WORLD.minZ + 8, BORDER_Z + 30, rnd());
    const inf0 = T.info(wadiX(z), z);
    const x = wadiX(z) + (rnd() * 2 - 1) * (inf0.w + 120);
    if (!ok(x, z, { slope: 0.24, pad: 1 })) continue;
    const inf = T.info(x, z);
    if (rnd() > (inf.A > 0.5 ? (inf.m < 0.2 ? 0.8 : 0.45) : 0.3)) continue;
    const s = 0.8 + rnd() * 0.6;
    acacias.push({ x, y: H(x, z), z, ry: rnd() * TAU, s, sy: s * (0.85 + rnd() * 0.3), tr: 0.9 + rnd() * 0.25, tb: 0.85 + rnd() * 0.2 });
    T.addCircle(x, z, 0.28 * s, 3, false);
  }
  instanced(acaciaGeo, matFine, acacias);

  // ---- shade trees for the groves and the village ----------------------
  const mangoGeo = (() => {
    const p = new Plant(rnd);
    p.limb(0, -0.3, 0, 0, 2.3, 0, 0.34, 0.24, bark, 8);
    for (const [x, z] of [[1.1, 0.4], [-0.9, 0.8], [-0.2, -1.2]]) p.limb(0, 2.1, 0, x, 3.6, z, 0.18, 0.09, bark, 5);
    p.cards(88, 0, 4.3, 0, 2.7, 2.1, 2.7, 1.6, leafB);
    return p.build();
  })();
  const mangoes = [];
  const grove = (x0, z0, nx, nz, dx, dz) => {
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = x0 + i * dx + (rnd() - 0.5) * 1.5, z = z0 + j * dz + (rnd() - 0.5) * 1.5;
      if (rnd() < 0.12 || !ok(x, z, { slope: 0.2 })) continue;
      const s = 0.85 + rnd() * 0.35;
      mangoes.push({ x, y: H(x, z), z, ry: rnd() * TAU, s });
      T.addCircle(x, z, 0.38 * s, 3, false);
    }
  };
  grove(wadiX(-235) + 72, -262, 7, 6, 9.5, 9.5);
  grove(wadiX(-225) - 118, -245, 7, 5, 9.5, 9.5);
  for (const [ox, oz] of [[-9, 12], [-5, 16], [62, 30], [-66, 20], [60, -40]]) {
    const x = VILLAGE.x + ox, z = VILLAGE.z + oz;
    mangoes.push({ x, y: H(x, z), z, ry: rnd() * TAU, s: 1.0 }); T.addCircle(x, z, 0.4, 3, false);
  }
  instanced(mangoGeo, matBig, mangoes);

  // ---- bushes: the hiding places ---------------------------------------
  const bushGeo = (() => {
    const p = new Plant(rnd);
    for (let k = 0; k < 5; k++) { const a = rnd() * TAU; p.limb(0, 0, 0, Math.cos(a) * 0.7, 0.9, Math.sin(a) * 0.7, 0.05, 0.02, bark, 4); }
    p.cards(34, 0, 0.55, 0, 1.3, 1.05, 1.3, 1.0, leafB, true);
    return p.build();
  })();
  const bushes = [];
  const addBush = (x, z, s) => { bushes.push({ x, y: H(x, z) - 0.05, z, ry: rnd() * TAU, s, sy: s * (0.85 + rnd() * 0.35), tr: 0.85 + rnd() * 0.3 }); T.addBush(x, z, 1.25 * s); };
  for (let z = BORDER_Z - 6; z > WORLD.minZ + 10; z -= 6.5) {
    const inf0 = T.info(wadiX(z), z);
    const n = 2 + (rnd() < 0.55 ? 1 : 0) + (inf0.A < 0.3 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const spread = inf0.w + (inf0.A < 0.3 ? 90 : 26);
      const x = wadiX(z) + (rnd() * 2 - 1) * spread, zz = z + (rnd() - 0.5) * 6;
      if (!ok(x, zz, { slope: 0.3, road: 6.5, village: true, stream: 4.2, pad: -1 })) continue;
      if (T._insideSolid(x, H(x, zz) + 0.5, zz)) continue;
      const s = 1.0 + rnd() * 0.55;
      addBush(x, zz, s);
      if (rnd() < 0.4) addBush(x + (rnd() - 0.5) * 3, zz + (rnd() - 0.5) * 3, 0.85 + rnd() * 0.4);
    }
  }
  // extra cover at the village edges and along the road banks
  for (let k = 0; k < 90; k++) {
    const a = rnd() * TAU, r = VILLAGE.r - 14 + rnd() * 34;
    const x = VILLAGE.x + Math.cos(a) * r, z = VILLAGE.z + Math.sin(a) * r;
    if (T._insideSolid(x, H(x, z) + 0.5, z) || !clearOf(x, z)) continue;
    addBush(x, z, 0.95 + rnd() * 0.5);
  }
  for (let x = -300; x < 300; x += 11) {
    if (Math.abs(x - BRIDGE.x) < 24) continue;
    for (const s of [-1, 1]) if (rnd() < 0.6) { const z = roadZ(x) + s * (11 + rnd() * 7); if (clearOf(x, z)) addBush(x + rnd() * 4, z, 0.9 + rnd() * 0.5); }
  }
  instanced(bushGeo, matLeaf, bushes);

  // ---- terrace crops: rows of waist-high shrubs ------------------------
  const shrubGeo = (() => { const p = new Plant(rnd); p.limb(0, 0, 0, 0, 0.5, 0, 0.035, 0.02, bark, 4); p.cards(11, 0, 0.62, 0, 0.5, 0.55, 0.5, 0.62, leafQ); return p.build(); })();
  const shrubs = [];
  for (let k = 0; k < 9000 && shrubs.length < 2400; k++) {
    const z = lerp(140, 340, rnd()), inf0 = T.info(wadiX(z), z);
    const x = wadiX(z) + (rnd() < 0.5 ? -1 : 1) * (inf0.w + 8 + rnd() * 95);
    const inf = T.info(x, z);
    const band = smoothstep(0.07, 0.17, inf.m) * (1 - smoothstep(0.42, 0.58, inf.m));
    if (band < 0.6 || slopeAt(x, z) > 0.035 || !clearOf(x, z)) continue;
    shrubs.push({ x, y: H(x, z), z, ry: rnd() * TAU, s: 0.85 + rnd() * 0.5 });
  }
  const shrubMesh = instanced(shrubGeo, matLeaf, shrubs);

  // ---- palms along the water -------------------------------------------
  const palmGeo = (() => {
    const p = new Plant(rnd), trunk = [0.2, 0.16, 0.12], frond = [0.2, 0.34, 0.14];
    let px = 0, py = -0.3, pz = 0;
    for (let k = 0; k < 6; k++) { const nx = px + 0.1 * k * 0.35, ny = py + 1.1, nz = pz + 0.03 * k; p.limb(px, py, pz, nx, ny, nz, 0.21 - k * 0.012, 0.2 - k * 0.012, trunk, 7); px = nx; py = ny; pz = nz; }
    // fronds as solid tapering strips
    for (let f = 0; f < 13; f++) {
      const a = (f / 13) * TAU + rnd() * 0.3, droop = 0.5 + rnd() * 0.7, L = 2.6 + rnd() * 0.9;
      const segs = 6, base = p.count;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs, r = Math.sin(t * 1.5) * L, y = py + 0.2 + Math.sin(t * 2.2) * 0.9 - t * t * L * droop * 0.55;
        const w = 0.36 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12)) + 0.02;
        const cx = px + Math.cos(a) * r, cz = pz + Math.sin(a) * r, sx = -Math.sin(a) * w, sz = Math.cos(a) * w;
        const sh = 0.7 + 0.5 * t;
        p.p.push(cx + sx, y - 0.06, cz + sz, cx, y + 0.05, cz, cx - sx, y - 0.06, cz - sz);
        p.n.push(sx, 0.8, sz, 0, 1, 0, -sx, 0.8, -sz);
        for (let q = 0; q < 3; q++) { p.u.push(SOLID_UV[0], SOLID_UV[1]); p.c.push(frond[0] * sh, frond[1] * sh, frond[2] * sh); }
        if (s < segs) { const b = base + s * 3; p.i.push(b, b + 3, b + 1, b + 1, b + 3, b + 4, b + 1, b + 4, b + 2, b + 2, b + 4, b + 5); }
      }
      p.count += (segs + 1) * 3;
    }
    return p.build();
  })();
  const palms = [];
  for (let k = 0; k < 400 && palms.length < 74; k++) {
    const z = lerp(WORLD.minZ + 10, 135, rnd());
    const x = wadiX(z) + (rnd() < 0.5 ? -1 : 1) * (6.5 + rnd() * 10);
    if (!ok(x, z, { slope: 0.3, stream: 5.5, road: 12, pad: 1 })) continue;
    const s = 0.85 + rnd() * 0.5;
    palms.push({ x, y: H(x, z), z, ry: rnd() * TAU, s, sy: s * (0.9 + rnd() * 0.45), rz: (rnd() - 0.5) * 0.12 });
    T.addCircle(x, z, 0.3 * s, 6, false);
  }
  for (const [ox, oz] of [[-12, 9], [-7, 19], [-2, 8]]) { const x = VILLAGE.x + ox, z = VILLAGE.z + oz; palms.push({ x, y: H(x, z), z, ry: rnd() * TAU, s: 1.1 }); T.addCircle(x, z, 0.32, 6, false); }
  instanced(palmGeo, matLeaf, palms, { tintVar: 0.1 });

  // ---- rocks ------------------------------------------------------------
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x5a534b, map: tex.wall, normalMap: tex.normal, roughness: 0.93, normalScale: new THREE.Vector2(1.6, 1.6) });
  const rockGeo = (seed) => {
    const g = new THREE.IcosahedronGeometry(1, 2), pos = g.attributes.position, v = new THREE.Vector3();
    const nn = makeNoise(seed);
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k);
      const d = 1 + 0.32 * nn.fbm(v.x * 1.1 + 5, v.y * 1.1 + v.z * 0.7, 3) + 0.16 * nn.noise(v.z * 2.3, v.x * 2.1 + v.y);
      v.multiplyScalar(d); v.y *= 0.72; if (v.y < -0.35) v.y = -0.35;
      pos.setXYZ(k, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
  };
  const big = [[], []], small = [];
  for (let k = 0; k < 1300 && big[0].length + big[1].length < 250; k++) {
    const z = lerp(WORLD.minZ + 8, BORDER_Z + 26, rnd());
    const inf0 = T.info(wadiX(z), z);
    const x = wadiX(z) + (rnd() * 2 - 1) * (inf0.w + 70);
    if (!ok(x, z, { slope: 0.42, stream: 0, road: 10, pad: 1.5 })) continue;
    if (rnd() > (inf0.A > 0.4 ? 0.8 : 0.22)) continue;
    const s = 0.9 + rnd() * rnd() * 2.6;
    big[k % 2].push({ x, y: H(x, z) + s * 0.1, z, ry: rnd() * TAU, rx: (rnd() - 0.5) * 0.4, sx: s * (0.8 + rnd() * 0.5), sy: s * (0.7 + rnd() * 0.6), sz: s * (0.8 + rnd() * 0.5) });
    T.addCircle(x, z, s * 0.86, s * 0.75, s > 1.5);
  }
  for (let k = 0; k < 3000 && small.length < 900; k++) {
    const z = lerp(WORLD.minZ + 8, BORDER_Z + 26, rnd());
    const inf0 = T.info(wadiX(z), z);
    const near = rnd() < 0.5;
    const x = wadiX(z) + (rnd() * 2 - 1) * (near ? 7 : inf0.w + 60);
    if (Math.abs(z - roadZ(x)) < 6 || Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE.r - 8) continue;
    const s = 0.14 + rnd() * 0.42;
    small.push({ x, y: H(x, z) + s * 0.1, z, ry: rnd() * TAU, sx: s * (0.8 + rnd() * 0.6), sy: s * (0.6 + rnd() * 0.5), sz: s });
  }
  instanced(rockGeo(1), rockMat, big[0], { tintVar: 0.14 });
  instanced(rockGeo(2), rockMat, big[1], { tintVar: 0.14 });
  instanced(rockGeo(3), rockMat, small, { tintVar: 0.2, shadow: false });

  // ---- grass --------------------------------------------------------------
  let grassMesh;
  {
    const g = new THREE.BufferGeometry();
    const p = [], n = [], u = [], ix = [];
    for (let q = 0; q < 2; q++) {
      const a = q * Math.PI / 2 + 0.4, cx = Math.cos(a) * 0.5, cz = Math.sin(a) * 0.5;
      p.push(-cx, 0, -cz, cx, 0, cz, cx, 1, cz, -cx, 1, -cz);
      n.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0); u.push(0, 0, 1, 0, 1, 1, 0, 1);
      const o = q * 4; ix.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix);
    const mat = new THREE.MeshLambertMaterial({ map: tex.grass, alphaTest: 0.35, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uWind = wind;
      sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float gph = instanceMatrix[3].x * 0.6 + instanceMatrix[3].z * 0.45;
        transformed.x += sin(uWind * 1.7 + gph) * 0.16 * position.y;
        transformed.z += cos(uWind * 1.3 + gph * 1.4) * 0.1 * position.y;`);
      sh.fragmentShader = sh.fragmentShader.replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;');
    };
    const list = [];
    const want = 38000; // built at the top setting; lower settings draw fewer
    for (let k = 0; k < want * 4 && list.length < want; k++) {
      const z = lerp(WORLD.minZ + 6, BORDER_Z + 20, rnd());
      const inf0 = T.info(wadiX(z), z);
      const x = wadiX(z) + (rnd() * 2 - 1) * (inf0.w + (inf0.A < 0.4 ? 150 : 60));
      if (x < WORLD.minX + 4 || x > WORLD.maxX - 4) continue;
      if (Math.abs(z - roadZ(x)) < 5.5) continue;
      const inf = T.info(x, z);
      if (inf.stream > 0.3 && inf.d < 4.4) continue;
      if (slopeAt(x, z) > 0.2) continue;
      const dv = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
      if (dv < VILLAGE.r - 10 && rnd() < 0.8) continue;
      const patch = N.fbm(x * 0.045, z * 0.045, 3) + (1 - smoothstep(5, 22, inf.d)) * 0.5 * inf.stream;
      if (patch < -0.12 + rnd() * 0.3) continue;
      const s = 0.32 + rnd() * 0.5;
      list.push({ x, y: H(x, z) - 0.03, z, ry: rnd() * TAU, sx: s * 1.7, sy: s, sz: s * 1.7, tr: 0.9 + rnd() * 0.3, tb: 0.8 });
    }
    grassMesh = instanced(g, mat, list, { shadow: false, tintVar: 0.22 });
  }

  // ---- the stream ---------------------------------------------------------
  const waterNormal = tex.waterNormal;
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x0d2430, roughness: 0.17, metalness: 0.6, normalMap: waterNormal, normalScale: new THREE.Vector2(0.2, 0.2),
    transparent: true, opacity: 0.86, envMapIntensity: 1.6,
  });
  {
    const p = [], n = [], u = [], ix = [];
    let c = 0;
    for (let z = 156; z >= WORLD.minZ; z -= 3) {
      const x = wadiX(z), y = T.waterLevel(z), hw = 8.5;
      p.push(x - hw, y, z, x + hw, y, z); n.push(0, 1, 0, 0, 1, 0); u.push(0, z / 6, 2.8, z / 6);
      if (c > 0) { const a = (c - 1) * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      c++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(ix);
    const water = new THREE.Mesh(g, waterMat);
    water.receiveShadow = true; water.frustumCulled = false; water.renderOrder = 1;
    scene.add(water);
  }

  // ---- low mist in the wadi ---------------------------------------------
  const mist = [];
  const mistMat = new THREE.SpriteMaterial({ map: tex.mist, color: 0x7f9cc8, transparent: true, opacity: 0.07, depthWrite: false, fog: true });
  for (let k = 0; k < 44; k++) {
    const z = lerp(WORLD.minZ + 20, 230, rnd()), x = wadiX(z) + (rnd() - 0.5) * 46;
    const s = new THREE.Sprite(mistMat.clone());
    s.material.opacity = 0.035 + rnd() * 0.05;
    const size = 26 + rnd() * 26;
    s.scale.set(size, size * 0.42, 1);
    s.position.set(x, H(x, z) + 3.2 + rnd() * 2, z);
    s.userData = { x, z, ph: rnd() * TAU, sp: 0.03 + rnd() * 0.05 };
    s.renderOrder = 3;
    scene.add(s); mist.push(s);
  }

  return {
    bushes, counts: { acacias: acacias.length, bushes: bushes.length, shrubs: shrubs.length, palms: palms.length, rocks: big[0].length + big[1].length },
    setDetail(q) {
      grassMesh.count = Math.min(q.grass, grassMesh.instanceMatrix.count);
      mist.forEach((s, i) => { s.visible = i < q.mist; });
      shrubMesh.castShadow = q.shrubShadows;
    },
    update(t) {
      wind.value = t;
      waterNormal.offset.set(t * 0.012, t * 0.06);
      for (const s of mist) { s.position.x = s.userData.x + Math.sin(t * s.userData.sp + s.userData.ph) * 9; }
    },
  };
}
