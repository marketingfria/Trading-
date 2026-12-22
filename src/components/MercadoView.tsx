import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, WifiOff } from 'lucide-react';
import {
  SUPPORTED_PAIRS,
  TIMEFRAME_ORDER,
  TIMEFRAME_SPECS,
  type ConfirmationState,
  type EngineMarketSnapshot,
  type StructureBias,
  type Timeframe,
  type TradingPair,
} from '../domain';
import {
  fetchMarketSnapshot,
  formatAge,
  formatPrice,
  formatShortTime,
  formatVolume,
} from '../lib/marketClient';
import { CandlestickChart } from './CandlestickChart';

interface MercadoViewProps {
  selectedPair: TradingPair;
  onSelectPair: (pair: TradingPair) => void;
  snapshot: EngineMarketSnapshot | null;
  onSnapshotUpdated: (snapshot: EngineMarketSnapshot | null, error: string | null) => void;
}

const BIAS_LABEL: Record<StructureBias, string> = {
  BULLISH: 'Alcista',
  BEARISH: 'Bajista',
  RANGING: 'Rango',
  UNKNOWN: 'Sin definir',
};

const BIAS_COLOR: Record<StructureBias, string> = {
  BULLISH: 'text-[#059669]',
  BEARISH: 'text-[#DC2626]',
  RANGING: 'text-[#D97706]',
  UNKNOWN: 'text-slate-500',
};

const CONFIRM_LABEL: Record<ConfirmationState, string> = {
  CONFIRMED: 'Confirmada',
  NOT_CONFIRMED: 'No confirmada',
  CONTRADICTORY: 'Contradictoria',
  INSUFFICIENT_DATA: 'Insuficiente',
};

