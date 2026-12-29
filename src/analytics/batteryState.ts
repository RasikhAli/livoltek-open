import type { BatteryLimits } from '../../server/types';

export type BatteryReserveStatus =
  | 'below_cutoff'
  | 'at_cutoff'
  | 'approaching_cutoff'
  | 'above_cutoff'
  | 'unknown';

export interface BatteryStateEvaluation {
  socPct: number | null;
  applicableCutoffPct: number | null;
  applicableCutoffLabel: string;
  op1CutoffPct: number | null;
  recoverySocPct: number | null;
  diffFromCutoffPct: number | null; // signed: currentSOC - applicableCutoff
  diffFromOp1Pct: number | null; // signed: currentSOC - op1Cutoff
  status: BatteryReserveStatus;
  summary: string;
  severity: 'critical' | 'warning' | 'info' | 'ok';
  isOffGrid: boolean;
  isUnknownMode: boolean;
  reserveSource: 'inverter' | 'config';
}

const WARNING_MARGIN_PCT = 10;
const CRITICAL_APPROACH_PCT = 3;

/**
 * Centralized, deterministic battery threshold & signed-delta state evaluator.
 *
 * Prevents misleading wording such as describing 21% SoC as "within 3% of 50%":
 *   diff = currentSOC - applicableCutoff
 *   - diff < 0  => Below applicable cutoff (e.g. "29% below 50% on-grid cutoff")
 *   - diff === 0 => At applicable cutoff
 *   - 0 < diff <= 10 => Approaching applicable cutoff
 *   - diff > 10 => Above applicable cutoff
 */
export function evaluateBatteryState(
  socPct: number | null | undefined,
  limits: BatteryLimits | null | undefined,
  runningStatus: string,
  configReserveSoc?: number | null
): BatteryStateEvaluation {
  const statusLower = (runningStatus || '').toLowerCase();
  const isOffGrid = statusLower.includes('off-grid') || statusLower.includes('eps');
  const isUnknownMode = statusLower === 'unknown' || statusLower === 'offline';

  const reserveSource: 'inverter' | 'config' =
    limits?.source === 'inverter' ? 'inverter' : 'config';

  const fallbackReserve =
    typeof configReserveSoc === 'number' && Number.isFinite(configReserveSoc)
      ? Math.round(configReserveSoc)
      : 10;

  let applicableCutoffPct: number | null = limits?.activeCutoffSocPct ?? fallbackReserve;
  let applicableCutoffLabel = limits?.activeCutoffLabel ?? `Config Reserve (${fallbackReserve}%)`;

  if (reserveSource === 'inverter' && limits) {
    if (isOffGrid) {
      applicableCutoffPct = limits.offGridMinSocPct ?? limits.offGridOp1MinSocPct ?? fallbackReserve;
      applicableCutoffLabel =
        limits.offGridMinSocPct !== null
          ? `Off-Grid Cutoff (${limits.offGridMinSocPct}%)`
          : limits.offGridOp1MinSocPct !== null
            ? `Off-Grid OP1 Cutoff (${limits.offGridOp1MinSocPct}%)`
            : `Config Reserve (${fallbackReserve}%)`;
    } else if (isUnknownMode) {
      // Do not falsely claim one cutoff is active when inverter mode is unclear
      applicableCutoffPct = null;
      applicableCutoffLabel = 'Mode unconfirmed (all thresholds shown)';
    } else if (limits.mainsDischargeMinSocPct !== null) {
      applicableCutoffPct = limits.mainsDischargeMinSocPct;
      applicableCutoffLabel = `On-Grid Cutoff (${limits.mainsDischargeMinSocPct}%)`;
    }
  }

  const op1CutoffPct =
    reserveSource === 'inverter' && limits ? limits.offGridOp1MinSocPct : null;
  const recoverySocPct =
    reserveSource === 'inverter' && limits ? limits.mainsRecoverySocPct : null;

  if (socPct === null || socPct === undefined || !Number.isFinite(socPct)) {
    return {
      socPct: null,
      applicableCutoffPct,
      applicableCutoffLabel,
      op1CutoffPct,
      recoverySocPct,
      diffFromCutoffPct: null,
      diffFromOp1Pct: null,
      status: 'unknown',
      summary: 'Battery state of charge not reported',
      severity: 'info',
      isOffGrid,
      isUnknownMode,
      reserveSource,
    };
  }

  const cleanSoc = Math.round(socPct);
  const diffFromOp1Pct = op1CutoffPct !== null ? cleanSoc - op1CutoffPct : null;

  if (applicableCutoffPct === null) {
    return {
      socPct: cleanSoc,
      applicableCutoffPct: null,
      applicableCutoffLabel,
      op1CutoffPct,
      recoverySocPct,
      diffFromCutoffPct: null,
      diffFromOp1Pct,
      status: 'unknown',
      summary: `${cleanSoc}% SoC · Operating mode unconfirmed`,
      severity: 'info',
      isOffGrid,
      isUnknownMode,
      reserveSource,
    };
  }

  const diff = cleanSoc - applicableCutoffPct;

  if (diff < 0) {
    const absDiff = Math.abs(diff);
    const recoveryNote =
      !isOffGrid && recoverySocPct !== null
        ? ` — discharge resumes after charging to ${recoverySocPct}%`
        : '';
    return {
      socPct: cleanSoc,
      applicableCutoffPct,
      applicableCutoffLabel,
      op1CutoffPct,
      recoverySocPct,
      diffFromCutoffPct: diff,
      diffFromOp1Pct,
      status: 'below_cutoff',
      summary: `${absDiff}% below ${applicableCutoffLabel}${recoveryNote}`,
      severity: isOffGrid ? 'critical' : 'warning',
      isOffGrid,
      isUnknownMode,
      reserveSource,
    };
  }

  if (diff === 0) {
    return {
      socPct: cleanSoc,
      applicableCutoffPct,
      applicableCutoffLabel,
      op1CutoffPct,
      recoverySocPct,
      diffFromCutoffPct: 0,
      diffFromOp1Pct,
      status: 'at_cutoff',
      summary: `At ${applicableCutoffLabel}`,
      severity: isOffGrid ? 'critical' : 'warning',
      isOffGrid,
      isUnknownMode,
      reserveSource,
    };
  }

  if (diff <= WARNING_MARGIN_PCT) {
    return {
      socPct: cleanSoc,
      applicableCutoffPct,
      applicableCutoffLabel,
      op1CutoffPct,
      recoverySocPct,
      diffFromCutoffPct: diff,
      diffFromOp1Pct,
      status: 'approaching_cutoff',
      summary: `${diff}% above ${applicableCutoffLabel}`,
      severity: diff <= CRITICAL_APPROACH_PCT && isOffGrid ? 'critical' : 'warning',
      isOffGrid,
      isUnknownMode,
      reserveSource,
    };
  }

  return {
    socPct: cleanSoc,
    applicableCutoffPct,
    applicableCutoffLabel,
    op1CutoffPct,
    recoverySocPct,
    diffFromCutoffPct: diff,
    diffFromOp1Pct,
    status: 'above_cutoff',
    summary: `${diff}% above ${applicableCutoffLabel}`,
    severity: 'ok',
    isOffGrid,
    isUnknownMode,
    reserveSource,
  };
}
