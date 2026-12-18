import { getTargetWorldBox } from './constraints.js';
import { aabbGap3D, decodeRearField, moduleGap3D } from './geometry.js';
import { recomputeAllFillModules } from './free-space.js';
import { createConstraint, createModule, createScene, isPairExempt } from './model.js';

const COMP_COLORS = {
  // 01-modules
  display_lcm: '#7387dd',
  front_camera: '#d78fda',
  rear_camera: '#b084e2',
  speaker_box: '#d99e72',
  earpiece: '#9dd0d8',
  wifi_m2_2230: '#b79bed',
  modem_4g_m2: '#ee8f8c',
  sim_sd_assembly: '#f08f93',
  smartcard_reader: '#fb7185',
  usb_c_port: '#77cce6',
  audio_jack_35mm: '#38bdf8',
  haptic_motor: '#f472b6',
  microphones: '#a5b4fc',
  kill_switches: '#c084fc',
  side_key_fpc: '#818cf8',
  als_led_flash: '#fbdf79',
  // 02-pcb
  main_pcb_bare: '#43b596',
  main_pcb_shields: '#2dd4bf',
  main_pcb_connectors: '#34d399',
  usb_subboard_bare: '#10b981',
  usb_subboard_components: '#059669',
  main_pcb_smd: '#0d9488',
  // 03-midframe
  midframe_al_6063: '#64748b',
  midframe_pbt_40gf: '#475569',
  midframe_inserts: '#cbd5e1',
  // 04-battery
  battery_pack: '#e9a859',
  // 05-custom-parts
  enclosure_covers: '#60a5fa',
  internal_brackets: '#93c5fd',
  thermal_parts: '#fb923c',
  mechanical_keys: '#a78bfa',
  seals_meshes_optics: '#22d3ee',
};

const LOCKED_COMPONENTS = new Set([
  'midframe_al_6063',
  'midframe_pbt_40gf',
  'midframe_inserts',
  'enclosure_covers',
  'display_lcm',
]);

const STEP_TO_CAD_MESH_MAP = {
  display_lcm: { cadId: 'screen' },
  main_pcb_bare: { cadId: 'main', fitCadToDims: true },
  battery_pack: { cadId: 'battery', fitCadToDims: true },
  usb_subboard_bare: { cadId: 'bottom' },
  wifi_m2_2230: { cadId: 'wifi' },
  modem_4g_m2: { cadId: 'modem' },
  front_camera: { cadId: 'frontcam', cadOffset: [0, -4.22, 0] },
  rear_camera: { cadId: 'rearcam', cadOffset: [0.63, 0, 0.89] },
  als_led_flash: { cadId: 'als' },
  earpiece: { cadId: 'earpiece' },
  speaker_box: { cadId: 'speaker' },
  sim_sd_assembly: { cadId: 'sim' },
};

const STEP_TO_CAD_MAP = {
  display_lcm: 'screen',
  main_pcb_bare: 'main',
  main_pcb_connectors: 'main',
  main_pcb_shields: 'main',
  battery_pack: 'battery',
  front_camera: 'frontcam',
  rear_camera: 'rearcam',
  speaker_box: 'speaker',
  earpiece: 'earpiece',
  usb_subboard_bare: 'bottom',
  usb_subboard_components: 'bottom',
  usb_c_port: 'bottom',
  sim_sd_assembly: 'sim',
  wifi_m2_2230: 'wifi',
  modem_4g_m2: 'modem',
  als_led_flash: 'als',
};

function toLocalBox(bboxStep, centerStep, id) {
  return {
    id,
    role: 'body',
    min: [
      bboxStep.min[0] - centerStep[0],
      bboxStep.min[1] - centerStep[1],
      bboxStep.min[2] - centerStep[2],
    ],
    max: [
      bboxStep.max[0] - centerStep[0],
      bboxStep.max[1] - centerStep[1],
      bboxStep.max[2] - centerStep[2],
    ],
  };
}

function mergeBboxes(boxes, id) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let i = 0; i < 3; i++) {
      if (b.min[i] < min[i]) min[i] = b.min[i];
      if (b.max[i] > max[i]) max[i] = b.max[i];
    }
  }
  return Number.isFinite(min[0]) ? { id, role: 'body', min, max } : null;
}

