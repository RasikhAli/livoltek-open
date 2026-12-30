import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DashboardSnapshot } from '../../server/types';
import {
  createEnergyFlowMaterial,
  createEnvironmentMap,
} from './textures';
import {
  getLightingPhase,
  getLocalHourFloat,
  resolveQualityTier,
  type AnchoredLabelPos,
  type CameraPresetId,
  type EnvironmentMode,
  type LightingPhase,
  type QualityTier,
  type ResolvedQualityTier,
  type SceneDeviceId,
  type ScenePerfStats,
} from './types';

interface EnergyPathRuntime {
  id: 'solarToInv' | 'gridToInv' | 'invToBat' | 'invToHouse';
  shaderMat: THREE.ShaderMaterial;
  targetSpeed: number;
  currentSpeed: number;
  targetIntensity: number;
  currentIntensity: number;
  phase: number;
  connectedDevices: SceneDeviceId[];
}

const CAMERA_PRESETS: Record<CameraPresetId | 'house', { pos: THREE.Vector3; target: THREE.Vector3 }> = {
  property: { pos: new THREE.Vector3(14.3, 9.5, 15.6), target: new THREE.Vector3(0.45, 1.48, -0.05) },
  house: { pos: new THREE.Vector3(4.8, 5.2, 9.8), target: new THREE.Vector3(-1.15, 2.2, -0.45) },
  solar: { pos: new THREE.Vector3(3.4, 7.6, 5.8), target: new THREE.Vector3(-0.22, 4.95, -0.55) },
  inverter: { pos: new THREE.Vector3(3.2, 2.15, 3.25), target: new THREE.Vector3(1.78, 1.42, 0.1) },
  battery: { pos: new THREE.Vector3(4.55, 1.85, 3.15), target: new THREE.Vector3(2.96, 1.08, 0.22) },
  grid: { pos: new THREE.Vector3(8.1, 5.6, 1.9), target: new THREE.Vector3(4.95, 2.7, -2.55) },
  topdown: { pos: new THREE.Vector3(0.55, 23.5, 1.6), target: new THREE.Vector3(0.55, 0.8, 0.05) },
};

const LABEL_ANCHORS: Record<SceneDeviceId, THREE.Vector3> = {
  solar: new THREE.Vector3(-0.22, 6.25, -0.58),
  house: new THREE.Vector3(-2.65, 5.1, 1.6),
  inverter: new THREE.Vector3(1.78, 2.55, 0.12),
  battery: new THREE.Vector3(2.96, 2.35, 0.22),
  grid: new THREE.Vector3(5.15, 5.65, -2.55),
};

const POWER_DEADBAND_KW = 0.015;

function nonlinearSpeed(kw: number): number {
  const abs = Math.abs(kw);
  if (abs < POWER_DEADBAND_KW) return 0;
  return Math.min(1.15, 0.22 + Math.pow(abs, 0.62) * 0.42);
}

function nonlinearIntensity(kw: number): number {
  const abs = Math.abs(kw);
  if (abs < POWER_DEADBAND_KW) return 0;
  return Math.min(1.0, 0.38 + Math.pow(abs / 3.0, 0.55) * 0.62);
}

export interface EnergySceneCallbacks {
  onSelectDevice?: (id: SceneDeviceId | null) => void;
  onPerfStats?: (stats: ScenePerfStats) => void;
  onAnchorUpdate?: (anchors: AnchoredLabelPos[]) => void;
  onLoaded?: () => void;
}

