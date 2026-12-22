import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  AGENT_REGISTRY,
  SUPPORTED_PAIRS,
  runSixAgentPipeline,
  type ConfirmationState,
  type CoordinatorDecision,
  type EngineMarketSnapshot,
  type SixAgentRunResult,
  type StructureBias,
  type TradingPair,
} from '../domain';
import { fetchMarketSnapshot } from '../lib/marketClient';

interface AgentesViewProps {
  selectedPair: TradingPair;
  onSelectPair: (pair: TradingPair) => void;
  snapshot: EngineMarketSnapshot | null;
  onSnapshotUpdated: (snapshot: EngineMarketSnapshot | null, error: string | null) => void;
  lastRun: SixAgentRunResult | null;
  onRunCompleted: (result: SixAgentRunResult) => void;
}

const BIAS_ES: Record<StructureBias, string> = {
  BULLISH: 'Alcista',
  BEARISH: 'Bajista',
  RANGING: 'Rango',
  UNKNOWN: 'Sin definir',
};

const CONFIRM_ES: Record<ConfirmationState, string> = {
  CONFIRMED: 'Confirmada',
  NOT_CONFIRMED: 'No confirmada',
  CONTRADICTORY: 'Contradictoria',
  INSUFFICIENT_DATA: 'Insuficiente',
};

const DECISION_COLOR: Record<CoordinatorDecision, string> = {
  WAIT: 'text-[#D97706]',
  APPROVED: 'text-[#059669]',
  REJECTED: 'text-[#DC2626]',
};

