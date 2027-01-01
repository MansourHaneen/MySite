// The smuggler: movement, stamina, stone throwing and the chase camera.
import * as THREE from 'three';
import { Humanoid } from './character.js';
import { WORLD, BORDER_Z, ROAD } from './layout.js';
import { clamp, lerp, damp, dampAngle, wrapAngle, smoothstep } from './util.js';

const SPEED = { crouch: 1.95, walk: 4.4, sprint: 7.1 };
const _g = { x: 0, z: 0 };

export class Player {
  constructor(game) {
    this.g = game; this.T = game.T;
    this.rig = new Humanoid('smuggler');
    game.scene.add(this.rig.root);
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.yaw = Math.PI; this.camYaw = Math.PI; this.camPitch = -0.12; this.camDist = 4.4; this.fov = 58;
    this.pivot = new THREE.Vector3(); this.shake = 0;
    this.stones = [];
    const rockGeo = new THREE.IcosahedronGeometry(0.07, 0), rockMat = new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.9 });
    for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(rockGeo, rockMat); m.visible = false; game.scene.add(m); this.stones.push({ m, live: false, v: new THREE.Vector3() }); }
    this.spawn({ x: 0, z: 0, yaw: Math.PI });
  }

  spawn(s) {
    this.pos.set(s.x, this.T.groundAt(s.x, s.z, 999), s.z);
    this.vel.set(0, 0, 0);
    this.yaw = s.yaw ?? Math.PI; this.camYaw = this.yaw; this.camPitch = -0.12;
    this.grounded = true; this.crouch = false; this.stamina = 100; this.tired = false; this.restT = 0;
    this.inBush = false; this.lit = 0; this.speed = 0; this.frozen = false; this.handsUp = false; this.give = false;
    this.throwT = 0; this.throwCd = 0; this.lastPhase = 0; this.turnRate = 0; this.inWater = 0; this.edgeT = 0; this.interact = 0;
    this.pivot.set(s.x, this.pos.y + 1.45, s.z);
    this.rig.root.position.copy(this.pos); this.rig.root.rotation.y = this.yaw;
  }

  update(dt, inp) {
    const T = this.T, g = this.g;
    if (this.frozen) inp = { mx: 0, mz: 0, lookX: inp.lookX, lookY: inp.lookY };

    // ---- camera aim ----
    this.camYaw = wrapAngle(this.camYaw - (inp.lookX || 0));
    this.camPitch = clamp(this.camPitch - (inp.lookY || 0), -1.15, 0.5);

    // ---- stance ----
    if (inp.crouch && this.grounded) this.crouch = !this.crouch;
    let landed = 0;
    if (inp.jump && this.grounded) {
      if (this.crouch) this.crouch = false;
      else if (this.stamina > 6) { this.vel.y = 6.7; this.grounded = false; this.stamina -= 7; g.audio.step('jump', 0.5); }
    }

    // ---- wanted velocity ----
    const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
    let mx = fx * (inp.mz || 0) - fz * (inp.mx || 0), mz = fz * (inp.mz || 0) + fx * (inp.mx || 0);
    let mag = Math.hypot(mx, mz);
    if (mag > 1) { mx /= mag; mz /= mag; mag = 1; }
    const wantSprint = inp.sprint && mag > 0.3 && !this.tired && this.grounded;
    if (wantSprint && this.crouch) this.crouch = false;
    const sprinting = wantSprint && !this.crouch;
    let top = this.crouch ? SPEED.crouch : sprinting ? SPEED.sprint : SPEED.walk;
    this.inWater = T.waterDepth(this.pos.x, this.pos.z);
    if (this.inWater > 0.22) top *= 0.74;
    T.gradAt(this.pos.x, this.pos.z, _g);
    const steep = Math.hypot(_g.x, _g.z);
    if (mag > 0) {
      const up = (mx * _g.x + mz * _g.z) / (mag || 1); // rise per metre along the heading
      top *= clamp(1 - Math.max(0, up) * 0.42 + Math.max(0, -up) * 0.08, 0.45, 1.08);
    }
    const tvx = mx * top, tvz = mz * top;
    const k = this.grounded ? (mag > 0 ? 9 : 13) : 1.6;
    this.vel.x = damp(this.vel.x, tvx, k, dt); this.vel.z = damp(this.vel.z, tvz, k, dt);

    // stamina
    if (sprinting) { this.stamina = Math.max(0, this.stamina - 12 * dt); this.restT = 0; if (this.stamina <= 0) this.tired = true; }
    else { this.restT += dt; if (this.restT > 0.7) this.stamina = Math.min(100, this.stamina + (this.crouch || mag < 0.1 ? 16 : 10) * dt); if (this.stamina > 28) this.tired = false; }

    // ---- integrate ----
    let nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.z * dt;
    // too steep to climb: slide along the contour, and slip downhill on cliffs
    T.gradAt(nx, nz, _g);
    const gm = Math.hypot(_g.x, _g.z);
    if (gm > 1.08 && this.grounded) {
      const ux = _g.x / gm, uz = _g.z / gm, along = this.vel.x * ux + this.vel.z * uz;
      if (along > 0) { nx -= ux * along * dt; nz -= uz * along * dt; }
      if (gm > 1.5) { nx -= ux * 3 * dt; nz -= uz * 3 * dt; }
    }
    const np = { x: nx, z: nz };
    T.resolve(np, 0.36, this.pos.y);
    for (const v of g.stealth.vehicles) {
      if (Math.abs(this.pos.y - ROAD.height) > 1.7) continue;
      const dx = np.x - v.x, dz = np.z - v.z, d = Math.hypot(dx, dz);
      if (d < 2.3) { np.x = v.x + (dx / d) * 2.3; np.z = v.z + (dz / d) * 2.3; }
    }
    // world edges
    const ex = clamp(np.x, WORLD.minX + 14, WORLD.maxX - 14), ez = clamp(np.z, WORLD.minZ + 14, BORDER_Z - 1.2);
    if (ex !== np.x || ez !== np.z) { this.edgeT += dt; if (this.edgeT > 0.3) { g.hud.toast(ez !== np.z && np.z > 0 ? 'ما فيه رجعة. قدّام بس.' : 'هذا آخر المنطقة. ارجع للوادي.'); this.edgeT = -4; } }
    this.pos.x = ex; this.pos.z = ez;

    const ground = T.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.4);
    if (this.grounded) {
      if (this.pos.y - ground > 0.7) this.grounded = false; else { this.pos.y = ground; this.vel.y = 0; }
    }
    if (!this.grounded) {
      this.vel.y -= 21 * dt; this.pos.y += this.vel.y * dt;
      if (this.pos.y <= ground && this.vel.y <= 0) {
        landed = -this.vel.y; this.pos.y = ground; this.vel.y = 0; this.grounded = true;
        g.audio.step(this.inWater > 0.1 ? 'water' : 'dirt', 1);
        g.stealth.noise(this.pos.x, this.pos.z, 9, 'step');
        g.dust.burst(6, this.pos.x, this.pos.y + 0.1, this.pos.z, 0.6, 0.5, 0.9, 0.5, 1.4, [0.42, 0.37, 0.3], 0.22);
        this.shake = Math.max(this.shake, clamp(landed / 14, 0.1, 0.5));
      }
    }

    // ---- facing ----
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    const prevYaw = this.yaw;
    if (this.speed > 0.35 && mag > 0.05) this.yaw = dampAngle(this.yaw, Math.atan2(this.vel.x, this.vel.z), 11, dt);
    this.turnRate = wrapAngle(this.yaw - prevYaw) / dt;
    this.inBush = T.bushAt(this.pos.x, this.pos.z);
    this.sprinting = sprinting;

    // ---- footsteps ----
    const ph = this.rig.phase;
    const stepped = (this.lastPhase < 0.5 && ph >= 0.5) || (ph < this.lastPhase);
    this.lastPhase = ph;
    if (stepped && this.grounded && this.speed > 0.6) {
      const wet = this.inWater > 0.08;
      const loud = this.crouch ? 0.22 : sprinting ? 1 : 0.55;
      g.audio.step(wet ? 'water' : this.inBush ? 'bush' : T.onBridge(this.pos.x, this.pos.z) && this.pos.y > ROAD.height - 0.5 ? 'hard' : 'dirt', loud);
      const r = (this.crouch ? 0 : sprinting ? 15 : 7) * (wet ? 1.35 : 1) + (wet && this.crouch ? 4 : 0);
      if (r > 0) g.stealth.noise(this.pos.x, this.pos.z, r, 'step');
      if (wet) g.dust.burst(5, this.pos.x, T.waterLevel(this.pos.z) + 0.05, this.pos.z, 0.5, 1.4, 0.5, 0.25, 0.5, [0.6, 0.72, 0.85], 0.35, 6);
      else if (sprinting) g.dust.burst(2, this.pos.x, this.pos.y + 0.08, this.pos.z, 0.3, 0.3, 0.8, 0.35, 1.1, [0.4, 0.35, 0.29], 0.16);
      if (sprinting) this.shake = Math.max(this.shake, 0.06);
    }

    // ---- throw a stone to draw attention elsewhere ----
    this.throwCd -= dt; this.throwT -= dt;
    if (inp.throw && this.throwCd <= 0 && !this.frozen) {
      const s = this.stones.find((q) => !q.live);
      if (s) {
        const cp = Math.cos(this.camPitch), dy = Math.sin(this.camPitch);
        s.live = true; s.m.visible = true;
        s.m.position.set(this.pos.x + fx * 0.4, this.pos.y + (this.crouch ? 1.0 : 1.55), this.pos.z + fz * 0.4);
        s.v.set(fx * cp * 17, dy * 17 + 5.5, fz * cp * 17);
        this.throwCd = 1.1; this.throwT = 0.28;
        g.audio.whoosh();
      }
    }
    for (const s of this.stones) {
      if (!s.live) continue;
      s.v.y -= 19 * dt; s.m.position.addScaledVector(s.v, dt); s.m.rotation.x += dt * 9;
      const p = s.m.position;
      const hitGround = p.y <= T.heightAt(p.x, p.z) + 0.05, hitSolid = T._insideSolid(p.x, p.y, p.z);
      if (hitGround || hitSolid || p.y < -30) {
        s.live = false; s.m.visible = false;
        g.audio.clack(Math.hypot(p.x - this.pos.x, p.z - this.pos.z));
        g.stealth.noise(p.x, p.z, 25, 'stone');
        g.dust.burst(7, p.x, p.y + 0.1, p.z, 0.5, 0.8, 0.8, 0.3, 0.9, [0.45, 0.4, 0.33], 0.28);
      }
    }

    // ---- figure ----
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.y = this.yaw;
    const lookRel = wrapAngle(this.camYaw - this.yaw);
    this.rig.update(dt, {
      speed: this.speed, crouch: this.crouch, grounded: this.grounded, turnRate: this.turnRate, landed,
      lookYaw: Math.abs(lookRel) < 2.1 ? clamp(lookRel, -1.2, 1.2) : 0, lookPitch: -this.camPitch,
      handsUp: this.handsUp, give: this.give || this.throwT > 0, ground: g.stealth._ground,
      x: this.pos.x, y: this.pos.y, z: this.pos.z, yaw: this.yaw,
    });
  }

  // Third-person camera on a boom that shortens when the ground or a wall is in the way.
  updateCamera(dt, cam) {
    const T = this.T;
    const sprint = this.sprinting && this.speed > 5;
    const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw), cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    const rx = -fz, rz = fx; // camera right
    const shoulder = 0.52, h = this.crouch ? 1.12 : 1.52;
    const px = this.pos.x + rx * shoulder, py = this.pos.y + h, pz = this.pos.z + rz * shoulder;
    this.pivot.x = damp(this.pivot.x, px, 16, dt); this.pivot.z = damp(this.pivot.z, pz, 16, dt); this.pivot.y = damp(this.pivot.y, py, 9, dt);
    const want = this.crouch ? 3.5 : sprint ? 4.9 : 4.3;
    let free = want;
    for (let i = 1; i <= 14; i++) {
      const d = (want * i) / 14;
      const x = this.pivot.x - fx * cp * d, y = this.pivot.y - sp * d, z = this.pivot.z - fz * cp * d;
      if (y < T.heightAt(x, z) + 0.32 || T._insideSolid(x, y, z)) { free = Math.max(0.7, d - want / 14 - 0.15); break; }
    }
    this.camDist = damp(this.camDist, free, free < this.camDist ? 24 : 3.5, dt);
    const d = this.camDist;
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const sh = this.shake * 0.12, t = performance.now() * 0.001;
    cam.position.set(
      this.pivot.x - fx * cp * d + Math.sin(t * 41) * sh,
      Math.max(this.pivot.y - sp * d + Math.sin(t * 53) * sh, T.heightAt(this.pivot.x - fx * cp * d, this.pivot.z - fz * cp * d) + 0.3),
      this.pivot.z - fz * cp * d + Math.cos(t * 37) * sh);
    cam.lookAt(this.pivot.x + fx * cp * 6, this.pivot.y + sp * 6 + 0.1, this.pivot.z + fz * cp * 6);
    this.fov = damp(this.fov, sprint ? 67 : this.crouch ? 54 : 58, 4, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}
