import { evaluateScene, getAnchorCoord } from './constraints.js';
import { recomputeAllFillModules } from './free-space.js';
import {
  boxInsidePolygonXY,
  datumWorldPoint,
  getModuleBounds,
  getWorldBoxes,
  moduleGap3D,
} from './geometry.js';
import { cloneScene, isPairExempt } from './model.js';

const AXIS_INDEX = { x: 0, y: 1, z: 2 };
const AXIS_KEY = ['x', 'y', 'z'];

function applyDelta(modA, modB, dx, dy, dz) {
  const movA = !modA.locked && modA.kind !== 'fill';
  const movB = !modB.locked && modB.kind !== 'fill';
  if (!movA && !movB) return;
  if (movA && movB) {
    modA.pose.x += dx * 0.5;
    modA.pose.y += dy * 0.5;
    modA.pose.z += dz * 0.5;
    modB.pose.x -= dx * 0.5;
    modB.pose.y -= dy * 0.5;
    modB.pose.z -= dz * 0.5;
  } else if (movA) {
    modA.pose.x += dx;
    modA.pose.y += dy;
    modA.pose.z += dz;
  } else {
    modB.pose.x -= dx;
    modB.pose.y -= dy;
    modB.pose.z -= dz;
  }
}

function clampModuleToEnvelope(mod, scene, decodedRearField) {
  const fitPoly = scene.envelope?.fitOutlineXY || scene.envelope?.outlineXY || [];
  const zRange = scene.envelope?.zRange || [0, 15];
  const rearClear = scene.settings?.rearClearanceMm ?? 0.11;

  // 1. Z containment & rear-cover floor clearance
  const boxes = getWorldBoxes(mod);
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const b of boxes) {
    if (b.min[2] < minZ) minZ = b.min[2];
    if (b.max[2] > maxZ) maxZ = b.max[2];
  }

  if (maxZ > zRange[1]) {
    mod.pose.z -= maxZ - zRange[1] + 0.01;
  } else if (minZ < zRange[0]) {
    mod.pose.z += zRange[0] - minZ + 0.01;
  }

  if (decodedRearField) {
    const gap = decodedRearField.moduleRearClearance(mod);
    if (gap < rearClear) {
      mod.pose.z += rearClear - gap + 0.01;
    }
  }

  // 2. XY polygon containment: pull toward origin (0, 0) if any box exits fitPoly
  if (fitPoly.length >= 3) {
    const checkInside = () => getWorldBoxes(mod).every((b) => boxInsidePolygonXY(b, fitPoly));
    if (!checkInside()) {
      const origX = mod.pose.x;
      const origY = mod.pose.y;
      let lo = 0;
      let hi = 1;
      let bestT = 1;
      for (let step = 0; step < 12; step++) {
        const mid = (lo + hi) * 0.5;
        mod.pose.x = origX * (1 - mid);
        mod.pose.y = origY * (1 - mid);
        if (checkInside()) {
          bestT = mid;
          hi = mid;
        } else {
          lo = mid;
        }
      }
      mod.pose.x = origX * (1 - bestT);
      mod.pose.y = origY * (1 - bestT);
    }
  }
}