function buildComponentBoxes(comp, referencedParts) {
  const centerStep = comp.centerStepMm || [0, 0, 0];
  const validParts = (comp.parts || []).filter((p) => p.bboxStepMm);

  const partLocalBoxes = {};
  if (validParts.length <= 40) {
    for (const p of validParts) {
      partLocalBoxes[p.name] = toLocalBox(p.bboxStepMm, centerStep, p.name);
    }
  } else {
    for (const p of validParts) {
      if (referencedParts.has(`${comp.id}::${p.name}`)) {
        partLocalBoxes[p.name] = toLocalBox(p.bboxStepMm, centerStep, p.name);
      }
    }
  }

  let localBoxes = [];
  if (validParts.length <= 16) {
    localBoxes = validParts.map((p) => toLocalBox(p.bboxStepMm, centerStep, p.name));
  } else if (comp.id === 'main_pcb_shields') {
    const cans = validParts.filter((p) => /^LIBREM5_(TOP|BOT)_/.test(p.name));
    const clips = validParts.filter((p) => !/^LIBREM5_(TOP|BOT)_/.test(p.name));
    localBoxes = cans.map((p) => toLocalBox(p.bboxStepMm, centerStep, p.name));
    if (clips.length > 0) {
      const merged = mergeBboxes(
        clips.map((p) => toLocalBox(p.bboxStepMm, centerStep, p.name)),
        'main_pcb_shields.clips'
      );
      if (merged) localBoxes.push(merged);
    }
  } else if (comp.id === 'main_pcb_connectors') {
    const sorted = [...validParts].sort((a, b) => {
      const va =
        (a.bboxStepMm.max[0] - a.bboxStepMm.min[0]) *
        (a.bboxStepMm.max[1] - a.bboxStepMm.min[1]) *
        (a.bboxStepMm.max[2] - a.bboxStepMm.min[2]);
      const vb =
        (b.bboxStepMm.max[0] - b.bboxStepMm.min[0]) *
        (b.bboxStepMm.max[1] - b.bboxStepMm.min[1]) *
        (b.bboxStepMm.max[2] - b.bboxStepMm.min[2]);
      return vb - va;
    });
    const picked = new Map();
    for (const p of validParts) {
      if (referencedParts.has(`${comp.id}::${p.name}`)) picked.set(p.name, p);
    }
    for (const p of sorted) {
      if (picked.size >= 16) break;
      if (!picked.has(p.name)) picked.set(p.name, p);
    }
    localBoxes = Array.from(picked.values()).map((p) =>
      toLocalBox(p.bboxStepMm, centerStep, p.name)
    );
  } else {
    // Split high-density SMD components into top and bottom PCB side layers
    const midZ = comp.id === 'usb_subboard_components' ? 3.84 : 2.273;
    const topParts = [];
    const botParts = [];
    for (const p of validParts) {
      const cz = (p.bboxStepMm.min[2] + p.bboxStepMm.max[2]) * 0.5;
      if (cz >= midZ) topParts.push(toLocalBox(p.bboxStepMm, centerStep, p.name));
      else botParts.push(toLocalBox(p.bboxStepMm, centerStep, p.name));
    }
    const topMerged = mergeBboxes(topParts, `${comp.id}.top`);
    const botMerged = mergeBboxes(botParts, `${comp.id}.bot`);
    if (topMerged) localBoxes.push(topMerged);
    if (botMerged) localBoxes.push(botMerged);
  }

  return { localBoxes, partLocalBoxes };
}

/**
 * Import rules from a `librem5-constraints.v1` JSON document into either a 31-component STEP scene
 * or a legacy 12-module CAD scene.
 */
