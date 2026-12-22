/**
 * Planificador y reconciliador puro de automatización (Fase 6 — sin servidor remoto).
 * Sin dependencias de Node, Express, React ni fetch: portable 1:1 a Android WorkManager (Kotlin).
 *
 * Principio clave de la especificación v1.0:
 * - No usar procesos permanentes innecesarios.
 * - Al reabrir la app, comprobar el estado real y NO asumir que una tarea programada se ejecutó.
 */

import type { TradingPair } from './contracts';

export type ScheduledJobKind = 'full_analysis' | 'lightweight_check';

export type JobExecutionStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'interrupted';

export type JobTriggerSource = 'manual' | 'reopen_recovery' | 'scheduler';

export type JobHealthStatus = 'on_schedule' | 'overdue' | 'paused' | 'running' | 'error';

export interface ScheduledJobSpec {
  id: string;
  kind: ScheduledJobKind;
  label: string;
  description: string;
  pair: TradingPair;
  intervalMinutes: number;
  enabled: boolean;
  requiresNetwork: boolean;
  requiresBatteryNotLow: boolean;
  lastRunAt: string | null;
  lastStatus: JobExecutionStatus | null;
  nextDueAt: string | null;
  lastSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobExecutionRecord {
  id: string;
  jobId: string;
  kind: ScheduledJobKind;
  triggerSource: JobTriggerSource;
  status: JobExecutionStatus;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  summary: string;
  detailJson: string | null;
}

export interface JobScheduleEvaluation {
  jobId: string;
  kind: ScheduledJobKind;
  health: JobHealthStatus;
  overdueMinutes: number;
  neverExecuted: boolean;
  assumedExecutedWhileClosed: false;
  message: string;
}

export interface AutomationRecoverySummary {
  checkedAt: string;
  totalJobs: number;
  enabledJobs: number;
  overdueJobs: number;
  interruptedRuns: number;
  pausedJobs: number;
  requiresAttention: boolean;
  headline: string;
  evaluations: JobScheduleEvaluation[];
}

export interface WorkManagerMapping {
  uniqueWorkName: string;
  workType: 'PeriodicWorkRequest';
  repeatIntervalMinutes: number;
  flexIntervalMinutes: number;
  backoffPolicy: 'EXPONENTIAL';
  constraints: {
    requiredNetworkType: 'CONNECTED' | 'NOT_REQUIRED';
    requiresBatteryNotLow: boolean;
    requiresCharging: false;
  };
  existingWorkPolicy: 'KEEP';
}

export const JOB_INTERVAL_BOUNDS: Record<ScheduledJobKind, { min: number; max: number }> = {
  // Alineado con PeriodicWorkRequest de Android WorkManager (mínimo 15 min)
  full_analysis: { min: 15, max: 1440 },
  lightweight_check: { min: 15, max: 720 },
};

const VALID_PAIRS: readonly TradingPair[] = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT'];

export function computeNextRunAt(
  baseIso: string | null,
  intervalMinutes: number,
  nowMs: number = Date.now()
): string {
  const safeIntervalMs = Math.max(15, Math.floor(intervalMinutes)) * 60 * 1000;
  const parsed = baseIso ? Date.parse(baseIso) : NaN;
  const baseMs = Number.isFinite(parsed) && parsed <= nowMs ? parsed : nowMs;
  return new Date(baseMs + safeIntervalMs).toISOString();
}

export function validateJobScheduleInput(
  kind: ScheduledJobKind,
  input: { intervalMinutes?: unknown; pair?: unknown; enabled?: unknown }
): { ok: true; intervalMinutes?: number; pair?: TradingPair; enabled?: boolean } | { ok: false; error: string } {
  const out: { intervalMinutes?: number; pair?: TradingPair; enabled?: boolean } = {};

  if (input.intervalMinutes !== undefined) {
    const n = Number(input.intervalMinutes);
    const bounds = JOB_INTERVAL_BOUNDS[kind];
    if (!Number.isInteger(n) || n < bounds.min || n > bounds.max) {
      return {
        ok: false,
        error: `El intervalo debe ser un entero entre ${bounds.min} y ${bounds.max} minutos (compatible con WorkManager).`,
      };
    }
    out.intervalMinutes = n;
  }

  if (input.pair !== undefined) {
    const p = String(input.pair) as TradingPair;
    if (!VALID_PAIRS.includes(p)) {
      return {
        ok: false,
        error: 'Par no permitido. Usa BTC/USDT, ETH/USDT o SOL/USDT.',
      };
    }
    out.pair = p;
  }

  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') {
      return { ok: false, error: 'El estado enabled debe ser booleano.' };
    }
    out.enabled = input.enabled;
  }

  return { ok: true, ...out };
}

