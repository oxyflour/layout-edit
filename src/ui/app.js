import { evaluateScene, projectDragPose } from '../core/constraints.js';
import { recomputeAllFillModules } from '../core/free-space.js';
import { decodeRearField } from '../core/geometry.js';
import { buildLibremScene } from '../core/librem-adapter.js';
import {
  cloneScene,
  createConstraint,
  createModule,
  deserializeScene,
  nextInstanceId,
  serializeScene,
} from '../core/model.js';
import { solveLayout } from '../core/solver.js';
import { buildStepSplitScene, importConstraintsIntoScene } from '../core/step-scene-adapter.js';
import { StackupViewport } from './viewport.js';

const STORAGE_KEY = 'phone.stackup.workbench.v1';
const CATEGORY_LABELS = [
  ['all', '全部'],
  ['01-modules', '模组'],
  ['02-pcb', 'PCB'],
  ['03-midframe', '中框'],
  ['04-battery', '电池'],
  ['05-custom-parts', '定制件'],
];

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function boot() {
  const libremLayout = window.LIBREM_LAYOUT;
  const rearFieldRaw = window.PHONE_REAR_FIELD;
  const rearField = decodeRearField(rearFieldRaw);

  const [confirmedLayout, stepManifest, stepConstraints] = await Promise.all([
    fetch('assets/data/confirmed-layout.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('assets/data/librem5-step-manifest.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('assets/data/librem5-constraints.json').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  const cadBaseScene = buildLibremScene(libremLayout, rearFieldRaw, confirmedLayout);
  const stepBaseScene =
    stepManifest && stepConstraints
      ? buildStepSplitScene(stepManifest, stepConstraints, libremLayout, rearFieldRaw)
      : null;

  let activePreset = 'librem5_cad';
  let baseScene = cadBaseScene;
  let scene = cloneScene(baseScene);

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      const looksLikeStep =
        Array.isArray(parsed?.modules) && parsed.modules.some((m) => m.id === 'midframe_al_6063');
      if (looksLikeStep && stepBaseScene) {
        activePreset = 'librem5_step';
        baseScene = stepBaseScene;
      }
      scene = deserializeScene(parsed, baseScene);
      recomputeAllFillModules(scene, rearField);
    }
  } catch {
    scene = cloneScene(baseScene);
  }

  let categoryFilter = 'all';
  let constraintGroupFilter = 'all';
  let filterSelectedRules = false;
  let selectedId =
    scene.modules.find((m) => m.id === 'battery' || m.id === 'battery_pack')?.id ||
    scene.modules[0]?.id ||
    null;
  let enforceHardDrag = true;
  let evalData = evaluateScene(scene, rearField, { recomputeFill: true });

  const undoStack = [];
  const redoStack = [];
  let dragBeforeSnapshot = null;

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $('hud-toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, serializeScene(scene));
    } catch {}
  }

  function pushUndo(snapshot = null) {
    undoStack.push(snapshot || cloneScene(scene));
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
    updateUndoButtons();
  }

  function updateUndoButtons() {
    $('btn-undo').disabled = undoStack.length === 0;
    $('btn-redo').disabled = redoStack.length === 0;
  }

  function renderCategoryFilter() {
    const bar = $('category-filter');
    const hasCats = scene.modules.some((m) => Boolean(m.category));
    bar.hidden = !hasCats;
    if (!hasCats) return;

    bar.innerHTML = '';
    for (const [catId, label] of CATEGORY_LABELS) {
      const btn = document.createElement('button');
      btn.className = `filter-pill${categoryFilter === catId ? ' active' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => {
        categoryFilter = catId;
        renderCategoryFilter();
        renderInstances();
      });
      bar.appendChild(btn);
    }

    if (categoryFilter !== 'all') {
      const catMods = scene.modules.filter((m) => m.category === categoryFilter);
      const anyVisible = catMods.some((m) => m.visible);
      const visBtn = document.createElement('button');
      visBtn.className = 'filter-pill';
      visBtn.title = '切换当前分类全部显示/隐藏';
      visBtn.textContent = anyVisible ? '隐藏此类' : '显示此类';
      visBtn.addEventListener('click', () => {
        pushUndo();
        for (const m of catMods) m.visible = !anyVisible;
        refreshAll({ recomputeFill: true });
      });
      bar.appendChild(visBtn);
    }
  }

  function refreshAll({ recomputeFill = true, skipInspector = false } = {}) {
    evalData = evaluateScene(scene, rearField, { recomputeFill });
    viewport.updateState(scene, evalData, selectedId);
    renderKPIs();
    renderCategoryFilter();
    renderInstances();
    renderConstraints();
    renderViolations();
    if (!skipInspector) renderInspector();
    persist();
  }

  // Initialize Viewport
  const viewport = new StackupViewport($('viewport'), $('overlay-labels'), {
    onSelect: (modId) => {
      selectedId = modId;
      viewport.updateState(scene, evalData, selectedId);
      renderInstances();
      renderConstraints();
      renderInspector();
    },
    onDragStart: () => {
      dragBeforeSnapshot = cloneScene(scene);
    },
    onDragMove: (modId, targetPose) => {
      const mod = scene.modules.find((m) => m.id === modId);
      if (!mod) return;
      const proj = projectDragPose(scene, modId, targetPose, rearField, {
        enforceHard: enforceHardDrag,
      });
      mod.pose.x = Math.round(proj.pose.x * 1000) / 1000;
      mod.pose.y = Math.round(proj.pose.y * 1000) / 1000;
      mod.pose.z = Math.round(proj.pose.z * 1000) / 1000;
      refreshAll({ recomputeFill: true, skipInspector: false });
    },
    onDragEnd: (_modId, moved) => {
      if (moved && dragBeforeSnapshot) {
        pushUndo(dragBeforeSnapshot);
      }
      dragBeforeSnapshot = null;
    },
  });

  function renderTemplates() {
    const listEl = $('template-list');
    listEl.innerHTML = '';
    for (const tpl of Object.values(scene.templates)) {
      if (tpl.id === 'custom_block') continue;
      const card = document.createElement('div');
      card.className = 'tpl-card';
      card.title = `点击添加 ${tpl.title} 实例`;
      const dims = tpl.dims_mm || [10, 10, 2];
      card.innerHTML = `
        <div class="tpl-top">
          <span class="color-dot" style="background:${esc(tpl.color)}"></span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(tpl.id)}</span>
        </div>
        <div class="tpl-dim">${dims[0].toFixed(1)}×${dims[1].toFixed(1)}×${dims[2].toFixed(1)} mm</div>
      `;
      card.addEventListener('click', () => spawnModuleFromTemplate(tpl.id));
      listEl.appendChild(card);
    }
  }

  function spawnModuleFromTemplate(templateId) {
    const tpl = scene.templates[templateId];
    if (!tpl) return;
    pushUndo();
    const id = nextInstanceId(scene, tpl.id);
    const mod = createModule({
      id,
      templateId: tpl.id,
      title: tpl.title,
      color: tpl.color,
      kind: 'rigid',
      pose: { x: 0, y: 0, z: 7.5, yaw: 0 },
      locked: false,
      localBoxes: tpl.localBoxes,
      datums: tpl.datums,
      hasCadMesh: tpl.hasCadMesh,
    });
    scene.modules.push(mod);
    selectedId = id;
    refreshAll({ recomputeFill: true });
    showToast(`已添加模组实例: ${id}`);
  }

  function renderInstances() {
    const listEl = $('instance-list');
    const filtered =
      categoryFilter === 'all'
        ? scene.modules
        : scene.modules.filter((m) => m.category === categoryFilter);
    $('instance-count').textContent =
      categoryFilter === 'all'
        ? String(scene.modules.length)
        : `${filtered.length}/${scene.modules.length}`;
    const collidingSet = new Set(evalData.collidingModuleIds || []);
    listEl.innerHTML = '';

    for (const m of filtered) {
      const row = document.createElement('div');
      row.className = 'inst-row';
      if (m.id === selectedId) row.classList.add('selected');
      if (collidingSet.has(m.id)) row.classList.add('colliding');

      const kindLabel = m.kind === 'fill' ? '填充' : m.kind === 'elastic' ? '弹性' : '刚体';
      const boxCount = m.kind === 'fill' ? m.computedBoxes?.length || 0 : m.localBoxes.length;

      row.innerHTML = `
        <span class="color-dot" style="background:${esc(m.color)}"></span>
        <div class="inst-info">
          <div class="inst-name">${esc(m.id)} <span class="kind-pill ${esc(m.kind)}">${kindLabel}</span></div>
          <div class="inst-sub">(${m.pose.x.toFixed(1)}, ${m.pose.y.toFixed(1)}, ${m.pose.z.toFixed(1)}) · ${boxCount}盒</div>
        </div>
        <button class="icon-btn ${m.visible ? '' : 'active'}" data-act="vis" title="显示/隐藏">${m.visible ? '👁' : '🚫'}</button>
        <button class="icon-btn ${m.locked ? 'active' : ''}" data-act="lock" title="锁定/解锁">${m.locked ? '🔒' : '🔓'}</button>
        <button class="icon-btn" data-act="del" title="删除实例">✕</button>
      `;

      row.addEventListener('click', (e) => {
        const act = e.target?.dataset?.act;
        if (act === 'vis') {
          e.stopPropagation();
          pushUndo();
          m.visible = !m.visible;
          refreshAll({ recomputeFill: true });
          return;
        }
        if (act === 'lock') {
          e.stopPropagation();
          pushUndo();
          m.locked = !m.locked;
          refreshAll({ recomputeFill: false });
          return;
        }
        if (act === 'del') {
          e.stopPropagation();
          pushUndo();
          scene.modules = scene.modules.filter((x) => x.id !== m.id);
          scene.constraints = scene.constraints.filter(
            (c) => c.a !== m.id && c.b !== m.id && c.target !== m.id && c.refModule !== m.id
          );
          if (selectedId === m.id) selectedId = scene.modules[0]?.id || null;
          refreshAll({ recomputeFill: true });
          return;
        }
        selectedId = m.id;
        viewport.updateState(scene, evalData, selectedId);
        renderInstances();
        renderConstraints();
        renderInspector();
      });

      listEl.appendChild(row);
    }
  }

  function renderKPIs() {
    const kpiStatus = $('kpi-status');
    const violText = $('kpi-violations');
    if (evalData.hardViolations === 0 && evalData.softViolations === 0) {
      kpiStatus.className = 'kpi-card ok';
      violText.textContent = '0 冲突 · 合法';
    } else {
      kpiStatus.className = 'kpi-card err';
      violText.textContent = `${evalData.hardViolations} 硬冲突 / ${evalData.softViolations} 软警告`;
    }

    const fill0 = evalData.fillSummaries?.[0];
    $('kpi-fill').textContent = fill0
      ? fill0.feasible
        ? `${fill0.areaMm2.toFixed(0)} mm² (${(fill0.volumeMm3 / 1000).toFixed(1)} cm³)`
        : '无可用空间'
      : '无填充模组';

    const pct =
      evalData.envelopeApproxVolumeMm3 > 0
        ? (evalData.totalModuleVolumeMm3 / evalData.envelopeApproxVolumeMm3) * 100
        : 0;
    $('kpi-utilization').textContent = `${pct.toFixed(1)}%`;
    $('kpi-mingap').textContent = `${(scene.settings?.globalMinGapMm ?? 0.18).toFixed(2)} mm`;
  }

  function renderInspector() {
    const body = $('inspector-body');
    const badge = $('selected-badge');
    const mod = scene.modules.find((m) => m.id === selectedId);

    if (!mod) {
      badge.textContent = '未选中';
      body.innerHTML = '<div class="empty-note">点击左侧实例或 3D 视图中的模组查看与编辑属性</div>';
      return;
    }

    badge.textContent = mod.id;

    let html = `
      <div class="form-grid" style="margin-bottom:6px">
        <div class="field">
          <label>模组类型 (Behavior)</label>
          <select id="insp-kind">
            <option value="rigid" ${mod.kind === 'rigid' ? 'selected' : ''}>刚体组合盒 (Rigid)</option>
            <option value="elastic" ${mod.kind === 'elastic' ? 'selected' : ''}>弹性尺寸 (Elastic)</option>
            <option value="fill" ${mod.kind === 'fill' ? 'selected' : ''}>自动占满剩余空间 (Fill)</option>
          </select>
        </div>
        <div class="field">
          <label>状态控制</label>
          <div style="display:flex;gap:4px">
            <button class="btn btn-xs" id="insp-rot90" style="flex:1">旋转 +90°</button>
            <button class="btn btn-xs ${mod.locked ? 'btn-toggle active' : ''}" id="insp-lock">${mod.locked ? '已锁定' : '未锁定'}</button>
          </div>
        </div>
      </div>

      <div class="form-grid-4">
        <div class="field"><label>X (mm)</label><input type="number" step="0.5" id="insp-x" value="${mod.pose.x.toFixed(2)}" ${mod.locked || mod.kind === 'fill' ? 'disabled' : ''}></div>
        <div class="field"><label>Y (mm)</label><input type="number" step="0.5" id="insp-y" value="${mod.pose.y.toFixed(2)}" ${mod.locked || mod.kind === 'fill' ? 'disabled' : ''}></div>
        <div class="field"><label>Z (mm)</label><input type="number" step="0.2" id="insp-z" value="${mod.pose.z.toFixed(2)}" ${mod.locked || mod.kind === 'fill' ? 'disabled' : ''}></div>
        <div class="field"><label>Yaw (°)</label><input type="number" step="90" id="insp-yaw" value="${mod.pose.yaw.toFixed(0)}" ${mod.locked || mod.kind === 'fill' ? 'disabled' : ''}></div>
      </div>
    `;

    if (mod.kind === 'elastic') {
      const sz = mod.size || [40, 40, 2];
      html += `
        <div class="section-sub">
          <div class="section-title"><span>弹性参数化尺寸 (mm)</span></div>
          <div class="form-grid-4">
            <div class="field"><label>宽 W</label><input type="number" step="1" id="insp-ew" value="${sz[0]}"></div>
            <div class="field"><label>长 D</label><input type="number" step="1" id="insp-ed" value="${sz[1]}"></div>
            <div class="field"><label>高 H</label><input type="number" step="0.2" id="insp-eh" value="${sz[2]}"></div>
            <div class="field"><label>面积</label><input type="text" disabled value="${(sz[0] * sz[1]).toFixed(0)}"></div>
          </div>
        </div>
      `;
    }

    if (mod.kind === 'fill') {
      const fc = mod.fillConfig || {
        mode: 'max_box',
        zMin: 1.16,
        zMax: 9.16,
        clearanceMm: 0.3,
        minFeatureMm: 8,
        priority: 2,
      };
      const fm = mod.fillMetrics || { areaMm2: 0, volumeMm3: 0, boxCount: 0, feasible: false };
      html += `
        <div class="section-sub">
          <div class="section-title">
            <span>剩余空间自动填充配置</span>
            <span class="badge ${fm.feasible ? 'ok' : 'err'}">${fm.boxCount} 块 · ${fm.areaMm2.toFixed(0)} mm²</span>
          </div>
          <div class="form-grid">
            <div class="field">
              <label>填充模式</label>
              <select id="insp-fmode">
                <option value="max_box" ${fc.mode === 'max_box' ? 'selected' : ''}>最大规则矩形 (电池)</option>
                <option value="free_region" ${fc.mode === 'free_region' ? 'selected' : ''}>异形多盒填充 (L型主板/异形电芯)</option>
              </select>
            </div>
            <div class="field">
              <label>避让净距 (mm)</label>
              <input type="number" step="0.1" min="0" id="insp-fclear" value="${fc.clearanceMm ?? 0.3}">
            </div>
            <div class="field"><label>Z 下界 (mm)</label><input type="number" step="0.2" id="insp-fzmin" value="${fc.zMin ?? 1.16}"></div>
            <div class="field"><label>Z 上界 (mm)</label><input type="number" step="0.2" id="insp-fzmax" value="${fc.zMax ?? 9.16}"></div>
            <div class="field"><label>最小特征宽 (mm)</label><input type="number" step="1" min="2" id="insp-fminfeat" value="${fc.minFeatureMm ?? 8}"></div>
            <div class="field"><label>优先级 (越小越先占)</label><input type="number" step="1" min="1" id="insp-fprio" value="${fc.priority ?? 1}"></div>
          </div>
        </div>
      `;
    } else {
      // Composite Box Editor for rigid / elastic modules
      html += `
        <div class="section-sub">
          <div class="section-title">
            <span>组合长方体定义 (${mod.localBoxes.length})</span>
            <div style="display:flex;gap:4px">
              <button class="btn btn-xs" id="insp-add-body">+ Body</button>
              <button class="btn btn-xs" id="insp-add-keepout">+ Keepout</button>
            </div>
          </div>
          <div class="box-editor-list" id="box-editor-list">
            ${mod.localBoxes
              .map(
                (b, i) => `
              <div class="box-row" data-idx="${i}">
                <div class="box-row-head">
                  <span style="font-family:var(--mono);font-size:10.5px">${esc(b.id)}</span>
                  <div style="display:flex;gap:4px;align-items:center">
                    <select class="box-role" data-idx="${i}" style="padding:1px 4px;font-size:10.5px">
                      <option value="body" ${b.role !== 'keepout' ? 'selected' : ''}>Body 实体</option>
                      <option value="keepout" ${b.role === 'keepout' ? 'selected' : ''}>Keepout 净空</option>
                    </select>
                    <button class="icon-btn box-del" data-idx="${i}" title="删除此子盒">✕</button>
                  </div>
                </div>
                <div class="box-coords">
                  <input type="number" step="0.5" class="box-val" data-idx="${i}" data-end="min" data-ax="0" value="${b.min[0].toFixed(2)}" title="min X">
                  <input type="number" step="0.5" class="box-val" data-idx="${i}" data-end="min" data-ax="1" value="${b.min[1].toFixed(2)}" title="min Y">
                  <input type="number" step="0.2" class="box-val" data-idx="${i}" data-end="min" data-ax="2" value="${b.min[2].toFixed(2)}" title="min Z">
                  <input type="number" step="0.5" class="box-val" data-idx="${i}" data-end="max" data-ax="0" value="${b.max[0].toFixed(2)}" title="max X">
                  <input type="number" step="0.5" class="box-val" data-idx="${i}" data-end="max" data-ax="1" value="${b.max[1].toFixed(2)}" title="max Y">
                  <input type="number" step="0.2" class="box-val" data-idx="${i}" data-end="max" data-ax="2" value="${b.max[2].toFixed(2)}" title="max Z">
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      `;
    }

    body.innerHTML = html;

    // Bind inspector events
    $('insp-kind').addEventListener('change', (e) => {
      pushUndo();
      mod.kind = e.target.value;
      if (mod.kind === 'elastic' && !mod.size) {
        const b = mod.localBoxes[0];
        mod.size = b
          ? [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
          : [20, 20, 2];
        mod.minSize = [8, 8, 0.8];
        mod.maxSize = [70, 120, 12];
      }
      if (mod.kind === 'fill' && !mod.fillConfig) {
        mod.fillConfig = {
          mode: 'free_region',
          zMin: Math.max(0.5, mod.pose.z - 2),
          zMax: Math.min(14.5, mod.pose.z + 2),
          clearanceMm: 0.35,
          rearClearanceMm: 0.15,
          minFeatureMm: 6,
          gridStepMm: 1.0,
          minWidthMm: 10,
          minLengthMm: 10,
          maxWidthMm: 70,
          maxLengthMm: 140,
          maxBoxes: 8,
          priority: 3,
        };
      }
      refreshAll({ recomputeFill: true });
    });

    $('insp-rot90').addEventListener('click', () => {
      if (mod.locked || mod.kind === 'fill') return;
      pushUndo();
      mod.pose.yaw = (mod.pose.yaw + 90) % 360;
      refreshAll({ recomputeFill: true });
    });

    $('insp-lock').addEventListener('click', () => {
      pushUndo();
      mod.locked = !mod.locked;
      refreshAll({ recomputeFill: false });
    });

    for (const axis of ['x', 'y', 'z', 'yaw']) {
      $('insp-' + axis).addEventListener('change', (e) => {
        const val = Number(e.target.value);
        if (!Number.isFinite(val)) return;
        pushUndo();
        mod.pose[axis] = val;
        refreshAll({ recomputeFill: true });
      });
    }

    if (mod.kind === 'elastic') {
      const bindElastic = (id, idx) => {
        $(id)?.addEventListener('change', (e) => {
          const val = Math.max(1, Number(e.target.value) || 1);
          pushUndo();
          mod.size[idx] = val;
          refreshAll({ recomputeFill: true });
        });
      };
      bindElastic('insp-ew', 0);
      bindElastic('insp-ed', 1);
      bindElastic('insp-eh', 2);
    }

    if (mod.kind === 'fill') {
      $('insp-fmode')?.addEventListener('change', (e) => {
        pushUndo();
        mod.fillConfig.mode = e.target.value;
        refreshAll({ recomputeFill: true });
      });
      const bindFillNum = (id, key, minVal) => {
        $(id)?.addEventListener('change', (e) => {
          const v = Number(e.target.value);
          if (!Number.isFinite(v)) return;
          pushUndo();
          mod.fillConfig[key] = Math.max(minVal, v);
          refreshAll({ recomputeFill: true });
        });
      };
      bindFillNum('insp-fclear', 'clearanceMm', 0);
      bindFillNum('insp-fzmin', 'zMin', 0.2);
      bindFillNum('insp-fzmax', 'zMax', 0.5);
      bindFillNum('insp-fminfeat', 'minFeatureMm', 2);
      bindFillNum('insp-fprio', 'priority', 1);
    } else {
      $('insp-add-body')?.addEventListener('click', () => {
        pushUndo();
        mod.boxesEdited = true;
        mod.localBoxes.push({
          id: `${mod.id}.box.${String(mod.localBoxes.length + 1).padStart(2, '0')}`,
          role: 'body',
          min: [-5, -5, -1],
          max: [5, 5, 1],
        });
        refreshAll({ recomputeFill: true });
      });
      $('insp-add-keepout')?.addEventListener('click', () => {
        pushUndo();
        mod.boxesEdited = true;
        mod.localBoxes.push({
          id: `${mod.id}.keepout.${String(mod.localBoxes.length + 1).padStart(2, '0')}`,
          role: 'keepout',
          min: [-6, -6, -1.5],
          max: [6, 6, 1.5],
        });
        refreshAll({ recomputeFill: true });
      });
      body.querySelectorAll('.box-role').forEach((sel) => {
        sel.addEventListener('change', (e) => {
          const i = Number(e.target.dataset.idx);
          pushUndo();
          mod.boxesEdited = true;
          mod.localBoxes[i].role = e.target.value;
          refreshAll({ recomputeFill: true });
        });
      });
      body.querySelectorAll('.box-del').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          const i = Number(e.target.dataset.idx);
          if (mod.localBoxes.length <= 1) {
            showToast('至少保留 1 个子长方体');
            return;
          }
          pushUndo();
          mod.boxesEdited = true;
          mod.localBoxes.splice(i, 1);
          refreshAll({ recomputeFill: true });
        });
      });
      body.querySelectorAll('.box-val').forEach((inp) => {
        inp.addEventListener('change', (e) => {
          const i = Number(e.target.dataset.idx);
          const end = e.target.dataset.end;
          const ax = Number(e.target.dataset.ax);
          const v = Number(e.target.value);
          if (!Number.isFinite(v)) return;
          pushUndo();
          mod.boxesEdited = true;
          mod.localBoxes[i][end][ax] = v;
          if (mod.localBoxes[i].min[ax] > mod.localBoxes[i].max[ax]) {
            const tmp = mod.localBoxes[i].min[ax];
            mod.localBoxes[i].min[ax] = mod.localBoxes[i].max[ax];
            mod.localBoxes[i].max[ax] = tmp;
          }
          refreshAll({ recomputeFill: true });
        });
      });
    }
  }

  function renderAddRuleForm() {
    const form = $('add-rule-form');
    const modOpts = scene.modules
      .map((m) => `<option value="${esc(m.id)}">${esc(m.id)}</option>`)
      .join('');
    form.innerHTML = `
      <div class="form-grid">
        <div class="field">
          <label>约束类型</label>
          <select id="nr-type">
            <option value="min_gap">最小间距 (min_gap)</option>
            <option value="max_gap">最大间距 (max_gap)</option>
            <option value="range_gap">区间间距 (range_gap)</option>
            <option value="align">轴对齐 (align)</option>
            <option value="mount_z">Z 贴合挂载 (mount_z)</option>
          </select>
        </div>
        <div class="field">
          <label>强度</label>
          <select id="nr-hard">
            <option value="true">硬约束 (Hard)</option>
            <option value="false">软约束 (Soft)</option>
          </select>
        </div>
        <div class="field"><label>模组 A / 目标</label><select id="nr-a">${modOpts}</select></div>
        <div class="field"><label>模组 B / 参考</label><select id="nr-b">${modOpts}</select></div>
      </div>
      <div id="nr-extra" class="form-grid"></div>
      <div style="display:flex;gap:6px;justify-content:flex-end">
        <button class="btn btn-xs" id="nr-cancel">取消</button>
        <button class="btn btn-xs btn-primary" id="nr-submit">添加约束</button>
      </div>
    `;

    const selB = $('nr-b');
    if (selB.options.length > 1) selB.selectedIndex = 1;

    function updateExtra() {
      const t = $('nr-type').value;
      const ex = $('nr-extra');
      if (t === 'min_gap') {
        ex.innerHTML = `<div class="field"><label>最小间距 (mm)</label><input type="number" step="0.2" id="nr-min" value="2.0"></div>`;
      } else if (t === 'max_gap') {
        ex.innerHTML = `
          <div class="field"><label>最大距离 (mm)</label><input type="number" step="0.5" id="nr-max" value="8.0"></div>
          <div class="field"><label>度量方式</label><select id="nr-metric"><option value="box_gap">包络净距</option><option value="datum_distance">基准点距离</option></select></div>
        `;
      } else if (t === 'range_gap') {
        ex.innerHTML = `
          <div class="field"><label>最小间距 (mm)</label><input type="number" step="0.2" id="nr-min" value="0.5"></div>
          <div class="field"><label>最大距离 (mm)</label><input type="number" step="0.5" id="nr-max" value="5.0"></div>
        `;
      } else if (t === 'align') {
        ex.innerHTML = `
          <div class="field"><label>对齐轴</label><select id="nr-axis"><option value="x">X 轴</option><option value="y">Y 轴</option><option value="z">Z 轴</option></select></div>
          <div class="field"><label>锚点</label><select id="nr-anchor"><option value="center">中心</option><option value="min">最小边</option><option value="max">最大边</option></select></div>
        `;
      } else if (t === 'mount_z') {
        ex.innerHTML = `
          <div class="field"><label>挂载模式</label><select id="nr-mode"><option value="above_module">叠放在 B 上方</option><option value="below_module">贴附在 B 下方</option><option value="rear_cover">贴紧后壳内表面</option></select></div>
          <div class="field"><label>间隙偏移 (mm)</label><input type="number" step="0.1" id="nr-off" value="0.2"></div>
        `;
      }
    }

    updateExtra();
    $('nr-type').addEventListener('change', updateExtra);
    $('nr-cancel').addEventListener('click', () => {
      form.hidden = true;
    });
    $('nr-submit').addEventListener('click', () => {
      const t = $('nr-type').value;
      const a = $('nr-a').value;
      const b = $('nr-b').value;
      if (t !== 'mount_z' && a === b) {
        showToast('请选择两个不同的模组');
        return;
      }
      pushUndo();
      const hard = $('nr-hard').value === 'true';
      const rule = createConstraint({
        id: `${t}-${a}-${b}`.slice(0, 28) + '-' + Math.random().toString(36).slice(2, 5),
        type: t,
        a,
        b,
        target: a,
        refModule: b,
        minMm: Number($('nr-min')?.value ?? 1),
        maxMm: Number($('nr-max')?.value ?? 8),
        metric: $('nr-metric')?.value || 'box_gap',
        axis: $('nr-axis')?.value || 'x',
        anchor: $('nr-anchor')?.value || 'center',
        mode: $('nr-mode')?.value || 'above_module',
        offsetMm: Number($('nr-off')?.value ?? 0.2),
        hard,
      });
      scene.constraints.push(rule);
      form.hidden = true;
      refreshAll({ recomputeFill: true });
      showToast(`已添加约束: ${rule.id}`);
    });
  }

  function renderConstraints() {
    const listEl = $('constraints-list');
    const groupSel = $('constraint-group-filter');
    const groups = [...new Set(scene.constraints.map((c) => c.group).filter(Boolean))];
    groupSel.hidden = groups.length === 0;
    if (groups.length > 0) {
      if (constraintGroupFilter !== 'all' && !groups.includes(constraintGroupFilter)) {
        constraintGroupFilter = 'all';
      }
      groupSel.innerHTML =
        '<option value="all">全部分组</option>' +
        groups.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
      groupSel.value = constraintGroupFilter;
    } else {
      constraintGroupFilter = 'all';
    }

    let filtered =
      constraintGroupFilter === 'all'
        ? [...scene.constraints]
        : scene.constraints.filter((c) => c.group === constraintGroupFilter);

    const isRuleConnected = (c) => {
      if (!selectedId) return false;
      const aId = c.a ?? c.source ?? c.target;
      const bId = c.b ?? c.target ?? c.refModule;
      return aId === selectedId || bId === selectedId;
    };

    if (filterSelectedRules && selectedId) {
      filtered = filtered.filter(isRuleConnected);
    } else if (selectedId) {
      filtered.sort((x, y) => Number(isRuleConnected(y)) - Number(isRuleConnected(x)));
    }

    $('constraint-count').textContent =
      filtered.length === scene.constraints.length
        ? String(scene.constraints.length)
        : `${filtered.length}/${scene.constraints.length}`;
    const byRuleId = new Map((evalData.constraintResults || []).map((r) => [r.id, r]));
    listEl.innerHTML = '';

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="empty-note">暂无匹配约束规则，点击右上角新增</div>';
      return;
    }

    for (const c of filtered) {
      const res = byRuleId.get(c.id);
      const connected = isRuleConnected(c);
      const cls = !c.enabled
        ? ''
        : res?.satisfied
          ? 'ok'
          : c.hard !== false
            ? 'err'
            : 'warn';
      const aId = c.a ?? c.source;
      const bId = c.b ?? c.target;
      const title =
        c.type === 'mount_z' && c.mode !== 'fixed_z'
          ? `${c.target} [${c.mode}]`
          : `${aId} ↔ ${bId} (${c.type})`;

      const card = document.createElement('div');
      card.className = `rule-card ${cls}${connected ? ' connected' : ''}`;
      card.innerHTML = `
        <div class="rule-top">
          <span class="rule-title">${esc(title)}</span>
          <div style="display:flex;gap:3px;align-items:center">
            <span class="badge">${c.hard !== false ? 'Hard' : 'Soft'}</span>
            <button class="icon-btn" data-act="toggle" title="启用/禁用">${c.enabled ? '✓' : '○'}</button>
            <button class="icon-btn" data-act="del" title="删除">✕</button>
          </div>
        </div>
        <div class="rule-meta">
          <span>实际: ${res && !res.disabled ? res.actualMm.toFixed(2) + ' mm' : '-'}</span>
          <span>目标: ${esc(res?.targetText || '')}</span>
        </div>
        ${c.note ? `<div style="font-size:10px;color:var(--text-muted)">${esc(c.note)}</div>` : ''}
      `;
      card.querySelector('[data-act="toggle"]').addEventListener('click', () => {
        pushUndo();
        c.enabled = !c.enabled;
        refreshAll({ recomputeFill: false });
      });
      card.querySelector('[data-act="del"]').addEventListener('click', () => {
        pushUndo();
        scene.constraints = scene.constraints.filter((x) => x.id !== c.id);
        refreshAll({ recomputeFill: false });
      });
      listEl.appendChild(card);
    }
  }

  function renderViolations() {
    const listEl = $('violations-list');
    const badge = $('violation-badge');
    const viols = evalData.violations || [];
    listEl.innerHTML = '';

    if (viols.length === 0) {
      badge.className = 'badge ok';
      badge.textContent = '全部通过';
      listEl.innerHTML = '<div class="viol-ok">✓ 所有非重叠、机壳包络与空间约束均已满足</div>';
      return;
    }

    badge.className = evalData.hardViolations > 0 ? 'badge err' : 'badge';
    badge.textContent = `${viols.length} 项`;

    for (const v of viols) {
      const div = document.createElement('div');
      div.className = `viol-item${v.severity === 'soft' ? ' soft' : ''}`;
      div.textContent = v.message;
      div.addEventListener('click', () => {
        const targetId = v.moduleId || v.a || v.b;
        if (targetId) {
          selectedId = targetId;
          viewport.updateState(scene, evalData, selectedId);
          renderInstances();
          renderConstraints();
          renderInspector();
        }
      });
      listEl.appendChild(div);
    }
  }

  function switchPreset(preset) {
    if (preset === 'librem5_step' && !stepBaseScene) {
      showToast('未找到 STEP 拆分清单或约束文件');
      $('scene-preset').value = activePreset;
      return;
    }
    pushUndo();
    activePreset = preset;
    baseScene = preset === 'librem5_step' ? stepBaseScene : cadBaseScene;
    scene = cloneScene(baseScene);
    categoryFilter = 'all';
    constraintGroupFilter = 'all';
    selectedId =
      scene.modules.find((m) => m.id === 'battery' || m.id === 'battery_pack')?.id ||
      scene.modules[0]?.id ||
      null;
    const desiredRenderMode = preset === 'librem5_step' ? 'boxes' : 'overlay';
    $('render-mode').value = desiredRenderMode;
    viewport.setRenderMode(desiredRenderMode);
    renderTemplates();
    refreshAll({ recomputeFill: true });
    showToast(
      preset === 'librem5_step'
        ? `已切换到 STEP 31 组件 + ${scene.constraints.length} 条约束模型`
        : '已切换到 Librem 5 12 模组精简模型'
    );
  }

  $('scene-preset').value = activePreset;
  if (activePreset === 'librem5_step') {
    $('render-mode').value = 'boxes';
    viewport.setRenderMode('boxes');
  }
  $('scene-preset').addEventListener('change', (e) => switchPreset(e.target.value));

  $('constraint-group-filter').addEventListener('change', (e) => {
    constraintGroupFilter = e.target.value;
    renderConstraints();
  });

  // Toolbar bindings
  $('btn-undo').addEventListener('click', () => {
    if (undoStack.length === 0) return;
    redoStack.push(cloneScene(scene));
    scene = undoStack.pop();
    updateUndoButtons();
    renderTemplates();
    refreshAll({ recomputeFill: true });
  });

  $('btn-redo').addEventListener('click', () => {
    if (redoStack.length === 0) return;
    undoStack.push(cloneScene(scene));
    scene = redoStack.pop();
    updateUndoButtons();
    renderTemplates();
    refreshAll({ recomputeFill: true });
  });

  $('btn-drag-mode').addEventListener('click', (e) => {
    enforceHardDrag = !enforceHardDrag;
    e.target.classList.toggle('active', enforceHardDrag);
    e.target.textContent = enforceHardDrag ? '阻挡吸附' : '自由标红';
  });

  $('btn-solve').addEventListener('click', () => {
    pushUndo();
    const res = solveLayout(scene, rearField);
    scene = res.scene;
    refreshAll({ recomputeFill: false });
    showToast(
      `求解完成 (${res.iterations} 步, 总位移 ${res.totalDisplacementMm.toFixed(2)} mm) · 剩余硬冲突: ${res.evaluation.hardViolations}`
    );
  });

  $('btn-recompute-fill').addEventListener('click', () => {
    pushUndo();
    refreshAll({ recomputeFill: true });
    showToast('已根据当前可用净空重新填充所有 Fill 模组');
  });

  $('view-switch').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    $('view-switch').querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    viewport.setViewMode(btn.dataset.view);
  });

  $('render-mode').addEventListener('change', (e) => {
    viewport.setRenderMode(e.target.value);
    if (e.target.value === 'cad' && activePreset === 'librem5_step') {
      showToast('仅 CAD 模式：已隐藏无网格部件的盒代理，仅显示已绑定 CAD 网格的组件');
    }
  });

  $('btn-toggle-cover').addEventListener('click', (e) => {
    const next = !e.target.classList.contains('active');
    e.target.classList.toggle('active', next);
    viewport.setShowCover(next);
  });

  $('btn-toggle-dims').addEventListener('click', (e) => {
    const next = !e.target.classList.contains('active');
    e.target.classList.toggle('active', next);
    viewport.setShowDimensions(next);
  });

  $('btn-filter-selected-rules').addEventListener('click', (e) => {
    filterSelectedRules = !filterSelectedRules;
    e.target.classList.toggle('active', filterSelectedRules);
    renderConstraints();
  });

  $('btn-add-custom').addEventListener('click', () => spawnModuleFromTemplate('custom_block'));

  $('btn-toggle-add-rule').addEventListener('click', () => {
    const form = $('add-rule-form');
    form.hidden = !form.hidden;
    if (!form.hidden) renderAddRuleForm();
  });

  $('btn-export').addEventListener('click', () => {
    const blob = new Blob([serializeScene(scene)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'phone-stackup-layout.json';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  $('btn-import').addEventListener('click', () => $('file-import').click());
  $('file-import').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      pushUndo();

      if (
        parsed?.schema === 'librem5-constraints.v1' ||
        (Array.isArray(parsed?.constraints) && !Array.isArray(parsed?.modules))
      ) {
        const referencesStepIds = parsed.constraints.some(
          (r) => r.source === 'midframe_al_6063' || r.target === 'midframe_al_6063' || r.source === 'battery_pack'
        );
        if (referencesStepIds && activePreset !== 'librem5_step' && stepBaseScene) {
          activePreset = 'librem5_step';
          baseScene = stepBaseScene;
          scene = cloneScene(baseScene);
          $('scene-preset').value = 'librem5_step';
          $('render-mode').value = 'boxes';
          viewport.setRenderMode('boxes');
          selectedId = 'battery_pack';
          renderTemplates();
        }
        const stat = importConstraintsIntoScene(scene, parsed);
        refreshAll({ recomputeFill: true });
        showToast(`已导入约束文件 ${file.name}: ${stat.importedCount} 条生效, ${stat.skippedCount} 条跳过`);
      } else {
        const looksLikeStep =
          Array.isArray(parsed?.modules) && parsed.modules.some((m) => m.id === 'midframe_al_6063');
        if (looksLikeStep && stepBaseScene) {
          activePreset = 'librem5_step';
          baseScene = stepBaseScene;
          $('scene-preset').value = 'librem5_step';
        }
        scene = deserializeScene(parsed, baseScene);
        selectedId = scene.modules[0]?.id || null;
        renderTemplates();
        refreshAll({ recomputeFill: true });
        showToast(`已导入布局: ${file.name}`);
      }
    } catch (err) {
      showToast(`导入失败: ${err.message}`);
    }
    e.target.value = '';
  });

  $('btn-reset').addEventListener('click', () => {
    pushUndo();
    scene = cloneScene(baseScene);
    categoryFilter = 'all';
    constraintGroupFilter = 'all';
    selectedId = activePreset === 'librem5_step' ? 'battery_pack' : 'battery';
    localStorage.removeItem(STORAGE_KEY);
    renderTemplates();
    refreshAll({ recomputeFill: true });
    showToast(
      activePreset === 'librem5_step'
        ? '已重置为 STEP 31 组件示例'
        : '已重置为 Librem 5 初始示例布局'
    );
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      $('btn-undo').click();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      $('btn-redo').click();
    } else if (e.key.toLowerCase() === 'r' && selectedId) {
      const mod = scene.modules.find((m) => m.id === selectedId);
      if (mod && !mod.locked && mod.kind !== 'fill') {
        pushUndo();
        mod.pose.yaw = (mod.pose.yaw + 90) % 360;
        refreshAll({ recomputeFill: true });
      }
    }
  });

  renderTemplates();
  updateUndoButtons();
  refreshAll({ recomputeFill: false });
}

boot();
