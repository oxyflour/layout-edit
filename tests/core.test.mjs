import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { evaluateScene, projectDragPose } from '../src/core/constraints.js';
import { computeFillSpace } from '../src/core/free-space.js';
import {
  aabbGap3D,
  boxInsidePolygonXY,
  decodeRearField,
  moduleGap3D,
} from '../src/core/geometry.js';
import { buildLibremScene } from '../src/core/librem-adapter.js';
import {
  cloneScene,
  createConstraint,
  createModule,
  deserializeScene,
  serializeScene,
} from '../src/core/model.js';
import { solveLayout } from '../src/core/solver.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadAssets() {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'assets/data/assets.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'assets/data/rear-field.js'), 'utf8'), ctx);
  const confirmed = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'assets/data/confirmed-layout.json'), 'utf8')
  );
  return {
    libremLayout: ctx.window.LIBREM_LAYOUT,
    rearFieldRaw: ctx.window.PHONE_REAR_FIELD,
    confirmed,
  };
}

const { libremLayout, rearFieldRaw, confirmed } = loadAssets();
const rearField = decodeRearField(rearFieldRaw);
const baseScene = buildLibremScene(libremLayout, rearFieldRaw, confirmed);

test('1. Adapter loads all 12 Librem 5 templates and decodes rearField cleanly', () => {
  const expectedIds = [
    'screen',
    'main',
    'battery',
    'bottom',
    'wifi',
    'modem',
    'frontcam',
    'rearcam',
    'als',
    'earpiece',
    'speaker',
    'sim',
  ];
  for (const id of expectedIds) {
    const tpl = baseScene.templates[id];
    assert.ok(tpl, `Missing template ${id}`);
    assert.ok(tpl.localBoxes.length >= 1, `Template ${id} must have >=1 localBox`);
    assert.ok(tpl.hasCadMesh, `Template ${id} should have CAD mesh`);
  }
  assert.ok(baseScene.templates.custom_block, 'Missing custom_block template');

  const centerFloor = rearField.sampleFloorZ(0, 0);
  assert.ok(centerFloor > 0 && centerFloor < 3, `Unexpected rear center Z: ${centerFloor}`);

  const evalRes = evaluateScene(cloneScene(baseScene), rearField);
  assert.equal(evalRes.hardViolations, 0, `Expected 0 hard violations on base confirmed layout, got: ${JSON.stringify(evalRes.violations)}`);
});

test('2. aabbGap3D & moduleGap3D verify gaps, overlaps, yaw rotation, and keepout collision matrix', () => {
  const gapSep = aabbGap3D(
    { min: [0, 0, 0], max: [10, 10, 10] },
    { min: [13, 4, 0], max: [20, 14, 10] }
  );
  assert.equal(gapSep.overlapping, false);
  assert.ok(Math.abs(gapSep.gap - 3) < 1e-6);

  const gapOv = aabbGap3D(
    { min: [0, 0, 0], max: [10, 10, 10] },
    { min: [8, 2, 2], max: [18, 12, 8] }
  );
  assert.equal(gapOv.overlapping, true);
  assert.ok(Math.abs(gapOv.penetration - 2) < 1e-6);
  assert.ok(Math.abs(gapOv.gap + 2) < 1e-6);
  assert.equal(gapOv.mtvAxis, 0);

  // 90 deg rotation swaps X and Y extents
  const modA = createModule({
    id: 'a',
    pose: { x: 0, y: 0, z: 5, yaw: 90 },
    localBoxes: [{ id: 'a.body', role: 'body', min: [-10, -2, -1], max: [10, 2, 1] }],
  });
  const modB = createModule({
    id: 'b',
    pose: { x: 4, y: 0, z: 5, yaw: 0 },
    localBoxes: [{ id: 'b.body', role: 'body', min: [-1, -1, -1], max: [1, 1, 1] }],
  });
  const rotGap = moduleGap3D(modA, modB);
  assert.equal(rotGap.overlapping, false);
  assert.ok(Math.abs(rotGap.gap - 1) < 1e-6, `Expected 1mm gap after 90° yaw, got ${rotGap.gap}`);

  // Keepout vs Keepout should NOT collide, whereas Keepout vs Body DOES collide
  const modK1 = createModule({
    id: 'k1',
    pose: { x: 0, y: 0, z: 5, yaw: 0 },
    localBoxes: [
      { id: 'k1.body', role: 'body', min: [-2, -2, -1], max: [2, 2, 1] },
      { id: 'k1.ko', role: 'keepout', min: [-6, -6, -1], max: [6, 6, 1] },
    ],
  });
  const modK2 = createModule({
    id: 'k2',
    pose: { x: 8, y: 0, z: 5, yaw: 0 },
    localBoxes: [
      { id: 'k2.body', role: 'body', min: [-1, -1, -1], max: [1, 1, 1] },
      { id: 'k2.ko', role: 'keepout', min: [-4, -4, -1], max: [4, 4, 1] },
    ],
  });
  const keepGap = moduleGap3D(modK1, modK2);
  // k1.ko extends to x=6, k2.body starts at x=7 -> gap 1mm (k2.ko overlaps k1.ko at [4..6] but keepout-keepout is allowed)
  assert.equal(keepGap.overlapping, false);
  assert.ok(Math.abs(keepGap.gap - 1) < 1e-6);
});

