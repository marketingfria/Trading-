import crypto from 'node:crypto';
import {
  buildWorkManagerSpec,
  computeNextRunAt,
  evaluateMissedRuns,
  runSixAgentPipeline,
  validateJobScheduleInput,
  type AutomationRecoverySummary,
  type EngineMarketSnapshot,
  type JobExecutionRecord,
  type JobExecutionStatus,
  type JobTriggerSource,
  type ScheduledJobKind,
  type ScheduledJobSpec,
  type TradingPair,
  type WorkManagerMapping,
} from '../../src/domain';
import { type DbManager } from '../protection/dbManager';
import { type EvidenceService } from '../evidence/evidenceService';
import { fetchPublicMarketSnapshot } from '../market/publicFeed';

export interface AutomationJobView {
  job: ScheduledJobSpec;
  workManager: WorkManagerMapping;
}

export interface AutomationStateDto {
  jobs: AutomationJobView[];
  recovery: AutomationRecoverySummary;
  recentExecutions: JobExecutionRecord[];
  permanentBackgroundProcess: false;
  pwaRule: string;
}

interface RawJobRow {
  id: string;
  kind: ScheduledJobKind;
  label: string;
  description: string;
  pair: TradingPair;
  interval_minutes: number;
  enabled: number;
  requires_network: number;
  requires_battery_not_low: number;
  last_run_at: string | null;
  last_status: JobExecutionStatus | null;
  next_due_at: string | null;
  last_summary: string | null;
  created_at: string;
  updated_at: string;
}

interface RawExecutionRow {
  id: string;
  job_id: string;
  kind: ScheduledJobKind;
  trigger_source: JobTriggerSource;
  status: JobExecutionStatus;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  summary: string;
  detail_json: string | null;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

function mapJob(row: RawJobRow): ScheduledJobSpec {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    description: row.description,
    pair: row.pair,
    intervalMinutes: row.interval_minutes,
    enabled: row.enabled === 1,
    requiresNetwork: row.requires_network === 1,
    requiresBatteryNotLow: row.requires_battery_not_low === 1,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    nextDueAt: row.next_due_at,
    lastSummary: row.last_summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapExecution(row: RawExecutionRow): JobExecutionRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    kind: row.kind,
    triggerSource: row.trigger_source,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    summary: row.summary,
    detailJson: row.detail_json,
  };
}

export class AutomationService {
  constructor(
    private readonly dbManager: DbManager,
    private readonly evidenceService: EvidenceService,
    private readonly snapshotFetcher: (pair: TradingPair) => Promise<EngineMarketSnapshot> = fetchPublicMarketSnapshot
  ) {}