export function MercadoView({
  selectedPair,
  onSelectPair,
  snapshot,
  onSnapshotUpdated,
}: MercadoViewProps) {
  const [selectedTf, setSelectedTf] = useState<Timeframe>('15m');
  const [showEmas, setShowEmas] = useState(true);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const loadPair = useCallback(
    async (pair: TradingPair) => {
      setLoading(true);
      setFetchError(null);
      try {
        const res = await fetchMarketSnapshot(pair);
        onSnapshotUpdated(res.snapshot, res.error);
        if (res.error) setFetchError(res.error);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'No se pudo consultar datos públicos de mercado.';
        setFetchError(msg);
        onSnapshotUpdated(null, msg);
      } finally {
        setLoading(false);
      }
    },
    [onSnapshotUpdated]
  );

  useEffect(() => {
    if (!snapshot || snapshot.pair !== selectedPair) {
      void loadPair(selectedPair);
    }
  }, [selectedPair, snapshot, loadPair]);

  const activeSeries =
    snapshot && snapshot.pair === selectedPair ? snapshot.seriesByTimeframe[selectedTf] : null;
  const activeTech =
    snapshot && snapshot.pair === selectedPair ? snapshot.technicalsByTimeframe[selectedTf] : null;

  const candles = activeSeries?.candles ?? [];
  const lastCandle = candles.length > 0 ? candles[candles.length - 1] : null;
  const refCandle =
    candles.length > 24 ? candles[candles.length - 25] : candles.length > 0 ? candles[0] : null;
  const periodChangePct =
    lastCandle && refCandle && refCandle.close > 0
      ? ((lastCandle.close - refCandle.close) / refCandle.close) * 100
      : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <p className="font-mono text-xs font-medium text-[#1D4ED8]">
            Fase 3 · Motor de datos públicos e indicadores (solo lectura)
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F172A]">
            Mercado y análisis técnico
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Solo velas cerradas verificadas en integridad, continuidad y frescura. Sin ejecución real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Selector de par"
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
            onClick={() => void loadPair(selectedPair)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Actualizar
          </button>
        </div>
      </div>

      {/* Honest unreachable / stale alerts */}
      {fetchError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-[#92400E]"
        >
          <div className="flex items-start gap-2">
            <WifiOff className="h-4 w-4 text-[#D97706] mt-0.5 shrink-0" aria-hidden="true" />
            <span>{fetchError} No se muestran precios ficticios ni antiguos.</span>
          </div>
          <button
            type="button"
            onClick={() => void loadPair(selectedPair)}
            className="font-semibold underline whitespace-nowrap"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden">
        <div className="bg-white p-4">
          <p className="text-xs text-slate-500">Último cierre ({selectedTf})</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[#0F172A] tabular-nums">
            {lastCandle ? formatPrice(lastCandle.close, selectedPair) : 'Sin datos'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            {lastCandle ? formatShortTime(lastCandle.closeTimeMs) : 'Esperando fuente pública'}
          </p>
        </div>

        <div className="bg-white p-4">
          <p className="text-xs text-slate-500">Variación ({candles.length > 24 ? '24 velas' : 'serie'})</p>
          <p
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              periodChangePct === null
                ? 'text-slate-400'
                : periodChangePct >= 0
                  ? 'text-[#059669]'
                  : 'text-[#DC2626]'
            }`}
          >
            {periodChangePct === null
              ? '—'
              : `${periodChangePct >= 0 ? '+' : ''}${periodChangePct.toFixed(2)}%`}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            Vol. vela: {formatVolume(lastCandle?.volume ?? null)}
          </p>
        </div>

        <div className="bg-white p-4">
          <p className="text-xs text-slate-500">Alineación multitemporal</p>
          <p
            className={`mt-1 font-mono text-lg font-semibold ${
              snapshot?.multitimeframe.alignment === 'CONFIRMED'
                ? 'text-[#059669]'
                : snapshot?.multitimeframe.alignment === 'CONTRADICTORY'
                  ? 'text-[#DC2626]'
                  : 'text-slate-700'
            }`}
          >
            {snapshot ? CONFIRM_LABEL[snapshot.multitimeframe.alignment] : '—'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            Contexto 4h: {snapshot ? BIAS_LABEL[snapshot.multitimeframe.dominantContext] : '—'}
          </p>
        </div>

        <div className="bg-white p-4">
          <p className="text-xs text-slate-500">Frescura ({selectedTf})</p>
          <p
            className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
              activeSeries?.quality.freshnessOk
                ? 'text-[#059669]'
                : activeSeries
                  ? 'text-[#D97706]'
                  : 'text-slate-400'
            }`}
          >
            {activeSeries ? formatAge(activeSeries.quality.ageMs) : '—'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            {activeSeries
              ? `${activeSeries.quality.closedBars} velas · ${activeSeries.quality.gapsCount} hueco(s)`
              : 'Límite según temporalidad'}
          </p>
        </div>
      </section>

      {/* Chart + Technical Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <section className="xl:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="group" aria-label="Selector de temporalidad" className="inline-flex gap-1">
              {TIMEFRAME_ORDER.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setSelectedTf(tf)}
                  className={`px-2.5 py-1 rounded font-mono text-xs font-medium transition-colors ${
                    selectedTf === tf
                      ? 'bg-[#F1F5F9] text-[#1D4ED8]'
                      : 'text-slate-500 hover:bg-slate-50 hover:text-[#0F172A]'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showEmas}
                onChange={(e) => setShowEmas(e.target.checked)}
                className="rounded border-slate-300"
              />
              Mostrar <span className="font-mono text-[#1D4ED8]">EMA20</span> /{' '}
              <span className="font-mono text-[#D97706]">EMA50</span>
            </label>
          </div>

          {loading && !activeSeries ? (
            <div className="h-[260px] flex items-center justify-center text-xs text-slate-500">
              Consultando velas cerradas de {selectedPair}...
            </div>
          ) : (
            <CandlestickChart
              candles={candles}
              pair={selectedPair}
              supports={activeTech?.supports ?? []}
              resistances={activeTech?.resistances ?? []}
              showEmas={showEmas}
            />
          )}

          {activeTech && (
            <p className="text-xs text-slate-500 border-t border-slate-100 pt-3">
              {activeTech.summary} Líneas punteadas: soportes en verde y resistencias en rojo.
            </p>
          )}
        </section>

        {/* Indicators sidebar */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#0F172A]">Indicadores ({selectedTf})</h2>
            <span
              className={`font-mono text-xs font-semibold ${
                activeTech ? BIAS_COLOR[activeTech.bias] : 'text-slate-400'
              }`}
            >
              {activeTech ? BIAS_LABEL[activeTech.bias] : '—'}
            </span>
          </div>

          <div className="divide-y divide-slate-100 text-xs">
            {[
              {
                label: 'RSI (14)',
                val: activeTech?.indicators.rsi14?.toFixed(2) ?? '—',
              },
              {
                label: 'EMA 20 / EMA 50',
                val: activeTech
                  ? `${formatPrice(activeTech.indicators.ema20, selectedPair)} / ${formatPrice(activeTech.indicators.ema50, selectedPair)}`
                  : '—',
              },
              {
                label: 'SMA 20 / SMA 200',
                val: activeTech
                  ? `${formatPrice(activeTech.indicators.sma20, selectedPair)} / ${formatPrice(activeTech.indicators.sma200, selectedPair)}`
                  : '—',
              },
              {
                label: 'MACD (12/26/9)',
                val: activeTech?.indicators.macd
                  ? `${activeTech.indicators.macd.line.toFixed(2)} (${activeTech.indicators.macd.histogram >= 0 ? '+' : ''}${activeTech.indicators.macd.histogram.toFixed(2)})`
                  : '—',
              },
              {
                label: 'ADX (14)',
                val: activeTech?.indicators.adx14?.toFixed(2) ?? '—',
              },
              {
                label: 'ATR (14) / Volatilidad',
                val:
                  activeTech?.indicators.atr14 != null
                    ? `${formatPrice(activeTech.indicators.atr14, selectedPair)} (${activeTech.volatilityPct?.toFixed(2) ?? '—'}%)`
                    : '—',
              },
              {
                label: 'Bollinger (20, 2)',
                val: activeTech?.indicators.bollinger
                  ? `${formatPrice(activeTech.indicators.bollinger.lower, selectedPair)} – ${formatPrice(activeTech.indicators.bollinger.upper, selectedPair)}`
                  : '—',
              },
              {
                label: 'VWAP (48 velas)',
                val: formatPrice(activeTech?.indicators.vwap ?? null, selectedPair),
              },
              {
                label: 'Ratio volumen (20)',
                val:
                  activeTech?.indicators.volumeRatio != null
                    ? `${activeTech.indicators.volumeRatio.toFixed(2)}×`
                    : '—',
              },
            ].map((row) => (
              <div key={row.label} className="px-5 py-2.5 flex items-center justify-between gap-3">
                <span className="text-slate-500">{row.label}</span>
                <span className="font-mono text-[#0F172A] tabular-nums text-right">{row.val}</span>
              </div>
            ))}
          </div>

          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/60 space-y-2 text-xs">
            <div>
              <p className="text-slate-500">Soportes / Resistencias</p>
              <p className="font-mono text-[11px] text-[#059669] mt-0.5 tabular-nums">
                S:{' '}
                {activeTech && activeTech.supports.length > 0
                  ? activeTech.supports.map((s) => formatPrice(s, selectedPair)).join(' · ')
                  : '—'}
              </p>
              <p className="font-mono text-[11px] text-[#DC2626] mt-0.5 tabular-nums">
                R:{' '}
                {activeTech && activeTech.resistances.length > 0
                  ? activeTech.resistances.map((r) => formatPrice(r, selectedPair)).join(' · ')
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Patrones y divergencias</p>
              {activeTech &&
              (activeTech.patterns.length > 0 || activeTech.divergences.length > 0) ? (
                <ul className="mt-1 space-y-0.5 text-[11px] text-[#0F172A]">
                  {[...activeTech.patterns, ...activeTech.divergences].map((note) => (
                    <li key={note}>• {note}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-0.5 text-[11px] text-slate-400">Sin patrones relevantes en la última vela cerrada.</p>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Multi-timeframe table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            Matriz multitemporal y calidad de datos (5 temporalidades)
          </h2>
          {snapshot && (
            <span className="font-mono text-[11px] text-slate-500">
              {snapshot.reliableForAnalysis ? 'Datos aptos para análisis' : 'Con advertencias de calidad'}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 pl-5 pr-3 font-medium">Temporalidad</th>
                <th className="py-2.5 px-3 font-medium">Función</th>
                <th className="py-2.5 px-3 font-medium">Sesgo</th>
                <th className="py-2.5 px-3 font-medium">Confirmación</th>
                <th className="py-2.5 px-3 font-medium text-right">Velas</th>
                <th className="py-2.5 pl-3 pr-5 font-medium text-right whitespace-nowrap">Integridad / Frescura</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {TIMEFRAME_ORDER.map((tf) => {
                const s = snapshot?.seriesByTimeframe[tf];
                const m = snapshot?.multitimeframe.byTimeframe[tf];
                const isSelected = selectedTf === tf;
                return (
                  <tr
                    key={tf}
                    onClick={() => setSelectedTf(tf)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#F8FAFC]' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <td className="py-3 pl-5 pr-3 font-mono font-semibold text-[#0F172A]">{tf}</td>
                    <td className="py-3 px-3 text-slate-600">{TIMEFRAME_SPECS[tf].role}</td>
                    <td className={`py-3 px-3 font-mono font-medium ${m ? BIAS_COLOR[m.bias] : 'text-slate-400'}`}>
                      {m ? BIAS_LABEL[m.bias] : '—'}
                    </td>
                    <td className="py-3 px-3 text-slate-600">
                      {m ? CONFIRM_LABEL[m.confirmation] : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                      {s ? s.quality.closedBars : '—'}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right font-mono whitespace-nowrap">
                      {s ? (
                        s.quality.integrityOk && s.quality.freshnessOk && s.quality.continuityOk ? (
                          <span className="inline-flex items-center gap-1 text-[#059669]">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            OK · {formatAge(s.quality.ageMs)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[#D97706]">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            {!s.quality.freshnessOk
                              ? 'Antigua'
                              : !s.quality.continuityOk
                                ? `${s.quality.gapsCount} hueco(s)`
                                : 'Incompleta'}
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {snapshot && snapshot.multitimeframe.contradictions.length > 0 && (
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/70 text-xs text-slate-600 space-y-1">
            <p className="font-semibold text-[#0F172A]">Contradicciones multitemporales detectadas:</p>
            <ul className="space-y-0.5 text-[11px]">
              {snapshot.multitimeframe.contradictions.map((c) => (
                <li key={c}>• {c}</li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
