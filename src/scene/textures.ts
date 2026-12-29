import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function addNoise(ctx: CanvasRenderingContext2D, w: number, h: number, baseRgb: [number, number, number], strength: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * strength;
    data[i] = Math.max(0, Math.min(255, baseRgb[0] + n));
    data[i + 1] = Math.max(0, Math.min(255, baseRgb[1] + n));
    data[i + 2] = Math.max(0, Math.min(255, baseRgb[2] + n));
    data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function createStuccoTextures(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(256, 256);
  addNoise(ctx, 256, 256, [232, 234, 236], 14);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);

  const [b, bctx] = makeCanvas(256, 256);
  addNoise(bctx, 256, 256, [128, 128, 128], 46);
  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  return { map, bumpMap };
}

export function createTravertineTextures(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#c4b196';
  ctx.fillRect(0, 0, 256, 256);

  // Horizontal coursed warm travertine stone blocks
  const rows = 8;
  const rh = 256 / rows;
  for (let r = 0; r < rows; r++) {
    const shade = 186 + ((r * 17) % 24) - 12;
    ctx.fillStyle = `rgb(${shade}, ${shade - 18}, ${shade - 40})`;
    ctx.fillRect(0, r * rh + 1, 256, rh - 2);

    // Subtle sedimentary veining
    ctx.strokeStyle = 'rgba(110, 88, 62, 0.16)';
    ctx.lineWidth = 1;
    for (let v = 0; v < 3; v++) {
      ctx.beginPath();
      const y = r * rh + 6 + v * 9;
      ctx.moveTo(0, y);
      ctx.lineTo(256, y + ((r + v) % 2 === 0 ? 1.5 : -1.5));
      ctx.stroke();
    }

    // Vertical mortar joints staggered
    const offset = (r % 2) * 42;
    ctx.fillStyle = 'rgba(80, 66, 52, 0.35)';
    for (let x = offset; x < 256; x += 85) {
      ctx.fillRect(x, r * rh, 2, rh);
    }
  }

  const [b, bctx] = makeCanvas(256, 256);
  bctx.fillStyle = '#c8c8c8';
  bctx.fillRect(0, 0, 256, 256);
  bctx.fillStyle = '#555555';
  for (let r = 0; r < rows; r++) {
    bctx.fillRect(0, r * rh, 256, 2);
    const offset = (r % 2) * 42;
    for (let x = offset; x < 256; x += 85) {
      bctx.fillRect(x, r * rh, 2, rh);
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1.5, 1.5);

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(1.5, 1.5);
  return { map, bumpMap };
}

export function createConcreteTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  addNoise(ctx, 256, 256, [172, 177, 184], 22);
  ctx.strokeStyle = 'rgba(60, 70, 82, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0, 0, 128, 128);
  ctx.strokeRect(128, 128, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

export function createPaverTexture(isLight: boolean): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = isLight ? '#b4bcc8' : '#323a46';
  ctx.fillRect(0, 0, 256, 256);
  const step = 32;
  for (let y = 0; y < 256; y += step) {
    for (let x = 0; x < 256; x += step) {
      const alt = ((x / step) + (y / step)) % 2 === 0;
      ctx.fillStyle = isLight
        ? alt
          ? '#c7ced8'
          : '#bcc5d1'
        : alt
          ? '#3b4453'
          : '#333b48';
      ctx.fillRect(x + 1.5, y + 1.5, step - 3, step - 3);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.5, 4);
  return tex;
}

export function createGrassTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);
  addNoise(ctx, 256, 256, [66, 108, 68], 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

export function createSolarPanelTextures(): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const [c, ctx] = makeCanvas(512, 512);
  // Brushed anodized aluminum outer frame
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(10, 10, 492, 492);

  // Dark backsheet
  const pad = 16;
  ctx.fillStyle = '#071225';
  ctx.fillRect(pad, pad, 512 - pad * 2, 512 - pad * 2);

  // 6 x 10 chamfered monocrystalline silicon wafers
  const cols = 6;
  const rows = 10;
  const cw = (512 - pad * 2) / cols;
  const ch = (512 - pad * 2) / rows;

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = pad + col * cw + 2;
      const y = pad + r * ch + 2;
      const w = cw - 4;
      const h = ch - 4;
      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      const tint = (r + col) % 2 === 0 ? 0 : 6;
      grad.addColorStop(0, `rgb(${11 + tint}, ${29 + tint}, ${66 + tint})`);
      grad.addColorStop(0.55, `rgb(${15 + tint}, ${42 + tint}, ${90 + tint})`);
      grad.addColorStop(1, `rgb(${9 + tint}, ${24 + tint}, ${54 + tint})`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 4);
      ctx.fill();

      // 5 fine silver busbars
      ctx.strokeStyle = 'rgba(205, 224, 248, 0.32)';
      ctx.lineWidth = 0.8;
      for (let b = 1; b <= 5; b++) {
        const bx = x + (w * b) / 6;
        ctx.beginPath();
        ctx.moveTo(bx, y);
        ctx.lineTo(bx, y + h);
        ctx.stroke();
      }
    }
  }

  // Roughness map: glassy cells (dark = smooth/glossy), brushed frame (lighter)
  const [rc, rctx] = makeCanvas(256, 256);
  rctx.fillStyle = '#888888';
  rctx.fillRect(0, 0, 256, 256);
  rctx.fillStyle = '#202020';
  rctx.fillRect(8, 8, 240, 240);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const roughnessMap = new THREE.CanvasTexture(rc);
  return { map, roughnessMap };
}