  public ensureSeeded(): void {
    const db = this.dbManager.getHandle('security');
    const now = new Date().toISOString();
    const stmt = db.prepare(
      `INSERT OR IGNORE INTO scheduled_jobs (
        id, kind, label, description, pair, interval_minutes, enabled,
        requires_network, requires_battery_not_low, last_run_at, last_status,
        next_due_at, last_summary, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    stmt.run(
      'job-lightweight-check',
      'lightweight_check',
      'Comprobación ligera',
      'Verifica integridad SQLite (3 bases), frescura del motor local y tareas pendientes o interrumpidas.',
      'BTC/USDT',
      15,
      1,
      0,
      1,
      null,
      null,
      null,
      null,
      now,
      now
    );

    stmt.run(
      'job-full-analysis',
      'full_analysis',
      'Análisis completo',
      'Descarga velas públicas cerradas en las 5 temporalidades, ejecuta los 6 agentes y guarda el resultado.',
      'BTC/USDT',
      60,
      1,
      1,
      1,
      null,
      null,
      null,
      null,
      now,
      now
    );
  }

  public getState(nowMs: number = Date.now()): AutomationStateDto {
    this.ensureSeeded();
    const db = this.dbManager.getHandle('security');

    const jobRows = db
      .prepare('SELECT * FROM scheduled_jobs ORDER BY CASE kind WHEN \'lightweight_check\' THEN 0 ELSE 1 END ASC')
      .all() as unknown as RawJobRow[];

    const execRows = db
      .prepare('SELECT * FROM job_executions ORDER BY started_at DESC LIMIT 25')
      .all() as unknown as RawExecutionRow[];

    const interruptedRow = db
      .prepare("SELECT COUNT(*) as c FROM job_executions WHERE status = 'interrupted'")
      .get() as { c?: number } | undefined;

    const jobs = jobRows.map(mapJob);
    const recovery = evaluateMissedRuns(jobs, interruptedRow?.c ?? 0, nowMs);

    return {
      jobs: jobs.map((job) => ({
        job,
        workManager: buildWorkManagerSpec(job),
      })),
      recovery,
      recentExecutions: execRows.map(mapExecution),
      permanentBackgroundProcess: false,
      pwaRule: 'El shell estático soporta offline; las rutas /api/* y los feeds de mercado siempre exigen red real.',
    };
  }

  public updateJob(
    jobId: string,
    patch: { intervalMinutes?: unknown; pair?: unknown; enabled?: unknown }
  ): AutomationStateDto {
    this.dbManager.assertWritable();
    this.ensureSeeded();
    const db = this.dbManager.getHandle('security');

    const row = db
      .prepare('SELECT * FROM scheduled_jobs WHERE id = ?')
      .get(jobId) as unknown as RawJobRow | undefined;
    if (!row) {
      throw new Error(`No existe la tarea programada "${jobId}".`);
    }

    const validated = validateJobScheduleInput(row.kind, patch);
    if (!validated.ok) {
      throw new Error(validated.error);
    }

    const nextInterval = validated.intervalMinutes ?? row.interval_minutes;
    const nextPair = validated.pair ?? row.pair;
    const nextEnabled = validated.enabled !== undefined ? (validated.enabled ? 1 : 0) : row.enabled;
    const nowIso = new Date().toISOString();
    const nextDueAt =
      nextEnabled === 1 && row.last_run_at
        ? computeNextRunAt(row.last_run_at, nextInterval, Date.now())
        : row.next_due_at;

    db.prepare(
      `UPDATE scheduled_jobs
       SET interval_minutes = ?, pair = ?, enabled = ?, next_due_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextInterval, nextPair, nextEnabled, nextDueAt, nowIso, jobId);

    this.dbManager.recordAudit(
      'tarea',
      'info',
      `Programación actualizada: ${row.label}`,
      `${nextEnabled === 1 ? 'Activa' : 'Pausada'} · cada ${nextInterval} min · ${nextPair}`
    );

    return this.getState();
  }

  public reconcileOnOpen(nowMs: number = Date.now()): AutomationStateDto {
    const state = this.getState(nowMs);
    this.dbManager.recordAudit(
      'tarea',
      state.recovery.requiresAttention ? 'warning' : 'info',
      'Reconciliación de automatización al abrir',
      state.recovery.headline
    );
    return state;
  }

