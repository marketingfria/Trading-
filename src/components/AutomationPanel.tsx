import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  SUPPORTED_PAIRS,
  type JobExecutionStatus,
  type JobHealthStatus,
  type JobTriggerSource,
  type TradingPair,
} from '../domain';
import {
  automationClient,
  type AutomationStateDto,
} from '../lib/automationClient';
import { formatDateTime } from '../lib/systemClient';

interface AutomationPanelProps {
  onAuditChanged?: () => Promise<void>;
}

const INTERVAL_OPTIONS: Record<'lightweight_check' | 'full_analysis', number[]> = {
  lightweight_check: [15, 30, 60, 120],
  full_analysis: [15, 30, 60, 120, 240],
};

const HEALTH_LABEL: Record<JobHealthStatus, { text: string; color: string }> = {
  on_schedule: { text: 'AL DÍA', color: 'text-[#059669]' },
  overdue: { text: 'PENDIENTE / VENCIDA', color: 'text-[#D97706]' },
  paused: { text: 'PAUSADA', color: 'text-slate-500' },
  running: { text: 'EN CURSO', color: 'text-[#1D4ED8]' },
  error: { text: 'REVISAR', color: 'text-[#DC2626]' },
};

const EXEC_STATUS_META: Record<JobExecutionStatus, { label: string; color: string }> = {
  running: { label: 'En curso', color: 'text-[#1D4ED8]' },
  completed: { label: 'Completada', color: 'text-[#059669]' },
  failed: { label: 'Fallida', color: 'text-[#DC2626]' },
  skipped: { label: 'Omitida', color: 'text-slate-500' },
  interrupted: { label: 'Interrumpida', color: 'text-[#D97706]' },
};

const TRIGGER_LABEL: Record<JobTriggerSource, string> = {
  manual: 'Manual',
  reopen_recovery: 'Al abrir',
  scheduler: 'Programada',
};

