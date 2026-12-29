# Livoltek Open

A standalone, **real-time solar inverter monitoring web app & installable PWA** for **Livoltek** hybrid systems — **no Home Assistant, no cloud relays, and no demo data**.

Sign in directly with your **My Livoltek** account (or Livoltek Open API keys) to stream live telemetry, visualize your property as an interactive **3D architectural digital twin (`.glb` + PBR + GLSL energy trails)**, inspect **real inverter battery cutoff registers**, replay historical energy flows, and track estimated costs in PKR or any major currency.

---

## Why This Exists

The official *My Livoltek* app frequently disconnects, logs out, hides diagnostics, and reports incomplete daily counters on several hybrid models (including `GF1` series). **Livoltek Open** fixes that:

- **Real-time automatic streaming (no manual refresh)** — Backend pushes live updates to the browser via Server-Sent Events (`/api/stream`), with configurable polling (default **10s**, down to **5s**) and instant re-sync on tab focus.
- **Resilient session management** — Decodes JWT expiry, refreshes silently ahead of expiration, retries automatically on `token.expired` / HTTP `401` / `service_error`, retains last-known snapshots with clear stale/offline indicators, and uses exponential backoff on network hiccups.
- **Hardware-accurate telemetry** — Pulls unrounded values (`isUseChangeUnit=false`), resolves frequency/grid fallbacks cleanly (`girdFrequency: 0` → `acFrequency`), integrates 5-minute station curves (`sample/getToCSample`) when daily counters report `0`, reads live **inverter protection registers** (`/hess-ota/device/operation/point/newInfo`), and uses exact signed percentage-point battery math (`currentSOC - applicableCutoff`).
- **Zero fabricated data** — Missing fields render as `—`, `5 W` residual PV stays labeled `Residual`, bypassed VA loads render honestly as `VA`, inferred Sankey allocations are labeled `Inferred`, and electricity costs remain disabled until you enter your own rates.

---

## Key Features

- **Persistent SQLite History & Automatic Grid Outage Log**: Uses Node 22 built-in `node:sqlite` (`data/livoltek-history.db`, **365-day retention**) for `Today | Yesterday | 7D | 30D | 90D | 1Y` curves, daily rollups, alerts, and automatic Mains ↔ Off-Grid/EPS outage tracking.
- **Real-Time Browser Push & Webhook Alerts**: Opt-in native Browser Notifications + optional Discord/Slack/ntfy/JSON webhook URL (kept server-side, never echoed to browsers) with per-rule cooldowns and a **Test Alert** button.
- **Optional Open-Meteo Weather & Solar Irradiance**: Free, keyless 15-minute cached weather context (`°C`, cloud cover %, `W/m²`), completely off until you enter your coordinates.
- **Ambient Wall-Display Kiosk Mode**: Chrome-less fullscreen live 3D twin with live PV, Load, Battery SoC, and Grid KPI strip (`Escape` to exit).
- **Interactive Architectural 3D Digital Twin**:
  - Real binary glTF 2.0 assets (`public/models/pakistani_house.glb` & `public/models/solar_equipment.glb`) built with beveled parametric geometry and **23 lossless PBR textures** (albedo, Sobel tangent-space normal, roughness).
  - Contemporary 2-story residential property (travertine cladding, recessed windows with warm interior glow, glass balcony balustrade, teak privacy louvers, rooftop parapet coping, mumty, ribbed water tank, split AC condensers, boundary walls, slatted gate, landscaping).
  - Elevated `2×5` half-cut monocrystalline PERC solar array, wall-mounted hybrid inverter with **live dynamic LCD display & LED status bar**, modular 4-drawer LFP battery cabinet (toggleable **solid door** vs **cutaway** with recessed `20% / 50% / 90%` threshold ticks), and utility pole with bolted V-brace crossarms & finned transformer.
  - Continuous **GLSL directional light-trail conduit shaders** (`15 W` deadband, nonlinear power speed, smooth direction reversal).
  - Real GLSL sky dome with **Morning / Day / Golden Hour / Night** lighting (`Asia/Karachi` solar time or manual preview), subtle night **starfield & moon**, selectable quality tiers (`Auto | 2D Saver | Low | Balanced | High | Ultra`), clickable device focus, fullscreen mode, and a synced **2D schematic fallback**.
