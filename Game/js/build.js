// Merges many small primitives into one coloured mesh.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _e = new THREE.Euler(), _n = new THREE.Matrix3(), _v = new THREE.Vector3();
const _col = new THREE.Color();

// Linear rgb triple from an sRGB hex, optionally scaled past 1 for glow.
export function C(hex, k = 1) {
  _col.set(hex);
  return [_col.r * k, _col.g * k, _col.b * k];
}

export class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.count = 0; }

  add(g, matrix, color) {
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    _n.getNormalMatrix(matrix);
    for (let k = 0; k < pos.count; k++) {
      _v.fromBufferAttribute(pos, k).applyMatrix4(matrix);
      this.p.push(_v.x, _v.y, _v.z);
      _v.fromBufferAttribute(nor, k).applyMatrix3(_n).normalize();
      this.n.push(_v.x, _v.y, _v.z);
      this.c.push(color[0], color[1], color[2]);
      if (uv) this.u.push(uv.getX(k), uv.getY(k)); else this.u.push(0, 0);
    }
    if (g.index) { const ix = g.index; for (let k = 0; k < ix.count; k++) this.i.push(ix.getX(k) + this.count); }
    else for (let k = 0; k < pos.count; k++) this.i.push(k + this.count);
    this.count += pos.count;
    g.dispose();
    return this;
  }

  _mat(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ'));
    return _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  }
  // Box centred at x,y,z.
  box(w, h, d, x, y, z, color, ry = 0, rx = 0, rz = 0) {
    return this.add(new THREE.BoxGeometry(w, h, d), this._mat(x, y, z, rx, ry, rz), color);
  }
  // Cylinder whose base centre is at x,y,z.
  cyl(rt, rb, h, x, y, z, color, seg = 10, rx = 0, ry = 0, rz = 0) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg);
    g.translate(0, h / 2, 0);
    return this.add(g, this._mat(x, y, z, rx, ry, rz), color);
  }
  sphere(r, x, y, z, color, sx = 1, sy = 1, sz = 1, seg = 12) {
    return this.add(new THREE.SphereGeometry(r, seg, Math.max(6, seg * 0.6 | 0)), this._mat(x, y, z, 0, 0, 0, sx, sy, sz), color);
  }
  cone(r, h, x, y, z, color, seg = 12) {
    const g = new THREE.ConeGeometry(r, h, seg);
    g.translate(0, h / 2, 0);
    return this.add(g, this._mat(x, y, z), color);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}
