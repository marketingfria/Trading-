"""
Evaluador Walk-Forward puro (IS / OOS / Holdout) en Python 3.11 sin dependencias externas.
- Partición estrictamente cronológica: 60% in_sample, 20% out_of_sample, 20% holdout.
- Ejecución sin lookahead: la señal se calcula al cierre de la vela i y se ejecuta en apertura de i+1.
- Costes reales simulados en entrada y salida (comisión 0.10% + deslizamiento 0.05% por lado).
- Holdout se evalúa una sola vez y nunca se usa para ajustar parámetros.
"""

from __future__ import annotations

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


def simulate_ema_crossover_split(
    candles: list[dict[str, Any]],
    fast: int = 9,
    slow: int = 21,
    commission_rate: float = 0.001,
    slippage_rate: float = 0.0005,
) -> dict[str, Any]:
    """Simula cruce EMA fast/slow long-only sin lookahead y con costes de entrada/salida."""
    if len(candles) < slow + 2:
        return {
            "candleCount": len(candles),
            "trades": 0,
            "wins": 0,
            "winRatePct": 0.0,
            "grossReturnPct": 0.0,
            "netReturnPct": 0.0,
            "totalCostPct": 0.0,
            "profitFactor": 0.0,
            "maxDrawdownPct": 0.0,
            "expectancyPct": 0.0,
        }

    closes = [float(c["close"]) for c in candles]
    fast_ema = _compute_ema_list(closes, fast)
    slow_ema = _compute_ema_list(closes, slow)
    cost_per_side = commission_rate + slippage_rate

    equity = 1.0
    peak = 1.0
    max_dd = 0.0
    in_pos = False
    entry_price = 0.0
    trade_returns_net: list[float] = []
    trade_returns_gross: list[float] = []

    for i in range(slow, len(candles) - 1):
        pf, ps = fast_ema[i - 1], slow_ema[i - 1]
        cf, cs = fast_ema[i], slow_ema[i]
        if pf is None or ps is None or cf is None or cs is None:
            continue

        next_open = float(candles[i + 1]["open"])
        if next_open <= 0:
            continue

        crossed_up = (pf <= ps) and (cf > cs)
        crossed_down = (pf >= ps) and (cf < cs)

        if not in_pos and crossed_up:
            in_pos = True
            entry_price = next_open
        elif in_pos and crossed_down:
            gross_ret = (next_open - entry_price) / entry_price
            net_ret = ((next_open * (1.0 - cost_per_side)) / (entry_price * (1.0 + cost_per_side))) - 1.0
            trade_returns_gross.append(gross_ret)
            trade_returns_net.append(net_ret)
            equity *= (1.0 + net_ret)
            peak = max(peak, equity)
            dd = (peak - equity) / peak if peak > 0 else 0.0
            max_dd = max(max_dd, dd)
            in_pos = False

    # Close any open trade cleanly at final bar close to avoid hiding open losses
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

    trades = len(trade_returns_net)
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

    net_pct = (equity - 1.0) * 100.0
    gross_pct = (gross_equity - 1.0) * 100.0
    expectancy = (sum(trade_returns_net) / trades) * 100.0 if trades > 0 else 0.0

    return {
        "candleCount": len(candles),
        "trades": trades,
        "wins": wins,
        "winRatePct": round((wins / trades) * 100.0, 2) if trades > 0 else 0.0,
        "grossReturnPct": round(gross_pct, 3),
        "netReturnPct": round(net_pct, 3),
        "totalCostPct": round(gross_pct - net_pct, 3),
        "profitFactor": pf_val,
        "maxDrawdownPct": round(max_dd * 100.0, 3),
        "expectancyPct": round(expectancy, 3),
    }


def evaluate_walk_forward(
    candles: list[dict[str, Any]],
    fast: int = 9,
    slow: int = 21,
    commission_rate: float = 0.001,
    slippage_rate: float = 0.0005,
) -> dict[str, Any]:
    """Evalúa la misma estrategia sin ajustar parámetros en IS, OOS y Holdout."""
    splits = split_walk_forward(candles)
    results = {
        name: simulate_ema_crossover_split(split_candles, fast, slow, commission_rate, slippage_rate)
        for name, split_candles in splits.items()
    }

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
    # Never auto-approve to live/real trading; passing gate keeps strategy in 'testing' pending manual review
    strategy_status = "testing" if passed_gate else "rejected"
    verdict = "CANDIDATA_A_REVISIÓN" if passed_gate else "RECHAZADA"

    return {
        "strategyId": f"ema-cross-{fast}-{slow}",
        "strategyVersion": "1.0.0",
        "strategyName": f"Cruce EMA {fast}/{slow} (long-only)",
        "fast": fast,
        "slow": slow,
        "roundTripCostPct": round((commission_rate + slippage_rate) * 2 * 100.0, 3),
        "totalCandles": len(candles),
        "splits": results,
        "passedGate": passed_gate,
        "strategyStatus": strategy_status,
        "verdict": verdict,
        "holdoutLocked": True,
        "reasons": reasons if reasons else ["Supera IS, OOS y Holdout tras costes. Requiere revisión manual antes de habilitar."],
    }
