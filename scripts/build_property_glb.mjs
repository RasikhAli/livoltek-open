/**
 * Parametric Architectural CAD Generator -> Real Binary glTF 2.0 (.glb) Assets
 * Uses Three.js r188 RoundedBoxGeometry, ExtrudeGeometry, LatheGeometry, TubeGeometry
 * and GLTFExporter to produce genuine optimized binary GLB files in public/models/.
 *
 * Outputs:
 *   public/models/pakistani_house.glb
 *   public/models/solar_equipment.glb
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// Minimal FileReader polyfill so Three.js GLTFExporter binary mode runs in pure Node
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    onloadend = null;
    onerror = null;
    result = null;
    readAsArrayBuffer(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onloadend?.({ target: this });
        })
        .catch((err) => this.onerror?.(err));
    }
    readAsDataURL(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
          this.onloadend?.({ target: this });
        })
        .catch((err) => this.onerror?.(err));
    }
  };
}

const OUT_DIR = path.resolve(process.cwd(), 'public', 'models');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Named semantic materials — EnergySceneEngine upgrades these with full PBR PNG maps at load time
const MAT = {
  stucco: new THREE.MeshStandardMaterial({ name: 'mat_stucco', color: 0xebe9e3, roughness: 0.84, metalness: 0.02 }),
  stuccoWarm: new THREE.MeshStandardMaterial({ name: 'mat_stucco_warm', color: 0xdcd7ce, roughness: 0.86, metalness: 0.02 }),
  travertine: new THREE.MeshStandardMaterial({ name: 'mat_travertine', color: 0xcab89d, roughness: 0.72, metalness: 0.03 }),
  concrete: new THREE.MeshStandardMaterial({ name: 'mat_concrete', color: 0x8e959e, roughness: 0.86, metalness: 0.04 }),
  pavers: new THREE.MeshStandardMaterial({ name: 'mat_pavers', color: 0x6c7582, roughness: 0.80, metalness: 0.04 }),
  darkMetal: new THREE.MeshStandardMaterial({ name: 'mat_dark_metal', color: 0x262f3d, roughness: 0.38, metalness: 0.72 }),
  galvanized: new THREE.MeshStandardMaterial({ name: 'mat_galvanized', color: 0xaab4c2, roughness: 0.34, metalness: 0.85 }),
  aluminum: new THREE.MeshStandardMaterial({ name: 'mat_aluminum', color: 0xcbd5e1, roughness: 0.28, metalness: 0.88 }),
  teak: new THREE.MeshStandardMaterial({ name: 'mat_teak', color: 0x8a5d3b, roughness: 0.62, metalness: 0.06 }),
  grass: new THREE.MeshStandardMaterial({ name: 'mat_grass', color: 0x456c3c, roughness: 0.94, metalness: 0.0 }),
  foliageDark: new THREE.MeshStandardMaterial({ name: 'mat_foliage_dark', color: 0x2f5a38, roughness: 0.88, metalness: 0.0 }),
  foliageLight: new THREE.MeshStandardMaterial({ name: 'mat_foliage_light', color: 0x4a7d44, roughness: 0.86, metalness: 0.0 }),
  bark: new THREE.MeshStandardMaterial({ name: 'mat_bark', color: 0x5c4433, roughness: 0.94, metalness: 0.0 }),
  terracotta: new THREE.MeshStandardMaterial({ name: 'mat_terracotta', color: 0xa96342, roughness: 0.76, metalness: 0.02 }),
  glassWindow: new THREE.MeshStandardMaterial({ name: 'mat_window_glass', color: 0x8cb8e0, roughness: 0.08, metalness: 0.15 }),
  glassRail: new THREE.MeshStandardMaterial({ name: 'mat_glass_rail', color: 0x9ec8ed, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.38 }),
  interiorGlow: new THREE.MeshStandardMaterial({ name: 'mat_interior_glow', color: 0xffefd2, emissive: 0xffc66e, emissiveIntensity: 0.25, roughness: 0.9 }),
  sconceGlow: new THREE.MeshStandardMaterial({ name: 'mat_sconce_glow', color: 0xffe4b5, emissive: 0xffc66e, emissiveIntensity: 0.5, roughness: 0.25 }),
  solarCell: new THREE.MeshStandardMaterial({ name: 'mat_solar_cell', color: 0x102854, roughness: 0.18, metalness: 0.65 }),
  inverterBody: new THREE.MeshStandardMaterial({ name: 'mat_inverter_body', color: 0xedf1f6, roughness: 0.34, metalness: 0.35 }),
  inverterFace: new THREE.MeshStandardMaterial({ name: 'mat_inverter_face', color: 0xffffff, roughness: 0.26, metalness: 0.25 }),
  batteryBody: new THREE.MeshStandardMaterial({ name: 'mat_battery_body', color: 0x222a36, roughness: 0.42, metalness: 0.65 }),
  batteryDoor: new THREE.MeshStandardMaterial({ name: 'mat_battery_door', color: 0xffffff, roughness: 0.38, metalness: 0.55 }),
  batteryRack: new THREE.MeshStandardMaterial({ name: 'mat_battery_rack', color: 0x344052, roughness: 0.44, metalness: 0.68 }),
  ceramic: new THREE.MeshStandardMaterial({ name: 'mat_ceramic', color: 0xe6eaf0, roughness: 0.18, metalness: 0.08 }),
  tankPlastic: new THREE.MeshStandardMaterial({ name: 'mat_tank', color: 0xe4e9f0, roughness: 0.38, metalness: 0.08 }),
  acBody: new THREE.MeshStandardMaterial({ name: 'mat_ac_body', color: 0xe5e9ee, roughness: 0.44, metalness: 0.25 }),
  rubberCable: new THREE.MeshStandardMaterial({ name: 'mat_cable', color: 0x1d232b, roughness: 0.72, metalness: 0.1 }),
  copperBus: new THREE.MeshStandardMaterial({ name: 'mat_copper', color: 0xc87544, roughness: 0.3, metalness: 0.9 }),
  conduitGrey: new THREE.MeshStandardMaterial({ name: 'mat_conduit', color: 0x737d8c, roughness: 0.55, metalness: 0.35 }),
};

function addBox(parent, w, h, d, mat, x, y, z, radius = 0, name = '') {
  const geo = radius > 0 ? new RoundedBoxGeometry(w, h, d, 2, radius) : new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  if (name) m.name = name;
  parent.add(m);
  return m;
}

function addCyl(parent, rt, rb, h, seg, mat, x, y, z, rx = 0, rz = 0, name = '') {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, 0, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  if (name) m.name = name;
  parent.add(m);
  return m;
}

/**
 * Recessed architectural window with glowing interior room plane, glazing,
 * deep outer aluminum reveal frame, bottom drip sill, and center mullion.
 */
