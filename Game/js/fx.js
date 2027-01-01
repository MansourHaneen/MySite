// Rendering extras: the pooled real lights, visible light beams, particles
// and the post-processing chain.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FOG_COLOR } from './sky.js';

const Z = new THREE.Vector3(0, 0, 1);

// ------------------------------------------------------------ light pool
// The scene holds a fixed number of real lights (so shaders never rebuild);
// each frame the most important requests near the camera get them.
export class LightPool {
  constructor(scene, nSpot, nPoint) {
    this.scene = scene; this.spots = []; this.points = []; this.req = [];
    this.setCounts(nSpot, nPoint);
  }
  // Changing the counts rebuilds every lit shader once, so only on a settings change.
  setCounts(nSpot, nPoint) {
    while (this.spots.length > nSpot) { const l = this.spots.pop(); this.scene.remove(l, l.target); l.dispose(); }
    while (this.spots.length < nSpot) {
      const l = new THREE.SpotLight(0xffffff, 0, 30, 0.5, 0.45, 1.8);
      this.scene.add(l, l.target); this.spots.push(l);
    }
    while (this.points.length > nPoint) { const l = this.points.pop(); this.scene.remove(l); l.dispose(); }
    while (this.points.length < nPoint) {
      const l = new THREE.PointLight(0xffffff, 0, 20, 1.8);
      this.scene.add(l); this.points.push(l);
    }
  }
  begin() { this.req.length = 0; }
  spot(x, y, z, dir, color, intensity, range, angle, prio = 1, penumbra = 0.5) {
    this.req.push({ spot: true, x, y, z, dx: dir.x, dy: dir.y, dz: dir.z, color, intensity, range, angle, prio, penumbra });
  }
  point(x, y, z, color, intensity, range, prio = 1) {
    this.req.push({ spot: false, x, y, z, color, intensity, range, prio });
  }
  commit(cam) {
    for (const r of this.req) {
      const d = Math.hypot(r.x - cam.x, r.y - cam.y, r.z - cam.z);
      r.score = d > 190 + r.range ? -1 : (r.prio * 1000) / (d + 18);
    }
    this.req.sort((a, b) => b.score - a.score);
    let si = 0, pi = 0;
    for (const r of this.req) {
      if (r.score < 0) break;
      if (r.spot && si < this.spots.length) {
        const l = this.spots[si++];
        l.position.set(r.x, r.y, r.z); l.target.position.set(r.x + r.dx * 10, r.y + r.dy * 10, r.z + r.dz * 10);
        l.color.set(r.color); l.intensity = r.intensity; l.distance = r.range; l.angle = r.angle; l.penumbra = r.penumbra;
      } else if (!r.spot && pi < this.points.length) {
        const l = this.points[pi++];
        l.position.set(r.x, r.y, r.z); l.color.set(r.color); l.intensity = r.intensity; l.distance = r.range;
      }
    }
    for (; si < this.spots.length; si++) this.spots[si].intensity = 0;
    for (; pi < this.points.length; pi++) this.points[pi].intensity = 0;
  }
}

