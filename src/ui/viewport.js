import { getModuleBounds, getWorldBoxes } from '../core/geometry.js';

const DEG_TO_RAD = Math.PI / 180;

function decodeBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function buildBufferGeometry(posB64, idxB64) {
  const T = window.THREE;
  const posBytes = decodeBase64(posB64);
  const idxBytes = decodeBase64(idxB64);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(posBytes.buffer), 3));
  g.setIndex(new T.BufferAttribute(new Uint32Array(idxBytes.buffer), 1));
  g.computeVertexNormals();
  return g;
}

export class StackupViewport {
  constructor(containerEl, labelsEl, callbacks) {
    this.T = window.THREE;
    this.container = containerEl;
    this.labelsEl = labelsEl;
    this.cb = callbacks || {};

    this.sceneData = null;
    this.evalData = null;
    this.selectedId = null;
    this.viewMode = 'top'; // 'top' | 'iso' | 'side' | 'front'
    this.renderMode = 'overlay'; // 'overlay' | 'boxes' | 'cad'
    this.showCover = true;
    this.showDimensions = true;

    this.geometryCache = new Map();
    this.unitBoxGeo = new this.T.BoxGeometry(1, 1, 1);
    this.unitEdgesGeo = new this.T.EdgesGeometry(this.unitBoxGeo);

    this.templateMeshes = new Map();
    this.moduleGroups = new Map();
    this.labelAnchors = [];

    // Camera & orbit state
    this.orthoSpan = 95;
    this.orthoCenter = new this.T.Vector3(0, 0, 7.5);
    this.orbitTarget = new this.T.Vector3(0, 0, 7.5);
    this.orbitYaw = 0.65;
    this.orbitPitch = 1.05;
    this.orbitDist = 235;

    this.dragState = null;

    this._initThree();
    this._bindEvents();
    this._animate();
  }

  _initThree() {
    const T = this.T;
    this.renderer = new T.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x0d1829);
    if (T.SRGBColorSpace) this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    this.threeScene = new T.Scene();
    this.orthoCam = new T.OrthographicCamera(-80, 80, 95, -95, 0.1, 1000);
    this.perspCam = new T.PerspectiveCamera(36, 1, 0.2, 1200);
    this.activeCam = this.orthoCam;

    this.threeScene.add(new T.HemisphereLight(0xf2f7ff, 0x3b4d6b, 2.2));
    const dir1 = new T.DirectionalLight(0xfff7ec, 2.0);
    dir1.position.set(-100, 90, 190);
    this.threeScene.add(dir1);
    const dir2 = new T.DirectionalLight(0x9ec5ff, 0.7);
    dir2.position.set(110, -80, -90);
    this.threeScene.add(dir2);

    this.envelopeGroup = new T.Group();
    this.modulesRoot = new T.Group();
    this.guidesRoot = new T.Group();
    this.threeScene.add(this.envelopeGroup, this.modulesRoot, this.guidesRoot);

