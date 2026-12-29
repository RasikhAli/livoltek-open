import type { DashboardSnapshot, TariffConfig } from '../../server/types';

export interface FinancialSummary {
  currency: string;
  importCostToday: number;
  exportCreditToday: number;
  solarSavingsToday: number;
  netCostToday: number;
  projectedMonthlyBill: number | null;
  projectedEnergyOnly: number | null;
  fixedChargeMonthly: number;
  taxPct: number;
  cycleStartDate: string;
  cycleDaysElapsed: number;
  cycleEnergyCost: number;
  cycleTaxAmount: number;
  cycleProjectedTotal: number | null;
  netMeteringCarryCredit: number;
  daysSampled: number;
  effectiveImportRate: number;
  usedPeakWeighting: boolean;
}

function isPeakHour(hour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return false;
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  // Overnight wrap (e.g. 22 -> 6)
  return hour >= startHour || hour < endHour;
}

/**
 * Pure financial estimator strictly using user-configured tariff values.
 * Returns null if tariff is disabled or importRate <= 0 (zero hardcoded prices).
 */
export function calculateFinancials(
  snapshot: DashboardSnapshot,
  tariff: TariffConfig | null | undefined
): FinancialSummary | null {
  if (!tariff || !tariff.enabled || tariff.importRate <= 0) {
    return null;
  }

  const { energyToday, powerCurve, dailyHistory } = snapshot;
  const gridImportKwh = Math.max(0, energyToday.gridImportKwh ?? 0);
  const gridExportKwh = Math.max(0, energyToday.gridExportKwh ?? 0);
  const pvYieldKwh = Math.max(0, energyToday.pvYieldKwh ?? 0);

  let importCostToday = gridImportKwh * tariff.importRate;
  let usedPeakWeighting = false;

  if (tariff.peakEnabled && tariff.peakRate > 0 && powerCurve.length >= 2) {
    let peakKwh = 0;
    let offPeakKwh = 0;
    for (let i = 0; i < powerCurve.length; i++) {
      const pt = powerCurve[i];
      if (pt.gridKw <= 0) continue;
      const dtH = i > 0 ? Math.min(0.5, Math.max(0.01, (pt.ts - powerCurve[i - 1].ts) / 3_600_000)) : 5 / 60;
      const h = new Date(pt.ts).getHours();
      if (isPeakHour(h, tariff.peakStartHour, tariff.peakEndHour)) {
        peakKwh += pt.gridKw * dtH;
      } else {
        offPeakKwh += pt.gridKw * dtH;
      }
    }
    const totalMeasured = peakKwh + offPeakKwh;
    if (totalMeasured > 0.01) {
      const peakShare = peakKwh / totalMeasured;
      const weightedRate = peakShare * tariff.peakRate + (1 - peakShare) * tariff.importRate;
      importCostToday = gridImportKwh * weightedRate;
      usedPeakWeighting = true;
    }
  }

  const effectiveImportRate = gridImportKwh > 0 ? importCostToday / gridImportKwh : tariff.importRate;
  const exportCreditToday =
    tariff.netMetering && tariff.exportRate > 0 ? gridExportKwh * tariff.exportRate : 0;

  const selfConsumedSolarKwh = Math.max(0, pvYieldKwh - gridExportKwh);
  const solarSavingsToday = selfConsumedSolarKwh * tariff.importRate;
  const netCostToday = importCostToday - exportCreditToday;

  const validDays = dailyHistory.filter(
    (d) => d.gridImportKwh !== null || d.gridExportKwh !== null
  );
  const fixedChargeMonthly = Math.max(0, tariff.fixedCharge ?? 0);
  const taxPct = Math.max(0, Math.min(100, tariff.taxPct ?? 0));
  const cycleDay = Math.max(1, Math.min(28, Math.round(tariff.billingCycleDay ?? 1)));

  // Determine start date of active billing cycle
  const now = new Date();
  const cycleStart = new Date(
    now.getFullYear(),
    now.getDate() >= cycleDay ? now.getMonth() : now.getMonth() - 1,
    cycleDay
  );
  const cycleStartDate = `${cycleStart.getFullYear()}-${String(cycleStart.getMonth() + 1).padStart(2, '0')}-${String(cycleStart.getDate()).padStart(2, '0')}`;
  const cycleDaysElapsed = Math.max(1, Math.floor((now.getTime() - cycleStart.getTime()) / 86_400_000) + 1);

  let cycleEnergyCost = 0;
  let cycleExportCredit = 0;
  for (const d of validDays) {
    if (d.date < cycleStartDate) continue;
    const imp = Math.max(0, d.gridImportKwh ?? 0) * tariff.importRate;
    const exp =
      tariff.netMetering && tariff.exportRate > 0
        ? Math.max(0, d.gridExportKwh ?? 0) * tariff.exportRate
        : 0;
    cycleEnergyCost += imp - exp;
    cycleExportCredit += exp;
  }
  const cycleTaxAmount = Math.max(0, (cycleEnergyCost + fixedChargeMonthly) * (taxPct / 100));
  const netMeteringCarryCredit =
    tariff.netMetering && cycleEnergyCost < 0 ? Number(Math.abs(cycleEnergyCost).toFixed(2)) : 0;

  let projectedEnergyOnly: number | null = null;
  let projectedMonthlyBill: number | null = null;
  if (validDays.length > 0) {
    const avgNet =
      validDays.reduce((sum, d) => {
        const imp = Math.max(0, d.gridImportKwh ?? 0) * tariff.importRate;
        const exp =
          tariff.netMetering && tariff.exportRate > 0
            ? Math.max(0, d.gridExportKwh ?? 0) * tariff.exportRate
            : 0;
        return sum + (imp - exp);
      }, 0) / validDays.length;
    projectedEnergyOnly = Math.round(avgNet * 30);
    const subtotal = avgNet * 30 + fixedChargeMonthly;
    const taxed = subtotal > 0 ? subtotal * (1 + taxPct / 100) : subtotal;
    projectedMonthlyBill = Math.round(taxed);
  }

  return {
    currency: tariff.currency || 'PKR',
    importCostToday: Number(importCostToday.toFixed(2)),
    exportCreditToday: Number(exportCreditToday.toFixed(2)),
    solarSavingsToday: Number(solarSavingsToday.toFixed(2)),
    netCostToday: Number(netCostToday.toFixed(2)),
    projectedMonthlyBill,
    projectedEnergyOnly,
    fixedChargeMonthly: Number(fixedChargeMonthly.toFixed(2)),
    taxPct: Number(taxPct.toFixed(2)),
    cycleStartDate,
    cycleDaysElapsed,
    cycleEnergyCost: Number(cycleEnergyCost.toFixed(2)),
    cycleTaxAmount: Number(cycleTaxAmount.toFixed(2)),
    cycleProjectedTotal: projectedMonthlyBill,
    netMeteringCarryCredit: cycleExportCredit > 0 ? netMeteringCarryCredit : 0,
    daysSampled: validDays.length,
    effectiveImportRate: Number(effectiveImportRate.toFixed(2)),
    usedPeakWeighting,
  };
}