export function evaluateSingleJob(
  job: ScheduledJobSpec,
  nowMs: number = Date.now()
): JobScheduleEvaluation {
  if (!job.enabled) {
    return {
      jobId: job.id,
      kind: job.kind,
      health: 'paused',
      overdueMinutes: 0,
      neverExecuted: job.lastRunAt === null,
      assumedExecutedWhileClosed: false,
      message: 'Tarea pausada por el usuario; no se ejecutará automáticamente.',
    };
  }

  if (job.lastStatus === 'running') {
    return {
      jobId: job.id,
      kind: job.kind,
      health: 'running',
      overdueMinutes: 0,
      neverExecuted: job.lastRunAt === null,
      assumedExecutedWhileClosed: false,
      message: 'Ejecución en curso.',
    };
  }

  const dueMs = job.nextDueAt ? Date.parse(job.nextDueAt) : NaN;
  const neverExecuted = job.lastRunAt === null;

  if (neverExecuted || !Number.isFinite(dueMs)) {
    return {
      jobId: job.id,
      kind: job.kind,
      health: 'overdue',
      overdueMinutes: 0,
      neverExecuted: true,
      assumedExecutedWhileClosed: false,
      message: 'Pendiente de primera ejecución verificada (no se asume ejecución previa).',
    };
  }

  if (nowMs >= dueMs) {
    const overdueMinutes = Math.max(1, Math.floor((nowMs - dueMs) / 60000));
    return {
      jobId: job.id,
      kind: job.kind,
      health: 'overdue',
      overdueMinutes,
      neverExecuted: false,
      assumedExecutedWhileClosed: false,
      message: `Vencida hace ${overdueMinutes} min; posible retraso por ahorro de batería o app cerrada.`,
    };
  }

  if (job.lastStatus === 'failed' || job.lastStatus === 'interrupted') {
    return {
      jobId: job.id,
      kind: job.kind,
      health: 'error',
      overdueMinutes: 0,
      neverExecuted: false,
      assumedExecutedWhileClosed: false,
      message:
        job.lastStatus === 'interrupted'
          ? 'La última ejecución quedó interrumpida y requiere revisión.'
          : 'La última ejecución falló; no se reutilizaron datos antiguos.',
    };
  }

  return {
    jobId: job.id,
    kind: job.kind,
    health: 'on_schedule',
    overdueMinutes: 0,
    neverExecuted: false,
    assumedExecutedWhileClosed: false,
    message: 'Al día dentro de la ventana programada.',
  };
}

export function evaluateMissedRuns(
  jobs: ScheduledJobSpec[],
  interruptedRuns: number = 0,
  nowMs: number = Date.now()
): AutomationRecoverySummary {
  const evaluations = jobs.map((j) => evaluateSingleJob(j, nowMs));
  const enabledJobs = jobs.filter((j) => j.enabled).length;
  const pausedJobs = jobs.filter((j) => !j.enabled).length;
  const overdueJobs = evaluations.filter((e) => e.health === 'overdue').length;
  const errorJobs = evaluations.filter((e) => e.health === 'error').length;
  const requiresAttention = overdueJobs > 0 || errorJobs > 0 || interruptedRuns > 0;

  let headline = 'Todas las tareas activas están al día.';
  if (enabledJobs === 0) {
    headline = 'Automatización pausada; no hay tareas activas programadas.';
  } else if (interruptedRuns > 0 && overdueJobs > 0) {
    headline = `${interruptedRuns} ejecución(es) interrumpida(s) y ${overdueJobs} tarea(s) vencida(s) detectadas al abrir.`;
  } else if (interruptedRuns > 0) {
    headline = `${interruptedRuns} ejecución(es) interrumpida(s) recuperadas tras el último cierre.`;
  } else if (overdueJobs > 0) {
    headline = `${overdueJobs} tarea(s) pendiente(s) o vencida(s). No se asume ejecución mientras la app estuvo cerrada.`;
  } else if (errorJobs > 0) {
    headline = `${errorJobs} tarea(s) registraron fallo o interrupción en su último ciclo.`;
  }

  return {
    checkedAt: new Date(nowMs).toISOString(),
    totalJobs: jobs.length,
    enabledJobs,
    overdueJobs,
    interruptedRuns,
    pausedJobs,
    requiresAttention,
    headline,
    evaluations,
  };
}

export function buildWorkManagerSpec(job: ScheduledJobSpec): WorkManagerMapping {
  const repeatIntervalMinutes = Math.max(15, Math.floor(job.intervalMinutes));
  return {
    uniqueWorkName:
      job.kind === 'full_analysis'
        ? 'com.tradinginteligente.paper.FULL_ANALYSIS'
        : 'com.tradinginteligente.paper.LIGHTWEIGHT_CHECK',
    workType: 'PeriodicWorkRequest',
    repeatIntervalMinutes,
    flexIntervalMinutes: Math.max(5, Math.min(15, Math.floor(repeatIntervalMinutes / 4))),
    backoffPolicy: 'EXPONENTIAL',
    constraints: {
      requiredNetworkType: job.requiresNetwork ? 'CONNECTED' : 'NOT_REQUIRED',
      requiresBatteryNotLow: job.requiresBatteryNotLow,
      requiresCharging: false,
    },
    existingWorkPolicy: 'KEEP',
  };
}
