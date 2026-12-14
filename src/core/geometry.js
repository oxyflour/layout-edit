export const EPS = 1e-6;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Rotate a 2D point (x, y) around the origin by yawDeg degrees counter-clockwise.
 */
export function rotateXY(x, y, yawDeg = 0) {
  if (!yawDeg) return [x, y];
  const r = yawDeg * DEG_TO_RAD;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c * x - s * y, s * x + c * y];
}

/**
 * Transform a local AABB box by a module's {x, y, z, yaw} pose into a world AABB.
 * Exact for 0/90/180/270 deg yaw; conservative AABB for arbitrary yaw.
 */
export function transformLocalBox(box, pose) {
  const [x0, y0, z0] = box.min;
  const [x1, y1, z1] = box.max;
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const cz = (z0 + z1) * 0.5;
  const hx = Math.abs(x1 - x0) * 0.5;
  const hy = Math.abs(y1 - y0) * 0.5;
  const hz = Math.abs(z1 - z0) * 0.5;

  const yaw = pose?.yaw ?? 0;
  const r = yaw * DEG_TO_RAD;
  const c = Math.cos(r);
  const s = Math.sin(r);

  const wx = (pose?.x ?? 0) + c * cx - s * cy;
  const wy = (pose?.y ?? 0) + s * cx + c * cy;
  const wz = (pose?.z ?? 0) + cz;

  const rhx = Math.abs(c) * hx + Math.abs(s) * hy;
  const rhy = Math.abs(s) * hx + Math.abs(c) * hy;

  return {
    id: box.id,
    role: box.role || 'body',
    min: [wx - rhx, wy - rhy, wz - hz],
    max: [wx + rhx, wy + rhy, wz + hz],
  };
}

/**
 * Resolve all world-space AABBs for a module based on its kind ('rigid' | 'elastic' | 'fill').
 */
export function getWorldBoxes(mod) {
  if (!mod) return [];
  if (mod.kind === 'fill' && Array.isArray(mod.computedBoxes) && mod.computedBoxes.length > 0) {
    return mod.computedBoxes.map((b) => ({
      id: b.id,
      role: b.role || 'body',
      min: [b.min[0], b.min[1], b.min[2]],
      max: [b.max[0], b.max[1], b.max[2]],
    }));
  }
  if (mod.kind === 'elastic' && Array.isArray(mod.size)) {
    const [w, d, h] = mod.size;
    const baseBox = {
      id: `${mod.id}.elastic`,
      role: 'body',
      min: [-w * 0.5, -d * 0.5, -h * 0.5],
      max: [w * 0.5, d * 0.5, h * 0.5],
    };
    const extras = (mod.localBoxes || []).filter((b) => b.role === 'keepout');
    return [baseBox, ...extras].map((b) => transformLocalBox(b, mod.pose));
  }
  return (mod.localBoxes || []).map((b) => transformLocalBox(b, mod.pose));
}

/**
 * Compute overall world AABB enveloping all boxes of a module.
 */
export function getModuleBounds(mod) {
  const boxes = getWorldBoxes(mod);
  if (!boxes.length) {
    const p = mod?.pose || { x: 0, y: 0, z: 0 };
    return { min: [p.x, p.y, p.z], max: [p.x, p.y, p.z] };
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let i = 0; i < 3; i++) {
      if (b.min[i] < min[i]) min[i] = b.min[i];
      if (b.max[i] > max[i]) max[i] = b.max[i];
    }
  }
  return { min, max };
}

/**
 * Compute total volume (mm^3) of a module's body boxes (ignoring keepout boxes).
 */
export function getModuleBodyVolume(mod) {
  let vol = 0;
  for (const b of getWorldBoxes(mod)) {
    if (b.role === 'keepout') continue;
    vol += Math.max(0, b.max[0] - b.min[0]) * Math.max(0, b.max[1] - b.min[1]) * Math.max(0, b.max[2] - b.min[2]);
  }
  return vol;
}

/**
 * Compute 3D Euclidean gap (if separated) or minimum penetration & MTV (if overlapping) between two AABBs.
 */
