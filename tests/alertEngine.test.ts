import { describe, expect, it, vi } from 'vitest';
import { AlertEngine } from '../server/alertEngine';
import { DEFAULT_ALERTS } from '../server/configStore';
import { buildUnconfiguredSnapshot } from '../server/normalizer';
import type { AlertConfig, DashboardSnapshot } from '../server/types';

function makeSnapshot(overrides: Partial<DashboardSnapshot> = {}): DashboardSnapshot {
  const base = buildUnconfiguredSnapshot();
  return {
    ...base,
    configured: true,
    site: { ...base.site, name: 'Test Home' },
    device: { ...base.device, model: 'GF1-6K248S3', runningStatus: 'Normal' },
    battery: { ...base.battery, socPct: 60 },
    powerFlow: { ...base.powerFlow, timestamp: 1_000_000 },
    ...overrides,
  };
}

describe('AlertEngine', () => {
  it('emits outage start/end events and delivers webhook', async () => {
    const sender = vi.fn(async () => true);
    const engine = new AlertEngine(sender);
    const cfg: AlertConfig = { ...DEFAULT_ALERTS, webhookUrl: 'https://example.com/hook', cooldownMin: 5 };

    const snap = makeSnapshot({ device: { ...makeSnapshot().device, runningStatus: 'Off-Grid (EPS)' } });
    const started = await engine.evaluate(snap, cfg, 'started', 1_000_000);
    expect(started).toHaveLength(1);
    expect(started[0].kind).toBe('outage_start');
    expect(started[0].webhookSent).toBe(true);
    expect(sender).toHaveBeenCalledTimes(1);

    const ended = await engine.evaluate(makeSnapshot(), cfg, 'ended', 1_060_000);
    expect(ended).toHaveLength(1);
    expect(ended[0].kind).toBe('outage_end');
  });

  it('respects cooldowns and ignores existing active alarms on first run', async () => {
    const sender = vi.fn(async () => true);
    const engine = new AlertEngine(sender);
    const cfg: AlertConfig = { ...DEFAULT_ALERTS, lowBatteryPct: 25, cooldownMin: 15 };

    // Seed initial active alarm (must NOT spam on startup)
    const withAlarm = makeSnapshot({
      alarms: {
        total: 1,
        records: [{ name: 'PV undervoltage', code: 'bit6', type: 'Notice', status: 'Active', time: 't1', event: 'bit6' }],
      },
    });
    expect(await engine.evaluate(withAlarm, cfg, null, 1_000_000)).toHaveLength(0);

    // Same alarm again -> still silent
    expect(await engine.evaluate(withAlarm, cfg, null, 1_060_000)).toHaveLength(0);

    // New alarm appears -> fires
    const withNewAlarm = makeSnapshot({
      alarms: {
        total: 2,
        records: [
          { name: 'PV undervoltage', code: 'bit6', type: 'Notice', status: 'Active', time: 't1', event: 'bit6' },
          { name: 'Grid fault', code: 'bit2', type: 'Fault', status: 'Active', time: 't2', event: 'bit2' },
        ],
      },
    });
    const fired = await engine.evaluate(withNewAlarm, cfg, null, 1_120_000);
    expect(fired).toHaveLength(1);
    expect(fired[0].kind).toBe('fault_alarm');
    expect(fired[0].severity).toBe('critical');

    // Low battery crossing -> fires once
    const low = makeSnapshot({ battery: { ...makeSnapshot().battery, socPct: 22 } });
    const lowEv = await engine.evaluate(low, cfg, null, 1_200_000);
    expect(lowEv).toHaveLength(1);
    expect(lowEv[0].kind).toBe('low_battery');

    // Staying low -> no spam
    expect(await engine.evaluate(low, cfg, null, 1_300_000)).toHaveLength(0);
  });

  it('does not false-alert at 6 minutes and triggers stale alert after >15 minutes', async () => {
    const engine = new AlertEngine(async () => false);
    const cfg: AlertConfig = { ...DEFAULT_ALERTS, cooldownMin: 10 };
    const stale = makeSnapshot({ powerFlow: { ...makeSnapshot().powerFlow, timestamp: 1_000_000 } });
    // Livoltek portal updates every ~5 min — 6 min must NOT trigger a false stale alert
    expect(await engine.evaluate(stale, cfg, null, 1_000_000 + 6 * 60_000)).toHaveLength(0);
    // 16 min MUST trigger stale alert
    const ev = await engine.evaluate(stale, cfg, null, 1_000_000 + 16 * 60_000);
    expect(ev).toHaveLength(1);
    expect(ev[0].kind).toBe('stale_data');
  });
});