function makeRecessedWindow(w, h, x, y, z, ry = 0) {
  const g = new THREE.Group();
  g.name = 'window_unit';

  // Warm interior backing plane slightly recessed inside the reveal
  const back = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.04, h - 0.04), MAT.interiorGlow);
  back.position.z = -0.05;
  g.add(back);

  // Subtle horizontal blind lines for architectural depth
  for (let i = -1; i <= 1; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(w - 0.06, 0.015, 0.01), MAT.stuccoWarm);
    slat.position.set(0, i * (h * 0.24), -0.04);
    g.add(slat);
  }

  // Clear reflective low-metalness glazing
  const glass = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, h - 0.04, 0.02), MAT.glassWindow);
  glass.position.z = 0.0;
  g.add(glass);

  // 4-sided deep aluminum reveal frame
  const ft = 0.06;
  const fd = 0.14;
  addBox(g, w + ft, ft, fd, MAT.darkMetal, 0, h / 2, 0.02);
  addBox(g, w + ft, ft, fd, MAT.darkMetal, 0, -h / 2, 0.02);
  addBox(g, ft, h, fd, MAT.darkMetal, -w / 2, 0, 0.02);
  addBox(g, ft, h, fd, MAT.darkMetal, w / 2, 0, 0.02);

  // Center mullion
  addBox(g, 0.036, h, 0.06, MAT.darkMetal, 0, 0, 0.02);

  // Projecting stone/concrete window sill
  addBox(g, w + 0.16, 0.05, 0.2, MAT.travertine, 0, -h / 2 - 0.035, 0.05, 0.01);

  g.position.set(x, y, z);
  g.rotation.y = ry;
  return g;
}

/**
 * Multi-branching organic architectural courtyard tree (replaces toy cones!).
 */