test('3. computeFillSpace in max_box & free_region produces valid non-overlapping fill boxes', () => {
  const sMax = cloneScene(baseScene);
  const batMax = sMax.modules.find((m) => m.id === 'battery');
  batMax.fillConfig.mode = 'max_box';
  const resMax = computeFillSpace(sMax, batMax, rearField);

  assert.equal(resMax.feasible, true);
  assert.equal(resMax.boxes.length, 1);
  assert.ok(resMax.areaMm2 > 2000, `Expected >2000mm2 battery, got ${resMax.areaMm2}`);
  for (const b of resMax.boxes) {
    assert.ok(boxInsidePolygonXY(b, sMax.envelope.fitOutlineXY), 'Fill box must be inside fitOutlineXY');
    assert.ok(rearField.boxRearClearance(b) >= batMax.fillConfig.rearClearanceMm - 1e-3);
    for (const other of sMax.modules) {
      if (other.id === 'battery' || !other.visible) continue;
      const g = moduleGap3D({ ...batMax, computedBoxes: resMax.boxes }, other);
      assert.ok(!g.overlapping, `Fill box overlapped ${other.id} (gap=${g.gap})`);
    }
  }

  // Test free_region (L-shaped PCB / multi-box fill) when an obstacle sits on one side
  const sFree = cloneScene(baseScene);
  const pcb = sFree.modules.find((m) => m.id === 'main');
  pcb.kind = 'fill';
  pcb.fillConfig.mode = 'free_region';
  const resFree = computeFillSpace(sFree, pcb, rearField);
  assert.equal(resFree.feasible, true);
  assert.ok(resFree.boxes.length >= 1 && resFree.boxes.length <= pcb.fillConfig.maxBoxes);
  for (const b of resFree.boxes) {
    assert.ok(boxInsidePolygonXY(b, sFree.envelope.fitOutlineXY));
    for (const other of sFree.modules) {
      if (other.id === 'main' || other.id === 'battery' || !other.visible) continue;
      const g = moduleGap3D({ ...pcb, computedBoxes: resFree.boxes }, other);
      assert.ok(!g.overlapping, `Free-region PCB overlapped ${other.id} (gap=${g.gap})`);
    }
  }
});

test('4. projectDragPose with enforceHard stops cleanly at min_gap and slides along perpendicular axis', () => {
  const s = cloneScene(baseScene);
  // Isolate a clean test pair inside the envelope
  s.modules = [
    createModule({
      id: 'anchor',
      pose: { x: 0, y: 0, z: 7, yaw: 0 },
      locked: true,
      localBoxes: [{ id: 'a.1', role: 'body', min: [-5, -5, -1], max: [5, 5, 1] }],
    }),
    createModule({
      id: 'mover',
      pose: { x: 15, y: 0, z: 7, yaw: 0 },
      locked: false,
      localBoxes: [{ id: 'm.1', role: 'body', min: [-3, -3, -1], max: [3, 3, 1] }],
    }),
  ];
  s.constraints = [
    createConstraint({ id: 'keep-2mm', type: 'min_gap', a: 'anchor', b: 'mover', minMm: 2.0, hard: true }),
  ];

  // Try dragging mover into anchor's min_gap=2mm forbidden zone at (0, 8)
  const proj = projectDragPose(s, 'mover', { x: 0, y: 8, z: 7, yaw: 0 }, rearField, {
    enforceHard: true,
  });
  assert.equal(proj.blocked, true);

  const mover = s.modules[1];
  mover.pose = proj.pose;
  const gap = moduleGap3D(s.modules[0], mover);
  assert.ok(gap.gap >= 2.0 - 0.02, `Mover penetrated min_gap! gap=${gap.gap}`);
  assert.ok(mover.pose.y > 5, `Expected mover to slide along Y axis, got y=${mover.pose.y}`);
});

test('5. solveLayout resolves an artificially collided + max-gap-violated layout to 0 hard violations', () => {
  const s = cloneScene(baseScene);
  const wifi = createModule({
    id: 'wifi',
    templateId: 'wifi',
    pose: { x: 12.7, y: 63.0, z: 5.4, yaw: 0 }, // Deliberately collided right on top of rearcam & main!
    localBoxes: s.templates.wifi.localBoxes,
  });
  const rearcam = s.modules.find((m) => m.id === 'rearcam');
  rearcam.pose.x = -20;
  rearcam.pose.y = -20; // Violates rearcam-near-pcb max_gap <= 6mm and collides with battery/sim!
  s.modules.push(wifi);

  const before = evaluateScene(cloneScene(s), rearField);
  assert.ok(before.hardViolations > 0, 'Pre-solve scene should have hard violations');

  const solved = solveLayout(s, rearField);
  assert.equal(
    solved.evaluation.hardViolations,
    0,
    `Expected 0 hard violations after solve, remaining: ${JSON.stringify(solved.evaluation.violations)}`
  );
  assert.ok(Number.isFinite(solved.totalDisplacementMm) && solved.totalDisplacementMm > 0);
});

test('6. serializeScene / deserializeScene round-trips cleanly', () => {
  const json = serializeScene(baseScene);
  const restored = deserializeScene(json, baseScene);
  assert.equal(restored.modules.length, baseScene.modules.length);
  assert.equal(restored.constraints.length, baseScene.constraints.length);
  assert.deepEqual(
    restored.modules.map((m) => ({ id: m.id, kind: m.kind, pose: m.pose })),
    baseScene.modules.map((m) => ({ id: m.id, kind: m.kind, pose: m.pose }))
  );
  assert.ok(restored.templates.screen.sources.length > 0, 'Restored scene retains static CAD template meshes');
});
