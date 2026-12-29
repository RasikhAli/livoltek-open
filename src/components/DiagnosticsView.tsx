import { Battery, Cpu, Sun, Zap } from 'lucide-react';
import type { DashboardSnapshot } from '../../server/types';
import { fmtDuration, fmtNum, fmtPower } from '../lib/format';

interface DiagnosticsViewProps {
  snapshot: DashboardSnapshot;
}

export function DiagnosticsView({ snapshot }: DiagnosticsViewProps) {
  const { pvStrings, acGrid, eps, battery, device, site, mode, energyTotals } = snapshot;

  const activeStrings = pvStrings.filter((s) => s.active);
  const inactiveStrings = pvStrings.filter((s) => !s.active);
  const maxStringW = Math.max(100, ...activeStrings.map((s) => s.powerW ?? 0));

  const activePhases = acGrid.phases.filter(
    (p) => (p.voltageV !== null && p.voltageV > 0) || (p.currentA !== null && p.currentA > 0)
  );
  const shownPhases = activePhases.length > 0 ? activePhases : [acGrid.phases[0]];

  const hasBatTemps = battery.minTempC !== null || battery.maxTempC !== null;
  const hasCells = battery.cellMinV !== null || battery.cellMaxV !== null;

  return (
    <div className="two-col-grid">
      {/* 1. SOLAR MPPT STRINGS */}
      <section className="panel" aria-label="Solar MPPT Strings">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              <Sun size={16} color="var(--energy-solar)" />
              Solar MPPT Strings
            </h2>
            <p className="panel__sub">
              {activeStrings.length} active channel{activeStrings.length === 1 ? '' : 's'}
            </p>
          </div>
          <span className={`tag ${activeStrings.length > 0 ? 'tag--solar' : ''}`}>
            {activeStrings.length > 0 ? 'Active' : 'Standby'}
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
              const pct = Math.min(100, ((str.powerW ?? 0) / maxStringW) * 100);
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

        {inactiveStrings.length > 0 && (
          <details className="disclosure">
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

      {/* 2. AC GRID & EPS BACKUP */}
      <section className="panel" aria-label="AC Grid and EPS Backup">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              <Zap size={16} color="var(--energy-load)" />
              AC Grid &amp; EPS Backup
            </h2>
            <p className="panel__sub">Utility mains and protected backup circuit output</p>
          </div>
        </div>

        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', color: 'var(--ink-muted)', textTransform: 'uppercase', marginBottom: 6 }}>
          Utility Mains
        </div>
        <div className="kv-list" style={{ marginBottom: 18 }}>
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
                · {acGrid.apparentPowerVa !== null ? `${fmtNum(acGrid.apparentPowerVa, 0)} VA` : '—'}
              </span>
            </span>
          </div>
        </div>

        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.05em', color: 'var(--ink-muted)', textTransform: 'uppercase', marginBottom: 6 }}>
          EPS Backup Output
        </div>
        <div className="kv-list">
          <div className="kv-row">
            <span className="kv-label">EPS Voltage</span>
            <span className="kv-value">
              {eps.voltageV !== null ? fmtNum(eps.voltageV, 1) : '—'}
              <span className="kv-unit">V</span>
            </span>
          </div>
          <div className="kv-row">
            <span className="kv-label">EPS Current</span>
            <span className="kv-value">
              {eps.currentA !== null ? fmtNum(eps.currentA, 2) : '—'}
              <span className="kv-unit">A</span>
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
            <span className="kv-label">EPS Active Power</span>
            <span className="kv-value">{fmtPower(eps.activePowerKw)}</span>
          </div>
        </div>
      </section>

      {/* 3. BATTERY & BMS */}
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
            <span className="kv-label">Voltage</span>
            <span className="kv-value">
              {battery.voltageV !== null ? fmtNum(battery.voltageV, 1) : '—'}
              <span className="kv-unit">V</span>
            </span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Current</span>
            <span className="kv-value">
              {battery.currentA !== null ? fmtNum(battery.currentA, 2) : '—'}
              <span className="kv-unit">A</span>
            </span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Est. Time</span>
            <span className="kv-value">
              {fmtDuration(battery.timeToFullMin)
                ? `Full in ${fmtDuration(battery.timeToFullMin)}`
                : fmtDuration(battery.timeToEmptyMin)
                  ? `Reserve in ${fmtDuration(battery.timeToEmptyMin)}`
                  : 'Balanced / Set kWh'}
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
          {battery.cycleCount !== null && (
            <div className="kv-row">
              <span className="kv-label">Cycle Count</span>
              <span className="kv-value">{battery.cycleCount}</span>
            </div>
          )}
          {battery.batterySn && (
            <div className="kv-row">
              <span className="kv-label">Battery Serial</span>
              <span className="kv-value mono" style={{ fontSize: 12.5 }}>{battery.batterySn}</span>
            </div>
          )}
        </div>
      </section>

      {/* 4. INVERTER & SYSTEM */}
      <section className="panel" aria-label="Inverter and System">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              <Cpu size={16} color="var(--ink-secondary)" />
              Inverter &amp; System
            </h2>
            <p className="panel__sub">{site.name} · {site.country || 'Livoltek'}</p>
          </div>
          <span className="tag">{mode === 'portal' ? 'Portal API' : 'Open API'}</span>
        </div>

        <div className="kv-list">
          <div className="kv-row">
            <span className="kv-label">Model</span>
            <span className="kv-value">{device.model}</span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Serial Number</span>
            <span className="kv-value mono" style={{ fontSize: 12.5 }}>{device.sn || '—'}</span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Status</span>
            <span className="kv-value">{device.runningStatus}</span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Inverter Temperature</span>
            <span className="kv-value">
              {device.inverterTempC !== null ? `${fmtNum(device.inverterTempC, 1)} °C` : '—'}
            </span>
          </div>
          <div className="kv-row">
            <span className="kv-label">DSP / ARM Firmware</span>
            <span className="kv-value mono" style={{ fontSize: 12.5 }}>{device.firmware || '—'}</span>
          </div>
          {device.wifiVersion && (
            <div className="kv-row">
              <span className="kv-label">Wi-Fi Firmware</span>
              <span className="kv-value mono" style={{ fontSize: 12.5 }}>{device.wifiVersion}</span>
            </div>
          )}
          {device.bmsVersion && (
            <div className="kv-row">
              <span className="kv-label">BMS Firmware</span>
              <span className="kv-value mono" style={{ fontSize: 12.5 }}>{device.bmsVersion}</span>
            </div>
          )}
          <div className="kv-row">
            <span className="kv-label">Station ID</span>
            <span className="kv-value mono" style={{ fontSize: 12.5 }}>{site.id || '—'}</span>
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
      </section>
    </div>
  );
}
