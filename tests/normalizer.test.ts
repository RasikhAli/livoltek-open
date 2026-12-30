import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../server/configStore';
import {
  buildDashboardSnapshot,
  buildPortalSnapshot,
  dateKeyWithOffset,
  formatTimeLabelWithOffset,
  ianaTimezoneOffsetMin,
  parseBatteryLimits,
  parsePortalDaySample,
  parsePvStrings,
  resolveBatteryDirection,
  resolveBatterySoc,
  resolveGridDirection,
} from '../server/normalizer';
import type { ConnectionState, RawLivoltekBundle } from '../server/types';

function emptyRaw(): RawLivoltekBundle {
  return {
    powerFlow: null,
    overview: null,
    siteDetails: null,
    storage: null,
    hisPowerflow: null,
    recentSolar: null,
    recentUtility: null,
    social: null,
    deviceDetails: null,
    deviceRealtime: null,
    deviceBasic: null,
    alarms: null,
    deviceElectricity: null,
  };
}

const okConn: ConnectionState = {
  status: 'connected',
  lastSuccessAt: Date.now(),
  lastAttemptAt: Date.now(),
  nextRetryAt: Date.now() + 60_000,
  error: null,
  tokenExpiresAt: null,
  endpointsOk: 10,
  endpointsTotal: 10,
};

describe('resolveBatterySoc fallback cascade', () => {
  it('prefers storage.currentSoc first', () => {
    const raw = emptyRaw();
    raw.storage = { currentSoc: '82.5' };
    raw.powerFlow = { energySoc: 70 };
    raw.deviceRealtime = { batterySoc: 65 };
    expect(resolveBatterySoc(raw)).toBe(82.5);
  });

  it('falls back to powerFlow.energySoc when storage.currentSoc is missing', () => {
    const raw = emptyRaw();
    raw.storage = { currentSoc: null };
    raw.powerFlow = { energySoc: 71.2 };
    expect(resolveBatterySoc(raw)).toBe(71.2);
  });

  it('falls back to latest storage.historyMap energySoc', () => {
    const raw = emptyRaw();
    raw.storage = {
      historyMap: {
        '1700000000000': [{ time: 1700000000000, energySoc: '55' }],
        '1700000300000': [{ time: 1700000300000, energySoc: '64.4' }],
      },
    };
    expect(resolveBatterySoc(raw)).toBe(64.4);
  });

  it('falls back to realtime.batterySoc last', () => {
    const raw = emptyRaw();
    raw.deviceRealtime = { batterySoc: '49.8' };
    expect(resolveBatterySoc(raw)).toBe(49.8);
  });
});

describe('grid and battery direction resolution', () => {
  it('resolves grid status strings and signs', () => {
    expect(resolveGridDirection('exporting', 1.2)).toBe('exporting');
    expect(resolveGridDirection('Importing', 0.8)).toBe('importing');
    expect(resolveGridDirection(null, -1.5)).toBe('exporting');
    expect(resolveGridDirection(null, 0.9)).toBe('importing');
    expect(resolveGridDirection('idel', 0)).toBe('idle');
  });

  it('resolves battery status quirks like disCharging and idel', () => {
    expect(resolveBatteryDirection('disCharging', 0.5)).toBe('discharging');
    expect(resolveBatteryDirection('charging', -0.5)).toBe('charging');
    expect(resolveBatteryDirection('idel', 0)).toBe('idle');
    expect(resolveBatteryDirection(null, -1.1)).toBe('discharging');
    expect(resolveBatteryDirection(null, 1.4)).toBe('charging');
  });
});

describe('parsePvStrings', () => {
  it('computes W and active flags from p1..p12 voltage and current', () => {
    const strings = parsePvStrings({
      p1Voltage: '350',
      p1Current: '6.0',
      p2Voltage: '0',
      p2Current: '0',
    });
    expect(strings).toHaveLength(12);
    expect(strings[0]).toEqual({
      index: 1,
      name: 'PV1',
      voltageV: 350,
      currentA: 6,
      powerW: 2100,
      active: true,
    });
    expect(strings[1].active).toBe(false);
  });
});

