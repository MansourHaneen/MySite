// Night sky: gradient, stars, moon, thin cloud, plus the moonlight rig.
import * as THREE from 'three';

export const MOON_DIR = new THREE.Vector3(0.42, 0.52, -0.74).normalize();
export const FOG_COLOR = new THREE.Color().setRGB(0.034, 0.055, 0.1);

const skyVert = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = modelViewMatrix * vec4(position, 0.0);
  gl_Position = projectionMatrix * vec4(p.xyz, 1.0);
  gl_Position.z = gl_Position.w;
}`;

const skyFrag = /* glsl */`
precision highp float;
varying vec3 vDir;
uniform vec3 moonDir;
uniform vec3 fogColor;
uniform float time;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
float stars(vec3 d, float scale, float thresh) {
  vec3 p = d * scale, ip = floor(p), fp = fract(p) - 0.5;
  float r = hash(ip);
  vec3 off = vec3(hash(ip + 3.1), hash(ip + 7.7), hash(ip + 11.3)) - 0.5;
  float s = smoothstep(0.11, 0.0, length(fp - off * 0.6));
  float tw = 0.75 + 0.25 * sin(time * (1.0 + r * 3.0) + r * 40.0);
  return s * step(thresh, r) * tw * (0.4 + 1.6 * fract(r * 91.7));
}
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 zen = vec3(0.006, 0.014, 0.045);
  vec3 col = mix(fogColor * 1.15, zen, pow(h, 0.42));
  // Sodium glow of the coast towns on the western horizon.
  vec2 hdir = normalize(d.xz + 1e-5);
  float west = pow(max(dot(hdir, normalize(vec2(-1.0, -0.45))), 0.0), 5.0);
  col += vec3(0.30, 0.15, 0.05) * west * pow(1.0 - h, 9.0) * 0.55;
  // Milky band.
  float band = exp(-pow(dot(d, normalize(vec3(0.5, 0.25, 0.83))), 2.0) * 9.0);
  col += vec3(0.05, 0.06, 0.09) * band * fbm(d.xz * 5.0 + d.y * 3.0) * smoothstep(0.05, 0.5, h);
  float st = stars(d, 110.0, 0.78) + stars(d, 210.0, 0.86) * 0.7;
  col += vec3(0.9, 0.95, 1.0) * st * smoothstep(0.02, 0.25, h) * (1.0 + band * 2.0);
  // Moon.
  float md = dot(d, moonDir);
  float disc = smoothstep(0.99935, 0.99965, md);
  vec2 mp = (d - moonDir * md).xz * 120.0;
  float mare = 0.78 + 0.22 * fbm(mp * 1.7 + 3.0);
  col += vec3(1.0, 0.96, 0.86) * disc * mare * 7.0;
  col += vec3(0.55, 0.68, 0.95) * (pow(max(md, 0.0), 420.0) * 0.9 + pow(max(md, 0.0), 26.0) * 0.16);
  // Thin cloud lit from behind by the moon.
  vec2 cuv = d.xz / (d.y + 0.22) * 1.3 + vec2(time * 0.004, time * 0.002);
  float cl = smoothstep(0.5, 0.85, fbm(cuv)) * smoothstep(0.0, 0.25, h);
  vec3 cc = mix(vec3(0.03, 0.045, 0.075), vec3(0.32, 0.38, 0.5), pow(max(md, 0.0), 7.0));
  col = mix(col, cc, cl * 0.55);
  gl_FragColor = vec4(col, 1.0);
}`;

export function createSky(scene) {
  const uniforms = {
    moonDir: { value: MOON_DIR }, fogColor: { value: FOG_COLOR }, time: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  scene.add(dome);

  const moon = new THREE.DirectionalLight(0xbcc8e4, 1.45);
  moon.castShadow = true;
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.6;
  moon.shadow.camera.near = 10;
  moon.shadow.camera.far = 420;
  scene.add(moon, moon.target);

  const hemi = new THREE.HemisphereLight(0x33446a, 0x1b1712, 1.15);
  scene.add(hemi);

  return {
    dome, moon, hemi, uniforms,
    setShadowSize(px, half) {
      moon.shadow.mapSize.set(px, px);
      const c = moon.shadow.camera;
      c.left = -half; c.right = half; c.top = half; c.bottom = -half;
      c.updateProjectionMatrix();
      if (moon.shadow.map) { moon.shadow.map.dispose(); moon.shadow.map = null; }
      this.half = half; this.px = px;
    },
    // Keep the shadow box centred on the focus, snapped to whole texels so
    // shadow edges do not swim as the player moves.
    follow(focus) {
      const texel = (this.half * 2) / this.px;
      const lightQ = _q.setFromUnitVectors(_up, MOON_DIR);
      _v.copy(focus).applyQuaternion(_qi.copy(lightQ).invert());
      _v.x = Math.round(_v.x / texel) * texel; _v.z = Math.round(_v.z / texel) * texel;
      _v.applyQuaternion(lightQ);
      moon.target.position.copy(_v);
      moon.position.copy(_v).addScaledVector(MOON_DIR, 210);
    },
    update(t) { uniforms.time.value = t; },
  };
}
const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _v = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
