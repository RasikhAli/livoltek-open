import { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CalendarDays,
  CloudSun,
  FileText,
  Flame,
  Gauge,
  GitBranch,
  Info,
  MoonStar,
  Target,
  ZapOff,
} from 'lucide-react';
import type { DashboardSnapshot, PublicConfig } from '../../server/types';
import {
  analyzeLoadSheddingPatterns,
  forecastNext24hSolar,
  predictOvernightSurvival,
} from '../analytics/predictors';
import { buildEnergySankey } from '../analytics/sankey';
import { fmtDuration, fmtNum } from '../lib/format';
import { MonthlyReportModal } from './MonthlyReportModal';

interface AnalyticsViewProps {
  snapshot: DashboardSnapshot;
  config: PublicConfig | null;
  onOpenCost?: () => void;
  onOpenSettingsTab?: (tab: 'connection' | 'hardware' | 'alerts') => void;
}

const NODE_META: Record<string, { label: string; color: string }> = {
  solar: { label: 'Solar PV', color: 'var(--energy-solar)' },
  battery_in: { label: 'Battery Out', color: 'var(--energy-battery)' },
  grid_in: { label: 'Grid Import', color: 'var(--energy-import)' },
  load: { label: 'Home Load', color: 'var(--energy-load)' },
  battery_out: { label: 'Battery In', color: 'var(--energy-battery)' },
  grid_out: { label: 'Grid Feed-in', color: 'var(--energy-export)' },
  losses: { label: 'Unallocated / Loss', color: 'var(--ink-muted)' },
};