describe('buildDashboardSnapshot energy today fallbacks & metrics', () => {
  it('uses deviceBasic daily counters and calculates self-consumption & self-sufficiency', () => {
    const raw = emptyRaw();
    raw.powerFlow = {
      pvPower: 3.5,
      pvStatus: 'generating',
      powerGridPower: 1.2,
      powerGridStatus: 'exporting',
      loadPower: 1.8,
      loadStatus: 'consuming',
      energyPower: 0.5,
      energyStatus: 'charging',
      energySoc: 78,
    };
    raw.deviceBasic = {
      powerGenerationDay: 20,
      loadDay: 15,
      negativeDay: 8,
      positiveDay: 3,
      chargeDay: 4.5,
      dischargeDay: 2.1,
      communicationStatus: 1,
      runningStatus: '0',
    };
    raw.overview = { eoutDaily: 19.5, eoutMonth: 410, etotalToGrid: 5200 };
    raw.storage = { ' BMSCapacity ': '200', currentSoc: '80', cycleCount: 42 };
    raw.deviceRealtime = {
      batteryVoltage: '51.2',
      girdFrequency: '50.04',
      rVoltage: '232.1',
      rCurrent: '7.8',
    };

    const snap = buildDashboardSnapshot(raw, { ...DEFAULT_CONFIG, configured: true, authMode: 'openapi', siteId: 'S1' }, okConn);

    expect(snap.energyToday.pvYieldKwh).toBe(20);
    expect(snap.energyToday.loadConsumptionKwh).toBe(15);
    expect(snap.energyToday.gridExportKwh).toBe(8);
    expect(snap.energyToday.gridImportKwh).toBe(3);
    expect(snap.energyToday.selfConsumptionPct).toBe(60); // (20-8)/20
    expect(snap.energyToday.selfSufficiencyPct).toBe(80); // (15-3)/15
    expect(snap.powerFlow.gridDirection).toBe('exporting');
    expect(snap.powerFlow.gridStatus).toBe('Feed-in');
    expect(snap.battery.estimatedCapacityKwh).toBe(10.24);
    expect(snap.acGrid.frequencyHz).toBe(50.04);
    expect(snap.device.runningStatus).toBe('Normal');
    expect(snap.device.commStatus).toBe('Online');
  });

  it('falls back to overview.eoutDaily and today recentSolar/recentUtility when deviceBasic is absent', () => {
    const now = new Date();
    const compact = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate()
    ).padStart(2, '0')}`;

    const raw = emptyRaw();
    raw.overview = { eoutDaily: 14.2 };
    raw.recentSolar = [{ ts: compact, ' powerGeneration ': '13.8' }];
    raw.recentUtility = [{ ts: compact, positive: '5.1', negetive: '4.4' }];

    const snap = buildDashboardSnapshot(raw, { ...DEFAULT_CONFIG, configured: true, authMode: 'openapi', siteId: 'S2' }, okConn);
    expect(snap.energyToday.pvYieldKwh).toBe(14.2);
    expect(snap.energyToday.gridImportKwh).toBe(5.1);
    expect(snap.energyToday.gridExportKwh).toBe(4.4);
  });
});

describe('parseBatteryLimits', () => {
  const sampleParams = {
    dischargeSOCProtectionPointInMainsMode: { value: '50', factor: '1.0' },
    dischargeSOCRecoveryPointInMainsMode: { value: '90', factor: '1.0' },
    dischargeOP1SocProtectionPointOffGridMode: { value: '22', factor: '1.0' },
    dischargeSOCProtectionPointInOffGridMode: { value: '20', factor: '1.0' },
    batteryLowVoltageProtectionPointInMainsMode: { value: '51.5', factor: '0.1' },
    batteryDischargeRecoveryPointInMainsMode: { value: '53.5', factor: '0.1' },
    batteryLowVoltageProtectionPointInOffGridMode: { value: '42.0', factor: '0.1' },
    batteryLowOP1ProtectionPointOffGridMode: { value: '440', factor: '1.0' },
    batteryOvervoltageProtectionPoint: { value: '63.0', factor: '0.1' },
    maxChargingVoltage: { value: '56.4', factor: '0.1' },
    floatingChargingVoltage: { value: '54.0', factor: '0.1' },
    eqChargingVoltage: { value: '57.0', factor: '0.1' },
    maximumChargingCurrent: { value: '40.0', factor: '0.1' },
    maximumMainsChargingCurrent: { value: '30.0', factor: '0.1' },
    ratedBatteryCount: { value: '4', factor: '1.0' },
  };

  it('selects off-grid cutoff when running off-grid and scales 440 -> 44.0V', () => {
    const limits = parseBatteryLimits(sampleParams, 10, true);
    expect(limits.source).toBe('inverter');
    expect(limits.activeCutoffSocPct).toBe(20);
    expect(limits.offGridOp1MinSocPct).toBe(22);
    expect(limits.offGridOp1LowVoltageV).toBe(44.0);
    expect(limits.offGridLowVoltageV).toBe(42.0);
    expect(limits.mainsDischargeMinSocPct).toBe(50);
    expect(limits.mainsRecoverySocPct).toBe(90);
    expect(limits.ratedBatteryCount).toBe(4);
  });

  it('selects on-grid mains cutoff when grid is present', () => {
    const limits = parseBatteryLimits(sampleParams, 10, false);
    expect(limits.source).toBe('inverter');
    expect(limits.activeCutoffSocPct).toBe(50);
    expect(limits.activeCutoffLabel).toContain('50%');
  });

  it('falls back to config reserve when inverter parameters are absent', () => {
    const limits = parseBatteryLimits(null, 15, false);
    expect(limits.source).toBe('config');
    expect(limits.activeCutoffSocPct).toBe(15);
  });
});

describe('Round 2 normalizer hardening', () => {
  it('marks dropout slots with missing=true in parsePortalDaySample', () => {
    const base = '2026-12-30';
    const mk = (hhmm: string, value: number | null, original: boolean) => ({
      datetime: `${base} ${hhmm}:00`,
      value,
      original,
    });
    const series = {
      0: [mk('12:00', 0.5, true), mk('12:05', 0, false), mk('12:10', 0.8, true)],
      1: [mk('12:00', 2.1, true), mk('12:05', 0, false), mk('12:10', 2.0, true)],
      2: [mk('12:00', 1.2, true), mk('12:05', 0, false), mk('12:10', 1.1, true)],
      3: [mk('12:00', 0.0, true), mk('12:05', 0, false), mk('12:10', 0.0, true)],
      6: [mk('12:00', 88, true), mk('12:05', null, false), mk('12:10', 86, true)],
    };
    const { points } = parsePortalDaySample(series, Date.parse(`${base}T12:15:00`), true);
    expect(points).toHaveLength(3);
    expect(points[0].missing).toBeUndefined();
    expect(points[1].missing).toBe(true);
    expect(points[1].socPct).toBeNull();
    expect(points[2].missing).toBeUndefined();
  });

  it('derives battery power via BMS V×I fallback when batteryActivePower reports 0', () => {
    const info: Record<string, unknown> = {
      pvPower: 2.5,
      pvPowerUnit: 'kW',
      loadActivePower: 1.5,
      loadActivePowerUnit: 'kW',
      batteryActivePower: 0,
      batteryActivePowerUnit: 'kW',
      batteryVoltage: 53.8,
      batteryVoltageUnit: 'V',
      batteryCurrent: 14.7,
      batteryCurrentUnit: 'A',
      batteryRestSoc: 87,
      batteryStatus: '0',
    };
    const snap = buildPortalSnapshot(
      info,
      [],
      [],
      [],
      { ...DEFAULT_CONFIG, configured: true, authMode: 'portal', siteId: 'S-R2' },
      okConn
    );
    expect(snap.battery.powerSource).toBe('vi_calc');
    expect(snap.powerFlow.batteryKw).toBeCloseTo((53.8 * 14.7) / 1000, 3);
    expect(snap.powerFlow.batteryDirection).toBe('charging');
    expect(snap.powerFlow.batteryStatus).toBe('Charging');
  });

  it('handles negative BMS V×I fallback as discharging and skips fallback when inverter reports real power', () => {
    const discharging = buildPortalSnapshot(
      {
        batteryActivePower: 0,
        batteryActivePowerUnit: 'kW',
        batteryVoltage: 51.0,
        batteryVoltageUnit: 'V',
        batteryCurrent: -10.0,
        batteryCurrentUnit: 'A',
      },
      [],
      [],
      [],
      { ...DEFAULT_CONFIG, configured: true, authMode: 'portal', siteId: 'S-R2' },
      okConn
    );
    expect(discharging.battery.powerSource).toBe('vi_calc');
    expect(discharging.powerFlow.batteryKw).toBeCloseTo(0.51, 3);
    expect(discharging.powerFlow.batteryDirection).toBe('discharging');

    const reported = buildPortalSnapshot(
      {
        batteryActivePower: 1.25,
        batteryActivePowerUnit: 'kW',
        batteryVoltage: 53.0,
        batteryVoltageUnit: 'V',
        batteryCurrent: 23.0,
        batteryCurrentUnit: 'A',
      },
      [],
      [],
      [],
      { ...DEFAULT_CONFIG, configured: true, authMode: 'portal', siteId: 'S-R2' },
      okConn
    );
    expect(reported.battery.powerSource).toBe('inverter');
    expect(reported.powerFlow.batteryKw).toBe(1.25);
  });

  it('handles UTC-vs-local timezone offsets without truncating evening samples on Cloudflare Workers', () => {
    // 2026-12-30T19:30:00Z is already 2026-12-31 00:30 in Asia/Karachi (UTC+5)
    const rolloverUtc = Date.UTC(2026, 11, 30, 19, 30, 0);
    expect(dateKeyWithOffset(rolloverUtc, 0)).toBe('2026-12-30');
    expect(dateKeyWithOffset(rolloverUtc, 300)).toBe('2026-12-31');
    expect(formatTimeLabelWithOffset(rolloverUtc, 300)).toBe('00:30');
    expect(ianaTimezoneOffsetMin('Asia/Karachi', rolloverUtc)).toBe(300);
    expect(ianaTimezoneOffsetMin('UTC+05:30', rolloverUtc)).toBe(330);

    // At 20:05 PKT (15:05 UTC), Livoltek returns wall-clock strings up to 23:55
    const nowUtcMs = Date.UTC(2026, 11, 30, 15, 5, 0);
    const base = '2026-12-30';
    const mk = (hhmm: string, value: number | null, original: boolean) => ({
      datetime: `${base} ${hhmm}:00`,
      value,
      original,
    });
    const series = {
      0: [mk('15:00', 0, true), mk('19:55', -0.5, true), mk('20:05', 0, false), mk('20:10', 0, false)],
      1: [mk('15:00', 1.2, true), mk('19:55', 0, true), mk('20:05', 0, false), mk('20:10', 0, false)],
      2: [mk('15:00', 1.0, true), mk('19:55', 1.8, true), mk('20:05', 0, false), mk('20:10', 0, false)],
      3: [mk('15:00', 0, true), mk('19:55', 1.83, true), mk('20:05', 0, false), mk('20:10', 0, false)],
      6: [mk('15:00', 90, true), mk('19:55', 44, true), mk('20:05', null, false), mk('20:10', null, false)],
    };

    const parsedPkt = parsePortalDaySample(series, nowUtcMs, true, 300);
    expect(parsedPkt.points.map((p) => p.timeLabel)).toEqual(['15:00', '19:55', '20:05']);
    expect(parsedPkt.points[1].gridKw).toBe(1.83);
    expect(parsedPkt.points[1].socPct).toBe(44);

    // Even if tzOffsetMin is 0 (UTC fallback), original=true evening points must NOT be dropped
    const parsedUtcFallback = parsePortalDaySample(series, nowUtcMs, true, 0);
    expect(parsedUtcFallback.points.some((p) => p.timeLabel === '19:55' && p.gridKw === 1.83)).toBe(true);
  });
});
