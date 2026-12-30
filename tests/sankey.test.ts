import { describe, expect, it } from 'vitest';
import { buildEnergySankey } from '../src/analytics/sankey';

describe('buildEnergySankey', () => {
  it('returns empty model when all energy totals are zero or null', () => {
    const model = buildEnergySankey({
      pvYieldKwh: null,
      loadConsumptionKwh: 0,
      gridExportKwh: 0,
      gridImportKwh: 0,
      batteryChargeKwh: 0,
      batteryDischargeKwh: 0,
      selfSufficiencyPct: null,
      selfConsumptionPct: null,
      monthPvKwh: null,
      totalPvKwh: null,
    });
    expect(model.hasData).toBe(false);
    expect(model.links).toHaveLength(0);
  });

  it('allocates PV, battery, and grid flows accurately and marks every link inferred', () => {
    const model = buildEnergySankey({
      pvYieldKwh: 15,
      loadConsumptionKwh: 14,
      gridExportKwh: 4,
      gridImportKwh: 3,
      batteryChargeKwh: 3,
      batteryDischargeKwh: 3,
      selfSufficiencyPct: 79,
      selfConsumptionPct: 73,
      monthPvKwh: 100,
      totalPvKwh: 1000,
    });

    expect(model.hasData).toBe(true);
    expect(model.totalSourceKwh).toBe(21); // 15 + 3 + 3
    expect(model.totalSinkKwh).toBe(21); // 14 + 3 + 4
    expect(model.links.every((l) => l.basis === 'inferred')).toBe(true);

    const pvGrid = model.links.find((l) => l.id === 'pv-grid');
    const pvLoad = model.links.find((l) => l.id === 'pv-load');
    const batLoad = model.links.find((l) => l.id === 'bat-load');
    const gridBat = model.links.find((l) => l.id === 'grid-bat');

    expect(pvGrid?.kwh).toBe(4);
    expect(pvLoad?.kwh).toBe(11);
    expect(batLoad?.kwh).toBe(3);
    expect(gridBat?.kwh).toBe(3);
  });

  it('omits tiny flows below 0.05 kWh', () => {
    const model = buildEnergySankey({
      pvYieldKwh: 0.02,
      loadConsumptionKwh: 0.02,
      gridExportKwh: 0,
      gridImportKwh: 0,
      batteryChargeKwh: 0,
      batteryDischargeKwh: 0,
      selfSufficiencyPct: 100,
      selfConsumptionPct: 100,
      monthPvKwh: null,
      totalPvKwh: null,
    });
    expect(model.hasData).toBe(false);
  });

  it('accounts for unallocated grid import as explicit losses instead of dropping kWh', () => {
    const model = buildEnergySankey({
      pvYieldKwh: 7.45,
      loadConsumptionKwh: 7.65,
      gridExportKwh: 0,
      gridImportKwh: 5.7,
      batteryChargeKwh: 4.38,
      batteryDischargeKwh: 0.2,
      selfSufficiencyPct: 25,
      selfConsumptionPct: 100,
    });
    expect(model.unallocatedKwh).toBe(1.32);
    const loss = model.links.find((l) => l.id === 'grid-loss');
    expect(loss?.kwh).toBe(1.32);
    expect(loss?.to).toBe('losses');
  });
});
