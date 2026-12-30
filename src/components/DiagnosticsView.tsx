import { useState } from 'react';
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  YAxis,
} from 'recharts';
import { Activity, Battery, Cpu, Eye, EyeOff, Sun, Wifi, Zap } from 'lucide-react';
import type { DashboardSnapshot, PublicConfig } from '../../server/types';
import { evaluateBatteryState } from '../analytics/batteryState';
import { fmtDuration, fmtNum, fmtPower } from '../lib/format';
import type { ScenePerfStats } from '../scene/types';

interface DiagnosticsViewProps {
  snapshot: DashboardSnapshot;
  config?: PublicConfig | null;
  perfStats?: ScenePerfStats | null;
}

function maskId(val: string): string {
  if (!val || val.length <= 6) return val ? '••••••' : '—';
  return `${val.slice(0, 3)}••••${val.slice(-4)}`;
}

function MiniCurve({
  data,
  dataKey,
  color,
  unit,
  label,
}: {
  data: Array<Record<string, unknown>>;
  dataKey: string;
  color: string;
  unit: string;
  label?: string;
}) {
  if (data.length < 2) return null;
  const chart = (
    <div className="diag-spark">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data}>
          <YAxis hide domain={['auto', 'auto']} />
          <Tooltip
            contentStyle={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-strong)',
              borderRadius: 8,
              fontSize: 11,
            }}
            formatter={(v: unknown) => [
              typeof v === 'number' ? `${v.toFixed(2)} ${unit}` : '—',
              '',
            ]}
            labelFormatter={() => ''}
          />
          <Line
            type="monotone"
            dataKey={dataKey}
            stroke={color}
            strokeWidth={1.8}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
  if (!label) return chart;
  return (
    <div className="diag-spark-wrap">
      <div className="diag-spark__label">{label}</div>
      {chart}
    </div>
  );
}

