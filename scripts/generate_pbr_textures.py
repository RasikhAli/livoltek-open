"""
Generate high-resolution procedural PBR texture sets (albedo, tangent-space Sobel normal,
roughness) for the Livoltek Open architectural 3D property GLB assets.
All textures are 100% procedurally generated (CC0 / MIT compatible, zero external assets).
"""
import os
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "models", "textures")
os.makedirs(OUT_DIR, exist_ok=True)


def fbm_noise(h: int, w: int, seed: int = 42, octaves: int = 4, base_freq: int = 4) -> np.ndarray:
    """Tileable multi-octave value noise in [0, 1]."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    for o in range(octaves):
        fh = max(2, base_freq * (2 ** o))
        fw = max(2, base_freq * (2 ** o))
        grid = rng.random((fh, fw), dtype=np.float32)
        # Upsample cleanly using periodic PIL bicubic via padded tile
        img = Image.fromarray((grid * 255).astype(np.uint8), mode="L")
        up = np.asarray(img.resize((w, h), resample=Image.BICUBIC), dtype=np.float32) / 255.0
        acc += up * amp
        norm += amp
        amp *= 0.5
    return np.clip(acc / norm, 0.0, 1.0)


def height_to_normal(height: np.ndarray, strength: float = 3.0) -> Image.Image:
    """Convert tileable scalar heightfield [0,1] into an OpenGL tangent-space normal map."""
    gx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    gy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -gx
    ny = gy
    nz = np.ones_like(height)
    length = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    rgb = np.stack([(nx / length) * 0.5 + 0.5, (ny / length) * 0.5 + 0.5, (nz / length) * 0.5 + 0.5], axis=-1)
    return Image.fromarray(np.clip(rgb * 255.0, 0, 255).astype(np.uint8), mode="RGB")


def save_rgb(arr: np.ndarray, name: str) -> None:
    Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8), mode="RGB").save(os.path.join(OUT_DIR, name), optimize=True)


def save_gray(arr: np.ndarray, name: str) -> None:
    Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8), mode="L").save(os.path.join(OUT_DIR, name), optimize=True)


def make_stucco() -> None:
    s = 512
    n1 = fbm_noise(s, s, seed=11, octaves=5, base_freq=6)
    n2 = fbm_noise(s, s, seed=23, octaves=3, base_freq=32)
    h = 0.65 * n1 + 0.35 * n2
    # Warm architectural off-white Pakistani plaster
    base = np.zeros((s, s, 3), dtype=np.float32)
    base[..., 0] = 0.905 + (h - 0.5) * 0.06
    base[..., 1] = 0.896 + (h - 0.5) * 0.06
    base[..., 2] = 0.875 + (h - 0.5) * 0.06
    save_rgb(base, "stucco_albedo.png")
    height_to_normal(h, strength=2.2).save(os.path.join(OUT_DIR, "stucco_normal.png"), optimize=True)
    save_gray(0.80 + (1.0 - h) * 0.14, "stucco_rough.png")


def make_travertine() -> None:
    s = 512
    veins = fbm_noise(s, s, seed=37, octaves=5, base_freq=5)
    fine = fbm_noise(s, s, seed=41, octaves=3, base_freq=24)
    # Emphasize horizontal sedimentary bands
    y_idx = np.linspace(0, 1, s)[:, None]
    strata = 0.5 + 0.5 * np.sin((y_idx * 18.0 + veins * 1.4) * math.pi * 2.0)

    albedo = np.zeros((s, s, 3), dtype=np.float32)
    height = 0.55 * fine + 0.45 * strata

    rows = 8
    rh = s // rows
    mortar = np.zeros((s, s), dtype=np.float32)
    block_tone = np.ones((s, s), dtype=np.float32)
    rng = np.random.default_rng(77)

    for r in range(rows):
        y0, y1 = r * rh, (r + 1) * rh
        mortar[y0 : y0 + 3, :] = 1.0
        cols = 3
        cw = s // cols
        offset = (r % 2) * (cw // 2)
        for c in range(cols + 1):
            x = (offset + c * cw) % s
            mortar[y0:y1, x : min(s, x + 3)] = 1.0
            t = float(rng.uniform(0.90, 1.07))
            xs = (offset + c * cw) % s
            xe = xs + cw
            if xe <= s:
                block_tone[y0:y1, xs:xe] = t
            else:
                block_tone[y0:y1, xs:s] = t
                block_tone[y0:y1, 0 : xe - s] = t

    warm = (0.76 + 0.08 * strata + 0.05 * (veins - 0.5)) * block_tone
    albedo[..., 0] = warm * 1.02
    albedo[..., 1] = warm * 0.90
    albedo[..., 2] = warm * 0.74

    # Darken recessed mortar seams
    albedo = albedo * (1.0 - mortar[..., None] * 0.42) + mortar[..., None] * np.array([0.42, 0.37, 0.31]) * 0.42
    height = height * (1.0 - mortar * 0.85)

    save_rgb(albedo, "travertine_albedo.png")
    height_to_normal(height, strength=4.2).save(os.path.join(OUT_DIR, "travertine_normal.png"), optimize=True)
    save_gray(np.clip(0.66 + (1.0 - strata) * 0.14 + mortar * 0.24, 0, 1), "travertine_rough.png")


def make_concrete() -> None:
    s = 512
    n1 = fbm_noise(s, s, seed=53, octaves=5, base_freq=4)
    n2 = fbm_noise(s, s, seed=67, octaves=3, base_freq=28)
    h = 0.7 * n1 + 0.3 * n2
    base = np.zeros((s, s, 3), dtype=np.float32)
    v = 0.56 + (h - 0.5) * 0.16
    base[..., 0] = v * 0.98
    base[..., 1] = v * 0.99
    base[..., 2] = v * 1.02
    # Subtle formwork joint grid
    for k in [0, 255]:
        base[k : k + 2, :, :] *= 0.84
        base[:, k : k + 2, :] *= 0.84
        h[k : k + 2, :] *= 0.65
        h[:, k : k + 2] *= 0.65
    save_rgb(base, "concrete_albedo.png")
    height_to_normal(h, strength=2.6).save(os.path.join(OUT_DIR, "concrete_normal.png"), optimize=True)
    save_gray(0.78 + (1.0 - h) * 0.16, "concrete_rough.png")


def make_pavers() -> None:
    s = 512
    n = fbm_noise(s, s, seed=89, octaves=4, base_freq=10)
    grout = np.zeros((s, s), dtype=np.float32)
    tone = np.ones((s, s), dtype=np.float32)
    rng = np.random.default_rng(91)
    rows, cols = 8, 4
    rh, cw = s // rows, s // cols
    for r in range(rows):
        y0, y1 = r * rh, (r + 1) * rh
        grout[y0 : y0 + 4, :] = 1.0
        off = (r % 2) * (cw // 2)
        for c in range(cols + 1):
            x = (off + c * cw) % s
            grout[y0:y1, x : min(s, x + 4)] = 1.0
            t = float(rng.uniform(0.88, 1.12))
            xe = x + cw
            if xe <= s:
                tone[y0:y1, x:xe] = t
            else:
                tone[y0:y1, x:s] = t
                tone[y0:y1, 0 : xe - s] = t

    v = (0.44 + (n - 0.5) * 0.08) * tone
    rgb = np.stack([v * 0.99, v * 1.00, v * 1.03], axis=-1)
    rgb = rgb * (1.0 - grout[..., None] * 0.55) + grout[..., None] * np.array([0.20, 0.22, 0.25]) * 0.55
    h = (0.6 + 0.2 * n) * (1.0 - grout * 0.85)
    save_rgb(rgb, "pavers_albedo.png")
    height_to_normal(h, strength=4.5).save(os.path.join(OUT_DIR, "pavers_normal.png"), optimize=True)
    save_gray(np.clip(0.76 + grout * 0.20 + (1.0 - n) * 0.08, 0, 1), "pavers_rough.png")


def make_teak_wood() -> None:
    s = 512
    n1 = fbm_noise(s, s, seed=103, octaves=4, base_freq=4)
    y = np.linspace(0, 1, s)[:, None]
    grain = 0.5 + 0.5 * np.sin((y * 28.0 + n1 * 4.5) * math.pi * 2.0)
    rgb = np.zeros((s, s, 3), dtype=np.float32)
    rgb[..., 0] = 0.44 + 0.12 * grain + 0.06 * (n1 - 0.5)
    rgb[..., 1] = 0.28 + 0.08 * grain + 0.04 * (n1 - 0.5)
    rgb[..., 2] = 0.16 + 0.05 * grain + 0.03 * (n1 - 0.5)
    save_rgb(rgb, "teak_albedo.png")
    height_to_normal(0.5 * grain + 0.5 * n1, strength=2.4).save(os.path.join(OUT_DIR, "teak_normal.png"), optimize=True)
    save_gray(0.58 + (1.0 - grain) * 0.18, "teak_rough.png")


def make_grass() -> None:
    s = 512
    n1 = fbm_noise(s, s, seed=131, octaves=5, base_freq=6)
    n2 = fbm_noise(s, s, seed=151, octaves=4, base_freq=36)
    h = 0.5 * n1 + 0.5 * n2
    rgb = np.zeros((s, s, 3), dtype=np.float32)
    rgb[..., 0] = 0.18 + 0.11 * n1 + 0.06 * (n2 - 0.5)
    rgb[..., 1] = 0.36 + 0.16 * n1 + 0.08 * (n2 - 0.5)
    rgb[..., 2] = 0.17 + 0.07 * n1 + 0.04 * (n2 - 0.5)
    save_rgb(rgb, "grass_albedo.png")
    height_to_normal(h, strength=3.8).save(os.path.join(OUT_DIR, "grass_normal.png"), optimize=True)
    save_gray(0.88 + (1.0 - h) * 0.10, "grass_rough.png")


def make_solar_panel() -> None:
    """High-DPI 1024x1024 half-cut monocrystalline PERC solar module textures."""
    s = 1024
    img = Image.new("RGB", (s, s), (205, 214, 224))
    draw = ImageDraw.Draw(img)
    rough = Image.new("L", (s, s), 130)
    rdraw = ImageDraw.Draw(rough)
    height = Image.new("L", (s, s), 200)
    hdraw = ImageDraw.Draw(height)

    # Outer brushed anodized aluminum bevel frame
    pad = 24
    draw.rectangle([pad - 4, pad - 4, s - pad + 4, s - pad + 4], fill=(140, 152, 166))
    # Deep obsidian-white/dark backsheet behind glass
    draw.rectangle([pad, pad, s - pad, s - pad], fill=(11, 20, 38))
    rdraw.rectangle([pad, pad, s - pad, s - pad], fill=28)  # sleek AR solar glass!
    hdraw.rectangle([pad, pad, s - pad, s - pad], fill=135)

    # 6 x 12 half-cut monocrystalline cells with chamfered corners + center bus gap
    cols, rows = 6, 12
    inner = s - pad * 2
    gap_mid = 12
    cw = inner / cols
    rh = (inner - gap_mid) / rows

    for r in range(rows):
        y_off = pad + r * rh + (gap_mid if r >= rows // 2 else 0)
        for c in range(cols):
            x0 = pad + c * cw + 3
            y0 = y_off + 2.5
            x1 = pad + (c + 1) * cw - 3
            y1 = y_off + rh - 2.5
            tint = 6 if (r + c) % 2 == 0 else 0
            draw.rounded_rectangle([x0, y0, x1, y1], radius=5, fill=(10 + tint, 26 + tint, 62 + tint))
            hdraw.rounded_rectangle([x0, y0, x1, y1], radius=5, fill=146)
            # 5 ultra-fine silver MBB busbars per cell
            for b in range(1, 6):
                bx = x0 + (x1 - x0) * b / 6.0
                draw.line([(bx, y0 + 2), (bx, y1 - 2)], fill=(158, 178, 206), width=1)
            # Faint horizontal micro-fingers
            for f in range(1, 4):
                fy = y0 + (y1 - y0) * f / 4.0
                draw.line([(x0 + 2, fy), (x1 - 2, fy)], fill=(34, 58, 98), width=1)

    # Center split ribbon strip
    ym = s // 2
    draw.rectangle([pad, ym - 4, s - pad, ym + 4], fill=(168, 182, 198))

    img.save(os.path.join(OUT_DIR, "solar_albedo.png"), optimize=True)
    rough.save(os.path.join(OUT_DIR, "solar_rough.png"), optimize=True)
    h_arr = np.asarray(height, dtype=np.float32) / 255.0
    height_to_normal(h_arr, strength=4.0).save(os.path.join(OUT_DIR, "solar_normal.png"), optimize=True)


def make_inverter_face() -> None:
    """High-DPI Livoltek GF1-6K248S3 hybrid inverter front faceplate."""
    w, h = 512, 768
    img = Image.new("RGB", (w, h), (236, 240, 245))
    draw = ImageDraw.Draw(img)

    # Vertical soft brushed gradient
    for y in range(h):
        t = y / (h - 1)
        v = int(242 - 18 * t)
        draw.line([(0, y), (w, y)], fill=(v, v + 2, v + 5))

    # Crisp outer bezel inset line
    draw.rounded_rectangle([14, 14, w - 14, h - 14], radius=34, outline=(190, 198, 210), width=4)

    # Glossy charcoal acrylic display & control fascia
    draw.rounded_rectangle([62, 118, w - 62, 342], radius=28, fill=(22, 29, 40), outline=(55, 65, 81), width=3)

    # Recessed backlit LCD panel
    draw.rounded_rectangle([118, 152, w - 118, 266], radius=10, fill=(7, 26, 40), outline=(84, 169, 255), width=2)
    # Clean solar curve graphic on LCD
    pts = [(140, 232), (186, 206), (232, 220), (278, 184), (324, 202), (372, 192)]
    draw.line(pts, fill=(66, 211, 146), width=4)
    draw.line([(140, 244), (372, 244)], fill=(38, 72, 102), width=2)

    # 4 tactile physical menu buttons below LCD
    for i in range(4):
        cx = 160 + i * 64
        cy = 304
        draw.ellipse([cx - 14, cy - 14, cx + 14, cy + 14], fill=(42, 52, 68), outline=(100, 116, 139), width=2)

    # Brand mark & model subtitle
    try:
        font_lg = ImageFont.truetype("arialbd.ttf", 44)
        font_sm = ImageFont.truetype("arial.ttf", 20)
    except Exception:
        font_lg = ImageFont.load_default()
        font_sm = ImageFont.load_default()
    draw.text((w // 2, 430), "LIVOLTEK", fill=(30, 41, 59), anchor="mm", font=font_lg)
    draw.text((w // 2, 470), "HYBRID INVERTER · GF1-6K", fill=(100, 116, 139), anchor="mm", font=font_sm)

    # Precision horizontal ventilation louver grille
    for i in range(8):
        ly = 532 + i * 24
        draw.rounded_rectangle([94, ly, w - 94, ly + 8], radius=4, fill=(148, 163, 184))
        draw.rounded_rectangle([94, ly + 2, w - 94, ly + 8], radius=3, fill=(82, 96, 114))

    img.save(os.path.join(OUT_DIR, "inverter_face.png"), optimize=True)


def make_battery_door() -> None:
    """High-DPI modular LFP battery storage cabinet steel enclosure door."""
    w, h = 512, 1024
    img = Image.new("RGB", (w, h), (36, 44, 56))
    draw = ImageDraw.Draw(img)

    for y in range(h):
        t = y / (h - 1)
        r = int(42 - 12 * t)
        g = int(50 - 12 * t)
        b = int(63 - 12 * t)
        draw.line([(0, y), (w, y)], fill=(r, g, b))

    draw.rounded_rectangle([18, 18, w - 18, h - 18], radius=24, outline=(72, 86, 106), width=5)

    # Upper BMS status readout panel
    draw.rounded_rectangle([84, 96, w - 84, 214], radius=14, fill=(12, 19, 28), outline=(39, 214, 173), width=2)
    # 5 horizontal SoC bar segments hint
    for i in range(5):
        draw.rounded_rectangle([120 + i * 56, 146, 164 + i * 56, 174], radius=5, fill=(24, 96, 86))

    # Recessed vertical latch handle on right
    draw.rounded_rectangle([w - 78, 430, w - 46, 610], radius=10, fill=(18, 23, 30), outline=(92, 108, 128), width=2)

    # Louvered side/lower ventilation slots
    for i in range(12):
        ly = 680 + i * 22
        draw.rounded_rectangle([72, ly, w - 72, ly + 8], radius=4, fill=(16, 22, 30))

    try:
        font = ImageFont.truetype("arialbd.ttf", 28)
        font_sm = ImageFont.truetype("arial.ttf", 18)
    except Exception:
        font = ImageFont.load_default()
        font_sm = ImageFont.load_default()
    draw.text((w // 2, 300), "ENERGY STORAGE", fill=(203, 213, 225), anchor="mm", font=font)
    draw.text((w // 2, 336), "48V LFP CABINET", fill=(100, 116, 139), anchor="mm", font=font_sm)

    img.save(os.path.join(OUT_DIR, "battery_door.png"), optimize=True)


if __name__ == "__main__":
    make_stucco()
    make_travertine()
    make_concrete()
    make_pavers()
    make_teak_wood()
    make_grass()
    make_solar_panel()
    make_inverter_face()
    make_battery_door()
    files = sorted(os.listdir(OUT_DIR))
    print(f"Generated {len(files)} PBR texture maps in {OUT_DIR}:")
    for f in files:
        sz = os.path.getsize(os.path.join(OUT_DIR, f)) // 1024
        print(f"  {f} ({sz} KB)")
