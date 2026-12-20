/* moto-lean — Three.js render layer + fixed-timestep physics loop.
 *
 * Side camera (screen X = world X, screen Y = world Y). Bike, rider, terrain
 * and decorations are real 3D Three.js models. React only owns UI state; this
 * component owns the render loop, physics stepping and crash detection.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import {
  PHYSICS_DT, MAX_SUBSTEPS, createBike, stepPhysics, Contacts,
} from './physics';
import { Terrain } from './terrain';
import { engine, thud } from './audio';

type Phase = 'start' | 'playing' | 'crashed' | 'gameover';

interface Props {
  input: number;
  paused: boolean;
  phase: Phase;
  best: number;
  onCrash: () => void;
  onGameOver: (dist: number) => void;
  onHud: (h: { speed: number; dist: number; best: number; flips: number }) => void;
  width: number;
  height: number;
}

export interface GameCanvasAPI {
  resetBike: () => void;
}

const TAU = Math.PI * 2;
const WHEEL_R = 0.35;

function wrapAngle(a: number): number {
  a = (a % TAU + TAU) % TAU;
  return a > Math.PI ? a - TAU : a;
}
function hashNum(n: number): number {
  return Math.abs(((Math.sin(n * 127.1331 + 311.717) * 43758.5453) % 1) + 1) % 1;
}

export const GameCanvas = forwardRef<GameCanvasAPI, Props>((props, ref) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propRef = useRef<Props>(props);
  propRef.current = props;
  const apiRef = useRef<GameCanvasAPI | null>(null);

  useImperativeHandle(ref, () => apiRef.current!);

  const resetFlag = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(propRef.current.width, propRef.current.height, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x0b1626, 1);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(42, propRef.current.width / propRef.current.height, 0.1, 1200);
    camera.position.set(0, 7, 8.5);

    // Side-view camera distance from fov/aspect so a fixed world width fits the screen.
    const FOV = 42;
    const TAN_HALF_FOV = Math.tan((FOV * Math.PI / 180) / 2);
    const TARGET_WORLD_WIDTH = 55; // meters visible across the screen
    let camDist = targetCamDist(propRef.current.width / propRef.current.height);
    function targetCamDist(aspect: number): number {
      const d = TARGET_WORLD_WIDTH / (2 * TAN_HALF_FOV * aspect);
      return Math.min(Math.max(d, 14), 60);
    }

    // ---------- sky ----------
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 512; skyCanvas.height = 256;
    const skyCtx = skyCanvas.getContext('2d')!;
    const grad = skyCtx.createLinearGradient(0, 256, 0, 0);
    grad.addColorStop(0, '#5a9bd4');
    grad.addColorStop(0.45, '#9ec7ea');
    grad.addColorStop(1, '#e8f5fe');
    skyCtx.fillStyle = grad;
    skyCtx.fillRect(0, 0, 512, 256);
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(2200, 1100),
      new THREE.MeshBasicMaterial({ map: skyTex, depthWrite: false }),
    );
    sky.position.z = -420;
    sky.renderOrder = -2;
    scene.add(sky);

    // sun + glow (sprites always face the camera)
    const sunDraw = document.createElement('canvas');
    sunDraw.width = 128; sunDraw.height = 128;
    const sctx = sunDraw.getContext('2d')!;
    const sgrad = sctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    sgrad.addColorStop(0, '#fff8e0');
    sgrad.addColorStop(0.35, '#ffd54f');
    sgrad.addColorStop(1, 'rgba(255,213,79,0)');
    sctx.fillStyle = sgrad;
    sctx.fillRect(0, 0, 128, 128);
    const sunTex = new THREE.CanvasTexture(sunDraw);
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex, transparent: true, depthWrite: false }));
    sun.scale.set(70, 70, 1);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xffd54f, transparent: true, opacity: 0.35, depthWrite: false }));
    glow.scale.set(150, 150, 1);
    scene.add(sun, glow);

    // ---------- lights ----------
    const hemi = new THREE.HemisphereLight(0xbbe1fd, 0x2b3a4a, 0.55);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffe9c4, 0.85);
    dir.position.set(40, 100, 40);
    dir.castShadow = true;
    dir.shadow.mapSize.width = 1024;
    dir.shadow.mapSize.height = 1024;
    dir.shadow.camera.near = 0.5;
    dir.shadow.camera.far = 420;
    dir.shadow.camera.left = -130;
    dir.shadow.camera.right = 130;
    dir.shadow.camera.top = 110;
    dir.shadow.camera.bottom = -60;
    const dirTarget = new THREE.Object3D();
    scene.add(dirTarget);
    dir.target = dirTarget;
    scene.add(dir);

    // ---------- terrain ----------
    const terrain = new Terrain();
    const topMat = new THREE.MeshStandardMaterial({ color: 0x3a7d44, flatShading: true });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x5d4037, flatShading: true });
    const terrainMesh = new THREE.Mesh(new THREE.BufferGeometry(), [topMat, sideMat]);
    terrainMesh.receiveShadow = true;
    scene.add(terrainMesh);
    let terrainWindowLo = -9999;

    function rebuildTerrain(): void {
      const cx = propRef.current.phase === 'start' ? 12 : bike.x;
      if (Math.abs(cx - terrainWindowLo) < 45 && terrainWindowLo !== -9999) return;
      terrainWindowLo = cx;
      const lo = Math.floor(cx - 520);
      const hi = Math.floor(cx + 800);
      const step = 1.5;
      const shape = new THREE.Shape();
      let first = true;
      for (let x = lo; x <= hi; x += step) {
        const hx = terrain.height(x);
        if (first) { shape.moveTo(x, hx); first = false; }
        else shape.lineTo(x, hx);
      }
      const n = Math.floor((hi - lo) / step) + 1;
      const lastX = lo + n * step;
      shape.lineTo(lastX, terrain.height(lastX));
      shape.lineTo(lastX, terrain.height(lastX) - 2.4);
      shape.lineTo(lo, terrain.height(lo) - 2.4);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 2.4, bevelEnabled: false });
      geo.translate(0, 0, -3.0); // visible silhouette face sits behind the bike (z = 0)
      if (terrainMesh.geometry) (terrainMesh.geometry as THREE.BufferGeometry).dispose();
      terrainMesh.geometry = geo;
    }

    // ---------- decorations ----------
    const treeTrunkGeo = new THREE.CylinderGeometry(0.11, 0.14, 1.5, 10);
    const treeFoliageGeo = new THREE.ConeGeometry(0.85, 1.75, 10);
    const trunkIM = new THREE.InstancedMesh(treeTrunkGeo, new THREE.MeshStandardMaterial({ color: 0x4b3621, flatShading: true }), 400);
    const foliageIM = new THREE.InstancedMesh(treeFoliageGeo, new THREE.MeshStandardMaterial({ color: 0x2d5a27, flatShading: true }), 400);
    trunkIM.castShadow = true; trunkIM.receiveShadow = true;
    foliageIM.castShadow = true; foliageIM.receiveShadow = true;
    scene.add(trunkIM, foliageIM);

    const rockGeo = new THREE.IcosahedronGeometry(0.55, 1);
    const rockIM = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ color: 0x7a868f, flatShading: true }), 260);
    rockIM.castShadow = true; rockIM.receiveShadow = true;
    scene.add(rockIM);

    const signGeo = new THREE.PlaneGeometry(1.4, 0.95);
    const signIM = new THREE.InstancedMesh(signGeo, new THREE.MeshStandardMaterial({ color: 0xffd54f, flatShading: true }), 120);
    const postGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.0, 8);
    const postIM = new THREE.InstancedMesh(postGeo, new THREE.MeshStandardMaterial({ color: 0x5d4037, flatShading: true }), 120);
    signIM.castShadow = true; postIM.castShadow = true;
    scene.add(signIM, postIM);

    const decoTrunk: number[] = [];
    const decoFoliage: number[] = [];
    const decoRock: number[] = [];
    const decoSign: number[] = [];
    const decoPost: number[] = [];
    let decoWindowLo = -9999;

    function rebuildDecorations(): void {
      const cx = propRef.current.phase === 'start' ? 12 : bike.x;
      const lo = Math.floor(cx - 520);
      if (Math.abs(cx - decoWindowLo) < 55 && decoWindowLo !== -9999) return;
      decoWindowLo = lo;
      const hi = Math.floor(cx + 720);
      decoTrunk.length = 0; decoFoliage.length = 0;
      decoRock.length = 0; decoSign.length = 0; decoPost.length = 0;
      const cell = 21;
      for (let x = lo; x <= hi; x += cell) {
        const hx = terrain.height(x);
        const r = hashNum(x * 131 + 9);
        if (r < 0.09) {
          const s = 0.9 + 0.35 * hashNum(x * 17);
          decoTrunk.push(x, hx + 0.75 * s, 0, 0, 0, 0, 1, s, s, s);
          decoFoliage.push(x, hx + 1.2 * s, 0, 0, 0, 0, 1, s, s, s);
        } else if (r < 0.16) {
          const s = 0.5 + 0.5 * hashNum(x * 23);
          decoRock.push(x, hx + 0.3 * s, 0, 0, 0, hashNum(x * 31) * 0.6, 1, s, s, s);
        } else if (r < 0.215) {
          decoSign.push(x, hx + 0.5, 0, 0, 0, 0, 1, 1, 1, 1);
          decoPost.push(x, hx - 0.1, 0, 0, 0, 0, 1, 1, 1, 1);
        }
      }
      const upload = (im: THREE.InstancedMesh, data: number[]) => {
        const count = Math.min(data.length / 10, 400);
        im.count = count;
        const m = new THREE.Matrix4();
        const e = new THREE.Euler();
        const q = new THREE.Quaternion();
        for (let i = 0; i < count; i++) {
          const o = i * 10;
          m.compose(
            new THREE.Vector3(data[o], data[o + 1], data[o + 2]),
            q.setFromEuler(e.set(0, 0, data[o + 5])),
            new THREE.Vector3(data[o + 6], data[o + 7], data[o + 8]),
          );
          im.setMatrixAt(i, m);
        }
        im.instanceMatrix.needsUpdate = true;
      };
      upload(trunkIM, decoTrunk);
      upload(foliageIM, decoFoliage);
      upload(rockIM, decoRock);
      upload(signIM, decoSign);
      upload(postIM, decoPost);
    }

    // ---------- parallax layers ----------
    const farLayer = new THREE.Group();
    const midLayer = new THREE.Group();
    const nearLayer = new THREE.Group();
    scene.add(farLayer, midLayer, nearLayer);
    const mGeo = new THREE.ConeGeometry(1, 1, 4);
    mGeo.rotateX(Math.PI / 2);
    type LayerEntry = { mesh: THREE.Mesh; baseX: number; z: number; span: number; factor: number };
    const layers: LayerEntry[] = [];
    for (let i = 0; i < 7; i++) {
      const mesh = new THREE.Mesh(mGeo, new THREE.MeshStandardMaterial({ color: 0x9fb0c2, flatShading: true }));
      mesh.scale.set(1 + 2 * i, 0.55 + i * 0.4, 1);
      mesh.position.set(i * 760 - 1500, -30 + 12 * i, -360);
      mesh.updateMatrixWorld();
      layers.push({ mesh, baseX: mesh.position.x, z: -360, span: 760 * 6, factor: 0.12 });
      farLayer.add(mesh);
    }
    for (let i = 0; i < 10; i++) {
      const mesh = new THREE.Mesh(mGeo, new THREE.MeshStandardMaterial({ color: 0x7c8fa1, flatShading: true }));
      mesh.scale.set(0.7 + i * 0.35, 0.4 + i * 0.25, 1);
      mesh.position.set(i * 420 - 1100, -45 + 8 * i, -180);
      mesh.updateMatrixWorld();
      layers.push({ mesh, baseX: mesh.position.x, z: -180, span: 420 * 8, factor: 0.30 });
      midLayer.add(mesh);
    }
    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(mGeo, new THREE.MeshStandardMaterial({ color: 0x5b6e84, flatShading: true }));
      mesh.scale.set(0.45 + i * 0.2, 0.3 + i * 0.15, 1);
      mesh.position.set(i * 260 - 900, -55 + 5 * i, -75);
      mesh.updateMatrixWorld();
      layers.push({ mesh, baseX: mesh.position.x, z: -75, span: 260 * 11, factor: 0.52 });
      nearLayer.add(mesh);
    }

    function updateParallax(cx: number): void {
      for (const lm of layers) {
        let x = lm.baseX - cx * lm.factor;
        const half = lm.span / 2;
        while (x < cx - half) x += lm.span;
        while (x > cx + half) x -= lm.span;
        lm.mesh.position.x = x;
      }
    }

    // ---------- bike ----------
    const bike = createBike();
    const contacts: Contacts = {
      f: { grounded: false, penetration: 0, fx: 0, fy: 0, tx: 0, ty: 0, nx: 0, ny: 1, slip: 0, normalForce: 0 },
      r: { grounded: false, penetration: 0, fx: 0, fy: 0, tx: 0, ty: 0, nx: 0, ny: 1, slip: 0, normalForce: 0 },
    };

    const bikeGroup = new THREE.Group();
    scene.add(bikeGroup);

    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 0.5, 0.34),
      new THREE.MeshStandardMaterial({ color: 0xe53935, flatShading: true }),
    );
    chassis.castShadow = true; chassis.receiveShadow = true;
    chassis.position.set(0, 0.2, 0);
    bikeGroup.add(chassis);

    const tank = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.34, 0.26),
      new THREE.MeshStandardMaterial({ color: 0x111827, flatShading: true }),
    );
    tank.castShadow = true;
    tank.position.set(-0.18, 0.48, 0);
    bikeGroup.add(tank);

    const wheelGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.24, 24);
    wheelGeo.rotateX(Math.PI / 2);
    const wheelGeo2 = new THREE.CylinderGeometry(WHEEL_R * 0.72, WHEEL_R * 0.72, 0.2, 24);
    wheelGeo2.rotateX(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, flatShading: true });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x37474f, flatShading: true });
    const wheelF = new THREE.Mesh(wheelGeo, wheelMat);
    const rimF = new THREE.Mesh(wheelGeo2, rimMat);
    const wheelRb = new THREE.Mesh(wheelGeo, wheelMat);
    const rimR = new THREE.Mesh(wheelGeo2, rimMat);
    for (const w of [wheelF, rimF, wheelRb, rimR]) {
      w.castShadow = true; w.receiveShadow = true;
    }
    bikeGroup.add(wheelF, rimF, wheelRb, rimR);

    const strutGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.6, 8);
    const strutMat = new THREE.MeshStandardMaterial({ color: 0x90a4ae, flatShading: true });
    const fork = new THREE.Mesh(strutGeo, strutMat);
    const swing = new THREE.Mesh(strutGeo, strutMat);
    fork.castShadow = true; swing.castShadow = true;
    bikeGroup.add(fork, swing);

    const rider = new THREE.Group();
    bikeGroup.add(rider);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.62, 0.28), new THREE.MeshStandardMaterial({ color: 0x1b5e20, flatShading: true }));
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), new THREE.MeshStandardMaterial({ color: 0xffd54f, flatShading: true }));
    const armF = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.18), new THREE.MeshStandardMaterial({ color: 0x1b5e20, flatShading: true }));
    const armB = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 0.18), new THREE.MeshStandardMaterial({ color: 0x145319, flatShading: true }));
    const legF = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.55, 0.2), new THREE.MeshStandardMaterial({ color: 0x222, flatShading: true }));
    const legB = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.55, 0.2), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, flatShading: true }));
    for (const m of [torso, head, armF, armB, legF, legB]) {
      m.castShadow = true; m.receiveShadow = true;
      rider.add(m);
    }
    torso.position.set(0, 0.42, 0);
    head.position.set(0, 0.82, 0);
    armF.position.set(0.2, 0.62, 0.08); armF.rotation.z = 0.6;
    armB.position.set(-0.2, 0.62, -0.08); armB.rotation.z = -0.6;
    legF.position.set(0.14, 0.06, 0.06);
    legB.position.set(-0.14, 0.06, -0.06);

    // ---------- particles (dust) ----------
    const PART_MAX = 400;
    const pPos = new Float32Array(PART_MAX * 3);
    const pVel = new Float32Array(PART_MAX * 2);
    const pLife = new Float32Array(PART_MAX);
    const pAge = new Float32Array(PART_MAX);
    let pCount = 0;
    let emitDustTimer = 0;
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    const pMat = new THREE.PointsMaterial({ color: 0xd4a373, size: 2.6, transparent: true, opacity: 0.65, sizeAttenuation: false });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    function spawnDust(x: number, y: number, n: number, speed: number): void {
      for (let i = 0; i < n && pCount < PART_MAX; i++) {
        const idx = pCount++;
        pPos[idx * 3] = x + (Math.random() - 0.5) * 0.4;
        pPos[idx * 3 + 1] = y;
        pPos[idx * 3 + 2] = 0;
        const dir = speed > 0 ? 1 : -1;
        pVel[idx * 2] = (Math.abs(speed) * 0.25 + Math.random() * 1.2) * dir + (Math.random() - 0.5) * 0.8;
        pVel[idx * 2 + 1] = -1.2 - Math.random() * 1.6;
        pLife[idx] = 0.35 + Math.random() * 0.45;
        pAge[idx] = 0;
      }
    }

    function updateParticles(dt: number): void {
      for (let i = 0; i < pCount; i++) {
        pAge[i] += dt;
        if (pAge[i] >= pLife[i]) {
          pCount--;
          if (i < pCount) {
            pPos[i * 3] = pPos[pCount * 3];
            pPos[i * 3 + 1] = pPos[pCount * 3 + 1];
            pPos[i * 3 + 2] = pPos[pCount * 3 + 2];
            pVel[i * 2] = pVel[pCount * 2];
            pVel[i * 2 + 1] = pVel[pCount * 2 + 1];
            pLife[i] = pLife[pCount];
            pAge[i] = pAge[pCount];
            i--;
          }
          continue;
        }
        const idx = i * 3;
        pPos[idx] += pVel[i * 2] * dt;
        pPos[idx + 1] += pVel[i * 2 + 1] * dt;
        pVel[i * 2 + 1] += 14 * dt;
        pPos[idx + 2] = 0;
      }
      pGeo.setDrawRange(0, pCount);
      pGeo.attributes.position.needsUpdate = true;
      particles.visible = pCount > 0;
    }

    // ---------- loop state ----------
    let last = performance.now();
    let acc = 0;
    let animId = 0;
    let slowMo = 0;
    let crashReported = false;
    let crashPending = false;
    let prevGrounded = false;
    let prevAngle = 0;
    let unwrapped = 0;
    let flipAcc = 0;
    let flips = 0;
    let riderLean = 0;
    let rollF = 0;
    let rollR = 0;
    let lastHud = { speed: -1, dist: -1, best: -1, flips: -1 };

    const camPos = new THREE.Vector3(0, 7, 8.5);
    const shakeV = new THREE.Vector3();
    let shake = 0;

    function resetBike(): void {
      Object.assign(bike, createBike());
      const h0 = terrain.height(0);
      bike.x = 0; bike.y = h0 + 1.5;
      prevAngle = 0; unwrapped = 0; flipAcc = 0; flips = 0; riderLean = 0;
      rollF = 0; rollR = 0;
      crashReported = false; crashPending = false; slowMo = 0;
      prevGrounded = false;
      rebuildTerrain();
      rebuildDecorations();
    }
    apiRef.current = { resetBike };

    function detectCrash(): boolean {
      const b = bike;
      if (Math.abs(wrapAngle(b.angle)) <= 1.72) return false; // not past vertical
      const c = Math.cos(b.angle);
      const s = Math.sin(b.angle);
      const lean = riderLean;
      const hlx = 0.06 * Math.sin(lean);
      const hly = 1.72 + 0.12 * (1 - Math.cos(lean));
      const hx = b.x + c * hlx - s * hly;
      const hy = b.y + s * hlx + c * hly;
      if (hy < terrain.height(hx) - 0.25) return true;
      const ftX = b.x - s * 0.55;
      const ftY = b.y + c * 0.55;
      if (ftY < terrain.height(ftX) - 0.2) return true;
      return false;
    }

    function updateVisuals(): void {
      const b = bike;
      const c = Math.cos(b.angle);
      const s = Math.sin(b.angle);

      bikeGroup.position.set(b.x, b.y, 0);
      bikeGroup.rotation.z = b.angle;
      chassis.position.set(0, 0.2, 0);

      const upX = -s;
      const upY = c;
      const fAxleX = b.x + c * 0.62 + s * 0.32; // lx=+0.62, ly=-0.32
      const fAxleY = b.y + s * 0.62 - c * 0.32;
      const rAxleX = b.x - c * 0.62 + s * 0.32;
      const rAxleY = b.y - s * 0.62 - c * 0.32;

      const fwX = fAxleX - upX * (b.sf * 0.30);
      const fwY = fAxleY - upY * (b.sf * 0.30);
      const rwX = rAxleX - upX * (b.sr * 0.30);
      const rwY = rAxleY - upY * (b.sr * 0.30);

      wheelF.position.set(fwX, fwY, 0);
      rimF.position.set(fwX, fwY, 0);
      wheelRb.position.set(rwX, rwY, 0);
      rimR.position.set(rwX, rwY, 0);
      wheelF.rotation.z = b.angle + rollF;
      rimF.rotation.z = b.angle + rollF;
      wheelRb.rotation.z = b.angle + rollR;
      rimR.rotation.z = b.angle + rollR;

      const fmx = b.x + c * 0.62 - s * 0.05;
      const fmy = b.y + s * 0.62 + c * 0.05;
      const fdx = fwX - fmx;
      const fdy = fwY - fmy;
      const flen = Math.hypot(fdx, fdy);
      fork.position.set((fmx + fwX) / 2, (fmy + fwY) / 2, 0);
      fork.rotation.z = Math.atan2(fdx, fdy);
      fork.scale.set(1, Math.max(flen, 0.05) / 0.6, 1);

      const rmx = b.x - c * 0.62 - s * 0.05;
      const rmy = b.y - s * 0.62 + c * 0.05;
      const rdx = rwX - rmx;
      const rdy = rwY - rmy;
      const rlen = Math.hypot(rdx, rdy);
      swing.position.set((rmx + rwX) / 2, (rmy + rwY) / 2, 0);
      swing.rotation.z = Math.atan2(rdx, rdy);
      swing.scale.set(1, Math.max(rlen, 0.05) / 0.6, 1);

      const accelReaction = b.grounded && propRef.current.input === 0 && b.vx < 25 ? 0.1 : 0;
      const targetLean = propRef.current.input * 0.5 + accelReaction;
      riderLean += (targetLean - riderLean) * 0.12;
      const rl = riderLean;
      rider.rotation.z = b.angle + rl;
      head.position.set(0.06 * Math.sin(rl), 0.82 + Math.min(Math.max(-(b.vy * 0.06), -0.35), 0.35), 0);
      torso.rotation.z = rl * 0.4;
    }

    function frame(now: number): void {
      const props = propRef.current;
      const dt = Math.min((now - last) / 1000, 0.25);
      last = now;

      if (resetFlag.current) {
        resetFlag.current = false;
        resetBike();
      }

      const playing = props.phase === 'playing' || props.phase === 'crashed' || props.phase === 'start';
      const stepDt = slowMo > 0 ? PHYSICS_DT * 0.3 : PHYSICS_DT;
      const input = (props.phase === 'playing' && !props.paused) ? props.input : 0;
      const stepping = playing && !props.paused;

      acc += dt;
      let steps = Math.floor(acc / stepDt);
      if (steps > MAX_SUBSTEPS) steps = MAX_SUBSTEPS;
      for (let i = 0; i < steps; i++) {
        stepPhysics(bike, stepping ? input : 0, terrain, contacts);
      }
      acc -= steps * stepDt;

      if (slowMo > 0) {
        slowMo -= dt;
        if (slowMo <= 0) { slowMo = 0; crashPending = true; }
      }
      if (crashPending) {
        crashPending = false;
        const dist = Math.floor(Math.max(0, bike.x));
        props.onGameOver(dist);
      }

      if (stepping) {
        const delta = wrapAngle(bike.angle - prevAngle);
        prevAngle = bike.angle;
        unwrapped += delta;
        if (!bike.grounded) {
          flipAcc += Math.abs(delta);
          while (flipAcc >= TAU) { flipAcc -= TAU; flips += 1; }
        }

        if (props.phase === 'playing' && !crashReported && slowMo <= 0 && detectCrash()) {
          crashReported = true;
          slowMo = 2.2;
          props.onCrash();
        }

        const groundedNow = bike.grounded;
        if (groundedNow && !prevGrounded && bike.vy < -4.5) {
          thud(-bike.vy);
          const impact = Math.min(1, (-bike.vy - 4.5) / 10);
          spawnDust((contacts.f.grounded ? contacts.f.tx : contacts.r.tx),
            Math.min(contacts.f.ty, contacts.r.ty),
            12 + Math.floor(impact * 40), bike.vx);
          shake = Math.min(1, impact * 1.2);
        }
        prevGrounded = groundedNow;

        if (groundedNow && Math.abs(bike.vx) > 4) {
          emitDustTimer += stepDt;
          while (emitDustTimer > 0.05) {
            emitDustTimer -= 0.05;
            const cx = contacts.f.grounded ? contacts.f.tx : (contacts.r.grounded ? contacts.r.tx : bike.x);
            const cy = Math.min(contacts.f.ty, contacts.r.ty);
            spawnDust(cx, cy, 1, bike.vx);
          }
        }

        const rollTargetF = contacts.f.grounded ? -(contacts.f.slip / WHEEL_R) : bike.wf * 0.98;
        const rollTargetR = contacts.r.grounded ? -(contacts.r.slip / WHEEL_R) : bike.wr * 0.98;
        rollF += (rollTargetF - rollF) * 0.25;
        rollR += (rollTargetR - rollR) * 0.25;

        const LEAD = 5;
        const CAM_HEIGHT = 3.5;
        const LOOKAT_HEIGHT = 1.5;
        const targetCamX = bike.x + LEAD;        // lookAt X equals camera X (< 2m apart) -> no world tilt
        const targetCamY = bike.y + CAM_HEIGHT;
        camPos.x += (targetCamX - camPos.x) * 0.22;
        camPos.y += (targetCamY - camPos.y) * 0.22;
        if (shake > 0.015) {
          shakeV.set((Math.random() - 0.5) * shake * 0.5, (Math.random() - 0.5) * shake * 0.6, 0);
          shake *= 0.88;
        } else {
          shake = 0;
        }
        camera.position.set(camPos.x + shakeV.x, camPos.y + shakeV.y, camDist);
        camera.lookAt(bike.x + LEAD, bike.y + LOOKAT_HEIGHT, 0);

        sun.position.set(camera.position.x - 220, camera.position.y + 80, camera.position.z - 320);
        glow.position.copy(sun.position);

        dir.position.set(bike.x + 55, 110, 50);
        dirTarget.position.set(bike.x, 2, 0);
        dirTarget.updateMatrixWorld();

        if (Math.abs(bike.x - terrainWindowLo) > 45) rebuildTerrain();
        if (Math.abs(bike.x - decoWindowLo) > 55) rebuildDecorations();

        updateParticles(dt);

        const speedKmh = Math.max(0, bike.vx) * 3.6;
        const dist = Math.floor(Math.max(0, bike.x));
        if (speedKmh !== lastHud.speed || dist !== lastHud.dist || flips !== lastHud.flips || props.best !== lastHud.best) {
          lastHud = { speed: speedKmh, dist, best: props.best, flips };
          props.onHud({ speed: speedKmh, dist, best: props.best, flips });
        }
        engine(speedKmh, now);
      }

      updateVisuals();
      updateParallax(camera.position.x);
      renderer.render(scene, camera);

      animId = requestAnimationFrame(frame);
    }

    resetBike();
    last = performance.now();
    animId = requestAnimationFrame(frame);

    const onResize = () => {
      const p = propRef.current;
      renderer.setSize(p.width, p.height, false);
      camera.aspect = p.width / p.height;
      camera.updateProjectionMatrix();
      camDist = targetCamDist(p.width / p.height);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
      if (terrainMesh.geometry) (terrainMesh.geometry as THREE.BufferGeometry).dispose();
    };
  }, []); // intentionally stable: props read through propRef

  return (
    <canvas
      ref={canvasRef}
      className="game-canvas"
      style={{ width: '100%', height: '100%', display: 'block' }}
    />
  );
});
