# Changelog

All notable changes to **Livoltek Open** are documented in this file.

## [2.1.0] — 2026-12-30

### Added
- **Stateless Public Multi-User Cloudflare Workers Edition (`cloudflare/worker.ts`, `cloudflare/session.ts`, `cloudflare/md5.ts`, `wrangler.jsonc`, `.github/workflows/cloudflare-deploy.yml`)**: Deploy free on Cloudflare Workers + Static Assets (`100k req/day`, zero database, zero credentials stored server-side). Each visitor signs in with their own *My Livoltek* account inside an isolated `HttpOnly` cookie (AES-256-GCM encrypted when `SESSION_SECRET` is configured). Added `cf:dev`, `cf:deploy`, and 3-target `typecheck` scripts plus `tests/worker.test.ts`.
- **Pakistan & Real-World Utility Predictors (`src/analytics/predictors.ts`, `tests/predictors.test.ts`)**:
  - **Load-Shedding Pattern Tracker** learned strictly from real logged grid outages in SQLite.
  - **Overnight Battery Survival Predictor** estimating runtime vs off-grid cutoff through sunrise using configured usable kWh.
  - **Next 24h Solar Irradiance Forecast** powered by Open-Meteo hourly radiation cache (`server/weatherService.ts`).
  - **Printable Monthly PDF Report** (`src/components/MonthlyReportModal.tsx`) via native `@media print`.
  - **Nightly Webhook Summary Digest** (`server/alertEngine.ts`) with configurable hour and opt-in toggle.
  - **Multi-Device Switcher** (`POST /api/devices/switch` in Express and Cloudflare Worker) and saved devices list.
  - **Dynamic 3D Weather & Array Sizing**: Live Open-Meteo cloud cover / rain rendering and configurable 1–24 rooftop solar panel count in `EnergySceneEngine.ts`.
- **Clearable Local App Alert Log**: Added `clearAlerts(deviceId)` in `server/historyStore.ts`, `POST /api/alerts/clear`, `clearAlertsApi()`, and a **Clear Log** button on Alarms (deletes only `alert_events`, preserving power curves, daily rollups, and grid outages).
- **Compact 30D Solar Yield Heatmap & Legend**: Added `30D / 90D / 1Y` selector, `.year-heatmap--compact`, and `Less → More` intensity legend.

### Fixed & Hardened
- **Alert noise & endpoint health**: Raised stale threshold (`5m → 15m`), seeded alert cooldown state from SQLite on boot, deduped fault alarms by code, and preserved `lastSlowEndpointsOk/Total` across fast polls (`4 / 4`).
- **BMS `V×I` Fallback & Provenance**: When `batteryActivePower` reports `0` while `|V×I| ≥ 20 W`, live battery power and direction derive from BMS voltage × current with `battery.powerSource: 'vi_calc'` and a `V×I calc` tag in Diagnostics.
- **Communication-Gap Chart Breaks**: `parsePortalDaySample` flags empty dropout slots with `missing: true`; `PowerTimelineCard` renders honest breaks across all 5 series (`connectNulls={false}`) with gap tooltip context instead of flatlining at `0 kW`.
- **Honest `Offline` / `Fault` UX**: Fixed contradictory green dot on the 3D HUD and added `inv-logger-offline` / `inv-fault` insights so the dashboard never claims `"System operating normally"` while the inverter reports `Offline` or `Fault`.
- **Energy Accounting & Sankey**: Added explicit `Unallocated / Loss` sink node in `src/analytics/sankey.ts`, flush ribbon alignment (`x=402`), conditional hiding when `< 0.05 kWh`, and largest-remainder rounding so `PV% + Battery% + Grid% === 100%`.
- **Mobile 3D Controls & Diagnostics Clarity**: Hid secondary quality `<select>` below `520px` so primary 3D controls fit cleanly on `390px` phones, added right-edge scroll fade on the bottom chip strip, and added explicit trend labels above every Diagnostics mini-chart (`PV Power`, `Household Load`, `State of Charge (SoC %)`).
- **Keyboard Accessibility & Cost UX**: Added `role="button"`, `tabIndex={0}`, Enter/Space handling to Overview KPI cards, filtered null SoC values in Battery sparklines, and added an inline peak-window adjustment hint on the 24-hour tariff timeline.
- **`.gitignore` Hardening**: Explicitly ignores `.wrangler/`, `.dev.vars`, `*.db`, `*.db-wal`, `*.db-shm`, and `*.sqlite*`.

## [2.0.0] — 2026-12-30

### Added
- **Persistent SQLite History Store (`server/historyStore.ts`)**: Uses Node 22 built-in `node:sqlite` (`DatabaseSync`) with WAL mode and 365-day retention for 5-minute power curves, daily energy rollups, grid outages, and alert events. Automatically seeds from existing `data/portal-history.json` without losing history and gracefully degrades if SQLite is unavailable.
- **Automatic Grid Outage Log**: Detects real Mains ↔ Off-Grid/EPS transitions (`startedAt`, `endedAt`, `durationSec`, `minSocPct`, `maxLoadKw`), displays a live **Outage Banner** on Overview, and renders a full outage history table on Analytics.
- **Real-Time Alerts & Browser Push (`server/alertEngine.ts`)**: Supports opt-in native **Browser Notifications API** and optional **Discord / Slack / ntfy / generic JSON webhooks** (tokens stay server-side, never returned to the browser) with per-rule cooldowns (`Grid outage`, `Low battery`, `New active alarm`, `Stale > 5 min`) plus a **Test Alert** button.
- **Optional Open-Meteo Weather & Solar Irradiance (`server/weatherService.ts`)**: Keyless 15-minute cached weather feed (`temperature`, `cloud cover`, `shortwave radiation W/m²`), disabled until user enters coordinates.
- **Tabbed Settings Dialog**: Rebuilt as `Connection | Battery & Array | Alerts & Weather` with **Usable Battery Capacity (kWh)** input (unlocks live runtime estimates to OP1 / cutoff thresholds), installed solar array specs, browser notifications, webhook setup, and Open-Meteo coordinates.
- **Enhanced Billing Engine**: Added `fixedCharge`, `taxPct`, and `billingCycleDay` to `TariffConfig`, with itemized billing cycle estimates and net-metering carry-forward credit display.
- **3D Digital Twin Upgrades**: Dynamic live **LCD canvas display** on the 3D Livoltek inverter (`PV`, `Load`, `SoC %`, status), subtle night **starfield & moon disc**, and **Ambient Wall-Display Kiosk Mode** (`Escape` to exit).
- **Extended Timeline Ranges**: Added `90D` and `1Y` ranges backed by SQLite storage.
- **Publishability & DevOps**: Multi-stage `Dockerfile`, `docker-compose.yml`, `.dockerignore`, and `.github/workflows/ci.yml`.

### Changed
- `Diagnostics` now displays capacity basis (`User-configured`, `BMS`, `Portal`) alongside SQLite storage stats and alert channel status.
- `server/index.ts` exposes read-only `/api/outages`, `/api/alerts`, `/api/storage/stats`, and `POST /api/alerts/test`.
- `PublicConfig` strictly masks webhook URLs (`hasWebhook`, `webhookHostMasked`).

## [1.0.0] — 2026-12-29

- Initial standalone release: real-time SSE streaming from My Livoltek Portal & Open API, binary `.glb` architectural 3D Digital Twin with 23 PBR maps and GLSL energy conduits, live inverter protection registers, Historical Energy Replay, Analytics Sankey, Cost/Tariff planner, Diagnostics, Alarms Investigation Center, and installable PWA.
