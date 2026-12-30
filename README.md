<div align="center">
  <img src="public/icon.svg" alt="Livoltek Open logo" width="76" height="76" />
  <h1>Livoltek Open</h1>
  <p><strong>Real-time solar inverter monitoring, 3D architectural digital twin, and energy analytics for Livoltek hybrid systems — no Home Assistant, no relay servers, and no fabricated data.</strong></p>
  <p>
    <a href="https://livoltek.agnific.com/"><img src="https://img.shields.io/badge/Live_App-livoltek.agnific.com-10B981?style=flat" alt="Live App" /></a>
    <img src="https://img.shields.io/badge/version-2.1.0-3B82F6" alt="Version 2.1.0" />
    <img src="https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white" alt="Node.js 22+" />
    <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.7" />
    <img src="https://img.shields.io/badge/Cloudflare_Workers-Ready-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers Ready" />
    <img src="https://img.shields.io/badge/PWA-Installable-10B981" alt="Installable PWA" />
    <img src="https://img.shields.io/badge/license-MIT-64748B" alt="MIT License" />
  </p>
  <p>
    <strong>Try it live:</strong> <a href="https://livoltek.agnific.com/">https://livoltek.agnific.com/</a> &nbsp;·&nbsp; Sign in with your own <em>My Livoltek</em> account (100% stateless — zero credentials stored on any server).
  </p>
  <br />
  <img src="screens/01-overview-3d-day.png" alt="Livoltek Open — 3D Architectural Digital Twin & Live Power Timeline" width="100%" />
</div>

---

## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <strong>3D Digital Twin &amp; Live Overview</strong><br />
      <img src="screens/01-overview-3d-day.png" alt="3D Digital Twin Overview" width="100%" />
    </td>
    <td width="50%" align="center">
      <strong>Interactive 2D Electrical Schematic</strong><br />
      <img src="screens/02-schematic-2d.png" alt="Interactive 2D Schematic" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Energy Analytics, Sankey &amp; Hourly Load</strong><br />
      <img src="screens/03-analytics-sankey.png" alt="Energy Analytics & Sankey" width="100%" />
    </td>
    <td width="50%" align="center">
      <strong>PKR Peak / Off-Peak Tariff &amp; Cost Engine</strong><br />
      <img src="screens/04-cost-tariffs-pkr.png" alt="Cost and Tariffs" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Deep Diagnostics &amp; Live Protection Registers</strong><br />
      <img src="screens/05-diagnostics-registers.png" alt="Diagnostics and Protection Registers" width="100%" />
    </td>
    <td width="50%" align="center">
      <strong>Mobile-First Installable PWA</strong><br />
      <img src="screens/06-mobile-pwa.png" alt="Mobile PWA" width="100%" />
    </td>
  </tr>
</table>

---

## Why Livoltek Open Exists

The official *My Livoltek* app frequently disconnects, drops sessions, hides electrical diagnostics, and misreports daily counters on several hybrid models (including the `GF1` series). **Livoltek Open** connects directly to your **My Livoltek** account (or Livoltek Open API keys) and turns raw portal telemetry into a trustworthy, real-time monitoring console:

- **Real-time automatic streaming (no manual refresh)** — Express backend pushes live updates over Server-Sent Events (`/api/stream`) with configurable polling (default `10s`, down to `5s`) and instant re-sync on tab focus. Stateless Cloudflare deployment auto-polls every `15s`.
- **Resilient session lifecycle** — Decodes JWT expiry, refreshes silently ahead of expiration, retries on `token.expired` / HTTP `401` / `service_error`, keeps last-known readings clearly tagged as stale/offline, and backs off exponentially during network hiccups.
- **Hardware-accurate telemetry** — Requests unrounded values (`isUseChangeUnit=false`), integrates 5-minute station curves when daily counters report `0`, reads live **inverter protection registers** (`/hess-ota/device/operation/point/newInfo`), derives battery power via BMS `V×I` fallback when `batteryActivePower` reports `0` (explicitly tagged `V×I calc`), breaks curves across communication gaps instead of flatlining at `0 kW`, and computes exact signed percentage-point battery margins (`currentSOC - applicableCutoff`).
- **Zero fabricated data** — Missing sensors render as `—`, residual DC stays labeled `Residual`, bypassed VA loads display honestly as `VA`, inferred Sankey flows carry explicit `Inferred` badges, and electricity costs remain disabled until you enter your own rates.

---

## Core Capabilities