export function importConstraintsIntoScene(scene, constraintsDoc, workbenchOffset = [0, 1.5, 7.2]) {
  if (!constraintsDoc || !Array.isArray(constraintsDoc.constraints)) {
    throw new Error('无效的约束文件格式：缺少 constraints 数组');
  }

  const byId = new Map((scene.modules || []).map((m) => [m.id, m]));
  const isStepScene = byId.has('midframe_al_6063') || byId.has('battery_pack');

  if (isStepScene && Array.isArray(constraintsDoc.intentionalOverlapPairs)) {
    const existing = new Set(
      (scene.settings?.exemptPairs || []).map(([u, v]) => (u < v ? `${u}::${v}` : `${v}::${u}`))
    );
    const merged = [...(scene.settings?.exemptPairs || [])];
    for (const p of constraintsDoc.intentionalOverlapPairs) {
      const key = p.a < p.b ? `${p.a}::${p.b}` : `${p.b}::${p.a}`;
      if (!existing.has(key)) {
        existing.add(key);
        merged.push([p.a, p.b]);
      }
    }
    scene.settings.exemptPairs = merged;
  }

  const existingRuleIdx = new Map((scene.constraints || []).map((c, idx) => [c.id, idx]));
  let importedCount = 0;
  let skippedCount = 0;

  for (const raw of constraintsDoc.constraints) {
    let aId = raw.source ?? raw.a;
    let bId = raw.target ?? raw.b;
    let sourcePart = raw.sourcePart || null;
    let targetPart = raw.targetPart || null;

    if (!isStepScene) {
      aId = byId.has(aId) ? aId : STEP_TO_CAD_MAP[aId] || null;
      bId = byId.has(bId) ? bId : STEP_TO_CAD_MAP[bId] || null;
      sourcePart = null;
      targetPart = null;
      if (raw.type === 'global_non_overlap') {
        skippedCount++;
        continue;
      }
    }

    const modA = aId ? byId.get(aId) : null;
    const modB = bId ? byId.get(bId) : null;
    if (!modA || !modB || (!isStepScene && aId === bId && raw.type !== 'mount_z')) {
      skippedCount++;
      continue;
    }

    const params = raw.params ? JSON.parse(JSON.stringify(raw.params)) : {};
    if (params.bayBoundsStepMm && !params.bayBoundsWorkbenchMm) {
      const bay = params.bayBoundsStepMm;
      params.bayBoundsWorkbenchMm = {
        xRange: [bay.xRange[0] + workbenchOffset[0], bay.xRange[1] + workbenchOffset[0]],
        yRange: [bay.yRange[0] + workbenchOffset[1], bay.yRange[1] + workbenchOffset[1]],
        zRange: [bay.zRange[0] + workbenchOffset[2], bay.zRange[1] + workbenchOffset[2]],
      };
    }

    const boxA = getTargetWorldBox(modA, sourcePart);
    const boxB = getTargetWorldBox(modB, targetPart);
    const baselineCenterDelta = [
      (boxA.min[0] + boxA.max[0]) * 0.5 - (boxB.min[0] + boxB.max[0]) * 0.5,
      (boxA.min[1] + boxA.max[1]) * 0.5 - (boxB.min[1] + boxB.max[1]) * 0.5,
      (boxA.min[2] + boxA.max[2]) * 0.5 - (boxB.min[2] + boxB.max[2]) * 0.5,
    ];
    const curGap = aabbGap3D(boxA, boxB).gap;
    const maxMateGapMm = Math.max(params.maxGapMm ?? 0.5, Math.max(0, curGap) + 0.35);

    const rule = createConstraint({
      id: raw.id,
      group: raw.group || null,
      type: raw.type,
      a: aId,
      b: bId,
      target: aId,
      refModule: bId,
      sourcePart,
      targetPart,
      hard: raw.hard !== false,
      enabled: raw.enabled !== false,
      minMm: raw.minMm ?? params.minGapMm,
      maxMm: raw.maxMm ?? params.maxGapMm,
      metric: raw.metric || 'box_gap',
      params,
      baselineCenterDelta,
      baselineMinZ: boxA.min[2],
      maxMateGapMm,
      measuredStepGapMm: raw.measuredStepGapMm,
      measuredOverlapMm: raw.measuredOverlapMm,
      note: raw.description || raw.note || '',
    });

    if (existingRuleIdx.has(rule.id)) {
      scene.constraints[existingRuleIdx.get(rule.id)] = rule;
    } else {
      existingRuleIdx.set(rule.id, scene.constraints.length);
      scene.constraints.push(rule);
    }
    importedCount++;
  }

  return {
    importedCount,
    skippedCount,
    totalCount: constraintsDoc.constraints.length,
  };
}

/**
 * Build the 31-component + 34-constraint Librem 5 scene directly from the split STEP manifest and constraint JSON.
 */
