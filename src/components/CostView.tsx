import { useEffect, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Banknote, CheckCircle2, Cloud, Info, Loader2 } from 'lucide-react';
import type { DashboardSnapshot, PublicConfig, TariffConfig } from '../../server/types';
import { calculateFinancials } from '../analytics/financial';
import { saveConfigApi } from '../lib/api';

interface CostViewProps {
  snapshot: DashboardSnapshot;
  config: PublicConfig | null;
  onConfigUpdated: (cfg: PublicConfig, snap: DashboardSnapshot) => void;
}

const CURRENCIES = ['PKR', 'USD', 'EUR', 'GBP', 'AUD', 'AED', 'SAR', 'INR'];

function isHourInPeak(hour: number, start: number, end: number): boolean {
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function ToggleSwitch({
  id,
  checked,
  label,
  onChange,
}: {
  id: string;
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="switch-row">
      <input
        id={id}
        type="checkbox"
        className="switch-input"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch-track" aria-hidden="true" />
      <span>{label}</span>
    </label>
  );
}

interface CostTooltipProps {
  active?: boolean;
  label?: string;
  currency: string;
  payload?: Array<{ name?: string; value?: number | null; color?: string; dataKey?: string }>;
}

function CostChartTooltip({ active, label, currency, payload }: CostTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const rows = payload.filter((p) => typeof p.value === 'number' && Number.isFinite(p.value));
  if (rows.length === 0) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__title">{label}</div>
      {rows.map((entry) => (
        <div key={String(entry.dataKey)} className="chart-tooltip__row">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ink-secondary)' }}>
            <span className="kv-dot" style={{ background: entry.color, borderRadius: 2 }} />
            {entry.name}
          </span>
          <span style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
            {currency} {Math.round(entry.value ?? 0).toLocaleString()}
          </span>
        </div>
      ))}
    </div>
  );
}