export function aabbGap3D(a, b) {
  const sep = [0, 0, 0];
  const pA = [0, 0, 0];
  const pB = [0, 0, 0];

  for (let i = 0; i < 3; i++) {
    if (a.max[i] < b.min[i]) {
      sep[i] = b.min[i] - a.max[i];
      pA[i] = a.max[i];
      pB[i] = b.min[i];
    } else if (b.max[i] < a.min[i]) {
      sep[i] = a.min[i] - b.max[i];
      pA[i] = a.min[i];
      pB[i] = b.max[i];
    } else {
      sep[i] = 0;
      const mid = (Math.max(a.min[i], b.min[i]) + Math.min(a.max[i], b.max[i])) * 0.5;
      pA[i] = mid;
      pB[i] = mid;
    }
  }

  const dist = Math.hypot(sep[0], sep[1], sep[2]);
  if (dist > 0) {
    return {
      gap: dist,
      overlapping: false,
      penetration: 0,
      mtvAxis: -1,
      mtvSign: 0,
      mtv: [0, 0, 0],
      pA,
      pB,
    };
  }

  // Overlapping on all 3 axes: find minimum penetration axis (MTV)
  let minOverlap = Infinity;
  let mtvAxis = 0;
  let mtvSign = 1;
  for (let i = 0; i < 3; i++) {
    const ov = Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]);
    if (ov < minOverlap) {
      minOverlap = ov;
      mtvAxis = i;
      const centerA = (a.min[i] + a.max[i]) * 0.5;
      const centerB = (b.min[i] + b.max[i]) * 0.5;
      // Sign moves A away from B
      mtvSign = centerA >= centerB ? 1 : -1;
    }
  }

  const mtv = [0, 0, 0];
  mtv[mtvAxis] = mtvSign * minOverlap;
  pB[mtvAxis] = pA[mtvAxis] - mtvSign * minOverlap * 0.5;
  pA[mtvAxis] = pA[mtvAxis] + mtvSign * minOverlap * 0.5;

  return {
    gap: -minOverlap,
    overlapping: true,
    penetration: minOverlap,
    mtvAxis,
    mtvSign,
    mtv,
    pA,
    pB,
  };
}

/**
 * Collision matrix: body-body and body-keepout collide; keepout-keepout is allowed to overlap.
 */
export function boxesShouldCollide(roleA = 'body', roleB = 'body') {
  if (roleA === 'keepout' && roleB === 'keepout') return false;
  return true;
}

/**
 * Compute minimum 3D gap across all colliding box pairs of two modules.
 */
export function moduleGap3D(modA, modB) {
  const boxesA = getWorldBoxes(modA);
  const boxesB = getWorldBoxes(modB);
  let best = null;

  for (const bA of boxesA) {
    for (const bB of boxesB) {
      if (!boxesShouldCollide(bA.role, bB.role)) continue;
      const res = aabbGap3D(bA, bB);
      if (!best || res.gap < best.gap) {
        best = {
          ...res,
          boxA: bA,
          boxB: bB,
        };
      }
    }
  }

  if (!best) {
    const pA = [modA.pose.x, modA.pose.y, modA.pose.z];
    const pB = [modB.pose.x, modB.pose.y, modB.pose.z];
    return {
      gap: Math.hypot(pA[0] - pB[0], pA[1] - pB[1], pA[2] - pB[2]),
      overlapping: false,
      penetration: 0,
      mtvAxis: -1,
      mtvSign: 0,
      mtv: [0, 0, 0],
      pA,
      pB,
      boxA: null,
      boxB: null,
    };
  }
  return best;
}

/**
 * Transform a module's local datum point (or [0,0,0] if missing) into world coordinates.
 */
export function datumWorldPoint(mod, datumName = 'origin', localOverride = null) {
  const local = localOverride || mod?.datums?.[datumName] || [0, 0, 0];
  const [rx, ry] = rotateXY(local[0], local[1], mod?.pose?.yaw ?? 0);
  return [
    (mod?.pose?.x ?? 0) + rx,
    (mod?.pose?.y ?? 0) + ry,
    (mod?.pose?.z ?? 0) + (local[2] ?? 0),
  ];
}

/**
 * 2D point-in-polygon check (ray casting + boundary inclusion).
 */
