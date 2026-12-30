import { useEffect, useState } from 'react';
import { Banknote, CheckCircle2, Info, Loader2 } from 'lucide-react';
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
  };

  // Live calculation preview against draft OR saved tariff
  const preview = calculateFinancials(snapshot, enabled ? draftTariff : config?.tariff);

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
      setSavedMsg('Tariff settings saved locally');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      {preview ? (
        <>
          <div className="notice-banner">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Info size={15} />
              All monetary figures are <strong>estimates</strong> from your configured tariff ({preview.currency} {preview.effectiveImportRate}/kWh effective) — fixed charges, fuel adjustments, and utility taxes are not included unless modeled on your bill.
            </span>
            <span className="tag">Estimated</span>
          </div>

          <div className="kpi-grid-4">
            <div className="stat-card">
              <span className="panel__sub">Estimated Import Cost (Today)</span>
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
              <span className="field-hint">Value of self-consumed solar energy</span>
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
              <span className="panel__sub">Projected 30-Day Bill</span>
              <div className="stat-card__val">
                {preview.projectedMonthlyBill !== null
                  ? `${preview.currency} ${preview.projectedMonthlyBill.toLocaleString()}`
                  : '—'}
              </div>
              <span className="field-hint">
                Incl. fixed &amp; tax · {preview.daysSampled} real day{preview.daysSampled === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          <section className="panel" aria-label="Billing Cycle Breakdown">
            <div className="panel__head">
              <div>
                <h2 className="panel__title">Billing Cycle Estimate</h2>
                <p className="panel__sub">
                  Cycle started {preview.cycleStartDate} (day {preview.cycleDaysElapsed} elapsed)
                </p>
              </div>
              <span className="tag">Estimated</span>
            </div>
            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">Recorded Cycle Energy Charge</span>
                <span className="kv-value tabular">{preview.currency} {preview.cycleEnergyCost.toLocaleString()}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Monthly Fixed Charge</span>
                <span className="kv-value tabular">{preview.currency} {preview.fixedChargeMonthly.toLocaleString()}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Tax / Utility Adjustment ({preview.taxPct}%)</span>
                <span className="kv-value tabular">{preview.currency} {preview.cycleTaxAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
              </div>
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
            <p className="panel__sub">Stored strictly on your local computer in <code>data/config.json</code></p>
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

        <div className="form-grid form-grid--3" style={{ marginTop: 12 }}>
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

          {/* 24-Hour Interactive Tariff Schedule Preview (click any hour to adjust peak window!) */}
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
