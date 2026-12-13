import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const EMPTY = 0;
const BLACK = 1;
const WHITE = -1;

const DISC_REST_Y = 0.086;
const BASE_FOV = 40;
const DEFAULT_CAM_POS = new THREE.Vector3(0, 13.3, 7.9);
const TOP_CAM_POS = new THREE.Vector3(0, 13.8, 0.08);
const CAM_TARGET = new THREE.Vector3(0, -0.1, 0.12);

/**
 * マスのインデックス(0..63)を3Dワールド座標(x, z)に変換
 * row=0 が奥(-3.5)、row=7 が手前(+3.5)、col=0 が左(-3.5)、col=7 が右(+3.5)
 */
function indexToXZ(index) {
  const row = Math.floor(index / 8);
  const col = index % 8;
  return {
    x: col - 3.5,
    z: row - 3.5
  };
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

class ReversiBoard3D {
  constructor() {
    this.container = null;
    this.canvas = null;
    this.onCellClick = null;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this.boardModel = null;
    this.discTemplate = null;
    this.assetsReady = false;
    this.isVisible = false;
    this.isTopView = false;

    // 64マス管理
    this.hitMeshes = [];
    this.hintMeshes = [];
    this.discEntries = new Array(64).fill(null); // { mesh, color, anim }
    this.lastMoveMarker = null;
    this.hoverMarker = null;
    this.hoveredIndex = -1;

    // 最新の盤面スナップショット（アセット読込前に呼ばれた場合の再適用用）
    this.pendingSync = null;
    this.currentValidSet = new Set();

    // カメラ補間アニメーション
    this.camAnim = null;

    // ポインタ操作（ドラッグとタップの判別用）
    this.pointerDownPos = { x: 0, y: 0 };
    this.isPointerDown = false;

    this.rafId = null;
    this.clock = new THREE.Clock();
    this.resizeObserver = null;
  }

  init({ container, canvas, onCellClick, onStatusChange }) {
    this.container = container;
    this.canvas = canvas;
    this.onCellClick = onCellClick;
    this.onStatusChange = onStatusChange || (() => {});

    this._setupScene();
    this._setupLights();
    this._setupHitAndMarkerLayers();
    this._bindEvents();
    this._loadBlenderAssets();
    this._startLoop();
  }

  _setupScene() {
    this.scene = new THREE.Scene();

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, width / height, 0.1, 100);
    this.camera.position.copy(DEFAULT_CAM_POS);
    this.camera.lookAt(CAM_TARGET);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.copy(CAM_TARGET);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 9.0;
    this.controls.maxDistance = 24.0;
    this.controls.minPolarAngle = 0.05;
    this.controls.maxPolarAngle = Math.PI * 0.44; // 盤面の裏側に潜らないよう制限
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 0.85;
    this.controls.update();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
  }

  _setupLights() {
    // 全体のやわらかな環境光（空と地面の半球ライト）
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.95);
    this.scene.add(hemiLight);

    // メインのキーライト（影を落とす）
    const keyLight = new THREE.DirectionalLight(0xfffbeb, 2.0);
    keyLight.position.set(5.5, 13.0, 6.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 30;
    const d = 6.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);

    // クールなリムライト（黒い石の輪郭と木枠の立体感を強調）
    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.95);
    rimLight.position.set(-7.5, 7.0, -7.0);
    this.scene.add(rimLight);

    // 手前からのソフトなフィルライト
    const fillLight = new THREE.DirectionalLight(0x34d399, 0.42);
    fillLight.position.set(0, 4.0, 9.0);
    this.scene.add(fillLight);

    // 盤面下の接地感を引き立てるうっすらしたシャドウ受けプレーン
    const shadowPlaneGeo = new THREE.PlaneGeometry(24, 24);
    const shadowPlaneMat = new THREE.ShadowMaterial({ opacity: 0.35 });
    const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.60;
    shadowPlane.receiveShadow = true;
    this.scene.add(shadowPlane);
  }

  _setupHitAndMarkerLayers() {
    // 1) 64マスの透明ヒットプレーン（クリック・ホバー検出用）
    const hitGeo = new THREE.PlaneGeometry(0.95, 0.95);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });

    // 2) 合法手ヒントリング＆ドット
    const hintRingGeo = new THREE.RingGeometry(0.16, 0.24, 28);
    const hintDotGeo = new THREE.CircleGeometry(0.11, 24);

    for (let i = 0; i < 64; i++) {
      const { x, z } = indexToXZ(i);

      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.rotation.x = -Math.PI / 2;
      hitMesh.position.set(x, 0.015, z);
      hitMesh.userData.cellIndex = i;
      this.scene.add(hitMesh);
      this.hitMeshes.push(hitMesh);

      const hintGroup = new THREE.Group();
      hintGroup.position.set(x, 0.012, z);
      hintGroup.visible = false;

      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const ring = new THREE.Mesh(hintRingGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;

      const dotMat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const dot = new THREE.Mesh(hintDotGeo, dotMat);
      dot.rotation.x = -Math.PI / 2;
      dot.position.y = 0.002;

      hintGroup.add(ring);
      hintGroup.add(dot);
      this.scene.add(hintGroup);
      this.hintMeshes.push(hintGroup);
    }

    // 3) 最終手ハイライト枠
    this.lastMoveMarker = this._createCellFrame(0xf59e0b, 0.92, 0.055, 0.92);
    this.lastMoveMarker.visible = false;
    this.scene.add(this.lastMoveMarker);

    // 4) ホバーハイライト枠
    this.hoverMarker = this._createCellFrame(0x34d399, 0.90, 0.045, 0.85);
    this.hoverMarker.visible = false;
    this.scene.add(this.hoverMarker);
  }

  _createCellFrame(colorHex, size, thickness, opacity) {
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      depthWrite: false
    });
    const half = size / 2;
    const h = 0.012;

    const barH = new THREE.BoxGeometry(size, h, thickness);
    const barV = new THREE.BoxGeometry(thickness, h, size - thickness * 2);

    const top = new THREE.Mesh(barH, mat);
    top.position.set(0, 0.014, -half + thickness / 2);
    const bottom = new THREE.Mesh(barH, mat);
    bottom.position.set(0, 0.014, half - thickness / 2);
    const left = new THREE.Mesh(barV, mat);
    left.position.set(-half + thickness / 2, 0.014, 0);
    const right = new THREE.Mesh(barV, mat);
    right.position.set(half - thickness / 2, 0.014, 0);

    group.add(top, bottom, left, right);
    return group;
  }

  async _loadBlenderAssets() {
    this.onStatusChange('loading', '3Dモデル読込中...');
    const loader = new GLTFLoader();

    try {
      const [boardGltf, discGltf] = await Promise.all([
        loader.loadAsync('./assets/models/reversi_board.glb?v=9'),
        loader.loadAsync('./assets/models/reversi_disc.glb?v=9')
      ]);

      this.boardModel = boardGltf.scene;
      this.boardModel.traverse((child) => {
        if (child.isMesh) {
          child.receiveShadow = true;
          child.castShadow = true;
        }
      });
      this.scene.add(this.boardModel);

      this.discTemplate = discGltf.scene;
      this.discTemplate.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });

      this.assetsReady = true;
      this.onStatusChange('ready', '');
    } catch (err) {
      console.warn('GLBモデルの読み込みに失敗したためフォールバック3Dモデルを使用します:', err);
      this._buildFallbackAssets();
      this.assetsReady = true;
      this.onStatusChange('ready', '');
    }

    if (this.pendingSync) {
      const s = this.pendingSync;
      this.pendingSync = null;
      this.syncState(s);
    }
  }

  _buildFallbackAssets() {
    // GLB読込不可環境（file://直開きなど）向けのフォールバック3D盤面＆駒
    const group = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(9.0, 0.56, 9.0),
      new THREE.MeshStandardMaterial({ color: 0x2c1b10, roughness: 0.4 })
    );
    base.position.y = -0.30;
    base.receiveShadow = true;
    group.add(base);

    const felt = new THREE.Mesh(
      new THREE.BoxGeometry(8.0, 0.06, 8.0),
      new THREE.MeshStandardMaterial({ color: 0x0b6b45, roughness: 0.75 })
    );
    felt.position.y = -0.03;
    felt.receiveShadow = true;
    group.add(felt);

    this.boardModel = group;
    this.scene.add(group);

    const discGroup = new THREE.Group();
    const topHalf = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.4, 0.08, 36),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.25 })
    );
    topHalf.position.y = 0.04;
    topHalf.castShadow = true;

    const bottomHalf = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.4, 0.08, 36),
      new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.25 })
    );
    bottomHalf.position.y = -0.04;
    bottomHalf.castShadow = true;

    discGroup.add(topHalf, bottomHalf);
    this.discTemplate = discGroup;
  }

  _createDiscMesh(color) {
    const mesh = this.discTemplate.clone(true);
    mesh.rotation.x = color === BLACK ? 0 : Math.PI;
    return mesh;
  }

  _bindEvents() {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.isPointerDown = true;
      this.pointerDownPos.x = e.clientX;
      this.pointerDownPos.y = e.clientY;
      // ユーザーが手動操作を始めたらカメラ補間を解除
      this.camAnim = null;
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const idx = this._raycastCell(e.clientX, e.clientY);
      this._updateHover(idx);
    });

    this.canvas.addEventListener('pointerleave', () => {
      this._updateHover(-1);
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      // 移動量が小さければタップ/クリックとみなす（カメラ回転と区別）
      if (Math.hypot(dx, dy) < 9) {
        const idx = this._raycastCell(e.clientX, e.clientY);
        if (idx !== -1 && this.onCellClick) {
          this.onCellClick(idx);
        }
      }
    });
  }

  _raycastCell(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return -1;
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitMeshes, false);
    if (hits.length > 0) {
      return hits[0].object.userData.cellIndex;
    }
    return -1;
  }

  _updateHover(index) {
    this.hoveredIndex = index;
    const isValid = index !== -1 && this.currentValidSet.has(index);
    if (isValid) {
      const { x, z } = indexToXZ(index);
      this.hoverMarker.position.set(x, 0.002, z);
      this.hoverMarker.visible = true;
      this.canvas.style.cursor = 'pointer';
    } else {
      this.hoverMarker.visible = false;
      this.canvas.style.cursor = 'grab';
    }
  }

  /**
   * ゲーム状態を3D盤面へ同期する
   */
  syncState({ board, validIndices = [], showHints = true, lastMoveIndex = -1, placedIndex = -1, flippedIndices = [], forceReset = false }) {
    if (!this.assetsReady) {
      this.pendingSync = { board: new Int8Array(board), validIndices, showHints, lastMoveIndex, placedIndex, flippedIndices, forceReset };
      return;
    }

    this.currentValidSet = new Set(validIndices);
    const flipOrder = new Map();
    flippedIndices.forEach((idx, order) => flipOrder.set(idx, order));

    // ヒント表示を更新
    for (let i = 0; i < 64; i++) {
      this.hintMeshes[i].visible = showHints && this.currentValidSet.has(i);
    }

    // 最終手マーカー更新
    if (lastMoveIndex >= 0 && lastMoveIndex < 64) {
      const { x, z } = indexToXZ(lastMoveIndex);
      this.lastMoveMarker.position.set(x, 0.001, z);
      this.lastMoveMarker.visible = true;
    } else {
      this.lastMoveMarker.visible = false;
    }

    // ホバー状態の整合性更新
    this._updateHover(this.hoveredIndex);

    // 強制リセット時は既存の駒をすべて削除
    if (forceReset) {
      for (let i = 0; i < 64; i++) {
        if (this.discEntries[i]) {
          this.scene.remove(this.discEntries[i].mesh);
          this.discEntries[i] = null;
        }
      }
    }

    const now = performance.now();

    // 64マスの駒を同期
    for (let i = 0; i < 64; i++) {
      const val = board[i];
      const existing = this.discEntries[i];
      const { x, z } = indexToXZ(i);

      if (val === EMPTY) {
        if (existing) {
          this.scene.remove(existing.mesh);
          this.discEntries[i] = null;
        }
        continue;
      }

      if (!existing) {
        const mesh = this._createDiscMesh(val);
        mesh.position.set(x, DISC_REST_Y, z);
        this.scene.add(mesh);

        let anim = null;
        if (i === placedIndex && !forceReset) {
          // 上から「パチッ」と着地するドロップアニメーション
          mesh.position.y = DISC_REST_Y + 0.95;
          mesh.scale.setScalar(0.86);
          anim = {
            type: 'place',
            startTime: now,
            duration: 240,
            targetRotX: val === BLACK ? 0 : Math.PI
          };
        }

        this.discEntries[i] = { mesh, color: val, anim };
      } else if (existing.color !== val) {
        // 石の色が反転した -> 立体フリップアニメーション
        const targetRotX = val === BLACK ? 0 : Math.PI;
        const startRotX = existing.mesh.rotation.x;
        const order = flipOrder.has(i) ? flipOrder.get(i) : 0;
        const delay = Math.min(order * 48, 280);

        existing.color = val;
        existing.anim = {
          type: 'flip',
          startTime: now + delay,
          duration: 420,
          startRotX,
          targetRotX,
          tiltDir: (i % 2 === 0 ? 1 : -1) * 0.14
        };
      }
    }
  }

  setVisible(visible) {
    this.isVisible = visible;
    if (visible) {
      this.resize();
    }
  }

  resetCamera() {
    this.isTopView = false;
    this._animateCameraTo(DEFAULT_CAM_POS, CAM_TARGET, 480);
  }

  toggleTopView() {
    this.isTopView = !this.isTopView;
    const dest = this.isTopView ? TOP_CAM_POS : DEFAULT_CAM_POS;
    this._animateCameraTo(dest, CAM_TARGET, 480);
    return this.isTopView;
  }

  _animateCameraTo(destPos, destTarget, duration = 450) {
    this.camAnim = {
      startTime: performance.now(),
      duration,
      fromPos: this.camera.position.clone(),
      toPos: destPos.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: destTarget.clone()
    };
  }

  resize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    this.camera.aspect = aspect;
    // 縦長画面でも左右の盤面端が切れないよう水平視野角を維持してFOVを補正
    if (aspect < 1) {
      const baseHalfRad = THREE.MathUtils.degToRad(BASE_FOV / 2);
      const vHalfRad = Math.atan(Math.tan(baseHalfRad) / aspect);
      this.camera.fov = THREE.MathUtils.radToDeg(vHalfRad * 2);
    } else {
      this.camera.fov = BASE_FOV;
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  _updateAnimations(now, elapsed) {
    // 1) ヒントリングのやわらかな脈動
    const pulse = 1.0 + Math.sin(elapsed * 4.2) * 0.09;
    for (let i = 0; i < 64; i++) {
      const hint = this.hintMeshes[i];
      if (hint.visible) {
        hint.scale.set(pulse, 1, pulse);
      }
    }

    // 2) 各駒のドロップ / フリップアニメーション
    for (let i = 0; i < 64; i++) {
      const entry = this.discEntries[i];
      if (!entry || !entry.anim) continue;

      const anim = entry.anim;
      const elapsedMs = now - anim.startTime;
      if (elapsedMs < 0) continue;

      const t = Math.min(1, elapsedMs / anim.duration);
      const mesh = entry.mesh;

      if (anim.type === 'place') {
        const eased = easeOutCubic(t);
        // 落下＋着地時のごく小さな跳ね返り
        const bounce = t > 0.72 ? Math.sin(((t - 0.72) / 0.28) * Math.PI) * 0.06 : 0;
        mesh.position.y = DISC_REST_Y + (1 - eased) * 0.95 + bounce;
        const sc = 0.86 + eased * 0.14;
        mesh.scale.setScalar(sc);
        if (t >= 1) {
          mesh.position.y = DISC_REST_Y;
          mesh.scale.setScalar(1);
          mesh.rotation.x = anim.targetRotX;
          entry.anim = null;
        }
      } else if (anim.type === 'flip') {
        const eased = easeInOutCubic(t);
        const arc = Math.sin(t * Math.PI);
        mesh.position.y = DISC_REST_Y + arc * 0.92;
        mesh.rotation.x = anim.startRotX + (anim.targetRotX - anim.startRotX) * eased;
        mesh.rotation.z = arc * anim.tiltDir;
        if (t >= 1) {
          mesh.position.y = DISC_REST_Y;
          mesh.rotation.x = anim.targetRotX;
          mesh.rotation.z = 0;
          entry.anim = null;
        }
      }
    }

    // 3) カメラプリセット補間
    if (this.camAnim) {
      const t = Math.min(1, (now - this.camAnim.startTime) / this.camAnim.duration);
      const eased = easeInOutCubic(t);
      this.camera.position.lerpVectors(this.camAnim.fromPos, this.camAnim.toPos, eased);
      this.controls.target.lerpVectors(this.camAnim.fromTarget, this.camAnim.toTarget, eased);
      if (t >= 1) {
        this.camAnim = null;
      }
    }
  }

  _startLoop() {
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      if (!this.isVisible) return;

      const now = performance.now();
      const elapsed = this.clock.getElapsedTime();
      this._updateAnimations(now, elapsed);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    tick();
  }
}

window.Reversi3D = new ReversiBoard3D();
window.dispatchEvent(new CustomEvent('reversi3d-ready'));
