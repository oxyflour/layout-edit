export function createModule({
  id,
  templateId = id,
  title = id,
  color = '#6ec6ff',
  kind = 'rigid',
  pose = { x: 0, y: 0, z: 5, yaw: 0 },
  locked = false,
  visible = true,
  localBoxes = [],
  size = null,
  minSize = null,
  maxSize = null,
  fillConfig = null,
  datums = { origin: [0, 0, 0] },
  hasCadMesh = false,
  boxesEdited = false,
  category = null,
  partLocalBoxes = null,
} = {}) {
  return {
    id,
    templateId,
    title,
    color,
    category,
    kind, // 'rigid' | 'elastic' | 'fill'
    pose: {
      x: pose.x ?? 0,
      y: pose.y ?? 0,
      z: pose.z ?? 5,
      yaw: pose.yaw ?? 0,
    },
    locked: Boolean(locked),
    visible: visible !== false,
    boxesEdited: Boolean(boxesEdited),
    localBoxes: localBoxes.map((b, idx) => ({
      id: b.id || `${id}.box.${String(idx + 1).padStart(2, '0')}`,
      role: b.role || 'body',
      min: [...b.min],
      max: [...b.max],
    })),
    size: size ? [...size] : null,
    minSize: minSize ? [...minSize] : null,
    maxSize: maxSize ? [...maxSize] : null,
    fillConfig: fillConfig ? { ...fillConfig } : null,
    computedBoxes: null,
    fillMetrics: null,
    datums: JSON.parse(JSON.stringify(datums || { origin: [0, 0, 0] })),
    hasCadMesh: Boolean(hasCadMesh),
    partLocalBoxes: partLocalBoxes ? JSON.parse(JSON.stringify(partLocalBoxes)) : null,
  };
}

export function createConstraint(opts = {}) {
  const id = opts.id || `rule-${Math.random().toString(36).slice(2, 8)}`;
  const extra = {};
  for (const k of [
    'group',
    'sourcePart',
    'targetPart',
    'params',
    'baselineCenterDelta',
    'maxMateGapMm',
    'measuredStepGapMm',
    'measuredOverlapMm',
  ]) {
    if (opts[k] !== undefined) {
      extra[k] = typeof opts[k] === 'object' && opts[k] !== null
        ? JSON.parse(JSON.stringify(opts[k]))
        : opts[k];
    }
  }
  const base = {
    id,
    type: opts.type || 'min_gap',
    enabled: opts.enabled !== false,
    hard: opts.hard !== false,
    note: opts.note || '',
    ...extra,
  };

  switch (base.type) {
    case 'min_gap':
      return {
        ...base,
        a: opts.a,
        b: opts.b,
        minMm: Number(opts.minMm ?? opts.params?.minGapMm ?? 0.5),
      };
    case 'max_gap':
      return {
        ...base,
        a: opts.a,
        b: opts.b,
        maxMm: Number(opts.maxMm ?? opts.params?.maxGapMm ?? 10),
        metric: opts.metric || 'box_gap',
        datumA: opts.datumA || 'origin',
        datumB: opts.datumB || 'origin',
      };
    case 'range_gap':
      return {
        ...base,
        a: opts.a,
        b: opts.b,
        minMm: Number(opts.minMm ?? opts.params?.minGapMm ?? 0.5),
        maxMm: Number(opts.maxMm ?? opts.params?.maxGapMm ?? 10),
        metric: opts.metric || 'box_gap',
        datumA: opts.datumA || 'origin',
        datumB: opts.datumB || 'origin',
      };
    case 'align':
      return {
        ...base,
        a: opts.a,
        b: opts.b,
        axis: opts.axis || 'x',
        anchor: opts.anchor || 'center',
        offsetMm: Number(opts.offsetMm ?? 0),
      };
    case 'mount_z':
      return {
        ...base,
        target: opts.target,
        a: opts.a ?? opts.target,
        b: opts.b ?? opts.refModule,
        mode:
          opts.mode ||
          (opts.params?.zStepRangeMm || opts.params?.pcbZStepMm ? 'fixed_z' : 'rear_cover'),
        refModule: opts.refModule || opts.b || null,
        offsetMm: Number(opts.offsetMm ?? 0.2),
        baselineMinZ: opts.baselineMinZ,
      };
    default:
      return { ...opts, ...base };
  }
}

