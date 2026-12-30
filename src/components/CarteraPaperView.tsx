import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Plus,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import {
  SUPPORTED_PAIRS,
  auditOpenPositionFees,
  calculatePortfolioValuation,
  evaluateFixedCostBreakeven,
  type EngineMarketSnapshot,
  type TradingPair,
} from '../domain';
import { formatUSDT, paperClient, type PaperStateDto } from '../lib/paperClient';

interface CarteraPaperViewProps {
  marketSnapshot: EngineMarketSnapshot | null;
  onPaperUpdated: (state: PaperStateDto) => void;
}

export function CarteraPaperView({ marketSnapshot, onPaperUpdated }: CarteraPaperViewProps) {
  const [paper, setPaper] = useState<PaperStateDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  // Forms
  const [acctName, setAcctName] = useState('Cartera PAPER Principal');
  const [initialBalance, setInitialBalance] = useState('10000');
  const [depositAmt, setDepositAmt] = useState('1000');
  const [intentPair, setIntentPair] = useState<TradingPair>('BTC/USDT');
  const [intentSide, setIntentSide] = useState<'buy' | 'sell'>('buy');
  const [intentNotional, setIntentNotional] = useState('500');
  const [intentReason, setIntentReason] = useState('Simulación manual de ciclo completo PAPER.');

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const next = await paperClient.getState();
      setPaper(next);
      onPaperUpdated(next);
    } catch (err) {
      setMessage({
        text: err instanceof Error ? err.message : 'Error cargando cartera PAPER.',
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [onPaperUpdated]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const runAction = async (fn: () => Promise<PaperStateDto>, okText: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const next = await fn();
      setPaper(next);
      onPaperUpdated(next);
      setMessage({ text: okText, tone: 'ok' });
    } catch (err) {
      setMessage({
        text: err instanceof Error ? err.message : 'No se pudo completar la acción PAPER.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const openPositions = paper?.positions.filter((p) => p.status === 'open') ?? [];
  const totalRealized = paper?.positions.reduce((acc, p) => acc + p.realizedPnL, 0) ?? 0;

  const markPrices: Partial<Record<TradingPair, number>> = {};
  if (marketSnapshot && marketSnapshot.available) {
    const c = marketSnapshot.seriesByTimeframe['1m'].candles;
    if (c.length > 0) markPrices[marketSnapshot.pair] = c[c.length - 1].close;
  }

  const valuation = paper?.account
    ? calculatePortfolioValuation(
        paper.account.availableCash,
        openPositions.map((p) => ({
          pair: p.pair,
          quantity: p.quantity,
          avgEntryPrice: p.avgEntryPrice,
        })),
        markPrices
      )
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <p className="font-mono text-xs font-medium text-[#1D4ED8]">
            Fase 5 · paper.db (v2) · Dinero 100% virtual (PAPER)
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F172A]">
            Cartera PAPER
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Ciclo separado: intención → orden pendiente → fill → posición → cierre. Sin conexión a exchanges reales.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadState()}
          disabled={loading || busy}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Recargar
        </button>
      </div>

      {message && (
        <div
          role={message.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2 ${
            message.tone === 'error'
              ? 'border-red-200 bg-red-50 text-[#991B1B]'
              : 'border-emerald-200 bg-emerald-50 text-[#065F46]'
          }`}
        >
          {message.tone === 'error' ? (
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      {!loading && !paper?.account ? (
        <section className="bg-white border border-slate-200 rounded-lg p-6 max-w-lg space-y-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[#0F172A]">Crear cartera virtual inicial</h2>
            <p className="text-xs text-slate-500">
              Inicia tu saldo virtual independiente del dinero real para probar el ciclo completo con comisiones y deslizamiento.
            </p>
          </div>
          <div className="space-y-3 text-xs">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="acct-name">
                Nombre de cartera
              </label>
              <input
                id="acct-name"
                type="text"
                value={acctName}
                onChange={(e) => setAcctName(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="initial-balance">
                Saldo inicial virtual (USDT)
              </label>
              <input
                id="initial-balance"
                type="number"
                min="10"
                step="100"
                value={initialBalance}
                onChange={(e) => setInitialBalance(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/30"
              />
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(
                () => paperClient.createAccount(acctName, Number(initialBalance)),
                'Cartera virtual PAPER creada en paper.db.'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Crear cartera PAPER
          </button>
        </section>
      ) : paper?.account ? (
        <>
          {/* KPI strip */}
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 border border-slate-200 rounded-lg overflow-hidden">
            <div className="bg-white p-4">
              <p className="text-xs text-slate-500">Efectivo disponible</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#0F172A] tabular-nums">
                {formatUSDT(paper.account.availableCash)}
              </p>
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                Inicial: {formatUSDT(paper.account.initialBalance)}
              </p>
            </div>
            <div className="bg-white p-4">
              <p className="text-xs text-slate-500">Valor total estimado</p>
              <p className="mt-1 font-mono text-lg font-semibold text-[#0F172A] tabular-nums">
                {valuation ? formatUSDT(valuation.totalEquity) : '—'}
              </p>
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                Activos: {valuation ? formatUSDT(valuation.assetsValue) : '—'}
                {valuation && valuation.feeTrapCount > 0 ? (
                  <span className="ml-1.5 font-semibold text-[#B45309]">
                    · {valuation.feeTrapCount} en trampa
                  </span>
                ) : null}
              </p>
            </div>
            <div className="bg-white p-4">
              <p className="text-xs text-slate-500">PnL realizado</p>
              <p
                className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                  totalRealized > 0
                    ? 'text-[#059669]'
                    : totalRealized < 0
                      ? 'text-[#DC2626]'
                      : 'text-[#0F172A]'
                }`}
              >
                {totalRealized >= 0 ? '+' : ''}
                {formatUSDT(totalRealized)}
              </p>
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                Costes: {formatUSDT(paper.totals.totalCosts)}
              </p>
            </div>
            <div className="bg-white p-4">
              <p className="text-xs text-slate-500">Ecuación contable</p>
              <p
                className={`mt-1 font-mono text-lg font-semibold ${
                  paper.invariant?.balanced ? 'text-[#059669]' : 'text-[#DC2626]'
                }`}
              >
                {paper.invariant?.balanced ? 'Cuadrada' : 'Descuadre'}
              </p>
              <p className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
                Dif.: {paper.invariant ? paper.invariant.discrepancy.toFixed(6) : '0.000000'}
              </p>
            </div>
          </section>

          {/* Controls: Deposit + New Intent */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-[#0F172A]">Depósito virtual</h2>
              <p className="text-slate-500">Añade saldo ficticio para pruebas (queda registrado en el ledger).</p>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="1"
                  step="100"
                  aria-label="Monto de depósito virtual"
                  value={depositAmt}
                  onChange={(e) => setDepositAmt(e.target.value)}
                  className="flex-1 min-w-0 rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () => paperClient.deposit(Number(depositAmt)),
                      `Depósito virtual de ${depositAmt} USDT registrado.`
                    )
                  }
                  className="rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-[#0F172A] hover:bg-slate-50 whitespace-nowrap disabled:opacity-60"
                >
                  Depositar
                </button>
              </div>
              <p className="font-mono text-[11px] text-slate-400 pt-1">
                Depósitos acum.: {formatUSDT(paper.account.virtualDeposits)}
              </p>
            </section>

            <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                1. Registrar nueva intención PAPER
              </h2>
              <p className="text-slate-500">
                Una intención no ejecuta compra ni venta: primero se promueve a orden pendiente y luego a fill simulado.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-slate-500 mb-1" htmlFor="int-pair">
                    Par
                  </label>
                  <select
                    id="int-pair"
                    value={intentPair}
                    onChange={(e) => setIntentPair(e.target.value as TradingPair)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs bg-white"
                  >
                    {SUPPORTED_PAIRS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1" htmlFor="int-side">
                    Dirección
                  </label>
                  <select
                    id="int-side"
                    value={intentSide}
                    onChange={(e) => setIntentSide(e.target.value as 'buy' | 'sell')}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                  >
                    <option value="buy">Compra (buy)</option>
                    <option value="sell">Venta (sell)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1" htmlFor="int-amt">
                    Importe (USDT)
                  </label>
                  <input
                    id="int-amt"
                    type="number"
                    min="10"
                    step="50"
                    value={intentNotional}
                    onChange={(e) => setIntentNotional(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const res = await paperClient.createIntent(
                          intentPair,
                          intentSide,
                          Number(intentNotional),
                          intentReason
                        );
                        return res.state;
                      }, 'Intención registrada. Ahora puedes convertirla en orden pendiente.')
                    }
                    className="w-full rounded-md bg-[#0F172A] px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    Crear intención
                  </button>
                </div>
              </div>
              <input
                type="text"
                aria-label="Motivo de la intención"
                value={intentReason}
                onChange={(e) => setIntentReason(e.target.value)}
                placeholder="Motivo de la intención..."
                className="w-full rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
              />
              {(() => {
                const refMark = markPrices[intentPair] ?? 0;
                const costInfo = evaluateFixedCostBreakeven(refMark, Number(intentNotional));
                return (
                  <p className="font-mono text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5">
                    Tarifa BNB 0,075% + desliz. 0,05%/lado ({costInfo.roundTripCostPct.toFixed(2)}% ida/vuelta ·{' '}
                    {formatUSDT(costInfo.roundTripCostUsdt)}) · Mínimo +{costInfo.minMovePct.toFixed(2)}% para cubrir
                    costes fijos
                    {costInfo.breakevenPrice !== null ? ` (BE ${costInfo.breakevenPrice.toFixed(2)} USDT)` : ''}.
                  </p>
                );
              })()}
            </section>
          </div>

          {/* Intents & Orders Lifecycle */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  2. Intenciones ({paper.intents.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {paper.intents.length === 0 ? (
                  <p className="px-5 py-4 text-slate-400">Sin intenciones registradas.</p>
                ) : (
                  paper.intents.map((it) => (
                    <div key={it.id} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono font-medium text-[#0F172A]">
                          {it.side.toUpperCase()} {it.pair} · {formatUSDT(it.requestedNotional)}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">{it.reason}</p>
                      </div>
                      {it.status === 'open' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              const res = await paperClient.promoteToOrder(it.id, it.pair);
                              return res.state;
                            }, `Intención promovida a orden pendiente (${it.pair}).`)
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-[#1D4ED8] hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          Crear orden
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                      ) : (
                        <span className="font-mono text-[10px] uppercase text-slate-400 shrink-0">
                          {it.status === 'promoted' ? 'Convertida' : 'Cancelada'}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  3. Órdenes pendientes e historial ({paper.orders.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {paper.orders.length === 0 ? (
                  <p className="px-5 py-4 text-slate-400">Sin órdenes creadas.</p>
                ) : (
                  paper.orders.map((ord) => (
                    <div key={ord.id} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono font-medium text-[#0F172A]">
                          {ord.side.toUpperCase()} {ord.quantity.toFixed(5)} {ord.pair.split('/')[0]}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Ref: {ord.refPrice.toFixed(2)} · {ord.status}
                        </p>
                      </div>
                      {ord.status === 'pending' ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () => paperClient.fillOrder(ord.id, ord.pair),
                                `Fill simulado ejecutado para ${ord.pair} (con comisión y deslizamiento).`
                              )
                            }
                            className="rounded bg-[#059669] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 whitespace-nowrap"
                          >
                            Simular fill
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () => paperClient.cancelOrder(ord.id),
                                'Orden pendiente cancelada sin ejecutar fill.'
                              )
                            }
                            aria-label="Cancelar orden pendiente"
                            className="p-1 text-slate-400 hover:text-[#DC2626]"
                          >
                            <XCircle className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <span
                          className={`font-mono text-[10px] uppercase shrink-0 ${
                            ord.status === 'filled' ? 'text-[#059669] font-semibold' : 'text-slate-400'
                          }`}
                        >
                          {ord.status === 'filled' ? 'Ejecutada' : 'Cancelada'}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Positions & Fills */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Posiciones e inventario ({paper.positions.length})
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2 pl-5 pr-3 font-medium">Par</th>
                      <th className="py-2 px-3 font-medium text-right">Cant.</th>
                      <th className="py-2 px-3 font-medium text-right">Entrada</th>
                      <th className="py-2 px-3 font-medium text-right">PnL real.</th>
                      <th className="py-2 pl-3 pr-5 font-medium text-right">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {paper.positions.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-5 py-4 text-slate-400 font-sans">
                          Sin posiciones registradas aún.
                        </td>
                      </tr>
                    ) : (
                      paper.positions.map((pos) => {
                        const audit =
                          pos.status === 'open'
                            ? auditOpenPositionFees(pos.quantity, pos.avgEntryPrice, markPrices[pos.pair])
                            : null;
                        return (
                          <tr key={pos.id}>
                            <td className="py-2.5 pl-5 pr-3">
                              <div className="font-semibold text-[#0F172A]">{pos.pair}</div>
                              {audit && audit.breakevenPrice !== null ? (
                                <div className="mt-0.5 text-[10px] font-normal text-slate-500">
                                  BE {audit.breakevenPrice.toFixed(2)}
                                  {audit.netUnrealizedPnl !== null ? (
                                    <span
                                      className={`ml-1.5 ${
                                        audit.netUnrealizedPnl > 0
                                          ? 'text-[#059669]'
                                          : audit.netUnrealizedPnl < 0
                                            ? 'text-[#DC2626]'
                                            : 'text-slate-500'
                                      }`}
                                    >
                                      · Neto {audit.netUnrealizedPnl >= 0 ? '+' : ''}
                                      {audit.netUnrealizedPnl.toFixed(2)}
                                    </span>
                                  ) : null}
                                  {audit.inFeeTrap ? (
                                    <span className="ml-1.5 font-semibold text-[#B45309]">
                                      · ⚠ TRAMPA COMISIÓN
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </td>
                            <td className="py-2.5 px-3 text-right text-slate-600">{pos.quantity.toFixed(5)}</td>
                            <td className="py-2.5 px-3 text-right text-slate-600">{pos.avgEntryPrice.toFixed(2)}</td>
                            <td
                              className={`py-2.5 px-3 text-right ${
                                pos.realizedPnL > 0
                                  ? 'text-[#059669]'
                                  : pos.realizedPnL < 0
                                    ? 'text-[#DC2626]'
                                    : 'text-slate-500'
                              }`}
                            >
                              {pos.realizedPnL >= 0 ? '+' : ''}
                              {pos.realizedPnL.toFixed(2)}
                            </td>
                            <td className="py-2.5 pl-3 pr-5 text-right uppercase text-[10px] text-slate-500">
                              {pos.status === 'open' ? 'Abierta' : 'Cerrada'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Fills ejecutados ({paper.fills.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {paper.fills.length === 0 ? (
                  <p className="px-5 py-4 text-slate-400">Sin fills ejecutados.</p>
                ) : (
                  paper.fills.map((f) => (
                    <div key={f.id} className="px-5 py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-mono font-medium text-[#0F172A]">
                          {f.side.toUpperCase()} {f.quantity.toFixed(5)} {f.pair.split('/')[0]} @ {f.fillPrice.toFixed(2)}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          Comisión: {f.fee.toFixed(2)} · Desliz.: {f.slippageCost.toFixed(2)} USDT
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                        {formatUSDT(f.grossNotional)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
