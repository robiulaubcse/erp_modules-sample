import assert from 'assert';
import {
  calculatePlanSewingTimeStats,
  formatCompactSewingDuration,
  getExcludedSewingBreakMs,
  isWithinExcludedSewingBreak
} from '../src/lib/sewingTimeHelpers';

function localIso(year: number, monthIndex: number, day: number, hour: number, minute = 0, second = 0): string {
  return new Date(year, monthIndex, day, hour, minute, second, 0).toISOString();
}

function localMs(year: number, monthIndex: number, day: number, hour: number, minute = 0, second = 0): number {
  return new Date(year, monthIndex, day, hour, minute, second, 0).getTime();
}

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

console.log('Running Sewing 1:00 PM - 2:00 PM break exclusion unit tests...');

// 1. Entirely before 1:00 PM -> 0 break excluded
assert.strictEqual(
  getExcludedSewingBreakMs(localMs(2026, 4, 10, 9, 0), localMs(2026, 4, 10, 12, 30)),
  0,
  'Morning window should exclude 0ms'
);

// 2. Spans 12:30 PM to 2:30 PM -> exactly 1 hour excluded, 1 hour active
{
  const stats = calculatePlanSewingTimeStats({
    sewingStartedAt: localIso(2026, 4, 10, 12, 30),
    sewingCompletedAt: localIso(2026, 4, 10, 14, 30),
    sewingStatus: 'COMPLETED'
  });
  assert.strictEqual(stats.rawElapsedMs, 2 * HOUR);
  assert.strictEqual(stats.breakExcludedMs, 1 * HOUR);
  assert.strictEqual(stats.netDurationMs, 1 * HOUR);
  assert.strictEqual(
    formatCompactSewingDuration({
      sewingStartedAt: localIso(2026, 4, 10, 12, 30),
      sewingCompletedAt: localIso(2026, 4, 10, 14, 30),
      sewingStatus: 'COMPLETED'
    }),
    '1h'
  );
}

// 3. Completely inside 1:00 PM – 2:00 PM -> 0 active net duration
{
  const stats = calculatePlanSewingTimeStats({
    sewingStartedAt: localIso(2026, 4, 10, 13, 10),
    sewingCompletedAt: localIso(2026, 4, 10, 13, 50),
    sewingStatus: 'COMPLETED'
  });
  assert.strictEqual(stats.breakExcludedMs, 40 * MIN);
  assert.strictEqual(stats.netDurationMs, 0);
  assert.strictEqual(
    formatCompactSewingDuration({
      sewingStartedAt: localIso(2026, 4, 10, 13, 10),
      sewingCompletedAt: localIso(2026, 4, 10, 13, 50),
      sewingStatus: 'COMPLETED'
    }),
    '0m'
  );
}

// 4. Partial overlaps: 12:30–1:15 PM (30m active) & 1:40–2:30 PM (30m active)
{
  const statsEarly = calculatePlanSewingTimeStats({
    sewingStartedAt: localIso(2026, 4, 10, 12, 30),
    sewingCompletedAt: localIso(2026, 4, 10, 13, 15),
    sewingStatus: 'COMPLETED'
  });
  assert.strictEqual(statsEarly.breakExcludedMs, 15 * MIN);
  assert.strictEqual(statsEarly.netDurationMs, 30 * MIN);

  const statsLate = calculatePlanSewingTimeStats({
    sewingStartedAt: localIso(2026, 4, 10, 13, 40),
    sewingCompletedAt: localIso(2026, 4, 10, 14, 30),
    sewingStatus: 'COMPLETED'
  });
  assert.strictEqual(statsLate.breakExcludedMs, 20 * MIN);
  assert.strictEqual(statsLate.netDurationMs, 30 * MIN);
}

// 5. Multi-day span (Day 1 11:00 AM -> Day 2 3:00 PM) excludes 2 break hours
{
  const stats = calculatePlanSewingTimeStats({
    sewingStartedAt: localIso(2026, 4, 10, 11, 0),
    sewingCompletedAt: localIso(2026, 4, 11, 15, 0),
    sewingStatus: 'COMPLETED'
  });
  assert.strictEqual(stats.rawElapsedMs, 28 * HOUR);
  assert.strictEqual(stats.breakExcludedMs, 2 * HOUR);
  assert.strictEqual(stats.netDurationMs, 26 * HOUR);
}

// 6. Manual pause overlapping 1:00 PM – 2:00 PM must NOT double-deduct break minutes
{
  const pauseStart = localIso(2026, 4, 10, 12, 50);
  const pauseEnd = localIso(2026, 4, 10, 14, 10); // 80m raw pause: 10m + 60m break + 10m
  const stats = calculatePlanSewingTimeStats({
    sewingStartedAt: localIso(2026, 4, 10, 12, 0),
    sewingCompletedAt: localIso(2026, 4, 10, 15, 0), // 3h raw -> 2h after break
    sewingStatus: 'COMPLETED',
    sewingTotalPausedMs: 80 * MIN,
    sewingPauseHistory: [{ pausedAt: pauseStart, resumedAt: pauseEnd }]
  });
  // Active working windows: 12:00-12:50 (50m) + 14:10-15:00 (50m) = 100m
  assert.strictEqual(stats.breakExcludedMs, 60 * MIN);
  assert.strictEqual(stats.effectivePausedMs, 20 * MIN);
  assert.strictEqual(stats.netDurationMs, 100 * MIN);
}

// 7. Live IN_PROGRESS / PAUSED status with active pause overlapping break
{
  const pauseStart = localIso(2026, 4, 10, 12, 45);
  const nowMs = localMs(2026, 4, 10, 13, 30);
  const stats = calculatePlanSewingTimeStats(
    {
      sewingStartedAt: localIso(2026, 4, 10, 12, 0),
      sewingStatus: 'PAUSED',
      sewingPausedAt: pauseStart,
      sewingTotalPausedMs: 0,
      sewingPauseHistory: [{ pausedAt: pauseStart }]
    },
    nowMs
  );
  // Active before pause = 12:00 -> 12:45 (45m). Break 13:00 -> 13:30 excluded once.
  assert.strictEqual(stats.currentPauseMs, 45 * MIN);
  assert.strictEqual(stats.netDurationMs, 45 * MIN);
}

// 8. Point-in-time break helper
assert.strictEqual(isWithinExcludedSewingBreak(localMs(2026, 4, 10, 12, 59, 59)), false);
assert.strictEqual(isWithinExcludedSewingBreak(localMs(2026, 4, 10, 13, 0, 0)), true);
assert.strictEqual(isWithinExcludedSewingBreak(localMs(2026, 4, 10, 13, 59, 59)), true);
assert.strictEqual(isWithinExcludedSewingBreak(localMs(2026, 4, 10, 14, 0, 0)), false);

console.log('✅ All sewing break exclusion tests passed!');
