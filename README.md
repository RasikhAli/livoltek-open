# Livoltek Open

A standalone, **real-time solar inverter monitoring web app & mobile-installable PWA** for **Livoltek** systems — **no Home Assistant, no cloud relays, and no demo data**.

Sign in directly with your **My Livoltek** account (or Livoltek Open API keys) and stream live telemetry from your own inverter with automatic token refresh, resilient caching, and zero manual refreshing.

---

## Why This Exists

The official *My Livoltek* app frequently disconnects, logs out, hides diagnostics, and reports incomplete daily totals on several hybrid models (including `GF1` and `Hyper` series). **Livoltek Open** fixes that:

- **Real-time automatic updates (no manual refresh)** — Backend streams updates to your browser immediately via Server-Sent Events (`/api/stream`), with configurable polling (default **10s**, down to **5s**) and instant re-sync when switching back to the tab.
- **No random disconnections** — Decodes JWT expiry, refreshes silently ahead of expiration, retries once on `token.expired` / HTTP `401` / `service_error`, keeps the last valid reading cached, and backs off gracefully on transient cloud hiccups.
- **Complete, accurate live metrics** — Fetches high-precision values (`isUseChangeUnit=false`), rescales `Wh`/`MWh` → `kWh`, `W` → `kW`, and `mV` → `V` automatically, and falls back to 5-minute station time-series integration (`sample/getToCSample`) on models where daily `energyStorageInfo` counters report `0`.
- **Clean, calm UI/UX (Dark & Light themes)** — Token-driven design system with **zero hardcoded colours** in component styles, desktop sticky header + mobile bottom navigation bar (`< 768px`), and `prefers-reduced-motion` support.

---

## Features

- **Interactive Live Energy Flow**: Curved animated SVG topology connecting Solar PV, Utility Grid, Home / EPS Load, and Battery ESS. Smart **W / kW** formatting (e.g., `4 W` instead of `0.00 kW`) and a clickable inline **Node Inspector** showing live electrical details right below the diagram.
- **Unified Today's Energy Ledger**: Proportional energy source mix bar (PV vs Battery vs Grid), PV Yield, Home Consumption, Grid Import, Grid Feed-in, Battery Charged/Discharged, Self-Sufficiency & Self-Consumption %, plus an active alert shortcut.
- **Power Curve & Daily History**: Interactive 5-minute power timeline with toggleable PV, Load, Grid (import above 0, feed-in below 0), Battery, and SoC % series, plus multi-day energy bars (automatically populated from station history and rolling local records).
- **Diagnostics View**: Clean 2×2 key-value panels for **Solar MPPT Strings** (active channels + collapsible inactive channels), **AC Grid & EPS Backup**, **Battery & BMS** (SoC, voltage, current, chemistry, capacity, cell voltages, temps when reported), and **Inverter & System** (model, serial, DSP/BMS/Wi-Fi firmware, inverter temperature).
- **Alarms & Events**: Filterable (`All` / `Active` / `Cleared`) 7-day alarm feed with human-readable descriptions (falling back from empty `describe` to `content` / `i18nTarget`), severity indicator bars, codes, and local timestamps.
- **Mobile PWA**: Installable straight from Chrome/Safari via **Add to Home Screen**.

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

The server prints both your local URL and your Wi-Fi LAN URL for mobile:

- **Desktop:** `http://localhost:3456`
- **Phone (same Wi-Fi):** `http://<your-computer-ip>:3456`

### Development Mode

```bash
npm run dev
```

Runs the backend API proxy (`server/index.ts` on `:3456`) and Vite dev server (`:5173` with `/api` proxy) concurrently.

---

## Connecting Your Inverter

On first launch, **Livoltek Open** opens directly to the connection screen. Choose either method:

### Option 1: My Livoltek Account (Recommended)
1. Select your region: **International** (`www.livoltek-portal.com`) or **Europe / EMEA** (`evs.livoltek-portal.com`).
2. Enter the **Email or Phone** and **Password** you use in the *My Livoltek* app.
3. Click **Sign In & Connect**.
   - If Livoltek requests a verification code (CAPTCHA), the image is displayed directly for you to type in.
   - Single-inverter accounts connect automatically; multi-inverter accounts show a picker.
   - Station ID, device details, live telemetry, alarms, and 5-minute power history are all discovered dynamically — nothing is hardcoded.

### Option 2: Livoltek Open API Keys
1. Log in to [www.livoltek-portal.com](https://www.livoltek-portal.com) or [evs.livoltek-portal.com](https://evs.livoltek-portal.com).
2. Open **Profile** → **Token** → click **+ Add** to generate a `userToken`.
3. Open **Profile** → **Security ID** → click **+ Add** to generate `secuid` and `API Key`.
4. Paste them into the **Open API Keys** tab (`\r\n` CRLF formatting is normalized automatically), click **Test & Discover**, pick your site/inverter, and save.

---

## Privacy & Security

- **100% local credential storage**: Your account identifier, MD5 password hash, Open API keys, and rolling history are stored strictly on your machine inside `data/config.json` and `data/portal-history.json`.
- **Git-ignored by default**: The entire `data/` directory is excluded in `.gitignore`. Nothing personal is ever committed to this repository.
- **No plaintext password stored**: My Livoltek portal passwords are hashed locally to lowercase MD5 (as required by the portal wire protocol) before being written to disk.
- **No built-in public auth**: Run this on your local machine / home LAN (or behind your own VPN / reverse proxy with authentication). Do **not** expose port `3456` directly to the public internet.
- **Zero telemetry or analytics**: Your browser talks only to your local backend, which talks only to Livoltek's official servers.

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run backend API proxy + Vite dev server with live reload |
| `npm run build` | Build production frontend (`dist/`) and typecheck client + server |
| `npm start` | Start production server on port `3456` |
| `npm test` | Run Vitest unit tests (API clients, normalizer, design-system invariants) |
| `npm run typecheck` | Typecheck client and server with `tsc --noEmit` |

---

## Tech Stack

- **Backend**: Node.js, Express, TypeScript (`tsx`), Server-Sent Events (SSE)
- **Frontend**: React 18, TypeScript, Vite, Framer Motion, Recharts, Lucide Icons
- **Design System**: Custom 3-file CSS token kit (`src/design/tokens.css`, `src/design/kit.css`, `src/design/README.md`)
- **Testing**: Vitest

---

## Acknowledgments

API contract knowledge derived from the open-source Livoltek community projects:
- [`uhodav/ha_livoltek`](https://github.com/uhodav/ha_livoltek)
- [`vokomarov/hass-livoltek-portal`](https://github.com/vokomarov/hass-livoltek-portal)
- [`adamlonsdale/pylivoltek`](https://github.com/adamlonsdale/pylivoltek)
- [`adamlonsdale/hass-livoltek`](https://github.com/adamlonsdale/hass-livoltek)

## License

[MIT](LICENSE)