export function createInverterFaceTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 384);
  // Matte pearl-white industrial enclosure with dark center bezel (Livoltek GF1 style)
  const g = ctx.createLinearGradient(0, 0, 0, 384);
  g.addColorStop(0, '#f4f6f9');
  g.addColorStop(1, '#dce2ea');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 384);

  // Subtle side bevel border
  ctx.strokeStyle = '#b9c4d1';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 250, 378);

  // Upper dark acrylic LCD display band
  ctx.fillStyle = '#0f1621';
  ctx.beginPath();
  ctx.roundRect(36, 62, 184, 110, 14);
  ctx.fill();

  // LCD screen glass recess
  ctx.fillStyle = '#071c2b';
  ctx.beginPath();
  ctx.roundRect(62, 82, 132, 58, 6);
  ctx.fill();
  ctx.strokeStyle = 'rgba(84, 169, 255, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(64, 84, 128, 54);

  // Screen graphic telemetry line
  ctx.strokeStyle = '#42d392';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(74, 120);
  ctx.lineTo(100, 108);
  ctx.lineTo(126, 116);
  ctx.lineTo(154, 96);
  ctx.lineTo(182, 106);
  ctx.stroke();

  // Four physical tactile buttons below LCD
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = '#253142';
    ctx.beginPath();
    ctx.arc(82 + i * 31, 156, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Brand emblem
  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 21px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('LIVOLTEK', 128, 224);
  ctx.fillStyle = '#64748b';
  ctx.font = '600 11px Inter, sans-serif';
  ctx.fillText('HYBRID INVERTER', 128, 242);

  // Precision cooling louver slots
  ctx.fillStyle = '#94a3b8';
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.roundRect(52, 274 + i * 13, 152, 4.5, 2.2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createEnvironmentMap(
  renderer: THREE.WebGLRenderer,
  mode: 'morning' | 'day' | 'golden' | 'night',
  isLightTheme: boolean
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const palette = {
    day: { top: isLightTheme ? 0xb8dcff : 0x4570a8, bottom: isLightTheme ? 0xeef3f8 : 0x1b2433, card1: 0xffffff, card2: 0xffeacc },
    morning: { top: 0x9ec5f0, bottom: 0x3b2f2e, card1: 0xffd7a8, card2: 0xc2dfff },
    golden: { top: 0x6f7eb8, bottom: 0x3d2a22, card1: 0xffbd75, card2: 0x9ec2f5 },
    night: { top: 0x263f66, bottom: 0x111722, card1: 0x8bb8ff, card2: 0xffd08a },
  }[mode];

  const skyGeo = new THREE.SphereGeometry(24, 18, 12);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      topColor: { value: new THREE.Color(palette.top) },
      bottomColor: { value: new THREE.Color(palette.bottom) },
    },
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      varying vec3 vPos;
      void main() {
        float h = clamp((vPos.y + 8.0) / 24.0, 0.0, 1.0);
        gl_FragColor = vec4(mix(bottomColor, topColor, h), 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const panelGeo = new THREE.PlaneGeometry(10, 6);
  const p1 = new THREE.Mesh(panelGeo, new THREE.MeshBasicMaterial({ color: palette.card1 }));
  p1.position.set(11, 10, 9);
  p1.lookAt(0, 0, 0);
  envScene.add(p1);

  const p2 = new THREE.Mesh(panelGeo, new THREE.MeshBasicMaterial({ color: palette.card2 }));
  p2.position.set(-10, 6, -7);
  p2.lookAt(0, 0, 0);
  envScene.add(p2);

  const target = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  panelGeo.dispose();
  (p1.material as THREE.Material).dispose();
  (p2.material as THREE.Material).dispose();
  return target.texture;
}

/**
 * Custom GLSL animated energy-flow conduit shader (continuous light pulses with
 * smooth directional tails — completely replaces bead-like sphere particles).
 */
export function createEnergyFlowMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uPhase: { value: 0.0 },
      uIntensity: { value: 0.0 }, // 0 = idle faint wire, 1 = full power glow
      uOpacity: { value: 0.22 },
      uRepeats: { value: 3.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uPhase;
      uniform float uIntensity;
      uniform float uOpacity;
      uniform float uRepeats;
      varying vec2 vUv;

      void main() {
        // Repeating directional wave with crisp leading edge & soft trailing tail
        float t = fract(vUv.x * uRepeats - uPhase);
        float core = smoothstep(0.35, 0.92, t) * (1.0 - smoothstep(0.92, 1.0, t));
        float tail = smoothstep(0.05, 0.9, t) * 0.45;
        float pulse = (core * 1.15 + tail) * uIntensity;
        float baseLine = 0.22;
        float alpha = clamp(uOpacity * (baseLine + pulse), 0.0, 0.95);
        vec3 col = mix(uColor * 0.65, uColor * 1.35 + vec3(0.22), core * uIntensity);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}