// ------------------------------------------------------------ light beams
const coneGeo = (() => {
  const g = new THREE.ConeGeometry(1, 1, 32, 1, true);
  g.translate(0, -0.5, 0); g.rotateX(-Math.PI / 2);
  return g;
})();
const coneVert = /* glsl */`
varying vec3 vN; varying vec3 vV; varying float vT; varying float vDepth;
void main() {
  vT = position.z;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = -mv.xyz; vDepth = -mv.z;
  vN = normalMatrix * normal;
  gl_Position = projectionMatrix * mv;
}`;
const coneFrag = /* glsl */`
uniform vec3 color; uniform float k; uniform float fogDensity;
varying vec3 vN; varying vec3 vV; varying float vT; varying float vDepth;
void main() {
  float rim = pow(abs(dot(normalize(vN), normalize(vV))), 2.4);
  float fall = pow(1.0 - vT, 1.5) * smoothstep(0.0, 0.05, vT);
  float fog = exp(-fogDensity * fogDensity * vDepth * vDepth);
  float nearFade = smoothstep(0.3, 2.0, vDepth);
  gl_FragColor = vec4(color * k * rim * fall * fog * nearFade, 1.0);
}`;
export function makeBeam(color, len, angle, k = 0.2) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, k: { value: k }, fogDensity: { value: 0.004 } },
    vertexShader: coneVert, fragmentShader: coneFrag, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const m = new THREE.Mesh(coneGeo, mat);
  const r = Math.tan(angle) * len;
  m.scale.set(r, r, len);
  m.frustumCulled = false;
  m.renderOrder = 5;
  m.aim = (dir) => m.quaternion.setFromUnitVectors(Z, dir);
  m.baseK = k;
  return m;
}
// Dim a beam while the camera sits inside it, so a torch in the face
// dazzles without whiting out the whole frame.
export function fadeBeam(m, cam, dir, halo) {
  const cx = cam.x - m.position.x, cy = cam.y - m.position.y, cz = cam.z - m.position.z;
  const along = cx * dir.x + cy * dir.y + cz * dir.z, len = m.scale.z;
  let f = 1;
  if (along > -1 && along < len) {
    const rad = Math.sqrt(Math.max(0, cx * cx + cy * cy + cz * cz - along * along));
    const q = rad / ((m.scale.x / len) * Math.max(along, 0.5) + 0.4);
    const t = Math.min(1, Math.max(0, (q - 0.7) / 0.9));
    f = 0.14 + 0.86 * t * t * (3 - 2 * t);
  }
  m.material.uniforms.k.value = m.baseK * f;
  if (halo) {
    const d = Math.sqrt(cx * cx + cy * cy + cz * cz), n = Math.min(1, Math.max(0, (d - 1.2) / 5));
    halo.material.opacity = n * (0.35 + 0.65 * f);
  }
}

// A soft halo that makes a lamp readable from far away.
let glowTex = null;
export function setGlowTexture(t) { glowTex = t; }
export function makeGlow(color, size) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: true }));
  s.scale.setScalar(size); s.renderOrder = 6;
  return s;
}

// --------------------------------------------------------------- particles
const pVert = /* glsl */`
attribute float size; attribute vec4 tint;
varying vec4 vTint;
void main() {
  vTint = tint;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * (420.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const pFrag = /* glsl */`
varying vec4 vTint;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  gl_FragColor = vec4(vTint.rgb, vTint.a * a * a);
}`;
export class Particles {
  constructor(scene, max, additive) {
    this.max = max; this.live = [];
    this.pos = new Float32Array(max * 3); this.size = new Float32Array(max); this.tint = new Float32Array(max * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('tint', new THREE.BufferAttribute(this.tint, 4));
    this.geo = g;
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: pVert, fragmentShader: pFrag, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    this.points.frustumCulled = false; this.points.renderOrder = 4;
    scene.add(this.points);
  }
  emit(x, y, z, vx, vy, vz, life, size, grow, r, g, b, a, gravity = 0) {
    if (this.live.length >= this.max) this.live.shift();
    this.live.push({ x, y, z, vx, vy, vz, life, age: 0, size, grow, r, g, b, a, gravity });
  }
  burst(n, x, y, z, spread, up, life, size, grow, col, a, gravity = 0) {
    for (let i = 0; i < n; i++) {
      this.emit(x + (Math.random() - 0.5) * spread, y, z + (Math.random() - 0.5) * spread,
        (Math.random() - 0.5) * spread * 2, up * (0.5 + Math.random()), (Math.random() - 0.5) * spread * 2,
        life * (0.6 + Math.random() * 0.8), size * (0.6 + Math.random() * 0.8), grow, col[0], col[1], col[2], a, gravity);
    }
  }
  update(dt) {
    let n = 0;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.age += dt;
      if (p.age >= p.life) { this.live.splice(i, 1); continue; }
      p.vy -= p.gravity * dt; p.vx *= 1 - 1.5 * dt; p.vz *= 1 - 1.5 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
    for (const p of this.live) {
      const t = p.age / p.life;
      this.pos[n * 3] = p.x; this.pos[n * 3 + 1] = p.y; this.pos[n * 3 + 2] = p.z;
      this.size[n] = p.size + p.grow * t;
      this.tint[n * 4] = p.r; this.tint[n * 4 + 1] = p.g; this.tint[n * 4 + 2] = p.b;
      this.tint[n * 4 + 3] = p.a * (1 - t) * Math.min(1, t * 8);
      n++;
    }
    this.geo.setDrawRange(0, n);
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.size.needsUpdate = true; this.geo.attributes.tint.needsUpdate = true;
  }
}

// Drifting motes that wrap around the camera.
export function makeMotes(scene, count) {
  const g = new THREE.BufferGeometry();
  const p = new Float32Array(count * 3), s = new Float32Array(count);
  for (let i = 0; i < count; i++) { p[i * 3] = Math.random() * 60; p[i * 3 + 1] = Math.random() * 14; p[i * 3 + 2] = Math.random() * 60; s[i] = Math.random(); }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(s, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, cam: { value: new THREE.Vector3() } },
    vertexShader: /* glsl */`
      attribute float seed; uniform float time; uniform vec3 cam; varying float vA;
      void main() {
        vec3 p = position + vec3(time * (0.35 + seed * 0.3), sin(time * 0.4 + seed * 30.0) * 0.6, time * 0.12);
        p.xz = mod(p.xz - cam.xz + 30.0, 60.0) - 30.0 + cam.xz;
        p.y = mod(p.y - cam.y + 5.0, 14.0) - 5.0 + cam.y;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float d = -mv.z;
        vA = smoothstep(32.0, 12.0, d) * smoothstep(0.6, 3.0, d) * (0.35 + 0.65 * fract(seed * 7.3));
        gl_PointSize = min((1.0 + seed * 1.6) * (14.0 / max(d, 1.0)), 4.5);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(0.55, 0.66, 0.85) * vA * 0.55 * smoothstep(1.0, 0.2, d), 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 4;
  scene.add(pts);
  return { update(t, camPos) { mat.uniforms.time.value = t; mat.uniforms.cam.value.copy(camPos); } };
}

