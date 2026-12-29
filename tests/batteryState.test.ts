import { describe, expect, it } from 'vitest';
import type { BatteryLimits } from '../server/types';
import { evaluateBatteryState } from '../src/analytics/batteryState';

const inverterLimits: BatteryLimits = {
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
  activeCutoffSocPct: 50,
  activeCutoffLabel: 'On-Grid Cutoff (50%)',
};

describe('evaluateBatteryState', () => {
  it('correctly identifies 21% on-grid as 29% BELOW 50% cutoff (never "within 3%")', () => {
    const res = evaluateBatteryState(21, inverterLimits, 'Normal', 10);
    expect(res.status).toBe('below_cutoff');
    expect(res.diffFromCutoffPct).toBe(-29);
    expect(res.applicableCutoffPct).toBe(50);
    expect(res.summary).toContain('29% below');
    expect(res.summary).toContain('90%');
    expect(res.severity).toBe('warning');
  });

  it('handles at_cutoff accurately when current SoC equals cutoff', () => {
    const res = evaluateBatteryState(50, inverterLimits, 'Normal', 10);
    expect(res.status).toBe('at_cutoff');
    expect(res.diffFromCutoffPct).toBe(0);
    expect(res.summary).toContain('At On-Grid Cutoff (50%)');
  });

  it('handles approaching_cutoff off-grid with critical severity within 3%', () => {
    const res = evaluateBatteryState(22, inverterLimits, 'Off-Grid (EPS)', 10);
    expect(res.status).toBe('approaching_cutoff');
    expect(res.applicableCutoffPct).toBe(20);
    expect(res.diffFromCutoffPct).toBe(2);
    expect(res.diffFromOp1Pct).toBe(0);
    expect(res.severity).toBe('critical');
    expect(res.summary).toContain('2% above');
  });

  it('handles above_cutoff cleanly when comfortably charged', () => {
    const res = evaluateBatteryState(78, inverterLimits, 'Normal', 10);
    expect(res.status).toBe('above_cutoff');
    expect(res.diffFromCutoffPct).toBe(28);
    expect(res.severity).toBe('ok');
  });

  it('does not falsely assert an active cutoff when operating mode is offline/unknown', () => {
    const res = evaluateBatteryState(21, inverterLimits, 'Offline', 10);
    expect(res.status).toBe('unknown');
    expect(res.applicableCutoffPct).toBeNull();
    expect(res.isUnknownMode).toBe(true);
  });

  it('falls back to configured reserve when inverter registers are unavailable', () => {
    const res = evaluateBatteryState(18, null, 'Normal', 15);
    expect(res.reserveSource).toBe('config');
    expect(res.applicableCutoffPct).toBe(15);
    expect(res.status).toBe('approaching_cutoff');
    expect(res.diffFromCutoffPct).toBe(3);
  });
});