export function pointInPolygon(x, y, poly) {
  if (!poly || poly.length < 3) return true;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const ax = poly[i][0];
    const ay = poly[i][1];
    const bx = poly[j][0];
    const by = poly[j][1];

    const ux = bx - ax;
    const uy = by - ay;
    const cross = (x - ax) * uy - (y - ay) * ux;
    if (
      Math.abs(cross) < 1e-4 &&
      x >= Math.min(ax, bx) - 1e-4 &&
      x <= Math.max(ax, bx) + 1e-4 &&
      y >= Math.min(ay, by) - 1e-4 &&
      y <= Math.max(ay, by) + 1e-4
    ) {
      return true;
    }
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

function orient2D(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/**
 * Check if a world AABB's XY footprint fits strictly inside a possibly concave polygon.
 */
export function boxInsidePolygonXY(box, poly) {
  if (!poly || poly.length < 3) return true;
  const x0 = box.min[0];
  const y0 = box.min[1];
  const x1 = box.max[0];
  const y1 = box.max[1];
  const corners = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    if (!pointInPolygon(a[0], a[1], poly)) return false;
    if (!pointInPolygon((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, poly)) return false;
    for (let j = 0; j < poly.length; j++) {
      const u = poly[j];
      const v = poly[(j + 1) % poly.length];
      if (
        orient2D(a, b, u) * orient2D(a, b, v) < -1e-4 &&
        orient2D(u, v, a) * orient2D(u, v, b) < -1e-4
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Decode base64 binary string into a TypedArray in both browser and Node.js.
 */
export function decodeBase64Bytes(b64) {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/**
 * Decode PHONE_REAR_FIELD into a fast heightfield lookup object.
 */
export function decodeRearField(rawField) {
  if (!rawField || !rawField.floor) return null;
  const bytes = decodeBase64Bytes(rawField.floor);
  const floor = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
  const { step, dx, dy, nx, ny } = rawField;

  const localClouds = {};
  if (rawField.local) {
    for (const [k, v] of Object.entries(rawField.local)) {
      const lb = decodeBase64Bytes(v);
      localClouds[k] = new Int16Array(lb.buffer, lb.byteOffset, lb.byteLength / 2);
    }
  }

  function sampleFloorZ(x, y) {
    const ix = Math.round(x / step) + dx;
    const iy = Math.round(y / step) + dy;
    if (ix < 0 || ix >= nx || iy < 0 || iy >= ny) return Infinity;
    return floor[ix * ny + iy] * 0.001;
  }

  function boxRearClearance(box) {
    const i0 = Math.max(0, Math.floor(box.min[0] / step) + dx);
    const i1 = Math.min(nx - 1, Math.ceil(box.max[0] / step) + dx);
    const j0 = Math.max(0, Math.floor(box.min[1] / step) + dy);
    const j1 = Math.min(ny - 1, Math.ceil(box.max[1] / step) + dy);
    let minGap = Infinity;
    for (let ix = i0; ix <= i1; ix++) {
      for (let iy = j0; iy <= j1; iy++) {
        const zFloor = floor[ix * ny + iy] * 0.001;
        if (zFloor > 50) continue; // out-of-shell sentinel
        const gap = box.min[2] - zFloor;
        if (gap < minGap) minGap = gap;
      }
    }
    return minGap;
  }

  function moduleRearClearance(mod) {
    const cloud = mod.kind === 'rigid' && !mod.boxesEdited ? localClouds[mod.templateId] : null;
    if (cloud) {
      const p = mod.pose || { x: 0, y: 0, z: 0, yaw: 0 };
      const r = (p.yaw ?? 0) * DEG_TO_RAD;
      const c = Math.cos(r);
      const s = Math.sin(r);
      let gap = Infinity;
      for (let i = 0; i < cloud.length; i += 3) {
        const ix = Math.round(p.x / step + c * cloud[i] - s * cloud[i + 1]) + dx;
        const iy = Math.round(p.y / step + s * cloud[i] + c * cloud[i + 1]) + dy;
        if (ix < 0 || ix >= nx || iy < 0 || iy >= ny) continue;
        gap = Math.min(gap, p.z + (cloud[i + 2] - floor[ix * ny + iy]) * 0.001);
      }
      return gap;
    }
    let gap = Infinity;
    for (const b of getWorldBoxes(mod)) {
      gap = Math.min(gap, boxRearClearance(b));
    }
    return gap;
  }

  return {
    step,
    dx,
    dy,
    nx,
    ny,
    floor,
    localClouds,
    sampleFloorZ,
    boxRearClearance,
    moduleRearClearance,
  };
}
