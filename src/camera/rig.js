// 轨道相机：左键旋转、右键/Shift 平移、滚轮缩放、双指捏合；全部带阻尼。
import * as THREE from 'three';

export class OrbitRig {
  constructor(camera, dom, { bounds, target, dist, theta, phi }) {
    this.camera = camera;
    this.dom = dom;
    this.bounds = bounds;
    this.home = { target: target.clone(), dist, theta, phi };
    this.target = target.clone();
    this.goalTarget = target.clone();
    this.dist = dist;
    this.goalDist = dist;
    this.theta = theta;
    this.goalTheta = theta;
    this.phi = phi;
    this.goalPhi = phi;
    this.limits = { dist: [18, 560], phi: [0.1, 1.46] };
    this.pointers = new Map();
    this.pinch = 0;
    this._bind();
    this.apply();
  }

  _clampTarget() {
    const b = this.bounds;
    this.goalTarget.x = Math.min(Math.max(this.goalTarget.x, b.x0), b.x1);
    this.goalTarget.z = Math.min(Math.max(this.goalTarget.z, b.zN), b.zS);
  }

  _bind() {
    const dom = this.dom;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('pointerdown', (e) => {
      dom.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey });
      dom.classList.add('dragging');
      if (this.pointers.size === 2) this.pinch = this._pinchDist();
    });
    dom.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pointers.size === 2) {
        const now = this._pinchDist();
        if (this.pinch > 0 && now > 0) this.goalDist *= this.pinch / now;
        this.pinch = now;
        this._pan(dx * 0.5, dy * 0.5);
      } else if (p.button === 0 && !p.shift) {
        this.goalTheta -= dx * 0.0055;
        this.goalPhi = Math.min(Math.max(this.goalPhi - dy * 0.0045, this.limits.phi[0]), this.limits.phi[1]);
      } else {
        this._pan(dx, dy);
      }
      this.goalDist = Math.min(Math.max(this.goalDist, this.limits.dist[0]), this.limits.dist[1]);
    });
    const up = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) dom.classList.remove('dragging');
    };
    dom.addEventListener('pointerup', up);
    dom.addEventListener('pointercancel', up);
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 32 : 1;
      this.goalDist *= Math.exp(e.deltaY * k * 0.0011);
      this.goalDist = Math.min(Math.max(this.goalDist, this.limits.dist[0]), this.limits.dist[1]);
    }, { passive: false });
    dom.addEventListener('dblclick', () => this.reset());
  }

  _pinchDist() {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  _pan(dx, dy) {
    const k = this.dist * 0.0016;
    const sinT = Math.sin(this.theta);
    const cosT = Math.cos(this.theta);
    // 右 = (cosT, -sinT)，前 = (-sinT, -cosT)（x, z）
    this.goalTarget.x += (-dx * cosT - dy * sinT) * k;
    this.goalTarget.z += (dx * sinT - dy * cosT) * k;
    this._clampTarget();
  }

  reset() {
    this.goalTarget.copy(this.home.target);
    this.goalDist = this.home.dist;
    this.goalTheta = this.home.theta;
    this.goalPhi = this.home.phi;
  }

  // M3：线路可能只有 1–2 km，需要比全市视图更近的最近机位；不影响默认限位。
  // 只改限位、不动当前 goalDist，避免取消选中时相机突然跳回远处。
  setMinDist(v) {
    this.limits.dist[0] = v;
  }

  update(dt) {
    const k = 1 - Math.exp(-dt * 8.5);
    this.target.lerp(this.goalTarget, k);
    this.dist += (this.goalDist - this.dist) * k;
    this.theta += (this.goalTheta - this.theta) * k;
    this.phi += (this.goalPhi - this.phi) * k;
    this.apply();
  }

  apply() {
    const sinP = Math.sin(this.phi);
    const cosP = Math.cos(this.phi);
    this.camera.position.set(
      this.target.x + this.dist * sinP * Math.sin(this.theta),
      this.target.y + this.dist * cosP,
      this.target.z + this.dist * sinP * Math.cos(this.theta),
    );
    this.camera.lookAt(this.target);
  }
}
