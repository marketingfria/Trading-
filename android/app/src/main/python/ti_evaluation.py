"""
Evaluador Walk-Forward puro (IS / OOS / Holdout) en Python 3.11 sin dependencias externas.
- Partición estrictamente cronológica: 60% in_sample, 20% out_of_sample, 20% holdout.
- Ejecución sin lookahead: la señal se calcula al cierre de la vela i y se ejecuta en apertura de i+1.
- Costes reales simulados en entrada y salida (comisión Binance BNB 0.075% + deslizamiento 0.05% por lado por defecto).
- Holdout se evalúa en solo lectura y nunca se usa para ajustar ni seleccionar parámetros.
"""

from __future__ import annotations

import math
from typing import Any


def split_walk_forward(candles: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Divide velas ordenadas cronológicamente en 60% IS, 20% OOS y 20% Holdout sin solapamiento."""
    n = len(candles)
    if n < 30:
        return {"in_sample": [], "out_of_sample": [], "holdout": []}
    ordered = sorted(candles, key=lambda c: c["openTime"])
    is_end = int(n * 0.60)
    oos_end = int(n * 0.80)
    return {
        "in_sample": ordered[:is_end],
        "out_of_sample": ordered[is_end:oos_end],
        "holdout": ordered[oos_end:],
    }


def _compute_ema_list(closes: list[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(closes)
    if period <= 0 or len(closes) < period:
        return out
    k = 2.0 / (period + 1)
    val = sum(closes[:period]) / period
    out[period - 1] = val
    for i in range(period, len(closes)):
        val = closes[i] * k + val * (1.0 - k)
        out[i] = val
    return out


def _compute_rsi_list(closes: list[float], period: int = 14) -> list[float | None]:
    """RSI de Wilder alineado índice a índice con closes."""
    out: list[float | None] = [None] * len(closes)
    if period <= 0 or len(closes) <= period:
        return out
    gains: list[float] = []
    losses: list[float] = []
    for i in range(1, period + 1):
        delta = closes[i] - closes[i - 1]
        gains.append(max(delta, 0.0))
        losses.append(max(-delta, 0.0))
    avg_gain = sum(gains) / period
    avg_loss = sum(losses) / period

    def _rsi_val(ag: float, al: float) -> float:
        if al == 0.0:
            return 100.0 if ag > 0.0 else 50.0
        rs = ag / al
        return 100.0 - (100.0 / (1.0 + rs))

    out[period] = _rsi_val(avg_gain, avg_loss)
    for i in range(period + 1, len(closes)):
        delta = closes[i] - closes[i - 1]
        gain = max(delta, 0.0)
        loss = max(-delta, 0.0)
        avg_gain = ((avg_gain * (period - 1)) + gain) / period
        avg_loss = ((avg_loss * (period - 1)) + loss) / period
        out[i] = _rsi_val(avg_gain, avg_loss)
    return out


def _compute_bollinger_lists(
    closes: list[float],
    period: int = 20,
    mult: float = 2.0,
) -> tuple[list[float | None], list[float | None]]:
    """Devuelve (mid, upper) de Bollinger alineados con closes."""
    n = len(closes)
    mids: list[float | None] = [None] * n
    uppers: list[float | None] = [None] * n
    if period <= 0 or n < period:
        return mids, uppers
    for i in range(period - 1, n):
        window = closes[i - period + 1 : i + 1]
        mean = sum(window) / period
        var = sum((x - mean) ** 2 for x in window) / period
        std = math.sqrt(var)
        mids[i] = mean
        uppers[i] = mean + mult * std
    return mids, uppers


def _empty_split_metrics(candle_count: int) -> dict[str, Any]:
    return {
        "candleCount": candle_count,
        "trades": 0,
        "wins": 0,
        "winRatePct": 0.0,
        "grossReturnPct": 0.0,
        "netReturnPct": 0.0,
        "totalCostPct": 0.0,
        "feeTrapTrades": 0,
        "flippedByFees": False,
        "profitFactor": 0.0,
        "maxDrawdownPct": 0.0,
        "expectancyPct": 0.0,
        "maxConsecutiveLosses": 0,
        "sharpeLike": 0.0,
        "buyHoldReturnPct": 0.0,
        "alphaVsHoldPct": 0.0,
    }


def _compute_split_metrics(
    candle_count: int,
    trade_returns_gross: list[float],
    trade_returns_net: list[float],
    equity: float,
    max_dd: float,
    buy_hold_pct: float = 0.0,
) -> dict[str, Any]:
    trades = len(trade_returns_net)
    if trades == 0:
        empty = _empty_split_metrics(candle_count)
        empty["buyHoldReturnPct"] = round(buy_hold_pct, 3)
        empty["alphaVsHoldPct"] = round(-buy_hold_pct, 3)
        return empty

    wins = sum(1 for r in trade_returns_net if r > 0)
    gross_equity = 1.0
    for r in trade_returns_gross:
        gross_equity *= (1.0 + r)

    pos_sum = sum(r for r in trade_returns_net if r > 0)
    neg_sum = abs(sum(r for r in trade_returns_net if r < 0))
    if neg_sum > 0:
        pf_val = round(pos_sum / neg_sum, 3)
    elif pos_sum > 0:
        pf_val = 99.0
    else:
        pf_val = 0.0

    # Racha máxima de pérdidas consecutivas
    max_streak = 0
    cur_streak = 0
    for r in trade_returns_net:
        if r <= 0:
            cur_streak += 1
            if cur_streak > max_streak:
                max_streak = cur_streak
        else:
            cur_streak = 0

    # Ratio riesgo/retorno por operación (Sharpe-like no parametrizado)
    mean_r = sum(trade_returns_net) / trades
    if trades >= 2:
        var_r = sum((r - mean_r) ** 2 for r in trade_returns_net) / (trades - 1)
        std_r = math.sqrt(var_r)
        sharpe_like = round((mean_r / std_r) * math.sqrt(trades), 3) if std_r > 1e-12 else 0.0
    else:
        sharpe_like = 0.0

    net_pct = (equity - 1.0) * 100.0
    gross_pct = (gross_equity - 1.0) * 100.0
    expectancy = mean_r * 100.0
    fee_trap_trades = sum(
        1 for g, n in zip(trade_returns_gross, trade_returns_net) if g > 1e-9 and n <= 0.0
    )
    flipped_by_fees = (gross_pct > 1e-9) and (net_pct <= 0.0)

    return {
        "candleCount": candle_count,
        "trades": trades,
        "wins": wins,
        "winRatePct": round((wins / trades) * 100.0, 2),
        "grossReturnPct": round(gross_pct, 3),
        "netReturnPct": round(net_pct, 3),
        "totalCostPct": round(gross_pct - net_pct, 3),
        "feeTrapTrades": fee_trap_trades,
        "flippedByFees": flipped_by_fees,
        "profitFactor": pf_val,
        "maxDrawdownPct": round(max_dd * 100.0, 3),
        "expectancyPct": round(expectancy, 3),
        "maxConsecutiveLosses": max_streak,
        "sharpeLike": sharpe_like,
        "buyHoldReturnPct": round(buy_hold_pct, 3),
        "alphaVsHoldPct": round(net_pct - buy_hold_pct, 3),
    }


def _run_long_only_signals(
    candles: list[dict[str, Any]],
    entry_signals: list[bool],
    exit_signals: list[bool],
    start_idx: int,
    commission_rate: float,
    slippage_rate: float,
) -> dict[str, Any]:
    """Motor común sin lookahead: señal en vela i, ejecución en apertura de i+1."""
    cost_per_side = commission_rate + slippage_rate
    equity = 1.0
    peak = 1.0
    max_dd = 0.0
    in_pos = False
    entry_price = 0.0
    trade_returns_net: list[float] = []
    trade_returns_gross: list[float] = []

    for i in range(max(0, start_idx), len(candles) - 1):
        next_open = float(candles[i + 1]["open"])
        if next_open <= 0:
            continue
        if not in_pos and entry_signals[i]:
            in_pos = True
            entry_price = next_open
        elif in_pos and exit_signals[i]:
            gross_ret = (next_open - entry_price) / entry_price
            net_ret = ((next_open * (1.0 - cost_per_side)) / (entry_price * (1.0 + cost_per_side))) - 1.0
            trade_returns_gross.append(gross_ret)
            trade_returns_net.append(net_ret)
            equity *= (1.0 + net_ret)
            peak = max(peak, equity)
            dd = (peak - equity) / peak if peak > 0 else 0.0
            max_dd = max(max_dd, dd)
            in_pos = False

    # Cierra cualquier posición abierta al último cierre para no ocultar pérdidas latentes
    if in_pos and entry_price > 0:
        final_close = float(candles[-1]["close"])
        gross_ret = (final_close - entry_price) / entry_price
        net_ret = ((final_close * (1.0 - cost_per_side)) / (entry_price * (1.0 + cost_per_side))) - 1.0
        trade_returns_gross.append(gross_ret)
        trade_returns_net.append(net_ret)
        equity *= (1.0 + net_ret)
        peak = max(peak, equity)
        dd = (peak - equity) / peak if peak > 0 else 0.0
        max_dd = max(max_dd, dd)

    # Benchmark Buy & Hold estricto dentro de este mismo bloque (con costes ida y vuelta)
    buy_hold_pct = 0.0
    if len(candles) >= 2:
        bh_start = float(candles[0]["open"])
        bh_end = float(candles[-1]["close"])
        if bh_start > 0:
            buy_hold_pct = (
                ((bh_end * (1.0 - cost_per_side)) / (bh_start * (1.0 + cost_per_side))) - 1.0
            ) * 100.0

    return _compute_split_metrics(len(candles), trade_returns_gross, trade_returns_net, equity, max_dd, buy_hold_pct)


def simulate_ema_crossover_split(
    candles: list[dict[str, Any]],
    fast: int = 9,
    slow: int = 21,
    commission_rate: float = 0.00075,
    slippage_rate: float = 0.0005,
) -> dict[str, Any]:
    """Simula cruce EMA fast/slow long-only sin lookahead y con costes de entrada/salida."""
    if len(candles) < slow + 2:
        return _empty_split_metrics(len(candles))

    closes = [float(c["close"]) for c in candles]
    fast_ema = _compute_ema_list(closes, fast)
    slow_ema = _compute_ema_list(closes, slow)
    entries = [False] * len(candles)
    exits = [False] * len(candles)
    for i in range(slow, len(candles) - 1):
        pf, ps = fast_ema[i - 1], slow_ema[i - 1]
        cf, cs = fast_ema[i], slow_ema[i]
        if pf is None or ps is None or cf is None or cs is None:
            continue
        entries[i] = (pf <= ps) and (cf > cs)
        exits[i] = (pf >= ps) and (cf < cs)

    return _run_long_only_signals(candles, entries, exits, slow, commission_rate, slippage_rate)


def simulate_rsi_mean_reversion_split(
    candles: list[dict[str, Any]],
    period: int = 14,
    entry_level: float = 30.0,
    exit_level: float = 55.0,
    commission_rate: float = 0.00075,
    slippage_rate: float = 0.0005,
) -> dict[str, Any]:
    """Reversión a la media long-only: entra cuando RSI recupera sobre entry_level y sale al llegar a exit_level."""
    if len(candles) < period + 3:
        return _empty_split_metrics(len(candles))

    closes = [float(c["close"]) for c in candles]
    rsi = _compute_rsi_list(closes, period)
    entries = [False] * len(candles)
    exits = [False] * len(candles)
    for i in range(period + 1, len(candles) - 1):
        pr, cr = rsi[i - 1], rsi[i]
        if pr is None or cr is None:
            continue
        entries[i] = (pr < entry_level) and (cr >= entry_level)
        exits[i] = cr >= exit_level

    return _run_long_only_signals(candles, entries, exits, period + 1, commission_rate, slippage_rate)


def simulate_bollinger_breakout_split(
    candles: list[dict[str, Any]],
    period: int = 20,
    mult: float = 2.0,
    commission_rate: float = 0.00075,
    slippage_rate: float = 0.0005,
) -> dict[str, Any]:
    """Ruptura de Bollinger long-only: entra al cerrar sobre banda superior y sale bajo la media central."""
    if len(candles) < period + 2:
        return _empty_split_metrics(len(candles))

    closes = [float(c["close"]) for c in candles]
    mids, uppers = _compute_bollinger_lists(closes, period, mult)
    entries = [False] * len(candles)
    exits = [False] * len(candles)
    for i in range(period, len(candles) - 1):
        pu, cu, cm = uppers[i - 1], uppers[i], mids[i]
        if pu is None or cu is None or cm is None:
            continue
        entries[i] = (closes[i - 1] <= pu) and (closes[i] > cu)
        exits[i] = closes[i] < cm

    return _run_long_only_signals(candles, entries, exits, period, commission_rate, slippage_rate)


def _apply_gate(
    strategy_id: str,
    strategy_name: str,
    params: dict[str, Any],
    total_candles: int,
    results: dict[str, dict[str, Any]],
    commission_rate: float,
    slippage_rate: float,
) -> dict[str, Any]:
    is_m = results["in_sample"]
    oos_m = results["out_of_sample"]
    ho_m = results["holdout"]

    reasons: list[str] = []
    if is_m["trades"] < 2 or oos_m["trades"] < 1 or ho_m["trades"] < 1:
        reasons.append("Muestra de operaciones insuficiente en algún bloque.")
    if is_m["netReturnPct"] <= 0:
        reasons.append("Rentabilidad neta IS <= 0%.")
    if oos_m["netReturnPct"] <= 0 or oos_m["profitFactor"] < 1.1:
        reasons.append("OOS no supera criterio neto/PF >= 1.1.")
    if ho_m["netReturnPct"] <= 0 or ho_m["profitFactor"] < 1.1:
        reasons.append("Holdout no supera criterio neto/PF >= 1.1.")
    if max(oos_m["maxDrawdownPct"], ho_m["maxDrawdownPct"]) > 15.0:
        reasons.append("Drawdown OOS/Holdout supera 15%.")

    passed_gate = len(reasons) == 0
    # Nunca se auto-habilita para dinero real; si aprueba queda en 'testing' para revisión manual
    strategy_status = "testing" if passed_gate else "rejected"
    verdict = "CANDIDATA_A_REVISIÓN" if passed_gate else "RECHAZADA"

    out: dict[str, Any] = {
        "strategyId": strategy_id,
        "strategyVersion": "1.0.0",
        "strategyName": strategy_name,
        "params": params,
        "roundTripCostPct": round((commission_rate + slippage_rate) * 2 * 100.0, 3),
        "totalCandles": total_candles,
        "splits": results,
        "passedGate": passed_gate,
        "strategyStatus": strategy_status,
        "verdict": verdict,
        "holdoutLocked": True,
        "reasons": reasons if reasons else ["Supera IS, OOS y Holdout tras costes. Requiere revisión manual antes de habilitar."],
    }
    if "fast" in params and "slow" in params:
        out["fast"] = params["fast"]
        out["slow"] = params["slow"]
    return out


def evaluate_walk_forward(
    candles: list[dict[str, Any]],
    fast: int = 9,
    slow: int = 21,
    commission_rate: float = 0.00075,
    slippage_rate: float = 0.0005,
) -> dict[str, Any]:
    """Evalúa la misma estrategia EMA sin ajustar parámetros en IS, OOS y Holdout."""
    splits = split_walk_forward(candles)
    results = {
        name: simulate_ema_crossover_split(split_candles, fast, slow, commission_rate, slippage_rate)
        for name, split_candles in splits.items()
    }
    return _apply_gate(
        strategy_id=f"ema-cross-{fast}-{slow}",
        strategy_name=f"Cruce EMA {fast}/{slow} (long-only)",
        params={"fast": fast, "slow": slow},
        total_candles=len(candles),
        results=results,
        commission_rate=commission_rate,
        slippage_rate=slippage_rate,
    )


def evaluate_strategy_suite(
    candles: list[dict[str, Any]],
    commission_rate: float = 0.00075,
    slippage_rate: float = 0.0005,
) -> dict[str, Any]:
    """
    Evalúa 3 estrategias independientes sobre la MISMA partición cronológica IS/OOS/Holdout.
    Ordena el ranking exclusivamente por desempeño OOS (nunca usa Holdout para seleccionar).
    """
    splits = split_walk_forward(candles)
    specs = [
        (
            "ema-cross-9-21",
            "Cruce EMA 9/21",
            {"fast": 9, "slow": 21},
            lambda s: simulate_ema_crossover_split(s, 9, 21, commission_rate, slippage_rate),
        ),
        (
            "rsi-mean-reversion-14",
            "Reversión RSI 14 (30/55)",
            {"period": 14, "entryLevel": 30.0, "exitLevel": 55.0},
            lambda s: simulate_rsi_mean_reversion_split(s, 14, 30.0, 55.0, commission_rate, slippage_rate),
        ),
        (
            "bollinger-breakout-20",
            "Ruptura Bollinger 20/2.0",
            {"period": 20, "mult": 2.0},
            lambda s: simulate_bollinger_breakout_split(s, 20, 2.0, commission_rate, slippage_rate),
        ),
    ]

    evaluations: list[dict[str, Any]] = []
    for sid, sname, params, runner in specs:
        res = {name: runner(split_candles) for name, split_candles in splits.items()}
        evaluations.append(
            _apply_gate(sid, sname, params, len(candles), res, commission_rate, slippage_rate)
        )

    # Ranking estrictamente por OOS (sin fuga de Holdout)
    evaluations.sort(
        key=lambda e: (
            1 if (e["splits"]["out_of_sample"]["netReturnPct"] > 0 and e["splits"]["out_of_sample"]["profitFactor"] >= 1.1) else 0,
            e["splits"]["out_of_sample"]["netReturnPct"],
            e["splits"]["out_of_sample"]["profitFactor"],
            -e["splits"]["out_of_sample"]["maxDrawdownPct"],
        ),
        reverse=True,
    )

    return {
        "totalCandles": len(candles),
        "roundTripCostPct": round((commission_rate + slippage_rate) * 2 * 100.0, 3),
        "rankingBasis": "out_of_sample_only",
        "holdoutLocked": True,
        "bestStrategyId": evaluations[0]["strategyId"] if evaluations else None,
        "strategies": evaluations,
    }
