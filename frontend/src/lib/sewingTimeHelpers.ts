import { CutPlan } from '../types';

export const SEWING_BREAK_START_HOUR = 13; // 1:00 PM local time
export const SEWING_BREAK_END_HOUR = 14;   // 2:00 PM local time

export interface SewingTimeStats {
  rawElapsedMs: number;
  breakExcludedMs: number;
  effectiveElapsedMs: number;
  currentPauseMs: number;
  totalPausedMs: number;
  effectivePausedMs: number;
  netDurationMs: number;
}

/**
 * Returns true if the given timestamp falls inside the daily 1:00 PM – 2:00 PM
 * non-working sewing break (local time).
 */
export function isWithinExcludedSewingBreak(timestampMs: number = Date.now()): boolean {
  if (!Number.isFinite(timestampMs)) return false;
  const d = new Date(timestampMs);
  const hour = d.getHours();
  return hour >= SEWING_BREAK_START_HOUR && hour < SEWING_BREAK_END_HOUR;
}

/**
 * Computes total milliseconds inside [startMs, endMs] that fall within the daily
 * 1:00 PM – 2:00 PM (13:00–14:00 local time) excluded sewing break across all days spanned.
 */
export function getExcludedSewingBreakMs(startMs: number, endMs: number): number {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }

  const startDate = new Date(startMs);
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  let excludedMs = 0;

  while (cursor.getTime() <= endMs) {
    const breakStart = new Date(
      cursor.getFullYear(),
      cursor.getMonth(),
      cursor.getDate(),
      SEWING_BREAK_START_HOUR,
      0,
      0,
      0
    ).getTime();

    const breakEnd = new Date(
      cursor.getFullYear(),
      cursor.getMonth(),
      cursor.getDate(),
      SEWING_BREAK_END_HOUR,
      0,
      0,
      0
    ).getTime();

    const overlapStart = Math.max(startMs, breakStart);
    const overlapEnd = Math.min(endMs, breakEnd);
    if (overlapEnd > overlapStart) {
      excludedMs += overlapEnd - overlapStart;
    }

    cursor.setDate(cursor.getDate() + 1);
  }

  return excludedMs;
}

/**
 * Computes sewing active duration and pause metrics for a CutPlan,
 * automatically excluding the daily 1:00 PM – 2:00 PM break hour without
 * double-subtracting manual pauses that overlap that break window.
 */
export function calculatePlanSewingTimeStats(
  plan: Pick<
    CutPlan,
    | 'sewingStartedAt'
    | 'sewingCompletedAt'
    | 'sewingStatus'
    | 'sewingPausedAt'
    | 'sewingTotalPausedMs'
    | 'sewingPauseHistory'
  >,
  referenceNowMs: number = Date.now()
): SewingTimeStats {
  if (!plan.sewingStartedAt) {
    return {
      rawElapsedMs: 0,
      breakExcludedMs: 0,
      effectiveElapsedMs: 0,
      currentPauseMs: 0,
      totalPausedMs: 0,
      effectivePausedMs: 0,
      netDurationMs: 0
    };
  }

  const startMs = new Date(plan.sewingStartedAt).getTime();
  const endMs = plan.sewingCompletedAt
    ? new Date(plan.sewingCompletedAt).getTime()
    : referenceNowMs;

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return {
      rawElapsedMs: 0,
      breakExcludedMs: 0,
      effectiveElapsedMs: 0,
      currentPauseMs: 0,
      totalPausedMs: 0,
      effectivePausedMs: 0,
      netDurationMs: 0
    };
  }

  const rawElapsedMs = endMs - startMs;
  const breakExcludedMs = getExcludedSewingBreakMs(startMs, endMs);
  const effectiveElapsedMs = Math.max(0, rawElapsedMs - breakExcludedMs);

  // Compute completed pauses excluding any overlap with the 1:00 PM – 2:00 PM break
  const completedHistoryEntries = (plan.sewingPauseHistory || []).filter(
    (entry): entry is NonNullable<CutPlan['sewingPauseHistory']>[number] & { resumedAt: string } =>
      Boolean(entry?.pausedAt && entry?.resumedAt)
  );

  let historyRawMs = 0;
  let historyEffectiveMs = 0;

  for (const entry of completedHistoryEntries) {
    const pStart = Math.max(startMs, new Date(entry.pausedAt).getTime());
    const pEnd = Math.min(endMs, new Date(entry.resumedAt).getTime());
    if (Number.isFinite(pStart) && Number.isFinite(pEnd) && pEnd > pStart) {
      const pRaw = pEnd - pStart;
      const pBreak = getExcludedSewingBreakMs(pStart, pEnd);
      historyRawMs += pRaw;
      historyEffectiveMs += Math.max(0, pRaw - pBreak);
    }
  }

  const baseTotalPaused = Math.max(0, plan.sewingTotalPausedMs || 0);
  let effectiveCompletedPausedMs = baseTotalPaused;

  if (completedHistoryEntries.length > 0) {
    if (Math.abs(baseTotalPaused - historyRawMs) < 5000) {
      effectiveCompletedPausedMs = historyEffectiveMs;
    } else if (baseTotalPaused > historyRawMs) {
      // Preserve any admin-added pause minutes on top of timestamped history
      effectiveCompletedPausedMs = historyEffectiveMs + (baseTotalPaused - historyRawMs);
    } else {
      // Admin reduced total pause minutes manually; cap at baseTotalPaused
      effectiveCompletedPausedMs = Math.min(baseTotalPaused, historyEffectiveMs);
    }
  }

  // Active pause (when currently PAUSED)
  let currentPauseMs = 0;
  let effectiveCurrentPauseMs = 0;
  if (plan.sewingStatus === 'PAUSED' && plan.sewingPausedAt) {
    const pauseStart = Math.max(startMs, new Date(plan.sewingPausedAt).getTime());
    const pauseEnd = Math.max(pauseStart, endMs);
    if (Number.isFinite(pauseStart) && pauseEnd > pauseStart) {
      currentPauseMs = pauseEnd - pauseStart;
      effectiveCurrentPauseMs = Math.max(
        0,
        currentPauseMs - getExcludedSewingBreakMs(pauseStart, pauseEnd)
      );
    }
  }

  const totalPausedMs = baseTotalPaused + currentPauseMs;
  const effectivePausedMs = effectiveCompletedPausedMs + effectiveCurrentPauseMs;
  const netDurationMs = Math.max(0, effectiveElapsedMs - effectivePausedMs);

  return {
    rawElapsedMs,
    breakExcludedMs,
    effectiveElapsedMs,
    currentPauseMs,
    totalPausedMs,
    effectivePausedMs,
    netDurationMs
  };
}

/**
 * Formats a completed CutPlan's effective sewing duration (excluding 1:00 PM – 2:00 PM
 * break and manual pauses) as a compact string (e.g., "45m", "1h 20m", "2h").
 */
export function formatCompactSewingDuration(
  plan: Pick<
    CutPlan,
    | 'sewingStartedAt'
    | 'sewingCompletedAt'
    | 'sewingStatus'
    | 'sewingPausedAt'
    | 'sewingTotalPausedMs'
    | 'sewingPauseHistory'
  >
): string | null {
  if (!plan.sewingStartedAt || !plan.sewingCompletedAt) return null;
  const start = new Date(plan.sewingStartedAt).getTime();
  const end = new Date(plan.sewingCompletedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;

  const { netDurationMs } = calculatePlanSewingTimeStats(plan, end);
  const diffMinutes = Math.round(netDurationMs / 60000);
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const hrs = Math.floor(diffMinutes / 60);
  const mins = diffMinutes % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}
