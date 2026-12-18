import {
  EPS,
  aabbGap3D,
  boxInsidePolygonXY,
  datumWorldPoint,
  getModuleBodyVolume,
  getModuleBounds,
  getWorldBoxes,
  moduleGap3D,
  transformLocalBox,
} from './geometry.js';
import { recomputeAllFillModules } from './free-space.js';
import { isPairExempt } from './model.js';

const AXIS_INDEX = { x: 0, y: 1, z: 2 };

/**
 * Compute polygon area via shoelace formula (used for approximate envelope volume KPI).
 */
function polygonAreaXY(poly) {
  if (!poly || poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Resolve anchor coordinate along axis (0=x, 1=y, 2=z) for align constraints.
 */
export function getAnchorCoord(mod, axisIdx, anchor = 'center') {
  const b = getModuleBounds(mod);
  if (anchor === 'min') return b.min[axisIdx];
  if (anchor === 'max') return b.max[axisIdx];
  return (b.min[axisIdx] + b.max[axisIdx]) * 0.5;
}

/**
 * Resolve world AABB for either a specific sub-part (`partLocalBoxes[partName]`) or the whole module.
 */
export function getTargetWorldBox(mod, partName = null) {
  if (partName && mod?.partLocalBoxes?.[partName]) {
    return transformLocalBox(mod.partLocalBoxes[partName], mod.pose);
  }
  const b = getModuleBounds(mod);
  return { id: mod.id, role: 'body', min: b.min, max: b.max };
}

function boxCenter(b) {
  return [
    (b.min[0] + b.max[0]) * 0.5,
    (b.min[1] + b.max[1]) * 0.5,
    (b.min[2] + b.max[2]) * 0.5,
  ];
}

function measureRuleGap(modA, modB, rule) {
  if (rule.sourcePart || rule.targetPart) {
    const boxA = getTargetWorldBox(modA, rule.sourcePart);
    const boxB = getTargetWorldBox(modB, rule.targetPart);
    return aabbGap3D(boxA, boxB);
  }
  return moduleGap3D(modA, modB);
}

/**
 * Evaluate a single user constraint between module(s) in `byId`.
 */
export function evaluateConstraint(rule, scene, byId, decodedRearField, context = null) {
  const idA = rule.a ?? rule.source ?? rule.target;
  const idB = rule.b ?? rule.target ?? rule.refModule;
  const base = {
    id: rule.id,
    type: rule.type,
    hard: rule.hard !== false,
    peerA: idA,
    peerB: idB,
    satisfied: true,
    actualMm: 0,
    targetText: '',
    dimValueText: '',
    dimSpecText: '',
    message: '',
    points: null,
  };

  if (!rule.enabled) {
    return { ...base, disabled: true, targetText: '已禁用' };
  }

  if (rule.type === 'global_non_overlap') {
    const minMm = rule.params?.minGapMm ?? scene.settings?.globalMinGapMm ?? 0.18;
    const count = context?.collisionCount ?? 0;
    const satisfied = count === 0;
    return {
      ...base,
      satisfied,
      actualMm: count,
      targetText: `所有非豁免件净距 >= ${minMm.toFixed(2)} mm`,
      dimValueText: count === 0 ? '净距合格' : `${count} 处冲突`,
      dimSpecText: `≥${minMm.toFixed(2)} mm`,
      message: satisfied ? '' : `存在 ${count} 处干涉或净距不足 (< ${minMm.toFixed(2)} mm)`,
      points: null,
    };
  }

  if (rule.type === 'min_gap' || rule.type === 'max_gap' || rule.type === 'range_gap') {
    const modA = byId.get(idA);
    const modB = byId.get(idB);
    if (!modA || !modB || !modA.visible || !modB.visible) {
      return { ...base, satisfied: true, targetText: '对象隐藏或不存在' };
    }

    const metric = rule.metric || 'box_gap';
    let actualMm = 0;
    let pA;
    let pB;

    if (metric === 'datum_distance') {
      pA = datumWorldPoint(modA, rule.datumA || 'origin');
      pB = datumWorldPoint(modB, rule.datumB || 'origin');
      actualMm = Math.hypot(pA[0] - pB[0], pA[1] - pB[1], pA[2] - pB[2]);
    } else {
      const gapRes = measureRuleGap(modA, modB, rule);
      actualMm = gapRes.gap;
      pA = gapRes.pA;
      pB = gapRes.pB;
    }

    const minMm = rule.minMm ?? rule.params?.minGapMm ?? 0;
    const maxMm = rule.maxMm ?? rule.params?.maxGapMm ?? 10;

    let satisfied = true;
    let targetText = '';
    let dimSpecText = '';
    if (rule.type === 'min_gap') {
      satisfied = actualMm >= minMm - 1e-3;
      targetText = `>= ${minMm.toFixed(2)} mm`;
      dimSpecText = `≥${minMm.toFixed(2)}`;
      if (!satisfied) base.message = `${idA} 与 ${idB} 间距 ${actualMm.toFixed(2)} < ${minMm} mm`;
    } else if (rule.type === 'max_gap') {
      satisfied = actualMm <= maxMm + 1e-3;
      targetText = `<= ${maxMm.toFixed(2)} mm`;
      dimSpecText = `≤${maxMm.toFixed(2)}`;
      if (!satisfied) base.message = `${idA} 与 ${idB} 距离 ${actualMm.toFixed(2)} > ${maxMm} mm`;
    } else {
      satisfied = actualMm >= minMm - 1e-3 && actualMm <= maxMm + 1e-3;
      targetText = `${minMm.toFixed(2)} ~ ${maxMm.toFixed(2)} mm`;
      dimSpecText = `${minMm.toFixed(1)}~${maxMm.toFixed(1)}`;
      if (!satisfied) {
        base.message = `${idA} 与 ${idB} 间距 ${actualMm.toFixed(2)} 超出 [${minMm}, ${maxMm}] mm`;
      }
    }

    return {
      ...base,
      satisfied,
      actualMm,
      targetText,
      dimValueText: `${actualMm.toFixed(2)} mm`,
      dimSpecText,
      points: [pA, pB],
    };
  }

  if (
    rule.type === 'coaxial_align' ||
    rule.type === 'optical_align' ||
    rule.type === 'aperture_align' ||
    rule.type === 'mechanical_linkage'
  ) {
    const modA = byId.get(idA);
    const modB = byId.get(idB);
    if (!modA || !modB || !modA.visible || !modB.visible) {
      return { ...base, satisfied: true, targetText: '对象隐藏或不存在' };
    }
    const boxA = getTargetWorldBox(modA, rule.sourcePart);
    const boxB = getTargetWorldBox(modB, rule.targetPart);
    const cA = boxCenter(boxA);
    const cB = boxCenter(boxB);
    const baseDelta = rule.baselineCenterDelta || [0, 0, 0];
    const dx = cA[0] - cB[0] - baseDelta[0];
    const dy = cA[1] - cB[1] - baseDelta[1];
    const dz = cA[2] - cB[2] - baseDelta[2];
    const tol = rule.params?.xyTolMm ?? rule.params?.zTolMm ?? 0.5;
    const drift = Math.hypot(dx, dy, dz);
    const satisfied = drift <= tol + 1e-3;
    return {
      ...base,
      satisfied,
      actualMm: drift,
      targetText: `对位漂移 <= ${tol.toFixed(2)} mm`,
      dimValueText: `Δ${drift.toFixed(2)} mm`,
      dimSpecText: `≤${tol.toFixed(2)}`,
      message: satisfied ? '' : `${rule.id}: ${idA} 与 ${idB} 基准偏离 ${drift.toFixed(2)} > ${tol} mm`,
      points: [cA, cB],
    };
  }

  if (
    rule.type === 'board_mating' ||
    rule.type === 'acoustic_stack' ||
    rule.type === 'thermal_stack' ||
    rule.type === 'structural_mate' ||
    rule.type === 'co_molded_envelope' ||
    rule.type === 'envelope_rear' ||
    rule.type === 'stack_height' ||
    rule.type === 'fpc_corridor'
  ) {
    const modA = byId.get(idA);
    const modB = byId.get(idB);
    if (!modA || !modB || !modA.visible || !modB.visible) {
      return { ...base, satisfied: true, targetText: '对象隐藏或不存在' };
    }
    const gapRes = measureRuleGap(modA, modB, rule);
    const maxGap = rule.maxMateGapMm ?? (rule.type === 'fpc_corridor' ? 80 : 0.5);
    const satisfied = gapRes.gap <= maxGap + 1e-3;
    return {
      ...base,
      satisfied,
      actualMm: gapRes.gap,
      targetText: `配合间距 <= ${maxGap.toFixed(2)} mm`,
      dimValueText: `${gapRes.gap.toFixed(2)} mm`,
      dimSpecText: `≤${maxGap.toFixed(2)}`,
      message: satisfied ? '' : `${rule.id}: ${idA} 与 ${idB} 脱离配合 (${gapRes.gap.toFixed(2)} > ${maxGap} mm)`,
      points: [gapRes.pA, gapRes.pB],
    };
  }

  if (rule.type === 'fill_remaining') {
    const modA = byId.get(idA);
    const modB = byId.get(idB);
    if (!modA || !modA.visible) {
      return { ...base, satisfied: true, targetText: '对象隐藏或不存在' };
    }
    const bay = rule.params?.bayBoundsWorkbenchMm || null;
    if (modA.kind === 'fill') {
      const ok = modA.fillMetrics?.feasible !== false;
      const b = getModuleBounds(modA);
      const c = boxCenter(b);
      return {
        ...base,
        satisfied: ok,
        actualMm: modA.fillMetrics?.areaMm2 ?? 0,
        targetText: '自动填充可行',
        dimValueText: `${(b.max[0] - b.min[0]).toFixed(1)}×${(b.max[1] - b.min[1]).toFixed(1)} mm`,
        dimSpecText: '仓位自动填充',
        bayBoundsWorkbenchMm: bay,
        message: ok ? '' : `${idA} 电池仓无可用剩余空间`,
        points: ok ? [c, c] : null,
      };
    }
    if (bay) {
      const b = getModuleBounds(modA);
      const tol = 0.5;
      const out = Math.max(
        0,
        bay.xRange[0] - tol - b.min[0],
        b.max[0] - (bay.xRange[1] + tol),
        bay.yRange[0] - tol - b.min[1],
        b.max[1] - (bay.yRange[1] + tol),
        bay.zRange[0] - tol - b.min[2],
        b.max[2] - (bay.zRange[1] + tol)
      );
      const satisfied = out <= 1e-3;
      const c = boxCenter(b);
      return {
        ...base,
        satisfied,
        actualMm: out,
        targetText: '电池包在允许仓位内',
        dimValueText: `${(b.max[0] - b.min[0]).toFixed(1)}×${(b.max[1] - b.min[1]).toFixed(1)}×${(b.max[2] - b.min[2]).toFixed(1)} mm`,
        dimSpecText: '仓位包络',
        bayBoundsWorkbenchMm: bay,
        message: satisfied ? '' : `${idA} 超出电池仓可用空间 (${out.toFixed(2)} mm)`,
        points: modB ? [c, boxCenter(getModuleBounds(modB))] : [c, c],
      };
    }
    return base;
  }

  if (rule.type === 'rf_keepout') {
    const modA = byId.get(idA);
    const modB = byId.get(idB);
    if (!modA || !modB || !modA.visible || !modB.visible) {
      return { ...base, satisfied: true, targetText: '对象隐藏或不存在' };
    }
    const shields = byId.get('main_pcb_shields');
    const bat = byId.get('battery_pack');
    const gapRes = measureRuleGap(modA, modB, rule);
    const targetBox = getTargetWorldBox(modB, rule.targetPart);
    let minKeepoutGap = Infinity;
    for (const blocker of [shields, bat]) {
      if (!blocker || !blocker.visible) continue;
      for (const wb of getWorldBoxes(blocker)) {
        minKeepoutGap = Math.min(minKeepoutGap, aabbGap3D(wb, targetBox).gap);
      }
    }
    const actual = Number.isFinite(minKeepoutGap) ? minKeepoutGap : gapRes.gap;
    const satisfied = actual >= -1e-3;
    return {
      ...base,
      satisfied,
      actualMm: actual,
      targetText: '断缝天线弹片净距 >= 0 mm',
      dimValueText: `${actual.toFixed(2)} mm`,
      dimSpecText: '≥0.00 (RF)',
      message: satisfied ? '' : `${rule.id}: 金属件侵入天线断缝馈电弹片区 (${actual.toFixed(2)} mm)`,
      points: [gapRes.pA, gapRes.pB],
    };
  }

  if (rule.type === 'align') {
    const modA = byId.get(rule.a);
    const modB = byId.get(rule.b);
    if (!modA || !modB || !modA.visible || !modB.visible) {
      return { ...base, satisfied: true, targetText: '对象隐藏或不存在' };
    }
    const axisIdx = AXIS_INDEX[rule.axis || 'x'] ?? 0;
    const va = getAnchorCoord(modA, axisIdx, rule.anchor || 'center');
    const vb = getAnchorCoord(modB, axisIdx, rule.anchor || 'center');
    const diff = va - (vb + (rule.offsetMm ?? 0));
    const satisfied = Math.abs(diff) <= 0.15;
    const pA = [modA.pose.x, modA.pose.y, modA.pose.z];
    const pB = [modB.pose.x, modB.pose.y, modB.pose.z];
    return {
      ...base,
      satisfied,
      actualMm: Math.abs(diff),
      targetText: `${(rule.axis || 'x').toUpperCase()} ${rule.anchor || 'center'} 偏差 <= 0.15 mm`,
      dimValueText: `Δ${(rule.axis || 'x').toUpperCase()} ${Math.abs(diff).toFixed(2)} mm`,
      dimSpecText: '≤0.15',
      message: satisfied
        ? ''
        : `${rule.a} 与 ${rule.b} ${(rule.axis || 'x').toUpperCase()} 轴未对齐 (偏差 ${diff.toFixed(2)} mm)`,
      points: [pA, pB],
    };
  }

  if (rule.type === 'mount_z') {
    const mod = byId.get(rule.target);
    if (!mod || !mod.visible) {
      return { ...base, satisfied: true, targetText: '对象隐藏或不存在' };
    }
    const b = getModuleBounds(mod);
    const cx = (b.min[0] + b.max[0]) * 0.5;
    const cy = (b.min[1] + b.max[1]) * 0.5;
    const offset = rule.offsetMm ?? 0.2;
    let diff = 0;
    let targetZ = 0;
    let refZ = 0;
    let actualZ = b.min[2];

    if (rule.mode === 'fixed_z' && Number.isFinite(rule.baselineMinZ)) {
      targetZ = rule.baselineMinZ;
      diff = b.min[2] - targetZ;
      const satisfied = Math.abs(diff) <= 0.25;
      return {
        ...base,
        satisfied,
        actualMm: Math.abs(diff),
        targetText: `Z 底面 = ${targetZ.toFixed(2)} ±0.25 mm`,
        dimValueText: `Z ${b.min[2].toFixed(2)} mm`,
        dimSpecText: `目标 ${targetZ.toFixed(2)}±0.25`,
        message: satisfied ? '' : `${rule.target} Z 安装基准偏差 ${diff.toFixed(2)} mm`,
        points: [
          [cx, cy, 0],
          [cx, cy, b.min[2]],
        ],
      };
    } else if (rule.mode === 'rear_cover') {
      const floorZ = decodedRearField
        ? decodedRearField.sampleFloorZ(mod.pose.x, mod.pose.y)
        : scene.envelope?.zRange?.[0] ?? 0;
      const effectiveFloor = Number.isFinite(floorZ) && floorZ < 50 ? floorZ : 0;
      refZ = effectiveFloor;
      targetZ = effectiveFloor + offset;
      diff = b.min[2] - targetZ;
      actualZ = b.min[2];
    } else if (rule.mode === 'above_module' && rule.refModule) {
      const ref = byId.get(rule.refModule);
      if (!ref) return { ...base, satisfied: true, targetText: '参考模组不存在' };
      const rb = getModuleBounds(ref);
      refZ = rb.max[2];
      targetZ = rb.max[2] + offset;
      diff = b.min[2] - targetZ;
      actualZ = b.min[2];
    } else if (rule.mode === 'below_module' && rule.refModule) {
      const ref = byId.get(rule.refModule);
      if (!ref) return { ...base, satisfied: true, targetText: '参考模组不存在' };
      const rb = getModuleBounds(ref);
      refZ = rb.min[2];
      targetZ = rb.min[2] - offset;
      diff = b.max[2] - targetZ;
      actualZ = b.max[2];
    }

    const satisfied = Math.abs(diff) <= 0.15;
    return {
      ...base,
      satisfied,
      actualMm: Math.abs(diff),
      targetText: `Z 贴合偏差 <= 0.15 mm`,
      dimValueText: `ΔZ ${(actualZ - refZ).toFixed(2)} mm`,
      dimSpecText: `偏移 ${offset.toFixed(2)}±0.15`,
      message: satisfied ? '' : `${rule.target} Z 基准贴合偏差 ${diff.toFixed(2)} mm`,
      points: [
        [cx, cy, refZ],
        [cx, cy, actualZ],
      ],
    };
  }

  return base;
}

/**
 * Evaluate full scene: fill recomputation, pairwise non-overlap, envelope bounds, rear heightfield, and user rules.
 */
export function evaluateScene(scene, decodedRearField = null, { recomputeFill = true } = {}) {
  if (recomputeFill) {
    recomputeAllFillModules(scene, decodedRearField);
  }

  const modules = scene.modules || [];
  const visibleModules = modules.filter((m) => m.visible);
  const byId = new Map(modules.map((m) => [m.id, m]));

  const minGapGlobal = scene.settings?.globalMinGapMm ?? 0.18;
  const rearClearanceMin = scene.settings?.rearClearanceMm ?? 0.11;
  const fitPoly = scene.envelope?.fitOutlineXY || scene.envelope?.outlineXY || [];
  const zRange = scene.envelope?.zRange || [0, 15];

  const collisionPairs = [];
  const envelopeViolations = [];
  const constraintResults = [];
  const violations = [];
  const collidingModuleIds = new Set();

  // 1. Pairwise non-overlap check
  for (let i = 0; i < visibleModules.length; i++) {
    const a = visibleModules[i];
    for (let j = i + 1; j < visibleModules.length; j++) {
      const b = visibleModules[j];
      if (a.locked && b.locked) continue;
      if (isPairExempt(scene, a.id, b.id)) continue;

      const res = moduleGap3D(a, b);
      if (res.gap < minGapGlobal - 1e-3) {
        const isOverlap = res.overlapping || res.gap < 0;
        collidingModuleIds.add(a.id);
        collidingModuleIds.add(b.id);
        const item = {
          kind: 'collision',
          severity: 'hard',
          a: a.id,
          b: b.id,
          gap: res.gap,
          overlapping: isOverlap,
          penetration: res.penetration,
          pA: res.pA,
          pB: res.pB,
          mtv: res.mtv,
          message: isOverlap
            ? `干涉重叠: ${a.id} ↔ ${b.id} (${Math.abs(res.gap).toFixed(2)} mm)`
            : `安全净距不足: ${a.id} ↔ ${b.id} (${res.gap.toFixed(2)} < ${minGapGlobal} mm)`,
        };
        collisionPairs.push(item);
        violations.push(item);
      }
    }
  }

  // 2. Envelope & Rear-cover Z heightfield check
  for (const m of visibleModules) {
    if (m.kind === 'fill') {
      if (m.fillMetrics && !m.fillMetrics.feasible) {
        const v = {
          kind: 'fill_empty',
          severity: 'soft',
          moduleId: m.id,
          message: `${m.id} 自动填充区域无满足最小特征尺寸的剩余空间`,
        };
        envelopeViolations.push(v);
        violations.push(v);
      }
      continue;
    }

    if (m.locked) continue;

    const enforceEnv = scene.settings?.enforceEnvelopeOnRigid !== false;
    const boxes = getWorldBoxes(m);
    let outXY = false;
    let outZ = false;
    const rearClear =
      enforceEnv && decodedRearField ? decodedRearField.moduleRearClearance(m) : Infinity;

    for (const b of boxes) {
      if (enforceEnv && fitPoly.length >= 3 && !boxInsidePolygonXY(b, fitPoly)) {
        outXY = true;
      }
      if (b.min[2] < zRange[0] - 1e-3 || b.max[2] > zRange[1] + 1e-3) {
        outZ = true;
      }
    }

    if (outXY) {
      collidingModuleIds.add(m.id);
      const v = {
        kind: 'envelope_xy',
        severity: 'hard',
        moduleId: m.id,
        message: `${m.id} 超出中框内部可用 XY 轮廓`,
      };
      envelopeViolations.push(v);
      violations.push(v);
    }
    if (outZ) {
      collidingModuleIds.add(m.id);
      const v = {
        kind: 'envelope_z',
        severity: 'hard',
        moduleId: m.id,
        message: `${m.id} 超出整机 Z 厚度范围 [${zRange[0]}, ${zRange[1]}] mm`,
      };
      envelopeViolations.push(v);
      violations.push(v);
    }
    if (decodedRearField && rearClear < rearClearanceMin - 1e-3) {
      collidingModuleIds.add(m.id);
      const v = {
        kind: 'rear_cover',
        severity: 'hard',
        moduleId: m.id,
        rearClear,
        message: `${m.id} 顶穿/逼近后壳内表面 (余量 ${rearClear.toFixed(2)} < ${rearClearanceMin} mm)`,
      };
      envelopeViolations.push(v);
      violations.push(v);
    }
  }

  // 3. User constraints
  const evalCtx = { collisionCount: collisionPairs.length };
  for (const rule of scene.constraints || []) {
    const res = evaluateConstraint(rule, scene, byId, decodedRearField, evalCtx);
    constraintResults.push(res);
    if (!res.disabled && !res.satisfied) {
      violations.push({
        kind: 'constraint',
        ruleId: rule.id,
        severity: res.hard ? 'hard' : 'soft',
        a: rule.a || rule.source || rule.target,
        b: rule.b || rule.target || rule.refModule,
        points: res.points,
        message: res.message,
      });
    }
  }

  // 4. KPI metrics
  let totalModuleVolumeMm3 = 0;
  for (const m of visibleModules) {
    if (m.id === 'screen') continue;
    totalModuleVolumeMm3 += getModuleBodyVolume(m);
  }
  const envArea = polygonAreaXY(fitPoly);
  const envelopeApproxVolumeMm3 = envArea * Math.max(1, zRange[1] - zRange[0]);

  const fillSummaries = visibleModules
    .filter((m) => m.kind === 'fill')
    .map((m) => ({
      id: m.id,
      title: m.title,
      areaMm2: m.fillMetrics?.areaMm2 ?? 0,
      volumeMm3: m.fillMetrics?.volumeMm3 ?? 0,
      boxCount: m.fillMetrics?.boxCount ?? 0,
      feasible: Boolean(m.fillMetrics?.feasible),
    }));

  const hardViolations = violations.filter((v) => v.severity === 'hard').length;
  const softViolations = violations.filter((v) => v.severity === 'soft').length;

  return {
    hardViolations,
    softViolations,
    collisionPairs,
    envelopeViolations,
    constraintResults,
    violations,
    collidingModuleIds: Array.from(collidingModuleIds),
    totalModuleVolumeMm3,
    envelopeApproxVolumeMm3,
    fillSummaries,
  };
}

/**
 * Check if a candidate pose for `moduleId` satisfies all hard rules involving `moduleId`
 * (ignoring 'fill' modules since they adapt dynamically around rigid/elastic modules).
 */
function isModulePoseHardValid(scene, mod, candidatePose, decodedRearField) {
  const prevPose = { ...mod.pose };
  mod.pose = { ...candidatePose };

  try {
    const minGapGlobal = scene.settings?.globalMinGapMm ?? 0.18;
    const rearClearanceMin = scene.settings?.rearClearanceMm ?? 0.11;
    const fitPoly = scene.envelope?.fitOutlineXY || scene.envelope?.outlineXY || [];
    const zRange = scene.envelope?.zRange || [0, 15];

    if (mod.kind !== 'fill') {
      const enforceEnv = scene.settings?.enforceEnvelopeOnRigid !== false;
      const boxes = getWorldBoxes(mod);
      for (const b of boxes) {
        if (enforceEnv && fitPoly.length >= 3 && !boxInsidePolygonXY(b, fitPoly)) return false;
        if (b.min[2] < zRange[0] - 1e-3 || b.max[2] > zRange[1] + 1e-3) return false;
      }
      if (
        enforceEnv &&
        decodedRearField &&
        decodedRearField.moduleRearClearance(mod) < rearClearanceMin - 1e-3
      ) {
        return false;
      }

      for (const other of scene.modules || []) {
        if (!other.visible || other.id === mod.id || other.kind === 'fill') continue;
        if (isPairExempt(scene, mod.id, other.id)) continue;
        const gapRes = moduleGap3D(mod, other);
        if (gapRes.gap < minGapGlobal - 1e-3) return false;
      }
    }

    const byId = new Map((scene.modules || []).map((m) => [m.id, m]));
    for (const rule of scene.constraints || []) {
      if (!rule.enabled || rule.hard === false) continue;
      if (rule.type === 'global_non_overlap') continue;
      const idA = rule.a ?? rule.source;
      const idB = rule.b ?? rule.target;
      if (
        idA !== mod.id &&
        idB !== mod.id &&
        rule.target !== mod.id &&
        rule.refModule !== mod.id
      ) {
        continue;
      }
      // If the other endpoint is a fill module, skip blocking on stale fill boxes
      const otherId = idA === mod.id ? idB : idA;
      if (otherId && byId.get(otherId)?.kind === 'fill') continue;

      const res = evaluateConstraint(rule, scene, byId, decodedRearField);
      if (!res.satisfied) return false;
    }

    return true;
  } finally {
    mod.pose = prevPose;
  }
}

function binarySearchAxis(scene, mod, startPose, targetPose, axis, decodedRearField) {
  let lo = 0;
  let hi = 1;
  let best = startPose[axis];
  const delta = targetPose[axis] - startPose[axis];
  if (Math.abs(delta) < EPS) return best;

  const fullCandidate = { ...startPose, [axis]: targetPose[axis] };
  if (isModulePoseHardValid(scene, mod, fullCandidate, decodedRearField)) {
    return targetPose[axis];
  }

  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) * 0.5;
    const val = startPose[axis] + delta * mid;
    const cand = { ...startPose, [axis]: val };
    if (isModulePoseHardValid(scene, mod, cand, decodedRearField)) {
      best = val;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}

/**
 * Project a live drag targetPose for `moduleId`.
 * When enforceHard is true, blocks penetration and smoothly slides along obstacle boundaries.
 */
export function projectDragPose(
  scene,
  moduleId,
  targetPose,
  decodedRearField = null,
  { enforceHard = true } = {}
) {
  const mod = (scene.modules || []).find((m) => m.id === moduleId);
  if (!mod || mod.locked) {
    return { pose: mod ? { ...mod.pose } : targetPose, blocked: false };
  }

  const bounds = scene.envelope?.boundsXY || [-38, -77, 38, 77];
  const zRange = scene.envelope?.zRange || [0, 15];
  const clampedTarget = {
    x: Math.max(bounds[0] - 10, Math.min(bounds[2] + 10, targetPose.x)),
    y: Math.max(bounds[1] - 10, Math.min(bounds[3] + 10, targetPose.y)),
    z: Math.max(zRange[0] - 2, Math.min(zRange[1] + 2, targetPose.z)),
    yaw: targetPose.yaw ?? mod.pose.yaw,
  };

  if (!enforceHard) {
    return { pose: clampedTarget, blocked: false };
  }

  if (isModulePoseHardValid(scene, mod, clampedTarget, decodedRearField)) {
    return { pose: clampedTarget, blocked: false };
  }

  // If the starting pose itself is already invalid (e.g. user enabled hard mode while overlapping),
  // allow dragging toward any valid pose, or fall back to axis slide if starting valid.
  const startValid = isModulePoseHardValid(scene, mod, mod.pose, decodedRearField);
  if (!startValid) {
    return { pose: clampedTarget, blocked: true };
  }

  // Try X-then-Y slide and Y-then-X slide; pick the one closest to target
  const start = { ...mod.pose, yaw: clampedTarget.yaw };

  const x1 = binarySearchAxis(scene, mod, start, clampedTarget, 'x', decodedRearField);
  const pXY = { ...start, x: x1 };
  const y1 = binarySearchAxis(scene, mod, pXY, clampedTarget, 'y', decodedRearField);
  const candXY = { ...pXY, y: y1 };
  candXY.z = binarySearchAxis(scene, mod, candXY, clampedTarget, 'z', decodedRearField);

  const y2 = binarySearchAxis(scene, mod, start, clampedTarget, 'y', decodedRearField);
  const pYX = { ...start, y: y2 };
  const x2 = binarySearchAxis(scene, mod, pYX, clampedTarget, 'x', decodedRearField);
  const candYX = { ...pYX, x: x2 };
  candYX.z = binarySearchAxis(scene, mod, candYX, clampedTarget, 'z', decodedRearField);

  const dXY = Math.hypot(candXY.x - clampedTarget.x, candXY.y - clampedTarget.y, candXY.z - clampedTarget.z);
  const dYX = Math.hypot(candYX.x - clampedTarget.x, candYX.y - clampedTarget.y, candYX.z - clampedTarget.z);

  return {
    pose: dXY <= dYX ? candXY : candYX,
    blocked: true,
  };
}
