// three.js scene for <ShirtHero>. Loaded with a dynamic import so three.js never
// blocks first paint; the island shows /hero-fallback.webp until this is ready.
import {
  CanvasTexture,
  Color,
  DirectionalLight,
  Euler,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { withBase } from '../../lib/url';

// ---- Tweakable knobs ---------------------------------------------------------
/** Resting yaw: how far the chest is turned toward the viewer's right (degrees). */
export const START_YAW_DEG = 40;
/** Clockwise turn (seen from above) applied across the hero's scroll range. */
export const SCROLL_YAW_DEG = 24;
/** Idle float: vertical bob height (scene units; shirt is 2 units tall). */
export const BOB_HEIGHT = 0.045;
/** Idle float: seconds per bob cycle. */
export const BOB_PERIOD_S = 5.5;
/** Width of the chest print (scene units; shirt is 2 units tall). */
export const PRINT_WIDTH = 0.66;
/** Print center height on the shirt (scene units, 0 = middle of shirt). */
export const PRINT_Y = 0.2;
// -----------------------------------------------------------------------------

const MODEL_URL = withBase('/models/tshirt.glb');
const MAX_DPR = 2;
const FOV = 28;

export interface ShirtSceneOptions {
  designUrl: string;
  shirtColor: string;
  /** Freeze idle animation at this time (seconds) for reproducible screenshots. */
  frozenTime?: number;
}

export interface ShirtScene {
  /** Resolves once the model and print are loaded and the first frame is drawn. */
  ready: Promise<void>;
  /** Scroll progress through the hero, 0..1. */
  setProgress(p: number): void;
  setActive(active: boolean): void;
  dispose(): void;
}

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function makeShadowTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.22)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

export function createShirtScene(canvas: HTMLCanvasElement, opts: ShirtSceneOptions): ShirtScene {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
  renderer.outputColorSpace = SRGBColorSpace;
  // Khronos PBR Neutral: keeps print colors true (designed for product renders).
  renderer.toneMapping = NeutralToneMapping;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.25;
  pmrem.dispose();

  const camera = new PerspectiveCamera(FOV, 1, 0.1, 50);

  // Key from upper left-front, cool fill from right, strong rim from behind.
  const key = new DirectionalLight(0xffffff, 3.4);
  key.position.set(-4, 3.5, 3.5);
  const fill = new DirectionalLight(0xdfe8ff, 0.25);
  fill.position.set(4, 0.5, 3);
  const rim = new DirectionalLight(0xffffff, 3.2);
  rim.position.set(2.5, 3, -4);
  const rim2 = new DirectionalLight(0xffffff, 1.6);
  rim2.position.set(-3.5, 1, -3);
  scene.add(key, fill, rim, rim2);

  // Rig: float (bob) -> spin (yaw). Shirt + print live inside spin.
  const float = new Group();
  const spin = new Group();
  float.add(spin);
  scene.add(float);

  const shadowTex = makeShadowTexture();
  const shadow = new Mesh(
    new PlaneGeometry(1.6, 0.45),
    new MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.2;
  scene.add(shadow);

  const fabric = new MeshPhysicalMaterial({
    color: new Color(opts.shirtColor),
    roughness: 0.92,
    metalness: 0,
    sheen: 1,
    sheenRoughness: 0.55,
    sheenColor: new Color(0x6a6a6a),
    side: 2, // DoubleSide: the model is a single-sided shell; show the inside at the collar
  });

  let progressTarget = 0;
  let progress = 0;
  let active = true;
  let disposed = false;
  const disposables: { dispose(): void }[] = [envRT, shadowTex, shadow.geometry, shadow.material as MeshBasicMaterial, fabric];

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Fit the shirt (≈2.0 tall, ≈2.0 wide at 3/4) with breathing room on any aspect.
    const halfFov = MathUtils.degToRad(FOV / 2);
    const fitH = 2.55 / 2 / Math.tan(halfFov);
    const fitW = 2.1 / 2 / (Math.tan(halfFov) * camera.aspect);
    const dist = Math.max(fitH, fitW);
    // Portrait: the copy stacks below, so frame the shirt higher in the stage.
    const lift = camera.aspect < 0.8 ? 0.55 : 0.05;
    camera.position.set(0, dist * 0.09 - lift, dist);
    camera.lookAt(0, -lift, 0);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  const start = performance.now();
  function frame() {
    if (disposed) return;
    const t = opts.frozenTime ?? (performance.now() - start) / 1000;
    // Damped follow so wheel/trackpad steps feel eased, then ease the curve itself.
    progress += (progressTarget - progress) * (opts.frozenTime !== undefined ? 1 : 0.1);
    const yaw = START_YAW_DEG - SCROLL_YAW_DEG * easeInOutCubic(progress);
    spin.rotation.y = MathUtils.degToRad(yaw);
    const phase = (t / BOB_PERIOD_S) * Math.PI * 2;
    float.position.y = Math.sin(phase) * BOB_HEIGHT;
    float.rotation.z = Math.sin(phase * 0.5) * 0.015;
    float.rotation.x = 0.04 + Math.cos(phase) * 0.012;
    const s = 1 - float.position.y * 1.5;
    shadow.scale.set(s, s, 1);
    (shadow.material as MeshBasicMaterial).opacity = 0.9 - float.position.y * 4;
    renderer.render(scene, camera);
  }

  function updateLoop() {
    renderer.setAnimationLoop(active && !disposed && loaded ? frame : null);
  }

  let loaded = false;
  const ready = (async () => {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const texLoader = new TextureLoader();
    const [gltf, printTex] = await Promise.all([loader.loadAsync(MODEL_URL), texLoader.loadAsync(opts.designUrl)]);
    if (disposed) return;

    let shirt: Mesh | undefined;
    gltf.scene.traverse((o) => {
      if ((o as Mesh).isMesh && !shirt) shirt = o as Mesh;
    });
    if (!shirt) throw new Error('ShirtHero: no mesh in model');
    const oldMat = shirt.material as MeshPhysicalMaterial;
    oldMat.dispose();
    shirt.material = fabric;
    spin.add(gltf.scene);
    disposables.push(shirt.geometry);

    // Project the print onto the chest (decal = conforms to folds, reads as printed).
    scene.updateMatrixWorld(true);
    const ray = new Raycaster(new Vector3(0, PRINT_Y, 5), new Vector3(0, 0, -1));
    const hit = ray.intersectObject(shirt, false)[0];
    const center = hit ? hit.point : new Vector3(0, PRINT_Y, 0.3);
    const size = new Vector3(PRINT_WIDTH, PRINT_WIDTH, 0.6);
    const decalGeo = new DecalGeometry(shirt, center, new Euler(0, 0, 0), size);
    printTex.colorSpace = SRGBColorSpace;
    printTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const ink = new MeshPhysicalMaterial({
      map: printTex,
      transparent: true,
      roughness: 0.78,
      metalness: 0,
      sheen: 0.4,
      sheenRoughness: 0.6,
      sheenColor: new Color(0x444444),
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    });
    const print = new Mesh(decalGeo, ink);
    print.renderOrder = 1;
    spin.add(print);
    disposables.push(decalGeo, ink, printTex);

    loaded = true;
    resize();
    frame();
    updateLoop();
  })();

  return {
    ready,
    setProgress(p) {
      progressTarget = MathUtils.clamp(p, 0, 1);
    },
    setActive(a) {
      active = a;
      updateLoop();
    },
    dispose() {
      disposed = true;
      renderer.setAnimationLoop(null);
      ro.disconnect();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    },
  };
}