export function DiagnosticsView({ snapshot, config, perfStats }: DiagnosticsViewProps) {
  const [revealIds, setRevealIds] = useState(false);
  const {
    pvStrings,
    acGrid,
    eps,
    battery,
    device,
    site,
    mode,
    energyTotals,
    connection,
    powerCurve,
  } = snapshot;

  const activeStrings = pvStrings.filter((s) => s.active);
  const inactiveStrings = pvStrings.filter((s) => !s.active);
  // Scale MPPT bars against configured array kWp or rated inverter kW — never against itself!
  const capacityScaleW = Math.max(
    1000,
    (config?.solarArray?.installedKwp ?? device.ratedPowerKw ?? 6) * 1000,
    ...activeStrings.map((s) => s.powerW ?? 0)
  );

  const activePhases = acGrid.phases.filter(
    (p) => (p.voltageV !== null && p.voltageV > 0) || (p.currentA !== null && p.currentA > 0)
  );
  const shownPhases = activePhases.length > 0 ? activePhases : [acGrid.phases[0]];

  const hasBatTemps = battery.minTempC !== null || battery.maxTempC !== null;
  const hasCells = battery.cellMinV !== null || battery.cellMaxV !== null;
  const batEval = evaluateBatteryState(battery.socPct, battery.limits, device.runningStatus);
  const recentCurve = powerCurve.slice(-48) as unknown as Array<Record<string, unknown>>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      {/* SYSTEM HEALTH STRIP */}
      <section className="health-strip" aria-label="System health overview">
        <div className="stat-card" style={{ padding: 14 }}>
          <span className="panel__sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Activity size={12} /> Inverter Status
          </span>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{device.runningStatus}</div>
        </div>
        <div className="stat-card" style={{ padding: 14 }}>
          <span className="panel__sub">Data Stream</span>
          <div style={{ fontSize: 16, fontWeight: 700, textTransform: 'capitalize' }}>
            {connection.status}
          </div>
        </div>
        <div className="stat-card" style={{ padding: 14 }}>
          <span className="panel__sub">DC Bus Voltage</span>
          <div style={{ fontSize: 16, fontWeight: 700 }} className="tabular">
            {device.busVoltageV !== null ? `${fmtNum(device.busVoltageV, 1)} V` : '—'}
          </div>
        </div>
        <div className="stat-card" style={{ padding: 14 }}>
          <span className="panel__sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Wifi size={12} /> Wi-Fi Signal
          </span>
          <div style={{ fontSize: 16, fontWeight: 700 }} className="tabular">
            {device.wifiSignalPct !== null ? `${device.wifiSignalPct}%` : '—'}
          </div>
        </div>
        <div className="stat-card" style={{ padding: 14 }}>
          <span className="panel__sub">Battery vs Cutoff</span>
          <div style={{ fontSize: 14, fontWeight: 700, color: batEval.severity === 'critical' ? 'var(--state-danger-ink)' : batEval.severity === 'warning' ? 'var(--state-warn-ink)' : 'var(--energy-battery-ink)' }}>
            {batEval.diffFromCutoffPct !== null
              ? batEval.diffFromCutoffPct < 0
                ? `${Math.abs(batEval.diffFromCutoffPct)}% below`
                : `${batEval.diffFromCutoffPct}% above`
              : batEval.socPct !== null
                ? `${batEval.socPct}%`
                : '—'}
          </div>
        </div>
      </section>

      <div className="two-col-grid">
        {/* 1. SOLAR PV & MPPT */}
        <section className="panel" aria-label="Solar MPPT Strings">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">
                <Sun size={16} color="var(--energy-solar)" />
                Solar PV &amp; MPPT
              </h2>
              <p className="panel__sub">
                {activeStrings.length} active string{activeStrings.length === 1 ? '' : 's'}
              </p>
            </div>
            <span className={`tag ${snapshot.powerFlow.pvKw >= 0.015 ? 'tag--solar' : ''}`}>
              {snapshot.powerFlow.pvKw >= 0.015
                ? 'Generating'
                : snapshot.powerFlow.pvKw > 0
                  ? 'Residual'
                  : 'Standby'}
            </span>
          </div>

          {activeStrings.length === 0 ? (
            <div className="empty-state" style={{ padding: '20px 12px' }}>
              <span style={{ fontSize: 'var(--text-sm)' }}>
                No PV strings generating right now.
              </span>
            </div>
          ) : (
            <div className="kv-list" style={{ marginBottom: 12 }}>
              {activeStrings.map((str) => {
                const pct = Math.min(100, ((str.powerW ?? 0) / capacityScaleW) * 100);
                return (
                  <div key={str.index} style={{ padding: '10px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                      <span className="kv-label" style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
                        {str.name} MPPT
                      </span>
                      <span className="kv-value">
                        {str.powerW !== null ? `${str.powerW}` : '—'}
                        <span className="kv-unit">W</span>
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--ink-muted)', marginTop: 4 }} className="mono">
                      <span>{fmtNum(str.voltageV, 1)} V</span>
                      <span>{fmtNum(str.currentA, 2)} A</span>
                    </div>
                    <div className="mppt-bar">
                      <div className="mppt-bar__fill" style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <MiniCurve data={recentCurve} dataKey="pvKw" color="var(--energy-solar)" unit="kW" label="PV Power Trend (Today)" />

          {inactiveStrings.length > 0 && (
            <details className="disclosure" style={{ marginTop: 12 }}>
              <summary>Inspect {inactiveStrings.length} inactive channels</summary>
              <div className="kv-list">
                {inactiveStrings.map((str) => (
                  <div key={str.index} className="kv-row">
                    <span className="kv-label">{str.name}</span>
                    <span className="kv-value mono" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                      {fmtNum(str.voltageV, 1)} V · {fmtNum(str.currentA, 2)} A
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>

        {/* 2. GRID & EPS BACKUP */}
        <section className="panel" aria-label="AC Grid and EPS Backup">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">
                <Zap size={16} color="var(--energy-load)" />
                AC Grid &amp; EPS Backup
              </h2>
              <p className="panel__sub">Utility mains and protected backup circuit</p>
            </div>
          </div>

          <h3 className="diag-group-title">Utility Mains</h3>
          <div className="kv-list" style={{ marginBottom: 16 }}>
            {shownPhases.map((p) => (
              <div key={p.phase} className="kv-row">
                <span className="kv-label">Phase {p.phase}</span>
                <span className="kv-value">
                  {p.voltageV !== null ? `${fmtNum(p.voltageV, 1)} V` : '—'}
                  <span className="kv-unit">· {p.currentA !== null ? `${fmtNum(p.currentA, 2)} A` : '—'}</span>
                </span>
              </div>
            ))}
            <div className="kv-row">
              <span className="kv-label">Grid Frequency</span>
              <span className="kv-value">
                {acGrid.frequencyHz !== null ? fmtNum(acGrid.frequencyHz, 2) : '—'}
                <span className="kv-unit">Hz</span>
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Active / Apparent Power</span>
              <span className="kv-value">
                {fmtPower(acGrid.activePowerKw)}
                <span className="kv-unit">
                  · {acGrid.apparentPowerVa !== null ? `${fmtNum(acGrid.apparentPowerVa, 0)} VA` : 'N/A'}
                </span>
              </span>
            </div>
          </div>

          <h3 className="diag-group-title">EPS Backup Output</h3>
          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">EPS Voltage / Current</span>
              <span className="kv-value">
                {eps.voltageV !== null ? `${fmtNum(eps.voltageV, 1)} V` : '—'}
                <span className="kv-unit">· {eps.currentA !== null ? `${fmtNum(eps.currentA, 2)} A` : '—'}</span>
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">EPS Frequency</span>
              <span className="kv-value">
                {eps.frequencyHz !== null ? fmtNum(eps.frequencyHz, 2) : '—'}
                <span className="kv-unit">Hz</span>
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">EPS Active / Apparent</span>
              <span className="kv-value">
                {fmtPower(eps.activePowerKw)}
                <span className="kv-unit">
                  · {eps.apparentPowerVa !== null ? `${eps.apparentPowerVa} VA` : '—'}
                </span>
              </span>
            </div>
          </div>

          <MiniCurve data={recentCurve} dataKey="loadKw" color="var(--energy-load)" unit="kW" label="Household Load Trend (Today)" />
        </section>

        {/* 3. BATTERY & BMS + PROTECTION REGISTERS */}
        <section className="panel" aria-label="Battery and BMS">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">
                <Battery size={16} color="var(--energy-battery)" />
                Battery &amp; BMS
              </h2>
              <p className="panel__sub">{battery.batteryType || 'Battery telemetry'}</p>
            </div>
            <span className="tag tag--battery tabular">
              {battery.socPct !== null ? `${Math.round(battery.socPct)}% SoC` : '—'}
            </span>
          </div>

          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">Status vs Threshold</span>
              <span className="kv-value" style={{ fontSize: 12.5, whiteSpace: 'normal', maxWidth: 260 }}>
                {batEval.summary}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">
                Voltage / Current
                {battery.powerSource === 'vi_calc' && (
                  <span className="tag tag--compact" title="Inverter omitted batteryActivePower; live power derived from BMS voltage × current">
                    V×I calc
                  </span>
                )}
              </span>
              <span className="kv-value">
                {battery.voltageV !== null ? `${fmtNum(battery.voltageV, 1)} V` : '—'}
                <span className="kv-unit">· {battery.currentA !== null ? `${fmtNum(battery.currentA, 2)} A` : '—'}</span>
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Est. Runtime</span>
              <span className="kv-value">
                {fmtDuration(battery.timeToFullMin)
                  ? `Full in ${fmtDuration(battery.timeToFullMin)}`
                  : fmtDuration(battery.timeToEmptyMin)
                    ? `Cutoff in ${fmtDuration(battery.timeToEmptyMin)}`
                    : 'Set kWh in Settings'}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Capacity</span>
              <span className="kv-value">
                {battery.estimatedCapacityKwh !== null
                  ? `${fmtNum(battery.estimatedCapacityKwh, 2)} kWh`
                  : 'Not reported'}
                {battery.bmsCapacityAh !== null && (
                  <span className="kv-unit">({fmtNum(battery.bmsCapacityAh, 0)} Ah)</span>
                )}
                {battery.capacitySource && battery.capacitySource !== 'none' && (
                  <span className="kv-unit">
                    · {battery.capacitySource === 'user' ? 'User-configured' : battery.capacitySource.toUpperCase()}
                  </span>
                )}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Temperature (Min / Max)</span>
              <span className="kv-value" style={{ color: hasBatTemps ? undefined : 'var(--ink-muted)' }}>
                {hasBatTemps
                  ? `${fmtNum(battery.minTempC, 1)}° / ${fmtNum(battery.maxTempC, 1)}°C`
                  : 'Not reported by BMS'}
              </span>
            </div>
            {hasCells && (
              <div className="kv-row">
                <span className="kv-label">Cell Voltage (Min / Max)</span>
                <span className="kv-value">
                  {fmtNum(battery.cellMinV, 3)} / {fmtNum(battery.cellMaxV, 3)}
                  <span className="kv-unit">V</span>
                </span>
              </div>
            )}
          </div>

          <MiniCurve data={recentCurve} dataKey="socPct" color="var(--energy-soc)" unit="%" label="State of Charge (SoC %) Trend (Today)" />

          {battery.limits?.source === 'inverter' && (
            <>
              <h3 className="diag-group-title" style={{ marginTop: 16 }}>
                Inverter Protection &amp; Cutoff Limits (Live Registers)
              </h3>
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">On-Grid (Mains) Cutoff</span>
                  <span className="kv-value tabular">
                    {battery.limits.mainsDischargeMinSocPct ?? '—'}%
                    {battery.limits.mainsLowVoltageV !== null && (
                      <span className="kv-unit">· {battery.limits.mainsLowVoltageV} V</span>
                    )}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">On-Grid Recovery Point</span>
                  <span className="kv-value tabular">
                    {battery.limits.mainsRecoverySocPct ?? '—'}%
                    {battery.limits.mainsRecoveryVoltageV !== null && (
                      <span className="kv-unit">· {battery.limits.mainsRecoveryVoltageV} V</span>
                    )}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Off-Grid OP1 Load Cutoff</span>
                  <span className="kv-value tabular">
                    {battery.limits.offGridOp1MinSocPct ?? '—'}%
                    {battery.limits.offGridOp1LowVoltageV !== null && (
                      <span className="kv-unit">· {battery.limits.offGridOp1LowVoltageV} V</span>
                    )}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Off-Grid Hard Cutoff</span>
                  <span className="kv-value tabular">
                    {battery.limits.offGridMinSocPct ?? '—'}%
                    {battery.limits.offGridLowVoltageV !== null && (
                      <span className="kv-unit">· {battery.limits.offGridLowVoltageV} V</span>
                    )}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Max / Float / Eq Charge</span>
                  <span className="kv-value tabular">
                    {battery.limits.maxChargeVoltageV ?? '—'} / {battery.limits.floatChargeVoltageV ?? '—'} / {battery.limits.eqChargeVoltageV ?? '—'}
                    <span className="kv-unit">V</span>
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Max Charge Current (Tot / Mains)</span>
                  <span className="kv-value tabular">
                    {battery.limits.maxChargeCurrentA ?? '—'} / {battery.limits.maxMainsChargeCurrentA ?? '—'}
                    <span className="kv-unit">A</span>
                  </span>
                </div>
              </div>
            </>
          )}
        </section>

        {/* 4. INVERTER, COMMUNICATION & APP PERFORMANCE */}
        <section className="panel" aria-label="Inverter and System">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">
                <Cpu size={16} color="var(--ink-secondary)" />
                Inverter &amp; Communication
              </h2>
              <p className="panel__sub">{site.name} · {site.country || 'Livoltek'}</p>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn--quiet"
                style={{ width: 30, height: 30 }}
                onClick={() => setRevealIds((v) => !v)}
                aria-label={revealIds ? 'Mask serial numbers' : 'Reveal serial numbers'}
                title={revealIds ? 'Mask sensitive IDs' : 'Reveal full IDs'}
              >
                {revealIds ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
              <span className="tag">{mode === 'portal' ? 'Portal API' : 'Open API'}</span>
            </div>
          </div>

          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">Model / Rated Output</span>
              <span className="kv-value">
                {device.model}
                {device.ratedPowerKw !== null && (
                  <span className="kv-unit">· {device.ratedPowerKw} kW</span>
                )}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Serial Number</span>
              <span className="kv-value mono" style={{ fontSize: 12.5 }}>
                {revealIds ? device.sn || '—' : maskId(device.sn)}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Station ID</span>
              <span className="kv-value mono" style={{ fontSize: 12.5 }}>
                {revealIds ? site.id || '—' : maskId(site.id)}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Inverter Temperature</span>
              <span className="kv-value">
                {device.inverterTempC !== null ? `${fmtNum(device.inverterTempC, 1)} °C` : '—'}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">DSP / Wi-Fi / BMS</span>
              <span className="kv-value mono" style={{ fontSize: 11.5 }}>
                {device.firmware || '—'} · {device.wifiVersion || '—'}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Endpoints Healthy</span>
              <span className="kv-value tabular">
                {connection.endpointsOk} / {connection.endpointsTotal}
              </span>
            </div>
            {energyTotals.lifetimeKwh !== null && energyTotals.lifetimeKwh > 0 && (
              <div className="kv-row">
                <span className="kv-label">Lifetime Generation</span>
                <span className="kv-value">
                  {fmtNum(energyTotals.lifetimeKwh, 1)}
                  <span className="kv-unit">kWh</span>
                </span>
              </div>
            )}
          </div>

          {snapshot.storage && (
            <>
              <h3 className="diag-group-title" style={{ marginTop: 16 }}>
                Local History &amp; Alerting Engine
              </h3>
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">Storage Backend</span>
                  <span className="kv-value" style={{ textTransform: 'uppercase' }}>
                    {snapshot.storage.backend}
                    <span className="kv-unit">· {snapshot.storage.retentionDays}d retention</span>
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Stored Samples / Days</span>
                  <span className="kv-value tabular">
                    {snapshot.storage.sampleCount.toLocaleString()} / {snapshot.storage.dailyCount}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Outages / Alerts Logged</span>
                  <span className="kv-value tabular">
                    {snapshot.storage.outageCount} / {snapshot.storage.alertCount}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Browser Push / Webhook</span>
                  <span className="kv-value">
                    {config?.alerts?.browserNotifications ? 'On' : 'Off'} ·{' '}
                    {config?.alerts?.hasWebhook ? 'Webhook Active' : 'No Webhook'}
                  </span>
                </div>
              </div>
            </>
          )}

          <details className="disclosure" style={{ marginTop: 14 }}>
            <summary>Application &amp; 3D Rendering Performance</summary>
            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">3D Frame Rate</span>
                <span className="kv-value tabular">
                  {perfStats ? `${perfStats.fps} FPS` : '2D / Idle'}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Quality Tier</span>
                <span className="kv-value">{perfStats?.tier ?? '—'}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Draw Calls / Triangles</span>
                <span className="kv-value tabular">
                  {perfStats ? `${perfStats.drawCalls} · ${perfStats.triangles.toLocaleString()}` : '—'}
                </span>
              </div>
            </div>
          </details>
        </section>
      </div>
    </div>
  );
}
