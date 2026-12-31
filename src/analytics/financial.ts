import type {
  DailyHistoryPoint,
  DashboardSnapshot,
  PowerCurvePoint,
  TariffConfig,
} from '../../server/types';

export interface DailyCostChartPoint {
  date: string;
  label: string;
  actualNetCost: number | null;
  actualImportCost: number | null;
  exportCredit: number | null;
  solarSavings: number | null;
  projectedCost: number | null;
  expectedBaseline: number | null;
  cumulativeActual: number | null;
  cumulativeProjected: number | null;
  isToday: boolean;
  isFuture: boolean;
  hasData: boolean;
  usedPeakWeighting: boolean;
}

export interface MonthlyCostChartPoint {
  monthKey: string;
  label: string;
  actualCost: number;
  exportCredit: number;
  solarSavings: number;
  projectedExtra: number;
  daysCount: number;
  isCurrent: boolean;
}

export interface FinancialSummary {
  currency: string;
  importCostToday: number;
  exportCreditToday: number;
  solarSavingsToday: number;
  netCostToday: number;
  projectedMonthlyBill: number | null;
  projectedEnergyOnly: number | null;
  expectedDailyCost: number | null;
  fixedChargeMonthly: number;
  taxPct: number;
  cycleStartDate: string;
  cycleEndDate: string;
  cycleDaysElapsed: number;
  daysInCycle: number;
  remainingDays: number;
  cycleEnergyCost: number;
  cycleSolarSavings: number;
  cycleExportCredit: number;
  cycleTaxAmount: number;
  cycleProjectedTotal: number | null;
  netMeteringCarryCredit: number;
  daysSampled: number;
  completedDaysCount: number;
  projectionConfidence: 'high' | 'medium' | 'low';
  monthlyBudget: number | null;
  budgetDailyTarget: number | null;
  budgetVariancePct: number | null;
  effectiveImportRate: number;
  usedPeakWeighting: boolean;
  dailySeries: DailyCostChartPoint[];
  monthlySeries: MonthlyCostChartPoint[];
}

function isPeakHour(hour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return false;
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  // Overnight wrap (e.g. 22 -> 6)
  return hour >= startHour || hour < endHour;
}

function rateForHour(hour: number, tariff: TariffConfig): number {
  if (tariff.peakEnabled && tariff.peakRate > 0 && isPeakHour(hour, tariff.peakStartHour, tariff.peakEndHour)) {
    return tariff.peakRate;
  }
  return tariff.importRate;
}

function fmtDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtShortLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function fmtMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

function parseDayHour(pt: PowerCurvePoint): number {
  if (pt.timeLabel && /^\d{2}:\d{2}/.test(pt.timeLabel)) {
    const h = Number(pt.timeLabel.slice(0, 2));
    if (h >= 0 && h < 24) return h;
  }
  return new Date(pt.ts).getHours();
}

interface DayCostResult {
  importKwh: number;
  exportKwh: number;
  pvKwh: number;
  importCost: number;
  exportCredit: number;
  netCost: number;
  solarSavings: number;
  usedPeakWeighting: boolean;
}

/**
 * Single consistent cost calculator used identically for Today, Billing Cycle,
 * Daily Cost Chart, Monthly Chart, and Projections.
 *
 * Strictly counts ONLY grid import minus net-metering export credit as electricity cost.
 * Solar PV self-consumption (including solar later stored/discharged from battery) is
 * counted exclusively as Solar Savings — never added to the bill.
 */
