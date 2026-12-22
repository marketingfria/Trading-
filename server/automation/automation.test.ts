import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DbManager } from '../protection/dbManager';
import { EvidenceService } from '../evidence/evidenceService';
import { AutomationService } from './automationService';
import type { EngineMarketSnapshot } from '../../src/domain';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ti-auto-'));
}

test('F6.5 — security.db migra a v2, siembra tareas, ejecuta comprobación ligera y persiste ediciones', async () => {
  const dir = makeTempDir();
  const mgr = new DbManager(dir);
  try {
    const snap = mgr.init();
    const secDb = snap.databases.find((d) => d.name === 'security');
    assert.ok(secDb);
    assert.equal(secDb.schemaVersion, 2);
    assert.equal(secDb.integrityOk, true);

    const evidence = new EvidenceService(mgr);
    const fakeOfflineFeed = async (pair: EngineMarketSnapshot['pair']): Promise<EngineMarketSnapshot> => ({
      pair,
      evaluatedAt: new Date().toISOString(),
      available: false,
      source: 'none',
      error: 'Feed simulado sin red.',
      reliableForAnalysis: false,
      staleTimeframes: [],
      incompleteTimeframes: [],
      seriesByTimeframe: {} as EngineMarketSnapshot['seriesByTimeframe'],
      technicalsByTimeframe: {} as EngineMarketSnapshot['technicalsByTimeframe'],
      multitimeframe: {
        pair,
        dominantContext: 'UNKNOWN',
        alignment: 'INSUFFICIENT_DATA',
        byTimeframe: {} as EngineMarketSnapshot['multitimeframe']['byTimeframe'],
        contradictions: [],
      },
    });

    const auto = new AutomationService(mgr, evidence, fakeOfflineFeed);
    const initial = auto.getState();
    assert.equal(initial.jobs.length, 2);
    assert.equal(initial.permanentBackgroundProcess, false);
    assert.equal(initial.recovery.overdueJobs, 2); // Nunca se asume ejecución previa

    // Run lightweight check
    const light = await auto.runJob('job-lightweight-check', 'manual');
    assert.equal(light.execution.status, 'completed');
    assert.match(light.execution.summary, /SQLite 3\/3 OK/);

    // Run full analysis when offline -> fails honestly without stale data
    const full = await auto.runJob('job-full-analysis', 'reopen_recovery');
    assert.equal(full.execution.status, 'failed');
    assert.match(full.execution.summary, /no se reutilizaron cotizaciones antiguas/i);

    // Pause + update interval validated
    const updated = auto.updateJob('job-full-analysis', { intervalMinutes: 120, pair: 'ETH/USDT', enabled: false });
    const fullJob = updated.jobs.find((j) => j.job.id === 'job-full-analysis')!.job;
    assert.equal(fullJob.intervalMinutes, 120);
    assert.equal(fullJob.pair, 'ETH/USDT');
    assert.equal(fullJob.enabled, false);

    assert.throws(() => auto.updateJob('job-lightweight-check', { intervalMinutes: 5 }));
  } finally {
    mgr.closeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F6.6 — recuperación al reiniciar marca ejecuciones running como interrupted', () => {
  const dir = makeTempDir();
  const mgr1 = new DbManager(dir);
  try {
    mgr1.init();
    const evidence = new EvidenceService(mgr1);
    const auto = new AutomationService(mgr1, evidence);
    auto.ensureSeeded();

    const db = mgr1.getHandle('security');
    db.prepare(
      `INSERT INTO job_executions (
        id, job_id, kind, trigger_source, status, started_at, summary
      ) VALUES ('jex-crash-1', 'job-lightweight-check', 'lightweight_check', 'scheduler', 'running', ?, 'En curso...')`
    ).run(new Date().toISOString());
    mgr1.closeAll();

    // Reopen simulates restart after unexpected termination
    const mgr2 = new DbManager(dir);
    try {
      const snap2 = mgr2.init();
      assert.equal(snap2.state, 'DEGRADED');

      const auto2 = new AutomationService(mgr2, new EvidenceService(mgr2));
      const state2 = auto2.getState();
      assert.equal(state2.recovery.interruptedRuns, 1);
      assert.equal(state2.recovery.requiresAttention, true);
      const crashed = state2.recentExecutions.find((e) => e.id === 'jex-crash-1');
      assert.ok(crashed);
      assert.equal(crashed.status, 'interrupted');
    } finally {
      mgr2.closeAll();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
