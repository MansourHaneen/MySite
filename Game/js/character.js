// Procedural people: a jointed figure whose walk, run, crouch and jump are
// computed every frame (leg IK against the ground), so motion blends freely.
import * as THREE from 'three';
import { TAU, clamp, lerp, damp, smoothstep, twoBone } from './util.js';

const L1 = 0.43, L2 = 0.43, ANKLE = 0.09, HIP_W = 0.1, STAND = 0.925, CROUCH = 0.66;
const geoCache = new Map();
const cached = (key, make) => { let g = geoCache.get(key); if (!g) geoCache.set(key, (g = make())); return g; };
const capsule = (r, len) => cached(`c${r}_${len}`, () => { const g = new THREE.CapsuleGeometry(r, len, 5, 10); g.translate(0, -len / 2 - r * 0.2, 0); return g; });
const sphere = (r) => cached(`s${r}`, () => new THREE.SphereGeometry(r, 14, 10));
const boxG = (w, h, d) => cached(`b${w}_${h}_${d}`, () => new THREE.BoxGeometry(w, h, d));
// A turned profile (radius, y pairs listed from the top down) gives limbs a
// muscle shape instead of a plain tube.
const lathe = (key, pts, seg = 12) => cached(`l${key}`, () => new THREE.LatheGeometry(pts.slice().reverse().map(([r, y]) => new THREE.Vector2(r, y)), seg));
const THIGH = [[0.001, 0.07], [0.07, 0.05], [0.096, -0.02], [0.093, -0.15], [0.079, -0.32], [0.066, -0.43], [0.001, -0.47]];
const SHIN = [[0.001, 0.045], [0.06, 0.025], [0.067, -0.05], [0.075, -0.14], [0.063, -0.27], [0.047, -0.38], [0.043, -0.44], [0.001, -0.46]];
const UPPER = [[0.001, 0.055], [0.055, 0.035], [0.063, -0.04], [0.057, -0.16], [0.049, -0.27], [0.001, -0.31]];
const FORE = [[0.001, 0.04], [0.047, 0.018], [0.053, -0.06], [0.046, -0.16], [0.037, -0.25], [0.001, -0.275]];
const TORSO = [[0.001, 0.555], [0.055, 0.545], [0.075, 0.5], [0.165, 0.465], [0.19, 0.4], [0.18, 0.3], [0.152, 0.17], [0.15, 0.08], [0.162, 0.0], [0.14, -0.06], [0.001, -0.09]];
const cylG = (rt, rb, h, seg = 12) => cached(`y${rt}_${rb}_${h}_${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));

function plaidTexture(a, b, c) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const x = cv.getContext('2d');
  x.fillStyle = a; x.fillRect(0, 0, 64, 64);
  x.fillStyle = b; for (let i = 0; i < 64; i += 16) { x.fillRect(i, 0, 5, 64); x.fillRect(0, i, 64, 5); }
  x.fillStyle = c; for (let i = 8; i < 64; i += 16) { x.fillRect(i, 0, 1.5, 64); x.fillRect(0, i, 64, 1.5); }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 2);
  return t;
}

const OUTFITS = {
  smuggler: { shirt: 0x8f8a7c, skin: 0x8a5a3c, legs: null, shoe: 0x2a1f18, izar: ['#243a5c', '#7d2a26', '#d8d2c0'] },
  dealer: { shirt: 0xd9d6cc, skin: 0x8a5a3c, legs: null, shoe: 0x2a1f18, izar: ['#d9d6cc', '#cfcabd', '#bdb8aa'], long: true },
  border: { shirt: 0x6e6648, skin: 0x8a5a3c, legs: 0x5d563c, shoe: 0x15130f, vest: 0x3d3a2a, hat: 0x4a2d22 },
  police: { shirt: 0x2f3b36, skin: 0x8a5a3c, legs: 0x252d2a, shoe: 0x0e0e0e, vest: 0x181c1b, hat: 0x1b2420 },
};

export class Humanoid {
  constructor(kind = 'smuggler') {
    const o = OUTFITS[kind];
    this.kind = kind;
    const M = (color, rough = 0.85) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });
    const shirt = M(o.shirt), skin = M(o.skin, 0.7), shoe = M(o.shoe, 0.6), dark = M(0x16110d, 0.8);
    const legMat = o.legs ? M(o.legs) : skin, armLow = o.legs ? shirt : skin;
    this.root = new THREE.Group();
    this.body = new THREE.Group(); this.root.add(this.body);
    this.pelvis = new THREE.Group(); this.body.add(this.pelvis);
    const part = (geo, mat, parent, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz);
      m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
    };
    part(sphere(0.13), o.legs ? legMat : shirt, this.pelvis, 0, 0.0, 0, 1.3, 0.85, 0.92);

    // legs
    this.legs = [];
    for (const side of [1, -1]) {
      const thigh = new THREE.Group(); thigh.position.set(side * HIP_W, 0, 0); this.pelvis.add(thigh);
      const fat = o.legs ? 1.14 : 1; // trousers sit wider than bare legs
      part(lathe('thigh', THIGH), legMat, thigh, 0, 0, 0, fat, 1, fat);
      const knee = new THREE.Group(); knee.position.y = -L1; thigh.add(knee);
      part(lathe('shin', SHIN), legMat, knee, 0, 0, 0.004, fat, 1, fat);
      const foot = new THREE.Group(); foot.position.y = -L2; knee.add(foot);
      part(capsule(0.056, 0.17), shoe, foot, 0, -0.042, -0.075, 0.95, 1, 0.74).rotation.x = -Math.PI / 2;
      part(sphere(0.05), shoe, foot, 0, -0.03, -0.03, 0.95, 0.9, 1.1);
      if (o.legs) part(cylG(0.064, 0.058, 0.2), shoe, foot, 0, 0.08, 0);
      this.legs.push({ side, thigh, knee, foot, gy: 0, tx: 0, kx: 0 });
    }

    // spine, chest, head
    this.spine = new THREE.Group(); this.spine.position.y = 0.07; this.pelvis.add(this.spine);
    part(lathe('torso', TORSO, 16), shirt, this.spine, 0, 0, 0, 1.08, 1, 0.7);
    this.head = new THREE.Group(); this.head.position.y = 0.52; this.spine.add(this.head);
    part(cylG(0.048, 0.056, 0.12), skin, this.head, 0, 0.0, 0);
    part(sphere(0.105), skin, this.head, 0, 0.14, 0.005, 0.9, 1.1, 0.98);
    part(sphere(0.07), skin, this.head, 0, 0.085, 0.03, 1.0, 0.8, 1.0); // jaw
    part(boxG(0.028, 0.05, 0.04), skin, this.head, 0, 0.125, 0.1); // nose
    part(sphere(0.072), dark, this.head, 0, 0.07, 0.034, 1.0, 0.62, 0.98); // short beard
    for (const ex of [-0.036, 0.036]) { part(sphere(0.013), dark, this.head, ex, 0.155, 0.092, 1.3, 0.7, 0.6); part(boxG(0.04, 0.009, 0.012), dark, this.head, ex, 0.176, 0.094); }
    if (kind === 'smuggler') {
      part(sphere(0.108), dark, this.head, 0, 0.165, -0.012, 0.95, 0.95, 1); // hair
      // wreath of herbs and marigolds worn in the mountains
      const wreath = part(new THREE.TorusGeometry(0.108, 0.02, 6, 18), M(0x3f6b2c), this.head, 0, 0.19, 0);
      wreath.rotation.x = Math.PI / 2 - 0.12;
      const flower = M(0xe8a020, 0.6);
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * TAU;
        part(sphere(0.018), flower, this.head, Math.sin(a) * 0.112, 0.19 + Math.cos(a) * 0.014, Math.cos(a) * 0.112);
      }
    } else if (kind === 'dealer') {
      const cloth = M(0xc9c4b6);
      part(sphere(0.118), cloth, this.head, 0, 0.165, -0.015, 1, 0.95, 1.05);
      part(boxG(0.25, 0.2, 0.03), cloth, this.head, 0, 0.06, -0.1);
      part(new THREE.TorusGeometry(0.1, 0.014, 5, 16), dark, this.head, 0, 0.215, -0.01).rotation.x = Math.PI / 2;
    } else {
      const hat = M(o.hat);
      part(sphere(0.112), hat, this.head, 0.015, 0.2, -0.005, 1.08, 0.5, 1.05);
      part(sphere(0.108), dark, this.head, 0, 0.16, -0.015, 0.95, 0.9, 1);
      const vest = M(o.vest, 0.7);
      part(lathe('vest', TORSO.slice(3), 16), vest, this.spine, 0, 0.005, 0, 1.13, 0.98, 0.76);
      part(boxG(0.34, 0.06, 0.22), dark, this.spine, 0, 0.03, 0); // belt
      part(boxG(0.09, 0.11, 0.05), vest, this.spine, 0.08, 0.22, 0.13); part(boxG(0.09, 0.11, 0.05), vest, this.spine, -0.08, 0.22, 0.13);
      part(boxG(0.07, 0.12, 0.04), dark, this.spine, 0.1, 0.33, 0.125); // radio
    }

    // arms
    this.arms = [];
    for (const side of [1, -1]) {
      const sh = new THREE.Group(); sh.position.set(side * 0.2, 0.43, 0); this.spine.add(sh);
      part(sphere(0.066), shirt, sh, 0, 0.0, 0, 1, 0.9, 1);
      part(lathe('upper', UPPER, 10), shirt, sh);
      const elbow = new THREE.Group(); elbow.position.y = -0.28; sh.add(elbow);
      part(lathe('fore', FORE, 10), armLow, elbow);
      const hand = part(sphere(0.047), skin, elbow, 0, -0.285, 0.004, 0.72, 1.25, 1);
      this.arms.push({ side, sh, elbow, hand });
    }

    if (kind === 'smuggler' || kind === 'dealer') {
      // wrap skirt (izar); the hem follows the legs each frame
      const len = o.long ? 0.82 : 0.58;
      const g = new THREE.CylinderGeometry(0.172, o.long ? 0.24 : 0.205, len, 18, 4, true);
      g.translate(0, 0.07 - len / 2, 0);
      this.skirtBase = g.attributes.position.array.slice();
      this.skirtLen = len;
      const mat = new THREE.MeshStandardMaterial({ map: plaidTexture(...o.izar), roughness: 0.9, side: THREE.DoubleSide });
      this.skirt = part(g, mat, this.pelvis);
      part(cylG(0.176, 0.178, 0.06, 16), M(0x3a2414, 0.6), this.pelvis, 0, 0.06, 0, 1, 1, 0.93);
      this.skirt.scale.set(1, 1, 0.93);
    }
    if (kind === 'smuggler') {
      // the load: a cloth-wrapped bundle of leafy branches across the back
      const wrap = new THREE.MeshStandardMaterial({ map: plaidTexture('#7d2a26', '#c9b98a', '#2b2a28'), roughness: 0.9 });
      const bundle = new THREE.Group(); bundle.position.set(0, 0.36, -0.17); bundle.rotation.z = 0.32; this.spine.add(bundle);
      const roll = part(cylG(0.115, 0.115, 0.46, 12), wrap, bundle); roll.rotation.z = Math.PI / 2;
      const leaf = M(0x3f7d2a, 0.8);
      for (const s of [-1, 1]) for (let k = 0; k < 5; k++) {
        const c = part(new THREE.ConeGeometry(0.05, 0.2, 5), leaf, bundle, s * (0.27 + (k % 2) * 0.04), (k - 2) * 0.035, ((k * 7) % 5 - 2) * 0.03);
        c.rotation.z = -s * (Math.PI / 2 - 0.25 + k * 0.1);
      }
      const strap = part(boxG(0.045, 0.62, 0.02), M(0x3a2414, 0.6), this.spine, 0.0, 0.32, 0.118);
      strap.rotation.z = 0.72;
      this.bundle = bundle;
    }
    if (kind === 'border' || kind === 'police') {
      const torch = part(cylG(0.022, 0.03, 0.18, 8), dark, this.arms[1].hand, 0, -0.03, 0.08);
      torch.rotation.x = Math.PI / 2;
      this.torch = torch;
    }

    this.phase = 0; this.speedS = 0; this.crouchT = 0; this.airT = 0; this.land = 0; this.landV = 0;
    this.hipY = STAND; this.roll = 0; this.upT = 0; this.giveT = 0; this.time = Math.random() * 10;
    this._v = new THREE.Vector3();
  }

  // s: { speed, crouch, grounded, turnRate, lookYaw, lookPitch, torch, handsUp, give, ground(x,z)->y, yaw, x, y, z }
  update(dt, s) {
    this.time += dt;
    const t = this.time;
    this.speedS = damp(this.speedS, s.speed, 10, dt);
    const v = this.speedS;
    this.crouchT = damp(this.crouchT, s.crouch ? 1 : 0, 9, dt);
    this.airT = damp(this.airT, s.grounded ? 0 : 1, s.grounded ? 14 : 8, dt);
    this.upT = damp(this.upT, s.handsUp ? 1 : 0, 6, dt);
    this.giveT = damp(this.giveT, s.give ? 1 : 0, 5, dt);
    if (s.landed) this.landV = -1.6 * clamp(s.landed / 9, 0.25, 1);
    // landing squash: a critically damped spring
    this.landV += (-this.land * 140 - this.landV * 18) * dt; this.land += this.landV * dt;

    const cr = this.crouchT, air = this.airT;
    const move = smoothstep(0.05, 0.9, v), run = smoothstep(2.2, 5.6, v);
    const stride = clamp(0.62 + 0.12 * v, 0.5, 1.06) * (1 - 0.28 * cr);
    const duty = lerp(0.62, 0.34, smoothstep(1.8, 5.2, v));
    const freq = v > 0.05 ? (v * duty) / stride : 0;
    this.phase = (this.phase + freq * dt) % 1;
    const p = this.phase;

    // body carriage
    const bobSign = lerp(1, -1, run);
    const bob = bobSign * Math.cos(2 * TAU * (p - duty / 2)) * lerp(0.016, 0.042, run) * move;
    let hipY = lerp(STAND, CROUCH, cr) - 0.035 * run + bob + this.land * 0.35 - air * 0.03;
    hipY += Math.sin(t * 1.6) * 0.004 * (1 - move);

    // feet
    let drop = 0;
    const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i];
      const q = (p + (i ? 0.5 : 0)) % 1;
      let fz, fy, pitch = 0;
      if (q < duty) {
        const u = q / duty;
        fz = stride * (0.5 - u); fy = 0;
        pitch = smoothstep(0.62, 1, u) * 0.5 * move;
      } else {
        const u = (q - duty) / (1 - duty), e = u * u * (3 - 2 * u);
        fz = stride * (e - 0.5);
        fy = Math.sin(Math.PI * u) * lerp(0.07, 0.2, run) + run * 0.22 * Math.sin(Math.PI * u) * (1 - u);
        pitch = (1 - u) * (0.5 + 0.5 * run) - u * 0.25;
      }
      fz = fz * move - 0.02 + 0.05 * cr; fy *= move; pitch *= move;
      // tuck in the air
      fz = lerp(fz, i ? -0.16 : 0.2, air); fy = lerp(fy, i ? 0.14 : 0.3, air); pitch = lerp(pitch, 0.5, air);
      const fx = leg.side * (HIP_W + 0.015 + 0.03 * cr);
      // match the foot to the slope under it
      let gy = 0;
      if (s.ground && air < 0.5) {
        const wx = s.x + fx * cy + fz * sy, wz = s.z - fx * sy + fz * cy;
        gy = clamp(s.ground(wx, wz) - s.y, -0.32, 0.32);
      }
      leg.gy = damp(leg.gy, gy, 18, dt);
      drop = Math.min(drop, leg.gy);
      leg.tz = fz; leg.ty = ANKLE + fy + leg.gy; leg.pitch = pitch;
    }
    hipY += drop * 0.7;
    this.hipY = hipY;
    this.pelvis.position.y = hipY;
    for (const leg of this.legs) {
      const dz = leg.tz, dy = leg.ty - hipY;
      const th = Math.atan2(dz, -dy);
      const ik = twoBone(L1, L2, Math.hypot(dz, dy));
      const tx = -(th + ik.a), kx = Math.PI - ik.b;
      leg.thigh.rotation.x = tx; leg.knee.rotation.x = kx; leg.tx = tx; leg.kx = kx;
      leg.thigh.rotation.z = leg.side * (0.03 + 0.05 * cr);
      leg.foot.rotation.x = -(tx + kx) + leg.pitch;
    }

    // spine and head
    const lean = 0.04 + 0.034 * v + 0.7 * cr - air * 0.1;
    const twist = Math.sin(TAU * p) * 0.13 * move;
    this.pelvis.rotation.y = twist * 0.8;
    this.pelvis.rotation.z = Math.sin(TAU * p) * 0.045 * move;
    this.spine.rotation.x = lean + Math.sin(t * 1.6) * 0.012 + this.giveT * 0.25;
    this.spine.rotation.y = -twist * 1.8 + (s.lookYaw || 0) * 0.25;
    this.spine.rotation.z = -this.pelvis.rotation.z * 1.4;
    this.head.rotation.x = -lean * 0.85 + (s.lookPitch || 0) * 0.5 + 0.05;
    this.head.rotation.y = clamp((s.lookYaw || 0) * 0.7, -1.1, 1.1) + twist * 0.9;
    this.roll = damp(this.roll, clamp(-(s.turnRate || 0) * 0.045 * Math.min(v, 6) * 0.3, -0.28, 0.28), 6, dt);
    this.body.rotation.z = this.roll;

    // arms
    const swing = Math.cos(TAU * p) * lerp(0.4, 1.0, run) * move;
    for (let i = 0; i < 2; i++) {
      const arm = this.arms[i], sw = arm.side * swing;
      let ax = sw - 0.42 * cr + 0.05, ez = -(0.16 + 0.12 * move + 1.15 * run + 0.55 * cr) - Math.max(0, -sw) * 0.45;
      let az = arm.side * (0.1 + 0.05 * run);
      if (this.torch && i === 1 && s.torch) { ax = -1.12 + Math.sin(t * 2.1) * 0.03 + bob * 2; ez = -0.32; az = -0.12; }
      ax = lerp(ax, i ? -0.7 : -0.25, air); az = lerp(az, arm.side * 0.55, air); ez = lerp(ez, -0.8, air);
      ax = lerp(ax, -2.75, this.upT); az = lerp(az, arm.side * 0.28, this.upT); ez = lerp(ez, -0.35, this.upT);
      ax = lerp(ax, -1.25, this.giveT); az = lerp(az, -arm.side * 0.12, this.giveT); ez = lerp(ez, -0.5, this.giveT);
      arm.sh.rotation.x = ax; arm.sh.rotation.z = az; arm.elbow.rotation.x = ez;
    }

    if (this.skirt) this._updateSkirt(t, move);
    if (this.bundle) this.bundle.position.y = 0.36 - bob * 0.6 + this.land * 0.1;
  }

  // The wrap follows both thighs: each ring of the cloth is centred on the
  // point that far down the leg on its own side, so knees never poke through.
  _updateSkirt(t, move) {
    const pos = this.skirt.geometry.attributes.position, base = this.skirtBase, len = this.skirtLen;
    const legs = this.legs;
    for (const l of legs) { l.sT = Math.sin(l.tx); l.cT = Math.cos(l.tx); l.sK = Math.sin(l.tx + l.kx); l.cK = Math.cos(l.tx + l.kx); }
    const at = (l, d, out) => {
      if (d <= L1) { out.z = -l.sT * d; out.y = -l.cT * d; }
      else { out.z = -l.sT * L1 - l.sK * (d - L1); out.y = -l.cT * L1 - l.cK * (d - L1); }
    };
    const a = this._a || (this._a = { y: 0, z: 0 }), b = this._b || (this._b = { y: 0, z: 0 });
    for (let k = 0; k < pos.count; k++) {
      const bx = base[k * 3], by = base[k * 3 + 1], bz = base[k * 3 + 2];
      const d = Math.max(0, -by), w = Math.min(1, d / (len - 0.07));
      at(legs[0], d, a); at(legs[1], d, b);
      const side = smoothstep(-0.12, 0.12, bx);
      const pz = lerp(b.z, a.z, side), py = lerp(b.y, a.y, side);
      const flutter = Math.sin(t * 7 + bx * 30) * 0.008 * move * w;
      pos.setXYZ(k, bx * (1 + 0.12 * w), by > 0 ? by : Math.max(py, by) , (bz * (1 + 0.2 * w) + pz) / 0.93 + flutter);
    }
    pos.needsUpdate = true;
    this.skirt.geometry.computeVertexNormals();
  }

  // World position of the right hand (where a guard's torch sits).
  handWorld(out) { return this.arms[1].hand.getWorldPosition(out); }
  headWorld(out) { return this.head.getWorldPosition(out); }
}