function makeOrganicTree(x, y, z, scale = 1.0, style = 'broadleaf') {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.scale.setScalar(scale);

  // Raised terracotta planter ring for neat landscaping
  const profile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.32, 0.0),
    new THREE.Vector2(0.36, 0.32),
    new THREE.Vector2(0.4, 0.36),
    new THREE.Vector2(0.34, 0.36),
    new THREE.Vector2(0.28, 0.3),
    new THREE.Vector2(0.0, 0.3),
  ];
  const pot = new THREE.Mesh(new THREE.LatheGeometry(profile, 18), MAT.terracotta);
  pot.castShadow = true;
  pot.receiveShadow = true;
  g.add(pot);

  // Slight organic curved trunk
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.25, 0),
    new THREE.Vector3(0.03, 0.85, -0.02),
    new THREE.Vector3(-0.02, 1.45, 0.03),
  ]);
  const trunk = new THREE.Mesh(new THREE.TubeGeometry(trunkCurve, 10, 0.055, 8, false), MAT.bark);
  trunk.castShadow = true;
  g.add(trunk);

  if (style === 'cypress') {
    const layers = [
      [0.0, 1.1, 0.26, 0.55],
      [0.02, 1.55, 0.22, 0.52],
      [-0.01, 1.98, 0.16, 0.46],
    ];
    for (const [lx, ly, r, h] of layers) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), MAT.foliageDark);
      m.scale.set(1, h / r * 0.72, 1);
      m.position.set(lx, ly, 0);
      m.castShadow = true;
      g.add(m);
    }
  } else {
    // Organic clustered canopy spheres (varied tone & offset)
    const clusters = [
      [0.0, 1.75, 0.0, 0.48, MAT.foliageDark],
      [0.32, 1.62, 0.18, 0.36, MAT.foliageLight],
      [-0.3, 1.68, -0.14, 0.34, MAT.foliageDark],
      [0.14, 1.92, -0.2, 0.32, MAT.foliageLight],
      [-0.14, 1.55, 0.28, 0.3, MAT.foliageLight],
    ];
    for (const [cx, cy, cz, r, mat] of clusters) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 2), mat);
      m.position.set(cx, cy, cz);
      m.scale.set(1.08, 0.88, 1.0);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
  }
  return g;
}

/**
 * Detailed split AC outdoor condenser unit with circular recessed fan shroud,
 * grille ring, louver vents, L-brackets, and insulated wall lines.
 */
function makeSplitAC(x, y, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);

  // Wall L-brackets
  addBox(g, 0.34, 0.04, 0.04, MAT.darkMetal, -0.02, -0.24, -0.22);
  addBox(g, 0.34, 0.04, 0.04, MAT.darkMetal, -0.02, -0.24, 0.22);
  addBox(g, 0.04, 0.24, 0.04, MAT.darkMetal, -0.16, -0.34, -0.22);
  addBox(g, 0.04, 0.24, 0.04, MAT.darkMetal, -0.16, -0.34, 0.22);

  // Rounded condenser cabinet
  addBox(g, 0.28, 0.46, 0.68, MAT.acBody, 0, 0, 0, 0.022);

  // Dark recessed fan chamber + outer ring
  addCyl(g, 0.165, 0.165, 0.02, 24, MAT.darkMetal, 0.14, 0.0, -0.1, 0, Math.PI / 2);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.014, 8, 24), MAT.aluminum);
  ring.rotation.y = Math.PI / 2;
  ring.position.set(0.146, 0, -0.1);
  g.add(ring);

  // 3 fan blades inside shroud
  for (let b = 0; b < 3; b++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.13, 0.045), MAT.conduitGrey);
    blade.position.set(0.148, Math.cos(b * 2.094) * 0.065, -0.1 + Math.sin(b * 2.094) * 0.065);
    blade.rotation.x = b * 2.094 + 0.4;
    g.add(blade);
  }

  // Service valve cover & louver vent side
  addBox(g, 0.22, 0.18, 0.14, MAT.acBody, -0.02, -0.08, 0.36, 0.01);
  return g;
}

/**
 * Ribbed overhead cylindrical water tank (LatheGeometry) on elevated steel stand.
 */
function makeWaterTank(x, y, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);

  // Elevated steel frame stand
  for (const [lx, lz] of [
    [-0.32, -0.32],
    [0.32, -0.32],
    [-0.32, 0.32],
    [0.32, 0.32],
  ]) {
    addBox(g, 0.05, 0.46, 0.05, MAT.darkMetal, lx, 0.23, lz);
  }
  addBox(g, 0.78, 0.06, 0.78, MAT.concrete, 0, 0.48, 0, 0.01);

  // Molded horizontal ribs water tank via LatheGeometry
  const pts = [
    new THREE.Vector2(0.0, 0.51),
    new THREE.Vector2(0.37, 0.51),
    new THREE.Vector2(0.38, 0.58),
    new THREE.Vector2(0.36, 0.65),
    new THREE.Vector2(0.39, 0.74),
    new THREE.Vector2(0.36, 0.83),
    new THREE.Vector2(0.39, 0.92),
    new THREE.Vector2(0.36, 1.01),
    new THREE.Vector2(0.38, 1.12),
    new THREE.Vector2(0.33, 1.24),
    new THREE.Vector2(0.18, 1.28),
    new THREE.Vector2(0.18, 1.35),
    new THREE.Vector2(0.0, 1.36),
  ];
  const tank = new THREE.Mesh(new THREE.LatheGeometry(pts, 28), MAT.tankPlastic);
  tank.castShadow = true;
  tank.receiveShadow = true;
  g.add(tank);

  // Lid cap + PVC outlet stub pipe
  addCyl(g, 0.2, 0.2, 0.045, 20, MAT.darkMetal, 0, 1.35, 0);
  addCyl(g, 0.025, 0.025, 0.42, 10, MAT.conduitGrey, 0.36, 0.4, 0.14);
  return g;
}

