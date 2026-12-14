import { getWorldBoxes, pointInPolygon } from './geometry.js';

/**
 * Erode a 2D binary grid (1 = free, 0 = blocked) by integer cell radius r (Chebyshev / square SE).
 */
function erodeGrid(grid, cols, rows, r) {
  if (r <= 0) return new Uint8Array(grid);
  const out = new Uint8Array(cols * rows);
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      let ok = 1;
      for (let dx = -r; dx <= r && ok; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= cols) {
          ok = 0;
          break;
        }
        for (let dy = -r; dy <= r; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= rows || grid[nx * rows + ny] === 0) {
            ok = 0;
            break;
          }
        }
      }
      out[x * rows + y] = ok;
    }
  }
  return out;
}

/**
 * Dilate an eroded grid by radius r, masked by the original free grid (morphological opening).
 */
function dilateMasked(eroded, original, cols, rows, r) {
  if (r <= 0) return new Uint8Array(original);
  const out = new Uint8Array(cols * rows);
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      if (eroded[x * rows + y] === 0) continue;
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= cols) continue;
        for (let dy = -r; dy <= r; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= rows) continue;
          const idx = nx * rows + ny;
          if (original[idx]) out[idx] = 1;
        }
      }
    }
  }
  return out;
}

/**
 * Find connected components in a binary grid (4-connected). Returns { labels, components }.
 */
function findComponents(grid, cols, rows) {
  const labels = new Int32Array(cols * rows);
  labels.fill(-1);
  const components = [];
  const queue = new Int32Array(cols * rows);

  for (let sx = 0; sx < cols; sx++) {
    for (let sy = 0; sy < rows; sy++) {
      const startIdx = sx * rows + sy;
      if (grid[startIdx] === 0 || labels[startIdx] !== -1) continue;
      const compId = components.length;
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      labels[startIdx] = compId;
      let count = 0;
      while (head < tail) {
        const idx = queue[head++];
        count++;
        const x = Math.floor(idx / rows);
        const y = idx % rows;
        if (x > 0) {
          const n = (x - 1) * rows + y;
          if (grid[n] && labels[n] === -1) {
            labels[n] = compId;
            queue[tail++] = n;
          }
        }
        if (x + 1 < cols) {
          const n = (x + 1) * rows + y;
          if (grid[n] && labels[n] === -1) {
            labels[n] = compId;
            queue[tail++] = n;
          }
        }
        if (y > 0) {
          const n = x * rows + (y - 1);
          if (grid[n] && labels[n] === -1) {
            labels[n] = compId;
            queue[tail++] = n;
          }
        }
        if (y + 1 < rows) {
          const n = x * rows + (y + 1);
          if (grid[n] && labels[n] === -1) {
            labels[n] = compId;
            queue[tail++] = n;
          }
        }
      }
      components.push({ id: compId, count });
    }
  }
  return { labels, components };
}

/**
 * Find largest axis-aligned rectangle in a binary grid using histogram stack O(cols * rows).
 * Respects maxCols and maxRows caps if provided.
 */
function largestRectangleInGrid(grid, cols, rows, maxCols = Infinity, maxRows = Infinity) {
  const heights = new Int32Array(cols);
  let best = { area: 0, x0: 0, y0: 0, x1: 0, y1: 0 };

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      heights[x] = grid[x * rows + y] ? heights[x] + 1 : 0;
    }
    const stack = [];
    for (let x = 0; x <= cols; x++) {
      const h = x < cols ? heights[x] : 0;
      let start = x;
      while (stack.length > 0 && stack[stack.length - 1].h > h) {
        const top = stack.pop();
        const rawW = x - top.x;
        const rawH = top.h;
        const w = Math.min(rawW, maxCols);
        const hh = Math.min(rawH, maxRows);
        const area = w * hh;
        if (area > best.area) {
          // Center clamped window within [top.x, x) and [y - rawH + 1, y]
          const x0 = top.x + Math.floor((rawW - w) * 0.5);
          const y0 = y - rawH + 1 + Math.floor((rawH - hh) * 0.5);
          best = { area, x0, y0, x1: x0 + w, y1: y0 + hh };
        }
        start = top.x;
      }
      if (h > 0) stack.push({ x: start, h });
    }
  }
  return best;
}

/**
 * Compute optimal 2.5D free-space fill geometry for a 'fill' module.
 */