export class EnergySceneEngine {
  private container: HTMLElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1.6, 0.2, 120);
  private controls: OrbitControls | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private perfWindowStartMs = 0;
  private perfFrames = 0;
  private anchorTimerMs = 0;
  private contextLost = false;
  private disposed = false;

  private quality: ResolvedQualityTier = 'balanced';
  private theme: 'dark' | 'light' = 'dark';
  private envMode: EnvironmentMode = 'auto';
  private overrideHourFloat: number | null = null;
  private lighting: LightingPhase = 'day';
  private batteryCutaway = true;
  private paused = false;

  private snapshot: DashboardSnapshot | null = null;
  private selectedDevice: SceneDeviceId | null = null;
  private callbacks: EnergySceneCallbacks;

  private deviceGroups = new Map<SceneDeviceId, THREE.Object3D>();
  private batteryDoor: THREE.Object3D | null = null;
  private selectionRing: THREE.Mesh | null = null;
  private loadedTextures: THREE.Texture[] = [];

  // Dynamic sky & lighting
  private skyMat: THREE.ShaderMaterial | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private sunLight: THREE.DirectionalLight | null = null;
  private rimLight: THREE.DirectionalLight | null = null;
  private sconceLights: THREE.PointLight[] = [];
  private envTex: THREE.Texture | null = null;

  // Dynamic telemetry-driven materials & meshes
  private interiorMats: THREE.MeshStandardMaterial[] = [];
  private sconceMats: THREE.MeshStandardMaterial[] = [];
  private glassWindowMats: THREE.MeshStandardMaterial[] = [];
  private solarMat: THREE.MeshStandardMaterial | null = null;
  private invLedMat: THREE.MeshStandardMaterial | null = null;
  private invLcdCanvas: HTMLCanvasElement | null = null;
  private invLcdTex: THREE.CanvasTexture | null = null;
  private invLcdLastKey = '';
  private nightStars: THREE.Points | null = null;
  private nightMoon: THREE.Mesh | null = null;
  private cloudGroup: THREE.Group | null = null;
  private rainLines: THREE.LineSegments | null = null;
  private rainSpeed = 0;
  private dynamicSolarGroup: THREE.Group | null = null;
  private configuredPanelCount: number | null = null;
  private baseSunIntensity = 2.65;
  private socBarFill: THREE.Mesh | null = null;
  private socBarMat: THREE.MeshStandardMaterial | null = null;
  private offGridTick: THREE.Mesh | null = null;
  private mainsTick: THREE.Mesh | null = null;
  private recoveryTick: THREE.Mesh | null = null;
  private socRailGroup: THREE.Group | null = null;

  private paths: EnergyPathRuntime[] = [];
  private flightGoalPos: THREE.Vector3 | null = null;
  private flightGoalTarget: THREE.Vector3 | null = null;
  private raycaster = new THREE.Raycaster();
  private pointerDownXY = { x: 0, y: 0 };
  private projVec = new THREE.Vector3();

  constructor(callbacks: EnergySceneCallbacks = {}) {
    this.callbacks = callbacks;
  }

  mount(
    container: HTMLElement,
    opts: {
      quality: QualityTier;
      theme: 'dark' | 'light';
      batteryCutaway: boolean;
      envMode?: EnvironmentMode;
    }
  ): void {
    this.container = container;
    this.quality = resolveQualityTier(opts.quality);
    this.theme = opts.theme;
    this.batteryCutaway = opts.batteryCutaway;
    this.envMode = opts.envMode ?? 'auto';

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(240, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: this.quality !== 'low',
      powerPreference: this.quality === 'low' ? 'low-power' : 'high-performance',
      alpha: false,
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(this.getTargetDpr());
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = this.quality !== 'low';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = renderer;

    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    this.camera.aspect = width / height;
    this.camera.position.copy(CAMERA_PRESETS.property.pos);
    this.camera.updateProjectionMatrix();

    const controls = new OrbitControls(this.camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.target.copy(CAMERA_PRESETS.property.target);
    controls.minDistance = 3.4;
    controls.maxDistance = 28;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minPolarAngle = 0.14;
    controls.update();
    controls.addEventListener('start', () => {
      this.flightGoalPos = null;
      this.flightGoalTarget = null;
    });
    this.controls = controls;

    this.buildSkyDome();
    this.buildNightSkyElements();
    this.buildWeatherEffects();
    this.buildGroundContactShadow();
    this.buildLights();
    this.buildSelectionRing();
    this.buildInverterLedAndBatteryGauge();
    this.buildEnergyConduits();
    this.applyLightingAndTheme();

    // Load genuine binary GLB architectural & equipment models!
    void this.loadGlbAssets();

    renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
    renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    document.addEventListener('visibilitychange', this.handleVisibility);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.lastFrameMs = performance.now();
    this.perfWindowStartMs = this.lastFrameMs;
    this.loop(this.lastFrameMs);
  }

  private getTargetDpr(): number {
    const raw = window.devicePixelRatio || 1;
    if (this.quality === 'low') return Math.min(raw, 1);
    if (this.quality === 'balanced') return Math.min(raw, 1.5);
    return Math.min(raw, 2);
  }

  private buildSkyDome(): void {
    const skyGeo = new THREE.SphereGeometry(62, 24, 16);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x88b4e3) },
        uHorizon: { value: new THREE.Color(0xeef4fa) },
        uBottom: { value: new THREE.Color(0xcad6e2) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uBottom;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          vec3 col = h >= 0.0
            ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.58))
            : mix(uHorizon, uBottom, clamp(-h * 3.0, 0.0, 1.0));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, this.skyMat));
  }

  private buildNightSkyElements(): void {
    // Subtle deterministic starfield (no random flicker on remount)
    const count = 220;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const seed = (i + 1) * 12.9898;
      const u = (Math.sin(seed * 78.233) * 43758.5453) % 1;
      const v = (Math.sin(seed * 39.425) * 24634.6345) % 1;
      const theta = Math.abs(u) * Math.PI * 2;
      const phi = 0.18 + Math.abs(v) * (Math.PI * 0.36);
      const r = 52;
      pos[i * 3] = r * Math.cos(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.sin(phi) + 4;
      pos[i * 3 + 2] = r * Math.cos(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xdce8ff,
      size: 0.56,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.nightStars = new THREE.Points(geo, mat);
    this.scene.add(this.nightStars);

    // Subtle soft full moon disc positioned opposite the architectural key light
    const moonGeo = new THREE.CircleGeometry(1.75, 32);
    const moonMat = new THREE.MeshBasicMaterial({
      color: 0xeef3ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const moon = new THREE.Mesh(moonGeo, moonMat);
    moon.position.set(-18, 13.5, -34);
    moon.lookAt(0, 0, 0);
    this.nightMoon = moon;
    this.scene.add(moon);
  }

  private buildWeatherEffects(): void {
    // Minimal architectural cloud puffs (ONLY shown when real Open-Meteo cloudCoverPct >= 25%)
    const clouds = new THREE.Group();
    clouds.visible = false;
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xe6edf5,
      roughness: 0.96,
      metalness: 0,
      transparent: true,
      opacity: 0.72,
    });
    const puffSpecs: Array<[number, number, number, number]> = [
      [-6.5, 11.4, -7.2, 1.05],
      [-5.3, 11.7, -7.0, 0.85],
      [-4.2, 11.3, -7.4, 0.75],
      [4.5, 12.1, -9.0, 1.15],
      [5.9, 12.4, -8.7, 0.9],
      [7.1, 11.9, -9.1, 0.78],
      [-1.2, 12.8, -11.5, 1.2],
      [0.3, 13.0, -11.2, 0.95],
    ];
    const puffGeo = new THREE.IcosahedronGeometry(1, 2);
    for (const [x, y, z, s] of puffSpecs) {
      const m = new THREE.Mesh(puffGeo, cloudMat);
      m.position.set(x, y, z);
      m.scale.set(s * 1.45, s * 0.56, s * 0.95);
      clouds.add(m);
    }
    this.cloudGroup = clouds;
    this.scene.add(clouds);

    // Subtle rain streaks (ONLY shown when real Open-Meteo weather code indicates rain/drizzle/storm)
    const dropCount = 140;
    const pos = new Float32Array(dropCount * 6);
    for (let i = 0; i < dropCount; i++) {
      const seed = (i + 1) * 19.31;
      const rx = (Math.sin(seed * 41.7) * 0.5) * 15;
      const rz = (Math.sin(seed * 27.3) * 0.5) * 13;
      const ry = Math.abs(Math.sin(seed * 13.1)) * 11;
      pos[i * 6] = rx;
      pos[i * 6 + 1] = ry;
      pos[i * 6 + 2] = rz;
      pos[i * 6 + 3] = rx - 0.08;
      pos[i * 6 + 4] = ry - 0.58;
      pos[i * 6 + 5] = rz;
    }
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const rMat = new THREE.LineBasicMaterial({
      color: 0x93c5fd,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const rain = new THREE.LineSegments(rGeo, rMat);
    rain.visible = false;
    this.rainLines = rain;
    this.scene.add(rain);
  }

  private rebuildDynamicSolarPanels(count: number | null): void {
    const glbSolar = this.deviceGroups.get('solar');
    if (this.dynamicSolarGroup) {
      this.dynamicSolarGroup.traverse((o) => {
        if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose();
      });
      this.scene.remove(this.dynamicSolarGroup);
      this.dynamicSolarGroup = null;
    }
    if (!count || count <= 0 || count === 10) {
      if (glbSolar) glbSolar.visible = true;
      return;
    }
    if (glbSolar) glbSolar.visible = false;

    const clamped = Math.max(1, Math.min(24, Math.round(count)));
    const group = new THREE.Group();
    // Same roof deck footprint as GLB solar array
    const cols = clamped <= 4 ? clamped : Math.min(6, Math.ceil(Math.sqrt(clamped * 1.6)));
    const rows = Math.ceil(clamped / cols);
    const totalW = Math.min(3.55, cols * 0.62);
    const totalD = Math.min(2.2, rows * 0.92);
    const pw = totalW / cols - 0.06;
    const pd = totalD / rows - 0.08;
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.72, roughness: 0.35 });
    const cellMat = this.solarMat ?? new THREE.MeshStandardMaterial({ color: 0x10213d, metalness: 0.65, roughness: 0.18 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.6, roughness: 0.45 });

    const baseX = -0.22;
    const baseY = 4.62;
    const baseZ = -0.58;
    let placed = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (placed >= clamped) break;
        const px = baseX - totalW / 2 + (c + 0.5) * (totalW / cols);
        const pz = baseZ - totalD / 2 + (r + 0.5) * (totalD / rows);
        const tilt = 0.24;
        const pGroup = new THREE.Group();
        pGroup.position.set(px, baseY + 0.36, pz);
        pGroup.rotation.x = tilt;
        pGroup.userData.deviceId = 'solar';

        const frame = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.036, pd), frameMat);
        frame.castShadow = true;
        frame.receiveShadow = true;
        frame.userData.deviceId = 'solar';
        pGroup.add(frame);

        const cell = new THREE.Mesh(new THREE.PlaneGeometry(pw - 0.04, pd - 0.04), cellMat);
        cell.rotation.x = -Math.PI / 2;
        cell.position.y = 0.02;
        cell.userData.deviceId = 'solar';
        pGroup.add(cell);

        group.add(pGroup);

        // Simple rear/front galvanized strut legs grounded on concrete deck
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.36, 0.035), legMat);
        leg.position.set(px, baseY + 0.18, pz - pd * 0.25);
        leg.userData.deviceId = 'solar';
        group.add(leg);
        placed++;
      }
    }
    this.dynamicSolarGroup = group;
    this.scene.add(group);
  }

  private buildGroundContactShadow(): void {
    // Soft radial ambient occlusion drop shadow under the architectural plinth
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(256, 256, 60, 256, 256, 248);
    g.addColorStop(0, 'rgba(8, 12, 20, 0.55)');
    g.addColorStop(0.55, 'rgba(8, 12, 20, 0.25)');
    g.addColorStop(1, 'rgba(8, 12, 20, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    const tex = new THREE.CanvasTexture(c);
    this.loadedTextures.push(tex);
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(19.5, 16.0),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(0.55, -0.34, 0.05);
    this.scene.add(plane);
  }

  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0xd8ebff, 0x3b4252, 1.15);
    this.scene.add(hemi);
    this.hemiLight = hemi;

    const sun = new THREE.DirectionalLight(0xfff7e6, 2.55);
    sun.position.set(11, 16, 10);
    if (this.quality !== 'low') {
      sun.castShadow = true;
      const mapSize = this.quality === 'high' || this.quality === 'ultra' ? 2048 : 1024;
      sun.shadow.mapSize.set(mapSize, mapSize);
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 42;
      const d = 10.5;
      sun.shadow.camera.left = -d;
      sun.shadow.camera.right = d;
      sun.shadow.camera.top = d;
      sun.shadow.camera.bottom = -d;
      sun.shadow.bias = -0.00035;
      sun.shadow.normalBias = 0.025;
    }
    this.scene.add(sun);
    this.sunLight = sun;

    const rim = new THREE.DirectionalLight(0x9bc5f5, 0.78);
    rim.position.set(-12, 8, -11);
    this.scene.add(rim);
    this.rimLight = rim;

    // Warm exterior architectural point lights for twilight/night illumination
    const p1 = new THREE.PointLight(0xffcf88, 0, 6.5, 1.5);
    p1.position.set(-0.5, 1.9, 1.85); // entrance porch downlight
    const p2 = new THREE.PointLight(0xffcf88, 0, 5.5, 1.5);
    p2.position.set(1.78, 2.1, 0.65); // equipment wall task light
    const p3 = new THREE.PointLight(0xffcf88, 0, 5.0, 1.6);
    p3.position.set(-0.3, 1.7, 4.3); // main gate pier glow
    this.scene.add(p1, p2, p3);
    this.sconceLights = [p1, p2, p3];
  }

  private buildSelectionRing(): void {
    const geo = new THREE.RingGeometry(0.95, 1.1, 48);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.085;
    ring.visible = false;
    this.scene.add(ring);
    this.selectionRing = ring;
  }

  private buildInverterLedAndBatteryGauge(): void {
    // Live LED indicator bar across top of Livoltek GF1 faceplate
    this.invLedMat = new THREE.MeshStandardMaterial({
      color: 0x42d392,
      emissive: 0x42d392,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.024, 0.022), this.invLedMat);
    led.position.set(1.78, 1.862, 0.21);
    this.scene.add(led);

    // Live dynamic LCD screen texture aligned precisely to the inverter_face.png bezel cutout
    // (facePlane center y=1.50, h=0.98, w=0.64, z=0.202; cutout x=[118..394]/512, y=[152..266]/768)
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    this.invLcdCanvas = c;
    const lcdTex = new THREE.CanvasTexture(c);
    lcdTex.colorSpace = THREE.SRGBColorSpace;
    this.invLcdTex = lcdTex;
    this.loadedTextures.push(lcdTex);
    const lcdMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.352, 0.15),
      new THREE.MeshBasicMaterial({ map: lcdTex })
    );
    lcdMesh.position.set(1.78, 1.723, 0.212);
    this.scene.add(lcdMesh);
    this.renderInverterLcd(null);

    // Sleek vertical SoC gauge bar rail mounted flush on the right interior side of the battery cabinet
    const rail = new THREE.Group();
    rail.position.set(2.96, 0.06, 0.22);

    const backing = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 1.56, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x0f1621, roughness: 0.4, metalness: 0.5 })
    );
    backing.position.set(0.41, 1.04, 0.25);
    rail.add(backing);

    this.socBarMat = new THREE.MeshStandardMaterial({
      color: 0x27d6ad,
      emissive: 0x27d6ad,
      emissiveIntensity: 1.15,
      roughness: 0.2,
    });
    const barGeo = new THREE.BoxGeometry(0.036, 1.5, 0.036);
    barGeo.translate(0, 0.75, 0);
    this.socBarFill = new THREE.Mesh(barGeo, this.socBarMat);
    this.socBarFill.position.set(0.41, 0.29, 0.26);
    this.socBarFill.scale.y = 0.2;
    rail.add(this.socBarFill);

    // Crisp hairline threshold tick marks recessed cleanly inside cabinet frame
    const mkTick = (hex: number) => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.072, 0.016, 0.044),
        new THREE.MeshBasicMaterial({ color: hex })
      );
      m.position.set(0.405, 0.29, 0.262);
      return m;
    };
    this.offGridTick = mkTick(0xf47786);
    this.mainsTick = mkTick(0xffb547);
    this.recoveryTick = mkTick(0x42d392);
    rail.add(this.offGridTick, this.mainsTick, this.recoveryTick);

    this.socRailGroup = rail;
    this.scene.add(rail);
  }

  private createConduitPath(
    id: EnergyPathRuntime['id'],
    pts: THREE.Vector3[],
    colorHex: number,
    radius: number,
    repeats: number,
    connectedDevices: SceneDeviceId[]
  ): EnergyPathRuntime {
    const curve = new THREE.CatmullRomCurve3(pts);

    // Physical rigid outer conduit pipe (always visible even when idle!)
    const jacketGeo = new THREE.TubeGeometry(curve, 52, radius * 0.65, 10, false);
    const jacketMat = new THREE.MeshStandardMaterial({
      color: 0x3b4454,
      roughness: 0.48,
      metalness: 0.55,
    });
    this.scene.add(new THREE.Mesh(jacketGeo, jacketMat));

    // Continuous shader-driven directional light trail hugging the conduit
    const glowGeo = new THREE.TubeGeometry(curve, 56, radius, 10, false);
    const shaderMat = createEnergyFlowMaterial(colorHex);
    shaderMat.uniforms.uRepeats.value = repeats;
    this.scene.add(new THREE.Mesh(glowGeo, shaderMat));

    return {
      id,
      shaderMat,
      targetSpeed: 0,
      currentSpeed: 0,
      targetIntensity: 0,
      currentIntensity: 0,
      phase: 0,
      connectedDevices,
    };
  }

  private buildEnergyConduits(): void {
    this.paths = [
      // Solar array rear trunk -> straight across rooftop lip -> vertical DC drop -> Inverter top gland
      this.createConduitPath(
        'solarToInv',
        [
          new THREE.Vector3(1.1, 4.92, -0.5),
          new THREE.Vector3(1.58, 4.82, -0.25),
          new THREE.Vector3(1.66, 3.6, -0.05),
          new THREE.Vector3(1.78, 2.04, 0.08),
        ],
        0xffb547,
        0.036,
        3.5,
        ['solar', 'inverter']
      ),
      // Utility pole ceramic insulator -> overhead catenary sag -> wall electricity meter -> Inverter AC grid port
      this.createConduitPath(
        'gridToInv',
        [
          new THREE.Vector3(4.95, 4.02, -2.55),
          new THREE.Vector3(3.25, 2.95, -2.5),
          new THREE.Vector3(1.55, 1.72, -2.42),
          new THREE.Vector3(1.58, 1.62, -0.2),
          new THREE.Vector3(1.7, 1.15, 0.02),
        ],
        0x42d392,
        0.034,
        4.0,
        ['grid', 'inverter']
      ),
      // Inverter DB bottom -> neat horizontal DC bus conduit -> Battery cabinet left port
      this.createConduitPath(
        'invToBat',
        [
          new THREE.Vector3(1.94, 0.62, 0.05),
          new THREE.Vector3(2.26, 0.62, 0.14),
          new THREE.Vector3(2.52, 0.62, 0.22),
        ],
        0x27d6ad,
        0.036,
        2.0,
        ['inverter', 'battery']
      ),
      // Inverter AC load conduit -> cleanly into house side wall
      this.createConduitPath(
        'invToHouse',
        [
          new THREE.Vector3(1.6, 0.92, 0.05),
          new THREE.Vector3(1.48, 0.92, -0.22),
          new THREE.Vector3(1.38, 0.92, -0.58),
        ],
        0x54a9ff,
        0.036,
        2.0,
        ['inverter', 'house']
      ),
    ];
  }

  private async loadGlbAssets(): Promise<void> {
    const loader = new GLTFLoader();
    const texLoader = new THREE.TextureLoader();

    const loadTex = (url: string, isColor: boolean, repeat?: [number, number]) => {
      const t = texLoader.load(url);
      t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = Math.min(8, this.renderer?.capabilities.getMaxAnisotropy() ?? 4);
      t.flipY = false; // glTF UV orientation!
      if (repeat) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(repeat[0], repeat[1]);
      }
      this.loadedTextures.push(t);
      return t;
    };

    const pbr = {
      stuccoMap: loadTex('/models/textures/stucco_albedo.png', true, [2, 2]),
      stuccoNormal: loadTex('/models/textures/stucco_normal.png', false, [2, 2]),
      stuccoRough: loadTex('/models/textures/stucco_rough.png', false, [2, 2]),
      travMap: loadTex('/models/textures/travertine_albedo.png', true, [1.5, 1.5]),
      travNormal: loadTex('/models/textures/travertine_normal.png', false, [1.5, 1.5]),
      travRough: loadTex('/models/textures/travertine_rough.png', false, [1.5, 1.5]),
      concMap: loadTex('/models/textures/concrete_albedo.png', true, [2.5, 2.5]),
      concNormal: loadTex('/models/textures/concrete_normal.png', false, [2.5, 2.5]),
      concRough: loadTex('/models/textures/concrete_rough.png', false, [2.5, 2.5]),
      paverMap: loadTex('/models/textures/pavers_albedo.png', true, [4, 3]),
      paverNormal: loadTex('/models/textures/pavers_normal.png', false, [4, 3]),
      paverRough: loadTex('/models/textures/pavers_rough.png', false, [4, 3]),
      teakMap: loadTex('/models/textures/teak_albedo.png', true, [1, 1]),
      teakNormal: loadTex('/models/textures/teak_normal.png', false, [1, 1]),
      teakRough: loadTex('/models/textures/teak_rough.png', false, [1, 1]),
      grassMap: loadTex('/models/textures/grass_albedo.png', true, [2, 2]),
      grassNormal: loadTex('/models/textures/grass_normal.png', false, [2, 2]),
      grassRough: loadTex('/models/textures/grass_rough.png', false, [2, 2]),
      solarMap: loadTex('/models/textures/solar_albedo.png', true),
      solarNormal: loadTex('/models/textures/solar_normal.png', false),
      solarRough: loadTex('/models/textures/solar_rough.png', false),
      invFace: loadTex('/models/textures/inverter_face.png', true),
      batDoor: loadTex('/models/textures/battery_door.png', true),
    };
    // Upright UV orientation for PlaneGeometry decals exported with GLTFExporter
    pbr.invFace.flipY = true;
    pbr.batDoor.flipY = true;
    pbr.solarMap.flipY = true;
    pbr.solarNormal.flipY = true;
    pbr.solarRough.flipY = true;

    const upgradeMaterial = (mat: THREE.Material) => {
      if (!(mat instanceof THREE.MeshStandardMaterial)) return;
      const n = mat.name;
      if (n === 'mat_stucco' || n === 'mat_stucco_warm') {
        mat.map = pbr.stuccoMap;
        mat.normalMap = pbr.stuccoNormal;
        mat.normalScale.set(0.35, 0.35);
        mat.roughnessMap = pbr.stuccoRough;
        mat.roughness = 0.88;
        mat.metalness = 0.02;
        if (n === 'mat_stucco_warm') mat.color.setHex(0xe0dad0);
      } else if (n === 'mat_travertine') {
        mat.map = pbr.travMap;
        mat.normalMap = pbr.travNormal;
        mat.normalScale.set(0.65, 0.65);
        mat.roughnessMap = pbr.travRough;
        mat.roughness = 0.78;
        mat.metalness = 0.02;
        mat.color.setHex(0xffffff);
      } else if (n === 'mat_concrete') {
        mat.map = pbr.concMap;
        mat.normalMap = pbr.concNormal;
        mat.normalScale.set(0.45, 0.45);
        mat.roughnessMap = pbr.concRough;
        mat.roughness = 0.88;
        mat.color.setHex(0xffffff);
      } else if (n === 'mat_pavers') {
        mat.map = pbr.paverMap;
        mat.normalMap = pbr.paverNormal;
        mat.normalScale.set(0.65, 0.65);
        mat.roughnessMap = pbr.paverRough;
        mat.roughness = 0.82;
        mat.color.setHex(0xffffff);
      } else if (n === 'mat_teak') {
        mat.map = pbr.teakMap;
        mat.normalMap = pbr.teakNormal;
        mat.normalScale.set(0.45, 0.45);
        mat.roughnessMap = pbr.teakRough;
        mat.roughness = 0.64;
        mat.color.setHex(0xffffff);
      } else if (n === 'mat_grass') {
        mat.map = pbr.grassMap;
        mat.normalMap = pbr.grassNormal;
        mat.normalScale.set(0.55, 0.55);
        mat.roughnessMap = pbr.grassRough;
        mat.roughness = 0.94;
        mat.color.setHex(0xffffff);
      } else if (n === 'mat_solar_cell') {
        mat.map = pbr.solarMap;
        mat.normalMap = pbr.solarNormal;
        mat.normalScale.set(0.5, 0.5);
        mat.roughnessMap = pbr.solarRough;
        // Cool deep monocrystalline blue-black tint so daylight sun never washes panels brown
        mat.roughness = 0.24;
        mat.metalness = 0.42;
        mat.color.setHex(0xb8d4ff);
        mat.emissive.setHex(0x1d4ed8);
        mat.emissiveIntensity = 0;
        this.solarMat = mat;
      } else if (n === 'mat_inverter_face') {
        mat.map = pbr.invFace;
        mat.color.setHex(0xffffff);
        mat.roughness = 0.28;
        mat.metalness = 0.2;
      } else if (n === 'mat_battery_door') {
        mat.map = pbr.batDoor;
        mat.color.setHex(0xffffff);
        mat.roughness = 0.36;
        mat.metalness = 0.5;
      } else if (n === 'mat_window_glass') {
        mat.color.setHex(0x88b4dc);
        mat.transparent = true;
        mat.opacity = 0.42;
        mat.roughness = 0.08;
        mat.metalness = 0.12;
        this.glassWindowMats.push(mat);
      } else if (n === 'mat_interior_glow') {
        mat.color.setHex(0xfff1d6);
        mat.emissive.setHex(0xffc970);
        mat.emissiveIntensity = 0.25;
        this.interiorMats.push(mat);
      } else if (n === 'mat_sconce_glow') {
        mat.color.setHex(0xffe6b8);
        mat.emissive.setHex(0xffc970);
        mat.emissiveIntensity = 0.35;
        this.sconceMats.push(mat);
      }
      mat.needsUpdate = true;
    };

    const tagHierarchy = (obj: THREE.Object3D, id: SceneDeviceId) => {
      obj.traverse((child) => {
        child.userData.deviceId = id;
        if ((child as THREE.Mesh).isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          const m = (child as THREE.Mesh).material;
          if (Array.isArray(m)) m.forEach(upgradeMaterial);
          else upgradeMaterial(m);
        }
      });
    };

    try {
      const [houseGltf, equipGltf] = await Promise.all([
        loader.loadAsync('/models/pakistani_house.glb'),
        loader.loadAsync('/models/solar_equipment.glb'),
      ]);
      if (this.disposed) return;

      const houseRoot = houseGltf.scene;
      houseRoot.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          const m = (child as THREE.Mesh).material;
          if (Array.isArray(m)) m.forEach(upgradeMaterial);
          else upgradeMaterial(m);
        }
      });
      const houseNode = houseRoot.getObjectByName('house');
      if (houseNode) {
        tagHierarchy(houseNode, 'house');
        this.deviceGroups.set('house', houseNode);
      }
      this.scene.add(houseRoot);

      const equipRoot = equipGltf.scene;
      for (const devId of ['solar', 'inverter', 'battery', 'grid'] as SceneDeviceId[]) {
        const node = equipRoot.getObjectByName(devId);
        if (node) {
          tagHierarchy(node, devId);
          this.deviceGroups.set(devId, node);
        }
      }
      const door = equipRoot.getObjectByName('battery_door');
      if (door) {
        door.visible = !this.batteryCutaway;
        this.batteryDoor = door;
      }
      this.scene.add(equipRoot);

      this.applyLightingAndTheme();
      if (this.configuredPanelCount !== null) {
        this.rebuildDynamicSolarPanels(this.configuredPanelCount);
      }
      this.applySnapshot();
      this.callbacks.onLoaded?.();
    } catch (err) {
      console.error('Failed to load GLB models:', err);
    }
  }

  private resolveLightingPhase(): LightingPhase {
    if (this.envMode === 'day') return 'day';
    if (this.envMode === 'sunset') return 'golden';
    if (this.envMode === 'night') return 'night';
    const hour =
      this.overrideHourFloat !== null
        ? this.overrideHourFloat
        : getLocalHourFloat(Date.now(), this.snapshot?.site.timezone);
    return getLightingPhase(hour);
  }

  private applyLightingAndTheme(): void {
    this.lighting = this.resolveLightingPhase();

    if (this.skyMat) {
      if (this.lighting === 'day') {
        this.skyMat.uniforms.uTop.value.setHex(0x6fa1db);
        this.skyMat.uniforms.uHorizon.value.setHex(0xe8f1fa);
        this.skyMat.uniforms.uBottom.value.setHex(0xc4d2e0);
      } else if (this.lighting === 'morning') {
        this.skyMat.uniforms.uTop.value.setHex(0x6995cc);
        this.skyMat.uniforms.uHorizon.value.setHex(0xf5dcc0);
        this.skyMat.uniforms.uBottom.value.setHex(0xb8c1cf);
      } else if (this.lighting === 'golden') {
        this.skyMat.uniforms.uTop.value.setHex(0x2d436e);
        this.skyMat.uniforms.uHorizon.value.setHex(0xe89b66);
        this.skyMat.uniforms.uBottom.value.setHex(0x3b3342);
      } else {
        // Readable architectural twilight cobalt (NOT flat black void!)
        this.skyMat.uniforms.uTop.value.setHex(0x0b1220);
        this.skyMat.uniforms.uHorizon.value.setHex(0x1f304d);
        this.skyMat.uniforms.uBottom.value.setHex(0x0d1422);
      }
    }

    if (this.renderer) {
      this.envTex?.dispose();
      this.envTex = createEnvironmentMap(this.renderer, this.lighting, this.lighting === 'day');
      this.scene.environment = this.envTex;
    }

    if (this.sunLight && this.hemiLight && this.rimLight) {
      if (this.lighting === 'night') {
        this.baseSunIntensity = 1.25;
        this.sunLight.color.setHex(0x9bc4ff);
        this.sunLight.intensity = 1.25;
        this.sunLight.position.set(-8, 12, 8);
        this.hemiLight.color.setHex(0x5276a8);
        this.hemiLight.groundColor.setHex(0x222b3a);
        this.hemiLight.intensity = 1.05;
        this.rimLight.color.setHex(0x88b8ff);
        this.rimLight.intensity = 0.9;
        this.sconceLights.forEach((l) => (l.intensity = 4.2));
      } else if (this.lighting === 'golden') {
        this.baseSunIntensity = 2.6;
        this.sunLight.color.setHex(0xffc07a);
        this.sunLight.intensity = 2.6;
        this.sunLight.position.set(13, 5.5, 8);
        this.hemiLight.color.setHex(0xffddb8);
        this.hemiLight.groundColor.setHex(0x3b3130);
        this.hemiLight.intensity = 1.05;
        this.rimLight.intensity = 0.72;
        this.sconceLights.forEach((l) => (l.intensity = 2.0));
      } else if (this.lighting === 'morning') {
        this.baseSunIntensity = 2.3;
        this.sunLight.color.setHex(0xffe1b8);
        this.sunLight.intensity = 2.3;
        this.sunLight.position.set(-12, 7.2, 8);
        this.hemiLight.color.setHex(0xd8ebff);
        this.hemiLight.groundColor.setHex(0x4a4540);
        this.hemiLight.intensity = 1.1;
        this.rimLight.intensity = 0.7;
        this.sconceLights.forEach((l) => (l.intensity = 0.6));
      } else {
        this.baseSunIntensity = 2.65;
        this.sunLight.color.setHex(0xfffaf0);
        this.sunLight.intensity = 2.65;
        this.sunLight.position.set(11, 16, 10);
        this.hemiLight.color.setHex(0xdceeff);
        this.hemiLight.groundColor.setHex(0x4a5568);
        this.hemiLight.intensity = 1.25;
        this.rimLight.intensity = 0.85;
        this.sconceLights.forEach((l) => (l.intensity = 0));
      }
    }
    this.applyWeatherEffects();

    const loadActive =
      (this.snapshot?.powerFlow.loadKw ?? 0) > 0.02 ||
      (this.snapshot?.eps.apparentPowerVa ?? 0) > 20;

    for (const m of this.interiorMats) {
      m.emissiveIntensity =
        this.lighting === 'night' ? (loadActive ? 1.9 : 0.75) : this.lighting === 'golden' ? 0.7 : 0.14;
    }
    for (const m of this.sconceMats) {
      m.emissiveIntensity =
        this.lighting === 'night' ? 2.1 : this.lighting === 'golden' ? 1.2 : 0.15;
    }
    for (const m of this.glassWindowMats) {
      m.opacity = this.lighting === 'night' ? 0.28 : 0.44;
    }

    if (this.nightStars) {
      const sm = this.nightStars.material as THREE.PointsMaterial;
      sm.opacity = this.lighting === 'night' ? 0.92 : this.lighting === 'golden' ? 0.18 : 0;
      this.nightStars.visible = sm.opacity > 0.01;
    }
    if (this.nightMoon) {
      const mm = this.nightMoon.material as THREE.MeshBasicMaterial;
      mm.opacity = this.lighting === 'night' ? 0.88 : this.lighting === 'golden' ? 0.22 : 0;
      this.nightMoon.visible = mm.opacity > 0.01;
    }
  }

  private renderInverterLcd(snap: DashboardSnapshot | null): void {
    const c = this.invLcdCanvas;
    if (!c || !this.invLcdTex) return;
    const pvW = snap ? Math.round(snap.powerFlow.pvKw * 1000) : 0;
    const loadW = snap ? Math.round(snap.powerFlow.loadKw * 1000) : 0;
    const soc = snap?.battery.socPct !== null && snap?.battery.socPct !== undefined
      ? `${Math.round(snap.battery.socPct)}%`
      : '--%';
    const status = snap?.device.runningStatus ?? 'INIT';
    const key = `${pvW}|${loadW}|${soc}|${status}`;
    if (key === this.invLcdLastKey) return;
    this.invLcdLastKey = key;

    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#07131d';
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle recessed bezel inner border
    ctx.strokeStyle = 'rgba(66, 211, 146, 0.45)';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, c.width - 8, c.height - 8);

    // Header bar (always reset textAlign because bottom row sets 'right')
    ctx.textAlign = 'left';
    ctx.fillStyle = status.toLowerCase().includes('off-grid')
      ? '#ffb547'
      : status.toLowerCase().includes('offline')
        ? '#94a3b8'
        : status.toLowerCase().includes('fault')
          ? '#f47786'
          : '#42d392';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(status.toUpperCase().slice(0, 12), 14, 30);

    // Right SoC readout
    ctx.fillStyle = '#27d6ad';
    ctx.textAlign = 'right';
    ctx.font = 'bold 24px monospace';
    ctx.fillText(`BAT ${soc}`, c.width - 14, 31);

    // Lower metrics row
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffb547';
    ctx.font = 'bold 26px monospace';
    const pvTxt = pvW >= 1000 ? `${(pvW / 1000).toFixed(2)}kW` : `${pvW}W`;
    ctx.fillText(`PV ${pvTxt}`, 14, 76);

    ctx.fillStyle = '#54a9ff';
    ctx.font = 'bold 22px monospace';
    const ldTxt = loadW >= 1000 ? `${(loadW / 1000).toFixed(2)}kW` : `${loadW}W`;
    ctx.fillText(`LD ${ldTxt}`, 14, 108);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '14px monospace';
    ctx.fillText('GF1 LIVE', c.width - 14, 108);

    this.invLcdTex.needsUpdate = true;
  }

  private applySnapshot(): void {
    const snap = this.snapshot;
    if (!snap) return;
    this.renderInverterLcd(snap);

    const { powerFlow, battery, device } = snap;
    const isOffGrid = device.runningStatus.toLowerCase().includes('off-grid');
    const isFault = device.runningStatus.toLowerCase().includes('fault');
    const isOffline = device.runningStatus.toLowerCase().includes('offline');

    if (this.invLedMat) {
      const col = isFault ? 0xf47786 : isOffline ? 0x64748b : isOffGrid ? 0xffb547 : 0x42d392;
      this.invLedMat.color.setHex(col);
      this.invLedMat.emissive.setHex(col);
      this.invLedMat.emissiveIntensity = isOffline ? 0.35 : 1.65;
    }

    if (this.solarMat) {
      this.solarMat.emissiveIntensity =
        powerFlow.pvKw >= POWER_DEADBAND_KW ? Math.min(0.18, 0.03 + powerFlow.pvKw * 0.03) : 0;
    }

    // Real inverter battery thresholds on cutaway rail
    const soc = Math.max(0, Math.min(100, battery.socPct ?? powerFlow.batterySoc ?? 0));
    const lim = battery.limits;
    const offGridPct = lim?.offGridMinSocPct ?? 20;
    const mainsPct = lim?.mainsDischargeMinSocPct ?? 50;
    const recPct = lim?.mainsRecoverySocPct ?? 90;

    if (this.offGridTick) this.offGridTick.position.y = 0.29 + 1.5 * (offGridPct / 100);
    if (this.mainsTick) {
      this.mainsTick.position.y = 0.29 + 1.5 * (mainsPct / 100);
      this.mainsTick.visible = lim?.source === 'inverter';
    }
    if (this.recoveryTick) {
      this.recoveryTick.position.y = 0.29 + 1.5 * (recPct / 100);
      this.recoveryTick.visible = lim?.source === 'inverter';
    }
    if (this.socBarMat) {
      const fillCol =
        soc <= offGridPct + 2
          ? 0xf47786
          : soc < (lim?.activeCutoffSocPct ?? 10)
            ? 0xffb547
            : 0x27d6ad;
      this.socBarMat.color.setHex(fillCol);
      this.socBarMat.emissive.setHex(fillCol);
    }

    // Continuous shader-driven directional energy conduits
    for (const p of this.paths) {
      const focused = !this.selectedDevice || p.connectedDevices.includes(this.selectedDevice);
      const mul = focused ? 1.0 : 0.35;

      if (p.id === 'solarToInv') {
        p.targetSpeed = powerFlow.pvKw >= POWER_DEADBAND_KW ? nonlinearSpeed(powerFlow.pvKw) : 0;
        p.targetIntensity = nonlinearIntensity(powerFlow.pvKw) * mul;
      } else if (p.id === 'gridToInv') {
        const exporting = powerFlow.gridDirection === 'exporting';
        const isIdle = powerFlow.gridDirection === 'idle' || powerFlow.gridKw < POWER_DEADBAND_KW;
        // Neutral anodized slate when idle so the overhead drop cable doesn't look like a dark red stick
        p.shaderMat.uniforms.uColor.value.setHex(isIdle ? 0x64748b : exporting ? 0x42d392 : 0xf47786);
        p.targetSpeed = isIdle ? 0 : (exporting ? -1 : 1) * nonlinearSpeed(powerFlow.gridKw);
        p.targetIntensity = isIdle ? 0 : nonlinearIntensity(powerFlow.gridKw) * mul;
      } else if (p.id === 'invToBat') {
        const charging = powerFlow.batteryDirection === 'charging';
        p.targetSpeed =
          powerFlow.batteryKw >= POWER_DEADBAND_KW && powerFlow.batteryDirection !== 'idle'
            ? (charging ? 1 : -1) * nonlinearSpeed(powerFlow.batteryKw)
            : 0;
        p.targetIntensity =
          powerFlow.batteryDirection !== 'idle' ? nonlinearIntensity(powerFlow.batteryKw) * mul : 0;
      } else if (p.id === 'invToHouse') {
        const effectiveKw =
          powerFlow.loadKw >= POWER_DEADBAND_KW
            ? powerFlow.loadKw
            : (snap.eps.apparentPowerVa ?? 0) > 30
              ? (snap.eps.apparentPowerVa ?? 0) / 1000
              : 0;
        p.targetSpeed = effectiveKw >= POWER_DEADBAND_KW ? nonlinearSpeed(effectiveKw) : 0;
        p.targetIntensity = nonlinearIntensity(effectiveKw) * mul;
      }
      p.shaderMat.uniforms.uOpacity.value = focused ? 0.92 : 0.42;
    }

    const loadActive = powerFlow.loadKw > 0.02 || (snap.eps.apparentPowerVa ?? 0) > 20;
    for (const m of this.interiorMats) {
      m.emissiveIntensity =
        this.lighting === 'night' ? (loadActive ? 1.9 : 0.75) : this.lighting === 'golden' ? 0.7 : 0.14;
    }
  }

  private applyWeatherEffects(): void {
    const w = this.snapshot?.weather ?? null;
    const cloudPct = w?.cloudCoverPct ?? 0;
    const code = w?.weatherCode ?? -1;
    const isRain =
      (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || (code >= 95 && code <= 99);

    if (this.sunLight) {
      const dim = w ? Math.max(0.55, 1 - (cloudPct / 100) * 0.42) : 1;
      this.sunLight.intensity = this.baseSunIntensity * dim;
    }
    if (this.cloudGroup) {
      this.cloudGroup.visible = Boolean(w && cloudPct >= 25);
      const col = this.lighting === 'night' ? 0x2c3c58 : this.lighting === 'golden' ? 0xe6b79c : 0xe6edf5;
      const op = Math.min(0.88, 0.25 + (cloudPct / 100) * 0.6);
      this.cloudGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
          mat.color.setHex(col);
          mat.opacity = op;
        }
      });
    }
    if (this.rainLines) {
      this.rainLines.visible = Boolean(w && isRain);
      this.rainSpeed = isRain ? (code >= 63 || code >= 95 ? 11.5 : 8.5) : 0;
    }
  }

  updateSnapshot(snapshot: DashboardSnapshot): void {
    this.snapshot = snapshot;
    this.applyWeatherEffects();
    this.applySnapshot();
  }

  setPanelCount(count: number | null): void {
    if (this.configuredPanelCount === count) return;
    this.configuredPanelCount = count;
    if (this.deviceGroups.has('solar')) {
      this.rebuildDynamicSolarPanels(count);
    }
  }

  setEnvironmentMode(mode: EnvironmentMode): void {
    if (this.envMode === mode) return;
    this.envMode = mode;
    this.applyLightingAndTheme();
  }

  setOverrideHour(hourFloat: number | null): void {
    if (this.overrideHourFloat === hourFloat) return;
    this.overrideHourFloat = hourFloat;
    if (this.envMode === 'auto') this.applyLightingAndTheme();
  }

  setBatteryCutaway(enabled: boolean): void {
    this.batteryCutaway = enabled;
    if (this.batteryDoor) this.batteryDoor.visible = !enabled;
    if (this.socRailGroup) this.socRailGroup.visible = enabled;
  }

  setTheme(theme: 'dark' | 'light'): void {
    if (this.theme === theme) return;
    this.theme = theme;
    this.applyLightingAndTheme();
  }

  setQuality(tier: QualityTier): void {
    const resolved = resolveQualityTier(tier);
    if (this.quality === resolved) return;
    this.quality = resolved;
    if (this.renderer) {
      this.renderer.setPixelRatio(this.getTargetDpr());
      this.renderer.shadowMap.enabled = resolved !== 'low';
    }
  }

  setPreset(preset: CameraPresetId | 'house'): void {
    const target = CAMERA_PRESETS[preset];
    this.flightGoalPos = target.pos.clone();
    this.flightGoalTarget = target.target.clone();
  }

  selectDevice(id: SceneDeviceId | null, flyCamera = true): void {
    this.selectedDevice = id;
    if (!id) {
      if (this.selectionRing) this.selectionRing.visible = false;
      if (flyCamera) this.setPreset('property');
      this.applySnapshot();
      return;
    }
    const group = this.deviceGroups.get(id);
    if (group && this.selectionRing) {
      this.selectionRing.visible = true;
      const wp = new THREE.Vector3();
      group.getWorldPosition(wp);
      this.selectionRing.position.x = wp.x;
      this.selectionRing.position.z = wp.z;
      const scale = id === 'house' || id === 'solar' ? 2.65 : id === 'grid' ? 1.15 : 0.92;
      this.selectionRing.scale.setScalar(scale);
    }
    if (flyCamera) this.setPreset(id);
    this.applySnapshot();
  }

  resetCamera(): void {
    this.setPreset('property');
  }

  private handlePointerDown = (e: PointerEvent) => {
    this.pointerDownXY = { x: e.clientX, y: e.clientY };
  };

  private handlePointerUp = (e: PointerEvent) => {
    const dx = e.clientX - this.pointerDownXY.x;
    const dy = e.clientY - this.pointerDownXY.y;
    if (Math.hypot(dx, dy) > 6 || !this.renderer) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const roots = Array.from(this.deviceGroups.values());
    const hits = this.raycaster.intersectObjects(roots, true);
    if (hits.length === 0) {
      this.selectDevice(null, false);
      this.callbacks.onSelectDevice?.(null);
      return;
    }

    let obj: THREE.Object3D | null = hits[0].object;
    while (obj) {
      const id = obj.userData?.deviceId as SceneDeviceId | undefined;
      if (id) {
        this.selectDevice(id, true);
        this.callbacks.onSelectDevice?.(id);
        return;
      }
      obj = obj.parent;
    }
  };

  private handleVisibility = () => {
    this.paused = document.hidden;
    if (!this.paused) {
      this.lastFrameMs = performance.now();
      this.perfWindowStartMs = this.lastFrameMs;
      this.perfFrames = 0;
    }
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
  };

  private handleContextRestored = () => {
    this.contextLost = false;
    this.lastFrameMs = performance.now();
    this.perfWindowStartMs = this.lastFrameMs;
    this.perfFrames = 0;
    this.applyLightingAndTheme();
    this.applySnapshot();
  };

  private handleResize(): void {
    if (!this.container || !this.renderer) return;
    const w = Math.max(320, this.container.clientWidth);
    const h = Math.max(240, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private emitAnchors(): void {
    if (!this.callbacks.onAnchorUpdate || !this.container) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;

    const list: AnchoredLabelPos[] = [];
    for (const [id, worldPos] of Object.entries(LABEL_ANCHORS) as Array<[SceneDeviceId, THREE.Vector3]>) {
      this.projVec.copy(worldPos).project(this.camera);
      const sx = (this.projVec.x * 0.5 + 0.5) * w;
      const sy = (-this.projVec.y * 0.5 + 0.5) * h;
      // Keep labels away from top toolbar & bottom node strip
      const visible =
        this.projVec.z >= -1 &&
        this.projVec.z <= 1 &&
        sx > 60 &&
        sx < w - 60 &&
        sy > 72 &&
        sy < h - 60;
      list.push({ id, x: sx, y: sy, visible });
    }
    this.callbacks.onAnchorUpdate(list);
  }

  private loop = (nowMs: number) => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.paused || this.contextLost || !this.renderer || !this.controls) return;

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    if (this.socBarFill && this.snapshot) {
      const soc = Math.max(
        0.02,
        Math.min(1, (this.snapshot.battery.socPct ?? this.snapshot.powerFlow.batterySoc ?? 0) / 100)
      );
      this.socBarFill.scale.y += (soc - this.socBarFill.scale.y) * Math.min(1, dt * 6);
    }

    for (const p of this.paths) {
      p.currentSpeed += (p.targetSpeed - p.currentSpeed) * Math.min(1, dt * 4);
      p.currentIntensity += (p.targetIntensity - p.currentIntensity) * Math.min(1, dt * 4.5);
      p.phase += p.currentSpeed * dt;
      p.shaderMat.uniforms.uPhase.value = p.phase;
      p.shaderMat.uniforms.uIntensity.value = p.currentIntensity;
    }

    if (this.flightGoalPos && this.flightGoalTarget) {
      this.camera.position.lerp(this.flightGoalPos, Math.min(1, dt * 4.8));
      this.controls.target.lerp(this.flightGoalTarget, Math.min(1, dt * 4.8));
      if (this.camera.position.distanceTo(this.flightGoalPos) < 0.04) {
        this.flightGoalPos = null;
        this.flightGoalTarget = null;
      }
    }

    if (this.cloudGroup && this.cloudGroup.visible) {
      this.cloudGroup.position.x = Math.sin(nowMs * 0.00008) * 1.4;
    }

    if (this.rainLines && this.rainLines.visible && this.rainSpeed > 0) {
      const attr = this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const drop = this.rainSpeed * dt;
      for (let i = 0; i < arr.length; i += 6) {
        arr[i + 1] -= drop;
        arr[i + 4] -= drop;
        if (arr[i + 1] < 0) {
          arr[i + 1] += 11;
          arr[i + 4] += 11;
        }
      }
      attr.needsUpdate = true;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    this.anchorTimerMs += dt * 1000;
    if (this.anchorTimerMs >= 66) {
      this.emitAnchors();
      this.anchorTimerMs = 0;
    }

    this.perfFrames++;
    const elapsedMs = nowMs - this.perfWindowStartMs;
    if (elapsedMs >= 1000) {
      const fps = Math.round((this.perfFrames * 1000) / elapsedMs);
      this.callbacks.onPerfStats?.({
        fps,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        tier: this.quality,
        lighting: this.lighting,
      });
      this.perfFrames = 0;
      this.perfWindowStartMs = nowMs;
    }
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    document.removeEventListener('visibilitychange', this.handleVisibility);
    if (this.renderer) {
      this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
      this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
      this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
      this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    }
    this.controls?.dispose();
    this.envTex?.dispose();
    for (const t of this.loadedTextures) t.dispose();

    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });

    this.renderer?.dispose();
    if (this.renderer?.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
    this.renderer = null;
  }
}
