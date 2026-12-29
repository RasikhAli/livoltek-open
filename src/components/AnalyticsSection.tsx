import { useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CalendarDays } from 'lucide-react';
import type { DashboardSnapshot } from '../../server/types';
import { fmtNum } from '../lib/format';

interface AnalyticsSectionProps {
  snapshot: DashboardSnapshot;
}

interface TooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    dataKey?: string;
  }>;
}

function PowerTimelineTooltip({ active, label, payload }: TooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">{label}</div>
      {payload.map((entry) => {
        const isSoc = entry.dataKey === 'socPct';
        const val = typeof entry.value === 'number' ? entry.value : 0;
        let text = entry.name || '';
        if (entry.dataKey === 'gridKw') text = val < 0 ? 'Grid Feed-in' : 'Grid Import';
        if (entry.dataKey === 'batteryKw') text = val >= 0 ? 'Battery Charge' : 'Battery Discharge';
        return (
          <div key={String(entry.dataKey)} className="chart-tooltip__row">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-secondary)' }}>
              <span className="kv-dot" style={{ background: entry.color }} />
              {text}
            </span>
            <span style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
              {isSoc ? `${val.toFixed(0)}%` : `${Math.abs(val).toFixed(2)} kW`}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function HistoryTooltip({ active, label, payload }: TooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">{label}</div>
      {payload.map((entry) => (
        <div key={String(entry.dataKey)} className="chart-tooltip__row">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-secondary)' }}>
            <span className="kv-dot" style={{ background: entry.color, borderRadius: 2 }} />
            {entry.name}
          </span>
          <span style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
            {typeof entry.value === 'number' ? `${entry.value.toFixed(1)} kWh` : '—'}
          </span>
        </div>
      ))}
    </div>
  );
}

export function AnalyticsSection({ snapshot }: AnalyticsSectionProps) {
  const [showPv, setShowPv] = useState(true);
  const [showLoad, setShowLoad] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showBattery, setShowBattery] = useState(true);
  const [showSoc, setShowSoc] = useState(false);

  const { powerCurve, dailyHistory, energyToday } = snapshot;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      {/* TODAY'S POWER TIMELINE */}
      <section className="panel" aria-label="Today's Power Curve">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Today&apos;s Power Curve</h2>
            <p className="panel__sub">
              5-minute live profile · Grid above 0 = import, below 0 = feed-in export
            </p>
          </div>
          <div className="toggle-row">
            <button
              type="button"
              className={`toggle-btn ${showPv ? 'is-active' : ''}`}
              aria-pressed={showPv}
              onClick={() => setShowPv((v) => !v)}
            >
              <span className="kv-dot" style={{ background: 'var(--energy-solar)' }} />
              PV
            </button>
            <button
              type="button"
              className={`toggle-btn ${showLoad ? 'is-active' : ''}`}
              aria-pressed={showLoad}
              onClick={() => setShowLoad((v) => !v)}
            >
              <span className="kv-dot" style={{ background: 'var(--energy-load)' }} />
              Load
            </button>
            <button
              type="button"
              className={`toggle-btn ${showGrid ? 'is-active' : ''}`}
              aria-pressed={showGrid}
              onClick={() => setShowGrid((v) => !v)}
            >
              <span className="kv-dot" style={{ background: 'var(--energy-export)' }} />
              Grid
            </button>
            <button
              type="button"
              className={`toggle-btn ${showBattery ? 'is-active' : ''}`}
              aria-pressed={showBattery}
              onClick={() => setShowBattery((v) => !v)}
            >
              <span className="kv-dot" style={{ background: 'var(--energy-battery)' }} />
              Battery
            </button>
            <button
              type="button"
              className={`toggle-btn ${showSoc ? 'is-active' : ''}`}
              aria-pressed={showSoc}
              onClick={() => setShowSoc((v) => !v)}
            >
              <span className="kv-dot" style={{ background: 'var(--energy-soc)' }} />
              SoC %
            </button>
          </div>
        </div>

        {powerCurve.length < 2 ? (
          <div className="empty-state">
            <p style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
              Collecting live readings — the curve appears automatically as data points arrive.
            </p>
          </div>
        ) : (
          <div style={{ width: '100%', height: 290 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={powerCurve} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <defs>
                  <linearGradient id="pvAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--energy-solar)" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="var(--energy-solar)" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="gridAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--energy-export)" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="var(--energy-export)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--border-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="timeLabel"
                  stroke="var(--ink-muted)"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={28}
                />
                <YAxis
                  yAxisId="kw"
                  stroke="var(--ink-muted)"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                />
                {showSoc && (
                  <YAxis
                    yAxisId="soc"
                    orientation="right"
                    domain={[0, 100]}
                    stroke="var(--energy-soc)"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `${v}%`}
                  />
                )}
                <ReferenceLine yAxisId="kw" y={0} stroke="var(--border-strong)" />
                <Tooltip content={<PowerTimelineTooltip />} />
                {showPv && (
                  <Area
                    yAxisId="kw"
                    type="monotone"
                    dataKey="pvKw"
                    name="Solar PV"
                    stroke="var(--energy-solar)"
                    strokeWidth={2.2}
                    fill="url(#pvAreaGrad)"
                    dot={false}
                    isAnimationActive={false}
                  />
                )}
                {showLoad && (
                  <Line
                    yAxisId="kw"
                    type="monotone"
                    dataKey="loadKw"
                    name="Home Load"
                    stroke="var(--energy-load)"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                )}
                {showGrid && (
                  <Area
                    yAxisId="kw"
                    type="monotone"
                    dataKey="gridKw"
                    name="Grid"
                    stroke="var(--energy-export)"
                    strokeWidth={1.6}
                    fill="url(#gridAreaGrad)"
                    dot={false}
                    isAnimationActive={false}
                  />
                )}
                {showBattery && (
                  <Line
                    yAxisId="kw"
                    type="monotone"
                    dataKey="batteryKw"
                    name="Battery"
                    stroke="var(--energy-battery)"
                    strokeWidth={1.6}
                    strokeDasharray="4 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                )}
                {showSoc && (
                  <Line
                    yAxisId="soc"
                    type="monotone"
                    dataKey="socPct"
                    name="Battery SoC"
                    stroke="var(--energy-soc)"
                    strokeWidth={1.8}
                    dot={false}
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* MULTI-DAY ENERGY HISTORY (with clean single-day state!) */}
      <section className="panel" aria-label="Daily Energy History">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Daily Energy History</h2>
            <p className="panel__sub">
              {dailyHistory.length >= 2
                ? 'Comparing PV yield, feed-in export, and grid import'
                : 'Multi-day bars fill in automatically as each day completes'}
            </p>
          </div>
          <span className="tag">
            <CalendarDays size={12} />
            {dailyHistory.length} day{dailyHistory.length === 1 ? '' : 's'} tracked
          </span>
        </div>

        {dailyHistory.length >= 2 ? (
          <div style={{ width: '100%', height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyHistory} margin={{ top: 8, right: 8, left: -14, bottom: 0 }} barGap={3}>
                <CartesianGrid stroke="var(--border-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="var(--ink-muted)"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  stroke="var(--ink-muted)"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip content={<HistoryTooltip />} cursor={{ fill: 'var(--border-grid)' }} />
                <Bar
                  dataKey="pvYieldKwh"
                  name="PV Yield"
                  fill="var(--energy-solar)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={22}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="gridExportKwh"
                  name="Feed-in"
                  fill="var(--energy-export)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={22}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="gridImportKwh"
                  name="Import"
                  fill="var(--energy-import)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={22}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="two-col-grid">
            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">
                  <span className="kv-dot" style={{ background: 'var(--energy-solar)' }} />
                  PV Generated Today
                </span>
                <span className="kv-value">
                  {fmtNum(energyToday.pvYieldKwh, 2)} <span className="kv-unit">kWh</span>
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">
                  <span className="kv-dot" style={{ background: 'var(--energy-load)' }} />
                  Load Consumed Today
                </span>
                <span className="kv-value">
                  {fmtNum(energyToday.loadConsumptionKwh, 2)} <span className="kv-unit">kWh</span>
                </span>
              </div>
            </div>
            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">
                  <span className="kv-dot" style={{ background: 'var(--energy-import)' }} />
                  Grid Imported Today
                </span>
                <span className="kv-value">
                  {fmtNum(energyToday.gridImportKwh, 2)} <span className="kv-unit">kWh</span>
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">
                  <span className="kv-dot" style={{ background: 'var(--energy-export)' }} />
                  Grid Exported Today
                </span>
                <span className="kv-value">
                  {fmtNum(energyToday.gridExportKwh, 2)} <span className="kv-unit">kWh</span>
                </span>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