    this.raycaster = new T.Raycaster();
    this._updateCamera();
  }

  _resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    const aspect = w / h;

    this.orthoCam.left = -this.orthoSpan * aspect;
    this.orthoCam.right = this.orthoSpan * aspect;
    this.orthoCam.top = this.orthoSpan;
    this.orthoCam.bottom = -this.orthoSpan;
    this.orthoCam.updateProjectionMatrix();

    this.perspCam.aspect = aspect;
    this.perspCam.updateProjectionMatrix();
  }

  _updateCamera() {
    if (this.viewMode === 'iso') {
      this.activeCam = this.perspCam;
      this.perspCam.up.set(0, 0, 1);
      const sp = Math.sin(this.orbitPitch);
      const cp = Math.cos(this.orbitPitch);
      this.perspCam.position.set(
        this.orbitTarget.x + this.orbitDist * sp * Math.cos(this.orbitYaw),
        this.orbitTarget.y + this.orbitDist * sp * Math.sin(this.orbitYaw),
        this.orbitTarget.z + this.orbitDist * cp
      );
      this.perspCam.lookAt(this.orbitTarget);
      this.perspCam.updateMatrixWorld();
      return;
    }

    this.activeCam = this.orthoCam;
    if (this.viewMode === 'top') {
      this.orthoCam.up.set(0, 1, 0);
      this.orthoCam.position.set(this.orthoCenter.x, this.orthoCenter.y, 260);
      this.orthoCam.lookAt(this.orthoCenter.x, this.orthoCenter.y, 0);
    } else if (this.viewMode === 'side') {
      this.orthoCam.up.set(0, 0, 1);
      this.orthoCam.position.set(220, this.orthoCenter.y, this.orthoCenter.z);
      this.orthoCam.lookAt(0, this.orthoCenter.y, this.orthoCenter.z);
    } else if (this.viewMode === 'front') {
      this.orthoCam.up.set(0, 0, 1);
      this.orthoCam.position.set(this.orthoCenter.x, -220, this.orthoCenter.z);
      this.orthoCam.lookAt(this.orthoCenter.x, 0, this.orthoCenter.z);
    }
    this.orthoCam.updateMatrixWorld();
    this._resize();
  }

  setViewMode(mode) {
    this.viewMode = mode;
    if (mode === 'side' || mode === 'front') {
      this.orthoSpan = 48;
      this.orthoCenter.set(0, 0, 7.5);
    } else if (mode === 'top') {
      this.orthoSpan = 92;
      this.orthoCenter.set(0, 0, 7.5);
    }
    this._updateCamera();
    this._updateOverlayLabels();
  }

  setRenderMode(mode) {
    this.renderMode = mode;
    this.refreshScene();
  }

  setShowCover(show) {
    this.showCover = show;
    if (this.coverMesh) this.coverMesh.visible = show;
  }

  setShowDimensions(show) {
    this.showDimensions = Boolean(show);
    this.refreshScene();
  }

  _buildEnvelope(envelope) {
    const T = this.T;
    while (this.envelopeGroup.children.length > 0) {
      this.envelopeGroup.remove(this.envelopeGroup.children[0]);
    }
    this.coverMesh = null;

    if (envelope?.roofMesh?.pos && envelope?.roofMesh?.idx) {
      let geo = this.geometryCache.get('__roof__');
      if (!geo) {
        geo = buildBufferGeometry(envelope.roofMesh.pos, envelope.roofMesh.idx);
        this.geometryCache.set('__roof__', geo);
      }
      this.coverMesh = new T.Mesh(
        geo,
        new T.MeshStandardMaterial({
          color: 0x6ea8c9,
          transparent: true,
          opacity: 0.18,
          side: T.DoubleSide,
          depthWrite: false,
        })
      );
      this.coverMesh.visible = this.showCover;
      this.envelopeGroup.add(this.coverMesh);
    }

    if (envelope?.outlineXY?.length >= 3) {
      const pts = envelope.outlineXY.map((p) => new T.Vector3(p[0], p[1], 0.2));
      this.envelopeGroup.add(
        new T.LineLoop(
          new T.BufferGeometry().setFromPoints(pts),
          new T.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.6 })
        )
      );
    }

    if (envelope?.fitOutlineXY?.length >= 3) {
      const pts = envelope.fitOutlineXY.map((p) => new T.Vector3(p[0], p[1], 0.25));
      this.envelopeGroup.add(
        new T.LineLoop(
          new T.BufferGeometry().setFromPoints(pts),
          new T.LineBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.45 })
        )
      );
    }

    // Subtle reference grid at Z=0
    const grid = new T.GridHelper(180, 18, 0x22344f, 0x162439);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -0.05;
    this.envelopeGroup.add(grid);
  }

  _getTemplateGeometries(templateId, templates) {
    if (this.geometryCache.has(templateId)) return this.geometryCache.get(templateId);
    const tpl = templates?.[templateId];
    if (!tpl || !tpl.sources?.length) {
      this.geometryCache.set(templateId, []);
      return [];
    }
    const geos = tpl.sources
      .filter((s) => s.mesh_pos && s.mesh_idx)
      .map((s) => buildBufferGeometry(s.mesh_pos, s.mesh_idx));
    this.geometryCache.set(templateId, geos);
    return geos;
  }

  updateState(sceneData, evalData, selectedId) {
    const needEnvelope = !this.sceneData || this.sceneData.envelope !== sceneData.envelope;
    this.sceneData = sceneData;
    this.evalData = evalData;
    this.selectedId = selectedId;
    if (needEnvelope) this._buildEnvelope(sceneData.envelope);
    this.refreshScene();
  }

  refreshScene() {
    if (!this.sceneData) return;
    const T = this.T;
    const collidingSet = new Set(this.evalData?.collidingModuleIds || []);

    // Clear previous dynamic module & guide meshes
    while (this.modulesRoot.children.length > 0) {
      const child = this.modulesRoot.children[0];
      this.modulesRoot.remove(child);
      child.traverse((obj) => {
        if (obj.material) obj.material.dispose();
      });
    }
    while (this.guidesRoot.children.length > 0) {
      const child = this.guidesRoot.children[0];
      this.guidesRoot.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
    this.moduleGroups.clear();

    const showCad = this.renderMode === 'overlay' || this.renderMode === 'cad';
    const showBoxes = this.renderMode === 'overlay' || this.renderMode === 'boxes';

    const connectedPeerIds = new Set();
    if (this.selectedId) {
      for (const c of this.sceneData.constraints || []) {
        if (!c.enabled) continue;
        const aId = c.a ?? c.source ?? c.target;
        const bId = c.b ?? c.target ?? c.refModule;
        if (aId === this.selectedId && bId && bId !== this.selectedId) connectedPeerIds.add(bId);
        if (bId === this.selectedId && aId && aId !== this.selectedId) connectedPeerIds.add(aId);
      }
    }

    for (const mod of this.sceneData.modules || []) {
      if (!mod.visible) continue;

      const root = new T.Group();
      const isSelected = mod.id === this.selectedId;
      const isPeer = connectedPeerIds.has(mod.id);
      const isColliding = collidingSet.has(mod.id);
      const baseColor = isColliding ? '#f87171' : mod.color || '#6ec6ff';

      // 1. CAD Mesh (placed at mod.pose)
      const cadGeos = this._getTemplateGeometries(mod.templateId, this.sceneData.templates);
      const hideCadForFreeFill =
        mod.kind === 'fill' && mod.fillConfig?.mode === 'free_region';
      const hideCadBecauseNoMesh = cadGeos.length === 0;

      if (showCad && !hideCadBecauseNoMesh && !hideCadForFreeFill) {
        const tpl = this.sceneData.templates?.[mod.templateId];
        const cadGroup = new T.Group();
        cadGroup.position.set(mod.pose.x, mod.pose.y, mod.pose.z);
        cadGroup.rotation.z = (mod.pose.yaw || 0) * DEG_TO_RAD;

        const tplDims = tpl?.cadSourceDims || tpl?.dims_mm;
        if (tplDims) {
          if (mod.kind === 'elastic' && mod.size) {
            cadGroup.scale.set(
              mod.size[0] / tplDims[0],
              mod.size[1] / tplDims[1],
              mod.size[2] / tplDims[2]
            );
          } else if (mod.kind === 'fill' && mod.computedBoxes?.length === 1) {
            const b = mod.computedBoxes[0];
            cadGroup.scale.set(
              (b.max[0] - b.min[0]) / tplDims[0],
              (b.max[1] - b.min[1]) / tplDims[1],
              (b.max[2] - b.min[2]) / tplDims[2]
            );
          } else if (tpl?.fitCadToDims && tpl?.dims_mm) {
            cadGroup.scale.set(
              tpl.dims_mm[0] / tplDims[0],
              tpl.dims_mm[1] / tplDims[1],
              tpl.dims_mm[2] / tplDims[2]
            );
          }
        }

        const cadOpacity =
          mod.id === 'screen' || mod.id === 'display_lcm'
            ? 0.25
            : this.renderMode === 'overlay'
              ? 0.62
              : 0.92;
        const off = tpl?.cadOffset || [0, 0, 0];
        for (const g of cadGeos) {
          const mesh = new T.Mesh(
            g,
            new T.MeshStandardMaterial({
              color: baseColor,
              roughness: 0.62,
              metalness: 0.08,
              transparent: cadOpacity < 0.99,
              opacity: cadOpacity,
              depthWrite: cadOpacity >= 0.9,
              side: T.DoubleSide,
            })
          );
          mesh.position.set(off[0], off[1], off[2]);
          mesh.userData.moduleId = mod.id;
          cadGroup.add(mesh);
        }
        root.add(cadGroup);
      }

      // 2. Composite Boxes (never rendered when renderMode === 'cad')
      const drawBoxes =
        showBoxes || (this.renderMode !== 'cad' && (hideCadBecauseNoMesh || hideCadForFreeFill));
      if (drawBoxes) {
        const boxes = getWorldBoxes(mod);
        for (const b of boxes) {
          const sx = Math.max(0.05, b.max[0] - b.min[0]);
          const sy = Math.max(0.05, b.max[1] - b.min[1]);
          const sz = Math.max(0.05, b.max[2] - b.min[2]);
          const cx = (b.min[0] + b.max[0]) * 0.5;
          const cy = (b.min[1] + b.max[1]) * 0.5;
          const cz = (b.min[2] + b.max[2]) * 0.5;

          const isKeepout = b.role === 'keepout';
          const boxColor = isColliding
            ? '#f87171'
            : isKeepout
              ? '#fbbf24'
              : mod.color || '#6ec6ff';

          const isShell =
            mod.id === 'screen' ||
            mod.id === 'display_lcm' ||
            mod.id === 'enclosure_covers' ||
            mod.id === 'midframe_pbt_40gf' ||
            mod.id === 'midframe_al_6063';

          const solidOpacity =
            isShell
              ? 0.08
              : isKeepout
                ? 0.18
                : this.renderMode === 'boxes' || hideCadBecauseNoMesh || hideCadForFreeFill
                  ? 0.45
                  : 0.16;

          const boxMesh = new T.Mesh(
            this.unitBoxGeo,
            new T.MeshStandardMaterial({
              color: boxColor,
              transparent: true,
              opacity: solidOpacity,
              depthWrite: false,
            })
          );
          boxMesh.position.set(cx, cy, cz);
          boxMesh.scale.set(sx, sy, sz);
          boxMesh.userData.moduleId = mod.id;
          root.add(boxMesh);

          const edgeColor = isSelected
            ? 0x38bdf8
            : isColliding
              ? 0xf87171
              : isPeer
                ? 0x2dd4bf
                : isKeepout
                  ? 0xfbbf24
                  : boxColor;
          const edges = new T.LineSegments(
            this.unitEdgesGeo,
            new T.LineBasicMaterial({
              color: edgeColor,
              transparent: true,
              opacity: isSelected || isPeer ? 1.0 : isShell ? 0.28 : 0.85,
            })
          );
          edges.position.set(cx, cy, cz);
          edges.scale.set(sx, sy, sz);
          root.add(edges);
        }
      }

      this.moduleGroups.set(mod.id, root);
      this.modulesRoot.add(root);
    }

    // 3. Key Dimensions for selected object + constraint & collision callouts
    this.labelAnchors = [];
    const seenSegments = new Set();

    const addTick = (pt, colorHex) => {
      const s = 0.85;
      const tickPts = [
        new T.Vector3(pt[0] - s, pt[1], pt[2]),
        new T.Vector3(pt[0] + s, pt[1], pt[2]),
        new T.Vector3(pt[0], pt[1] - s, pt[2]),
        new T.Vector3(pt[0], pt[1] + s, pt[2]),
      ];
      const tickGeo = new T.BufferGeometry().setFromPoints(tickPts);
      const ticks = new T.LineSegments(
        tickGeo,
        new T.LineBasicMaterial({ color: colorHex, depthTest: false })
      );
      ticks.renderOrder = 61;
      this.guidesRoot.add(ticks);
    };

    const addDimensionLine = (pA, pB, colorHex, text, kind = 'ok', allowDuplicate = false) => {
      if (!pA || !pB) return;
      const key = `${kind}:${pA[0].toFixed(1)},${pA[1].toFixed(1)},${pA[2].toFixed(1)}-${pB[0].toFixed(1)},${pB[1].toFixed(1)},${pB[2].toFixed(1)}`;
      if (!allowDuplicate && seenSegments.has(key)) return;
      seenSegments.add(key);

      const dist = Math.hypot(pA[0] - pB[0], pA[1] - pB[1], pA[2] - pB[2]);
      if (dist > 0.02) {
        const lineGeo = new T.BufferGeometry().setFromPoints([
          new T.Vector3(pA[0], pA[1], pA[2]),
          new T.Vector3(pB[0], pB[1], pB[2]),
        ]);
        const line = new T.Line(
          lineGeo,
          new T.LineBasicMaterial({ color: colorHex, depthTest: false })
        );
        line.renderOrder = 60;
        this.guidesRoot.add(line);
      }
      addTick(pA, colorHex);
      if (dist > 0.05) addTick(pB, colorHex);

      this.labelAnchors.push({
        pos: new T.Vector3(
          (pA[0] + pB[0]) * 0.5,
          (pA[1] + pB[1]) * 0.5,
          (pA[2] + pB[2]) * 0.5
        ),
        text,
        kind,
      });
    };

    const selectedMod = this.selectedId
      ? (this.sceneData.modules || []).find((m) => m.id === this.selectedId && m.visible)
      : null;

    if (this.showDimensions && selectedMod) {
      const b = getModuleBounds(selectedMod);
      const wMm = b.max[0] - b.min[0];
      const dMm = b.max[1] - b.min[1];
      const hMm = b.max[2] - b.min[2];
      const dimColor = 0x38bdf8;
      const off = 3.2;

      // Width (X) dimension along top edge
      addDimensionLine(
        [b.min[0], b.max[1] + off, b.max[2] + 0.1],
        [b.max[0], b.max[1] + off, b.max[2] + 0.1],
        dimColor,
        `W ${wMm.toFixed(1)} mm`,
        'dim',
        true
      );
      // Depth (Y) dimension along right edge
      addDimensionLine(
        [b.max[0] + off, b.min[1], b.max[2] + 0.1],
        [b.max[0] + off, b.max[1], b.max[2] + 0.1],
        dimColor,
        `D ${dMm.toFixed(1)} mm`,
        'dim',
        true
      );
      // Height & Z elevation dimension along front-bottom-right corner
      addDimensionLine(
        [b.max[0] + 1.8, b.min[1] - 1.8, b.min[2]],
        [b.max[0] + 1.8, b.min[1] - 1.8, b.max[2]],
        dimColor,
        `H ${hMm.toFixed(1)} · Z ${b.min[2].toFixed(2)} mm`,
        'dim',
        true
      );
    }

    for (const c of this.evalData?.collisionPairs || []) {
      const label = c.overlapping
        ? `重叠 ${Math.abs(c.gap).toFixed(2)}mm (${c.a}↔${c.b})`
        : `${c.gap.toFixed(2)}mm < 净距 (${c.a}↔${c.b})`;
      addDimensionLine(c.pA, c.pB, 0xf87171, label, 'err');
    }

    const ruleById = new Map((this.sceneData.constraints || []).map((c) => [c.id, c]));

    for (const r of this.evalData?.constraintResults || []) {
      if (r.disabled) continue;
      const rawRule = ruleById.get(r.id);
      const aId = r.peerA ?? rawRule?.a ?? rawRule?.source ?? rawRule?.target;
      const bId = r.peerB ?? rawRule?.b ?? rawRule?.target ?? rawRule?.refModule;
      const isConnected = this.selectedId && (aId === this.selectedId || bId === this.selectedId);

      if (r.satisfied && (!this.showDimensions || !isConnected)) continue;

      if (isConnected && r.bayBoundsWorkbenchMm) {
        const bay = r.bayBoundsWorkbenchMm;
        const bx = bay.xRange[1] - bay.xRange[0];
        const by = bay.yRange[1] - bay.yRange[0];
        const bz = bay.zRange[1] - bay.zRange[0];
        const bayEdges = new T.LineSegments(
          this.unitEdgesGeo,
          new T.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.75, depthTest: false })
        );
        bayEdges.position.set(
          (bay.xRange[0] + bay.xRange[1]) * 0.5,
          (bay.yRange[0] + bay.yRange[1]) * 0.5,
          (bay.zRange[0] + bay.zRange[1]) * 0.5
        );
        bayEdges.scale.set(bx, by, bz);
        bayEdges.renderOrder = 55;
        this.guidesRoot.add(bayEdges);
      }

      if (!r.points) continue;
      const peerName = aId === this.selectedId ? bId : bId === this.selectedId ? aId : null;
      const valTxt = r.dimValueText || `${r.actualMm.toFixed(2)} mm`;
      const specTxt = r.dimSpecText ? ` (${r.dimSpecText})` : '';
      const label =
        peerName && peerName !== this.selectedId
          ? `${valTxt}${specTxt} · ↔ ${peerName}`
          : `${r.id}: ${valTxt}${specTxt}`;

      addDimensionLine(
        r.points[0],
        r.points[1],
        r.satisfied ? 0x34d399 : 0xf87171,
        label,
        r.satisfied ? 'ok' : 'err',
        true
      );
    }

    this._updateOverlayLabels();
  }

  _updateOverlayLabels() {
    if (!this.labelsEl) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;

    this.labelsEl.innerHTML = '';
    const projected = [];
    for (const item of this.labelAnchors) {
      const proj = item.pos.clone().project(this.activeCam);
      if (proj.z < -1 || proj.z > 1) continue;
      const ax = (proj.x * 0.5 + 0.5) * w;
      const ay = (-proj.y * 0.5 + 0.5) * h;
      if (ax < -20 || ax > w + 20 || ay < -20 || ay > h + 20) continue;
      projected.push({ ...item, ax, ay, lx: ax, ly: ay });
    }

    // Greedy vertical de-overlap pass so stacked Z/XY labels never cover each other
    projected.sort((a, b) => a.ay - b.ay);
    const placed = [];
    const boxW = 152;
    const boxH = 22;

    for (const p of projected) {
      p.lx = Math.max(82, Math.min(w - 82, p.ax));
      p.ly = Math.max(66, Math.min(h - 76, p.ay));
      for (let attempt = 0; attempt < 16; attempt++) {
        const hit = placed.find(
          (q) => Math.abs(p.lx - q.lx) < boxW && Math.abs(p.ly - q.ly) < boxH
        );
        if (!hit) break;
        const nextY = hit.ly + boxH;
        if (nextY <= h - 76) {
          p.ly = nextY;
        } else {
          p.lx = p.lx + 110 <= w - 82 ? p.lx + 110 : Math.max(82, p.lx - 110);
          p.ly = Math.max(66, p.ay - boxH * (attempt + 1));
        }
      }
      placed.push(p);
    }

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'overlay-leaders');
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));

    for (const p of placed) {
      if (Math.hypot(p.lx - p.ax, p.ly - p.ay) > 4) {
        const color = p.kind === 'err' ? '#f87171' : p.kind === 'dim' ? '#38bdf8' : '#34d399';
        const line = document.createElementNS(svgNS, 'line');
        line.setAttribute('x1', p.ax.toFixed(1));
        line.setAttribute('y1', p.ay.toFixed(1));
        line.setAttribute('x2', p.lx.toFixed(1));
        line.setAttribute('y2', p.ly.toFixed(1));
        line.setAttribute('stroke', color);
        line.setAttribute('stroke-width', '1');
        line.setAttribute('stroke-dasharray', '3 2');
        line.setAttribute('opacity', '0.85');
        svg.appendChild(line);

        const dot = document.createElementNS(svgNS, 'circle');
        dot.setAttribute('cx', p.ax.toFixed(1));
        dot.setAttribute('cy', p.ay.toFixed(1));
        dot.setAttribute('r', '2.5');
        dot.setAttribute('fill', color);
        svg.appendChild(dot);
      }

      const el = document.createElement('div');
      el.className = `dist-tag ${p.kind || 'ok'}`;
      el.style.left = `${p.lx}px`;
      el.style.top = `${p.ly}px`;
      el.textContent = p.text;
      this.labelsEl.appendChild(el);
    }

    this.labelsEl.prepend(svg);
  }

  _getNDC(ev) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new this.T.Vector2(
      ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      -((ev.clientY - rect.top) / rect.height) * 2 + 1
    );
  }

  _raycastPlanePoint(ndc, plane) {
    this.raycaster.setFromCamera(ndc, this.activeCam);
    const out = new this.T.Vector3();
    return this.raycaster.ray.intersectPlane(plane, out) ? out : null;
  }

  _bindEvents() {
    const dom = this.renderer.domElement;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('resize', () => {
      this._resize();
      this._updateOverlayLabels();
    });

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => {
        this._resize();
        this._updateOverlayLabels();
      });
      this._resizeObserver.observe(this.container);
    }

    dom.addEventListener('pointerdown', (e) => {
      const ndc = this._getNDC(e);
      if (e.button === 0 && !e.altKey) {
        this.raycaster.setFromCamera(ndc, this.activeCam);
        const hits = this.raycaster.intersectObjects(this.modulesRoot.children, true);
        const hit = hits.find((h) => h.object?.userData?.moduleId);
        if (hit) {
          const modId = hit.object.userData.moduleId;
          const mod = this.sceneData?.modules?.find((m) => m.id === modId);
          this.cb.onSelect?.(modId);

          if (mod && !mod.locked && mod.kind !== 'fill') {
            let plane;
            let mode;
            if (this.viewMode === 'side') {
              plane = new this.T.Plane(new this.T.Vector3(1, 0, 0), -hit.point.x);
              mode = 'yz';
            } else if (this.viewMode === 'front') {
              plane = new this.T.Plane(new this.T.Vector3(0, 1, 0), -hit.point.y);
              mode = 'xz';
            } else if (e.shiftKey) {
              const camDir = new this.T.Vector3();
              this.activeCam.getWorldDirection(camDir);
              camDir.z = 0;
              if (camDir.lengthSq() < 1e-4) camDir.set(0, 1, 0);
              camDir.normalize();
              plane = new this.T.Plane().setFromNormalAndCoplanarPoint(camDir, hit.point);
              mode = 'z';
            } else {
              plane = new this.T.Plane(new this.T.Vector3(0, 0, 1), -hit.point.z);
              mode = 'xy';
            }

            const startHit = this._raycastPlanePoint(ndc, plane);
            if (startHit) {
              this.dragState = {
                type: 'module',
                modId,
                mode,
                plane,
                startHit,
                startPose: { ...mod.pose },
                moved: false,
              };
              dom.setPointerCapture(e.pointerId);
              this.cb.onDragStart?.(modId);
              return;
            }
          } else {
            return;
          }
        }
      }

      // Orbit or pan camera; only clear selection on a genuine click (not drag)
      this.dragState = {
        type: this.viewMode === 'iso' && (e.button === 2 || e.button === 0) ? 'orbit' : 'pan',
        lastX: e.clientX,
        lastY: e.clientY,
        downX: e.clientX,
        downY: e.clientY,
        moved: false,
        clearOnClick: e.button === 0 && !e.altKey,
      };
      dom.setPointerCapture(e.pointerId);
    });

    dom.addEventListener('pointermove', (e) => {
      if (!this.dragState) return;

      if (this.dragState.type === 'module') {
        const ndc = this._getNDC(e);
        const pt = this._raycastPlanePoint(ndc, this.dragState.plane);
        if (!pt) return;
        const dx = pt.x - this.dragState.startHit.x;
        const dy = pt.y - this.dragState.startHit.y;
        const dz = pt.z - this.dragState.startHit.z;

        const targetPose = { ...this.dragState.startPose };
        if (this.dragState.mode === 'xy') {
          targetPose.x += dx;
          targetPose.y += dy;
        } else if (this.dragState.mode === 'z') {
          targetPose.z += dz;
        } else if (this.dragState.mode === 'yz') {
          targetPose.y += dy;
          targetPose.z += dz;
        } else if (this.dragState.mode === 'xz') {
          targetPose.x += dx;
          targetPose.z += dz;
        }

        if (Math.hypot(dx, dy, dz) > 0.05) this.dragState.moved = true;
        this.cb.onDragMove?.(this.dragState.modId, targetPose);
        return;
      }

      const moveX = e.clientX - this.dragState.lastX;
      const moveY = e.clientY - this.dragState.lastY;
      this.dragState.lastX = e.clientX;
      this.dragState.lastY = e.clientY;
      if (Math.hypot(e.clientX - this.dragState.downX, e.clientY - this.dragState.downY) > 4) {
        this.dragState.moved = true;
      }

      if (this.dragState.type === 'orbit') {
        this.orbitYaw -= moveX * 0.008;
        this.orbitPitch = Math.max(0.15, Math.min(Math.PI - 0.15, this.orbitPitch - moveY * 0.008));
        this._updateCamera();
        this._updateOverlayLabels();
      } else if (this.dragState.type === 'pan') {
        const h = Math.max(1, this.container.clientHeight);
        const mmPerPx = (this.orthoSpan * 2) / h;
        if (this.viewMode === 'top') {
          this.orthoCenter.x -= moveX * mmPerPx;
          this.orthoCenter.y += moveY * mmPerPx;
        } else if (this.viewMode === 'side') {
          this.orthoCenter.y -= moveX * mmPerPx;
          this.orthoCenter.z += moveY * mmPerPx;
        } else if (this.viewMode === 'front') {
          this.orthoCenter.x -= moveX * mmPerPx;
          this.orthoCenter.z += moveY * mmPerPx;
        }
        this._updateCamera();
        this._updateOverlayLabels();
      }
    });

    const endDrag = (e, isCancel = false) => {
      if (!this.dragState) return;
      const state = this.dragState;
      this.dragState = null;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {}
      if (state.type === 'module') {
        this.cb.onDragEnd?.(state.modId, state.moved);
      } else if (!isCancel && state.clearOnClick && !state.moved) {
        this.cb.onSelect?.(null);
      }
    };

    dom.addEventListener('pointerup', (e) => endDrag(e, false));
    dom.addEventListener('pointercancel', (e) => endDrag(e, true));

    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.12 : 0.89;
        if (this.viewMode === 'iso') {
          this.orbitDist = Math.max(60, Math.min(600, this.orbitDist * factor));
        } else {
          this.orthoSpan = Math.max(18, Math.min(240, this.orthoSpan * factor));
        }
        this._updateCamera();
        this._updateOverlayLabels();
      },
      { passive: false }
    );
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    this.renderer.render(this.threeScene, this.activeCam);
  }
}
