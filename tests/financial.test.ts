import { describe, expect, it } from 'vitest';
import type { DashboardSnapshot, TariffConfig } from '../server/types';
import { calculateFinancials } from '../src/analytics/financial';

function makeSnapshot(overrides: Partial<DashboardSnapshot> = {}): DashboardSnapshot {
  const base = Date.UTC(2026, 5, 15, 0, 0, 0);
  return {
    configured: true,
    mode: 'portal',
    site: {
      id: '99999',
      name: 'Test',
      type: 'Solar + Storage',
      status: 'Online',
      pvCapacityKwp: 6,
      country: 'Pakistan',
      timezone: 'UTC',
      onlineDevices: 1,
      hasAlarm: false,
      updatedAt: base,
    },
    connection: {
      status: 'connected',
      lastSuccessAt: base,
      lastAttemptAt: base,
      error: null,
      nextRetryAt: null,
      tokenExpiresAt: null,
      endpointsOk: 4,
      endpointsTotal: 4,
    },
    device: {
      id: '1',
      model: 'GF1-6K248S3',
      sn: 'GF10000TEST00001',
      manufacturer: 'Livoltek',
      runningStatus: 'Normal',
      commStatus: 'Online',
      inverterTempC: 35,
      workMode: 'Self-Use',
      firmware: null,
      bmsVersion: null,
      wifiVersion: null,
      busVoltageV: null,
      wifiSignalPct: null,
      ratedPowerKw: 6.2,
      updatedAt: base,
    },
    powerFlow: {
      pvKw: 0,
      pvStatus: 'Idle',
      loadKw: 1,
      loadStatus: 'Consuming',
      loadVoltageV: 230,
      loadCurrentA: 4,
      gridKw: 1,
      gridStatus: 'Importing',
      batteryKw: 0,
      batteryStatus: 'Idle',
      batterySoc: 50,
      evKw: null,
      evStatus: null,
      timestamp: base,
      gridDirection: 'importing',
      batteryDirection: 'idle',
    },
    energyToday: {
      pvYieldKwh: 10,
      loadConsumptionKwh: 12,
      gridExportKwh: 4,
      gridImportKwh: 6,
      batteryChargeKwh: 2,
      batteryDischargeKwh: 2,
      selfSufficiencyPct: 50,
      selfConsumptionPct: 60,
    },
    energyTotals: {
      monthKwh: 100,
      yearKwh: 500,
      lifetimeKwh: 1000,
      lifetimeLoadKwh: 900,
      co2SavedKg: null,
      treesSaved: null,
      coalSavedKg: null,
    },
    pvStrings: [],
    acGrid: {
      phases: [
        { phase: 'A', voltageV: 230, currentA: 4 },
        { phase: 'B', voltageV: null, currentA: null },
        { phase: 'C', voltageV: null, currentA: null },
      ],
      frequencyHz: 50,
      activePowerKw: 1,
      apparentPowerVa: 1000,
    },
    eps: {
      voltageV: null,
      currentA: null,
      frequencyHz: null,
      activePowerKw: null,
      apparentPowerVa: null,
    },
    battery: {
      socPct: 50,
      voltageV: 51,
      currentA: 0,
      powerKw: 0,
      bmsCapacityAh: null,
      estimatedCapacityKwh: null,
      capacitySource: 'none',
      cycleCount: null,
      batteryType: null,
      batterySn: null,
      minTempC: null,
      maxTempC: null,
      cellMaxV: null,
      cellMinV: null,
      timeToFullMin: null,
      timeToEmptyMin: null,
      limits: {
        source: 'config',
        mainsDischargeMinSocPct: null,
        mainsRecoverySocPct: null,
        offGridOp1MinSocPct: null,
        offGridMinSocPct: null,
        mainsLowVoltageV: null,
        mainsRecoveryVoltageV: null,
        offGridLowVoltageV: null,
        offGridOp1LowVoltageV: null,
        overvoltageV: null,
        maxChargeVoltageV: null,
        floatChargeVoltageV: null,
        eqChargeVoltageV: null,
        maxChargeCurrentA: null,
        maxMainsChargeCurrentA: null,
        ratedBatteryCount: null,
        outputPriorityRaw: null,
        chargingPriorityRaw: null,
        activeCutoffSocPct: 10,
        activeCutoffLabel: 'Config Reserve (10%)',
      },
    },
    alarms: { total: 0, records: [] },
    powerCurve: [],
    dailyHistory: [
      { date: '2026-06-14', label: 'Jun 14', pvYieldKwh: 10, gridExportKwh: 4, gridImportKwh: 6 },
      { date: '2026-06-15', label: 'Jun 15', pvYieldKwh: 14, gridExportKwh: 6, gridImportKwh: 2 },
    ],
    ...overrides,
  };
}

const baseTariff: TariffConfig = {
  enabled: true,
  currency: 'PKR',
  importRate: 50,
  exportRate: 20,
  netMetering: false,
  peakEnabled: false,
  peakRate: 70,
  peakStartHour: 18,
  peakEndHour: 22,
};

const REF_DATE = new Date(2026, 5, 15, 20, 0, 0); // Jun 15, 2026