export function buildStepSplitScene(
  manifest,
  constraintsDoc,
  libremLayout = null,
  rearFieldRaw = null
) {
  const offset = manifest.workbenchOffsetMm || [0, 1.5, 7.2];
  const referencedParts = new Set();
  for (const r of constraintsDoc?.constraints || []) {
    if (r.source && r.sourcePart) referencedParts.add(`${r.source}::${r.sourcePart}`);
    if (r.target && r.targetPart) referencedParts.add(`${r.target}::${r.targetPart}`);
  }

  const cadById = new Map((libremLayout?.modules || []).map((m) => [m.id, m]));
  const templates = {};
  const modules = [];

  for (const comp of Object.values(manifest.components || {})) {
    const { localBoxes, partLocalBoxes } = buildComponentBoxes(comp, referencedParts);
    const color = COMP_COLORS[comp.id] || '#6ec6ff';
    const center = comp.centerWorkbenchMm || [0, 0, 7.5];
    const meshSpec = STEP_TO_CAD_MESH_MAP[comp.id];
    const cadTpl = meshSpec ? cadById.get(meshSpec.cadId) : null;
    const sources = (cadTpl?.sources || [])
      .filter((s) => s.mesh_pos && s.mesh_idx)
      .map((s) => ({ id: s.id, mesh_pos: s.mesh_pos, mesh_idx: s.mesh_idx }));
    const hasCadMesh = sources.length > 0;

    templates[comp.id] = {
      id: comp.id,
      title: comp.title,
      color,
      category: comp.category,
      dims_mm: comp.dimsMm ? [...comp.dimsMm] : [10, 10, 2],
      cadSourceDims: cadTpl?.dims_mm ? [...cadTpl.dims_mm] : null,
      fitCadToDims: Boolean(meshSpec?.fitCadToDims),
      cadOffset: meshSpec?.cadOffset || [0, 0, 0],
      localBoxes,
      partLocalBoxes,
      datums: { origin: [0, 0, 0] },
      sources,
      hasCadMesh,
    };

    const isBattery = comp.id === 'battery_pack';
    modules.push(
      createModule({
        id: comp.id,
        templateId: comp.id,
        title: comp.title,
        color,
        category: comp.category,
        kind: 'rigid',
        pose: { x: center[0], y: center[1], z: center[2], yaw: 0 },
        locked: LOCKED_COMPONENTS.has(comp.id),
        localBoxes,
        partLocalBoxes,
        size: isBattery && comp.dimsMm ? [...comp.dimsMm] : null,
        minSize: isBattery ? [28, 32, 4] : null,
        maxSize: isBattery ? [66, 100, 12] : null,
        fillConfig: isBattery
          ? {
              mode: 'max_box',
              zMin: 1.0,
              zMax: 11.7,
              clearanceMm: 0.5,
              rearClearanceMm: 0.11,
              minFeatureMm: 8,
              gridStepMm: 1.0,
              minWidthMm: 28,
              minLengthMm: 32,
              maxWidthMm: 66,
              maxLengthMm: 100,
              maxBoxes: 8,
              priority: 2,
            }
          : null,
        datums: { origin: [0, 0, 0] },
        hasCadMesh,
      })
    );
  }

  templates.custom_block = {
    id: 'custom_block',
    title: '自定义组合模组',
    color: '#58c4dd',
    dims_mm: [14, 14, 3],
    localBoxes: [
      { id: 'custom_block.box.01', role: 'body', min: [-7, -7, -1.5], max: [7, 7, 1.5] },
    ],
    datums: { origin: [0, 0, 0] },
    sources: [],
    hasCadMesh: false,
  };

  const scene = createScene({
    name: 'Librem 5 · STEP 31组件全约束模型',
    envelope: {
      outlineXY: libremLayout?.outline_xy || [],
      fitOutlineXY: libremLayout?.fit_outline_xy || libremLayout?.outline_xy || [],
      boundsXY: libremLayout?.id_bounds_xy || [-37.6, -76.5, 37.6, 76.5],
      zRange: [-0.2, 15.8],
      roofMesh: libremLayout?.roof_mesh_pos
        ? { pos: libremLayout.roof_mesh_pos, idx: libremLayout.roof_mesh_idx }
        : null,
    },
    templates,
    modules,
    constraints: [],
    settings: {
      globalMinGapMm: 0.18,
      rearClearanceMm: 0.11,
      exemptPairs: [],
      enforceEnvelopeOnRigid: false,
    },
  });

  if (constraintsDoc) {
    importConstraintsIntoScene(scene, constraintsDoc, offset);
  }

  // Exempt baseline surface-touching / soldered pairs (< globalMinGapMm in unaltered STEP)
  const minGap = scene.settings.globalMinGapMm ?? 0.18;
  for (let i = 0; i < scene.modules.length; i++) {
    for (let j = i + 1; j < scene.modules.length; j++) {
      const a = scene.modules[i];
      const b = scene.modules[j];
      if ((a.locked && b.locked) || isPairExempt(scene, a.id, b.id)) continue;
      if (moduleGap3D(a, b).gap < minGap - 1e-3) {
        scene.settings.exemptPairs.push([a.id, b.id]);
      }
    }
  }

  if (rearFieldRaw) {
    const decoded = decodeRearField(rearFieldRaw);
    recomputeAllFillModules(scene, decoded);
  }

  return scene;
}
