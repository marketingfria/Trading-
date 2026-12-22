import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildWorkManagerSpec,
  computeNextRunAt,
  evaluateMissedRuns,
  validateJobScheduleInput,
  type ScheduledJobSpec,
} from './automationScheduler';

function makeJob(overrides: Partial<ScheduledJobSpec> = {}): ScheduledJobSpec {
  return {
    id: 'job-full-analysis',
    kind: 'full_analysis',
    label: 'Análisis completo',
    description: 'Descarga velas cerradas y coordina los 6 agentes.',
    pair: 'BTC/USDT',
    intervalMinutes: 60,
    enabled: true,
    requiresNetwork: true,
    requiresBatteryNotLow: true,
    lastRunAt: '2026-12-21T10:00:00.000Z',
    lastStatus: 'completed',
    nextDueAt: '2026-12-21T11:00:00.000Z',
    lastSummary: 'WAIT',
    createdAt: '2026-12-21T09:00:00.000Z',
    updatedAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}

test('F6.1 — automationScheduler.ts es puro y sin dependencias externas', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.resolve(dir, 'automationScheduler.ts'), 'utf8');
  for (const forbidden of ['node:', 'express', 'react', 'fetch(']) {
    assert.equal(src.includes(forbidden), false, `No debe incluir "${forbidden}"`);
  }
});

test('F6.2 — validación de intervalos WorkManager y pares permitidos', () => {
  assert.equal(validateJobScheduleInput('full_analysis', { intervalMinutes: 5 }).ok, false);
  assert.equal(validateJobScheduleInput('full_analysis', { intervalMinutes: 15 }).ok, true);
  assert.equal(validateJobScheduleInput('full_analysis', { intervalMinutes: 60, pair: 'ETH/USDT' }).ok, true);
  assert.equal(validateJobScheduleInput('full_analysis', { pair: 'DOGE/USDT' }).ok, false);
  assert.equal(validateJobScheduleInput('lightweight_check', { intervalMinutes: 10 }).ok, false);
  assert.equal(validateJobScheduleInput('lightweight_check', { intervalMinutes: 30, enabled: false }).ok, true);
});

test('F6.3 — nunca asume ejecución mientras la app estuvo cerrada y detecta vencimientos', () => {
  const now = Date.parse('2026-12-21T12:30:00.000Z');
  const summary = evaluateMissedRuns(
    [
      makeJob({ id: 'a', nextDueAt: '2026-12-21T11:00:00.000Z' }),
      makeJob({ id: 'b', kind: 'lightweight_check', nextDueAt: '2026-12-21T13:00:00.000Z' }),
      makeJob({ id: 'c', enabled: false, lastRunAt: null, nextDueAt: null }),
    ],
    1,
    now
  );

  assert.equal(summary.overdueJobs, 1);
  assert.equal(summary.pausedJobs, 1);
  assert.equal(summary.interruptedRuns, 1);
  assert.equal(summary.requiresAttention, true);
  assert.equal(summary.evaluations[0].overdueMinutes, 90);
  assert.equal(summary.evaluations[0].assumedExecutedWhileClosed, false);
  assert.equal(summary.evaluations[1].health, 'on_schedule');
  assert.equal(summary.evaluations[2].health, 'paused');
});

test('F6.4 — computeNextRunAt y buildWorkManagerSpec son deterministas', () => {
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  assert.equal(
    computeNextRunAt('2026-12-21T11:45:00.000Z', 60, now),
    '2026-12-21T12:45:00.000Z'
  );
  assert.equal(
    computeNextRunAt(null, 15, now),
    '2026-12-21T12:15:00.000Z'
  );

  const spec = buildWorkManagerSpec(makeJob({ intervalMinutes: 60, requiresNetwork: true }));
  assert.equal(spec.uniqueWorkName, 'com.tradinginteligente.paper.FULL_ANALYSIS');
  assert.equal(spec.workType, 'PeriodicWorkRequest');
  assert.equal(spec.constraints.requiredNetworkType, 'CONNECTED');
  assert.equal(spec.constraints.requiresBatteryNotLow, true);
  assert.equal(spec.constraints.requiresCharging, false);
  assert.equal(spec.backoffPolicy, 'EXPONENTIAL');
});