export function computeFillSpace(scene, fillMod, decodedRearField = null) {
  const cfg = fillMod.fillConfig || {};
  const mode = cfg.mode || 'max_box';
  const zMin = cfg.zMin ?? 1.16;
  const zMax = cfg.zMax ?? 9.16;
  const clearanceMm = cfg.clearanceMm ?? 0.4;
  const rearClearanceMm = cfg.rearClearanceMm ?? 0.15;
  const minFeatureMm = cfg.minFeatureMm ?? 6.0;
  const gridStepMm = Math.max(0.4, cfg.gridStepMm ?? 1.0);
  const maxBoxes = cfg.maxBoxes ?? 8;
  const minWidthMm = cfg.minWidthMm ?? minFeatureMm;
  const minLengthMm = cfg.minLengthMm ?? minFeatureMm;
  const maxWidthMm = cfg.maxWidthMm ?? 200;
  const maxLengthMm = cfg.maxLengthMm ?? 200;

  const bounds = scene.envelope?.boundsXY || [-38, -77, 38, 77];
  const poly = scene.envelope?.fitOutlineXY || scene.envelope?.outlineXY || [];
  const xMin = bounds[0];
  const yMin = bounds[1];
  const cols = Math.max(1, Math.floor((bounds[2] - xMin) / gridStepMm));
  const rows = Math.max(1, Math.floor((bounds[3] - yMin) / gridStepMm));

  const grid = new Uint8Array(cols * rows);
  const halfStep = gridStepMm * 0.5;

  // Step A: Envelope polygon & rear-cover heightfield check
  for (let ix = 0; ix < cols; ix++) {
    const cx = xMin + (ix + 0.5) * gridStepMm;
    for (let iy = 0; iy < rows; iy++) {
      const cy = yMin + (iy + 0.5) * gridStepMm;
      if (poly.length >= 3 && !pointInPolygon(cx, cy, poly)) continue;
      // Ensure cell corners stay safely inside polygon
      if (
        poly.length >= 3 &&
        (!pointInPolygon(cx - halfStep, cy - halfStep, poly) ||
          !pointInPolygon(cx + halfStep, cy + halfStep, poly))
      ) {
        continue;
      }
      if (decodedRearField) {
        const cellClear = decodedRearField.boxRearClearance({
          min: [cx - halfStep, cy - halfStep, zMin],
          max: [cx + halfStep, cy + halfStep, zMax],
        });
        if (cellClear < rearClearanceMm) continue;
      }
      grid[ix * rows + iy] = 1;
    }
  }

  // Step B: Subtract all blocking modules whose Z overlaps [zMin - clearance, zMax + clearance]
  const myPriority = cfg.priority ?? 1;
  for (const other of scene.modules || []) {
    if (!other.visible || other.id === fillMod.id) continue;
    if (other.kind === 'fill' && (other.fillConfig?.priority ?? 1) > myPriority) continue;

    const boxes = getWorldBoxes(other);
    for (const b of boxes) {
      if (b.max[2] <= zMin - clearanceMm || b.min[2] >= zMax + clearanceMm) continue;
      const bx0 = b.min[0] - clearanceMm;
      const by0 = b.min[1] - clearanceMm;
      const bx1 = b.max[0] + clearanceMm;
      const by1 = b.max[1] + clearanceMm;

      const i0 = Math.max(0, Math.floor((bx0 - xMin) / gridStepMm));
      const i1 = Math.min(cols - 1, Math.floor((bx1 - xMin) / gridStepMm));
      const j0 = Math.max(0, Math.floor((by0 - yMin) / gridStepMm));
      const j1 = Math.min(rows - 1, Math.floor((by1 - yMin) / gridStepMm));

      for (let ix = i0; ix <= i1; ix++) {
        for (let iy = j0; iy <= j1; iy++) {
          grid[ix * rows + iy] = 0;
        }
      }
    }
  }

  // Step C: Morphological opening to remove thin crevices
  const openRadius = Math.max(0, Math.floor((minFeatureMm * 0.5) / gridStepMm));
  const eroded = erodeGrid(grid, cols, rows, openRadius);
  const opened = dilateMasked(eroded, grid, cols, rows, openRadius);

  // Step D: Connected components -> pick seeded or largest component
  const { labels, components } = findComponents(opened, cols, rows);
  if (components.length === 0) {
    return {
      boxes: [],
      areaMm2: 0,
      volumeMm3: 0,
      center: [fillMod.pose?.x ?? 0, fillMod.pose?.y ?? 0, (zMin + zMax) * 0.5],
      feasible: false,
    };
  }

  let targetCompId = -1;
  if (fillMod.pose) {
    const px = Math.floor((fillMod.pose.x - xMin) / gridStepMm);
    const py = Math.floor((fillMod.pose.y - yMin) / gridStepMm);
    if (px >= 0 && px < cols && py >= 0 && py < rows) {
      const lbl = labels[px * rows + py];
      if (lbl >= 0 && components[lbl].count >= 4) {
        targetCompId = lbl;
      }
    }
  }
  if (targetCompId === -1) {
    let bestCount = -1;
    for (const c of components) {
      if (c.count > bestCount) {
        bestCount = c.count;
        targetCompId = c.id;
      }
    }
  }

  const compGrid = new Uint8Array(cols * rows);
  for (let i = 0; i < compGrid.length; i++) {
    if (labels[i] === targetCompId) compGrid[i] = 1;
  }

  const worldBoxes = [];
  const minCells = Math.max(1, Math.ceil(minFeatureMm / gridStepMm));

  if (mode === 'max_box') {
    const maxCols = Math.max(1, Math.floor(maxWidthMm / gridStepMm));
    const maxRows = Math.max(1, Math.floor(maxLengthMm / gridStepMm));
    const rect = largestRectangleInGrid(compGrid, cols, rows, maxCols, maxRows);
    const wMm = (rect.x1 - rect.x0) * gridStepMm;
    const lMm = (rect.y1 - rect.y0) * gridStepMm;
    if (rect.area > 0 && wMm >= minWidthMm - 1e-3 && lMm >= minLengthMm - 1e-3) {
      worldBoxes.push({
        id: `${fillMod.id}.fill.01`,
        role: 'body',
        min: [xMin + rect.x0 * gridStepMm, yMin + rect.y0 * gridStepMm, zMin],
        max: [xMin + rect.x1 * gridStepMm, yMin + rect.y1 * gridStepMm, zMax],
      });
    }
  } else {
    // 'free_region': greedy rectangle decomposition of the irregular free component
    const work = new Uint8Array(compGrid);
    for (let k = 0; k < maxBoxes; k++) {
      const rect = largestRectangleInGrid(work, cols, rows);
      if (rect.area === 0) break;
      const cw = rect.x1 - rect.x0;
      const ch = rect.y1 - rect.y0;
      if (cw < minCells || ch < minCells) break;

      worldBoxes.push({
        id: `${fillMod.id}.fill.${String(k + 1).padStart(2, '0')}`,
        role: 'body',
        min: [xMin + rect.x0 * gridStepMm, yMin + rect.y0 * gridStepMm, zMin],
        max: [xMin + rect.x1 * gridStepMm, yMin + rect.y1 * gridStepMm, zMax],
      });

      for (let ix = rect.x0; ix < rect.x1; ix++) {
        for (let iy = rect.y0; iy < rect.y1; iy++) {
          work[ix * rows + iy] = 0;
        }
      }
    }
  }

  let areaMm2 = 0;
  let sumX = 0;
  let sumY = 0;
  for (const b of worldBoxes) {
    const bw = b.max[0] - b.min[0];
    const bd = b.max[1] - b.min[1];
    const a = bw * bd;
    areaMm2 += a;
    sumX += ((b.min[0] + b.max[0]) * 0.5) * a;
    sumY += ((b.min[1] + b.max[1]) * 0.5) * a;
  }
  const volumeMm3 = areaMm2 * Math.max(0, zMax - zMin);
  const center =
    areaMm2 > 0
      ? [sumX / areaMm2, sumY / areaMm2, (zMin + zMax) * 0.5]
      : [fillMod.pose?.x ?? 0, fillMod.pose?.y ?? 0, (zMin + zMax) * 0.5];

  return {
    boxes: worldBoxes,
    areaMm2,
    volumeMm3,
    center,
    feasible: worldBoxes.length > 0,
  };
}

/**
 * Recompute all visible 'fill' modules in priority order, updating computedBoxes, pose, and fillMetrics.
 */
export function recomputeAllFillModules(scene, decodedRearField = null) {
  const fills = (scene.modules || [])
    .filter((m) => m.visible && m.kind === 'fill')
    .sort((a, b) => (a.fillConfig?.priority ?? 1) - (b.fillConfig?.priority ?? 1));

  for (const mod of fills) {
    const res = computeFillSpace(scene, mod, decodedRearField);
    mod.computedBoxes = res.boxes;
    mod.fillMetrics = {
      areaMm2: res.areaMm2,
      volumeMm3: res.volumeMm3,
      boxCount: res.boxes.length,
      feasible: res.feasible,
    };
    if (res.feasible) {
      mod.pose.x = Math.round(res.center[0] * 1000) / 1000;
      mod.pose.y = Math.round(res.center[1] * 1000) / 1000;
      mod.pose.z = Math.round(res.center[2] * 1000) / 1000;
      mod.pose.yaw = 0;
    }
  }
}
