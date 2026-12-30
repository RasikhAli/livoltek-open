import type { DashboardSnapshot } from '../../server/types';

export type SankeyNodeId = 'solar' | 'battery_in' | 'grid_in' | 'load' | 'battery_out' | 'grid_out' | 'losses';

export interface SankeyLink {
  id: string;
  from: 'solar' | 'battery_in' | 'grid_in';
  to: 'load' | 'battery_out' | 'grid_out' | 'losses';
  kwh: number;
  basis: 'measured' | 'inferred';
  colorVar: string;
}

export interface SankeyModel {
  links: SankeyLink[];
  hasData: boolean;
  totalSourceKwh: number;
  totalSinkKwh: number;
  unallocatedKwh: number;
}

/**
 * Builds today's source -> sink energy distribution model.
 * Explicitly distinguishes measured vs inferred distribution paths so users
 * never confuse algebraic estimates with direct sub-meter measurements.
 */
export function buildEnergySankey(
  energyToday: DashboardSnapshot['energyToday']
): SankeyModel {
  const pv = Math.max(0, energyToday.pvYieldKwh ?? 0);
  const batOut = Math.max(0, energyToday.batteryDischargeKwh ?? 0);
  const gridIn = Math.max(0, energyToday.gridImportKwh ?? 0);

  const load = Math.max(0, energyToday.loadConsumptionKwh ?? 0);
  const batIn = Math.max(0, energyToday.batteryChargeKwh ?? 0);
  const gridOut = Math.max(0, energyToday.gridExportKwh ?? 0);

  const links: SankeyLink[] = [];

  // Allocate PV first to export (when grid export occurs), then home load, then battery charge
  let pvRem = pv;
  let loadRem = load;
  let batInRem = batIn;
  let gridOutRem = gridOut;

  if (pvRem > 0 && gridOutRem > 0) {
    const kwh = Math.min(pvRem, gridOutRem);
    links.push({
      id: 'pv-grid',
      from: 'solar',
      to: 'grid_out',
      kwh: Number(kwh.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--energy-export)',
    });
    pvRem -= kwh;
    gridOutRem -= kwh;
  }

  if (pvRem > 0 && loadRem > 0) {
    const kwh = Math.min(pvRem, loadRem);
    links.push({
      id: 'pv-load',
      from: 'solar',
      to: 'load',
      kwh: Number(kwh.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--energy-solar)',
    });
    pvRem -= kwh;
    loadRem -= kwh;
  }

  if (pvRem > 0 && batInRem > 0) {
    const kwh = Math.min(pvRem, batInRem);
    links.push({
      id: 'pv-bat',
      from: 'solar',
      to: 'battery_out',
      kwh: Number(kwh.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--energy-battery)',
    });
    pvRem -= kwh;
    batInRem -= kwh;
  }

  // Allocate Battery Discharge to remaining Load
  let batOutRem = batOut;
  if (batOutRem > 0 && loadRem > 0) {
    const kwh = Math.min(batOutRem, loadRem);
    links.push({
      id: 'bat-load',
      from: 'battery_in',
      to: 'load',
      kwh: Number(kwh.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--energy-battery)',
    });
    batOutRem -= kwh;
    loadRem -= kwh;
  }

  // Allocate Grid Import to remaining Load and then Battery Charge
  let gridInRem = gridIn;
  if (gridInRem > 0 && loadRem > 0) {
    const kwh = Math.min(gridInRem, loadRem);
    links.push({
      id: 'grid-load',
      from: 'grid_in',
      to: 'load',
      kwh: Number(kwh.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--energy-import)',
    });
    gridInRem -= kwh;
    loadRem -= kwh;
  }

  if (gridInRem > 0 && batInRem > 0) {
    const kwh = Math.min(gridInRem, batInRem);
    links.push({
      id: 'grid-bat',
      from: 'grid_in',
      to: 'battery_out',
      kwh: Number(kwh.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--energy-import)',
    });
    gridInRem -= kwh;
    batInRem -= kwh;
  }

  // Never silently drop unaccounted kWh (e.g., inverter conversion / standby losses or rounding drift)
  let unallocatedKwh = 0;
  if (gridInRem >= 0.05) {
    links.push({
      id: 'grid-loss',
      from: 'grid_in',
      to: 'losses',
      kwh: Number(gridInRem.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--ink-muted)',
    });
    unallocatedKwh += gridInRem;
  }
  if (pvRem >= 0.05) {
    links.push({
      id: 'pv-loss',
      from: 'solar',
      to: 'losses',
      kwh: Number(pvRem.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--ink-muted)',
    });
    unallocatedKwh += pvRem;
  }
  if (batOutRem >= 0.05) {
    links.push({
      id: 'bat-loss',
      from: 'battery_in',
      to: 'losses',
      kwh: Number(batOutRem.toFixed(2)),
      basis: 'inferred',
      colorVar: 'var(--ink-muted)',
    });
    unallocatedKwh += batOutRem;
  }

  const nonTiny = links.filter((l) => l.kwh >= 0.05);
  return {
    links: nonTiny,
    hasData: nonTiny.length > 0,
    totalSourceKwh: Number((pv + batOut + gridIn).toFixed(2)),
    totalSinkKwh: Number((load + batIn + gridOut).toFixed(2)),
    unallocatedKwh: Number(unallocatedKwh.toFixed(2)),
  };
}