export function CostView({ snapshot, config, onConfigUpdated }: CostViewProps) {
  const initialTariff: TariffConfig = config?.tariff ?? {
    enabled: false,
    currency: 'PKR',
    importRate: 0,
    exportRate: 0,
    netMetering: false,
    peakEnabled: false,
    peakRate: 0,
    peakStartHour: 18,
    peakEndHour: 22,
    dailySolarGoalKwh: undefined,
  };

  const [enabled, setEnabled] = useState(initialTariff.enabled);
  const [currency, setCurrency] = useState(initialTariff.currency);
  const [importRate, setImportRate] = useState(initialTariff.importRate ? String(initialTariff.importRate) : '');
  const [netMetering, setNetMetering] = useState(initialTariff.netMetering);
  const [exportRate, setExportRate] = useState(initialTariff.exportRate ? String(initialTariff.exportRate) : '');
  const [peakEnabled, setPeakEnabled] = useState(initialTariff.peakEnabled);
  const [peakRate, setPeakRate] = useState(initialTariff.peakRate ? String(initialTariff.peakRate) : '');
  const [peakStartHour, setPeakStartHour] = useState(String(initialTariff.peakStartHour));
  const [peakEndHour, setPeakEndHour] = useState(String(initialTariff.peakEndHour));
  const [dailyGoal, setDailyGoal] = useState(
    initialTariff.dailySolarGoalKwh ? String(initialTariff.dailySolarGoalKwh) : ''
  );
  const [fixedCharge, setFixedCharge] = useState(
    initialTariff.fixedCharge ? String(initialTariff.fixedCharge) : ''
  );
  const [taxPct, setTaxPct] = useState(
    initialTariff.taxPct ? String(initialTariff.taxPct) : ''
  );
  const [billingCycleDay, setBillingCycleDay] = useState(
    String(initialTariff.billingCycleDay ?? 1)
  );
  const [monthlyBudget, setMonthlyBudget] = useState(
    initialTariff.monthlyBudget ? String(initialTariff.monthlyBudget) : ''
  );
  const [chartMode, setChartMode] = useState<'daily' | 'monthly'>('daily');
  const [showSavings, setShowSavings] = useState(true);
  const [showCumulative, setShowCumulative] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!config?.tariff) return;
    setEnabled(config.tariff.enabled);
    setCurrency(config.tariff.currency);
    setImportRate(config.tariff.importRate ? String(config.tariff.importRate) : '');
    setNetMetering(config.tariff.netMetering);
    setExportRate(config.tariff.exportRate ? String(config.tariff.exportRate) : '');
    setPeakEnabled(config.tariff.peakEnabled);
    setPeakRate(config.tariff.peakRate ? String(config.tariff.peakRate) : '');
    setPeakStartHour(String(config.tariff.peakStartHour));
    setPeakEndHour(String(config.tariff.peakEndHour));
    setDailyGoal(config.tariff.dailySolarGoalKwh ? String(config.tariff.dailySolarGoalKwh) : '');
    setFixedCharge(config.tariff.fixedCharge ? String(config.tariff.fixedCharge) : '');
    setTaxPct(config.tariff.taxPct ? String(config.tariff.taxPct) : '');
    setBillingCycleDay(String(config.tariff.billingCycleDay ?? 1));
    setMonthlyBudget(config.tariff.monthlyBudget ? String(config.tariff.monthlyBudget) : '');
  }, [config?.tariff]);

  const draftTariff: TariffConfig = {
    enabled,
    currency,
    importRate: Number(importRate) || 0,
    exportRate: Number(exportRate) || 0,
    netMetering,
    peakEnabled,
    peakRate: Number(peakRate) || 0,
    peakStartHour: Math.max(0, Math.min(23, Number(peakStartHour) || 0)),
    peakEndHour: Math.max(0, Math.min(23, Number(peakEndHour) || 0)),
    dailySolarGoalKwh: Number(dailyGoal) > 0 ? Number(dailyGoal) : undefined,
    fixedCharge: Number(fixedCharge) > 0 ? Number(fixedCharge) : 0,
    taxPct: Number(taxPct) > 0 ? Math.min(100, Number(taxPct)) : 0,
    billingCycleDay: Math.max(1, Math.min(28, Number(billingCycleDay) || 1)),
    monthlyBudget: Number(monthlyBudget) > 0 ? Number(monthlyBudget) : undefined,
  };

  // Live calculation preview against draft OR saved tariff
  const preview = calculateFinancials(snapshot, enabled ? draftTariff : config?.tariff);

  const storageNote = config?.d1Synced
    ? 'Synced across devices via Cloudflare D1'
    : snapshot.storage?.backend === 'sqlite'
      ? 'Stored strictly on your local computer in data/config.json'
      : 'Stored in your encrypted browser session cookie';

  async function handleSave() {
    if (enabled && draftTariff.importRate <= 0) {
      setSavedMsg(null);
      setErrMsg('Enter a Base Import Rate greater than 0 when cost tracking is enabled.');
      return;
    }
    if (peakEnabled && draftTariff.peakRate <= 0) {
      setSavedMsg(null);
      setErrMsg('Enter a Peak Rate greater than 0 or disable the peak window.');
      return;
    }
    setSaving(true);
    setSavedMsg(null);
    setErrMsg(null);
    try {
      const res = await saveConfigApi({ tariff: draftTariff });
      if (!res.ok) {
        setErrMsg(res.error || 'Could not save tariff settings.');
        return;
      }
      onConfigUpdated(res.config, res.snapshot);
      setSavedMsg(
        res.config.d1Synced
          ? 'Tariff settings saved & synced across devices'
          : 'Tariff settings saved'
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  const confidenceLabel =
    preview?.projectionConfidence === 'high'
      ? `High confidence · ${preview.completedDaysCount} completed days`
      : preview?.projectionConfidence === 'medium'
        ? `Medium confidence · ${preview.completedDaysCount} completed days`
        : preview && preview.completedDaysCount > 0
          ? `Low confidence · ${preview.completedDaysCount} completed day`
          : 'Low confidence · today only (in progress)';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      {preview ? (
        <>
          <div className="notice-banner">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Info size={15} />
              Only <strong>grid import</strong> (minus export credit) counts as electricity cost. Solar PV &amp; stored solar discharge count strictly as <strong>Solar Savings</strong>. Effective rate today: {preview.currency} {preview.effectiveImportRate}/kWh.
            </span>
            <span className="tag">Estimated</span>
          </div>

          <div className="kpi-grid-4">
            <div className="stat-card">
              <span className="panel__sub">Grid Import Cost (Today)</span>
              <div className="stat-card__val" style={{ color: 'var(--energy-import-ink)' }}>
                {preview.currency} {preview.importCostToday.toLocaleString()}
              </div>
              <span className="field-hint">
                {preview.usedPeakWeighting ? 'Peak/off-peak weighted' : 'Flat import rate'}
              </span>
            </div>

            <div className="stat-card">
              <span className="panel__sub">Solar Savings (Today)</span>
              <div className="stat-card__val" style={{ color: 'var(--energy-solar-ink)' }}>
                {preview.currency} {preview.solarSavingsToday.toLocaleString()}
              </div>
              <span className="field-hint">Self-consumed PV (never billed)</span>
            </div>

            <div className="stat-card">
              <span className="panel__sub">Export Credit (Today)</span>
              <div className="stat-card__val" style={{ color: 'var(--energy-export-ink)' }}>
                {preview.currency} {preview.exportCreditToday.toLocaleString()}
              </div>
              <span className="field-hint">
                {draftTariff.netMetering ? 'Net metering enabled' : 'Net metering off'}
              </span>
            </div>

            <div className="stat-card">
              <span className="panel__sub">Projected Cycle Bill</span>
              <div className="stat-card__val">
                {preview.projectedMonthlyBill !== null
                  ? `${preview.currency} ${preview.projectedMonthlyBill.toLocaleString()}`
                  : '—'}
              </div>
              <span className="field-hint">
                {confidenceLabel}
                {preview.budgetVariancePct !== null
                  ? ` · ${preview.budgetVariancePct > 0 ? '+' : ''}${preview.budgetVariancePct}% vs budget`
                  : ''}
              </span>
            </div>
          </div>

          <section className="panel" aria-label="Billing Cycle Breakdown">
            <div className="panel__head">
              <div>
                <h2 className="panel__title">Billing Cycle Estimate</h2>
                <p className="panel__sub">
                  {preview.cycleStartDate} → {preview.cycleEndDate} (day {preview.cycleDaysElapsed} of {preview.daysInCycle})
                </p>
              </div>
              <span className={`tag ${preview.projectionConfidence === 'low' ? 'tag--warn' : 'tag--ok'}`}>
                {preview.projectionConfidence === 'low' ? 'Early Estimate' : 'Estimated'}
              </span>
            </div>
            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">Recorded Cycle Grid Cost (Actual)</span>
                <span className="kv-value tabular">{preview.currency} {preview.cycleEnergyCost.toLocaleString()}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Recorded Cycle Solar Savings (Avoided)</span>
                <span className="kv-value tabular" style={{ color: 'var(--energy-solar-ink)' }}>
                  {preview.currency} {preview.cycleSolarSavings.toLocaleString()}
                </span>
              </div>
              {preview.expectedDailyCost !== null && preview.remainingDays > 0 && (
                <div className="kv-row">
                  <span className="kv-label">Projected Remaining ({preview.remainingDays} days × {preview.currency} {Math.round(preview.expectedDailyCost).toLocaleString()}/day)</span>
                  <span className="kv-value tabular">
                    {preview.currency} {Math.round(preview.expectedDailyCost * preview.remainingDays).toLocaleString()}
                  </span>
                </div>
              )}
              <div className="kv-row">
                <span className="kv-label">Monthly Fixed Charge</span>
                <span className="kv-value tabular">{preview.currency} {preview.fixedChargeMonthly.toLocaleString()}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Tax / Utility Adjustment ({preview.taxPct}%)</span>
                <span className="kv-value tabular">{preview.currency} {preview.cycleTaxAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
              </div>
              {preview.monthlyBudget !== null && (
                <div className="kv-row">
                  <span className="kv-label">Monthly Budget Target</span>
                  <span className="kv-value tabular">{preview.currency} {preview.monthlyBudget.toLocaleString()}</span>
                </div>
              )}
              {preview.netMeteringCarryCredit > 0 && (
                <div className="kv-row">
                  <span className="kv-label">Net-Metering Carry-Forward Credit</span>
                  <span className="kv-value tabular" style={{ color: 'var(--energy-export-ink)' }}>
                    {preview.currency} {preview.netMeteringCarryCredit.toLocaleString()}
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Daily (Active Cycle) & Monthly Expected vs Actual Cost Chart */}
          <section className="panel" aria-label="Expected vs Actual Cost Chart">
            <div className="panel__head">
              <div>
                <h2 className="panel__title">
                  {chartMode === 'daily'
                    ? 'Daily Cost: Actual vs Expected (Active Cycle)'
                    : 'Monthly Cost & Solar Savings'}
                </h2>
                <p className="panel__sub">
                  {chartMode === 'daily'
                    ? `${preview.cycleStartDate} → ${preview.cycleEndDate} · ${preview.budgetDailyTarget !== null ? `Expected baseline from monthly budget (${preview.currency} ${preview.budgetDailyTarget}/day)` : `Expected baseline from rolling average (${preview.expectedDailyCost !== null ? `${preview.currency} ${Math.round(preview.expectedDailyCost)}/day` : '—'})`}`
                    : `${preview.monthlySeries.length} month${preview.monthlySeries.length === 1 ? '' : 's'} with recorded telemetry${config?.d1Synced ? ' (synced in Cloudflare D1)' : ''}`}
                </p>
              </div>
              <div className="toggle-row">
                <button
                  type="button"
                  className={`toggle-btn ${chartMode === 'daily' ? 'is-active' : ''}`}
                  onClick={() => setChartMode('daily')}
                >
                  Daily
                </button>
                <button
                  type="button"
                  className={`toggle-btn ${chartMode === 'monthly' ? 'is-active' : ''}`}
                  onClick={() => setChartMode('monthly')}
                >
                  Monthly
                </button>
                {chartMode === 'daily' && (
                  <button
                    type="button"
                    className={`toggle-btn ${showCumulative ? 'is-active' : ''}`}
                    onClick={() => setShowCumulative((v) => !v)}
                  >
                    Cumulative
                  </button>
                )}
                <button
                  type="button"
                  className={`toggle-btn ${showSavings ? 'is-active' : ''}`}
                  onClick={() => setShowSavings((v) => !v)}
                >
                  Savings
                </button>
              </div>
            </div>

            <div style={{ width: '100%', height: 300 }}>
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'daily' ? (
                  showCumulative ? (
                    <ComposedChart data={preview.dailySeries} margin={{ top: 10, right: 16, left: 6, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: 'var(--ink-muted)', fontSize: 11 }} interval="preserveStartEnd" />
                      <YAxis tick={{ fill: 'var(--ink-muted)', fontSize: 11 }} width={58} />
                      <Tooltip content={<CostChartTooltip currency={preview.currency} />} />
                      <Line
                        type="monotone"
                        dataKey="cumulativeProjected"
                        name="Projected Cumulative"
                        stroke="var(--ink-muted)"
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="cumulativeActual"
                        name="Actual Cumulative"
                        stroke="var(--energy-import)"
                        strokeWidth={2.5}
                        dot={false}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  ) : (
                    <ComposedChart data={preview.dailySeries} margin={{ top: 10, right: 16, left: 6, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: 'var(--ink-muted)', fontSize: 11 }} interval="preserveStartEnd" />
                      <YAxis tick={{ fill: 'var(--ink-muted)', fontSize: 11 }} width={58} />
                      <Tooltip content={<CostChartTooltip currency={preview.currency} />} />
                      <Bar dataKey="actualNetCost" name="Actual Grid Cost" fill="var(--energy-import)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="projectedCost" name="Projected Cost" fill="var(--border-strong)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      {showSavings && (
                        <Bar dataKey="solarSavings" name="Solar Savings" fill="var(--energy-solar)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      )}
                      <Line
                        type="monotone"
                        dataKey="expectedBaseline"
                        name={preview.budgetDailyTarget !== null ? 'Budget Target / Day' : 'Expected / Day'}
                        stroke="var(--accent)"
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        dot={false}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  )
                ) : (
                  <ComposedChart data={preview.monthlySeries} margin={{ top: 10, right: 16, left: 6, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: 'var(--ink-muted)', fontSize: 11 }} />
                    <YAxis tick={{ fill: 'var(--ink-muted)', fontSize: 11 }} width={58} />
                    <Tooltip content={<CostChartTooltip currency={preview.currency} />} />
                    <Bar dataKey="actualCost" name="Actual Grid Cost" stackId="bill" fill="var(--energy-import)" radius={[0, 0, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="projectedExtra" name="Projected Remaining" stackId="bill" fill="var(--border-strong)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    {showSavings && (
                      <Bar dataKey="solarSavings" name="Solar Savings" fill="var(--energy-solar)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    )}
                  </ComposedChart>
                )}
              </ResponsiveContainer>
            </div>
          </section>
        </>
      ) : (
        <div className="notice-banner" aria-label="Tariff onboarding">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <Banknote size={18} color="var(--accent)" />
            <span>
              <strong>Set up electricity tariff tracking</strong> — enter your actual rate below (PKR &amp; major currencies supported). Nothing is hardcoded.
            </span>
          </span>
          <span className="tag">Optional</span>
        </div>
      )}

      <section className="panel" aria-label="Tariff Configuration">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Tariff &amp; Goal Configuration</h2>
            <p className="panel__sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {config?.d1Synced && <Cloud size={13} color="var(--state-ok)" />}
              {storageNote}
            </p>
          </div>
          <ToggleSwitch
            id="cost-enabled"
            checked={enabled}
            label="Enable Cost Tracking"
            onChange={setEnabled}
          />
        </div>

        <div className="form-grid form-grid--2">
          <div className="field">
            <label htmlFor="tariffCurrency">Currency</label>
            <select id="tariffCurrency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="importRate">Base / Off-Peak Import Rate ({currency} / kWh)</label>
            <input
              id="importRate"
              type="number"
              step="0.01"
              min="0"
              placeholder="Enter per-kWh rate"
              value={importRate}
              onChange={(e) => setImportRate(e.target.value)}
            />
          </div>

          <div className="field">
            <ToggleSwitch
              id="net-metering"
              checked={netMetering}
              label="Net Metering / Feed-in Credit"
              onChange={setNetMetering}
            />
            <input
              type="number"
              step="0.01"
              min="0"
              disabled={!netMetering}
              placeholder="Export credit rate / kWh"
              aria-label="Export credit rate per kWh"
              value={exportRate}
              onChange={(e) => setExportRate(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="solarGoal">Daily Solar Generation Goal (kWh, optional)</label>
            <input
              id="solarGoal"
              type="number"
              step="0.5"
              min="0"
              placeholder="Optional target (e.g. 20)"
              value={dailyGoal}
              onChange={(e) => setDailyGoal(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid form-grid--2" style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="monthlyBudget">Monthly Bill Budget Target ({currency}, optional)</label>
            <input
              id="monthlyBudget"
              type="number"
              step="100"
              min="0"
              placeholder="Optional target (e.g. 12000)"
              value={monthlyBudget}
              onChange={(e) => setMonthlyBudget(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="billingCycleDay">Billing Cycle Start Day (1–28)</label>
            <input
              id="billingCycleDay"
              type="number"
              min="1"
              max="28"
              value={billingCycleDay}
              onChange={(e) => setBillingCycleDay(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="fixedCharge">Monthly Fixed Charge ({currency}, optional)</label>
            <input
              id="fixedCharge"
              type="number"
              step="1"
              min="0"
              placeholder="0"
              value={fixedCharge}
              onChange={(e) => setFixedCharge(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="taxPct">Tax / Adjustment (%, optional)</label>
            <input
              id="taxPct"
              type="number"
              step="0.1"
              min="0"
              max="100"
              placeholder="0"
              value={taxPct}
              onChange={(e) => setTaxPct(e.target.value)}
            />
          </div>
        </div>

        <div className="disclosure" style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <ToggleSwitch
              id="peak-enabled"
              checked={peakEnabled}
              label="Peak / Off-Peak Tariff Window"
              onChange={setPeakEnabled}
            />
            <span className="field-hint">
              {peakEnabled
                ? `Peak: ${draftTariff.peakStartHour}:00 – ${draftTariff.peakEndHour}:00 (${currency} ${draftTariff.peakRate || 0}/kWh)`
                : 'Flat rate applied 24 hours'}
            </span>
          </div>

          <div style={{ marginTop: 12 }}>
            <div className="tariff-timeline" role="group" aria-label="Interactive 24-hour electricity tariff schedule">
              {Array.from({ length: 24 }, (_, h) => {
                const isPeak = peakEnabled && isHourInPeak(h, draftTariff.peakStartHour, draftTariff.peakEndHour);
                return (
                  <button
                    key={h}
                    type="button"
                    className={`tariff-slot ${isPeak ? 'tariff-slot--peak' : ''}`}
                    style={{ cursor: 'pointer', padding: 0 }}
                    title={`${String(h).padStart(2, '0')}:00 — ${isPeak ? `Peak (${currency} ${draftTariff.peakRate || 0}/kWh)` : `Base (${currency} ${draftTariff.importRate || 0}/kWh)`} · Click to set peak start/end`}
                    onClick={() => {
                      if (!peakEnabled) {
                        setPeakEnabled(true);
                        setPeakStartHour(String(h));
                        setPeakEndHour(String((h + 4) % 24));
                      } else if (Math.abs(h - draftTariff.peakStartHour) <= Math.abs(h - draftTariff.peakEndHour)) {
                        setPeakStartHour(String(h));
                      } else {
                        setPeakEndHour(String((h + 1) % 24));
                      }
                    }}
                  />
                );
              })}
            </div>
            <div className="tariff-axis">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>23:00</span>
            </div>
            <p className="field-hint" style={{ margin: '6px 0 0' }}>
              Click any hour slot above to adjust the peak window.
            </p>
          </div>

          {peakEnabled && (
            <div className="form-grid form-grid--2" style={{ marginTop: 14 }}>
              <div className="field">
                <label htmlFor="peakRate">Peak Rate ({currency} / kWh)</label>
                <input
                  id="peakRate"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Enter peak rate"
                  value={peakRate}
                  onChange={(e) => setPeakRate(e.target.value)}
                />
              </div>
              <div className="form-grid form-grid--2">
                <div className="field">
                  <label htmlFor="peakStart">Peak Start (0–23h)</label>
                  <input id="peakStart" type="number" min="0" max="23" value={peakStartHour} onChange={(e) => setPeakStartHour(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="peakEnd">Peak End (0–23h)</label>
                  <input id="peakEnd" type="number" min="0" max="23" value={peakEndHour} onChange={(e) => setPeakEndHour(e.target.value)} />
                </div>
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 18, flexWrap: 'wrap' }}>
          <div>
            {savedMsg && (
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--state-ok-ink)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={14} /> {savedMsg}
              </span>
            )}
            {errMsg && <span style={{ fontSize: 'var(--text-xs)', color: 'var(--state-danger-ink)' }}>{errMsg}</span>}
          </div>
          <button type="button" className="btn btn--primary" onClick={handleSave} disabled={saving}>
            {saving && <Loader2 size={14} className="spin" />}
            Save Tariff Settings
          </button>
        </div>
      </section>
    </div>
  );
}
