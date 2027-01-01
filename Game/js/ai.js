// Patrols, watchtowers, road vehicles and the helicopter, and how they
// notice, chase and lose the player.
import * as THREE from 'three';
import { Humanoid } from './character.js';
import { makeBeam, makeGlow, fadeBeam } from './fx.js';
import { buildVehicle } from './props.js';
import { PATROLS, ROAD, roadZ, BRIDGE, WORLD } from './layout.js';
import { TAU, clamp, lerp, damp, dampAngle, wrapAngle, smoothstep } from './util.js';

export const DIFFICULTY = {
  easy: { rate: 0.62, range: 0.85, hearing: 0.8, chase: 5.1, search: 10, label: 'سهل' },
  normal: { rate: 1.0, range: 1.0, hearing: 1.0, chase: 5.65, search: 14, label: 'عادي' },
  hard: { rate: 1.45, range: 1.15, hearing: 1.25, chase: 6.35, search: 20, label: 'صعب' },
};

const BARKS = {
  suspicious: ['مين هناك؟', 'وش هالحركة؟', 'كأني شفت شي...'],
  noise: ['سمعت صوت... خلّني أشوف.', 'وش هالصوت؟'],
  stone: ['وش طاح هناك؟', 'صوت حصى... لحظة.'],
  chase: ['وقّف! لا تتحرك!', 'شفته! من هنا!', 'وقّف مكانك!'],
  radio: ['لكل الدوريات: مشتبه به قريب من موقعي!', 'بلاغ: متسلل، أطلب إسناد!'],
  lost: ['وين راح؟', 'ضيّعته... دوّروا حول المكان.'],
  clear: ['ما فيه شي، نرجع للموقع.', 'المنطقة نظيفة.'],
  tower: ['البرج: حركة تحت الكشاف!'],
  car: ['الدورية: شخص على جنب الخط! وقّف!'],
  heli: ['الطيران في الطريق لموقعكم.'],
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const _v = new THREE.Vector3(), _d = new THREE.Vector3();

export class Stealth {
  constructor(game) {
    this.g = game; this.T = game.T; this.scene = game.scene;
    this.D = DIFFICULTY.normal;
    this.guards = []; this.towers = []; this.vehicles = []; this.parked = [];
    this.level = 0; this.maxDetect = 0; this.chaseTime = 0; this.lastKnown = { x: 0, z: 0, t: -99 };
    this.barkT = 0; this.time = 0; this.spotted = 0; this.threats = [];
    PATROLS.forEach((spec) => this._addGuard(spec));
  }

  _addGuard(spec, home = null) {
    const rig = new Humanoid(spec.kind);
    this.scene.add(rig.root);
    const beam = makeBeam(0xfff0cf, 15, 0.21, 0.3);
    const halo = makeGlow(0xffe6b0, 0.9);
    this.scene.add(beam, halo);
    const g = {
      spec, rig, beam, halo, kind: spec.kind, route: spec.route, home, active: !home,
      who: spec.kind === 'police' ? 'الشرطة' : 'حرس الحدود', ph: Math.random() * TAU,
      dir: new THREE.Vector3(), eye: new THREE.Vector3(),
    };
    this.guards.push(g);
    this._resetGuard(g);
    return g;
  }
  _resetGuard(g) {
    const p = g.route[0];
    g.x = p.x; g.z = p.z; g.y = this.T.groundAt(p.x, p.z, 50);
    g.yaw = g.spec.face ?? (g.route.length > 1 ? Math.atan2(g.route[1].x - p.x, g.route[1].z - p.z) : 0);
    g.state = 'patrol'; g.idx = g.route.length > 1 ? 1 : 0; g.wait = 0; g.detect = 0; g.speed = 0; g.look = 0;
    g.tx = p.x; g.tz = p.z; g.timer = 0; g.lost = 0; g.hold = 0; g.stuck = 0; g.avoidT = 0; g.avoidDir = 1; g.sees = false;
    if (g.home) { g.active = false; g.rig.root.visible = false; g.beam.visible = false; g.halo.visible = false; }
  }

  addTower(spec, head, beam) {
    const halo = makeGlow(0xdfe9ff, 3.2); this.scene.add(halo);
    this.towers.push({ ...spec, head, beam, halo, detect: 0, track: 0, gx: spec.x, gz: spec.z, dir: new THREE.Vector3(), spotR: 6 });
  }

  addVehicle(kind, x, dir) {
    const v = buildVehicle(kind);
    this.scene.add(v.group);
    const beam = makeBeam(0xfff4dd, 30, 0.3, 0.22);
    const halo = makeGlow(0xfff1d0, 3.0); halo.position.set(0, 0.98, 2.5); v.group.add(halo);
    this.scene.add(beam);
    const officer = this._addGuard({ kind: 'police', route: [{ x, z: roadZ(x) }] }, true);
    const veh = { ...v, kind, x, dir, x0: x, dir0: dir, speed: 10.5, yaw: 0, state: 'drive', turn: 0, detect: 0, beam, officer, flash: false, fwd: new THREE.Vector3(), z: roadZ(x), stopX: x };
    officer.home = veh;
    this.vehicles.push(veh);
    return veh;
  }
  addParked(spec) {
    const v = buildVehicle(spec.kind);
    v.group.position.set(spec.x, spec.y, spec.z); v.group.rotation.y = spec.yaw;
    this.scene.add(v.group);
    this.T.addBox(spec.x, spec.z, 1.1, 2.45, spec.yaw, 2);
    this.parked.push({ ...v, ...spec });
  }

  makeHeli() {
    const grp = new THREE.Group();
    const M = new THREE.MeshStandardMaterial({ color: 0x20262b, roughness: 0.5, metalness: 0.4 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.1, 2.6, 6, 12), M); body.rotation.x = Math.PI / 2; grp.add(body);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.42, 4.6, 8), M); tail.rotation.x = Math.PI / 2; tail.position.set(0, 0.35, -4.2); grp.add(tail);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.4, 0.8), M); fin.position.set(0, 0.9, -6.3); grp.add(fin);
    const rotor = new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.4, 0.04, 24), new THREE.MeshBasicMaterial({ color: 0x0b0d10, transparent: true, opacity: 0.28 }));
    rotor.position.y = 1.5; grp.add(rotor);
    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2211 })); nav.position.set(0, -1.0, -1); grp.add(nav);
    grp.visible = false; this.scene.add(grp);
    const beam = makeBeam(0xdde8ff, 60, 0.12, 0.32); beam.visible = false; this.scene.add(beam);
    this.heli = { grp, rotor, nav, beam, active: false, leaving: false, x: 0, y: 0, z: 0, ang: 0, sx: 0, sz: 0, track: 0, dir: new THREE.Vector3(), called: false };
  }

  // Freeze the chase around a caught player.
  holdAll(x, z) {
    this.holdX = x; this.holdZ = z;
    for (const g of this.guards) if (g.active && (g.state === 'chase' || (g.state === 'search' && Math.hypot(g.x - x, g.z - z) < 30))) g.state = 'hold';
  }

  setDifficulty(key) { this.D = DIFFICULTY[key] || DIFFICULTY.normal; }

  reset() {
    for (const g of this.guards) this._resetGuard(g);
    for (const t of this.towers) { t.detect = 0; t.track = 0; }
    for (const v of this.vehicles) { v.x = v.x0; v.dir = v.dir0; v.state = 'drive'; v.detect = 0; v.flash = false; v.turn = 0; }
    if (this.heli) { this.heli.active = false; this.heli.called = false; this.heli.grp.visible = false; this.heli.beam.visible = false; }
    this.level = 0; this.maxDetect = 0; this.chaseTime = 0; this.lastKnown.t = -99;
  }

  bark(who, kind) {
    if (this.time - this.barkT < 2.4) return;
    this.barkT = this.time;
    this.g.hud.subtitle(who, pick(BARKS[kind]));
    this.g.audio.radio();
  }

  // Something made a sound. kind: 'step' | 'stone' | 'splash'
  noise(x, z, radius, kind) {
    const r = radius * this.D.hearing;
    for (const g of this.guards) {
      if (!g.active || g.state === 'chase') continue;
      const d = Math.hypot(g.x - x, g.z - z);
      if (d > r) continue;
      if (kind === 'stone') {
        g.detect = Math.max(g.detect, 0.42);
        if (g.state !== 'search') this._suspect(g, x, z, 'stone');
        else { g.tx = x; g.tz = z; }
      } else {
        g.detect = Math.min(0.9, g.detect + 0.2 * (1 - d / r));
        if (g.detect > 0.38 && (g.state === 'patrol' || g.state === 'return')) this._suspect(g, x, z, 'noise');
      }
    }
  }

  _suspect(g, x, z, why) {
    g.state = 'suspicious'; g.tx = x; g.tz = z; g.timer = 0; g.wait = 0.9;
    this.bark(g.who, why);
  }
  _alert(x, z, by) {
    this.lastKnown.x = x; this.lastKnown.z = z; this.lastKnown.t = this.time;
    for (const g of this.guards) {
      if (!g.active || g === by || g.state === 'chase') continue;
      if (Math.hypot(g.x - x, g.z - z) < 78) { g.state = 'search'; g.tx = x; g.tz = z; g.timer = 0; g.detect = Math.max(g.detect, 0.65); g.rush = true; }
    }
    for (const v of this.vehicles) {
      if (v.state === 'drive' && Math.abs(z - roadZ(x)) < 75 && Math.abs(v.x - x) < 260) { v.state = 'respond'; v.stopX = clamp(x, WORLD.minX + 20, WORLD.maxX - 20); v.flash = true; }
    }
  }

  // How fast an observer is noticing the player, per second (0 = cannot see).
  _rate(ex, ey, ez, yaw, half, R, P, beamLit) {
    const dx = P.x - ex, dz = P.z - ez, dist = Math.hypot(dx, dz);
    const D = this.D;
    R *= D.range;
    if (dist > R * 1.2) return 0;
    const off = Math.abs(wrapAngle(Math.atan2(dx, dz) - yaw));
    const close = dist < 2.3;
    if (!close && off > half && !(off < 1.3 && dist < 6.5)) return 0;
    const lit = Math.max(P.lit, beamLit && off < 0.3 && dist < 23 ? 1 : 0);
    const eff = R * (lit > 0.5 ? 1.15 : P.crouch ? 0.42 : 0.72);
    if (dist > eff) return 0;
    if (P.inBush && P.crouch && dist > 2.3) return 0;
    const ty = P.y + (P.crouch ? 0.7 : 1.3);
    if (!this.T.clearLine(ex, ey, ez, P.x, ty, P.z)) return 0;
    let rate = lerp(2.5, 0.32, dist / eff);
    if (P.crouch) rate *= 0.62;
    if (P.inBush) rate *= P.crouch ? 0.5 : 0.35;
    if (P.speed > 5.5) rate *= 1.25;
    if (P.speed < 0.2 && P.crouch) rate *= 0.75;
    return rate * D.rate;
  }

  _canSee(ex, ey, ez, P, max) {
    const dist = Math.hypot(P.x - ex, P.z - ez);
    if (dist > max) return false;
    if (P.inBush && P.crouch && dist > 3.5) return false;
    return this.T.clearLine(ex, ey, ez, P.x, P.y + (P.crouch ? 0.7 : 1.3), P.z);
  }

  _move(g, tx, tz, speed, dt) {
    const dx = tx - g.x, dz = tz - g.z, d = Math.hypot(dx, dz);
    if (d < 0.45) { g.speed = damp(g.speed, 0, 10, dt); return true; }
    let want = Math.atan2(dx, dz);
    if (g.avoidT > 0) { want += g.avoidDir * 1.25; g.avoidT -= dt; }
    const prevYaw = g.yaw;
    g.yaw = dampAngle(g.yaw, want, 7, dt);
    g.turnRate = wrapAngle(g.yaw - prevYaw) / dt;
    const align = Math.max(0, Math.cos(wrapAngle(want - g.yaw)));
    g.speed = damp(g.speed, speed * (0.2 + 0.8 * align), 6, dt);
    const ox = g.x, oz = g.z;
    g.x += Math.sin(g.yaw) * g.speed * dt; g.z += Math.cos(g.yaw) * g.speed * dt;
    this.T.resolve(g, 0.42, g.y);
    const moved = Math.hypot(g.x - ox, g.z - oz);
    g.stuck = moved < g.speed * dt * 0.4 ? g.stuck + dt : Math.max(0, g.stuck - dt * 2);
    if (g.stuck > 0.45 && g.avoidT <= 0) { g.avoidT = 1.0; g.avoidDir = Math.random() < 0.5 ? -1 : 1; g.stuck = 0; }
    return false;
  }

  update(dt, P) {
    this.time += dt;
    const T = this.T, t = this.time, pool = this.g.lights;
    this.threats.length = 0;
    const cam = this.g.camera.position;
    let level = 0, maxDetect = 0, caught = null;

    // ---- dynamic light falling on the player ----
    let lit = T.litAt(P.x, P.z);
    for (const tw of this.towers) if (Math.hypot(P.x - tw.gx, P.z - tw.gz) < tw.spotR) lit = 1;
    for (const v of this.vehicles) {
      const dx = P.x - v.x, dz = P.z - v.z, d = Math.hypot(dx, dz);
      if (d < 42 && Math.abs(wrapAngle(Math.atan2(dx, dz) - v.yaw)) < 0.32) lit = Math.max(lit, 1 - d / 60);
    }
    if (this.heli && this.heli.active && Math.hypot(P.x - this.heli.sx, P.z - this.heli.sz) < 7) lit = 1;
    P.lit = lit;

    // ---- guards ----
    for (const g of this.guards) {
      if (!g.active) continue;
      const distP = Math.hypot(P.x - g.x, P.z - g.z);
      // where the guard is looking
      const scan = g.spec.scan ?? (g.state === 'patrol' ? 0.45 : 0.8);
      const fixed = g.state === 'chase' || g.state === 'hold' || (g.state === 'suspicious' && !(g.hold > 0));
      const lookWant = fixed ? 0 : Math.sin(t * (g.state === 'search' ? 1.5 : 0.62) + g.ph) * scan * (g.wait > 0 || g.route.length === 1 ? 1.5 : 1);
      g.look = damp(g.look, lookWant, 5, dt);
      const viewYaw = g.yaw + g.look;
      g.eye.set(g.x, g.y + 1.62, g.z);

      // notice the player
      const alertMul = g.state === 'suspicious' ? 1.35 : g.state === 'search' ? 1.7 : 1;
      const rate = g.state === 'chase' || g.state === 'hold' ? 0 : distP < 60 ? this._rate(g.x, g.y + 1.62, g.z, viewYaw, 0.62, 30, P, true) * alertMul : 0;
      g.sees = rate > 0;
      if (g.state !== 'chase' && g.state !== 'hold') {
        if (rate > 0) { g.detect = Math.min(1, g.detect + rate * dt); g.seenX = P.x; g.seenZ = P.z; }
        else g.detect = Math.max(0, g.detect - (g.state === 'search' ? 0.05 : 0.26) * dt);
        if (g.detect >= 1) {
          g.state = 'chase'; g.lost = 0; this.spotted++;
          this.bark(g.who, 'chase'); this.g.audio.sting();
          this._alert(P.x, P.z, g);
          setTimeout(() => this.bark(g.who, 'radio'), 2600);
        } else if (g.detect > 0.38 && rate > 0 && (g.state === 'patrol' || g.state === 'return')) {
          this._suspect(g, P.x, P.z, 'suspicious');
        }
      }

      // act
      if (g.state === 'patrol') {
        if (g.route.length === 1) {
          const home = g.route[0];
          if (Math.hypot(g.x - home.x, g.z - home.z) > 0.8) this._move(g, home.x, home.z, 1.45, dt);
          else { g.speed = damp(g.speed, 0, 8, dt); if (g.spec.face !== undefined) g.yaw = dampAngle(g.yaw, g.spec.face, 3, dt); }
        } else if (g.wait > 0) { g.wait -= dt; g.speed = damp(g.speed, 0, 8, dt); }
        else if (this._move(g, g.route[g.idx].x, g.route[g.idx].z, 1.45, dt)) { g.idx = (g.idx + 1) % g.route.length; g.wait = 1.5 + Math.random() * 2.5; }
      } else if (g.state === 'suspicious') {
        g.timer += dt;
        if (rate > 0) { g.tx = P.x; g.tz = P.z; }
        if (g.wait > 0) { g.wait -= dt; g.speed = damp(g.speed, 0, 8, dt); g.yaw = dampAngle(g.yaw, Math.atan2(g.tx - g.x, g.tz - g.z), 5, dt); }
        else if (this._move(g, g.tx, g.tz, 2.0, dt) || g.timer > 16) {
          g.hold = (g.hold || 0) + dt;
          if (g.hold > 3.5 || g.timer > 16) { g.hold = 0; g.state = 'return'; if (g.detect < 0.3) this.bark(g.who, 'clear'); }
        }
      } else if (g.state === 'chase') {
        const see = this._canSee(g.x, g.y + 1.62, g.z, P, P.lit > 0.5 ? 46 : 33);
        if (see) { g.lost = 0; g.tx = P.x; g.tz = P.z; this.lastKnown.x = P.x; this.lastKnown.z = P.z; this.lastKnown.t = t; g.sees = true; }
        else g.lost += dt;
        const arrived = this._move(g, g.tx, g.tz, this.D.chase, dt);
        if (see && distP < 1.55 && Math.abs(P.y - g.y) < 2) caught = g;
        if (!see && (arrived || g.lost > 6)) { g.state = 'search'; g.timer = 0; g.detect = 0.7; g.rush = false; this.bark(g.who, 'lost'); }
        level = 2;
      } else if (g.state === 'search') {
        g.timer += dt;
        const arrived = this._move(g, g.tx, g.tz, g.rush ? this.D.chase * 0.85 : 2.9, dt);
        if (arrived) {
          g.rush = false;
          const a = Math.random() * TAU, r = 5 + Math.random() * 11;
          g.tx = this.lastKnown.x + Math.cos(a) * r; g.tz = this.lastKnown.z + Math.sin(a) * r;
        }
        if (g.timer > this.D.search) { g.state = 'return'; g.detect = Math.min(g.detect, 0.3); this.bark(g.who, 'clear'); }
        level = Math.max(level, 1);
      } else if (g.state === 'hold') {
        // the player has been caught: stand and keep the torch on him
        g.speed = damp(g.speed, 0, 10, dt);
        g.yaw = dampAngle(g.yaw, Math.atan2(this.holdX - g.x, this.holdZ - g.z), 6, dt);
        level = 2;
      } else if (g.state === 'return') {
        const home = g.home ? { x: g.home.x + 2.4 * Math.cos(g.home.yaw), z: g.home.z - 2.4 * Math.sin(g.home.yaw) } : g.route[g.idx];
        if (this._move(g, home.x, home.z, 1.9, dt)) {
          g.state = 'patrol';
          if (g.home) { g.active = false; g.rig.root.visible = false; g.beam.visible = false; g.halo.visible = false; g.home.state = 'drive'; g.home.flash = false; }
        }
      }
      if (g.state === 'suspicious') level = Math.max(level, 1);
      if (g.state !== 'chase') maxDetect = Math.max(maxDetect, g.detect);
      if ((g.detect > 0.12 && g.sees) || g.state === 'chase') this.threats.push({ x: g.x, z: g.z, v: g.state === 'chase' ? 1 : g.detect });

      // pose, beam, light
      g.y = damp(g.y, T.groundAt(g.x, g.z, g.y + 0.6), 14, dt);
      const near = Math.hypot(cam.x - g.x, cam.z - g.z) < 175;
      g.rig.root.visible = near; g.beam.visible = near; g.halo.visible = near;
      if (near) {
        g.rig.root.position.set(g.x, g.y, g.z); g.rig.root.rotation.y = g.yaw;
        g.rig.update(dt, { speed: g.speed, crouch: false, grounded: true, turnRate: g.turnRate || 0, lookYaw: g.look, torch: true, ground: this._ground, x: g.x, y: g.y, z: g.z, yaw: g.yaw });
        const cy = Math.cos(g.yaw), sy = Math.sin(g.yaw);
        const hx = g.x + (-0.23 * cy + 0.5 * sy), hz = g.z + (0.23 * sy + 0.5 * cy), hy = g.y + 1.22;
        const pitch = g.state === 'chase' ? 0.1 : 0.2;
        g.dir.set(Math.sin(viewYaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(viewYaw) * Math.cos(pitch));
        g.beam.position.set(hx, hy, hz); g.beam.aim(g.dir);
        g.halo.position.set(hx + g.dir.x * 0.12, hy, hz + g.dir.z * 0.12);
        fadeBeam(g.beam, cam, g.dir, g.halo);
        const hot = g.state === 'chase' || g.state === 'hold' ? 1 : g.detect;
        g.beam.material.uniforms.color.value.setRGB(1, lerp(0.94, 0.6, hot), lerp(0.8, 0.42, hot));
        pool.spot(hx, hy, hz, g.dir, 0xffe9c4, 560, 32, 0.4, 1.6, 0.55);
      }
    }

    // ---- watchtowers ----
    for (const tw of this.towers) {
      const distP = Math.hypot(P.x - tw.x, P.z - tw.z);
      let gx, gz;
      if (tw.track > 0) {
        gx = damp(tw.gx, P.x, 4.5, dt); gz = damp(tw.gz, P.z, 4.5, dt);
      } else {
        const a = tw.aim + Math.sin(t * tw.speed + tw.x) * tw.arc;
        const r = tw.reach * (0.78 + 0.22 * Math.sin(t * tw.speed * 0.43 + 1.3));
        gx = damp(tw.gx, tw.x + Math.sin(a) * r, 3, dt); gz = damp(tw.gz, tw.z + Math.cos(a) * r, 3, dt);
      }
      tw.gx = gx; tw.gz = gz;
      const gy = T.heightAt(gx, gz);
      tw.dir.set(gx - tw.x, gy - tw.y, gz - tw.z);
      const len = tw.dir.length(); tw.dir.divideScalar(len);
      const inSpot = Math.hypot(P.x - gx, P.z - gz) < tw.spotR && distP < tw.reach * 1.9 &&
        T.clearLine(tw.x, tw.y, tw.z, P.x, P.y + (P.crouch ? 0.7 : 1.3), P.z);
      if (inSpot && !(P.inBush && P.crouch)) {
        tw.detect = Math.min(1, tw.detect + 1.5 * (P.crouch ? 0.7 : 1) * this.D.rate * dt);
        if (tw.detect >= 1) {
          if (tw.track <= 0) { this.spotted++; this.bark('البرج', 'tower'); this.g.audio.sting(); }
          tw.track = 3.5; this._alert(P.x, P.z, null);
        }
      } else { tw.detect = Math.max(0, tw.detect - 0.45 * dt); tw.track -= dt; }
      if (tw.track > 0) level = 2;
      maxDetect = Math.max(maxDetect, tw.track > 0 ? 0 : tw.detect);
      if (tw.detect > 0.1) this.threats.push({ x: tw.x, z: tw.z, v: tw.track > 0 ? 1 : tw.detect });
      const ang = Math.atan(tw.spotR / len);
      tw.beam.position.set(tw.x, tw.y, tw.z); tw.beam.aim(tw.dir);
      const rr = Math.tan(ang) * len; tw.beam.scale.set(rr, rr, len);
      tw.head.position.set(tw.x, tw.y, tw.z); tw.head.quaternion.copy(tw.beam.quaternion);
      tw.halo.position.set(tw.x + tw.dir.x * 0.5, tw.y + tw.dir.y * 0.5, tw.z + tw.dir.z * 0.5);
      fadeBeam(tw.beam, cam, tw.dir, tw.halo);
      const hot = tw.track > 0 ? 1 : tw.detect;
      tw.beam.material.uniforms.color.value.setRGB(1, lerp(0.95, 0.55, hot), lerp(1, 0.45, hot));
      pool.spot(tw.x, tw.y, tw.z, tw.dir, 0xe2ecff, 15000, len + 25, ang * 1.15, 3, 0.35);
    }

    // ---- road vehicles ----
    for (const v of this.vehicles) {
      const dzdx = 0.12 * Math.cos(v.x * 0.012 + 1);
      let speed = 0;
      if (v.state === 'drive') {
        speed = v.speed;
        if ((v.dir > 0 && v.x > WORLD.maxX - 14) || (v.dir < 0 && v.x < WORLD.minX + 14)) { v.state = 'turn'; v.turn = 0; }
      } else if (v.state === 'turn') {
        v.turn += dt / 2.6;
        if (v.turn >= 1) { v.dir = -v.dir; v.state = 'drive'; v.turn = 0; }
      } else if (v.state === 'respond') {
        const gap = v.stopX - v.x;
        if (Math.sign(gap) !== v.dir && Math.abs(gap) > 6) { v.state = 'turnR'; v.turn = 0; }
        else if (Math.abs(gap) > 4) speed = Math.min(15, 4 + Math.abs(gap) * 0.7);
        else {
          v.state = 'stopped';
          const o = v.officer;
          if (!o.active) {
            o.active = true; o.rig.root.visible = true;
            o.x = v.x + 2.4 * Math.cos(v.yaw); o.z = v.z - 2.4 * Math.sin(v.yaw); o.y = T.groundAt(o.x, o.z, 50);
            o.state = 'search'; o.tx = this.lastKnown.x; o.tz = this.lastKnown.z; o.timer = 0; o.detect = 0.7; o.rush = true; o.yaw = v.yaw;
          }
        }
      } else if (v.state === 'turnR') {
        v.turn += dt / 2.2;
        if (v.turn >= 1) { v.dir = -v.dir; v.state = 'respond'; v.turn = 0; }
      }
      v.vel = damp(v.vel || 0, speed, 2.2, dt);
      v.x += v.dir * v.vel * dt / Math.hypot(1, dzdx);
      v.z = roadZ(v.x);
      const baseYaw = Math.atan2(v.dir, v.dir * dzdx);
      v.yaw = baseYaw + (v.state === 'turn' || v.state === 'turnR' ? smoothstep(0, 1, v.turn) * Math.PI : 0);
      v.group.position.set(v.x, ROAD.height + 0.06, v.z); v.group.rotation.y = v.yaw;
      for (const w of v.wheels) w.rotation.x += v.vel * dt / 0.4;
      v.fwd.set(Math.sin(v.yaw), -0.055, Math.cos(v.yaw)).normalize();
      const fx = v.x + Math.sin(v.yaw) * 2.4, fz = v.z + Math.cos(v.yaw) * 2.4, fy = ROAD.height + 1.0;
      v.beam.position.set(fx, fy, fz); v.beam.aim(v.fwd); fadeBeam(v.beam, cam, v.fwd);
      pool.spot(fx, fy, fz, v.fwd, 0xfff1d8, 3200, 70, 0.5, 2.2, 0.6);
      // eyes
      const distP = Math.hypot(P.x - v.x, P.z - v.z);
      if (v.state === 'drive' && distP < 60) {
        const rate = this._rate(v.x, ROAD.height + 1.5, v.z, v.yaw, 0.42, 46, P, false);
        if (rate > 0) v.detect = Math.min(1, v.detect + rate * 0.9 * dt); else v.detect = Math.max(0, v.detect - 0.3 * dt);
        if (v.detect >= 1) { this.spotted++; this.bark('الدورية', 'car'); this.g.audio.sting(); this._alert(P.x, P.z, null); v.state = 'respond'; v.stopX = P.x; v.flash = true; }
        maxDetect = Math.max(maxDetect, v.detect);
        if (v.detect > 0.1) this.threats.push({ x: v.x, z: v.z, v: v.detect });
      } else v.detect = Math.max(0, v.detect - 0.3 * dt);
      if (v.state !== 'drive' && v.state !== 'turn') level = Math.max(level, 1);
      if (distP < 2.5 && v.vel > 2.5 && Math.abs(P.y - ROAD.height) < 1.6) caught = caught || { who: 'الدورية', x: v.x, z: v.z, car: true };
      this._flash(v, v.flash, t, pool, v.x, ROAD.height + 2.1, v.z);
    }
    for (const v of this.parked) this._flash(v, v.flashing, t, pool, v.x, v.y + 2.1, v.z);

    // ---- helicopter: called in when a chase drags on ----
    if (level === 2) this.chaseTime += dt; else this.chaseTime = Math.max(0, this.chaseTime - dt * 0.5);
    this._heli(dt, P, level, pool);
    if (this.heli.active && this.heli.track > 0) level = 2;

    if (level === 2 && this.level < 2) this.g.onAlert();
    if (level < 2 && this.level === 2) this.g.onLost();
    this.level = level; this.maxDetect = level === 2 ? 1 : maxDetect;
    if (caught) this.g.onCaught(caught);
  }

  _flash(v, on, t, pool, x, y, z) {
    const ph = Math.floor(t * 5.5) % 2;
    v.red.material.color.setHex(on && ph === 0 ? 0xff2a1a : 0x330806);
    v.blue.material.color.setHex(on && ph === 1 ? 0x2a5cff : 0x060c33);
    if (on) {
      v.red.material.color.multiplyScalar(ph === 0 ? 5 : 1); v.blue.material.color.multiplyScalar(ph === 1 ? 5 : 1);
      pool.point(x, y, z, ph === 0 ? 0xff2211 : 0x2255ff, 90, 34, 1.8);
    }
  }

  _heli(dt, P, level, pool) {
    const h = this.heli, T = this.T, t = this.time;
    if (!h.active) {
      if (this.chaseTime > 20 && !h.called) {
        h.called = true; h.active = true; h.leaving = false; h.track = 0;
        h.x = this.lastKnown.x + 40; h.z = this.lastKnown.z - 260; h.y = T.heightAt(this.lastKnown.x, this.lastKnown.z) + 70;
        h.sx = this.lastKnown.x; h.sz = this.lastKnown.z; h.ang = Math.random() * TAU;
        h.grp.visible = true; h.beam.visible = true;
        this.bark('العمليات', 'heli');
      }
      return;
    }
    if (level === 0 && this.time - this.lastKnown.t > 16) h.leaving = true;
    h.ang += dt * 0.32;
    const cx = h.leaving ? this.lastKnown.x + 80 : this.lastKnown.x + Math.cos(h.ang) * 34;
    const cz = h.leaving ? this.lastKnown.z - 520 : this.lastKnown.z + Math.sin(h.ang) * 34;
    const cyy = T.heightAt(clamp(cx, WORLD.minX, WORLD.maxX), clamp(cz, WORLD.minZ, WORLD.maxZ)) + 48;
    const ox = h.x, oz = h.z;
    const sp = 1 - Math.exp(-dt * 0.55);
    h.x += clamp((cx - h.x) * sp, -26 * dt, 26 * dt); h.z += clamp((cz - h.z) * sp, -26 * dt, 26 * dt); h.y = damp(h.y, cyy, 0.8, dt);
    const vx = (h.x - ox) / dt, vz = (h.z - oz) / dt;
    if (Math.hypot(vx, vz) > 0.5) h.grp.rotation.y = dampAngle(h.grp.rotation.y, Math.atan2(vx, vz), 2, dt);
    h.grp.position.set(h.x, h.y, h.z);
    h.grp.rotation.x = clamp(Math.hypot(vx, vz) * 0.012, 0, 0.3);
    h.rotor.rotation.y += dt * 38;
    h.nav.visible = Math.floor(t * 2.2) % 2 === 0;
    if (h.leaving && Math.hypot(h.x - P.x, h.z - P.z) > 420) { h.active = false; h.called = false; h.grp.visible = false; h.beam.visible = false; this.chaseTime = 0; return; }
    // searchlight wanders around the last known spot and locks on if it finds the player
    const onP = Math.hypot(P.x - h.sx, P.z - h.sz) < 7 && !(P.inBush && P.crouch) && !h.leaving &&
      T.clearLine(h.x, h.y - 1.5, h.z, P.x, P.y + 1, P.z);
    if (onP) { h.track = Math.min(2.5, h.track + dt * 1.6 * this.D.rate); } else h.track = Math.max(0, h.track - dt);
    let wx, wz;
    if (h.track > 0.9) { wx = P.x; wz = P.z; this.lastKnown.x = P.x; this.lastKnown.z = P.z; this.lastKnown.t = t; this._alert(P.x, P.z, null); }
    else { wx = this.lastKnown.x + Math.sin(t * 0.7) * 16 + Math.sin(t * 0.23) * 9; wz = this.lastKnown.z + Math.cos(t * 0.53) * 16; }
    h.sx = damp(h.sx, wx, h.track > 0.9 ? 5 : 1.6, dt); h.sz = damp(h.sz, wz, h.track > 0.9 ? 5 : 1.6, dt);
    const gy = T.heightAt(h.sx, h.sz);
    h.dir.set(h.sx - h.x, gy - (h.y - 1.5), h.sz - h.z);
    const len = h.dir.length(); h.dir.divideScalar(len);
    const ang = Math.atan(7 / len), rr = Math.tan(ang) * len;
    h.beam.position.set(h.x, h.y - 1.5, h.z); h.beam.aim(h.dir); h.beam.scale.set(rr, rr, len); fadeBeam(h.beam, this.g.camera.position, h.dir);
    h.beam.visible = !h.leaving;
    if (!h.leaving) pool.spot(h.x, h.y - 1.5, h.z, h.dir, 0xe6eeff, 52000, len + 30, ang * 1.15, 3.5, 0.3);
    if (h.track > 0.3) this.threats.push({ x: h.x, z: h.z, v: Math.min(1, h.track) });
  }

  _ground = (x, z) => this.T.heightAt(x, z);
}
