import { describe, expect, it } from 'vitest';
import type { DashboardSnapshot, TariffConfig } from '../server/types';
import { calculateFinancials } from '../src/analytics/financial';

function makeSnapshot(overrides: Partial<DashboardSnapshot> = {}): DashboardSnapshot {
  const base = Date.UTC(2026, 5, 15, 0, 0, 0);
  return {
    configured: true,
    mode: 'portal',
    site: { name: 'Test', stationId: '99999', pvCapacityKwp: 6, timezone: 'UTC' },
    connection: { status: 'connected', lastSuccessAt: base, lastAttemptAt: base, error: null, nextRetryAt: null, consecutiveFailures: 0 },
    device: {
      model: 'GF1-6K248S3',
      sn: 'GF10000TEST00001',
      runningStatus: 'Normal',
      statusCode: 100,
      inverterTempC: 35,
      workMode: 'Self-Use',
      firmwareArm: null,
      wifiVersion: null,
      busVoltageV: null,
      wifiSignalPct: null,
    },
    powerFlow: { pvKw: 0, loadKw: 1, gridKw: 1, batteryKw: 0, gridDirection: 'importing', batteryDirection: 'idle' },
    energyToday: {
      pvYieldKwh: 10,
      loadConsumptionKwh: 12,
      gridExportKwh: 4,
      gridImportKwh: 6,
      batteryChargeKwh: 2,
      batteryDischargeKwh: 2,
      selfSufficiencyPct: 50,
      selfConsumptionPct: 60,
      monthPvKwh: 100,
      totalPvKwh: 1000,
    },
    pvStrings: [],
    grid: {
      phaseA: { voltageV: 230, currentA: 4 },
      phaseB: { voltageV: null, currentA: null },
      phaseC: { voltageV: null, currentA: null },
      frequencyHz: 50,
      activePowerKw: 1,
      apparentPowerVa: 1000,
      epsVoltageV: null,
      epsCurrentA: null,
      epsFrequencyHz: null,
      epsPowerKw: null,
    },
    battery: {
      socPct: 50,
      voltageV: 51,
      currentA: 0,
      powerKw: 0,
      minTempC: null,
      maxTempC: null,
      maxCellVoltageV: null,
      minCellVoltageV: null,
      capacityAh: null,
      cycles: null,
      chemistry: null,
      serial: null,
    },
    alarms: { activeCount: 0, records: [] },
    powerCurve: [],
    dailyHistory: [
      { date: '2026-06-14', label: 'Jun 14', pvYieldKwh: 10, loadConsumptionKwh: 12, gridExportKwh: 4, gridImportKwh: 6 },
      { date: '2026-06-15', label: 'Jun 15', pvYieldKwh: 14, loadConsumptionKwh: 10, gridExportKwh: 6, gridImportKwh: 2 },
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
  dailySolarGoalKwh: null,
};

describe('calculateFinancials', () => {
  it('returns null when tariff is disabled or importRate is zero', () => {
    expect(calculateFinancials(makeSnapshot(), null)).toBeNull();
    expect(calculateFinancials(makeSnapshot(), { ...baseTariff, enabled: false })).toBeNull();
    expect(calculateFinancials(makeSnapshot(), { ...baseTariff, importRate: 0 })).toBeNull();
  });

  it('computes flat PKR import cost and solar savings without net metering', () => {
    const res = calculateFinancials(makeSnapshot(), baseTariff);
    expect(res).not.toBeNull();
    expect(res!.currency).toBe('PKR');
    expect(res!.importCostToday).toBe(300); // 6 * 50
    expect(res!.exportCreditToday).toBe(0); // net metering off
    expect(res!.solarSavingsToday).toBe(300); // (10 - 4) * 50
    expect(res!.netCostToday).toBe(300);
    expect(res!.projectedMonthlyBill).toBe(6000); // avg((300 + 100)/2) * 30
    expect(res!.daysSampled).toBe(2);
    expect(res!.usedPeakWeighting).toBe(false);
  });

  it('applies net metering export credits when enabled', () => {
    const res = calculateFinancials(makeSnapshot(), { ...baseTariff, netMetering: true });
    expect(res!.exportCreditToday).toBe(80); // 4 * 20
    expect(res!.netCostToday).toBe(220); // 300 - 80
    // Day 1: 300 - 80 = 220, Day 2: 100 - 120 = -20 -> avg = 100 -> 30d = 3000
    expect(res!.projectedMonthlyBill).toBe(3000);
  });

  it('weights import cost using peak/off-peak power curve samples', () => {
    const offPeak1 = new Date(2026, 5, 15, 10, 0, 0).getTime();
    const offPeak2 = new Date(2026, 5, 15, 10, 30, 0).getTime();
    const peak1 = new Date(2026, 5, 15, 19, 0, 0).getTime();
    const peak2 = new Date(2026, 5, 15, 19, 30, 0).getTime();

    const snap = makeSnapshot({
      powerCurve: [
        { ts: offPeak1, timeLabel: '10:00', pvKw: 0, loadKw: 2, gridKw: 2, batteryKw: 0, socPct: 50 },
        { ts: offPeak2, timeLabel: '10:30', pvKw: 0, loadKw: 2, gridKw: 2, batteryKw: 0, socPct: 50 },
        { ts: peak1, timeLabel: '19:00', pvKw: 0, loadKw: 2, gridKw: 2, batteryKw: 0, socPct: 50 },
        { ts: peak2, timeLabel: '19:30', pvKw: 0, loadKw: 2, gridKw: 2, batteryKw: 0, socPct: 50 },
      ],
    });

    const res = calculateFinancials(snap, { ...baseTariff, peakEnabled: true, peakRate: 70 });
    expect(res!.usedPeakWeighting).toBe(true);
    expect(res!.effectiveImportRate).toBeGreaterThan(50);
    expect(res!.effectiveImportRate).toBeLessThan(70);
  });

  it('applies monthly fixed charge and tax percentage to projected bill', () => {
    const res = calculateFinancials(makeSnapshot(), {
      ...baseTariff,
      fixedCharge: 1000,
      taxPct: 10,
      billingCycleDay: 1,
    });
    // avgNet = 200/day -> 30d energy = 6000 + 1000 fixed = 7000 * 1.10 = 7700
    expect(res!.projectedEnergyOnly).toBe(6000);
    expect(res!.fixedChargeMonthly).toBe(1000);
    expect(res!.taxPct).toBe(10);
    expect(res!.projectedMonthlyBill).toBe(7700);
  });
});