describe('calculateFinancials', () => {
  it('returns null when tariff is disabled or importRate is zero', () => {
    expect(calculateFinancials(makeSnapshot(), null, REF_DATE)).toBeNull();
    expect(calculateFinancials(makeSnapshot(), { ...baseTariff, enabled: false }, REF_DATE)).toBeNull();
    expect(calculateFinancials(makeSnapshot(), { ...baseTariff, importRate: 0 }, REF_DATE)).toBeNull();
  });

  it('computes flat PKR import cost and solar savings without net metering', () => {
    const res = calculateFinancials(makeSnapshot(), baseTariff, REF_DATE);
    expect(res).not.toBeNull();
    expect(res!.currency).toBe('PKR');
    expect(res!.importCostToday).toBe(300); // 6 * 50
    expect(res!.exportCreditToday).toBe(0); // net metering off
    expect(res!.solarSavingsToday).toBe(300); // (10 - 4) * 50
    expect(res!.netCostToday).toBe(300);
    // Cycle-to-date: Jun 14 (300) + Jun 15 live (300) = 600
    expect(res!.cycleEnergyCost).toBe(600);
    expect(res!.cycleEnergyCost).toBeGreaterThanOrEqual(res!.netCostToday);
    // Remaining 15 days * avg completed day (300) = 4500 -> projected = 600 + 4500 = 5100
    expect(res!.expectedDailyCost).toBe(300);
    expect(res!.projectedMonthlyBill).toBe(5100);
    expect(res!.daysInCycle).toBe(30);
    expect(res!.remainingDays).toBe(15);
    expect(res!.dailySeries).toHaveLength(30);
  });

  it('applies net metering export credits consistently across today, cycle, and projection', () => {
    const res = calculateFinancials(makeSnapshot(), { ...baseTariff, netMetering: true }, REF_DATE);
    expect(res!.exportCreditToday).toBe(80); // 4 * 20
    expect(res!.netCostToday).toBe(220); // 300 - 80
    // Jun 14 completed = 220, Jun 15 live = 220 -> 440 + 15 * 220 = 3740
    expect(res!.cycleEnergyCost).toBe(440);
    expect(res!.projectedMonthlyBill).toBe(3740);
  });

  it('applies peak weighting consistently to BOTH Today and Billing Cycle using powerCurve or 24h buckets', () => {
    const hourlyImp = new Array<number>(24).fill(0);
    hourlyImp[10] = 3; // 3 kWh off-peak @ 50 = 150
    hourlyImp[19] = 3; // 3 kWh peak @ 70 = 210 -> total 360 (60 PKR/kWh avg)

    const snap = makeSnapshot({
      dailyHistory: [
        {
          date: '2026-06-15',
          label: 'Jun 15',
          pvYieldKwh: 10,
          gridImportKwh: 6,
          gridExportKwh: 4,
          hourlyImportKwh: hourlyImp,
        },
      ],
    });

    const res = calculateFinancials(snap, { ...baseTariff, peakEnabled: true, peakRate: 70 }, REF_DATE);
    expect(res!.usedPeakWeighting).toBe(true);
    expect(res!.effectiveImportRate).toBe(60);
    expect(res!.importCostToday).toBe(360);
    // Crucial regression: cycle energy cost MUST include today's peak surcharge (never < today!)
    expect(res!.cycleEnergyCost).toBe(360);
    expect(res!.projectionConfidence).toBe('low');
  });

  it('applies monthly fixed charge, tax %, and budget target variance', () => {
    const res = calculateFinancials(
      makeSnapshot(),
      {
        ...baseTariff,
        fixedCharge: 1000,
        taxPct: 10,
        billingCycleDay: 1,
        monthlyBudget: 6000,
      },
      REF_DATE
    );
    // Energy = 5100 + 1000 fixed = 6100 * 1.10 = 6710
    expect(res!.projectedEnergyOnly).toBe(5100);
    expect(res!.fixedChargeMonthly).toBe(1000);
    expect(res!.taxPct).toBe(10);
    expect(res!.projectedMonthlyBill).toBe(6710);
    expect(res!.monthlyBudget).toBe(6000);
    expect(res!.budgetVariancePct).toBeGreaterThan(0);
    expect(res!.budgetDailyTarget).toBeGreaterThan(0);
  });

  it('groups multi-month history into monthlySeries cleanly', () => {
    const snap = makeSnapshot({
      dailyHistory: [
        { date: '2026-05-20', label: 'May 20', pvYieldKwh: 12, gridImportKwh: 8, gridExportKwh: 2 },
        { date: '2026-05-21', label: 'May 21', pvYieldKwh: 10, gridImportKwh: 4, gridExportKwh: 0 },
        { date: '2026-06-14', label: 'Jun 14', pvYieldKwh: 14, gridImportKwh: 6, gridExportKwh: 4 },
      ],
    });
    const res = calculateFinancials(snap, baseTariff, REF_DATE);
    expect(res!.monthlySeries).toHaveLength(2);
    expect(res!.monthlySeries[0].monthKey).toBe('2026-05');
    expect(res!.monthlySeries[0].actualCost).toBe(600); // (8 + 4) * 50
    expect(res!.monthlySeries[0].isCurrent).toBe(false);
    expect(res!.monthlySeries[1].monthKey).toBe('2026-06');
    expect(res!.monthlySeries[1].isCurrent).toBe(true);
    expect(res!.monthlySeries[1].projectedExtra).toBeGreaterThan(0);
  });
});