export function AutomationPanel({ onAuditChanged }: AutomationPanelProps) {
  const [state, setState] = useState<AutomationStateDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [expandedSpecId, setExpandedSpecId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; tone: 'ok' | 'warn' | 'error' } | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const next = await automationClient.getState();
      setState(next);
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'No se pudo cargar la programación.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleReconcile = async () => {
    setReconciling(true);
    setFeedback(null);
    try {
      const next = await automationClient.reconcile();
      setState(next);
      setFeedback({
        text: `Reconciliación ejecutada (${formatDateTime(next.recovery.checkedAt)}).`,
        tone: next.recovery.requiresAttention ? 'warn' : 'ok',
      });
      await onAuditChanged?.();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Error al comprobar tareas pendientes.',
        tone: 'error',
      });
    } finally {
      setReconciling(false);
    }
  };

  const handleRunJob = async (jobId: string, label: string, overdue: boolean) => {
    setBusyJobId(jobId);
    setFeedback(null);
    try {
      const res = await automationClient.runJob(jobId, overdue ? 'reopen_recovery' : 'manual');
      setState(res.state);
      setFeedback({
        text: `${label}: ${res.execution.summary}`,
        tone: res.execution.status === 'completed' ? 'ok' : 'warn',
      });
      await onAuditChanged?.();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'No se pudo ejecutar la tarea.',
        tone: 'error',
      });
    } finally {
      setBusyJobId(null);
    }
  };

  const handleUpdateJob = async (
    jobId: string,
    patch: { intervalMinutes?: number; pair?: TradingPair; enabled?: boolean }
  ) => {
    setBusyJobId(jobId);
    setFeedback(null);
    try {
      const next = await automationClient.updateJob(jobId, patch);
      setState(next);
      await onAuditChanged?.();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'No se pudo guardar la programación.',
        tone: 'error',
      });
    } finally {
      setBusyJobId(null);
    }
  };

  return (
    <section
      aria-label="Automatización y recuperación al abrir"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-200">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A] flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Automatización y recuperación al abrir (Fase 6)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Modelo compatible con Android <span className="font-mono">WorkManager</span> y shell PWA offline. Sin procesos permanentes en segundo plano.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleReconcile()}
          disabled={reconciling || loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${reconciling ? 'animate-spin' : ''}`} aria-hidden="true" />
          Comprobar tareas al abrir
        </button>
      </div>

      <div className="p-5 space-y-5">
        {loading && !state ? (
          <p className="text-xs text-slate-500 py-4">Cargando tareas programadas desde security.db...</p>
        ) : state ? (
          <>
            {/* Recovery summary strip */}
            <div
              className={`rounded-md border px-4 py-3 text-xs flex flex-wrap items-start justify-between gap-3 ${
                state.recovery.requiresAttention
                  ? 'border-amber-200 bg-amber-50 text-[#92400E]'
                  : 'border-emerald-200 bg-emerald-50 text-[#065F46]'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0">
                {state.recovery.requiresAttention ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div>
                  <p className="font-semibold">{state.recovery.headline}</p>
                  <p className="mt-0.5 opacity-90">{state.pwaRule}</p>
                </div>
              </div>
              <span className="font-mono text-[11px] tabular-nums pl-6 sm:pl-0">
                {state.recovery.enabledJobs}/{state.recovery.totalJobs} activas ·{' '}
                {state.recovery.overdueJobs} vencidas · {state.recovery.interruptedRuns} interrumpidas
              </span>
            </div>

            {feedback && (
              <p
                role={feedback.tone === 'error' ? 'alert' : 'status'}
                className={`text-xs font-medium ${
                  feedback.tone === 'error'
                    ? 'text-[#DC2626]'
                    : feedback.tone === 'warn'
                      ? 'text-[#B45309]'
                      : 'text-[#059669]'
                }`}
              >
                {feedback.text}
              </p>
            )}

            {/* Two scheduled job cards */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {state.jobs.map(({ job, workManager }) => {
                const evaluation = state.recovery.evaluations.find((e) => e.jobId === job.id);
                const healthMeta = evaluation
                  ? HEALTH_LABEL[evaluation.health]
                  : HEALTH_LABEL.overdue;
                const isBusy = busyJobId === job.id;
                const isExpanded = expandedSpecId === job.id;

                return (
                  <div
                    key={job.id}
                    className="border border-slate-200 rounded-lg p-4 space-y-3 bg-[#F8FAFC]/50"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[#0F172A]">{job.label}</h3>
                        <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                          {job.description}
                        </p>
                      </div>
                      <span
                        className={`font-mono text-[10px] font-semibold uppercase shrink-0 whitespace-nowrap ${healthMeta.color}`}
                      >
                        {healthMeta.text}
                      </span>
                    </div>

                    {evaluation && (
                      <p className="text-[11px] text-slate-600">{evaluation.message}</p>
                    )}

                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200/80 text-xs">
                      <div>
                        <label
                          htmlFor={`interval-${job.id}`}
                          className="block text-[11px] text-slate-500 mb-1"
                        >
                          Intervalo (WorkManager)
                        </label>
                        <select
                          id={`interval-${job.id}`}
                          value={job.intervalMinutes}
                          disabled={isBusy}
                          onChange={(e) =>
                            void handleUpdateJob(job.id, {
                              intervalMinutes: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none disabled:opacity-60"
                        >
                          {INTERVAL_OPTIONS[job.kind].map((mins) => (
                            <option key={mins} value={mins}>
                              Cada {mins} min
                            </option>
                          ))}
                        </select>
                      </div>

                      {job.kind === 'full_analysis' ? (
                        <div>
                          <label
                            htmlFor={`pair-${job.id}`}
                            className="block text-[11px] text-slate-500 mb-1"
                          >
                            Par público
                          </label>
                          <select
                            id={`pair-${job.id}`}
                            value={job.pair}
                            disabled={isBusy}
                            onChange={(e) =>
                              void handleUpdateJob(job.id, {
                                pair: e.target.value as TradingPair,
                              })
                            }
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none disabled:opacity-60"
                          >
                            {SUPPORTED_PAIRS.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <div className="text-[11px] font-mono text-slate-500 self-end pb-1">
                          Red requerida: <span className="text-[#0F172A]">No</span>
                        </div>
                      )}
                    </div>

                    <dl className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums text-slate-500">
                      <div>
                        <dt className="text-slate-400">Última ejecución</dt>
                        <dd className="text-[#0F172A]">
                          {job.lastRunAt ? formatDateTime(job.lastRunAt) : 'Nunca ejecutada'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Próxima prevista</dt>
                        <dd className="text-[#0F172A]">
                          {job.enabled
                            ? job.nextDueAt
                              ? formatDateTime(job.nextDueAt)
                              : 'Pendiente'
                            : 'Pausada'}
                        </dd>
                      </div>
                    </dl>

                    {job.lastSummary && (
                      <p className="text-[11px] text-slate-600 border-t border-slate-200/70 pt-2">
                        <span className="font-medium text-[#0F172A]">Último resultado:</span>{' '}
                        {job.lastSummary}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleRunJob(
                            job.id,
                            job.label,
                            evaluation?.health === 'overdue'
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        {isBusy ? 'Ejecutando...' : `Ejecutar ${job.label}`}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleUpdateJob(job.id, { enabled: !job.enabled })
                        }
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 disabled:opacity-50"
                      >
                        {job.enabled ? (
                          <>
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            Pausar
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            Reactivar
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedSpecId(isExpanded ? null : job.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline ml-auto"
                      >
                        Contrato Android
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="rounded border border-slate-200 bg-white p-3 font-mono text-[11px] text-slate-600 space-y-1">
                        <p>
                          <span className="text-slate-400">WorkName:</span>{' '}
                          <span className="text-[#0F172A] break-all">{workManager.uniqueWorkName}</span>
                        </p>
                        <p>
                          <span className="text-slate-400">Tipo:</span> {workManager.workType} · flex{' '}
                          {workManager.flexIntervalMinutes} min · backoff {workManager.backoffPolicy}
                        </p>
                        <p>
                          <span className="text-slate-400">Constraints:</span> red{' '}
                          {workManager.constraints.requiredNetworkType} · batería no baja:{' '}
                          {workManager.constraints.requiresBatteryNotLow ? 'Sí' : 'No'} · política{' '}
                          {workManager.existingWorkPolicy}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Execution history */}
            <div className="border-t border-slate-200 pt-4">
              <h3 className="text-xs font-semibold text-[#0F172A] mb-2">
                Historial reciente de ejecuciones ({state.recentExecutions.length})
              </h3>
              {state.recentExecutions.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  Todavía no hay ejecuciones registradas. Pulsa «Ejecutar» en una tarea para verificar el ciclo completo.
                </p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 text-[11px] text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-medium">Tarea / Origen</th>
                        <th className="py-2 px-3 font-medium">Estado</th>
                        <th className="py-2 px-3 font-medium">Resumen</th>
                        <th className="py-2 px-3 font-medium text-right whitespace-nowrap">Duración / Fecha</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {state.recentExecutions.slice(0, 10).map((ex) => {
                        const meta = EXEC_STATUS_META[ex.status];
                        return (
                          <tr key={ex.id} className="hover:bg-slate-50/60">
                            <td className="py-2.5 px-3 align-top whitespace-nowrap">
                              <p className="font-medium text-[#0F172A]">
                                {ex.kind === 'full_analysis' ? 'Análisis completo' : 'Comprobación ligera'}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {TRIGGER_LABEL[ex.triggerSource]}
                              </p>
                            </td>
                            <td className={`py-2.5 px-3 align-top font-mono text-[11px] font-semibold whitespace-nowrap ${meta.color}`}>
                              {meta.label}
                            </td>
                            <td className="py-2.5 px-3 align-top text-slate-600 min-w-[200px]">
                              {ex.summary}
                            </td>
                            <td className="py-2.5 px-3 align-top text-right font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                              <p>{ex.durationMs !== null ? `${ex.durationMs} ms` : '—'}</p>
                              <p className="text-slate-400">{formatDateTime(ex.startedAt)}</p>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