function projectPass(working, decodedRearField, iterations) {
  const modules = working.modules || [];
  const movable = modules.filter((m) => m.visible && !m.locked && m.kind !== 'fill');
  const byId = new Map(modules.map((m) => [m.id, m]));
  const minGapGlobal = working.settings?.globalMinGapMm ?? 0.18;

  for (let it = 0; it < iterations; it++) {
    const damping = it < iterations * 0.6 ? 0.85 : 0.65;

    // A. mount_z & align constraints
    for (const rule of working.constraints || []) {
      if (!rule.enabled) continue;
      if (rule.type === 'mount_z') {
        const mod = byId.get(rule.target);
        if (!mod || !mod.visible || mod.locked || mod.kind === 'fill') continue;
        const b = getModuleBounds(mod);
        const offset = rule.offsetMm ?? 0.2;
        if (rule.mode === 'rear_cover') {
          const floorZ = decodedRearField
            ? decodedRearField.sampleFloorZ(mod.pose.x, mod.pose.y)
            : working.envelope?.zRange?.[0] ?? 0;
          const eff = Number.isFinite(floorZ) && floorZ < 50 ? floorZ : 0;
          mod.pose.z += (eff + offset - b.min[2]) * damping;
        } else if (rule.mode === 'above_module' && rule.refModule) {
          const ref = byId.get(rule.refModule);
          if (ref) {
            const rb = getModuleBounds(ref);
            mod.pose.z += (rb.max[2] + offset - b.min[2]) * damping;
          }
        } else if (rule.mode === 'below_module' && rule.refModule) {
          const ref = byId.get(rule.refModule);
          if (ref) {
            const rb = getModuleBounds(ref);
            mod.pose.z += (rb.min[2] - offset - b.max[2]) * damping;
          }
        }
      } else if (rule.type === 'align') {
        const modA = byId.get(rule.a);
        const modB = byId.get(rule.b);
        if (!modA || !modB || !modA.visible || !modB.visible) continue;
        const ax = AXIS_INDEX[rule.axis || 'x'] ?? 0;
        const va = getAnchorCoord(modA, ax, rule.anchor || 'center');
        const vb = getAnchorCoord(modB, ax, rule.anchor || 'center');
        const diff = vb + (rule.offsetMm ?? 0) - va;
        const d = [0, 0, 0];
        d[ax] = diff * damping;
        applyDelta(modA, modB, d[0], d[1], d[2]);
      }
    }

    // B. Pairwise global non-overlap
    const nonFillVisible = modules.filter((m) => m.visible && m.kind !== 'fill');
    for (let i = 0; i < nonFillVisible.length; i++) {
      const a = nonFillVisible[i];
      for (let j = i + 1; j < nonFillVisible.length; j++) {
        const b = nonFillVisible[j];
        if ((a.locked && b.locked) || isPairExempt(working, a.id, b.id)) continue;

        const res = moduleGap3D(a, b);
        if (res.gap < minGapGlobal) {
          const need = (minGapGlobal - res.gap + 0.02) * damping;
          if (res.overlapping && res.mtvAxis >= 0) {
            const d = [0, 0, 0];
            d[res.mtvAxis] = res.mtvSign * need;
            applyDelta(a, b, d[0], d[1], d[2]);
          } else {
            const vx = res.pA[0] - res.pB[0];
            const vy = res.pA[1] - res.pB[1];
            const vz = res.pA[2] - res.pB[2];
            const len = Math.hypot(vx, vy, vz);
            if (len > 1e-5) {
              applyDelta(a, b, (vx / len) * need, (vy / len) * need, (vz / len) * need);
            } else {
              applyDelta(a, b, need, 0, 0);
            }
          }
        }
      }
    }

    // C. Explicit min_gap / max_gap / range_gap constraints
    for (const rule of working.constraints || []) {
      if (!rule.enabled) continue;
      if (rule.type !== 'min_gap' && rule.type !== 'max_gap' && rule.type !== 'range_gap') continue;
      const a = byId.get(rule.a);
      const b = byId.get(rule.b);
      if (!a || !b || !a.visible || !b.visible) continue;
      if (a.kind === 'fill' || b.kind === 'fill') continue;

      const metric = rule.metric || 'box_gap';
      let gap = 0;
      let pA;
      let pB;
      let mtvAxis = -1;
      let mtvSign = 0;

      if (metric === 'datum_distance') {
        pA = datumWorldPoint(a, rule.datumA || 'origin');
        pB = datumWorldPoint(b, rule.datumB || 'origin');
        gap = Math.hypot(pA[0] - pB[0], pA[1] - pB[1], pA[2] - pB[2]);
      } else {
        const res = moduleGap3D(a, b);
        gap = res.gap;
        pA = res.pA;
        pB = res.pB;
        mtvAxis = res.mtvAxis;
        mtvSign = res.mtvSign;
      }

      const minMm = rule.type === 'min_gap' || rule.type === 'range_gap' ? rule.minMm : null;
      const maxMm = rule.type === 'max_gap' || rule.type === 'range_gap' ? rule.maxMm : null;

      if (minMm !== null && gap < minMm) {
        const need = (minMm - gap + 0.02) * damping;
        if (metric === 'box_gap' && gap <= 0 && mtvAxis >= 0) {
          const d = [0, 0, 0];
          d[mtvAxis] = mtvSign * need;
          applyDelta(a, b, d[0], d[1], d[2]);
        } else {
          const vx = pA[0] - pB[0];
          const vy = pA[1] - pB[1];
          const vz = pA[2] - pB[2];
          const len = Math.hypot(vx, vy, vz);
          if (len > 1e-5) {
            applyDelta(a, b, (vx / len) * need, (vy / len) * need, (vz / len) * need);
          } else {
            applyDelta(a, b, 0, need, 0);
          }
        }
      } else if (maxMm !== null && gap > maxMm) {
        const pull = (gap - maxMm + 0.02) * damping;
        const vx = pB[0] - pA[0];
        const vy = pB[1] - pA[1];
        const vz = pB[2] - pA[2];
        const len = Math.hypot(vx, vy, vz);
        if (len > 1e-5) {
          applyDelta(a, b, (vx / len) * pull, (vy / len) * pull, (vz / len) * pull);
        }
      }
    }

    // D. Envelope containment & rear cover clamp
    for (const m of movable) {
      clampModuleToEnvelope(m, working, decodedRearField);
    }
  }
}

