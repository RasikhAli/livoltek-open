import { describe, expect, it } from 'vitest';
import type { DashboardSnapshot, PublicConfig } from '../server/types';
import { generateInsights } from '../src/analytics/insights';

function makeSnapshot(overrides: Partial<DashboardSnapshot> = {}): DashboardSnapshot {
  const now = Date.UTC(2026, 5, 15, 12, 0, 0);
  return {
    configured: true,
    mode: 'portal',
    site: { name: 'Test', stationId: '99999', pvCapacityKwp: 6, timezone: 'UTC' },
    connection: { status: 'connected', lastSuccessAt: now, lastAttemptAt: now, error: null, nextRetryAt: null, consecutiveFailures: 0 },
    device: {
      model: 'GF1-6K248S3',
      sn: 'GF10000TEST00001',
      runningStatus: 'Normal',
      statusCode: 100,
      inverterTempC: 35,
      workMode: 'Self-Use',
      firmwareArm: 'v1.0',
      wifiVersion: 'v1.0',
      busVoltageV: 360,
      wifiSignalPct: 75,
    },
    powerFlow: {
      pvKw: 3.0,
      loadKw: 1.5,
      gridKw: -1.0,
      batteryKw: 0.5,
      gridDirection: 'exporting',
      batteryDirection: 'charging',
    },
    energyToday: {
      pvYieldKwh: 12.0,
      loadConsumptionKwh: 8.0,
      gridExportKwh: 3.5,
      gridImportKwh: 0.5,
      batteryChargeKwh: 2.0,
      batteryDischargeKwh: 1.0,
      selfSufficiencyPct: 94,
      selfConsumptionPct: 71,
      monthPvKwh: 100,
      totalPvKwh: 1000,
    },
    pvStrings: [],
    grid: {
      phaseA: { voltageV: 230, currentA: 4 },
      phaseB: { voltageV: null, currentA: null },
      phaseC: { voltageV: null, currentA: null },
      frequencyHz: 50,
      activePowerKw: 1.0,
      apparentPowerVa: 1000,
      epsVoltageV: null,
      epsCurrentA: null,
      epsFrequencyHz: null,
      epsPowerKw: null,
    },
    battery: {
      socPct: 75,
      voltageV: 52.0,
      currentA: 9.5,
      powerKw: 0.5,
      minTempC: 25,
      maxTempC: 28,
      maxCellVoltageV: null,
      minCellVoltageV: null,
      capacityAh: 100,
      cycles: 40,
      chemistry: 'LiFePO4',
      serial: null,
    },
    alarms: { activeCount: 0, records: [] },
    powerCurve: [],
    dailyHistory: [],
    ...overrides,
  };
}

function makeConfig(overrides: Partial<PublicConfig> = {}): PublicConfig {
  return {
    configured: true,
    mode: 'portal',
    portalEmail: 'user@example.com',
    portalServer: 'global',
    stationId: '99999',
    inverterSn: 'GF10000TEST00001',
    pollIntervalSec: 10,
    batteryReserveSoc: 15,
    tariff: {
      enabled: false,
      currency: 'PKR',
      importRate: 0,
      exportRate: 0,
      netMetering: false,
      peakEnabled: false,
      peakRate: 0,
      peakStartHour: 18,
      peakEndHour: 22,
      dailySolarGoalKwh: null,
    },
    ...overrides,
  };
}

