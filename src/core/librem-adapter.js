import { decodeRearField } from './geometry.js';
import { recomputeAllFillModules } from './free-space.js';
import { createConstraint, createModule, createScene } from './model.js';

/**
 * Convert Librem 5 raw assets (window.LIBREM_LAYOUT, window.PHONE_REAR_FIELD, confirmed-layout.json)
 * into a generic Phone Stackup Workbench scene + template catalog.
 */
export function buildLibremScene(libremLayout, rearFieldRaw = null, confirmedLayout = null) {
  const templates = {};

  for (const m of libremLayout.modules || []) {
    const localBoxes = (m.local_occupancy || []).map((occ, idx) => ({
      id: `${m.id}.box.${String(idx + 1).padStart(2, '0')}`,
      role: 'body',
      min: [occ[0], occ[1], occ[2]],
      max: [occ[3], occ[4], occ[5]],
    }));

    templates[m.id] = {
      id: m.id,
      title: m.title || m.id,
      color: m.color || '#6ec6ff',
      dims_mm: m.dims_mm ? [...m.dims_mm] : [10, 10, 2],
      localBoxes,
      datums: JSON.parse(JSON.stringify(m.datums || { origin: [0, 0, 0] })),
      sources: (m.sources || []).map((s) => ({
        id: s.id,
        mesh_pos: s.mesh_pos,
        mesh_idx: s.mesh_idx,
      })),
      hasCadMesh: Array.isArray(m.sources) && m.sources.length > 0,
    };
  }

  templates.custom_block = {
    id: 'custom_block',
    title: '自定义组合模组',
    color: '#58c4dd',
    dims_mm: [14, 14, 3],
    localBoxes: [
      {
        id: 'custom_block.box.01',
        role: 'body',
        min: [-7, -7, -1.5],
        max: [7, 7, 1.5],
      },
    ],
    datums: { origin: [0, 0, 0] },
    sources: [],
    hasCadMesh: false,
  };

  const modules = [];
  const confirmedList = confirmedLayout?.modules || [];

  for (const cm of confirmedList) {
    const tpl = templates[cm.id];
    if (!tpl) continue;

    const pose = {
      x: cm.pose?.x_mm ?? 0,
      y: cm.pose?.y_mm ?? 0,
      z: cm.pose?.z_mm ?? 5,
      yaw: cm.pose?.yaw_deg ?? 0,
    };

    if (cm.id === 'battery') {
      modules.push(
        createModule({
          id: cm.id,
          templateId: tpl.id,
          title: '定制电池（自动占满剩余空间）',
          color: tpl.color,
          kind: 'fill',
          pose,
          locked: false,
          localBoxes: tpl.localBoxes,
          size: [60, 52, 8],
          minSize: [28, 32, 4],
          maxSize: [66, 100, 9],
          fillConfig: {
            mode: 'max_box',
            zMin: 1.08,
            zMax: 9.08,
            clearanceMm: 0.3,
            rearClearanceMm: 0.11,
            minFeatureMm: 8,
            gridStepMm: 1.0,
            minWidthMm: 28,
            minLengthMm: 32,
            maxWidthMm: 66,
            maxLengthMm: 100,
            maxBoxes: 8,
            priority: 2,
          },
          datums: tpl.datums,
          hasCadMesh: tpl.hasCadMesh,
        })
      );
    } else if (cm.id === 'main') {
      modules.push(
        createModule({
          id: cm.id,
          templateId: tpl.id,
          title: '定制 PCB 主板（弹性尺寸）',
          color: tpl.color,
          kind: 'elastic',
          pose,
          locked: false,
          localBoxes: tpl.localBoxes,
          size: [60, 58, 1.2],
          minSize: [30, 30, 0.8],
          maxSize: [68, 90, 2.0],
          fillConfig: {
            mode: 'free_region',
            zMin: 4.8,
            zMax: 6.0,
            clearanceMm: 0.3,
            rearClearanceMm: 0.11,
            minFeatureMm: 8,
            gridStepMm: 1.0,
            minWidthMm: 20,
            minLengthMm: 20,
            maxWidthMm: 70,
            maxLengthMm: 130,
            maxBoxes: 8,
            priority: 1,
          },
          datums: tpl.datums,
          hasCadMesh: tpl.hasCadMesh,
        })
      );
    } else {
      modules.push(
        createModule({
          id: cm.id,
          templateId: tpl.id,
          title: tpl.title,
          color: tpl.color,
          kind: 'rigid',
          pose,
          locked: Boolean(cm.locked),
          localBoxes: tpl.localBoxes,
          datums: tpl.datums,
          hasCadMesh: tpl.hasCadMesh,
        })
      );
    }
  }

  const constraints = [
    createConstraint({
      id: 'rearcam-near-pcb',
      type: 'max_gap',
      a: 'rearcam',
      b: 'main',
      maxMm: 6.0,
      metric: 'box_gap',
      enabled: true,
      hard: true,
      note: '后摄靠近主板以缩短 FPC 排线',
    }),
    createConstraint({
      id: 'frontcam-earpiece-gap',
      type: 'min_gap',
      a: 'frontcam',
      b: 'earpiece',
      minMm: 5.0,
      enabled: true,
      hard: true,
      note: '前摄与听筒声腔安全隔离距离',
    }),
    createConstraint({
      id: 'sim-above-pcb',
      type: 'range_gap',
      a: 'sim',
      b: 'main',
      minMm: 0.3,
      maxMm: 3.0,
      metric: 'box_gap',
      enabled: true,
      hard: false,
      note: 'SIM 卡槽贴近主板上方区域',
    }),
  ];

  const scene = createScene({
    name: 'Librem 5 · 15mm 堆叠空间样例',
    envelope: {
      outlineXY: libremLayout.outline_xy || [],
      fitOutlineXY: libremLayout.fit_outline_xy || libremLayout.outline_xy || [],
      boundsXY: libremLayout.id_bounds_xy || [-37.5, -76.5, 37.5, 76.5],
      zRange: [0, 15.0],
      roofMesh: libremLayout.roof_mesh_pos
        ? { pos: libremLayout.roof_mesh_pos, idx: libremLayout.roof_mesh_idx }
        : null,
    },
    templates,
    modules,
    constraints,
    settings: {
      globalMinGapMm: 0.18,
      rearClearanceMm: 0.11,
      // Nominal box approximations intersect at stepped screen bores and the USB/speaker pocket
      exemptPairs: [
        ['screen', 'frontcam'],
        ['screen', 'als'],
        ['screen', 'earpiece'],
        ['screen', 'bottom'],
        ['bottom', 'speaker'],
      ],
      enforceEnvelopeOnRigid: true,
    },
  });

  if (rearFieldRaw) {
    const decoded = decodeRearField(rearFieldRaw);
    recomputeAllFillModules(scene, decoded);
  }

  return scene;
}
