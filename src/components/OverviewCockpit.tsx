import { lazy, Suspense } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  ChevronRight,
  CloudSun,
  Home,
  Info,
  ShieldAlert,
  Sun,
  UtilityPole,
  ZapOff,
} from 'lucide-react';
import type { DashboardSnapshot, PowerCurvePoint, PublicConfig } from '../../server/types';
import { evaluateBatteryState } from '../analytics/batteryState';
import { generateInsights } from '../analytics/insights';
import { fmtDuration, fmtNum, fmtPowerParts } from '../lib/format';
import { getLocalHourFloat, type ScenePerfStats } from '../scene/types';
import { AnimatedNumber } from './AnimatedNumber';

const EnergyDigitalTwin = lazy(() => import('../scene/EnergyDigitalTwin'));

interface OverviewCockpitProps {
  snapshot: DashboardSnapshot;
  config: PublicConfig | null;
  theme: 'dark' | 'light';
  nowMs: number;
  replaySample?: PowerCurvePoint | null;
  onPerfStats: (stats: ScenePerfStats) => void;
  onJumpToAlarms: () => void;
  onJumpToDiagnostics?: () => void;
}

function MiniSparkline({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null;
  const recent = values.slice(-24);
  const min = Math.min(...recent);
  const max = Math.max(...recent);
  const span = Math.max(0.05, max - min);
  const pts = recent
    .map((v, i) => {
      const x = (i / (recent.length - 1)) * 72;
      const y = 22 - ((v - min) / span) * 18;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg className="sparkline-svg" viewBox="0 0 72 24" aria-hidden="true">
      <polyline fill="none" stroke={color} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" points={pts} />
    </svg>
  );
}

export function OverviewCockpit({
  snapshot,
  config,
  theme,
  nowMs,
  replaySample = null,
  onPerfStats,
  onJumpToAlarms,
  onJumpToDiagnostics,
}: OverviewCockpitProps) {
  // When replaying a historical sample, project its real readings onto powerFlow & battery
  const effectiveSnapshot: DashboardSnapshot = replaySample
    ? {
        ...snapshot,
        powerFlow: {
          ...snapshot.powerFlow,
          pvKw: replaySample.pvKw,
          pvStatus:
            replaySample.pvKw >= 0.015 ? 'Generating' : replaySample.pvKw > 0 ? 'Residual' : 'Idle',
          loadKw: replaySample.loadKw,
          loadStatus: replaySample.loadKw > 0.005 ? 'Consuming' : 'Idle',
          gridKw: Math.abs(replaySample.gridKw),
          gridDirection:
            replaySample.gridKw < -0.005
              ? 'exporting'
              : replaySample.gridKw > 0.005
                ? 'importing'
                : 'idle',
          gridStatus:
            replaySample.gridKw < -0.005
              ? 'Feed-in'
              : replaySample.gridKw > 0.005
                ? 'Importing'
                : 'Idle',
          batteryKw: Math.abs(replaySample.batteryKw),
          batteryDirection:
            replaySample.batteryKw > 0.005
              ? 'charging'
              : replaySample.batteryKw < -0.005
                ? 'discharging'
                : 'idle',
          batteryStatus:
            replaySample.batteryKw > 0.005
              ? 'Charging'
              : replaySample.batteryKw < -0.005
                ? 'Discharging'
                : 'Idle',
          batterySoc: replaySample.socPct ?? snapshot.powerFlow.batterySoc,
          timestamp: replaySample.ts,
        },
        battery: {
          ...snapshot.battery,
          socPct: replaySample.socPct ?? snapshot.battery.socPct,
        },
      }
    : snapshot;

  const { powerFlow, battery, energyToday, energyTotals, alarms, eps, powerCurve, device } =
    effectiveSnapshot;

  const pvParts = fmtPowerParts(powerFlow.pvKw);
  const loadParts = fmtPowerParts(powerFlow.loadKw);
  const batParts = fmtPowerParts(powerFlow.batteryKw);
  const gridParts = fmtPowerParts(powerFlow.gridKw);

  const batEval = evaluateBatteryState(
    battery.socPct ?? powerFlow.batterySoc,
    battery.limits,
    device.runningStatus,
    config?.batteryReserveSoc
  );
  const limits = battery.limits;
  const soc = Math.max(0, Math.min(100, batEval.socPct ?? 0));
  const activeCutoff = batEval.applicableCutoffPct ?? 10;

  const batFillColor =
    batEval.severity === 'critical'
      ? 'var(--state-danger)'
      : batEval.severity === 'warning'
        ? 'var(--state-warn)'
        : 'var(--energy-battery)';

  const eta =
    !replaySample && powerFlow.batteryDirection === 'charging'
      ? fmtDuration(battery.timeToFullMin)
        ? `Est. full in ${fmtDuration(battery.timeToFullMin)}`
        : null
      : !replaySample && powerFlow.batteryDirection === 'discharging' && fmtDuration(battery.timeToEmptyMin)
        ? `Est. cutoff (${activeCutoff}%) in ${fmtDuration(battery.timeToEmptyMin)}`
        : null;

  const pvKwh = Math.max(0, energyToday.pvYieldKwh ?? 0);
  const batDisKwh = Math.max(0, energyToday.batteryDischargeKwh ?? 0);
  const impKwh = Math.max(0, energyToday.gridImportKwh ?? 0);
  const mixTotal = pvKwh + batDisKwh + impKwh;
  // Largest-remainder rounding so PV% + Battery% + Grid% always equals exactly 100%
  const rawShares = mixTotal > 0 ? [(pvKwh / mixTotal) * 100, (batDisKwh / mixTotal) * 100, (impKwh / mixTotal) * 100] : [0, 0, 0];
  const roundedShares = rawShares.map(Math.floor);
  if (mixTotal > 0) {
    let rem = 100 - (roundedShares[0] + roundedShares[1] + roundedShares[2]);
    const order = rawShares.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
    for (let k = 0; k < order.length && rem > 0; k++) {
      roundedShares[order[k].i] += 1;
      rem -= 1;
    }
  }
  const [pvPct, batPct, impPct] = roundedShares;

  const insights = generateInsights(effectiveSnapshot, config, replaySample?.ts ?? nowMs).slice(0, 3);
  const activeAlarms = alarms.records.filter((r) => r.status.toLowerCase() === 'active');
  const activeOutage = (snapshot.outages ?? []).find((o) => o.active) ?? null;
  const isOffGrid = device.runningStatus.toLowerCase().includes('off-grid') || Boolean(activeOutage);
  const weather = snapshot.weather ?? null;
  const capSourceLabel =
    battery.capacitySource === 'user'
      ? 'User-configured'
      : battery.capacitySource === 'bms'
        ? 'BMS'
        : battery.capacitySource === 'portal'
          ? 'Portal'
          : null;

  const isSmallPower = (kw: number) => Math.abs(kw) > 0 && Math.abs(kw) < 0.1;
  const showLoadVa = powerFlow.loadKw < 0.015 && eps.apparentPowerVa !== null && eps.apparentPowerVa > 0;
  const replayHourFloat = replaySample
    ? getLocalHourFloat(replaySample.ts, snapshot.site.timezone)
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {/* ACTIVE GRID OUTAGE BANNER */}
      {!replaySample && isOffGrid && (
        <div className="notice-banner notice-banner--danger" role="alert">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <ZapOff size={16} />
            Grid Outage Active — Running on EPS / Battery Backup
            {activeOutage && (
              <span className="tabular" style={{ fontWeight: 400 }}>
                ({fmtDuration(Math.max(1, Math.round(activeOutage.durationSec / 60))) || `${activeOutage.durationSec}s`} elapsed
                {activeOutage.minSocPct !== null ? ` · Min SoC ${Math.round(activeOutage.minSocPct)}%` : ''})
              </span>
            )}
          </span>
          {eta && <span className="tag tag--danger">{eta}</span>}
        </div>
      )}

      {/* OPTIONAL LIVE WEATHER & SOLAR IRRADIANCE STRIP */}
      {!replaySample && weather && (
        <div className="weather-pill-bar" aria-label="Live weather context">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, color: 'var(--ink-primary)' }}>
            <CloudSun size={15} color="var(--energy-solar)" />
            {weather.locationLabel ? `${weather.locationLabel}: ` : ''}
            {weather.condition}
          </span>
          {weather.temperatureC !== null && (
            <span className="tag tag--compact tabular">{weather.temperatureC.toFixed(1)} °C</span>
          )}
          {weather.cloudCoverPct !== null && (
            <span className="tag tag--compact tabular">Clouds {weather.cloudCoverPct}%</span>
          )}
          {weather.irradianceWm2 !== null && (
            <span className="tag tag--compact tag--solar tabular">
              Irradiance {weather.irradianceWm2} W/m²
            </span>
          )}
          <span style={{ fontSize: 11, color: 'var(--ink-muted)', marginLeft: 'auto' }}>
            Open-Meteo live
          </span>
        </div>
      )}

      {/* 1. PRIMARY 4-METRIC TELEMETRY STRIP (3-second comprehension!) */}
      <section className="telemetry-strip" aria-label="Primary real-time energy metrics">
        <div
          className={`metric-card ${onJumpToDiagnostics ? 'metric-card--interactive' : ''}`}
          role={onJumpToDiagnostics ? 'button' : undefined}
          tabIndex={onJumpToDiagnostics ? 0 : undefined}
          onClick={() => onJumpToDiagnostics?.()}
          onKeyDown={(e) => {
            if (onJumpToDiagnostics && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onJumpToDiagnostics();
            }
          }}
          title="Open Diagnostics"
        >
          <div className="metric-card__top">
            <span className="metric-card__label">
              <span className="metric-card__icon">
                <Sun size={15} color="var(--energy-solar)" />
              </span>
              Solar PV
            </span>
            <span className={`tag tag--compact ${powerFlow.pvKw >= 0.015 ? 'tag--solar' : ''}`}>
              {powerFlow.pvStatus}
            </span>
          </div>
          <div className="metric-card__value-row">
            <span className="metric-card__value">
              {isSmallPower(powerFlow.pvKw) ? (
                <AnimatedNumber value={Math.round(powerFlow.pvKw * 1000)} decimals={0} />
              ) : (
                <AnimatedNumber value={Math.abs(powerFlow.pvKw)} decimals={2} />
              )}
              <span className="metric-card__unit">{pvParts.unit}</span>
            </span>
            <MiniSparkline values={powerCurve.map((p) => p.pvKw)} color="var(--energy-solar)" />
          </div>
          <div className="metric-card__foot">
            <span>Today: {fmtNum(energyToday.pvYieldKwh, 2)} kWh</span>
            {powerFlow.pvKw > 0 && powerFlow.pvKw < 0.015 && <span>Residual DC</span>}
          </div>
        </div>

        <div
          className={`metric-card ${onJumpToDiagnostics ? 'metric-card--interactive' : ''}`}
          role={onJumpToDiagnostics ? 'button' : undefined}
          tabIndex={onJumpToDiagnostics ? 0 : undefined}
          onClick={() => onJumpToDiagnostics?.()}
          onKeyDown={(e) => {
            if (onJumpToDiagnostics && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onJumpToDiagnostics();
            }
          }}
          title="Open Diagnostics"
        >
          <div className="metric-card__top">
            <span className="metric-card__label">
              <span className="metric-card__icon">
                <Home size={15} color="var(--energy-load)" />
              </span>
              Home Load
            </span>
            <span className={`tag tag--compact ${powerFlow.loadKw >= 0.015 || showLoadVa ? 'tag--load' : ''}`}>
              {showLoadVa ? 'Bypass' : powerFlow.loadStatus}
            </span>
          </div>
          <div className="metric-card__value-row">
            <span className="metric-card__value">
              {showLoadVa ? (
                <>
                  <AnimatedNumber value={eps.apparentPowerVa!} decimals={0} />
                  <span className="metric-card__unit">VA</span>
                </>
              ) : (
                <>
                  {isSmallPower(powerFlow.loadKw) ? (
                    <AnimatedNumber value={Math.round(powerFlow.loadKw * 1000)} decimals={0} />
                  ) : (
                    <AnimatedNumber value={Math.abs(powerFlow.loadKw)} decimals={2} />
                  )}
                  <span className="metric-card__unit">{loadParts.unit}</span>
                </>
              )}
            </span>
            <MiniSparkline values={powerCurve.map((p) => p.loadKw)} color="var(--energy-load)" />
          </div>
          <div className="metric-card__foot">
            <span>Today: {fmtNum(energyToday.loadConsumptionKwh, 2)} kWh</span>
            {powerFlow.loadVoltageV !== null && (
              <span className="tabular">{powerFlow.loadVoltageV.toFixed(0)} V</span>
            )}
          </div>
        </div>

        <div
          className={`metric-card ${onJumpToDiagnostics ? 'metric-card--interactive' : ''}`}
          role={onJumpToDiagnostics ? 'button' : undefined}
          tabIndex={onJumpToDiagnostics ? 0 : undefined}
          onClick={() => onJumpToDiagnostics?.()}
          onKeyDown={(e) => {
            if (onJumpToDiagnostics && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onJumpToDiagnostics();
            }
          }}
          title="Open Diagnostics"
        >
          <div className="metric-card__top">
            <span className="metric-card__label">
              <span className="metric-card__icon">
                <BatteryCharging size={15} color="var(--energy-battery)" />
              </span>
              Battery
            </span>
            <span className={`tag tag--compact ${batEval.severity === 'critical' ? 'tag--danger' : batEval.severity === 'warning' ? 'tag--warn' : 'tag--battery'}`}>
              {batEval.socPct !== null ? `${batEval.socPct}%` : '—'}
            </span>
          </div>
          <div className="metric-card__value-row">
            <span className="metric-card__value">
              {isSmallPower(powerFlow.batteryKw) ? (
                <AnimatedNumber value={Math.round(powerFlow.batteryKw * 1000)} decimals={0} />
              ) : (
                <AnimatedNumber value={Math.abs(powerFlow.batteryKw)} decimals={2} />
              )}
              <span className="metric-card__unit">{batParts.unit}</span>
            </span>
            <MiniSparkline
              values={powerCurve.filter((p) => p.socPct !== null).map((p) => p.socPct as number)}
              color="var(--energy-soc)"
            />
          </div>
          <div className="metric-card__foot">
            <span>{powerFlow.batteryStatus}</span>
            <span className="tabular">{fmtNum(battery.voltageV, 1)} V</span>
          </div>
        </div>

        <div
          className={`metric-card ${onJumpToDiagnostics ? 'metric-card--interactive' : ''}`}
          role={onJumpToDiagnostics ? 'button' : undefined}
          tabIndex={onJumpToDiagnostics ? 0 : undefined}
          onClick={() => onJumpToDiagnostics?.()}
          onKeyDown={(e) => {
            if (onJumpToDiagnostics && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onJumpToDiagnostics();
            }
          }}
          title="Open Diagnostics"
        >
          <div className="metric-card__top">
            <span className="metric-card__label">
              <span className="metric-card__icon">
                <UtilityPole
                  size={15}
                  color={powerFlow.gridDirection === 'exporting' ? 'var(--energy-export)' : 'var(--energy-import)'}
                />
              </span>
              {powerFlow.gridDirection === 'exporting' ? 'Grid Export' : 'Grid'}
            </span>
            <span className={`tag tag--compact ${powerFlow.gridDirection === 'exporting' ? 'tag--ok' : powerFlow.gridDirection === 'importing' ? 'tag--danger' : ''}`}>
              {powerFlow.gridStatus}
            </span>
          </div>
          <div className="metric-card__value-row">
            <span className="metric-card__value">
              {isSmallPower(powerFlow.gridKw) ? (
                <AnimatedNumber value={Math.round(powerFlow.gridKw * 1000)} decimals={0} />
              ) : (
                <AnimatedNumber value={Math.abs(powerFlow.gridKw)} decimals={2} />
              )}
              <span className="metric-card__unit">{gridParts.unit}</span>
            </span>
            <MiniSparkline
              values={powerCurve.map((p) => p.gridKw)}
              color={powerFlow.gridDirection === 'exporting' ? 'var(--energy-export)' : 'var(--energy-import)'}
            />
          </div>
          <div className="metric-card__foot">
            <span>In: {fmtNum(energyToday.gridImportKwh, 1)} · Out: {fmtNum(energyToday.gridExportKwh, 1)} kWh</span>
          </div>
        </div>
      </section>

      {/* 2. MAIN 65% / 35% COCKPIT */}
      <div className="cockpit-grid">
        <Suspense
          fallback={
            <div className="twin-skeleton skeleton">
              Loading 3D Architectural Energy Twin…
            </div>
          }
        >
          <EnergyDigitalTwin
            snapshot={effectiveSnapshot}
            theme={theme}
            panelCount={config?.solarArray?.panelCount}
            replayHourFloat={replayHourFloat}
            isReplay={Boolean(replaySample)}
            onPerfStats={onPerfStats}
            onJumpToAlarms={onJumpToAlarms}
          />
        </Suspense>

        <div className="cockpit-rail">
          {/* Segmented Battery Reserve & Protection Card */}
          <section className="panel" aria-label="Battery reserve status" style={{ padding: 'var(--space-4)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14 }}>
                <BatteryCharging size={16} color="var(--energy-battery)" />
                Battery Reserve &amp; Limits
              </div>
              <span className="tabular" style={{ fontSize: 22, fontWeight: 700, color: batFillColor }}>
                {batEval.socPct !== null ? `${batEval.socPct}%` : '—'}
              </span>
            </div>

            <div
              className="battery-track"
              role="progressbar"
              aria-label={`Battery state of charge ${soc}%, ${batEval.summary}`}
              aria-valuenow={soc}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="battery-track__fill" style={{ width: `${soc}%`, background: batFillColor }} />
              {limits?.source === 'inverter' && limits.offGridMinSocPct !== null && (
                <div
                  className="battery-track__reserve battery-track__reserve--hard"
                  style={{ left: `${limits.offGridMinSocPct}%` }}
                  title={`Off-Grid hard cutoff: ${limits.offGridMinSocPct}%`}
                />
              )}
              {limits?.source === 'inverter' && limits.mainsDischargeMinSocPct !== null && (
                <div
                  className="battery-track__reserve"
                  style={{ left: `${limits.mainsDischargeMinSocPct}%` }}
                  title={`On-Grid discharge cutoff: ${limits.mainsDischargeMinSocPct}%`}
                />
              )}
              {limits?.source === 'inverter' && limits.mainsRecoverySocPct !== null && (
                <div
                  className="battery-track__reserve battery-track__reserve--recovery"
                  style={{ left: `${limits.mainsRecoverySocPct}%` }}
                  title={`On-Grid recovery threshold: ${limits.mainsRecoverySocPct}%`}
                />
              )}
            </div>

            <div style={{ fontSize: 12.5, color: batEval.severity === 'critical' ? 'var(--state-danger-ink)' : batEval.severity === 'warning' ? 'var(--state-warn-ink)' : 'var(--ink-secondary)', marginTop: 9, fontWeight: 500, lineHeight: 1.4 }}>
              {eta || batEval.summary}
              {battery.estimatedCapacityKwh !== null && capSourceLabel && (
                <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-muted)', fontWeight: 400, marginTop: 3 }}>
                  Capacity basis: {battery.estimatedCapacityKwh} kWh ({capSourceLabel})
                </span>
              )}
            </div>

            {limits?.source === 'inverter' && (
              <div className="bat-legend">
                <span className="bat-legend__item">
                  <span className="bat-legend__swatch" style={{ background: 'var(--state-danger)' }} />
                  Off-Grid {limits.offGridMinSocPct ?? '—'}% (OP1 {limits.offGridOp1MinSocPct ?? '—'}%)
                </span>
                <span className="bat-legend__item">
                  <span className="bat-legend__swatch" style={{ background: 'var(--state-warn)' }} />
                  On-Grid {limits.mainsDischargeMinSocPct ?? '—'}%
                </span>
                <span className="bat-legend__item">
                  <span className="bat-legend__swatch" style={{ background: 'var(--state-ok)' }} />
                  Recovery {limits.mainsRecoverySocPct ?? '—'}%
                </span>
              </div>
            )}
          </section>

          {/* Today's Energy Balance */}
          <section className="panel" aria-label="Today's Energy Summary" style={{ padding: 'var(--space-4)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>Today&apos;s Energy Balance</span>
              {energyTotals.monthKwh !== null && energyTotals.monthKwh > 0 && (
                <span className="tag tag--compact tabular">
                  Month {fmtNum(energyTotals.monthKwh, 1)} kWh
                </span>
              )}
            </div>

            {mixTotal > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div className="mix-bar">
                  {pvPct > 0 && <div className="mix-bar__seg" style={{ width: `${pvPct}%`, background: 'var(--energy-solar)' }} />}
                  {batPct > 0 && <div className="mix-bar__seg" style={{ width: `${batPct}%`, background: 'var(--energy-battery)' }} />}
                  {impPct > 0 && <div className="mix-bar__seg" style={{ width: `${impPct}%`, background: 'var(--energy-import)' }} />}
                </div>
                <div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 5 }}>
                  <span>PV {Math.round(pvPct)}%</span>
                  <span>Battery {Math.round(batPct)}%</span>
                  <span>Grid {Math.round(impPct)}%</span>
                </div>
              </div>
            )}

            <div className="kv-list">
              <div className="kv-row" style={{ padding: '8px 0' }}>
                <span className="kv-label"><span className="kv-dot" style={{ background: 'var(--energy-solar)' }} />PV Yield</span>
                <span className="kv-value">{fmtNum(energyToday.pvYieldKwh, 2)}<span className="kv-unit">kWh</span></span>
              </div>
              <div className="kv-row" style={{ padding: '8px 0' }}>
                <span className="kv-label"><span className="kv-dot" style={{ background: 'var(--energy-load)' }} />Consumption</span>
                <span className="kv-value">{fmtNum(energyToday.loadConsumptionKwh, 2)}<span className="kv-unit">kWh</span></span>
              </div>
              <div className="kv-row" style={{ padding: '8px 0' }}>
                <span className="kv-label"><span className="kv-dot" style={{ background: 'var(--energy-import)' }} />Grid Import</span>
                <span className="kv-value">{fmtNum(energyToday.gridImportKwh, 2)}<span className="kv-unit">kWh</span></span>
              </div>
              <div className="kv-row" style={{ padding: '8px 0' }}>
                <span className="kv-label"><span className="kv-dot" style={{ background: 'var(--energy-export)' }} />Grid Feed-in</span>
                <span className="kv-value">{fmtNum(energyToday.gridExportKwh, 2)}<span className="kv-unit">kWh</span></span>
              </div>
              <div className="kv-row" style={{ padding: '8px 0' }}>
                <span className="kv-label"><span className="kv-dot" style={{ background: 'var(--energy-battery)' }} />Battery In / Out</span>
                <span className="kv-value">↑{fmtNum(energyToday.batteryChargeKwh, 1)} / ↓{fmtNum(energyToday.batteryDischargeKwh, 1)}<span className="kv-unit">kWh</span></span>
              </div>
            </div>
          </section>

          {/* Intelligent Insights & Alerts Shortcut */}
          <section className="panel" aria-label="System Insights" style={{ padding: 'var(--space-4)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>System Insights</span>
              {activeAlarms.length > 0 && (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  style={{ height: 28, padding: '0 9px' }}
                  onClick={onJumpToAlarms}
                >
                  {activeAlarms.length} Alert{activeAlarms.length > 1 ? 's' : ''}
                  <ChevronRight size={13} />
                </button>
              )}
            </div>

            {insights.map((ins) => {
              const Icon =
                ins.severity === 'critical'
                  ? ShieldAlert
                  : ins.severity === 'warning'
                    ? AlertTriangle
                    : ins.severity === 'positive'
                      ? CheckCircle2
                      : Info;
              return (
                <div
                  key={ins.id}
                  className={`insight-row ${
                    ins.severity === 'critical'
                      ? 'insight-row--critical'
                      : ins.severity === 'warning'
                        ? 'insight-row--warning'
                        : ins.severity === 'positive'
                          ? 'insight-row--positive'
                          : ''
                  }`}
                >
                  <div style={{ display: 'flex', gap: 8, minWidth: 0 }}>
                    <Icon size={15} style={{ flex: 'none', marginTop: 2 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, color: 'var(--ink-primary)', fontSize: 12.5 }}>{ins.title}</div>
                      <div style={{ color: 'var(--ink-secondary)', marginTop: 2, lineHeight: 1.42, fontSize: 12 }}>{ins.detail}</div>
                    </div>
                  </div>
                  {ins.metricLabel && (
                    <span className="tag tag--compact tabular">{ins.metricLabel}</span>
                  )}
                </div>
              );
            })}
          </section>
        </div>
      </div>
    </div>
  );
}
