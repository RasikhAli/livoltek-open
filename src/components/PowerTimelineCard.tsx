import { useEffect, useRef, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  Brush,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, History, Maximize2, X } from 'lucide-react';
import type { DailyHistoryPoint, DashboardSnapshot, PowerCurvePoint } from '../../server/types';
import { fetchHistoryRange } from '../lib/api';

type RangeKey = 'today' | 'yesterday' | '7d' | '30d' | '90d' | '1y';

interface PowerTimelineCardProps {
  snapshot: DashboardSnapshot;
  onStartReplay?: () => void;
  replayActive?: boolean;
}

interface ChartDisplayPoint {
  ts: number;
  timeLabel: string;
  pvKw: number | null;
  loadKw: number | null;
  gridKw: number | null;
  batteryKw: number | null;
  socPct: number | null;
  isGap: boolean;
}

interface TooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{
    name?: string;
    value?: number | null;
    color?: string;
    dataKey?: string;
    payload?: ChartDisplayPoint;
  }>;
}

function CurveTooltip({ active, label, payload }: TooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const isGap =
    Boolean(payload[0]?.payload?.isGap) ||
    payload.every((p) => p.value === null || p.value === undefined);
  if (isGap) {
    return (
      <div className="chart-tooltip">
        <div className="chart-tooltip__title">{label}</div>
        <div style={{ color: 'var(--state-warn-ink)', fontSize: 11.5 }}>
          No telemetry recorded (communication gap)
        </div>
      </div>
    );
  }
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">{label}</div>
      {payload.map((entry) => {
        if (entry.value === null || entry.value === undefined) return null;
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

function BarTooltip({ active, label, payload }: TooltipProps) {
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

export function PowerTimelineCard({
  snapshot,
  onStartReplay,
  replayActive = false,
}: PowerTimelineCardProps) {
  const [range, setRange] = useState<RangeKey>('today');
  const [remotePoints, setRemotePoints] = useState<PowerCurvePoint[] | null>(null);
  const [remoteDaily, setRemoteDaily] = useState<DailyHistoryPoint[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const [showPv, setShowPv] = useState(true);
  const [showLoad, setShowLoad] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showBattery, setShowBattery] = useState(true);
  const [showSoc, setShowSoc] = useState(true);

  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    if (range === 'today') {
      setRemotePoints(null);
      setRemoteDaily(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchHistoryRange(range)
      .then((res) => {
        if (cancelled) return;
        setRemotePoints(res.points);
        setRemoteDaily(res.dailyHistory);
      })
      .catch(() => {
        if (cancelled) return;
        setRemotePoints([]);
        setRemoteDaily([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (fullscreenOpen && !dlg.open) dlg.showModal();
    else if (!fullscreenOpen && dlg.open) dlg.close();
  }, [fullscreenOpen]);

  const points = range === 'today' ? snapshot.powerCurve : (remotePoints ?? []);
  const daily =
    range === '7d' || range === '30d' || range === '90d' || range === '1y'
      ? (remoteDaily ?? snapshot.dailyHistory)
      : snapshot.dailyHistory;

  const isMultiDay = range === '7d' || range === '30d' || range === '90d' || range === '1y';
  const nightStartPt = points.find((p) => Number(p.timeLabel.slice(0, 2)) >= 19);
  const firstMorningPt = points.find((p) => Number(p.timeLabel.slice(0, 2)) < 6);
  const morningEndPt = points.find((p) => Number(p.timeLabel.slice(0, 2)) >= 6);
  const peakPv = points.reduce<PowerCurvePoint | null>((best, p) => (!best || p.pvKw > best.pvKw ? p : best), null);
  const peakLoad = points.reduce<PowerCurvePoint | null>((best, p) => (!best || p.loadKw > best.loadKw ? p : best), null);

  // Derive honest display series with null breaks for missing/communication-dropout slots
  // without mutating snapshot.powerCurve used by financial & predictor analytics.
  const firstSocIdx = points.findIndex((p) => p.socPct !== null);
  const chartPoints: ChartDisplayPoint[] = points.map((pt, idx) => {
    const isZeroNullDropout =
      firstSocIdx !== -1 &&
      idx > firstSocIdx &&
      pt.socPct === null &&
      pt.pvKw === 0 &&
      pt.loadKw === 0 &&
      pt.gridKw === 0 &&
      pt.batteryKw === 0;
    const isGap = Boolean(pt.missing) || isZeroNullDropout;
    if (isGap) {
      return {
        ts: pt.ts,
        timeLabel: pt.timeLabel,
        pvKw: null,
        loadKw: null,
        gridKw: null,
        batteryKw: null,
        socPct: null,
        isGap: true,
      };
    }
    return {
      ts: pt.ts,
      timeLabel: pt.timeLabel,
      pvKw: pt.pvKw,
      loadKw: pt.loadKw,
      gridKw: pt.gridKw,
      batteryKw: pt.batteryKw,
      socPct: pt.socPct,
      isGap: false,
    };
  });

  // Detect contiguous gap runs (>= 2 consecutive dropout slots) to shade clearly on the timeline
  const gapBands: Array<{ start: string; end: string }> = [];
  let runStart: number | null = null;
  for (let i = 0; i <= chartPoints.length; i++) {
    const isG = i < chartPoints.length && chartPoints[i].isGap;
    if (isG && runStart === null) {
      runStart = i;
    } else if (!isG && runStart !== null) {
      if (i - runStart >= 2) {
        gapBands.push({
          start: chartPoints[runStart].timeLabel,
          end: chartPoints[i - 1].timeLabel,
        });
      }
      runStart = null;
    }
  }

  const renderChart = (height: number, withBrush: boolean) => {
    if (loading) {
      return <div className="skeleton" style={{ height }} />;
    }
    if (isMultiDay) {
      if (daily.length === 0) {
        return <div className="empty-state" style={{ height }}>No historical data recorded for this range yet.</div>;
      }
      return (
        <ResponsiveContainer width="100%" height={height}>
          <BarChart data={daily} margin={{ top: 10, right: 12, left: -12, bottom: 0 }} barGap={3}>
            <CartesianGrid stroke="var(--border-grid)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" stroke="var(--ink-muted)" fontSize={11} tickLine={false} axisLine={false} />
            <YAxis stroke="var(--ink-muted)" fontSize={11} tickLine={false} axisLine={false} />
            <Tooltip content={<BarTooltip />} cursor={{ fill: 'var(--border-grid)' }} />
            <Bar dataKey="pvYieldKwh" name="PV Yield" fill="var(--energy-solar)" radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
            <Bar dataKey="gridExportKwh" name="Feed-in" fill="var(--energy-export)" radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
            <Bar dataKey="gridImportKwh" name="Import" fill="var(--energy-import)" radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      );
    }

    if (points.length < 2) {
      return (
        <div className="empty-state" style={{ height }}>
          {range === 'yesterday'
            ? 'No historical power curve stored by Livoltek for yesterday.'
            : 'Collecting live readings — the curve appears automatically as data points arrive.'}
        </div>
      );
    }

    return (
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={chartPoints} margin={{ top: 10, right: 18, left: -4, bottom: 4 }}>
          <defs>
            <linearGradient id="pvGrad2" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--energy-solar)" stopOpacity={0.28} />
              <stop offset="95%" stopColor="var(--energy-solar)" stopOpacity={0.02} />
            </linearGradient>
            <linearGradient id="gridGrad2" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--energy-import)" stopOpacity={0.18} />
              <stop offset="95%" stopColor="var(--energy-import)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--border-grid)" strokeDasharray="3 3" vertical={false} />
          {firstMorningPt && morningEndPt && (
            <ReferenceArea
              yAxisId="kw"
              x1={points[0].timeLabel}
              x2={morningEndPt.timeLabel}
              fill="var(--border-grid)"
              fillOpacity={0.45}
            />
          )}
          {nightStartPt && (
            <ReferenceArea
              yAxisId="kw"
              x1={nightStartPt.timeLabel}
              x2={points[points.length - 1].timeLabel}
              fill="var(--border-grid)"
              fillOpacity={0.45}
            />
          )}
          {gapBands.map((band) => (
            <ReferenceArea
              key={`${band.start}-${band.end}`}
              yAxisId="kw"
              x1={band.start}
              x2={band.end}
              fill="var(--state-warn)"
              fillOpacity={0.08}
            />
          ))}
          <XAxis dataKey="timeLabel" stroke="var(--ink-muted)" fontSize={11} tickLine={false} axisLine={false} minTickGap={34} padding={{ left: 6, right: 14 }} />
          <YAxis yAxisId="kw" stroke="var(--ink-muted)" fontSize={11} tickLine={false} axisLine={false} width={44} tickFormatter={(v) => `${v} kW`} />
          {showSoc && (
            <YAxis
              yAxisId="soc"
              orientation="right"
              domain={[0, 100]}
              stroke="var(--energy-soc)"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              width={42}
              tickFormatter={(v) => `${v}%`}
            />
          )}
          <ReferenceLine yAxisId="kw" y={0} stroke="var(--border-strong)" />
          <Tooltip content={<CurveTooltip />} />
          {showPv && (
            <Area yAxisId="kw" type="monotone" dataKey="pvKw" name="Solar PV" stroke="var(--energy-solar)" strokeWidth={2.1} fill="url(#pvGrad2)" dot={false} connectNulls={false} isAnimationActive={false} />
          )}
          {showLoad && (
            <Line yAxisId="kw" type="monotone" dataKey="loadKw" name="Home Load" stroke="var(--energy-load)" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
          )}
          {showGrid && (
            <Area yAxisId="kw" type="monotone" dataKey="gridKw" name="Grid" stroke="var(--energy-import)" strokeWidth={1.65} fill="url(#gridGrad2)" dot={false} connectNulls={false} isAnimationActive={false} />
          )}
          {showBattery && (
            <Line yAxisId="kw" type="monotone" dataKey="batteryKw" name="Battery" stroke="var(--energy-battery)" strokeWidth={1.85} strokeDasharray="4 3" dot={false} connectNulls={false} isAnimationActive={false} />
          )}
          {showSoc && (
            <Line yAxisId="soc" type="monotone" dataKey="socPct" name="Battery SoC" stroke="var(--energy-soc)" strokeWidth={1.9} dot={false} connectNulls={false} isAnimationActive={false} />
          )}
          {withBrush && points.length > 20 && (
            <Brush
              dataKey="timeLabel"
              height={22}
              stroke="var(--border-strong)"
              fill="var(--bg-recessed)"
              travellerWidth={8}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    );
  };

  return (
    <>
      <section className="panel" aria-label="Power Curve Timeline">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              {isMultiDay ? 'Daily Energy History (kWh)' : 'Power Timeline (kW & SoC %)'}
            </h2>
            <p className="panel__sub">
              {isMultiDay
                ? `Measured records across ${daily.length} day${daily.length === 1 ? '' : 's'}`
                : `Peak PV: ${peakPv ? `${peakPv.pvKw.toFixed(2)} kW (${peakPv.timeLabel})` : '—'} · Peak Load: ${peakLoad ? `${peakLoad.loadKw.toFixed(2)} kW (${peakLoad.timeLabel})` : '—'}`}
            </p>
          </div>

          <div className="toggle-row">
            {(['today', 'yesterday', '7d', '30d', '90d', '1y'] as RangeKey[]).map((rk) => (
              <button
                key={rk}
                type="button"
                className={`toggle-btn ${range === rk ? 'is-active' : ''}`}
                onClick={() => setRange(rk)}
              >
                {rk === 'today'
                  ? 'Today'
                  : rk === 'yesterday'
                    ? 'Yesterday'
                    : rk === '7d'
                      ? '7D'
                      : rk === '30d'
                        ? '30D'
                        : rk === '90d'
                          ? '90D'
                          : '1Y'}
              </button>
            ))}

            {onStartReplay && !replayActive && snapshot.powerCurve.length >= 2 && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                style={{ height: 30, padding: '0 10px' }}
                onClick={onStartReplay}
                title="Replay today's recorded energy flow in 3D"
              >
                <History size={13} />
                Replay
              </button>
            )}

            <a
              href="/api/export/csv"
              className="btn btn--secondary btn--sm"
              style={{ height: 30, padding: '0 10px' }}
              download="livoltek-telemetry.csv"
              title="Export telemetry to CSV"
            >
              <Download size={13} />
              CSV
            </a>

            <button
              type="button"
              className="btn btn--quiet"
              style={{ width: 30, height: 30 }}
              onClick={() => setFullscreenOpen(true)}
              aria-label="Inspect chart fullscreen"
              title="Expand chart"
            >
              <Maximize2 size={14} />
            </button>
          </div>
        </div>

        {!isMultiDay && (
          <div className="toggle-row" style={{ marginBottom: 12 }}>
            <button type="button" className={`toggle-btn ${showPv ? 'is-active' : ''}`} onClick={() => setShowPv((v) => !v)}>
              <span className="kv-dot" style={{ background: 'var(--energy-solar)' }} />PV
            </button>
            <button type="button" className={`toggle-btn ${showLoad ? 'is-active' : ''}`} onClick={() => setShowLoad((v) => !v)}>
              <span className="kv-dot" style={{ background: 'var(--energy-load)' }} />Load
            </button>
            <button type="button" className={`toggle-btn ${showGrid ? 'is-active' : ''}`} onClick={() => setShowGrid((v) => !v)}>
              <span className="kv-dot" style={{ background: 'var(--energy-import)' }} />Grid
            </button>
            <button type="button" className={`toggle-btn ${showBattery ? 'is-active' : ''}`} onClick={() => setShowBattery((v) => !v)}>
              <span className="kv-dot" style={{ background: 'var(--energy-battery)' }} />Battery
            </button>
            <button type="button" className={`toggle-btn ${showSoc ? 'is-active' : ''}`} onClick={() => setShowSoc((v) => !v)}>
              <span className="kv-dot" style={{ background: 'var(--energy-soc)' }} />SoC %
            </button>
          </div>
        )}

        <div style={{ width: '100%', height: 310 }}>{renderChart(300, true)}</div>
      </section>

      <dialog
        ref={dialogRef}
        className="kit-dialog kit-dialog--wide"
        aria-labelledby="fullscreen-chart-title"
        onCancel={(e) => {
          e.preventDefault();
          setFullscreenOpen(false);
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) setFullscreenOpen(false);
        }}
      >
        <div className="kit-dialog__body">
          <div className="panel__head" style={{ marginBottom: 0 }}>
            <h2 id="fullscreen-chart-title" className="panel__title">Fullscreen Power Timeline</h2>
            <button type="button" className="btn btn--quiet" onClick={() => setFullscreenOpen(false)} aria-label="Close fullscreen chart">
              <X size={18} />
            </button>
          </div>
          <div style={{ width: '100%', height: '65vh' }}>{renderChart(480, true)}</div>
        </div>
      </dialog>
    </>
  );
}