function computeDayCost(
  importKwhRaw: number,
  exportKwhRaw: number,
  pvKwhRaw: number,
  tariff: TariffConfig,
  opts?: {
    hourlyImportKwh?: number[];
    hourlyExportKwh?: number[];
    hourlyPvKwh?: number[];
    powerCurve?: PowerCurvePoint[];
  }
): DayCostResult {
  const importKwh = Math.max(0, importKwhRaw);
  const exportKwh = Math.max(0, exportKwhRaw);
  const pvKwh = Math.max(0, pvKwhRaw);
  const exportRate = tariff.netMetering && tariff.exportRate > 0 ? tariff.exportRate : 0;

  // Priority 1: Exact 24-hour energy buckets (recalculates instantly if user changes peak window!)
  if (opts?.hourlyImportKwh && opts.hourlyImportKwh.length === 24) {
    let rawImpCost = 0;
    let rawImpSum = 0;
    let rawSav = 0;
    let rawSelfSum = 0;
    let usedPeak = false;

    for (let h = 0; h < 24; h++) {
      const impH = Math.max(0, opts.hourlyImportKwh[h] ?? 0);
      const expH = Math.max(0, opts.hourlyExportKwh?.[h] ?? 0);
      const pvH = Math.max(0, opts.hourlyPvKwh?.[h] ?? 0);
      const rateH = rateForHour(h, tariff);
      if (rateH !== tariff.importRate && impH > 0) usedPeak = true;
      rawImpCost += impH * rateH;
      rawImpSum += impH;
      const selfH = Math.max(0, pvH - expH);
      rawSav += selfH * rateH;
      rawSelfSum += selfH;
    }

    const effectiveImpRate = rawImpSum > 0.005 ? rawImpCost / rawImpSum : tariff.importRate;
    const importCost = importKwh * effectiveImpRate;
    const exportCredit = exportKwh * exportRate;
    const selfConsumedTotal = Math.max(0, pvKwh - exportKwh);
    const effectiveSavRate = rawSelfSum > 0.005 ? rawSav / rawSelfSum : tariff.importRate;
    const solarSavings = selfConsumedTotal * effectiveSavRate;

    return {
      importKwh,
      exportKwh,
      pvKwh,
      importCost,
      exportCredit,
      netCost: importCost - exportCredit,
      solarSavings,
      usedPeakWeighting: usedPeak,
    };
  }

  // Priority 2: Interval-weighted rate from live powerCurve (uses user wall-clock hour from timeLabel)
  let importCost = importKwh * tariff.importRate;
  let solarSavings = Math.max(0, pvKwh - exportKwh) * tariff.importRate;
  let usedPeakWeighting = false;

  if (tariff.peakEnabled && tariff.peakRate > 0 && opts?.powerCurve && opts.powerCurve.length >= 2) {
    let peakImp = 0;
    let offPeakImp = 0;
    let peakPv = 0;
    let offPeakPv = 0;
    const curve = opts.powerCurve;
    for (let i = 0; i < curve.length; i++) {
      const pt = curve[i];
      if (pt.missing) continue;
      const dtH = i > 0 ? Math.min(0.5, Math.max(0.01, (pt.ts - curve[i - 1].ts) / 3_600_000)) : 5 / 60;
      const h = parseDayHour(pt);
      const isPeak = isPeakHour(h, tariff.peakStartHour, tariff.peakEndHour);
      if (pt.gridKw > 0) {
        if (isPeak) peakImp += pt.gridKw * dtH;
        else offPeakImp += pt.gridKw * dtH;
      }
      if (pt.pvKw > 0) {
        if (isPeak) peakPv += pt.pvKw * dtH;
        else offPeakPv += pt.pvKw * dtH;
      }
    }
    const totImp = peakImp + offPeakImp;
    if (totImp > 0.01) {
      const peakShare = peakImp / totImp;
      const weightedRate = peakShare * tariff.peakRate + (1 - peakShare) * tariff.importRate;
      importCost = importKwh * weightedRate;
      usedPeakWeighting = true;
    }
    const totPv = peakPv + offPeakPv;
    if (totPv > 0.01) {
      const pvPeakShare = peakPv / totPv;
      const weightedPvRate = pvPeakShare * tariff.peakRate + (1 - pvPeakShare) * tariff.importRate;
      solarSavings = Math.max(0, pvKwh - exportKwh) * weightedPvRate;
    }
  }

  const exportCredit = exportKwh * exportRate;
  return {
    importKwh,
    exportKwh,
    pvKwh,
    importCost,
    exportCredit,
    netCost: importCost - exportCredit,
    solarSavings,
    usedPeakWeighting,
  };
}

/**
 * Pure financial estimator strictly using user-configured tariff values.
 * Returns null if tariff is disabled or importRate <= 0 (zero hardcoded prices).
 */