### 1. Architectural 3D Digital Twin & 2D Schematic
- **Binary glTF 2.0 assets + PBR pipeline**: Committed `public/models/pakistani_house.glb` and `public/models/solar_equipment.glb` with **23 lossless PBR textures** (albedo, tangent-space normal, roughness).
- **Realistic residential site**: Two-story contemporary property (travertine cladding, recessed glowing windows, glass balcony balustrade, teak privacy louvers, rooftop parapet, mumty, ribbed water tank, split AC condensers, boundary walls, slatted gate, landscaping).
- **Live equipment fidelity**: Elevated monocrystalline solar array with **configurable 1–24 panel count**, wall-mounted hybrid inverter with **live dynamic LCD display & LED status bar**, modular 4-drawer LFP battery cabinet (**solid door** or **transparent cutaway** with `20% / 50% / 90%` threshold markers), and utility pole with bolted crossarms & finned transformer.
- **Shader-driven energy flows & atmosphere**: Continuous **GLSL directional light trails** (`15 W` deadband, nonlinear power speed, smooth direction reversal), real GLSL sky dome (**Morning / Day / Golden Hour / Night** with starfield & moon), optional **live Open-Meteo cloud cover & rain**, selectable quality tiers (`Auto | 2D Saver | Low | Balanced | High | Ultra`), clickable device focus, **Ambient Wall-Display Kiosk Mode** (`Escape` to exit), and a fully synced **2D SVG schematic**.

### 2. Predictive Analytics & Real-World Utility
- **Load-Shedding Pattern Tracker**: Learns recurring outage windows strictly from real logged Mains ↔ Off-Grid/EPS transitions in SQLite.
- **Overnight Battery Survival Predictor**: Estimates remaining runtime through sunrise against your off-grid cutoff using configured usable kWh.
- **Next 24h Solar Irradiance Forecast**: Hourly Open-Meteo radiation forecast (keyless, 15-minute cached; disabled until you enter coordinates).
- **Energy Accounting & Sankey**: Interactive SVG Sankey (`kWh` / `%`, hover highlighting, explicit `Inferred` tags and **`Unallocated / Loss`** sink) plus largest-remainder rounding so `PV% + Battery% + Grid% === 100%`.
- **Solar Yield Heatmap & Printable PDF Report**: `30D / 90D / 1Y` yield heatmap with intensity legend, `Today / Yesterday / 7D / 30D / 90D / 1Y` timelines, Historical Energy Replay (`Play/Pause`, `1×/2×/4×`, instant **Return to Live**), formula-safe CSV export (`/api/export/csv`), and a **printable Monthly PDF Report** (`@media print`).

### 3. Tariff & Cost Engine
- **Disabled by default** — zero hardcoded electricity prices or net-metering assumptions.
- Supports **PKR** and 7 major currencies, **net metering export credits**, **peak / off-peak schedules** with a **clickable 24-hour interactive timeline**, monthly fixed charges, tax/adjustment percentages, billing cycle start day, daily solar generation goal, and live draft calculation previews.

### 4. Proactive Alerts, Diagnostics & Multi-Device
- **Multi-channel alerts**: Opt-in native **Browser Notifications** + optional **Discord / Slack / ntfy / JSON webhooks** (kept server-side, never echoed to browsers), cooldown protection, `15m` stale detection, fault-code deduplication, and an optional **nightly webhook summary digest**.
- **Alarms Investigation Center**: Real hardware alarms are never auto-suppressed; includes search, severity filters, grouping, nighttime PV undervoltage context, and a **clearable local App Alert Log** (`Clear Log` clears only `alert_events`, preserving power curves and outage records).
- **Deep Diagnostics & Multi-Device**: Health summary strip, scaled MPPT bars, AC Grid & EPS backup trends, labeled trend sparklines (`PV Power`, `Household Load`, `State of Charge (SoC %)`), BMS `V×I calc` provenance badge, full live inverter protection registers, masked/reveal toggle for serial numbers & station ID, and a **Multi-Device Switcher** (`POST /api/devices/switch`).

---

## Deployment Options

| Feature | Local / Docker Self-Hosted | Cloudflare Workers (Public Multi-User) |
| --- | --- | --- |
| **Hosting Cost** | Your PC, Raspberry Pi, or VPS | Free tier (`100k req/day`) |
| **Live Updates** | Server-Sent Events (`/api/stream`, `10s` default) | Stateless HTTP polling (`15s`) |
| **Historical Archive** | **365-day SQLite** (`node:sqlite`, WAL mode) | Today + ~7-day Livoltek portal window |
| **Outage & Alert Daemon** | 24/7 background tracking + webhooks + digest | Active only while browser tab is open |
| **Credential Storage** | Local git-ignored `data/config.json` | Isolated `HttpOnly` cookie (AES-256-GCM if `SESSION_SECRET` set) |
| **Database Required** | Embedded SQLite file (`./data`) | None (100% stateless) |

---

## Quick Start

### Option 1 — Local Node.js (Prerequisites: Node.js 18+, recommended Node 22)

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

