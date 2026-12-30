import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HistoryStore } from '../server/historyStore';

const tmpDirs: string[] = [];

function createTempStore(): HistoryStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'livoltek-test-'));
  tmpDirs.push(dir);
  return new HistoryStore(path.join(dir, 'history.db'));
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore locked WAL on Windows after close
    }
  }
});

describe('HistoryStore', () => {
  it('persists power samples and daily energy rollups and reports stats', () => {
    const store = createTempStore();
    expect(store.backend).toBe('sqlite');

    const now = Date.now();
    store.upsertPowerSamplesBatch('dev-1', [
      { ts: now - 300_000, timeLabel: '12:00', pvKw: 2.1, loadKw: 1.0, gridKw: -1.1, batteryKw: 0, socPct: 80 },
      { ts: now, timeLabel: '12:05', pvKw: 2.4, loadKw: 1.1, gridKw: -1.3, batteryKw: 0, socPct: 82 },
    ]);
    store.upsertDailyEnergy('dev-1', {
      date: '2026-12-30',
      label: 'Dec 30',
      pvYieldKwh: 14.2,
      gridImportKwh: 3.1,
      gridExportKwh: 6.4,
    });

    const daily = store.getDailyHistory('dev-1', 30);
    expect(daily).toHaveLength(1);
    expect(daily[0].pvYieldKwh).toBe(14.2);

    const stats = store.getStats('dev-1');
    expect(stats.sampleCount).toBe(2);
    expect(stats.dailyCount).toBe(1);
    store.close();
  });

  it('detects grid outage start, tracks min SoC & max load, and closes on recovery', () => {
    const store = createTempStore();
    const t0 = 1_798_560_000_000;

    // Normal mains -> no outage
    expect(store.recordOutageState('dev-1', t0, false, 70, 0.8).transitioned).toBeNull();

    // Grid drops -> started
    const start = store.recordOutageState('dev-1', t0 + 10_000, true, 68, 1.1);
    expect(start.transitioned).toBe('started');
    expect(start.event?.active).toBe(true);

    // Ongoing -> updates min SoC & peak load
    const mid = store.recordOutageState('dev-1', t0 + 130_000, true, 54, 2.3);
    expect(mid.transitioned).toBeNull();
    expect(mid.event?.minSocPct).toBe(54);
    expect(mid.event?.maxLoadKw).toBe(2.3);

    // Grid restored -> ended
    const end = store.recordOutageState('dev-1', t0 + 310_000, false, 50, 1.0);
    expect(end.transitioned).toBe('ended');
    expect(end.event?.active).toBe(false);
    expect(end.event?.durationSec).toBe(300);

    const outages = store.getOutages('dev-1');
    expect(outages).toHaveLength(1);
    expect(outages[0].minSocPct).toBe(54);
    expect(outages[0].maxLoadKw).toBe(2.3);
    store.close();
  });

  it('prunes samples older than 365 days', () => {
    const store = createTempStore();
    const now = Date.now();
    store.upsertPowerSample('dev-1', {
      ts: now - 400 * 86_400_000,
      timeLabel: '00:00',
      pvKw: 0,
      loadKw: 0.5,
      gridKw: 0.5,
      batteryKw: 0,
      socPct: 50,
    });
    store.upsertPowerSample('dev-1', {
      ts: now,
      timeLabel: '12:00',
      pvKw: 1.5,
      loadKw: 0.5,
      gridKw: -1.0,
      batteryKw: 0,
      socPct: 80,
    });
    store.pruneOld(now);
    expect(store.getStats('dev-1').sampleCount).toBe(1);
    store.close();
  });

  it('clearAlerts removes only alert_events and preserves samples, daily rollups, and outages', () => {
    const store = createTempStore();
    const now = Date.now();
    store.upsertPowerSample('dev-1', {
      ts: now,
      timeLabel: '12:00',
      pvKw: 2.0,
      loadKw: 1.0,
      gridKw: 0,
      batteryKw: 1.0,
      socPct: 80,
    });
    store.upsertDailyEnergy('dev-1', {
      date: '2026-12-30',
      label: 'Dec 30',
      pvYieldKwh: 8.5,
      gridImportKwh: 2.0,
      gridExportKwh: 0,
    });
    store.recordOutageState('dev-1', now, true, 75, 1.2);
    store.recordAlert('dev-1', {
      id: 'a-1',
      kind: 'stale_data',
      severity: 'warning',
      title: 'Telemetry Delayed',
      body: 'test',
      ts: now,
    });
    store.recordAlert('dev-1', {
      id: 'a-2',
      kind: 'low_battery',
      severity: 'warning',
      title: 'Battery Low',
      body: 'test',
      ts: now,
    });

    const cleared = store.clearAlerts('dev-1');
    expect(cleared).toBe(2);
    expect(store.getAlerts('dev-1')).toHaveLength(0);
    const stats = store.getStats('dev-1');
    expect(stats.sampleCount).toBe(1);
    expect(stats.dailyCount).toBe(1);
    expect(stats.outageCount).toBe(1);
    expect(stats.alertCount).toBe(0);
    store.close();
  });
});