export function calculateFinancials(
  snapshot: DashboardSnapshot,
  tariff: TariffConfig | null | undefined,
  nowRef: Date | number = Date.now()
): FinancialSummary | null {
  if (!tariff || !tariff.enabled || tariff.importRate <= 0) {
    return null;
  }

  const now = nowRef instanceof Date ? nowRef : new Date(nowRef);
  const todayStr = fmtDateKey(now);
  const currentMonthKey = todayStr.slice(0, 7);

  const { energyToday, powerCurve, dailyHistory } = snapshot;
  const todayImportKwh = Math.max(0, energyToday.gridImportKwh ?? 0);
  const todayExportKwh = Math.max(0, energyToday.gridExportKwh ?? 0);
  const todayPvKwh = Math.max(0, energyToday.pvYieldKwh ?? 0);

  // Merge historical days with today's live energy so Today, Cycle, and Chart ALWAYS agree.
  const dayMap = new Map<string, DailyHistoryPoint>();
  for (const d of dailyHistory) {
    dayMap.set(d.date, d);
  }
  const existingToday = dayMap.get(todayStr);
  const todayHasLive =
    energyToday.gridImportKwh !== null ||
    energyToday.gridExportKwh !== null ||
    energyToday.pvYieldKwh !== null;

  const todayHourlyImport = existingToday?.hourlyImportKwh;
  const todayCost = computeDayCost(todayImportKwh, todayExportKwh, todayPvKwh, tariff, {
    hourlyImportKwh: todayHourlyImport,
    hourlyExportKwh: existingToday?.hourlyExportKwh,
    hourlyPvKwh: existingToday?.hourlyPvKwh,
    powerCurve,
  });

  if (todayHasLive) {
    dayMap.set(todayStr, {
      date: todayStr,
      label: existingToday?.label || fmtShortLabel(todayStr),
      pvYieldKwh: todayPvKwh,
      gridImportKwh: todayImportKwh,
      gridExportKwh: todayExportKwh,
      hourlyImportKwh: todayHourlyImport,
      hourlyExportKwh: existingToday?.hourlyExportKwh,
      hourlyPvKwh: existingToday?.hourlyPvKwh,
    });
  }

  const effectiveImportRate =
    todayImportKwh > 0 ? todayCost.importCost / todayImportKwh : tariff.importRate;

  const fixedChargeMonthly = Math.max(0, tariff.fixedCharge ?? 0);
  const taxPct = Math.max(0, Math.min(100, tariff.taxPct ?? 0));
  const cycleDay = Math.max(1, Math.min(28, Math.round(tariff.billingCycleDay ?? 1)));
  const monthlyBudget =
    tariff.monthlyBudget && tariff.monthlyBudget > 0 ? tariff.monthlyBudget : null;

  // Determine exact active billing cycle start & end dates
  const cycleStart = new Date(
    now.getFullYear(),
    now.getDate() >= cycleDay ? now.getMonth() : now.getMonth() - 1,
    cycleDay
  );
  const nextCycleStart = new Date(cycleStart.getFullYear(), cycleStart.getMonth() + 1, cycleDay);
  const cycleEnd = new Date(nextCycleStart.getTime() - 86_400_000);
  const cycleStartDate = fmtDateKey(cycleStart);
  const cycleEndDate = fmtDateKey(cycleEnd);
  const daysInCycle = Math.max(
    28,
    Math.round((nextCycleStart.getTime() - cycleStart.getTime()) / 86_400_000)
  );
  const cycleDaysElapsed = Math.max(
    1,
    Math.min(
      daysInCycle,
      Math.floor(
        (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
          cycleStart.getTime()) /
          86_400_000
      ) + 1
    )
  );
  const remainingDays = Math.max(0, daysInCycle - cycleDaysElapsed);

  // Compute exact cost for every known day using the single shared helper
  const computedByDate = new Map<string, DayCostResult>();
  for (const [dateKey, d] of dayMap.entries()) {
    if (d.gridImportKwh === null && d.gridExportKwh === null && d.pvYieldKwh === null) continue;
    if (dateKey === todayStr) {
      computedByDate.set(dateKey, todayCost);
    } else {
      computedByDate.set(
        dateKey,
        computeDayCost(
          d.gridImportKwh ?? 0,
          d.gridExportKwh ?? 0,
          d.pvYieldKwh ?? 0,
          tariff,
          {
            hourlyImportKwh: d.hourlyImportKwh,
            hourlyExportKwh: d.hourlyExportKwh,
            hourlyPvKwh: d.hourlyPvKwh,
          }
        )
      );
    }
  }

  let cycleEnergyCost = 0;
  let cycleSolarSavings = 0;
  let cycleExportCredit = 0;
  let cycleDaysWithData = 0;
  const completedCycleDays: DayCostResult[] = [];

  for (const [dateKey, c] of computedByDate.entries()) {
    if (dateKey < cycleStartDate || dateKey > cycleEndDate) continue;
    cycleEnergyCost += c.netCost;
    cycleSolarSavings += c.solarSavings;
    cycleExportCredit += c.exportCredit;
    cycleDaysWithData++;
    if (dateKey < todayStr) {
      completedCycleDays.push(c);
    }
  }

  // Fallback for historical datasets whose dates fall outside the current calendar cycle
  const allComputed = Array.from(computedByDate.values());
  const daysSampled = cycleDaysWithData > 0 ? cycleDaysWithData : allComputed.length;

  let expectedDailyCost: number | null = null;
  let projectedEnergyOnly: number | null = null;
  let projectedMonthlyBill: number | null = null;
  let completedDaysCount = completedCycleDays.length;

  if (completedCycleDays.length > 0) {
    expectedDailyCost =
      completedCycleDays.reduce((sum, d) => sum + d.netCost, 0) / completedCycleDays.length;
    projectedEnergyOnly = Math.round(cycleEnergyCost + expectedDailyCost * remainingDays);
  } else if (cycleDaysWithData > 0) {
    // Only today has data so far — keep projection honest and flag low confidence
    expectedDailyCost = cycleEnergyCost / cycleDaysWithData;
    projectedEnergyOnly = Math.round(cycleEnergyCost + expectedDailyCost * remainingDays);
  } else if (allComputed.length > 0) {
    completedDaysCount = allComputed.length;
    expectedDailyCost = allComputed.reduce((sum, d) => sum + d.netCost, 0) / allComputed.length;
    projectedEnergyOnly = Math.round(expectedDailyCost * daysInCycle);
  }

  if (projectedEnergyOnly !== null) {
    const subtotal = projectedEnergyOnly + fixedChargeMonthly;
    const taxed = subtotal > 0 ? subtotal * (1 + taxPct / 100) : subtotal;
    projectedMonthlyBill = Math.round(taxed);
  }

  const projectionConfidence: 'high' | 'medium' | 'low' =
    completedDaysCount >= 10 ? 'high' : completedDaysCount >= 3 ? 'medium' : 'low';

  const cycleTaxAmount = Math.max(0, (cycleEnergyCost + fixedChargeMonthly) * (taxPct / 100));
  const netMeteringCarryCredit =
    tariff.netMetering && cycleEnergyCost < 0 ? Number(Math.abs(cycleEnergyCost).toFixed(2)) : 0;

  const budgetDailyTarget =
    monthlyBudget !== null
      ? Number(
          (
            Math.max(0, monthlyBudget / (1 + taxPct / 100) - fixedChargeMonthly) / daysInCycle
          ).toFixed(2)
        )
      : null;

  const expectedBaseline = budgetDailyTarget ?? (expectedDailyCost !== null ? Number(expectedDailyCost.toFixed(2)) : null);

  const budgetVariancePct =
    monthlyBudget !== null && projectedMonthlyBill !== null
      ? Number((((projectedMonthlyBill - monthlyBudget) / monthlyBudget) * 100).toFixed(1))
      : null;

  // Build daily series covering every single day of the active billing cycle
  const dailySeries: DailyCostChartPoint[] = [];
  let runningActual = 0;
  let runningProjected = 0;

  for (let i = 0; i < daysInCycle; i++) {
    const dt = new Date(cycleStart.getFullYear(), cycleStart.getMonth(), cycleStart.getDate() + i);
    const key = fmtDateKey(dt);
    const isToday = key === todayStr;
    const isFuture = key > todayStr;
    const c = computedByDate.get(key);

    if (c && !isFuture) {
      runningActual += c.netCost;
      runningProjected += c.netCost;
      dailySeries.push({
        date: key,
        label: fmtShortLabel(key),
        actualNetCost: Number(c.netCost.toFixed(2)),
        actualImportCost: Number(c.importCost.toFixed(2)),
        exportCredit: Number(c.exportCredit.toFixed(2)),
        solarSavings: Number(c.solarSavings.toFixed(2)),
        projectedCost: null,
        expectedBaseline,
        cumulativeActual: Number(runningActual.toFixed(2)),
        cumulativeProjected: Number(runningProjected.toFixed(2)),
        isToday,
        isFuture: false,
        hasData: true,
        usedPeakWeighting: c.usedPeakWeighting,
      });
    } else if (isFuture) {
      const est = expectedDailyCost !== null ? Number(Math.max(0, expectedDailyCost).toFixed(2)) : null;
      if (est !== null) runningProjected += est;
      dailySeries.push({
        date: key,
        label: fmtShortLabel(key),
        actualNetCost: null,
        actualImportCost: null,
        exportCredit: null,
        solarSavings: null,
        projectedCost: est,
        expectedBaseline,
        cumulativeActual: null,
        cumulativeProjected: est !== null ? Number(runningProjected.toFixed(2)) : null,
        isToday: false,
        isFuture: true,
        hasData: false,
        usedPeakWeighting: false,
      });
    } else {
      // Past day in cycle with no recorded data yet
      dailySeries.push({
        date: key,
        label: fmtShortLabel(key),
        actualNetCost: null,
        actualImportCost: null,
        exportCredit: null,
        solarSavings: null,
        projectedCost: null,
        expectedBaseline,
        cumulativeActual: cycleDaysWithData > 0 ? Number(runningActual.toFixed(2)) : null,
        cumulativeProjected: cycleDaysWithData > 0 ? Number(runningProjected.toFixed(2)) : null,
        isToday,
        isFuture: false,
        hasData: false,
        usedPeakWeighting: false,
      });
    }
  }

  // Build monthly aggregation across all stored history
  const monthBuckets = new Map<
    string,
    { actualCost: number; exportCredit: number; solarSavings: number; daysCount: number }
  >();
  for (const [dateKey, c] of computedByDate.entries()) {
    const mk = dateKey.slice(0, 7);
    const cur = monthBuckets.get(mk) ?? {
      actualCost: 0,
      exportCredit: 0,
      solarSavings: 0,
      daysCount: 0,
    };
    cur.actualCost += c.netCost;
    cur.exportCredit += c.exportCredit;
    cur.solarSavings += c.solarSavings;
    cur.daysCount += 1;
    monthBuckets.set(mk, cur);
  }
  const daysInCurrentCalMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const remainingCalDays = Math.max(0, daysInCurrentCalMonth - now.getDate());

  const monthlySeries: MonthlyCostChartPoint[] = Array.from(monthBuckets.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([mk, b]) => {
      const isCurrent = mk === currentMonthKey;
      const projectedExtra =
        isCurrent && expectedDailyCost !== null && remainingCalDays > 0
          ? Number(Math.max(0, expectedDailyCost * remainingCalDays).toFixed(2))
          : 0;
      return {
        monthKey: mk,
        label: fmtMonthLabel(mk),
        actualCost: Number(b.actualCost.toFixed(2)),
        exportCredit: Number(b.exportCredit.toFixed(2)),
        solarSavings: Number(b.solarSavings.toFixed(2)),
        projectedExtra,
        daysCount: b.daysCount,
        isCurrent,
      };
    });

  return {
    currency: tariff.currency || 'PKR',
    importCostToday: Number(todayCost.importCost.toFixed(2)),
    exportCreditToday: Number(todayCost.exportCredit.toFixed(2)),
    solarSavingsToday: Number(todayCost.solarSavings.toFixed(2)),
    netCostToday: Number(todayCost.netCost.toFixed(2)),
    projectedMonthlyBill,
    projectedEnergyOnly,
    expectedDailyCost: expectedDailyCost !== null ? Number(expectedDailyCost.toFixed(2)) : null,
    fixedChargeMonthly: Number(fixedChargeMonthly.toFixed(2)),
    taxPct: Number(taxPct.toFixed(2)),
    cycleStartDate,
    cycleEndDate,
    cycleDaysElapsed,
    daysInCycle,
    remainingDays,
    cycleEnergyCost: Number(cycleEnergyCost.toFixed(2)),
    cycleSolarSavings: Number(cycleSolarSavings.toFixed(2)),
    cycleExportCredit: Number(cycleExportCredit.toFixed(2)),
    cycleTaxAmount: Number(cycleTaxAmount.toFixed(2)),
    cycleProjectedTotal: projectedMonthlyBill,
    netMeteringCarryCredit: cycleExportCredit > 0 ? netMeteringCarryCredit : 0,
    daysSampled,
    completedDaysCount,
    projectionConfidence,
    monthlyBudget,
    budgetDailyTarget,
    budgetVariancePct,
    effectiveImportRate: Number(effectiveImportRate.toFixed(2)),
    usedPeakWeighting: todayCost.usedPeakWeighting,
    dailySeries,
    monthlySeries,
  };
}