/**
 * Architectural exterior wall sconce (up/down cylinder lamp).
 */
function makeWallSconce(x, y, z, ry = 0) {
  const g = new THREE.Group();
  addCyl(g, 0.048, 0.048, 0.24, 14, MAT.darkMetal, 0, 0, 0);
  addCyl(g, 0.04, 0.04, 0.03, 14, MAT.sconceGlow, 0, 0.125, 0);
  addCyl(g, 0.04, 0.04, 0.03, 14, MAT.sconceGlow, 0, -0.125, 0);
  g.position.set(x, y, z);
  g.rotation.y = ry;
  return g;
}

/**
 * Build pakistani_house.glb — Contemporary 2-story DHA/Bahria-style modern residence.
 */
function buildHouseGroup() {
  const root = new THREE.Group();
  root.name = 'house_root';

  // Architectural presentation lot slab (compact & grounded)
  addBox(root, 12.6, 0.32, 9.8, MAT.darkMetal, 0.55, -0.16, 0.05, 0.04, 'lot_plinth');
  addBox(root, 12.3, 0.08, 9.5, MAT.pavers, 0.55, 0.02, 0.05, 0.01, 'courtyard_pavers');

  // Landscaped lawn beds with concrete curb edging
  addBox(root, 3.1, 0.08, 1.65, MAT.grass, -3.55, 0.04, 3.25, 0.01);
  addBox(root, 3.26, 0.1, 0.12, MAT.concrete, -3.55, 0.05, 2.42);
  addBox(root, 1.5, 0.08, 5.2, MAT.grass, -4.45, 0.04, -0.35, 0.01);
  addBox(root, 0.12, 0.1, 5.32, MAT.concrete, -3.68, 0.05, -0.35);

  // Contemporary boundary walls with recessed architectural feature slots & travertine piers
  const backW = addBox(root, 10.6, 1.08, 0.22, MAT.stuccoWarm, -0.1, 0.54, -4.25, 0.01);
  backW.name = 'boundary_back';
  addBox(root, 10.74, 0.07, 0.3, MAT.darkMetal, -0.1, 1.11, -4.25, 0.01);

  const leftW = addBox(root, 0.22, 1.08, 8.6, MAT.stuccoWarm, -5.3, 0.54, 0.05, 0.01);
  leftW.name = 'boundary_left';
  addBox(root, 0.3, 0.07, 8.74, MAT.darkMetal, -5.3, 1.11, 0.05, 0.01);

  // Front boundary wall (left section + right section flanking sliding gate)
  addBox(root, 3.55, 1.02, 0.22, MAT.stuccoWarm, -3.55, 0.51, 4.25, 0.01);
  addBox(root, 3.62, 0.07, 0.3, MAT.darkMetal, -3.55, 1.05, 4.25, 0.01);
  addBox(root, 1.95, 1.02, 0.22, MAT.stuccoWarm, 2.25, 0.51, 4.25, 0.01);
  addBox(root, 2.02, 0.07, 0.3, MAT.darkMetal, 2.25, 1.05, 4.25, 0.01);

  // Travertine gate pillars + glowing pillar cap lamps
  for (const px of [-1.72, 1.18]) {
    addBox(root, 0.42, 1.28, 0.42, MAT.travertine, px, 0.64, 4.25, 0.02);
    addBox(root, 0.5, 0.08, 0.5, MAT.darkMetal, px, 1.31, 4.25, 0.01);
    const lamp = addBox(root, 0.2, 0.08, 0.2, MAT.sconceGlow, px, 1.39, 4.25, 0.01);
    lamp.name = 'pillar_lamp';
  }

  // Sliding modern dark-steel + warm teak slatted main gate
  addBox(root, 2.66, 0.07, 0.07, MAT.darkMetal, -0.27, 1.06, 4.25);
  addBox(root, 2.66, 0.07, 0.07, MAT.darkMetal, -0.27, 0.16, 4.25);
  addBox(root, 0.08, 0.96, 0.08, MAT.darkMetal, -1.56, 0.61, 4.25);
  addBox(root, 0.08, 0.96, 0.08, MAT.darkMetal, 1.02, 0.61, 4.25);
  for (let i = 0; i < 13; i++) {
    addBox(root, 0.11, 0.84, 0.04, MAT.teak, -1.41 + i * 0.19, 0.61, 4.25, 0.005);
  }

  // === MAIN 2-STORY HOUSE BODY (group centered nicely on lot) ===
  const house = new THREE.Group();
  house.name = 'house';
  house.position.set(-1.15, 0.06, -0.65);

  // Raised concrete podium + wide floating entrance steps
  addBox(house, 5.4, 0.26, 4.6, MAT.concrete, 0, 0.13, 0.1, 0.02);
  addBox(house, 1.75, 0.12, 0.52, MAT.travertine, 0.72, 0.06, 2.62, 0.015);
  addBox(house, 1.55, 0.12, 0.44, MAT.travertine, 0.72, 0.18, 2.38, 0.015);

  // Ground floor main mass (stucco + right concrete feature wing)
  addBox(house, 5.05, 1.85, 3.85, MAT.stucco, 0, 1.185, -0.1, 0.03);
  // Double-height warm travertine left projection block
  addBox(house, 1.85, 3.92, 4.05, MAT.travertine, -1.62, 2.22, 0.06, 0.03);

  // First floor cantilevered main suite mass (modern Pakistani overhang!)
  addBox(house, 3.65, 1.78, 3.5, MAT.stucco, 0.82, 3.16, 0.22, 0.03);

  // Dark charcoal architectural band fascia between floors & roofline
  addBox(house, 5.45, 0.22, 4.45, MAT.darkMetal, 0.05, 2.18, 0.08, 0.02);
  addBox(house, 5.55, 0.24, 4.55, MAT.darkMetal, 0.05, 4.12, 0.06, 0.02);

  // First-floor front recessed balcony with frameless glass balustrade & dark rail
  addBox(house, 2.55, 0.06, 0.82, MAT.pavers, 1.12, 2.32, 2.1, 0.01);
  const railGlass = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.58, 0.03), MAT.glassRail);
  railGlass.position.set(1.12, 2.62, 2.48);
  house.add(railGlass);
  addBox(house, 2.56, 0.04, 0.055, MAT.darkMetal, 1.12, 2.92, 2.48, 0.008);

  // Vertical teak louver privacy screen flanking balcony
  for (let i = 0; i < 6; i++) {
    addBox(house, 0.05, 1.75, 0.16, MAT.teak, 2.42, 3.18, 1.35 + i * 0.18, 0.006);
  }

  // Flat RCC rooftop slab + parapet walls + dark coping
  addBox(house, 5.2, 0.1, 4.2, MAT.concrete, 0.05, 4.25, 0.04, 0.01);
  const ph = 0.42;
  addBox(house, 5.22, ph, 0.16, MAT.stucco, 0.05, 4.48, 2.08, 0.01);
  addBox(house, 5.22, ph, 0.16, MAT.stucco, 0.05, 4.48, -2.0, 0.01);
  addBox(house, 0.16, ph, 4.24, MAT.stucco, -2.48, 4.48, 0.04, 0.01);
  addBox(house, 0.16, ph, 4.24, MAT.stucco, 2.58, 4.48, 0.04, 0.01);
  // Dark coping caps
  addBox(house, 5.3, 0.05, 0.24, MAT.darkMetal, 0.05, 4.71, 2.08, 0.008);
  addBox(house, 5.3, 0.05, 0.24, MAT.darkMetal, 0.05, 4.71, -2.0, 0.008);
  addBox(house, 0.24, 0.05, 4.3, MAT.darkMetal, -2.48, 4.71, 0.04, 0.008);
  addBox(house, 0.24, 0.05, 4.3, MAT.darkMetal, 2.58, 4.71, 0.04, 0.008);

  // Rooftop Mumty (stair tower) with door + small louver window + overhang cap
  addBox(house, 1.55, 1.25, 1.45, MAT.stuccoWarm, -1.62, 4.86, -1.1, 0.02);
  addBox(house, 1.76, 0.12, 1.66, MAT.darkMetal, -1.62, 5.52, -1.1, 0.015);
  addBox(house, 0.56, 0.96, 0.05, MAT.teak, -1.62, 4.78, -0.36, 0.008);

  // Elevated ribbed rooftop water tank on steel stand
  house.add(makeWaterTank(-1.62, 5.58, -1.1));

  // Recessed framed windows (front, first-floor, and side facade)
  house.add(makeRecessedWindow(1.12, 1.05, -1.62, 3.16, 2.08));
  house.add(makeRecessedWindow(1.12, 0.92, -1.62, 1.18, 2.08));
  house.add(makeRecessedWindow(1.55, 1.02, 1.05, 3.22, 1.97));
  house.add(makeRecessedWindow(0.95, 0.85, 1.65, 1.22, 1.82));
  // Tall double-height side stairwell window
  house.add(makeRecessedWindow(1.18, 2.55, 2.55, 2.15, 0.05, Math.PI / 2));

  // Ground floor entrance canopy + double-panel teak door with brushed pull handle
  addBox(house, 1.52, 0.11, 0.85, MAT.darkMetal, 0.65, 2.12, 2.22, 0.015);
  addBox(house, 1.02, 1.78, 0.12, MAT.darkMetal, 0.65, 1.15, 1.84, 0.01);
  addBox(house, 0.88, 1.66, 0.08, MAT.teak, 0.65, 1.14, 1.88, 0.01);
  addCyl(house, 0.015, 0.015, 0.48, 10, MAT.aluminum, 0.92, 1.16, 1.95);

  // Exterior architectural up/down wall sconces
  house.add(makeWallSconce(-0.02, 1.68, 1.88));
  house.add(makeWallSconce(1.26, 1.68, 1.88));
  house.add(makeWallSconce(-0.88, 3.3, 2.08));
  house.add(makeWallSconce(2.6, 1.72, -1.15, Math.PI / 2));

  // 2 realistic split AC outdoor units on side wall L-brackets
  house.add(makeSplitAC(2.68, 1.02, -1.18));
  house.add(makeSplitAC(2.68, 1.72, -1.18));

  // Wall-mounted covered utility electricity meter box (clean target for pole drop!)
  addBox(house, 0.18, 0.46, 0.34, MAT.galvanized, 2.62, 1.52, -1.78, 0.015, 'electricity_meter');
  addBox(house, 0.04, 0.12, 0.18, MAT.darkMetal, 2.71, 1.6, -1.78, 0.005);

  // Organic courtyard trees & layered shrubbery
  root.add(makeOrganicTree(-3.85, 0.06, 3.25, 0.95, 'broadleaf'));
  root.add(makeOrganicTree(-2.75, 0.06, 3.38, 0.72, 'cypress'));
  root.add(makeOrganicTree(-4.45, 0.06, -1.8, 1.05, 'broadleaf'));
  root.add(makeOrganicTree(-4.45, 0.06, 0.9, 0.78, 'cypress'));

  root.add(house);
  return root;
}

