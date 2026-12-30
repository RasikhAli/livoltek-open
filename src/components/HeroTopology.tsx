import { useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  ChevronRight,
  Cpu,
  Home,
  Sun,
  Thermometer,
  UtilityPole,
  Zap,
} from 'lucide-react';
import type { DashboardSnapshot } from '../../server/types';
import { fmtDuration, fmtNum, fmtPower, fmtPowerParts } from '../lib/format';
import { SpotlightSurface } from './SpotlightSurface';

type NodeId = 'pv' | 'grid' | 'load' | 'battery' | 'inverter';

interface HeroTopologyProps {
  snapshot: DashboardSnapshot;
  onJumpToAlarms: () => void;
  embedded?: boolean;
}

function flowSpeedSec(kw: number): string {
  const abs = Math.abs(kw);
  if (abs >= 3) return '0.9s';
  if (abs >= 1) return '1.3s';
  return '1.9s';
}

export function HeroTopology({ snapshot, onJumpToAlarms, embedded = false }: HeroTopologyProps) {
  const { powerFlow, energyToday, energyTotals, battery, pvStrings, acGrid, eps, device, alarms } =
    snapshot;

  const defaultNode: NodeId =
    powerFlow.pvKw > 0.05
      ? 'pv'
      : powerFlow.batteryKw > 0.05
        ? 'battery'
        : powerFlow.gridKw > 0.05
          ? 'grid'
          : 'load';

  const [selected, setSelected] = useState<NodeId>(defaultNode);

  const pvActive = powerFlow.pvKw >= 0.015;
  const pvResidual = powerFlow.pvKw > 0 && powerFlow.pvKw < 0.015;
  const gridActive = powerFlow.gridKw >= 0.015 && powerFlow.gridDirection !== 'idle';
  const gridExporting = powerFlow.gridDirection === 'exporting';
  const loadActive = powerFlow.loadKw >= 0.015;
  const loadShowVa = !loadActive && eps.apparentPowerVa !== null && eps.apparentPowerVa > 0;
  const batActive = powerFlow.batteryKw >= 0.015 && powerFlow.batteryDirection !== 'idle';
  const batCharging = powerFlow.batteryDirection === 'charging';

  const pvParts = fmtPowerParts(powerFlow.pvKw);
  const gridParts = fmtPowerParts(powerFlow.gridKw);
  const loadParts = fmtPowerParts(powerFlow.loadKw);
  const batParts = fmtPowerParts(powerFlow.batteryKw);

  const soc = battery.socPct ?? powerFlow.batterySoc ?? 0;
  const activeCutoff = battery.limits?.activeCutoffSocPct ?? 10;
  const ringR = 23;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - Math.max(0, Math.min(100, soc)) / 100);

  const isOffGrid = device.runningStatus.toLowerCase().includes('off-grid');
  const isFault = device.runningStatus.toLowerCase().includes('fault');
  const isOffline = device.runningStatus.toLowerCase().includes('offline');

  const statusTagClass = isFault || isOffline
    ? 'tag--danger'
    : isOffGrid
      ? 'tag--warn'
      : 'tag--ok';

  const activeAlarms = alarms.records.filter((r) => r.status.toLowerCase() === 'active');

  // Proportional load source mix for Today
  const pvKwh = Math.max(0, energyToday.pvYieldKwh ?? 0);
  const impKwh = Math.max(0, energyToday.gridImportKwh ?? 0);
  const batDisKwh = Math.max(0, energyToday.batteryDischargeKwh ?? 0);
  const mixTotal = pvKwh + impKwh + batDisKwh;
  const pvPct = mixTotal > 0 ? (pvKwh / mixTotal) * 100 : 0;
  const batPct = mixTotal > 0 ? (batDisKwh / mixTotal) * 100 : 0;
  const impPct = mixTotal > 0 ? (impKwh / mixTotal) * 100 : 0;

  const activeStrings = pvStrings.filter((s) => s.active);
  const batEta = batCharging
    ? fmtDuration(battery.timeToFullMin)
      ? `Full in ${fmtDuration(battery.timeToFullMin)}`
      : null
    : batActive && fmtDuration(battery.timeToEmptyMin)
      ? `Cutoff (${activeCutoff}%) in ${fmtDuration(battery.timeToEmptyMin)}`
      : null;

  const inspector = (() => {
    if (selected === 'pv') {
      return {
        title: 'Solar PV Array',
        subtitle: pvActive ? 'Generating power' : 'Standby / Low irradiance',
        dotColor: 'var(--energy-solar)',
        metrics: [
          { label: 'Live Power', val: fmtPower(powerFlow.pvKw) },
          {
            label: 'Active Strings',
            val: activeStrings.length > 0 ? `${activeStrings.length} MPPT` : 'None',
          },
          {
            label: activeStrings[0] ? `${activeStrings[0].name} Voltage` : 'PV1 Voltage',
            val: activeStrings[0]?.voltageV !== null && activeStrings[0]
              ? `${fmtNum(activeStrings[0].voltageV, 1)} V`
              : '—',
          },
          {
            label: 'Today Yield',
            val: energyToday.pvYieldKwh !== null ? `${fmtNum(energyToday.pvYieldKwh, 2)} kWh` : '—',
          },
        ],
      };
    }
    if (selected === 'grid') {
      const pA = acGrid.phases[0];
      return {
        title: 'Utility Grid',
        subtitle: isOffGrid
          ? 'Mains disconnected — running on EPS backup'
          : gridActive
            ? gridExporting
              ? 'Exporting surplus to grid'
              : 'Importing power from grid'
            : 'Balanced / Idle',
        dotColor: gridExporting ? 'var(--energy-export)' : 'var(--energy-import)',
        metrics: [
          { label: 'Live Flow', val: fmtPower(powerFlow.gridKw) },
          { label: 'Phase A Voltage', val: pA?.voltageV ? `${fmtNum(pA.voltageV, 1)} V` : '0.0 V' },
          {
            label: 'Frequency',
            val: acGrid.frequencyHz ? `${fmtNum(acGrid.frequencyHz, 2)} Hz` : '—',
          },
          {
            label: 'Imported / Exported',
            val: `${fmtNum(energyToday.gridImportKwh, 1)} / ${fmtNum(energyToday.gridExportKwh, 1)} kWh`,
          },
        ],
      };
    }
    if (selected === 'battery') {
      return {
        title: 'Battery Storage (ESS)',
        subtitle: batActive
          ? `${powerFlow.batteryStatus}${batEta ? ` · ${batEta}` : ''}`
          : 'Idle / Standby',
        dotColor: 'var(--energy-battery)',
        metrics: [
          { label: 'State of Charge', val: powerFlow.batterySoc !== null ? `${Math.round(soc)}%` : '—' },
          { label: 'Voltage / Current', val: `${fmtNum(battery.voltageV, 1)} V · ${fmtNum(battery.currentA, 1)} A` },
          { label: 'Active Cutoff', val: battery.limits?.activeCutoffLabel || `${activeCutoff}%` },
          {
            label: 'Charged / Discharged',
            val: `${fmtNum(energyToday.batteryChargeKwh, 1)} / ${fmtNum(energyToday.batteryDischargeKwh, 1)} kWh`,
          },
        ],
      };
    }
    if (selected === 'inverter') {
      const inKw =
        (pvActive ? powerFlow.pvKw : 0) +
        (gridActive && !gridExporting ? powerFlow.gridKw : 0) +
        (batActive && !batCharging ? powerFlow.batteryKw : 0);
      const outKw =
        (loadActive ? powerFlow.loadKw : 0) +
        (gridActive && gridExporting ? powerFlow.gridKw : 0) +
        (batActive && batCharging ? powerFlow.batteryKw : 0);
      const deltaW = Math.round((inKw - outKw) * 1000);
      const effPct = inKw >= 0.08 ? Math.min(100, Math.round((outKw / inKw) * 100)) : null;
      return {
        title: `${device.model || 'Hybrid Inverter'} Core`,
        subtitle: `Status: ${device.runningStatus}${effPct !== null ? ` · Est. efficiency ${effPct}%` : ''}`,
        dotColor: isOffGrid ? 'var(--state-warn)' : 'var(--state-ok)',
        metrics: [
          { label: 'Total Input', val: fmtPower(inKw) },
          { label: 'Total Output', val: fmtPower(outKw) },
          { label: 'Unaccounted / Loss', val: `${deltaW >= 0 ? '' : '-'}${Math.abs(deltaW)} W` },
          { label: 'Temperature', val: device.inverterTempC !== null ? `${fmtNum(device.inverterTempC, 1)} °C` : '—' },
        ],
      };
    }
    return {
      title: isOffGrid ? 'Home Load (EPS Backup)' : 'Home Load',
      subtitle: loadActive
        ? isOffGrid
          ? 'Powered by Inverter EPS Backup'
          : 'Active household consumption'
        : 'Idle',
      dotColor: 'var(--energy-load)',
      metrics: [
        { label: 'Live Power', val: fmtPower(powerFlow.loadKw) },
        {
          label: 'EPS Voltage',
          val: eps.voltageV !== null ? `${fmtNum(eps.voltageV, 1)} V` : '—',
        },
        {
          label: 'EPS Current / Freq',
          val: `${fmtNum(eps.currentA, 1)} A · ${fmtNum(eps.frequencyHz, 2)} Hz`,
        },
        {
          label: 'Today Consumed',
          val:
            energyToday.loadConsumptionKwh !== null
              ? `${fmtNum(energyToday.loadConsumptionKwh, 2)} kWh`
              : '—',
        },
      ],
    };
  })();

  const handleKeyNode = (node: NodeId) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelected(node);
    }
  };

  return (
    <div className={embedded ? '' : 'hero-grid'}>
      {/* LEFT: INTERACTIVE CURVED TOPOLOGY */}
      <SpotlightSurface aria-label="Live energy topology">
        <div className="panel__head">
          <div>
            <h1 className="panel__title">Live Energy Flow</h1>
            <p className="panel__sub">Select any node below to inspect live electrical details</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className={`tag ${statusTagClass}`}>
              {isOffGrid ? <Zap size={12} /> : <Cpu size={12} />}
              <span>{device.runningStatus}</span>
            </span>
            {device.inverterTempC !== null && (
              <span className="tag tabular">
                <Thermometer size={12} />
                <span>{fmtNum(device.inverterTempC, 0)}°C</span>
              </span>
            )}
          </div>
        </div>

        <div className="topology-wrap">
          <svg
            viewBox="0 0 700 320"
            className="topology-svg"
            role="img"
            aria-label="Interactive curved solar inverter energy flow"
          >
            {/* Base curved guide rails */}
            <path d="M210 74 C 280 74, 285 160, 310 160" fill="none" stroke="var(--border-subtle)" strokeWidth="3.5" strokeLinecap="round" />
            <path d="M210 246 C 280 246, 285 160, 310 160" fill="none" stroke="var(--border-subtle)" strokeWidth="3.5" strokeLinecap="round" />
            <path d="M390 160 C 415 160, 420 74, 490 74" fill="none" stroke="var(--border-subtle)" strokeWidth="3.5" strokeLinecap="round" />
            <path d="M390 160 C 415 160, 420 246, 490 246" fill="none" stroke="var(--border-subtle)" strokeWidth="3.5" strokeLinecap="round" />

            {/* Animated active flow paths */}
            {pvActive && (
              <path
                d="M210 74 C 280 74, 285 160, 310 160"
                fill="none"
                stroke="var(--energy-solar)"
                strokeWidth="3.5"
                strokeLinecap="round"
                className="flow-path"
                style={{ '--flow-speed': flowSpeedSec(powerFlow.pvKw) } as React.CSSProperties}
              />
            )}

            {gridActive && (
              <path
                d="M210 246 C 280 246, 285 160, 310 160"
                fill="none"
                stroke={gridExporting ? 'var(--energy-export)' : 'var(--energy-import)'}
                strokeWidth="3.5"
                strokeLinecap="round"
                className={gridExporting ? 'flow-path flow-path--rev' : 'flow-path'}
                style={{ '--flow-speed': flowSpeedSec(powerFlow.gridKw) } as React.CSSProperties}
              />
            )}

            {loadActive && (
              <path
                d="M390 160 C 415 160, 420 74, 490 74"
                fill="none"
                stroke="var(--energy-load)"
                strokeWidth="3.5"
                strokeLinecap="round"
                className="flow-path"
                style={{ '--flow-speed': flowSpeedSec(powerFlow.loadKw) } as React.CSSProperties}
              />
            )}

            {batActive && (
              <path
                d="M390 160 C 415 160, 420 246, 490 246"
                fill="none"
                stroke="var(--energy-battery)"
                strokeWidth="3.5"
                strokeLinecap="round"
                className={batCharging ? 'flow-path' : 'flow-path flow-path--rev'}
                style={{ '--flow-speed': flowSpeedSec(powerFlow.batteryKw) } as React.CSSProperties}
              />
            )}

            {/* CENTER: INVERTER HUB */}
            <g
              transform="translate(306, 118)"
              role="button"
              tabIndex={0}
              aria-label={`Inspect inverter: ${device.runningStatus}`}
              className={`topo-node ${selected === 'inverter' ? 'is-selected' : ''}`}
              onClick={() => setSelected('inverter')}
              onKeyDown={handleKeyNode('inverter')}
              style={{ cursor: 'pointer' }}
            >
              <rect
                width="88"
                height="84"
                rx="18"
                fill="var(--bg-elevated)"
                stroke={isOffGrid ? 'var(--state-warn-border)' : 'var(--border-strong)'}
                strokeWidth="1.5"
              />
              <circle
                cx="44"
                cy="24"
                r="5"
                fill={
                  isFault || isOffline
                    ? 'var(--state-danger)'
                    : isOffGrid
                      ? 'var(--state-warn)'
                      : 'var(--state-ok)'
                }
              />
              <text
                x="44"
                y="47"
                textAnchor="middle"
                fill="var(--ink-primary)"
                fontSize="11.5"
                fontWeight="700"
                letterSpacing="0.04em"
              >
                LIVOLTEK
              </text>
              <text
                x="44"
                y="64"
                textAnchor="middle"
                fill="var(--ink-muted)"
                fontSize="10"
                fontWeight="500"
              >
                {device.runningStatus}
              </text>
            </g>

            {/* TOP-LEFT: SOLAR PV */}
            <g
              className="topo-node"
              transform="translate(10, 26)"
              role="button"
              tabIndex={0}
              aria-label={`Inspect Solar PV: ${fmtPower(powerFlow.pvKw)}`}
              onClick={() => setSelected('pv')}
              onKeyDown={handleKeyNode('pv')}
            >
              <rect
                width="200"
                height="96"
                rx="14"
                fill="var(--bg-elevated)"
                stroke={
                  selected === 'pv'
                    ? 'var(--energy-solar)'
                    : pvActive
                      ? 'var(--energy-solar-border)'
                      : 'var(--border-subtle)'
                }
                strokeWidth={selected === 'pv' ? 2 : 1.25}
              />
              <foreignObject x="16" y="18" width="34" height="34">
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: 'var(--energy-solar-wash)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Sun size={18} color="var(--energy-solar)" />
                </div>
              </foreignObject>
              <text x="62" y="32" fill="var(--ink-secondary)" fontSize="11.5" fontWeight="600">
                SOLAR PV
              </text>
              <text x="62" y="59" fill="var(--ink-primary)" fontSize="24" fontWeight="700" className="tabular">
                {pvParts.value}
                <tspan fontSize="12.5" fill="var(--ink-muted)" dx="4">
                  {pvParts.unit}
                </tspan>
              </text>
              <text
                x="62"
                y="79"
                fill={pvActive ? 'var(--energy-solar-ink)' : 'var(--ink-muted)'}
                fontSize="11"
                fontWeight="500"
              >
                {pvResidual ? 'Residual DC' : powerFlow.pvStatus}
              </text>
            </g>

            {/* BOTTOM-LEFT: UTILITY GRID */}
            <g
              className="topo-node"
              transform="translate(10, 198)"
              role="button"
              tabIndex={0}
              aria-label={`Inspect Utility Grid: ${fmtPower(powerFlow.gridKw)}`}
              onClick={() => setSelected('grid')}
              onKeyDown={handleKeyNode('grid')}
            >
              <rect
                width="200"
                height="96"
                rx="14"
                fill="var(--bg-elevated)"
                stroke={
                  selected === 'grid'
                    ? gridExporting
                      ? 'var(--energy-export)'
                      : 'var(--energy-import)'
                    : gridActive
                      ? gridExporting
                        ? 'var(--energy-export-border)'
                        : 'var(--energy-import-border)'
                      : 'var(--border-subtle)'
                }
                strokeWidth={selected === 'grid' ? 2 : 1.25}
              />
              <foreignObject x="16" y="18" width="34" height="34">
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: gridExporting ? 'var(--energy-export-wash)' : 'var(--bg-recessed)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <UtilityPole
                    size={18}
                    color={
                      gridActive
                        ? gridExporting
                          ? 'var(--energy-export)'
                          : 'var(--energy-import)'
                        : 'var(--ink-muted)'
                    }
                  />
                </div>
              </foreignObject>
              <text x="62" y="32" fill="var(--ink-secondary)" fontSize="11.5" fontWeight="600">
                UTILITY GRID
              </text>
              <text x="62" y="59" fill="var(--ink-primary)" fontSize="24" fontWeight="700" className="tabular">
                {gridParts.value}
                <tspan fontSize="12.5" fill="var(--ink-muted)" dx="4">
                  {gridParts.unit}
                </tspan>
              </text>
              <text
                x="62"
                y="79"
                fill={
                  isOffGrid
                    ? 'var(--state-warn-ink)'
                    : gridActive
                      ? gridExporting
                        ? 'var(--energy-export-ink)'
                        : 'var(--energy-import-ink)'
                      : 'var(--ink-muted)'
                }
                fontSize="11"
                fontWeight="500"
              >
                {isOffGrid ? 'Mains Offline' : powerFlow.gridStatus}
              </text>
            </g>

            {/* TOP-RIGHT: HOME / EPS LOAD */}
            <g
              className="topo-node"
              transform="translate(490, 26)"
              role="button"
              tabIndex={0}
              aria-label={`Inspect Home Load: ${fmtPower(powerFlow.loadKw)}`}
              onClick={() => setSelected('load')}
              onKeyDown={handleKeyNode('load')}
            >
              <rect
                width="200"
                height="96"
                rx="14"
                fill="var(--bg-elevated)"
                stroke={
                  selected === 'load'
                    ? 'var(--energy-load)'
                    : loadActive
                      ? 'var(--energy-load-border)'
                      : 'var(--border-subtle)'
                }
                strokeWidth={selected === 'load' ? 2 : 1.25}
              />
              <foreignObject x="16" y="18" width="34" height="34">
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: 'var(--energy-load-wash)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Home size={18} color="var(--energy-load)" />
                </div>
              </foreignObject>
              <text x="62" y="32" fill="var(--ink-secondary)" fontSize="11.5" fontWeight="600">
                {isOffGrid ? 'EPS LOAD' : 'HOME LOAD'}
              </text>
              <text x="62" y="59" fill="var(--ink-primary)" fontSize="24" fontWeight="700" className="tabular">
                {loadShowVa ? eps.apparentPowerVa : loadParts.value}
                <tspan fontSize="12.5" fill="var(--ink-muted)" dx="4">
                  {loadShowVa ? 'VA' : loadParts.unit}
                </tspan>
              </text>
              <text
                x="62"
                y="79"
                fill={loadActive ? 'var(--energy-load-ink)' : 'var(--ink-muted)'}
                fontSize="11"
                fontWeight="500"
              >
                {eps.voltageV ? `${fmtNum(eps.voltageV, 0)} V · ${powerFlow.loadStatus}` : powerFlow.loadStatus}
              </text>
            </g>

            {/* BOTTOM-RIGHT: BATTERY ESS */}
            <g
              className="topo-node"
              transform="translate(490, 198)"
              role="button"
              tabIndex={0}
              aria-label={`Inspect Battery: ${Math.round(soc)}% SoC, ${fmtPower(powerFlow.batteryKw)}`}
              onClick={() => setSelected('battery')}
              onKeyDown={handleKeyNode('battery')}
            >
              <rect
                width="200"
                height="96"
                rx="14"
                fill="var(--bg-elevated)"
                stroke={
                  selected === 'battery'
                    ? 'var(--energy-battery)'
                    : batActive
                      ? 'var(--energy-battery-border)'
                      : 'var(--border-subtle)'
                }
                strokeWidth={selected === 'battery' ? 2 : 1.25}
              />
              <g transform="translate(38, 48)">
                <circle r={ringR} fill="none" stroke="var(--bg-recessed)" strokeWidth="5" />
                {powerFlow.batterySoc !== null && (
                  <circle
                    r={ringR}
                    fill="none"
                    stroke={
                      soc <= activeCutoff + 3
                        ? 'var(--state-danger)'
                        : soc <= activeCutoff + 10
                          ? 'var(--state-warn)'
                          : 'var(--energy-battery)'
                    }
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={ringC}
                    strokeDashoffset={ringOffset}
                    transform="rotate(-90)"
                  />
                )}
                <text
                  textAnchor="middle"
                  y="4"
                  fill="var(--ink-primary)"
                  fontSize="11.5"
                  fontWeight="700"
                  className="tabular"
                >
                  {powerFlow.batterySoc !== null ? `${Math.round(soc)}%` : '—'}
                </text>
              </g>
              <text x="74" y="32" fill="var(--ink-secondary)" fontSize="11.5" fontWeight="600">
                BATTERY ESS
              </text>
              <text x="74" y="59" fill="var(--ink-primary)" fontSize="22" fontWeight="700" className="tabular">
                {batParts.value}
                <tspan fontSize="12" fill="var(--ink-muted)" dx="3">
                  {batParts.unit}
                </tspan>
              </text>
              <text
                x="74"
                y="79"
                fill={batActive ? 'var(--energy-battery-ink)' : 'var(--ink-muted)'}
                fontSize="11"
                fontWeight="500"
              >
                {powerFlow.batteryStatus}
                {battery.voltageV ? ` · ${fmtNum(battery.voltageV, 1)}V` : ''}
              </text>
            </g>
          </svg>
        </div>

        {/* ADJACENT INLINE NODE INSPECTOR */}
        <div className="inspector-strip" aria-live="polite">
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
              <span className="kv-dot" style={{ background: inspector.dotColor }} />
              {inspector.title}
            </div>
            <div className="panel__sub" style={{ marginTop: 2 }}>{inspector.subtitle}</div>
          </div>
          <div className="inspector-metrics">
            {inspector.metrics.map((m) => (
              <div key={m.label} className="inspector-metric">
                <span className="inspector-metric__label">{m.label}</span>
                <span className="inspector-metric__val">{m.val}</span>
              </div>
            ))}
          </div>
        </div>
      </SpotlightSurface>

      {/* RIGHT: UNIFIED TODAY'S ENERGY LEDGER */}
      {!embedded && (
      <section className="panel" aria-label="Today's Energy Summary" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="panel__head" style={{ marginBottom: 0 }}>
          <div>
            <h2 className="panel__title">Today&apos;s Energy</h2>
            <p className="panel__sub">
              {energyTotals.monthKwh !== null && energyTotals.monthKwh > 0
                ? `Month: ${fmtNum(energyTotals.monthKwh, 1)} kWh`
                : 'Daily balance & source mix'}
            </p>
          </div>
          <span className="tag tabular">
            <BatteryCharging size={12} />
            {powerFlow.batterySoc !== null ? `${Math.round(soc)}% SoC` : 'ESS'}
          </span>
        </div>

        {/* Proportional Energy Mix Bar */}
        {mixTotal > 0 && (
          <div>
            <div className="mix-bar" role="img" aria-label="Today's energy source breakdown">
              {pvPct > 0 && (
                <div
                  className="mix-bar__seg"
                  style={{ width: `${pvPct}%`, background: 'var(--energy-solar)' }}
                  title={`Solar PV: ${fmtNum(pvKwh, 2)} kWh`}
                />
              )}
              {batPct > 0 && (
                <div
                  className="mix-bar__seg"
                  style={{ width: `${batPct}%`, background: 'var(--energy-battery)' }}
                  title={`Battery Discharged: ${fmtNum(batDisKwh, 2)} kWh`}
                />
              )}
              {impPct > 0 && (
                <div
                  className="mix-bar__seg"
                  style={{ width: `${impPct}%`, background: 'var(--energy-import)' }}
                  title={`Grid Import: ${fmtNum(impKwh, 2)} kWh`}
                />
              )}
            </div>
            <div style={{ display: 'flex', gap: 12, marginTop: 8, fontSize: 11.5, color: 'var(--ink-muted)', flexWrap: 'wrap' }}>
              <span>PV {Math.round(pvPct)}%</span>
              <span>Battery {Math.round(batPct)}%</span>
              <span>Grid {Math.round(impPct)}%</span>
            </div>
          </div>
        )}

        <div className="kv-list" style={{ flex: 1 }}>
          <div className="kv-row">
            <span className="kv-label">
              <span className="kv-dot" style={{ background: 'var(--energy-solar)' }} />
              PV Yield Today
            </span>
            <span className="kv-value kv-value--lg">
              {fmtNum(energyToday.pvYieldKwh, 2)}
              <span className="kv-unit">kWh</span>
            </span>
          </div>

          <div className="kv-row">
            <span className="kv-label">
              <span className="kv-dot" style={{ background: 'var(--energy-load)' }} />
              Home Consumption
            </span>
            <span className="kv-value kv-value--lg">
              {fmtNum(energyToday.loadConsumptionKwh, 2)}
              <span className="kv-unit">kWh</span>
            </span>
          </div>

          <div className="kv-row">
            <span className="kv-label">
              <span className="kv-dot" style={{ background: 'var(--energy-import)' }} />
              Grid Import
            </span>
            <span className="kv-value">
              {fmtNum(energyToday.gridImportKwh, 2)}
              <span className="kv-unit">kWh</span>
            </span>
          </div>

          <div className="kv-row">
            <span className="kv-label">
              <span className="kv-dot" style={{ background: 'var(--energy-export)' }} />
              Grid Feed-in
            </span>
            <span className="kv-value">
              {fmtNum(energyToday.gridExportKwh, 2)}
              <span className="kv-unit">kWh</span>
            </span>
          </div>

          <div className="kv-row">
            <span className="kv-label">
              <span className="kv-dot" style={{ background: 'var(--energy-battery)' }} />
              Battery (In / Out)
            </span>
            <span className="kv-value">
              ↑{fmtNum(energyToday.batteryChargeKwh, 1)} / ↓{fmtNum(energyToday.batteryDischargeKwh, 1)}
              <span className="kv-unit">kWh</span>
            </span>
          </div>

          {(energyToday.selfSufficiencyPct !== null || energyToday.selfConsumptionPct !== null) && (
            <div className="kv-row">
              <span className="kv-label">Self-Sufficiency / Use</span>
              <span className="kv-value">
                {energyToday.selfSufficiencyPct !== null ? `${energyToday.selfSufficiencyPct}%` : '—'}
                <span style={{ color: 'var(--ink-muted)', margin: '0 4px' }}>/</span>
                {energyToday.selfConsumptionPct !== null ? `${energyToday.selfConsumptionPct}%` : '—'}
              </span>
            </div>
          )}
        </div>

        {activeAlarms.length > 0 && (
          <button
            type="button"
            className="notice-banner notice-banner--warn"
            style={{ width: '100%', cursor: 'pointer', textAlign: 'left' }}
            onClick={onJumpToAlarms}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <AlertTriangle size={15} style={{ flex: 'none' }} />
              <span style={{ fontWeight: 500 }}>
                {activeAlarms.length} active alert{activeAlarms.length > 1 ? 's' : ''}:{' '}
                {activeAlarms[0].name}
              </span>
            </span>
            <ChevronRight size={15} style={{ flex: 'none' }} />
          </button>
        )}
      </section>
      )}
    </div>
  );
}