export function AnalyticsView({ snapshot, config, onOpenCost, onOpenSettingsTab }: AnalyticsViewProps) {
  const { energyToday, dailyHistory, powerCurve } = snapshot;
  const outages = snapshot.outages ?? [];
  const storage = snapshot.storage;
  const sankey = buildEnergySankey(energyToday);
  const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
  const [sankeyUnit, setSankeyUnit] = useState<'kwh' | 'pct'>('kwh');
  const [reportOpen, setReportOpen] = useState(false);
  const [heatmapDays, setHeatmapDays] = useState<30 | 90 | 365>(
    dailyHistory.length >= 45 ? 365 : dailyHistory.length >= 14 ? 90 : 30
  );

  const survival = predictOvernightSurvival(snapshot, config);
  const outagePattern = analyzeLoadSheddingPatterns(outages);
  const forecast = forecastNext24hSolar(snapshot.weather, config?.solarArray?.installedKwp);

  // Build real calendar heatmap cells (honestly blank when no record exists for a day)
  const dailyMap = new Map(dailyHistory.map((d) => [d.date, d.pvYieldKwh ?? 0]));
  const maxDailyPv = Math.max(1, ...dailyHistory.map((d) => d.pvYieldKwh ?? 0));
  const yearCells: Array<{ date: string; kwh: number | null; level: number }> = [];
  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);
  for (let i = heatmapDays - 1; i >= 0; i--) {
    const dt = new Date(todayMidnight.getTime() - i * 86_400_000);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const kwh = dailyMap.has(key) ? (dailyMap.get(key) ?? 0) : null;
    const level =
      kwh === null ? 0 : kwh <= 0.05 ? 1 : Math.min(4, 1 + Math.ceil((kwh / maxDailyPv) * 3));
    yearCells.push({ date: key, kwh, level });
  }
  const hasAnyExport = dailyHistory.some((d) => (d.gridExportKwh ?? 0) > 0.01);

  // 24-hour intensity heatmap from real powerCurve samples
  const hourBuckets = Array.from({ length: 24 }, (_, h) => ({ hour: h, pvSum: 0, loadSum: 0, count: 0 }));
  for (const pt of powerCurve) {
    const h = Number(pt.timeLabel.slice(0, 2));
    if (h >= 0 && h < 24) {
      hourBuckets[h].pvSum += pt.pvKw;
      hourBuckets[h].loadSum += pt.loadKw;
      hourBuckets[h].count += 1;
    }
  }
  const hourly = hourBuckets.map((b) => ({
    hour: b.hour,
    avgLoad: b.count > 0 ? b.loadSum / b.count : null,
    avgPv: b.count > 0 ? b.pvSum / b.count : null,
  }));
  const maxLoad = Math.max(0.5, ...hourly.map((h) => h.avgLoad ?? 0));

  const goalKwh = config?.tariff?.dailySolarGoalKwh;
  const goalPct =
    goalKwh && goalKwh > 0 && energyToday.pvYieldKwh !== null
      ? Math.min(100, Math.round((energyToday.pvYieldKwh / goalKwh) * 100))
      : null;

  const selfSuff = energyToday.selfSufficiencyPct;
  const selfCons = energyToday.selfConsumptionPct;

  const avgLoadKw =
    powerCurve.length > 0
      ? powerCurve.reduce((s, p) => s + p.loadKw, 0) / powerCurve.length
      : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      {/* TOP ACTION BAR + KPI STRIP */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 'var(--text-lg)', fontWeight: 700 }}>Energy Analytics &amp; Insights</h2>
          <p className="panel__sub">Real telemetry analysis, forecasts, load-shedding patterns &amp; printable reports</p>
        </div>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => setReportOpen(true)}>
          <FileText size={14} /> Monthly PDF Report
        </button>
      </div>

      <div className="kpi-grid-4">
        <div className="stat-card">
          <span className="panel__sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Gauge size={13} /> Self-Sufficiency
          </span>
          <div className="stat-card__val">{selfSuff !== null ? `${selfSuff}%` : '—'}</div>
          <span className="field-hint">Share of demand covered without grid import</span>
        </div>

        <div className="stat-card">
          <span className="panel__sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Gauge size={13} /> Solar Self-Consumption
          </span>
          <div className="stat-card__val">{selfCons !== null ? `${selfCons}%` : '—'}</div>
          <span className="field-hint">Generated PV kept on-site vs exported</span>
        </div>

        <div className="stat-card">
          <span className="panel__sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Flame size={13} /> Peak / Avg Load
          </span>
          <div className="stat-card__val">
            {powerCurve.length > 0
              ? `${Math.max(...powerCurve.map((p) => p.loadKw)).toFixed(2)} kW`
              : '—'}
          </div>
          <span className="field-hint">
            {avgLoadKw !== null ? `Average today: ${avgLoadKw.toFixed(2)} kW` : 'No samples yet'}
          </span>
        </div>

        <div className="stat-card">
          <span className="panel__sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Target size={13} /> Daily Solar Goal
          </span>
          <div className="stat-card__val">{goalPct !== null ? `${goalPct}%` : 'Not set'}</div>
          <span className="field-hint">
            {goalKwh ? `${fmtNum(energyToday.pvYieldKwh, 2)} / ${goalKwh} kWh` : 'Set target in Cost tab'}
          </span>
          {onOpenCost && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              style={{ marginTop: 8, alignSelf: 'flex-start' }}
              onClick={onOpenCost}
            >
              Cost &amp; Tariffs
            </button>
          )}
        </div>
      </div>

      {/* INTERACTIVE ENERGY DISTRIBUTION SANKEY */}
      <section className="panel" aria-label="Energy Distribution Flow">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              <GitBranch size={16} color="var(--accent)" />
              Today&apos;s Energy Distribution (Sankey)
            </h2>
            <p className="panel__sub">
              Daily-total allocation — hover any pathway to highlight. Links derived algebraically are marked <strong>Inferred</strong>.
            </p>
          </div>
          <div className="toggle-row">
            <button
              type="button"
              className={`toggle-btn ${sankeyUnit === 'kwh' ? 'is-active' : ''}`}
              onClick={() => setSankeyUnit('kwh')}
            >
              kWh
            </button>
            <button
              type="button"
              className={`toggle-btn ${sankeyUnit === 'pct' ? 'is-active' : ''}`}
              onClick={() => setSankeyUnit('pct')}
            >
              %
            </button>
            <span className="tag">Inferred</span>
          </div>
        </div>

        {!sankey.hasData ? (
          <div className="empty-state">Not enough daily energy data yet to render distribution pathways.</div>
        ) : (() => {
          const showLosses =
            sankey.unallocatedKwh >= 0.05 || sankey.links.some((l) => l.to === 'losses');
          const rightNodes: Array<'load' | 'battery_out' | 'grid_out' | 'losses'> = showLosses
            ? ['load', 'battery_out', 'grid_out', 'losses']
            : ['load', 'battery_out', 'grid_out'];
          const dstYMap: Record<string, number> = showLosses
            ? { load: 36, battery_out: 100, grid_out: 164, losses: 228 }
            : { load: 46, battery_out: 120, grid_out: 194, losses: 228 };
          const svgHeight = showLosses ? 268 : 240;

          return (
          <div className="two-col-grid" style={{ alignItems: 'center' }}>
            <div style={{ width: '100%' }}>
              <svg viewBox={`0 0 540 ${svgHeight}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Energy source to sink Sankey diagram">
                {sankey.links.map((link) => {
                  const srcYMap: Record<string, number> = { solar: 46, battery_in: 120, grid_in: 194 };
                  const y1 = srcYMap[link.from];
                  const y2 = dstYMap[link.to];
                  const maxK = Math.max(0.5, ...sankey.links.map((l) => l.kwh));
                  const strokeW = Math.max(5, (link.kwh / maxK) * 30);
                  const dimmed = hoveredLinkId !== null && hoveredLinkId !== link.id;
                  const hi = hoveredLinkId === link.id;
                  return (
                    <path
                      key={link.id}
                      className={`sankey-path ${dimmed ? 'is-dimmed' : ''} ${hi ? 'is-highlighted' : ''}`}
                      d={`M 130 ${y1} C 260 ${y1}, 280 ${y2}, 402 ${y2}`}
                      fill="none"
                      stroke={link.colorVar}
                      strokeOpacity={0.6}
                      strokeWidth={strokeW}
                      onMouseEnter={() => setHoveredLinkId(link.id)}
                      onMouseLeave={() => setHoveredLinkId(null)}
                    >
                      <title>{`${NODE_META[link.from].label} → ${NODE_META[link.to].label}: ${link.kwh.toFixed(2)} kWh (${link.basis})`}</title>
                    </path>
                  );
                })}

                {(['solar', 'battery_in', 'grid_in'] as const).map((id) => {
                  const y = id === 'solar' ? 46 : id === 'battery_in' ? 120 : 194;
                  return (
                    <g key={id} transform={`translate(10, ${y - 20})`}>
                      <rect width="120" height="40" rx="8" fill="var(--bg-elevated)" stroke="var(--border-strong)" />
                      <circle cx="16" cy="20" r="4.5" fill={NODE_META[id].color} />
                      <text x="28" y="24" fill="var(--ink-primary)" fontSize="12" fontWeight="600">
                        {NODE_META[id].label}
                      </text>
                    </g>
                  );
                })}

                {rightNodes.map((id) => {
                  const y = dstYMap[id];
                  return (
                    <g key={id} transform={`translate(402, ${y - 20})`}>
                      <rect width="128" height="40" rx="8" fill="var(--bg-elevated)" stroke="var(--border-strong)" />
                      <circle cx="15" cy="20" r="4.5" fill={NODE_META[id].color} />
                      <text x="26" y="24" fill="var(--ink-primary)" fontSize={id === 'losses' ? '10.5' : '12'} fontWeight="600">
                        {NODE_META[id].label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="kv-list">
              {sankey.links.map((link) => {
                const pct = sankey.totalSourceKwh > 0 ? Math.round((link.kwh / sankey.totalSourceKwh) * 100) : 0;
                return (
                  <div
                    key={link.id}
                    className="kv-row"
                    style={{
                      opacity: hoveredLinkId && hoveredLinkId !== link.id ? 0.45 : 1,
                      cursor: 'pointer',
                    }}
                    onMouseEnter={() => setHoveredLinkId(link.id)}
                    onMouseLeave={() => setHoveredLinkId(null)}
                  >
                    <span className="kv-label">
                      <span className="kv-dot" style={{ background: link.colorVar }} />
                      {NODE_META[link.from].label} → {NODE_META[link.to].label}
                      <span className="tag tag--compact">{link.basis}</span>
                    </span>
                    <span className="kv-value">
                      {sankeyUnit === 'kwh' ? (
                        <>
                          {link.kwh.toFixed(2)}
                          <span className="kv-unit">kWh</span>
                        </>
                      ) : (
                        <>{pct}%</>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
          );
        })()}
      </section>

      {/* HOURLY DEMAND HEATMAP */}
      <section className="panel" aria-label="Hourly Consumption Heatmap">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Hourly Load Intensity (Today · kW)</h2>
            <p className="panel__sub">Average household draw in kW per hour from real 5-minute samples</p>
          </div>
        </div>

        <div className="heatmap-grid">
          {hourly.map((h) => {
            const ratio = h.avgLoad !== null ? Math.min(1, h.avgLoad / maxLoad) : 0;
            const hasData = h.avgLoad !== null;
            return (
              <div
                key={h.hour}
                className="heatmap-cell"
                style={{
                  background: hasData
                    ? `color-mix(in srgb, var(--energy-load) ${Math.round(14 + ratio * 64)}%, var(--bg-recessed))`
                    : 'var(--bg-recessed)',
                  color: hasData && ratio > 0.5 ? 'var(--ink-primary)' : 'var(--ink-muted)',
                }}
                title={
                  hasData
                    ? `${String(h.hour).padStart(2, '0')}:00 — Avg Load ${h.avgLoad!.toFixed(2)} kW, Avg PV ${(h.avgPv ?? 0).toFixed(2)} kW`
                    : `${String(h.hour).padStart(2, '0')}:00 — No data recorded`
                }
              >
                <div style={{ fontWeight: 600 }}>{String(h.hour).padStart(2, '0')}h</div>
                <div style={{ marginTop: 2 }}>{hasData ? `${h.avgLoad!.toFixed(1)}` : '—'}</div>
              </div>
            );
          })}
        </div>
      </section>

      {/* DAILY ENERGY BALANCE (HONEST COVERAGE NOTICE FOR SINGLE-DAY DATA) */}
      <section className="panel" aria-label="Multi-Day Comparison">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Daily Energy Balance &amp; Coverage</h2>
            <p className="panel__sub">
              {dailyHistory.length} real day{dailyHistory.length === 1 ? '' : 's'} currently stored locally
              {storage ? ` · ${storage.backend.toUpperCase()} (${storage.sampleCount.toLocaleString()} samples, ${storage.retentionDays}d retention)` : ''}
            </p>
          </div>
        </div>

        {dailyHistory.length <= 1 && (
          <div className="notice-banner" style={{ marginBottom: 14 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Info size={14} />
              Only {dailyHistory.length} day of real historical data is available from Livoltek so far. Multi-day comparisons populate automatically as more days are recorded — no synthetic history is ever added.
            </span>
          </div>
        )}

        {dailyHistory.length === 0 ? (
          <div className="empty-state">No daily history recorded yet.</div>
        ) : (
          <div style={{ width: '100%', height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyHistory} margin={{ top: 8, right: 8, left: -14, bottom: 0 }} barGap={10} barCategoryGap="30%">
                <CartesianGrid stroke="var(--border-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" stroke="var(--ink-muted)" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis stroke="var(--ink-muted)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}`} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-strong)',
                    borderRadius: 10,
                    fontSize: 12,
                    color: 'var(--ink-primary)',
                    boxShadow: 'var(--shadow-modal)',
                  }}
                  cursor={{ fill: 'var(--border-grid)' }}
                />
                <Bar dataKey="pvYieldKwh" name="PV Yield (kWh)" fill="var(--energy-solar)" radius={[5, 5, 0, 0]} maxBarSize={44} isAnimationActive={false} />
                {hasAnyExport && (
                  <Bar dataKey="gridExportKwh" name="Feed-in (kWh)" fill="var(--energy-export)" radius={[5, 5, 0, 0]} maxBarSize={44} isAnimationActive={false} />
                )}
                <Bar dataKey="gridImportKwh" name="Import (kWh)" fill="var(--energy-import)" radius={[5, 5, 0, 0]} maxBarSize={44} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* OVERNIGHT SURVIVAL + LOAD-SHEDDING INTELLIGENCE */}
      <div className="two-col-grid">
        <section className="panel" aria-label="Overnight Battery Survival Predictor">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">
                <MoonStar size={16} color="var(--energy-battery)" />
                Overnight Battery Survival
              </h2>
              <p className="panel__sub">Estimated runtime to {survival.cutoffPct}% off-grid cutoff vs sunrise (~{survival.sunriseLabel})</p>
            </div>
            <span
              className={`tag ${
                !survival.configured || survival.survives === null
                  ? ''
                  : survival.survives
                    ? 'tag--ok'
                    : 'tag--danger'
              }`}
            >
              {!survival.configured
                ? 'Needs kWh'
                : survival.survives === null
                  ? 'Pending'
                  : survival.survives
                    ? 'Survives'
                    : 'Shortfall'}
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
            {survival.summary}
          </p>
          {!survival.configured && onOpenSettingsTab && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              style={{ marginTop: 10 }}
              onClick={() => onOpenSettingsTab('hardware')}
            >
              Set Battery Capacity →
            </button>
          )}
          {survival.configured && (
            <div className="kv-list" style={{ marginTop: 12 }}>
              <div className="kv-row">
                <span className="kv-label">Usable Above {survival.cutoffPct}% Cutoff</span>
                <span className="kv-value tabular">{survival.usableKwhRemaining ?? '—'} kWh</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Avg Overnight / Recent Load</span>
                <span className="kv-value tabular">{survival.avgNightLoadKw !== null ? `${survival.avgNightLoadKw} kW` : '—'}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Hours Until Sunrise</span>
                <span className="kv-value tabular">{survival.hoursUntilSunrise} h</span>
              </div>
            </div>
          )}
        </section>

        <section className="panel" aria-label="Load-Shedding Pattern Analysis">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">
                <ZapOff size={16} color={outagePattern.upcomingRisk ? 'var(--state-danger)' : 'var(--state-warn)'} />
                Load-Shedding Pattern Tracker
              </h2>
              <p className="panel__sub">Learned strictly from real logged outages in SQLite</p>
            </div>
            <span className={`tag ${outagePattern.upcomingRisk ? 'tag--danger' : ''}`}>
              {outagePattern.upcomingRisk ? 'Window Soon' : `${outagePattern.totalOutages} Logged`}
            </span>
          </div>
          <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
            {outagePattern.summary}
          </p>
          {outagePattern.hasPattern && (
            <div className="kv-list" style={{ marginTop: 12 }}>
              <div className="kv-row">
                <span className="kv-label">Frequent Start Hours</span>
                <span className="kv-value tabular">{outagePattern.peakWindowLabel}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Average Duration</span>
                <span className="kv-value tabular">{outagePattern.avgDurationMin} min</span>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* NEXT 24H SOLAR IRRADIANCE & GENERATION FORECAST */}
      <section className="panel" aria-label="24-Hour Solar Generation Forecast">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              <CloudSun size={16} color="var(--energy-solar)" />
              Next 24h Solar Forecast
            </h2>
            <p className="panel__sub">
              {forecast.available
                ? forecast.totalKwh24h !== null
                  ? `Estimated ${forecast.totalKwh24h} kWh over next 24h (Open-Meteo irradiance × ${config?.solarArray?.installedKwp} kWp × 0.78 derate)`
                  : 'Open-Meteo irradiance loaded — enter Installed Solar Array (kWp) in Settings for kWh estimates'
                : 'Enable Open-Meteo Weather in Settings → Alerts & Weather to unlock live hourly irradiance forecast'}
            </p>
          </div>
          {forecast.totalKwh24h !== null ? (
            <span className="tag tag--solar tabular">Est. {forecast.totalKwh24h} kWh</span>
          ) : (
            onOpenSettingsTab && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onOpenSettingsTab(forecast.available ? 'hardware' : 'alerts')}
              >
                {forecast.available ? 'Set Array kWp →' : 'Enable Weather →'}
              </button>
            )
          )}
        </div>

        {forecast.available && (
          <div style={{ width: '100%', height: 210 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={forecast.points} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <defs>
                  <linearGradient id="fcGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--energy-solar)" stopOpacity={0.34} />
                    <stop offset="95%" stopColor="var(--energy-solar)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--border-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="hourLabel" stroke="var(--ink-muted)" fontSize={11} tickLine={false} axisLine={false} minTickGap={20} />
                <YAxis stroke="var(--ink-muted)" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-strong)',
                    borderRadius: 10,
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey={forecast.totalKwh24h !== null ? 'estimatedKw' : 'irradianceWm2'}
                  name={forecast.totalKwh24h !== null ? 'Est. PV (kW)' : 'Irradiance (W/m²)'}
                  stroke="var(--energy-solar)"
                  fill="url(#fcGrad)"
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* GITHUB-STYLE SOLAR YIELD CALENDAR HEATMAP */}
      <section className="panel" aria-label="Solar Calendar Heatmap">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              <CalendarDays size={16} color="var(--energy-solar)" />
              Solar Yield Heatmap ({heatmapDays}D)
            </h2>
            <p className="panel__sub">
              {dailyHistory.length} real day{dailyHistory.length === 1 ? '' : 's'} recorded (empty squares = no data stored yet)
            </p>
          </div>
          <div className="toggle-row">
            {([30, 90, 365] as const).map((d) => (
              <button
                key={d}
                type="button"
                className={`toggle-btn ${heatmapDays === d ? 'is-active' : ''}`}
                onClick={() => setHeatmapDays(d)}
              >
                {d === 365 ? '1Y' : `${d}D`}
              </button>
            ))}
          </div>
        </div>
        <div className="year-heatmap-scroll">
          <div
            className={`year-heatmap ${heatmapDays === 30 ? 'year-heatmap--compact' : ''}`}
            role="img"
            aria-label={`${heatmapDays}-day calendar heatmap of recorded solar yield`}
          >
            {yearCells.map((cell) => (
              <span
                key={cell.date}
                className={`yh-cell yh-cell--l${cell.level}`}
                title={cell.kwh !== null ? `${cell.date}: ${cell.kwh.toFixed(2)} kWh PV` : `${cell.date}: No data`}
              />
            ))}
          </div>
        </div>
        <div className="yh-legend" aria-hidden="true">
          <span>Less</span>
          {[0, 1, 2, 3, 4].map((lvl) => (
            <span key={lvl} className={`yh-cell yh-cell--l${lvl}`} />
          ))}
          <span>More</span>
        </div>
      </section>

      {/* AUTOMATIC GRID OUTAGE LOG */}
      <section className="panel" aria-label="Grid Outage Log">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              <ZapOff size={16} color="var(--state-warn)" />
              Automatic Grid Outage Log
            </h2>
            <p className="panel__sub">
              Automatically detected mains loss &amp; recovery transitions persisted locally
            </p>
          </div>
          <span className="tag tabular">
            {outages.length} event{outages.length === 1 ? '' : 's'}
          </span>
        </div>

        {outages.length === 0 ? (
          <div className="empty-state" style={{ padding: '24px 12px' }}>
            No utility grid outages recorded since tracking started.
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Ended</th>
                  <th>Duration</th>
                  <th>Min SoC</th>
                  <th>Peak Load</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {outages.map((o, idx) => (
                  <tr key={o.id ?? `${o.startedAt}-${idx}`}>
                    <td className="tabular">{new Date(o.startedAt).toLocaleString()}</td>
                    <td className="tabular">{o.endedAt ? new Date(o.endedAt).toLocaleString() : '—'}</td>
                    <td className="tabular">{fmtDuration(Math.max(1, Math.round(o.durationSec / 60))) || `${o.durationSec}s`}</td>
                    <td className="tabular">{o.minSocPct !== null ? `${Math.round(o.minSocPct)}%` : '—'}</td>
                    <td className="tabular">{o.maxLoadKw !== null ? `${o.maxLoadKw.toFixed(2)} kW` : '—'}</td>
                    <td>
                      <span className={`tag tag--compact ${o.active ? 'tag--danger' : 'tag--ok'}`}>
                        {o.active ? 'Ongoing' : 'Restored'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <MonthlyReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        snapshot={snapshot}
        config={config}
      />
    </div>
  );
}