/**
 * Build solar_equipment.glb — Elevated 2x5 PV array on steel A-frames,
 * Livoltek GF1-6K248S3 hybrid inverter + DB box, modular LFP battery cabinet
 * with toggleable solid door, and detailed utility pole + transformer.
 */
function buildEquipmentGroup() {
  const root = new THREE.Group();
  root.name = 'equipment_root';

  // === 1. ELEVATED ROOFTOP SOLAR ARRAY (aligned flush on house RCC slab y=4.30) ===
  const solar = new THREE.Group();
  solar.name = 'solar';
  solar.position.set(-0.22, 4.36, -0.58);

  const tilt = 0.30; // ~17.2° optimal south tilt
  const rowZs = [-0.74, 0.76];
  for (const rz of rowZs) {
    // Concrete ballast blocks anchored flush on roof slab
    for (const lx of [-1.42, 0, 1.42]) {
      addBox(solar, 0.24, 0.08, 0.18, MAT.concrete, lx, 0.04, rz - 0.38, 0.01);
      addBox(solar, 0.24, 0.08, 0.18, MAT.concrete, lx, 0.04, rz + 0.38, 0.01);
      // Galvanized rear & front A-frame legs
      addBox(solar, 0.045, 0.66, 0.045, MAT.galvanized, lx, 0.37, rz - 0.38, 0.004);
      addBox(solar, 0.045, 0.42, 0.045, MAT.galvanized, lx, 0.25, rz + 0.38, 0.004);
      // Angled truss rafter supporting rails
      const rafter = addBox(solar, 0.042, 0.042, 0.94, MAT.galvanized, lx, 0.56, rz, 0.004);
      rafter.rotation.x = tilt;
    }

    // Twin horizontal extruded aluminum mounting rails
    for (const offZ of [-0.32, 0.32]) {
      const railY = offZ < 0 ? 0.69 : 0.49;
      addBox(solar, 3.36, 0.04, 0.04, MAT.aluminum, 0, railY, rz + offZ, 0.005);
    }

    // 5 half-cut monocrystalline PERC solar modules per row (10 total illustrative)
    for (let c = 0; c < 5; c++) {
      const px = -1.32 + c * 0.66;
      const mod = new THREE.Group();
      // Aluminum bezel frame + solar cell face
      addBox(mod, 0.62, 0.036, 1.12, MAT.aluminum, 0, 0, 0, 0.004);
      const cellPlate = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.008, 1.08), MAT.solarCell);
      cellPlate.position.y = 0.018;
      cellPlate.castShadow = true;
      mod.add(cellPlate);
      // Rear junction box detail
      addBox(mod, 0.1, 0.03, 0.1, MAT.darkMetal, 0, -0.025, -0.35);

      mod.position.set(px, 0.61, rz);
      mod.rotation.x = tilt;
      solar.add(mod);
    }
  }
  root.add(solar);

  // === 2. WALL-MOUNTED HYBRID INVERTER STATION (mounted cleanly beside house right wall!) ===
  const inverter = new THREE.Group();
  inverter.name = 'inverter';
  inverter.position.set(1.78, 0.06, 0.12);

  // Concrete equipment pad flush against house wall
  addBox(inverter, 1.08, 0.14, 0.88, MAT.concrete, 0, 0.07, 0, 0.015);
  // Structural mounting backing wall pillar connecting visually to house side wall
  addBox(inverter, 0.88, 2.02, 0.18, MAT.stuccoWarm, 0, 1.15, -0.26, 0.015);
  addBox(inverter, 0.94, 0.06, 0.24, MAT.darkMetal, 0, 2.18, -0.26, 0.01);

  // Livoltek GF1-6K248S3 beveled hybrid inverter chassis
  addBox(inverter, 0.68, 1.02, 0.24, MAT.inverterBody, 0, 1.44, -0.04, 0.035);
  // Front faceplate quad mapped to high-DPI inverter_face.png
  const facePlane = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.98), MAT.inverterFace);
  facePlane.position.set(0, 1.44, 0.082);
  facePlane.name = 'inverter_faceplate';
  inverter.add(facePlane);

  // Side die-cast heatsink fins
  for (let i = 0; i < 6; i++) {
    addBox(inverter, 0.035, 0.84, 0.02, MAT.galvanized, -0.35, 1.44, -0.12 + i * 0.034, 0.003);
    addBox(inverter, 0.035, 0.84, 0.02, MAT.galvanized, 0.35, 1.44, -0.12 + i * 0.034, 0.003);
  }

  // Bottom MC4/AC cable glands
  for (let i = 0; i < 5; i++) {
    addCyl(inverter, 0.018, 0.018, 0.07, 10, MAT.darkMetal, -0.2 + i * 0.1, 0.9, -0.04);
  }

  // Adjacent IP65 AC/DC breaker DB box + vertical PVC trunking
  addBox(inverter, 0.38, 0.44, 0.16, MAT.acBody, 0, 0.56, -0.07, 0.018);
  addBox(inverter, 0.28, 0.14, 0.025, MAT.glassRail, 0, 0.62, 0.015, 0.004);
  addBox(inverter, 0.06, 0.18, 0.05, MAT.conduitGrey, 0, 0.84, -0.1);
  root.add(inverter);

  // === 3. GROUND-MOUNTED MODULAR LFP BATTERY CABINET ===
  const battery = new THREE.Group();
  battery.name = 'battery';
  battery.position.set(2.96, 0.06, 0.22);

  addBox(battery, 1.12, 0.14, 0.82, MAT.concrete, 0, 0.07, 0, 0.015);
  // Structural corner steel cabinet shell (open front for cutaway!)
  addBox(battery, 0.94, 0.1, 0.58, MAT.batteryBody, 0, 0.19, 0, 0.012);
  addBox(battery, 0.94, 0.12, 0.58, MAT.batteryBody, 0, 1.88, 0, 0.012);
  addBox(battery, 0.94, 1.62, 0.06, MAT.batteryBody, 0, 1.04, -0.26, 0.006); // rear wall
  addBox(battery, 0.05, 1.62, 0.56, MAT.batteryBody, -0.445, 1.04, 0, 0.006); // left wall
  addBox(battery, 0.05, 1.62, 0.56, MAT.batteryBody, 0.445, 1.04, 0, 0.006); // right wall

  // 4 detailed rack-mounted battery module drawers inside cabinet
  for (let i = 0; i < 4; i++) {
    const my = 0.44 + i * 0.38;
    addBox(battery, 0.78, 0.28, 0.42, MAT.batteryRack, 0, my, -0.02, 0.012);
    // Anodized front bezel + handles + DC terminal studs
    addBox(battery, 0.72, 0.22, 0.025, MAT.darkMetal, 0, my, 0.2, 0.008);
    addBox(battery, 0.03, 0.12, 0.03, MAT.aluminum, -0.32, my, 0.22, 0.004);
    addBox(battery, 0.03, 0.12, 0.03, MAT.aluminum, 0.32, my, 0.22, 0.004);
    addCyl(battery, 0.018, 0.018, 0.035, 10, MAT.copperBus, -0.22, my + 0.03, 0.22, Math.PI / 2);
    addCyl(battery, 0.018, 0.018, 0.035, 10, MAT.darkMetal, -0.15, my + 0.03, 0.22, Math.PI / 2);
  }

  // Removable realistic external enclosure door (named separately so Cutaway toggles it!)
  const batDoorGroup = new THREE.Group();
  batDoorGroup.name = 'battery_door';
  addBox(batDoorGroup, 0.88, 1.6, 0.04, MAT.batteryBody, 0, 1.04, 0.27, 0.01);
  const doorFace = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 1.56), MAT.batteryDoor);
  doorFace.position.set(0, 1.04, 0.292);
  batDoorGroup.add(doorFace);
  battery.add(batDoorGroup);

  root.add(battery);

  // === 4. DETAILED SPUN-CONCRETE UTILITY POLE & DISTRIBUTION TRANSFORMER ===
  const grid = new THREE.Group();
  grid.name = 'grid';
  grid.position.set(5.15, 0.06, -2.55);

  // Concrete collar footing
  addCyl(grid, 0.26, 0.34, 0.22, 16, MAT.concrete, 0, 0.11, 0);
  // Tapered concrete pole shaft
  addCyl(grid, 0.095, 0.175, 5.2, 18, MAT.concrete, 0, 2.6, 0);

  // Double steel channel crossarms with tightly bolted diagonal angle braces
  for (const cy of [4.62, 3.92]) {
    const w = cy > 4.2 ? 2.2 : 1.65;
    addBox(grid, w, 0.09, 0.09, MAT.darkMetal, 0, cy, 0, 0.008);
    // Diagonal steel struts bolted flush from pole shaft up to crossarm underside (V-brace)
    const s1 = addBox(grid, 0.032, 0.52, 0.032, MAT.galvanized, -0.24, cy - 0.19, 0);
    s1.rotation.z = 0.82;
    const s2 = addBox(grid, 0.032, 0.52, 0.032, MAT.galvanized, 0.24, cy - 0.19, 0);
    s2.rotation.z = -0.82;
  }

  // Ribbed ceramic pin insulators via LatheGeometry
  const insProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.045, 0.0),
    new THREE.Vector2(0.075, 0.05),
    new THREE.Vector2(0.045, 0.08),
    new THREE.Vector2(0.068, 0.13),
    new THREE.Vector2(0.04, 0.16),
    new THREE.Vector2(0.05, 0.21),
    new THREE.Vector2(0.0, 0.22),
  ];
  const insGeo = new THREE.LatheGeometry(insProfile, 16);
  for (const ix of [-0.9, 0, 0.9]) {
    const ins = new THREE.Mesh(insGeo, MAT.ceramic);
    ins.position.set(ix, 4.66, 0);
    ins.castShadow = true;
    grid.add(ins);
  }

  // Detailed oil-cooled pole-mounted distribution transformer with cooling fins & bushings
  const xfmr = new THREE.Group();
  xfmr.position.set(0.38, 3.15, 0.16);
  addBox(xfmr, 0.28, 0.06, 0.18, MAT.darkMetal, -0.2, 0.18, -0.06);
  addBox(xfmr, 0.28, 0.06, 0.18, MAT.darkMetal, -0.2, -0.18, -0.06);
  addCyl(xfmr, 0.25, 0.25, 0.64, 22, MAT.darkMetal, 0, 0, 0);
  // Radial cooling fins
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.54, 0.14), MAT.galvanized);
    fin.position.set(Math.cos(ang) * 0.27, 0, Math.sin(ang) * 0.27);
    fin.rotation.y = -ang + Math.PI / 2;
    xfmr.add(fin);
  }
  // 3 top porcelain HV bushings
  for (const bx of [-0.11, 0, 0.11]) {
    addCyl(xfmr, 0.024, 0.032, 0.16, 10, MAT.ceramic, bx, 0.4, 0);
  }
  grid.add(xfmr);

  // Subtle vertical ground conduit down the pole
  addCyl(grid, 0.022, 0.022, 3.1, 8, MAT.rubberCable, -0.15, 1.55, 0.06);

  root.add(grid);
  return root;
}

async function exportGlb(object, filename) {
  const exporter = new GLTFExporter();
  const ab = await new Promise((resolve, reject) => {
    exporter.parse(
      object,
      (res) => resolve(res),
      (err) => reject(err),
      { binary: true, onlyVisible: true }
    );
  });
  const outPath = path.join(OUT_DIR, filename);
  fs.writeFileSync(outPath, Buffer.from(ab));
  const kb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(`EXPORTED: ${outPath} (${kb} KB)`);
}

async function main() {
  const house = buildHouseGroup();
  const equip = buildEquipmentGroup();
  await exportGlb(house, 'pakistani_house.glb');
  await exportGlb(equip, 'solar_equipment.glb');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
