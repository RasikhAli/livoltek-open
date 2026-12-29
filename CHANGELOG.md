# Changelog

All notable changes to **Livoltek Open** are documented in this file.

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