export function AgentesView({
  selectedPair,
  onSelectPair,
  snapshot,
  onSnapshotUpdated,
  lastRun,
  onRunCompleted,
}: AgentesViewProps) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const executePipeline = useCallback(
    async (pair: TradingPair, forceRefresh: boolean) => {
      setRunning(true);
      setError(null);
      try {
        let activeSnap = snapshot && snapshot.pair === pair ? snapshot : null;
        if (!activeSnap || forceRefresh) {
          const res = await fetchMarketSnapshot(pair);
          onSnapshotUpdated(res.snapshot, res.error);
          activeSnap = res.snapshot;
          if (res.error) setError(res.error);
        }

        if (activeSnap) {
          const result = runSixAgentPipeline(activeSnap);
          onRunCompleted(result);
        } else {
          setError('No se pudo obtener datos públicos para ejecutar la coordinación de agentes.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error ejecutando el motor de agentes.');
      } finally {
        setRunning(false);
      }
    },
    [snapshot, onSnapshotUpdated, onRunCompleted]
  );

  useEffect(() => {
    if (!lastRun || lastRun.pair !== selectedPair) {
      void executePipeline(selectedPair, false);
    }
  }, [selectedPair, lastRun, executePipeline]);

  const currentRun = lastRun && lastRun.pair === selectedPair ? lastRun : null;
  const sup = currentRun?.envelopes.supervisor.data ?? null;
  const mkt = currentRun?.envelopes.mercado.data ?? null;
  const tech = currentRun?.envelopes.tecnico.data ?? null;
  const mtf = currentRun?.envelopes.multitemporal.data ?? null;
  const opp = currentRun?.envelopes.oportunidades.data ?? null;
  const risk = currentRun?.envelopes.riesgo.data ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <p className="font-mono text-xs font-medium text-[#1D4ED8]">
            Fase 4 · Motor local determinista (sin servidor remoto ni ejecución real)
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F172A]">
            Centro de inteligencia (6 agentes)
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Coordinación fail-closed verificada por contrato. Por defecto emite WAIT / NOT_AUTHORIZED.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Par para análisis de agentes"
            className="inline-flex rounded-md border border-slate-200 bg-white overflow-hidden"
          >
            {SUPPORTED_PAIRS.map((pair) => (
              <button
                key={pair}
                type="button"
                onClick={() => onSelectPair(pair)}
                className={`px-3 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                  selectedPair === pair
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-[#0F172A]'
                }`}
              >
                {pair}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void executePipeline(selectedPair, true)}
            disabled={running}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
          >
            {running ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Ejecutar 6 agentes
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-[#92400E]"
        >
          <div className="flex items-start gap-2">
            <WifiOff className="h-4 w-4 text-[#D97706] mt-0.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void executePipeline(selectedPair, true)}
            className="font-semibold underline whitespace-nowrap"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Supervisor Official Decision Summary (Section 5 of spec) */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {sup?.execution === 'PAPER_ALLOWED' ? (
              <ShieldCheck className="h-4 w-4 text-[#059669]" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-[#D97706]" aria-hidden="true" />
            )}
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Decisión del Supervisor (Agente 6) — {selectedPair}
            </h2>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            {currentRun
              ? `Contratos: ${currentRun.contractsValid ? 'OK (6/6)' : 'Con errores'} · Ejecución real: BLOQUEADA`
              : 'Esperando ejecución'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-px bg-slate-200">
          {[
            { label: 'ESTADO', value: sup?.state ?? '—', cls: 'text-[#0F172A]' },
            { label: 'CONTEXTO', value: sup ? BIAS_ES[sup.context] : '—', cls: 'text-[#0F172A]' },
            {
              label: 'OPORTUNIDAD',
              value: sup ? CONFIRM_ES[sup.opportunity] : '—',
              cls: sup?.opportunity === 'CONFIRMED' ? 'text-[#059669]' : 'text-slate-700',
            },
            {
              label: 'CONFIRMACIÓN',
              value: sup ? CONFIRM_ES[sup.confirmation] : '—',
              cls:
                sup?.confirmation === 'CONFIRMED'
                  ? 'text-[#059669]'
                  : sup?.confirmation === 'CONTRADICTORY'
                    ? 'text-[#DC2626]'
                    : 'text-slate-700',
            },
            {
              label: 'DECISIÓN',
              value: sup?.decision ?? '—',
              cls: sup ? DECISION_COLOR[sup.decision] : 'text-slate-400',
            },
            {
              label: 'ESTRATEGIA',
              value: sup?.strategyStatus ?? '—',
              cls: sup?.strategyStatus === 'ENABLED' ? 'text-[#059669]' : 'text-slate-600',
            },
            {
              label: 'EJECUCIÓN',
              value: sup?.execution ?? '—',
              cls: sup?.execution === 'PAPER_ALLOWED' ? 'text-[#059669]' : 'text-[#DC2626]',
            },
          ].map((item) => (
            <div
              key={item.label}
              className={`bg-white p-3.5 ${
                item.label === 'EJECUCIÓN' ? 'col-span-2 lg:col-span-1' : ''
              }`}
            >
              <p className="font-mono text-[10px] text-slate-400">{item.label}</p>
              <p className={`mt-1 font-mono text-xs font-semibold ${item.cls} break-words`}>
                {item.value}
              </p>
            </div>
          ))}
        </div>

        <div className="px-5 py-4 border-t border-slate-200 bg-slate-50/50 space-y-1.5 text-xs">
          <p className="font-semibold text-[#0F172A]">Explicación registrada:</p>
          {sup && sup.explanation.length > 0 ? (
            <ul className="space-y-1 text-slate-600">
              {sup.explanation.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-500">
              {running ? 'Coordinando los 6 agentes locales...' : 'Ejecuta el ciclo para obtener la decisión explicada.'}
            </p>
          )}
        </div>
      </section>

      {/* 6 Independent Agents Report Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Resultado individual por agente
          </h2>
          {currentRun && (
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {new Date(currentRun.executedAt).toLocaleTimeString('es-ES')} · v{currentRun.contractVersion}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 pl-5 pr-3 font-medium">Agente</th>
                <th className="py-2.5 px-3 font-medium">Estado</th>
                <th className="py-2.5 px-3 font-medium">Hallazgo principal</th>
                <th className="py-2.5 pl-3 pr-5 font-medium text-right whitespace-nowrap">Real</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {AGENT_REGISTRY.map((meta) => {
                const env = currentRun?.envelopes[meta.id] ?? null;
                let summary = 'Sin ejecutar aún.';
                if (meta.id === 'mercado' && mkt) {
                  summary = mkt.reliableForAnalysis
                    ? 'Integridad y frescura verificadas en las 5 temporalidades.'
                    : `Incidencias: antiguas [${mkt.staleTimeframes.join(', ') || 'ninguna'}], incompletas [${mkt.incompleteTimeframes.join(', ') || 'ninguna'}].`;
                } else if (meta.id === 'tecnico' && tech) {
                  summary = tech.summary;
                } else if (meta.id === 'multitemporal' && mtf) {
                  summary = `Contexto dominante ${BIAS_ES[mtf.dominantContext]} · Alineación ${CONFIRM_ES[mtf.alignment]} · ${mtf.contradictions.length} contradicción(es).`;
                } else if (meta.id === 'oportunidades' && opp) {
                  summary = opp.selectedCandidate
                    ? `Estrategia ${opp.selectedCandidate.strategyId} aceptada (${opp.selectedCandidate.score}/100).`
                    : `${opp.candidates.length} estrategia(s) evaluada(s), ninguna aceptada · ${opp.weakSignalsDetected.length} señal(es) débil(es).`;
                } else if (meta.id === 'riesgo' && risk) {
                  summary = risk.costsKnown
                    ? `Coste total est.: ${risk.estimatedTotalCostPct?.toFixed(2)}% · Exposición: ${risk.exposurePctAfterTrade?.toFixed(1)}% · ${risk.withinLimits ? 'Dentro de límites' : 'Bloqueado por reglas'}.`
                    : 'Costes desconocidos: falta volatilidad confiable.';
                } else if (meta.id === 'supervisor' && sup) {
                  summary = `${sup.state} → ${sup.decision} (${sup.execution}).`;
                }

                return (
                  <tr key={meta.id} className="align-top hover:bg-slate-50/70">
                    <td className="py-3.5 pl-5 pr-3">
                      <span className="block font-medium text-[#0F172A]">{meta.name}</span>
                      <span className="mt-0.5 block font-mono text-[11px] text-slate-400">
                        {meta.domain}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 font-mono whitespace-nowrap">
                      {!env ? (
                        <span className="text-slate-400">—</span>
                      ) : env.ok ? (
                        <span className="inline-flex items-center gap-1 text-[#059669]">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          OK
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#D97706]">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          Bloqueado
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-slate-600 leading-relaxed">
                      <p>{summary}</p>
                      {env && env.warnings.length > 0 && (
                        <p className="mt-1 text-[11px] text-[#B45309]">
                          Avisos: {env.warnings.slice(0, 2).join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right font-mono text-[#DC2626] whitespace-nowrap">
                      Bloqueada
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom 2-column detail: Strategies evaluation (Agent 4) + Risk & Costs (Agent 5) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Agente 4 — Estrategias evaluadas
            </h2>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {opp && opp.candidates.length > 0 ? (
              opp.candidates.map((c) => (
                <div key={`${c.strategyId}-${c.strategyVersion}`} className="px-5 py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#0F172A]">
                      {c.strategyId} <span className="text-slate-400">v{c.strategyVersion}</span>
                    </span>
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${
                        c.accepted ? 'text-[#059669]' : 'text-slate-500'
                      }`}
                    >
                      {c.score}/100 · {c.accepted ? 'Aceptada' : 'Rechazada'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{c.reason}</p>
                </div>
              ))
            ) : (
              <p className="px-5 py-4 text-slate-400">Sin candidatas evaluadas aún.</p>
            )}
            {opp && opp.weakSignalsDetected.length > 0 && (
              <div className="px-5 py-3 bg-slate-50/70 space-y-0.5 text-[11px] text-slate-600">
                <p className="font-semibold text-[#0F172A]">Señales débiles detectadas:</p>
                {opp.weakSignalsDetected.map((w) => (
                  <p key={w}>• {w}</p>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              Agente 5 — Riesgo y costes estimados
            </h2>
            {risk && (
              <span
                className={`font-mono text-[11px] font-semibold ${
                  risk.withinLimits ? 'text-[#059669]' : 'text-[#DC2626]'
                }`}
              >
                {risk.withinLimits ? 'Dentro de límites' : 'Bloqueado'}
              </span>
            )}
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {[
              {
                label: 'Comisiones ida y vuelta',
                val: risk?.estimatedCommissionPct != null ? `${risk.estimatedCommissionPct.toFixed(2)}%` : '—',
              },
              {
                label: 'Deslizamiento estimado (ATR)',
                val: risk?.estimatedSlippagePct != null ? `${risk.estimatedSlippagePct.toFixed(2)}%` : '—',
              },
              {
                label: 'Coste total estimado',
                val: risk?.estimatedTotalCostPct != null ? `${risk.estimatedTotalCostPct.toFixed(2)}%` : '—',
              },
              {
                label: 'Exposición proyectada',
                val: risk?.exposurePctAfterTrade != null ? `${risk.exposurePctAfterTrade.toFixed(1)}% / 20,0%` : '—',
              },
              {
                label: 'Rentabilidad neta estimada',
                val:
                  risk?.estimatedNetReturnPct != null
                    ? `${risk.estimatedNetReturnPct >= 0 ? '+' : ''}${risk.estimatedNetReturnPct.toFixed(2)}%`
                    : '—',
              },
            ].map((row) => (
              <div key={row.label} className="px-5 py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-500">{row.label}</span>
                <span className="font-mono text-[#0F172A] tabular-nums">{row.val}</span>
              </div>
            ))}
            {risk && risk.blockedReasons.length > 0 && (
              <div className="px-5 py-3 bg-red-50/60 space-y-0.5 text-[11px] text-[#991B1B]">
                <p className="font-semibold">Motivos de bloqueo:</p>
                {risk.blockedReasons.map((r) => (
                  <p key={r}>• {r}</p>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