### Option 2 — Docker Compose (Recommended for Always-On SQLite History)

```bash
docker compose up -d --build
```

Persists `data/config.json` and `data/livoltek-history.db` on your host via `./data:/app/data`.

### Option 3 — Cloudflare Workers Free Tier (Public Multi-User Edition)

Deploys the stateless Worker (`cloudflare/worker.ts`) alongside the static Vite build (`dist/`). Zero server-side database and zero stored user credentials — every visitor signs in with their own *My Livoltek* account in an isolated `HttpOnly` cookie.

```bash
npx wrangler login
npx wrangler secret put SESSION_SECRET   # Recommended: 32+ char random key to AES-GCM encrypt cookies
npm run cf:deploy
```

To enable **automatic GitHub Actions deploys** on push to `main` (`.github/workflows/cloudflare-deploy.yml`), add these repository secrets in GitHub Settings:
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

### Development Mode

```bash
npm run dev
```

Runs the Express API proxy (`:3456`) and Vite dev server (`:5173`) concurrently with hot reload.

---

## Connecting Your Inverter

1. **My Livoltek Account (Recommended)**: Choose your region (`International` or `Europe / EMEA`) and sign in with your *My Livoltek* email/phone and password (human-entered CAPTCHA is rendered automatically if required by Livoltek). Device ID, station ID, registers, alarms, and history are discovered dynamically.
2. **Open API Keys**: Generate `userToken`, `secuid`, and `API Key` in your portal profile, paste them into the **Open API Keys** tab, discover sites, and save.

---

## Privacy & Security Architecture

- **No hardcoded credentials**: Source code and git history contain zero personal emails, passwords, API keys, inverter serial numbers, or webhook URLs.
- **Strict `.gitignore` isolation**: `data/`, `.wrangler/`, `.dev.vars`, `.env*`, `*.db*`, and `*.sqlite*` are excluded from version control.
- **Isolated Cloudflare sessions**: In the public Workers edition, credentials are never persisted in a database or shared across users; sessions live inside `HttpOnly`, `SameSite=Lax`, `Secure` cookies (AES-256-GCM encrypted when `SESSION_SECRET` is configured).
- **Read-only monitoring**: Never calls inverter write or control endpoints (`remote/control`).
- **Hardened HTTP & PWA defaults**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`, formula-safe CSV exports, webhook URL masking (`hasWebhook`, `webhookHostMasked`), and strict `/api/*` bypass in `public/sw.js`.
- **Network safety**: For self-hosted deployments, keep port `3456` on your LAN, VPN, or authenticated reverse proxy rather than exposing it directly to the public internet.

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run Express API proxy + Vite dev server with live reload |
| `npm run build` | Production Vite build + strict client & server `tsc` checks |
| `npm start` | Start production server on port `3456` |
| `npm test` | Run Vitest unit test suite |
| `npm run typecheck` | Typecheck client, server, and Cloudflare Worker (`tsc --noEmit`) |
| `npm run cf:dev` | Build and preview the Cloudflare Workers edition locally via Wrangler |
| `npm run cf:deploy` | Build and deploy to Cloudflare Workers + Static Assets |

### Rebuilding 3D Assets (Optional)

Compiled `.glb` assets and PBR textures are committed under `public/models/` so regular users do **not** need Python. To customize the architectural model:

```bash
python scripts/generate_pbr_textures.py   # Regenerates 23 PBR maps (Pillow + NumPy)
node scripts/build_property_glb.mjs       # Re-exports binary .glb assets via GLTFExporter
```

---

## Tech Stack

- **Backend**: Node.js 22 (`node:sqlite` WAL store), Express, TypeScript (`tsx`), Server-Sent Events (SSE)
- **Edge / Public Runtime**: Cloudflare Workers + Static Assets (`wrangler`, Web Crypto AES-256-GCM)
- **Frontend**: React 18, TypeScript, Vite, Three.js (`r188`, `GLTFLoader`, custom GLSL), Framer Motion, Recharts, Lucide Icons
- **Design System**: Token-driven CSS kit (`src/design/tokens.css`, `src/design/kit.css`) verified by automated tests
- **Testing**: Vitest (90 unit tests across normalizer, battery state, insights, Sankey, predictors, SQLite store, alerts, design tokens, and Worker routes)

---

## Acknowledgments

API contract research informed by the open-source Livoltek community:
- [`uhodav/ha_livoltek`](https://github.com/uhodav/ha_livoltek)
- [`vokomarov/hass-livoltek-portal`](https://github.com/vokomarov/hass-livoltek-portal)
- [`adamlonsdale/pylivoltek`](https://github.com/adamlonsdale/pylivoltek)
- [`adamlonsdale/hass-livoltek`](https://github.com/adamlonsdale/hass-livoltek)

## License

[MIT](LICENSE)
