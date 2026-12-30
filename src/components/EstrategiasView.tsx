import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Lock,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { SUPPORTED_PAIRS, type TradingPair } from '../domain';
import { strategiesClient, type StrategiesStateDto } from '../lib/paperClient';

const SPLIT_ES: Record<'in_sample' | 'out_of_sample' | 'holdout', string> = {
  in_sample: 'In-Sample (55%)',
  out_of_sample: 'Out-of-Sample (25%)',
  holdout: 'Holdout reservado (20%)',
};

const STATUS_ES: Record<string, string> = {
  draft: 'Borrador',
  testing: 'En evaluación',
  approved: 'Aprobada PAPER',
  disabled: 'Deshabilitada',
  rejected: 'Rechazada',
};

export function EstrategiasView() {
  const [state, setState] = useState<StrategiesStateDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [evalPair, setEvalPair] = useState<TradingPair>('BTC/USDT');
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'warn' | 'error' } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await strategiesClient.list();
      setState(next);
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Error cargando estrategias.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleEvaluate = async (id: string) => {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await strategiesClient.evaluate(id, evalPair, '1h');
      setState(res.state);
      setNotice({
        text: res.report.verdictReason,
        tone: res.report.eligibleForApproval ? 'ok' : 'warn',
      });
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'No se pudo ejecutar la evaluación histórica.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleTestHoldout = async (id: string) => {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await strategiesClient.attemptHoldoutMutation(id, 'holdout');
      setState(res.state);
      setNotice({
        text: res.allowed
          ? 'Ajuste permitido.'
          : `Bloqueo Holdout verificado (HTTP 403): ${res.errors[0]}`,
        tone: res.allowed ? 'ok' : 'warn',
      });
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'Error comprobando bloqueo Holdout.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (id: string, nextStatus: 'approved' | 'disabled') => {
    setBusyId(id);
    setNotice(null);
    try {
      const next = await strategiesClient.updateStatus(id, nextStatus);
      setState(next);
      setNotice({
        text: `Estrategia actualizada a "${STATUS_ES[nextStatus]}".`,
        tone: 'ok',
      });
    } catch (err) {
      setNotice({
        text: err instanceof Error ? err.message : 'No se pudo cambiar el estado.',
        tone: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <p className="font-mono text-xs font-medium text-[#1D4ED8]">
            Fase 5 · evidence.db (v2) · Validación histórica y bloqueo Holdout
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F172A]">
            Estrategias y evidencias
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Ninguna estrategia se aprueba sin superar in-sample, out-of-sample y Holdout con costes incluidos.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Par para evaluación histórica"
            value={evalPair}
            onChange={(e) => setEvalPair(e.target.value as TradingPair)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
          >
            {SUPPORTED_PAIRS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Recargar
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-start gap-2 ${
            notice.tone === 'error'
              ? 'border-red-200 bg-red-50 text-[#991B1B]'
              : notice.tone === 'warn'
                ? 'border-amber-200 bg-amber-50 text-[#92400E]'
                : 'border-emerald-200 bg-emerald-50 text-[#065F46]'
          }`}
        >
          {notice.tone === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {loading && !state ? (
        <p className="text-xs text-slate-500">Cargando registro de estrategias desde evidence.db...</p>
      ) : (
        <div className="space-y-6">
          {state?.items.map(({ strategy, evidences, approvalGate }) => {
            const latestBySplit = (['in_sample', 'out_of_sample', 'holdout'] as const).map(
              (sp) => ({
                split: sp,
                rec: evidences.find((e) => e.split === sp) ?? null,
              })
            );
            const isBusy = busyId === strategy.id;

            return (
              <section
                key={`${strategy.id}-${strategy.version}`}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-[#0F172A]">{strategy.name}</h2>
                      <span className="font-mono text-[11px] text-slate-400">
                        {strategy.id} v{strategy.version}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Entrada: {strategy.entryRules}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Estado: <span className="text-[#0F172A] font-semibold">{STATUS_ES[strategy.status] ?? strategy.status}</span> ·{' '}
                      <span className="inline-flex items-center gap-1 text-[#059669]">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        Holdout bloqueado
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleEvaluate(strategy.id)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                    >
                      <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                      Evaluar ({evalPair})
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleTestHoldout(strategy.id)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                    >
                      <ShieldAlert className="h-3.5 w-3.5 text-[#D97706]" aria-hidden="true" />
                      Probar bloqueo Holdout
                    </button>
                    {strategy.status === 'approved' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleStatusChange(strategy.id, 'disabled')}
                        className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Deshabilitar
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleStatusChange(strategy.id, 'approved')}
                        className={`rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                          approvalGate.allowed
                            ? 'border-emerald-200 text-[#059669] hover:bg-emerald-50'
                            : 'border-slate-200 text-slate-400 hover:bg-slate-50'
                        }`}
                      >
                        Aprobar PAPER
                      </button>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2 pl-5 pr-3 font-medium">Partición</th>
                        <th className="py-2 px-3 font-medium text-right">Velas</th>
                        <th className="py-2 px-3 font-medium text-right">Ops.</th>
                        <th className="py-2 px-3 font-medium text-right">Retorno neto</th>
                        <th className="py-2 px-3 font-medium text-right">Drawdown máx.</th>
                        <th className="py-2 pl-3 pr-5 font-medium text-right">Resultado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {latestBySplit.map(({ split, rec }) => (
                        <tr key={split}>
                          <td className="py-2.5 pl-5 pr-3">
                            <div className="font-sans font-medium text-[#0F172A]">{SPLIT_ES[split]}</div>
                            {rec && ((rec.metrics.feeTrapTrades ?? 0) > 0 || rec.metrics.flippedByFees) ? (
                              <div className="mt-0.5 text-[10px] font-semibold text-[#B45309]">
                                {rec.metrics.flippedByFees ? '⚠ Ganancia bruta anulada por comisiones' : null}
                                {rec.metrics.flippedByFees && (rec.metrics.feeTrapTrades ?? 0) > 0 ? ' · ' : null}
                                {(rec.metrics.feeTrapTrades ?? 0) > 0
                                  ? `${rec.metrics.feeTrapTrades} trampa${rec.metrics.feeTrapTrades === 1 ? '' : 's'} de comisión`
                                  : null}
                              </div>
                            ) : null}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {rec ? rec.metrics.barsCount : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {rec ? rec.metrics.tradesCount : '—'}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right ${
                              !rec
                                ? 'text-slate-400'
                                : rec.metrics.netReturnPct > 0
                                  ? 'text-[#059669]'
                                  : 'text-[#DC2626]'
                            }`}
                          >
                            <div>
                              {rec
                                ? `${rec.metrics.netReturnPct >= 0 ? '+' : ''}${rec.metrics.netReturnPct.toFixed(2)}%`
                                : '—'}
                            </div>
                            {rec && typeof rec.metrics.grossReturnPct === 'number' ? (
                              <div className="text-[10px] font-normal text-slate-400">
                                Bruto {rec.metrics.grossReturnPct >= 0 ? '+' : ''}
                                {rec.metrics.grossReturnPct.toFixed(2)}%
                              </div>
                            ) : null}
                          </td>
                          <td className="py-2.5 px-3 text-right text-slate-600">
                            {rec ? `${rec.metrics.maxDrawdownPct.toFixed(2)}%` : '—'}
                          </td>
                          <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                            {!rec ? (
                              <span className="text-slate-400">Sin evaluar</span>
                            ) : rec.metrics.passed ? (
                              <span className="text-[#059669] font-semibold">Superada</span>
                            ) : (
                              <span className="text-[#DC2626] font-semibold">No superada</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="px-5 py-2.5 border-t border-slate-200 bg-slate-50/50 text-[11px] text-slate-500">
                  Criterio de aprobación: {approvalGate.reason}
                </div>
              </section>
            );
          })}

          {/* Holdout Audit Log */}
          {state && state.holdoutAudit.length > 0 && (
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Registro de protección Holdout
                </h2>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {state.holdoutAudit.map((row) => (
                  <div key={row.id} className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-medium text-[#0F172A]">{row.strategyId}</span>
                      <span className="mx-2 text-slate-300">·</span>
                      <span className="text-slate-600">{row.detail}</span>
                    </div>
                    <span
                      className={`font-mono text-[10px] uppercase shrink-0 ${
                        row.blocked ? 'text-[#DC2626] font-semibold' : 'text-[#059669]'
                      }`}
                    >
                      {row.blocked ? 'Bloqueado' : 'Permitido'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