/**
 * Automatically repair collisions, envelope breaches, and distance constraints via
 * damped Gauss-Seidel constraint projection + targeted restart escapes.
 */
export function solveLayout(scene, decodedRearField = null, options = {}) {
  const maxIterations = options.maxIterations ?? 120;
  const maxRestarts = options.maxRestarts ?? 3;

  const beforeEval = evaluateScene(cloneScene(scene), decodedRearField, { recomputeFill: true });
  const working = cloneScene(scene);

  const initialPoses = new Map(
    working.modules.map((m) => [m.id, { x: m.pose.x, y: m.pose.y, z: m.pose.z, yaw: m.pose.yaw }])
  );

  let totalIterations = 0;
  const passIters = Math.max(30, Math.floor(maxIterations / (maxRestarts + 1)));

  projectPass(working, decodedRearField, passIters);
  totalIterations += passIters;

  let evalRes = evaluateScene(working, decodedRearField, { recomputeFill: false });

  // Targeted escape restarts if local minimum remains
  for (let r = 0; r < maxRestarts && evalRes.hardViolations > 0; r++) {
    const hardViolation = evalRes.violations.find((v) => v.severity === 'hard');
    const candidateIds = [hardViolation?.a, hardViolation?.b, hardViolation?.moduleId].filter(Boolean);
    const targetMod = candidateIds
      .map((id) => working.modules.find((m) => m.id === id))
      .find((m) => m && !m.locked && m.kind !== 'fill');

    if (!targetMod) break;

    const basePose = { ...targetMod.pose };
    let bestScene = null;
    let bestEval = evalRes;

    const radii = [5, 11, 20];
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [0.707, 0.707],
      [-0.707, 0.707],
      [0.707, -0.707],
      [-0.707, -0.707],
    ];
    const yaws = [basePose.yaw, (basePose.yaw + 90) % 360];

    for (const yaw of yaws) {
      for (const rad of radii) {
        for (const [dx, dy] of dirs) {
          const cand = cloneScene(working);
          const cm = cand.modules.find((m) => m.id === targetMod.id);
          cm.pose.x = basePose.x + dx * rad;
          cm.pose.y = basePose.y + dy * rad;
          cm.pose.yaw = yaw;
          projectPass(cand, decodedRearField, Math.max(25, Math.floor(passIters * 0.6)));
          const ce = evaluateScene(cand, decodedRearField, { recomputeFill: false });
          if (ce.hardViolations < bestEval.hardViolations) {
            bestEval = ce;
            bestScene = cand;
            if (ce.hardViolations === 0) break;
          }
        }
        if (bestEval.hardViolations === 0) break;
      }
      if (bestEval.hardViolations === 0) break;
    }

    if (bestScene) {
      for (let i = 0; i < working.modules.length; i++) {
        working.modules[i].pose = { ...bestScene.modules[i].pose };
      }
      totalIterations += passIters;
      evalRes = bestEval;
    } else {
      break;
    }
  }

  // Round poses neatly and recompute all fill modules
  for (const m of working.modules) {
    if (m.locked || m.kind === 'fill') continue;
    m.pose.x = Math.round(m.pose.x * 1000) / 1000;
    m.pose.y = Math.round(m.pose.y * 1000) / 1000;
    m.pose.z = Math.round(m.pose.z * 1000) / 1000;
  }

  recomputeAllFillModules(working, decodedRearField);
  const finalEval = evaluateScene(working, decodedRearField, { recomputeFill: false });

  let totalDisplacementMm = 0;
  for (const m of working.modules) {
    if (m.locked || m.kind === 'fill') continue;
    const p0 = initialPoses.get(m.id);
    if (!p0) continue;
    totalDisplacementMm += Math.hypot(m.pose.x - p0.x, m.pose.y - p0.y, m.pose.z - p0.z);
  }

  return {
    scene: working,
    evaluation: finalEval,
    iterations: totalIterations,
    totalDisplacementMm: Math.round(totalDisplacementMm * 1000) / 1000,
    improved: finalEval.hardViolations <= beforeEval.hardViolations,
  };
}