export function createScene({
  name = 'Phone Internal Stackup',
  envelope,
  templates = {},
  modules = [],
  constraints = [],
  settings = {},
} = {}) {
  return {
    schema: 'phone-stackup-workbench.v1',
    name,
    envelope: envelope || {
      outlineXY: [],
      fitOutlineXY: [],
      boundsXY: [-38, -77, 38, 77],
      zRange: [0, 15],
      roofMesh: null,
    },
    templates,
    modules,
    constraints,
    settings: {
      globalMinGapMm: settings.globalMinGapMm ?? 0.18,
      rearClearanceMm: settings.rearClearanceMm ?? 0.11,
      exemptPairs: settings.exemptPairs || [],
      enforceEnvelopeOnRigid: settings.enforceEnvelopeOnRigid !== false,
    },
  };
}

export function cloneScene(scene) {
  // Preserve heavy static envelope/template mesh buffers by reference; deep-clone mutable modules/constraints/settings
  return {
    schema: scene.schema,
    name: scene.name,
    envelope: scene.envelope,
    templates: scene.templates,
    modules: scene.modules.map((m) => ({
      ...m,
      pose: { ...m.pose },
      localBoxes: m.localBoxes.map((b) => ({
        ...b,
        min: [...b.min],
        max: [...b.max],
      })),
      size: m.size ? [...m.size] : null,
      minSize: m.minSize ? [...m.minSize] : null,
      maxSize: m.maxSize ? [...m.maxSize] : null,
      fillConfig: m.fillConfig ? { ...m.fillConfig } : null,
      computedBoxes: m.computedBoxes
        ? m.computedBoxes.map((b) => ({ ...b, min: [...b.min], max: [...b.max] }))
        : null,
      fillMetrics: m.fillMetrics ? { ...m.fillMetrics } : null,
      datums: JSON.parse(JSON.stringify(m.datums || { origin: [0, 0, 0] })),
      partLocalBoxes: m.partLocalBoxes ? JSON.parse(JSON.stringify(m.partLocalBoxes)) : null,
    })),
    constraints: scene.constraints.map((c) => JSON.parse(JSON.stringify(c))),
    settings: {
      ...scene.settings,
      exemptPairs: (scene.settings?.exemptPairs || []).map((p) => [...p]),
    },
  };
}

/**
 * Serialize mutable scene design state (excluding static CAD mesh buffers).
 */
export function serializeScene(scene) {
  return JSON.stringify(
    {
      schema: scene.schema,
      name: scene.name,
      settings: scene.settings,
      modules: scene.modules.map((m) => ({
        id: m.id,
        templateId: m.templateId,
        title: m.title,
        color: m.color,
        category: m.category ?? null,
        kind: m.kind,
        pose: m.pose,
        locked: m.locked,
        visible: m.visible,
        localBoxes: m.localBoxes,
        size: m.size,
        minSize: m.minSize,
        maxSize: m.maxSize,
        fillConfig: m.fillConfig,
        datums: m.datums,
        hasCadMesh: m.hasCadMesh,
        boxesEdited: Boolean(m.boxesEdited),
        partLocalBoxes: m.partLocalBoxes ?? null,
      })),
      constraints: scene.constraints,
    },
    null,
    2
  );
}

/**
 * Restore serialized scene JSON onto a base scene (preserving envelope and template CAD meshes).
 */
export function deserializeScene(jsonText, baseScene) {
  const data = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
  if (!data || !Array.isArray(data.modules)) {
    throw new Error('Invalid stackup scene JSON: missing modules array.');
  }
  return createScene({
    name: data.name || baseScene?.name || 'Phone Internal Stackup',
    envelope: baseScene?.envelope,
    templates: baseScene?.templates || {},
    modules: data.modules.map((m) => createModule(m)),
    constraints: (data.constraints || []).map((c) => createConstraint(c)),
    settings: { ...(baseScene?.settings || {}), ...(data.settings || {}) },
  });
}

export function isPairExempt(scene, idA, idB) {
  const exempt = scene?.settings?.exemptPairs || [];
  for (const [u, v] of exempt) {
    if ((u === idA && v === idB) || (u === idB && v === idA)) return true;
  }
  return false;
}

export function nextInstanceId(scene, baseId) {
  const existing = new Set((scene.modules || []).map((m) => m.id));
  if (!existing.has(baseId)) return baseId;
  let n = 2;
  while (existing.has(`${baseId}-${n}`)) n++;
  return `${baseId}-${n}`;
}
