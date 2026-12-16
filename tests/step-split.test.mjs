import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'assets/data/librem5-step-manifest.json');
const CONSTRAINTS_PATH = path.join(ROOT, 'assets/data/librem5-constraints.json');

/**
 * Validate ISO-10303-21 header/footer, MANIFOLD_SOLID_BREP count, and zero dangling #id references.
 */
function validateStepFile(filePath) {
  const txt = fs.readFileSync(filePath, 'utf8');
  assert.ok(txt.startsWith('ISO-10303-21;'), `${filePath} must start with ISO-10303-21;`);
  assert.ok(txt.trimEnd().endsWith('END-ISO-10303-21;'), `${filePath} must end with END-ISO-10303-21;`);

  const dataIdx = txt.indexOf('DATA;');
  assert.ok(dataIdx > 0, `${filePath} missing DATA;`);
  const dataSection = txt.slice(dataIdx + 5);

  const defined = new Set();
  const referenced = new Set();
  let brepCount = 0;

  for (const m of dataSection.matchAll(/^#(\d+)\s*=/gm)) {
    defined.add(Number(m[1]));
  }
  for (const m of dataSection.matchAll(/=\s*(?:MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS)\s*\(/g)) {
    brepCount++;
  }
  // Check references on right-hand side of '='
  const lines = dataSection.split(/\r?\n/);
  for (const line of lines) {
    const eq = line.indexOf('=');
    const rhs = eq >= 0 ? line.slice(eq + 1) : line;
    for (const m of rhs.matchAll(/#(\d+)/g)) {
      referenced.add(Number(m[1]));
    }
  }

  const dangling = [];
  for (const r of referenced) {
    if (!defined.has(r)) dangling.push(r);
  }
  assert.equal(
    dangling.length,
    0,
    `${filePath} has ${dangling.length} dangling #id references: ${dangling.slice(0, 10).join(', ')}`
  );

  return { definedCount: defined.size, brepCount };
}

test('1. Manifest accounts for 100% of leaf solids across all 5 categories without duplicates', () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  assert.equal(manifest.categories.length, 5);
  assert.equal(manifest.totalLeafSolids, 1446);

  const catSum = manifest.categories.reduce((acc, c) => acc + c.solidCount, 0);
  assert.equal(catSum, manifest.totalLeafSolids);

  const seenPd = new Set();
  let compSum = 0;
  for (const comp of Object.values(manifest.components)) {
    compSum += comp.partCount;
    for (const p of comp.parts) {
      assert.ok(!seenPd.has(p.pdId), `Duplicate pdId ${p.pdId} (${p.name})`);
      seenPd.add(p.pdId);
    }
  }
  assert.equal(compSum, manifest.totalLeafSolids);
});

test('2. All 5 category STEP files and all sub-component STEP files are valid with 0 dangling references', () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  for (const cat of manifest.categories) {
    const abs = path.join(ROOT, cat.stepFile);
    assert.ok(fs.existsSync(abs), `Missing category STEP: ${cat.stepFile}`);
    const res = validateStepFile(abs);
    assert.equal(
      res.brepCount,
      cat.solidCount,
      `${cat.stepFile} MANIFOLD_SOLID_BREP count ${res.brepCount} != expected ${cat.solidCount}`
    );
  }

  for (const comp of Object.values(manifest.components)) {
    const abs = path.join(ROOT, comp.stepFile);
    assert.ok(fs.existsSync(abs), `Missing component STEP: ${comp.stepFile}`);
    const res = validateStepFile(abs);
    assert.equal(
      res.brepCount,
      comp.partCount,
      `${comp.stepFile} MANIFOLD_SOLID_BREP count ${res.brepCount} != expected ${comp.partCount}`
    );
  }
});

test('3. Constraints model covers all 5 categories, valid component IDs, and finite measured geometry', () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const model = JSON.parse(fs.readFileSync(CONSTRAINTS_PATH, 'utf8'));

  assert.ok(model.constraints.length >= 30);
  const touchedCategories = new Set();

  for (const c of model.constraints) {
    assert.ok(manifest.components[c.source], `Unknown source component: ${c.source}`);
    assert.ok(manifest.components[c.target], `Unknown target component: ${c.target}`);
    touchedCategories.add(manifest.components[c.source].category);
    touchedCategories.add(manifest.components[c.target].category);
    assert.ok(Number.isFinite(c.measuredStepGapMm), `Non-finite gap on ${c.id}`);
    assert.ok(Number.isFinite(c.measuredOverlapMm), `Non-finite overlap on ${c.id}`);
  }

  assert.equal(touchedCategories.size, 5, 'Constraints must cover all 5 categories');
});
