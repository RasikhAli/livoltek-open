import { useEffect, useRef } from 'react';
import { Printer, X } from 'lucide-react';
import type { DashboardSnapshot, PublicConfig } from '../../server/types';
import { calculateFinancials } from '../analytics/financial';
import { fmtDuration, fmtNum } from '../lib/format';

interface MonthlyReportModalProps {
  open: boolean;
  onClose: () => void;
  snapshot: DashboardSnapshot;
  config: PublicConfig | null;
}

/**
 * Clean printable / Save-as-PDF monthly energy report using native browser print CSS.
 * Zero heavy PDF libraries, 100% real data.
 */
export function MonthlyReportModal({
  open,
  onClose,
  snapshot,
  config,
}: MonthlyReportModalProps) {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  const now = new Date();
  const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const monthLabel = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const monthDays = snapshot.dailyHistory.filter((d) => d.date.startsWith(monthPrefix));

  const sumPv = monthDays.reduce((s, d) => s + (d.pvYieldKwh ?? 0), 0);
  const sumImp = monthDays.reduce((s, d) => s + (d.gridImportKwh ?? 0), 0);
  const sumExp = monthDays.reduce((s, d) => s + (d.gridExportKwh ?? 0), 0);

  const monthOutages = (snapshot.outages ?? []).filter((o) => {
    const od = new Date(o.startedAt);
    return od.getFullYear() === now.getFullYear() && od.getMonth() === now.getMonth();
  });
  const totalOutageMin = Math.round(
    monthOutages.reduce((s, o) => s + Math.max(0, o.durationSec) / 60, 0)
  );
  const financials = calculateFinancials(snapshot, config?.tariff);

  return (
    <dialog
      ref={ref}
      className="kit-dialog kit-dialog--wide print-report-dialog"
      aria-labelledby="report-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="kit-dialog__body print-report-body">
        <div className="panel__head no-print" style={{ marginBottom: 0 }}>
          <div>
            <h2 id="report-modal-title" className="panel__title">Monthly Energy Report</h2>
            <p className="panel__sub">Click Print / Save PDF to archive or share your real monthly summary</p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => window.print()}>
              <Printer size={14} /> Print / Save PDF
            </button>
            <button type="button" className="btn btn--quiet" onClick={onClose} aria-label="Close report">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="print-sheet">
          <div className="print-sheet__header">
            <div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{snapshot.site.name || 'Livoltek Open'}</div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                {snapshot.device.model} · {monthLabel} · Generated {now.toLocaleDateString()}
              </div>
            </div>
            <div style={{ textAlign: 'right', fontSize: 12, color: 'var(--ink-muted)' }}>
              <div>{monthDays.length} recorded day{monthDays.length === 1 ? '' : 's'}</div>
              {config?.solarArray?.installedKwp && <div>Array: {config.solarArray.installedKwp} kWp</div>}
            </div>
          </div>

          <div className="kpi-grid-4" style={{ marginTop: 16 }}>
            <div className="stat-card">
              <span className="panel__sub">Solar PV Generated</span>
              <div className="stat-card__val">{fmtNum(sumPv, 2)} kWh</div>
            </div>
            <div className="stat-card">
              <span className="panel__sub">Grid Imported</span>
              <div className="stat-card__val">{fmtNum(sumImp, 2)} kWh</div>
            </div>
            <div className="stat-card">
              <span className="panel__sub">Grid Exported</span>
              <div className="stat-card__val">{fmtNum(sumExp, 2)} kWh</div>
            </div>
            <div className="stat-card">
              <span className="panel__sub">Grid Outages</span>
              <div className="stat-card__val">{monthOutages.length}</div>
              <span className="field-hint">
                {totalOutageMin > 0 ? `${fmtDuration(totalOutageMin)} total` : 'None recorded'}
              </span>
            </div>
          </div>

          {financials && (
            <div className="kv-list" style={{ marginTop: 16 }}>
              <div className="kv-row">
                <span className="kv-label">Estimated Cycle Energy Charge</span>
                <span className="kv-value tabular">{financials.currency} {financials.cycleEnergyCost.toLocaleString()}</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Fixed Charge + Tax ({financials.taxPct}%)</span>
                <span className="kv-value tabular">
                  {financials.currency} {(financials.fixedChargeMonthly + financials.cycleTaxAmount).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Projected 30-Day Bill (Est.)</span>
                <span className="kv-value tabular">{financials.currency} {(financials.projectedMonthlyBill ?? 0).toLocaleString()}</span>
              </div>
            </div>
          )}

          {monthDays.length > 0 && (
            <div className="table-scroll" style={{ marginTop: 18 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>PV Yield (kWh)</th>
                    <th>Grid Import (kWh)</th>
                    <th>Grid Export (kWh)</th>
                  </tr>
                </thead>
                <tbody>
                  {monthDays.map((d) => (
                    <tr key={d.date}>
                      <td className="tabular">{d.date}</td>
                      <td className="tabular">{fmtNum(d.pvYieldKwh, 2)}</td>
                      <td className="tabular">{fmtNum(d.gridImportKwh, 2)}</td>
                      <td className="tabular">{fmtNum(d.gridExportKwh, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 18 }}>
            Generated locally by Livoltek Open · All energy figures come directly from stored inverter telemetry; financial numbers are estimates from your configured tariff.
          </div>
        </div>
      </div>
    </dialog>
  );
}
