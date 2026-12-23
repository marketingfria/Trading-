"""
Motor puro de calidad de velas e indicadores técnicos para Python 3.11 (Android · Chaquopy).
Espejo 1:1 de src/domain/marketQuality.ts y src/domain/technicalEngine.ts.
Sin dependencias externas de pip (solo librería estándar math).
"""

from __future__ import annotations

import math
from typing import Any


def filter_closed_candles(
    raw_candles: list[dict[str, Any]],
    now_ms: int,
    interval_ms: int,
) -> dict[str, Any]:
    """Filtra únicamente velas cerradas válidas y detecta huecos de continuidad."""
    valid: list[dict[str, Any]] = []
    discarded_open = 0
    discarded_invalid = 0

    for c in raw_candles:
        try:
            open_time = int(c["openTime"])
            close_time = int(c["closeTime"])
            o = float(c["open"])
            h = float(c["high"])
            l = float(c["low"])
            cl = float(c["close"])
            v = float(c["volume"])
        except (KeyError, TypeError, ValueError):
            discarded_invalid += 1
            continue

        if close_time > now_ms:
            discarded_open += 1
            continue

        if (
            not all(math.isfinite(x) for x in (o, h, l, cl, v))
            or o <= 0
            or h <= 0
            or l <= 0
            or cl <= 0
            or v < 0
            or h < max(o, cl, l)
            or l > min(o, cl, h)
        ):
            discarded_invalid += 1
            continue

        valid.append(
            {
                "openTime": open_time,
                "closeTime": close_time,
                "open": o,
                "high": h,
                "low": l,
                "close": cl,
                "volume": v,
            }
        )

    valid.sort(key=lambda x: x["openTime"])
    deduped: list[dict[str, Any]] = []
    discarded_duplicates = 0
    seen_open: set[int] = set()
    for bar in valid:
        ot = bar["openTime"]
        if ot in seen_open:
            discarded_duplicates += 1
            continue
        seen_open.add(ot)
        deduped.append(bar)
    valid = deduped

    gaps = 0
    for i in range(1, len(valid)):
        delta = valid[i]["openTime"] - valid[i - 1]["openTime"]
        if delta > int(interval_ms * 1.5):
            gaps += 1

    fresh = False
    age_ms = None
    if valid:
        age_ms = max(0, now_ms - valid[-1]["closeTime"])
        fresh = age_ms <= interval_ms * 2

    return {
        "candles": valid,
        "discardedOpen": discarded_open,
        "discardedInvalid": discarded_invalid,
        "discardedDuplicates": discarded_duplicates,
        "gaps": gaps,
        "ageMs": age_ms,
        "freshnessOk": fresh,
        "integrityOk": len(valid) >= 30 and gaps == 0 and discarded_invalid == 0,
    }


def sma(values: list[float], period: int) -> float | None:
    if period <= 0 or len(values) < period:
        return None
    window = values[-period:]
    return sum(window) / period


def ema_series(values: list[float], period: int) -> list[float]:
    if period <= 0 or len(values) < period:
        return []
    k = 2.0 / (period + 1)
    first = sum(values[:period]) / period
    out = [first]
    for v in values[period:]:
        out.append(v * k + out[-1] * (1.0 - k))
    return out


def ema(values: list[float], period: int) -> float | None:
    series = ema_series(values, period)
    return series[-1] if series else None


def rsi_wilder(closes: list[float], period: int = 14) -> float | None:
    if len(closes) < period + 1:
        return None
    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        delta = closes[i] - closes[i - 1]
        if delta >= 0:
            gains += delta
        else:
            losses += abs(delta)

    avg_gain = gains / period
    avg_loss = losses / period
    for i in range(period + 1, len(closes)):
        delta = closes[i] - closes[i - 1]
        gain = delta if delta > 0 else 0.0
        loss = abs(delta) if delta < 0 else 0.0
        avg_gain = ((avg_gain * (period - 1)) + gain) / period
        avg_loss = ((avg_loss * (period - 1)) + loss) / period

    if avg_loss == 0.0:
        return 100.0
    rs = avg_gain / avg_loss
    return 100.0 - (100.0 / (1.0 + rs))


def macd(closes: list[float]) -> dict[str, float] | None:
    if len(closes) < 35:
        return None
    fast = ema_series(closes, 12)
    slow = ema_series(closes, 26)
    offset = len(fast) - len(slow)
    macd_line = [fast[i + offset] - slow[i] for i in range(len(slow))]
    signal_line = ema_series(macd_line, 9)
    if not signal_line:
        return None
    m = macd_line[-1]
    s = signal_line[-1]
    return {"macd": round(m, 4), "signal": round(s, 4), "histogram": round(m - s, 4)}


def atr(candles: list[dict[str, Any]], period: int = 14) -> float | None:
    if len(candles) < period + 1:
        return None
    trs: list[float] = []
    for i in range(1, len(candles)):
        h = candles[i]["high"]
        l = candles[i]["low"]
        pc = candles[i - 1]["close"]
        trs.append(max(h - l, abs(h - pc), abs(l - pc)))
    val = sum(trs[:period]) / period
    for tr in trs[period:]:
        val = ((val * (period - 1)) + tr) / period
    return val


def bollinger(closes: list[float], period: int = 20, mult: float = 2.0) -> dict[str, float] | None:
    if len(closes) < period:
        return None
    window = closes[-period:]
    mid = sum(window) / period
    variance = sum((x - mid) ** 2 for x in window) / period
    sd = math.sqrt(variance)
    return {
        "middle": round(mid, 4),
        "upper": round(mid + mult * sd, 4),
        "lower": round(mid - mult * sd, 4),
    }


def analyze_technicals(candles: list[dict[str, Any]]) -> dict[str, Any]:
    """Evalúa múltiples indicadores para no decidir nunca por uno solo."""
    closes = [c["close"] for c in candles]
    if len(closes) < 30:
        return {"bias": "UNKNOWN", "lastClose": closes[-1] if closes else None, "indicators": {}}

    last_close = closes[-1]
    ema20 = ema(closes, 20)
    ema50 = ema(closes, 50)
    sma20 = sma(closes, 20)
    rsi14 = rsi_wilder(closes, 14)
    macd_val = macd(closes)
    atr14 = atr(candles, 14)
    bb = bollinger(closes, 20, 2.0)

    bull_votes = 0
    bear_votes = 0

    if ema20 is not None and ema50 is not None:
        if ema20 > ema50:
            bull_votes += 1
        elif ema20 < ema50:
            bear_votes += 1

    if macd_val is not None:
        if macd_val["histogram"] > 0:
            bull_votes += 1
        elif macd_val["histogram"] < 0:
            bear_votes += 1

    if rsi14 is not None:
        if rsi14 >= 55:
            bull_votes += 1
        elif rsi14 <= 45:
            bear_votes += 1

    if bull_votes >= 2 and bull_votes > bear_votes:
        bias = "BULLISH"
    elif bear_votes >= 2 and bear_votes > bull_votes:
        bias = "BEARISH"
    else:
        bias = "RANGING"

    return {
        "bias": bias,
        "lastClose": round(last_close, 4),
        "bullVotes": bull_votes,
        "bearVotes": bear_votes,
        "indicators": {
            "ema20": round(ema20, 4) if ema20 is not None else None,
            "ema50": round(ema50, 4) if ema50 is not None else None,
            "sma20": round(sma20, 4) if sma20 is not None else None,
            "rsi14": round(rsi14, 2) if rsi14 is not None else None,
            "macd": macd_val,
            "atr14": round(atr14, 4) if atr14 is not None else None,
            "bollinger": bb,
        },
    }