- **Overview Cockpit**: 4-card Primary Telemetry Strip with inline SVG sparklines (`Solar PV`, `Home Load`, `Battery`, `Grid`), segmented Battery Reserve & Limits gauge showing exact signed margin vs active cutoff, Today's Energy Balance, and deterministic Rule-Based Insights.
- **Historical Energy Replay**: Scrub and replay today's recorded 5-minute samples (`Play/Pause`, `1×/2×/4×`, instant **Return to Live**) directly synchronized with the 3D scene and sky lighting.
- **Power Timeline & Exports**: `Today | Yesterday | 7 Days | 30 Days` selector, nighttime shading, zoom/pan `Brush`, separate `SoC %` axis, fullscreen `<dialog>`, and formula-safe **CSV export** (`/api/export/csv`).
- **Analytics**: Self-sufficiency & solar self-consumption KPIs, interactive SVG **Sankey diagram** (`kWh / %`, hover highlighting, explicit `Inferred` badges), 24-hour load intensity heatmap, and multi-day balance chart.
- **Cost & Tariffs**: Disabled by default (zero hardcoded prices). Supports **PKR** and 7 major currencies, net metering export credits, peak/off-peak windows with a **24-hour interactive schedule timeline**, daily solar generation goal, and live draft previews.
- **Diagnostics & Alarms**: Health overview strip, active/residual MPPT strings, AC Grid & EPS backup (active kW + apparent VA), Battery & BMS + full live **Inverter Protection Registers**, historical mini-charts, masked/reveal toggle for serial numbers & station ID, collapsible 3D performance metrics, and grouped **Alarms Investigation Center** (real hardware alarms are never auto-suppressed).
- **Mobile-First Installable PWA**: Dedicated responsive layouts (`360px` to ultrawide), 5-slot mobile bottom navigation, safe-area insets, static-shell offline Service Worker (`public/sw.js` never caches `/api/*`), and dynamic `theme-color`.

---

## Quick Start

**Prerequisites:** Node.js 18+ (tested on Node 22)

```bash
git clone https://github.com/RasikhAli/livoltek-open.git
cd livoltek-open
npm install
npm run build
npm start
```

Open:
- **Desktop:** `http://localhost:3456`
- **Phone (same Wi-Fi):** `http://<your-computer-ip>:3456`

### Docker (Recommended for Always-On History & Outage Logging)

```bash
docker compose up -d --build
```

Persists `data/config.json` and `data/livoltek-history.db` on your host via `./data:/app/data`.

### Development Mode

```bash
npm run dev
```

Runs the Express API proxy (`:3456`) and Vite dev server (`:5173`) concurrently.

### Rebuilding 3D Assets (Optional)

The compiled `.glb` models and PBR textures are committed directly in `public/models/` so normal users do **not** need Python. If you want to customize them:

```bash
python scripts/generate_pbr_textures.py   # Regenerates 23 PBR maps (requires Pillow + NumPy)
node scripts/build_property_glb.mjs       # Re-exports binary .glb assets via Three.js GLTFExporter
```

---

## Connecting Your Inverter

1. **My Livoltek Account (Recommended)**: Choose your region (`International` or `Europe / EMEA`) and sign in with your *My Livoltek* email/phone and password (human-entered CAPTCHA is shown automatically if requested by Livoltek). Device ID, station ID, registers, alarms, and history are discovered dynamically.
2. **Open API Keys**: Generate `userToken`, `secuid`, and `API Key` in your portal profile, paste into the **Open API Keys** tab, discover sites, and save.

---

## Privacy & Security

- **Local-only credentials**: Account identifiers, MD5 password hashes, API keys, tariffs, and rolling history stay strictly inside git-ignored `data/config.json` and `data/portal-history.json`.
- **Read-only monitoring**: Never issues inverter write/control commands (`remote/control`).
- **Hardened HTTP defaults**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`, formula-neutralized CSV exports, and strict `/api/*` bypass in `public/sw.js`.
- **Local network deployment**: Run on your LAN or behind a VPN / authenticated reverse proxy — do **not** expose port `3456` directly to the public internet.

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run API proxy + Vite dev server with live reload |
| `npm run build` | Production Vite build + strict client & server `tsc` checks |
| `npm start` | Start production server on port `3456` |
| `npm test` | Run Vitest unit test suite |
| `npm run typecheck` | Typecheck client and server with `tsc --noEmit` |

---

## Tech Stack

- **Backend**: Node.js, Express, TypeScript (`tsx`), Server-Sent Events (SSE)
- **Frontend**: React 18, TypeScript, Vite, Three.js (`r188`, `GLTFLoader`, custom GLSL), Framer Motion, Recharts, Lucide Icons
- **Design System**: Token-driven CSS kit (`src/design/tokens.css`, `src/design/kit.css`) verified by automated tests
- **Testing**: Vitest

---

## Acknowledgments

API contract knowledge informed by the open-source Livoltek community projects:
- [`uhodav/ha_livoltek`](https://github.com/uhodav/ha_livoltek)
- [`vokomarov/hass-livoltek-portal`](https://github.com/vokomarov/hass-livoltek-portal)
- [`adamlonsdale/pylivoltek`](https://github.com/adamlonsdale/pylivoltek)
- [`adamlonsdale/hass-livoltek`](https://github.com/adamlonsdale/hass-livoltek)

## License

[MIT](LICENSE)