describe('generateInsights', () => {
  it('flags disconnected telemetry as critical', () => {
    const snap = makeSnapshot({
      connection: {
        status: 'disconnected',
        lastSuccessAt: null,
        lastAttemptAt: Date.now(),
        error: 'Network timeout',
        nextRetryAt: null,
        consecutiveFailures: 3,
      },
    });
    const result = generateInsights(snap, makeConfig());
    expect(result.some((i) => i.id === 'conn-offline' && i.severity === 'critical')).toBe(true);
  });

  it('flags stale telemetry when last sync exceeds threshold', () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);
    const snap = makeSnapshot({
      connection: {
        status: 'connected',
        lastSuccessAt: now - 5 * 60_000,
        lastAttemptAt: now,
        error: null,
        nextRetryAt: null,
        consecutiveFailures: 0,
      },
    });
    const result = generateInsights(snap, makeConfig(), now);
    expect(result.some((i) => i.id === 'conn-stale' && i.severity === 'warning')).toBe(true);
  });

  it('flags off-grid EPS operation and suppresses positive independence banner', () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);
    const snap = makeSnapshot({
      device: { ...makeSnapshot().device, runningStatus: 'Off-Grid (EPS)' },
      powerFlow: { ...makeSnapshot().powerFlow, batteryDirection: 'discharging', batteryKw: 1.2 },
    });
    const result = generateInsights(snap, makeConfig(), now);
    expect(result.some((i) => i.id === 'grid-outage')).toBe(true);
    expect(result.some((i) => i.id === 'solar-independence')).toBe(false);
  });

  it('flags low reserve and elevated discharge rate', () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);
    const snap = makeSnapshot({
      battery: { ...makeSnapshot().battery, socPct: 17 },
      powerFlow: { ...makeSnapshot().powerFlow, batteryDirection: 'discharging', batteryKw: 2.5 },
    });
    const result = generateInsights(snap, makeConfig({ batteryReserveSoc: 15 }), now);
    expect(result.some((i) => i.id === 'bat-critical-reserve')).toBe(true);
    expect(result.some((i) => i.id === 'bat-high-discharge')).toBe(true);
  });

  it('warns explicitly when off-grid SoC approaches inverter OP1 cutoff', () => {
    const now = Date.UTC(2026, 5, 15, 20, 0, 0);
    const snap = makeSnapshot({
      device: { ...makeSnapshot().device, runningStatus: 'Off-Grid (EPS)' },
      battery: {
        ...makeSnapshot().battery,
        socPct: 26,
        limits: {
          source: 'inverter',
          mainsDischargeMinSocPct: 50,
          mainsRecoverySocPct: 90,
          offGridOp1MinSocPct: 22,
          offGridMinSocPct: 20,
          mainsLowVoltageV: 51.5,
          mainsRecoveryVoltageV: 53.5,
          offGridLowVoltageV: 42.0,
          offGridOp1LowVoltageV: 44.0,
          overvoltageV: 63.0,
          maxChargeVoltageV: 56.4,
          floatChargeVoltageV: 54.0,
          eqChargeVoltageV: 57.0,
          maxChargeCurrentA: 40,
          maxMainsChargeCurrentA: 30,
          ratedBatteryCount: 4,
          outputPriorityRaw: '2',
          chargingPriorityRaw: '3',
          activeCutoffSocPct: 20,
          activeCutoffLabel: 'Off-Grid Cutoff (20%)',
        },
      },
    });
    const result = generateInsights(snap, makeConfig(), now);
    expect(result.some((i) => i.id === 'bat-op1-cutoff' && i.severity === 'warning')).toBe(true);
  });

  it('flags high inverter temperature', () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);
    const snapWarn = makeSnapshot({
      device: { ...makeSnapshot().device, inverterTempC: 58 },
    });
    const snapCrit = makeSnapshot({
      device: { ...makeSnapshot().device, inverterTempC: 67 },
    });
    expect(generateInsights(snapWarn, makeConfig(), now).some((i) => i.id === 'inv-temp-warn')).toBe(true);
    expect(generateInsights(snapCrit, makeConfig(), now).some((i) => i.id === 'inv-temp-crit')).toBe(true);
  });

  it('adds nighttime PV undervoltage context without hiding nominal/alarm awareness', () => {
    const night = new Date(2026, 5, 15, 22, 0, 0).getTime();
    const snap = makeSnapshot({
      powerFlow: { ...makeSnapshot().powerFlow, pvKw: 0 },
      alarms: {
        activeCount: 1,
        records: [
          {
            id: '1',
            time: night,
            code: 'PV_UV',
            name: 'PV undervoltage',
            status: 'active',
            type: 'alarm',
          },
        ],
      },
    });
    const result = generateInsights(snap, makeConfig(), night);
    expect(result.some((i) => i.id === 'pv-night-context' && i.severity === 'info')).toBe(true);
  });

  it('reports nominal status when everything is balanced and independence is below 70%', () => {
    const night = new Date(2026, 5, 15, 21, 0, 0).getTime();
    const snap = makeSnapshot({
      connection: { ...makeSnapshot().connection, lastSuccessAt: night },
      energyToday: { ...makeSnapshot().energyToday, selfSufficiencyPct: 45 },
    });
    const result = generateInsights(snap, makeConfig(), night);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('all-nominal');
  });

  it('emits inv-logger-offline warning instead of all-nominal when inverter reports Offline', () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);
    const snap = makeSnapshot({
      connection: { ...makeSnapshot().connection, lastSuccessAt: now },
      device: { ...makeSnapshot().device, runningStatus: 'Offline' },
      energyToday: { ...makeSnapshot().energyToday, selfSufficiencyPct: 45 },
    });
    const result = generateInsights(snap, makeConfig(), now);
    expect(result.some((i) => i.id === 'inv-logger-offline' && i.severity === 'warning')).toBe(true);
    expect(result.some((i) => i.id === 'all-nominal')).toBe(false);
  });
});