  public async runJob(
    jobId: string,
    triggerSource: JobTriggerSource = 'manual'
  ): Promise<{ execution: JobExecutionRecord; state: AutomationStateDto }> {
    this.dbManager.assertWritable();
    this.ensureSeeded();
    const db = this.dbManager.getHandle('security');

    const row = db
      .prepare('SELECT * FROM scheduled_jobs WHERE id = ?')
      .get(jobId) as unknown as RawJobRow | undefined;
    if (!row) {
      throw new Error(`No existe la tarea programada "${jobId}".`);
    }

    const startMs = Date.now();
    const startedAt = new Date(startMs).toISOString();
    const execId = makeId('jex');
    const taskId = this.dbManager.startTask(`automation:${row.kind}`, `${row.label} (${triggerSource})`);

    db.prepare(
      `INSERT INTO job_executions (
        id, job_id, kind, trigger_source, status, started_at, finished_at, duration_ms, summary, detail_json
      ) VALUES (?, ?, ?, ?, 'running', ?, NULL, NULL, ?, NULL)`
    ).run(execId, row.id, row.kind, triggerSource, startedAt, 'Ejecutando...');

    db.prepare(
      "UPDATE scheduled_jobs SET last_status = 'running', updated_at = ? WHERE id = ?"
    ).run(startedAt, row.id);

    let finalStatus: JobExecutionStatus = 'completed';
    let summary = '';
    let detailObj: Record<string, unknown> = {};

    try {
      if (row.kind === 'lightweight_check') {
        const snap = this.dbManager.runDiagnostics();
        const allDbsOk = snap.databases.every((d) => d.integrityOk && d.foreignKeysOk);
        const interruptedCount = snap.interruptedTasks.length;

        finalStatus = allDbsOk ? 'completed' : 'failed';
        summary = allDbsOk
          ? `SQLite 3/3 OK · Motor ${snap.engineStatus} · ${interruptedCount} tarea(s) interrumpida(s).`
          : `Alerta de integridad SQLite: ${snap.stateReason}`;
        detailObj = {
          state: snap.state,
          engineStatus: snap.engineStatus,
          databases: snap.databases.map((d) => ({
            fileName: d.fileName,
            schemaVersion: d.schemaVersion,
            integrityOk: d.integrityOk,
            foreignKeysOk: d.foreignKeysOk,
          })),
          interruptedTasks: interruptedCount,
        };
      } else {
        const snapshot = await this.snapshotFetcher(row.pair);
        if (!snapshot.available) {
          finalStatus = 'failed';
          summary = `Feed público no disponible para ${row.pair}; no se reutilizaron cotizaciones antiguas.`;
          detailObj = { pair: row.pair, available: false, reliableForAnalysis: false };
        } else {
          const strategies = this.evidenceService
            .listStrategies()
            .items.map((item) => item.strategy);
          const pipeline = runSixAgentPipeline(snapshot, { strategies });
          const sup = pipeline.envelopes.supervisor.data!;

          finalStatus = 'completed';
          summary = `${row.pair} · ${sup.decision} (${sup.execution}) · Contexto: ${sup.context} · Contratos ${pipeline.contractsValid ? 'OK' : 'error'}.`;
          detailObj = {
            pair: row.pair,
            reliableForAnalysis: snapshot.reliableForAnalysis,
            decision: sup.decision,
            execution: sup.execution,
            context: sup.context,
            opportunity: sup.opportunity,
            confirmation: sup.confirmation,
            contractsValid: pipeline.contractsValid,
            explanation: sup.explanation.slice(0, 3),
          };
        }
      }
    } catch (err) {
      finalStatus = 'failed';
      summary = (err as Error).message || 'Error inesperado ejecutando la tarea programada.';
      detailObj = { error: summary };
    }

    const endMs = Date.now();
    const finishedAt = new Date(endMs).toISOString();
    const durationMs = Math.max(0, endMs - startMs);
    const nextDueAt = computeNextRunAt(finishedAt, row.interval_minutes, endMs);

    db.prepare(
      `UPDATE job_executions
       SET status = ?, finished_at = ?, duration_ms = ?, summary = ?, detail_json = ?
       WHERE id = ?`
    ).run(finalStatus, finishedAt, durationMs, summary, JSON.stringify(detailObj), execId);

    db.prepare(
      `UPDATE scheduled_jobs
       SET last_run_at = ?, last_status = ?, next_due_at = ?, last_summary = ?, updated_at = ?
       WHERE id = ?`
    ).run(finishedAt, finalStatus, nextDueAt, summary, finishedAt, row.id);

    this.dbManager.finishTask(taskId, finalStatus === 'completed' ? 'completed' : 'failed', summary);
    this.dbManager.recordAudit(
      'tarea',
      finalStatus === 'completed' ? 'info' : 'warning',
      `${row.label}: ${finalStatus === 'completed' ? 'completada' : 'fallida'}`,
      summary
    );

    const execRow = db
      .prepare('SELECT * FROM job_executions WHERE id = ?')
      .get(execId) as unknown as RawExecutionRow;

    return {
      execution: mapExecution(execRow),
      state: this.getState(endMs),
    };
  }
}
