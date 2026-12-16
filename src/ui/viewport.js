import { getWorldBoxes } from '../core/geometry.js';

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

    for (const mod of this.sceneData.modules || []) {
      if (!mod.visible) continue;

      const root = new T.Group();
      const isSelected = mod.id === this.selectedId;
      const isColliding = collidingSet.has(mod.id);
      const baseColor = isColliding ? '#f87171' : mod.color || '#6ec6ff';

      // 1. CAD Mesh (placed at mod.pose)
      const cadGeos = this._getTemplateGeometries(mod.templateId, this.sceneData.templates);
      const hideCadForFreeFill =
        mod.kind === 'fill' && mod.fillConfig?.mode === 'free_region';
      const hideCadBecauseNoMesh = cadGeos.length === 0;

      if (showCad && !hideCadBecauseNoMesh && !hideCadForFreeFill) {
        const cadGroup = new T.Group();
        cadGroup.position.set(mod.pose.x, mod.pose.y, mod.pose.z);
        cadGroup.rotation.z = (mod.pose.yaw || 0) * DEG_TO_RAD;

        const tplDims = this.sceneData.templates?.[mod.templateId]?.dims_mm;
        if (tplDims) {
          if (mod.kind === 'elastic' && mod.size) {
            cadGroup.scale.set(
              mod.size[0] / tplDims[0],
              mod.size[1] / tplDims[1],
              mod.size[2] / tplDims[2]
            );
          } else if (
            mod.kind === 'fill' &&
            mod.computedBoxes?.length === 1
          ) {
            const b = mod.computedBoxes[0];
            cadGroup.scale.set(
              (b.max[0] - b.min[0]) / tplDims[0],
              (b.max[1] - b.min[1]) / tplDims[1],
              (b.max[2] - b.min[2]) / tplDims[2]
            );
          }
        }

        const cadOpacity =
          mod.id === 'screen' ? 0.25 : this.renderMode === 'overlay' ? 0.62 : 0.92;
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
          mesh.userData.moduleId = mod.id;
          cadGroup.add(mesh);
        }
        root.add(cadGroup);
      }

      // 2. Composite Boxes (world coordinates directly)
      if (showBoxes || hideCadBecauseNoMesh || hideCadForFreeFill) {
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
              : isKeepout
                ? 0xfbbf24
                : boxColor;
          const edges = new T.LineSegments(
            this.unitEdgesGeo,
            new T.LineBasicMaterial({
              color: edgeColor,
              transparent: true,
              opacity: isSelected ? 1.0 : isShell ? 0.28 : 0.85,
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

    // 3. Constraint & collision distance lines + HTML overlay tags
    this.labelAnchors = [];
    const seenSegments = new Set();

    const addSegment = (pA, pB, colorHex, text, isErr) => {
      if (!pA || !pB) return;
      const key = `${pA[0].toFixed(1)},${pA[1].toFixed(1)}-${pB[0].toFixed(1)},${pB[1].toFixed(1)}`;
      if (seenSegments.has(key)) return;
      seenSegments.add(key);

      const lineGeo = new T.BufferGeometry().setFromPoints([
        new T.Vector3(pA[0], pA[1], pA[2] + 0.1),
        new T.Vector3(pB[0], pB[1], pB[2] + 0.1),
      ]);
      const line = new T.Line(
        lineGeo,
        new T.LineBasicMaterial({ color: colorHex, depthTest: false })
      );
      line.renderOrder = 50;
      this.guidesRoot.add(line);

      this.labelAnchors.push({
        pos: new T.Vector3(
          (pA[0] + pB[0]) * 0.5,
          (pA[1] + pB[1]) * 0.5,
          (pA[2] + pB[2]) * 0.5 + 0.4
        ),
        text,
        isErr,
      });
    };

    for (const c of this.evalData?.collisionPairs || []) {
      const label = c.overlapping
        ? `重叠 ${Math.abs(c.gap).toFixed(2)}mm`
        : `${c.gap.toFixed(2)}mm`;
      addSegment(c.pA, c.pB, 0xf87171, label, true);
    }

    const ruleById = new Map((this.sceneData.constraints || []).map((c) => [c.id, c]));
    let tagCount = 0;

    for (const r of this.evalData?.constraintResults || []) {
      if (r.disabled || !r.points) continue;
      const rawRule = ruleById.get(r.id);
      const aId = rawRule?.a ?? rawRule?.source;
      const bId = rawRule?.b ?? rawRule?.target;
      const isConnected = this.selectedId && (aId === this.selectedId || bId === this.selectedId);
      if (r.satisfied && !isConnected) continue;
      if (tagCount >= 12 && r.satisfied) continue;
      tagCount++;
      addSegment(
        r.points[0],
        r.points[1],
        r.satisfied ? 0x34d399 : 0xf87171,
        `${r.id}: ${r.actualMm.toFixed(2)}mm`,
        !r.satisfied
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
    for (const item of this.labelAnchors) {
      const proj = item.pos.clone().project(this.activeCam);
      if (proj.z < -1 || proj.z > 1) continue;
      const sx = (proj.x * 0.5 + 0.5) * w;
      const sy = (-proj.y * 0.5 + 0.5) * h;
      if (sx < 10 || sx > w - 10 || sy < 10 || sy > h - 10) continue;

      const el = document.createElement('div');
      el.className = `dist-tag${item.isErr ? ' err' : ''}`;
      el.style.left = `${sx}px`;
      el.style.top = `${sy}px`;
      el.textContent = item.text;
      this.labelsEl.appendChild(el);
    }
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
        } else {
          this.cb.onSelect?.(null);
        }
      }

      // Orbit or pan camera
      this.dragState = {
        type: this.viewMode === 'iso' && (e.button === 2 || e.button === 0) ? 'orbit' : 'pan',
        lastX: e.clientX,
        lastY: e.clientY,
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

    const endDrag = (e) => {
      if (!this.dragState) return;
      const wasMod = this.dragState.type === 'module';
      const moved = this.dragState.moved;
      const modId = this.dragState.modId;
      this.dragState = null;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {}
      if (wasMod) this.cb.onDragEnd?.(modId, moved);
    };

    dom.addEventListener('pointerup', endDrag);
    dom.addEventListener('pointercancel', endDrag);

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