// ---------------------------------------------------------- post-processing
const FinalShader = {
  uniforms: {
    tDiffuse: { value: null }, time: { value: 0 }, alert: { value: 0 }, detect: { value: 0 }, fade: { value: 0 },
    aberration: { value: 1 }, grain: { value: 1 },
  },
  vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float time, alert, detect, fade, aberration, grain;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      float ca = (0.0022 + alert * 0.004) * aberration * r2 * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + c * ca).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - c * ca).b;
      // cool shadows, slightly warm highlights
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col * vec3(0.93, 1.0, 1.09), col * vec3(1.06, 1.0, 0.93), smoothstep(0.15, 0.75, l));
      col = mix(vec3(l), col, 1.08);
      // vignette
      col *= 1.0 - smoothstep(0.12, 0.62, r2) * 0.62;
      // being watched: the frame edges go red and pulse
      float pulse = 0.65 + 0.35 * sin(time * 7.0);
      float edge = smoothstep(0.08, 0.42, r2);
      col = mix(col, col * vec3(1.35, 0.5, 0.45) + vec3(0.16, 0.0, 0.0) * pulse, alert * edge * 0.85);
      col += vec3(0.1, 0.07, 0.0) * detect * edge * 0.6;
      col += (hash(vUv * vec2(1920.0, 1080.0) + time) - 0.5) * 0.035 * grain;
      col *= 1.0 - fade;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

// A glint of torchlight on water can be thousands of times brighter than the
// rest of the frame; left alone, the bloom smears it over the whole screen.
const ClampShader = {
  uniforms: { tDiffuse: { value: null }, limit: { value: 9 } },
  vertexShader: FinalShader.vertexShader,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float limit; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float m = max(c.r, max(c.g, c.b));
      gl_FragColor = vec4(m > limit ? c.rgb * (limit / m) : c.rgb, c.a);
    }`,
};

export function createPost(renderer, scene, camera, quality) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: quality.msaa });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new ShaderPass(ClampShader));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.62, 0.72, 0.82);
  bloom.enabled = quality.bloom;
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const final = new ShaderPass(FinalShader);
  composer.addPass(final);
  return {
    composer, bloom, u: final.uniforms,
    resize(w, h, ratio) { composer.setPixelRatio(ratio); composer.setSize(w, h); },
    render(dt) { composer.render(dt); },
  };
}

export { FOG_COLOR };
