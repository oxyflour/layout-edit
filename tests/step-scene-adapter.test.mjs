import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { evaluateScene } from '../src/core/constraints.js';
import { decodeRearField, getModuleBounds } from '../src/core/geometry.js';
import { buildLibremScene } from '../src/core/librem-adapter.js';
import { cloneScene, deserializeScene, serializeScene } from '../src/core/model.js';
import { solveLayout } from '../src/core/solver.js';
import { buildStepSplitScene, importConstraintsIntoScene } from '../src/core/step-scene-adapter.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadData() {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'assets/data/assets.js'), 'utf8'), ctx);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'assets/data/rear-field.js'), 'utf8'), ctx);
  const confirmed = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'assets/data/confirmed-layout.json'), 'utf8')
  );
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'assets/data/librem5-step-manifest.json'), 'utf8')
  );
  const constraintsDoc = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'assets/data/librem5-constraints.json'), 'utf8')
  );
  return {
    libremLayout: ctx.window.LIBREM_LAYOUT,
    rearFieldRaw: ctx.window.PHONE_REAR_FIELD,
    confirmed,
    manifest,
    constraintsDoc,
  };
}

const { libremLayout, rearFieldRaw, confirmed, manifest, constraintsDoc } = loadData();
const rearField = decodeRearField(rearFieldRaw);

test('1. buildStepSplitScene creates all 31 components across 5 categories within normalized workbench Z', () => {
  const scene = buildStepSplitScene(manifest, constraintsDoc, libremLayout, rearFieldRaw);
  assert.equal(scene.modules.length, 31);
  assert.equal(scene.constraints.length, 34);

  const cats = new Set(scene.modules.map((m) => m.category));
  assert.equal(cats.size, 5);

  for (const m of scene.modules) {
    const b = getModuleBounds(m);
    assert.ok(b.min[2] >= -0.2 && b.max[2] <= 15.8, `${m.id} Z out of range: [${b.min[2]}, ${b.max[2]}]`);
  }
});

test('2. Initial STEP split scene evaluates to 0 hard violations and emits 3D dimension metadata', () => {
  const scene = buildStepSplitScene(manifest, constraintsDoc, libremLayout, rearFieldRaw);
  const res = evaluateScene(scene, rearField);
  assert.equal(
    res.hardViolations,
    0,
    `Expected 0 hard violations on initial STEP scene, got: ${JSON.stringify(res.violations)}`
  );
  const pcbZ = res.constraintResults.find((r) => r.id === 'G4-main-pcb-z-stack');
  assert.ok(pcbZ && Array.isArray(pcbZ.points) && pcbZ.points.length === 2, 'mount_z must emit 3D Z points');
  assert.ok(pcbZ.dimValueText && pcbZ.dimSpecText, 'mount_z must emit dimension label text');

  const batGap = res.constraintResults.find((r) => r.id === 'G5-battery-north-pcb-gap');
  assert.ok(batGap && Array.isArray(batGap.points) && batGap.points.length === 2, 'min_gap must emit 3D points');
  assert.ok(batGap.dimValueText && batGap.dimSpecText, 'min_gap must emit dimension label text');
});

test('3. Perturbing front_camera and battery_pack triggers expected constraints and solveLayout repairs to 0 hard violations', () => {
  const scene = buildStepSplitScene(manifest, constraintsDoc, libremLayout, rearFieldRaw);
  scene.modules.find((m) => m.id === 'front_camera').pose.x += 12;
  scene.modules.find((m) => m.id === 'battery_pack').pose.y += 4;

  const bad = evaluateScene(cloneScene(scene), rearField);
  const triggeredIds = new Set(bad.violations.map((v) => v.ruleId).filter(Boolean));
  assert.ok(triggeredIds.has('G3-frontcam-display-bore'), 'Expected G3-frontcam-display-bore violation');
  assert.ok(triggeredIds.has('G4-frontcam-btb-reach'), 'Expected G4-frontcam-btb-reach violation');
  assert.ok(triggeredIds.has('G5-battery-north-pcb-gap'), 'Expected G5-battery-north-pcb-gap violation');

  const solved = solveLayout(scene, rearField);
  assert.equal(
    solved.evaluation.hardViolations,
    0,
    `Expected 0 hard violations after solveLayout, got: ${JSON.stringify(solved.evaluation.violations)}`
  );
  assert.ok(solved.totalDisplacementMm > 0);
});

test('4. importConstraintsIntoScene works on both 31-component STEP scene and 12-module CAD scene, and round-trips via JSON', () => {
  const stepScene = buildStepSplitScene(manifest, null, libremLayout, rearFieldRaw);
  const statStep = importConstraintsIntoScene(stepScene, constraintsDoc);
  assert.equal(statStep.importedCount, 34);
  assert.equal(statStep.skippedCount, 0);

  const json = serializeScene(stepScene);
  const restored = deserializeScene(json, stepScene);
  assert.equal(restored.modules.length, 31);
  assert.equal(restored.constraints.length, 34);
  assert.equal(evaluateScene(restored, rearField).hardViolations, 0);

  const cadScene = buildLibremScene(libremLayout, rearFieldRaw, confirmed);
  const statCad = importConstraintsIntoScene(cadScene, constraintsDoc);
  assert.ok(statCad.importedCount >= 5, `Expected compatible rules mapped into CAD scene, got ${statCad.importedCount}`);
});
