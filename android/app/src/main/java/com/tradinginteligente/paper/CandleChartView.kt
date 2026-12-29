package com.tradinginteligente.paper

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.util.TypedValue
import android.view.View
import org.json.JSONObject
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

class CandleChartView(context: Context) : View(context) {

    private data class Candle(val o: Double, val h: Double, val l: Double, val c: Double)

    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Float = v * density
    private fun sp(v: Float): Float = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_SP,
        v,
        resources.displayMetrics,
    )

    private var pairLabel: String = "BTC/USDT"
    private var timeframeLabel: String = "15m"
    private var qualityLabel: String = ""
    private var qualityColor: Int = Color.parseColor("#059669")
    private var showRiskLevels: Boolean = true
    private var slPrice: Double? = null
    private var tp1Price: Double? = null
    private var tp2Price: Double? = null
    private var breakevenPrice: Double? = null
    private var alertLines: List<Pair<String, Double>> = emptyList()
    private var candles: List<Candle> = emptyList()
    private var ema20: List<Double?> = emptyList()
    private var ema50: List<Double?> = emptyList()

    private val bgRect = RectF()
    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.FILL
    }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#E2E8F0")
        style = Paint.Style.STROKE
        strokeWidth = dp(1f)
    }
    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#F1F5F9")
        style = Paint.Style.STROKE
        strokeWidth = dp(1f)
    }
    private val headerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#0F172A")
        textSize = sp(11.5f)
        typeface = Typeface.DEFAULT_BOLD
    }
    private val axisPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#64748B")
        textSize = sp(9.5f)
        typeface = Typeface.MONOSPACE
    }
    private val legendPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = sp(10f)
        typeface = Typeface.DEFAULT_BOLD
    }
    private val emptyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#64748B")
        textSize = sp(11.5f)
        textAlign = Paint.Align.CENTER
    }
    private val bullPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#059669")
        style = Paint.Style.FILL
        strokeWidth = dp(1.25f)
    }
    private val bearPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#DC2626")
        style = Paint.Style.FILL
        strokeWidth = dp(1.25f)
    }
    private val ema20Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#2563EB")
        style = Paint.Style.STROKE
        strokeWidth = dp(1.6f)
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    private val ema50Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#D97706")
        style = Paint.Style.STROKE
        strokeWidth = dp(1.6f)
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    private val lastLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#0F172A")
        style = Paint.Style.STROKE
        strokeWidth = dp(0.9f)
        pathEffect = DashPathEffect(floatArrayOf(dp(4f), dp(3f)), 0f)
    }
    private val lastBadgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#0F172A")
        style = Paint.Style.FILL
    }
    private val lastBadgeTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = sp(9f)
        typeface = Typeface.MONOSPACE
        textAlign = Paint.Align.CENTER
    }
    private val ema20Path = Path()
    private val ema50Path = Path()
    private val badgeRect = RectF()

    private val riskLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(1f)
        pathEffect = DashPathEffect(floatArrayOf(dp(5f), dp(4f)), 0f)
    }
    private val riskTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = sp(8.5f)
        typeface = Typeface.DEFAULT_BOLD
    }

    private val alertLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#7C3AED")
        style = Paint.Style.STROKE
        strokeWidth = dp(1.05f)
        pathEffect = DashPathEffect(floatArrayOf(dp(3f), dp(3f)), 0f)
    }
    private val alertTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#7C3AED")
        textSize = sp(8.5f)
        typeface = Typeface.DEFAULT_BOLD
        textAlign = Paint.Align.RIGHT
    }

    private val breakevenLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#0284C7")
        style = Paint.Style.STROKE
        strokeWidth = dp(1.25f)
        pathEffect = DashPathEffect(floatArrayOf(dp(6f), dp(3f)), 0f)
    }
    private val breakevenTextPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#0284C7")
        textSize = sp(8.5f)
        typeface = Typeface.DEFAULT_BOLD
    }

    fun setShowRiskLevels(show: Boolean) {
        if (showRiskLevels != show) {
            showRiskLevels = show
            invalidate()
        }
    }

    fun setBreakevenPrice(price: Double?) {
        val clean = if (price != null && price.isFinite() && price > 0.0) price else null
        if (breakevenPrice != clean) {
            breakevenPrice = clean
            invalidate()
        }
    }

    fun setAlertLines(lines: List<Pair<String, Double>>) {
        val clean = lines.filter { (dir, price) -> (dir == "above" || dir == "below") && price.isFinite() && price > 0.0 }
        if (alertLines != clean) {
            alertLines = clean
            invalidate()
        }
    }

    fun setData(pair: String, chartJson: JSONObject?, timeframe: String = "15m") {
        pairLabel = pair
        timeframeLabel = timeframe
        if (chartJson == null) {
            candles = emptyList()
            ema20 = emptyList()
            ema50 = emptyList()
            qualityLabel = ""
            slPrice = null
            tp1Price = null
            tp2Price = null
            invalidate()
            return
        }
        val meta = chartJson.optJSONObject("meta")
        if (meta != null) {
            val fresh = meta.optBoolean("freshnessOk", true)
            val intact = meta.optBoolean("integrityOk", true)
            val gaps = meta.optInt("gaps", 0)
            when {
                !fresh || !intact -> {
                    qualityLabel = "ATRASO"
                    qualityColor = Color.parseColor("#DC2626")
                }
                gaps > 0 -> {
                    qualityLabel = "HUECOS:$gaps"
                    qualityColor = Color.parseColor("#D97706")
                }
                else -> {
                    qualityLabel = "OK"
                    qualityColor = Color.parseColor("#059669")
                }
            }
        } else {
            qualityLabel = ""
        }
        val rp = chartJson.optJSONObject("riskPlan")
        if (rp != null && rp.optBoolean("available")) {
            val sl = rp.optDouble("stopPrice", Double.NaN)
            val t1 = rp.optDouble("tp1Price", Double.NaN)
            val t2 = rp.optDouble("tp2Price", Double.NaN)
            slPrice = if (sl.isFinite() && sl > 0.0) sl else null
            tp1Price = if (t1.isFinite() && t1 > 0.0) t1 else null
            tp2Price = if (t2.isFinite() && t2 > 0.0) t2 else null
        } else {
            slPrice = null
            tp1Price = null
            tp2Price = null
        }
        val cArr = chartJson.optJSONArray("candles")
        val e20Arr = chartJson.optJSONArray("ema20")
        val e50Arr = chartJson.optJSONArray("ema50")
        val parsedCandles = mutableListOf<Candle>()
        val parsedE20 = mutableListOf<Double?>()
        val parsedE50 = mutableListOf<Double?>()

        if (cArr != null) {
            for (i in 0 until cArr.length()) {
                val obj = cArr.optJSONObject(i) ?: continue
                parsedCandles.add(
                    Candle(
                        o = obj.optDouble("o", 0.0),
                        h = obj.optDouble("h", 0.0),
                        l = obj.optDouble("l", 0.0),
                        c = obj.optDouble("c", 0.0),
                    )
                )
                val v20 = if (e20Arr != null && i < e20Arr.length() && !e20Arr.isNull(i)) {
                    e20Arr.optDouble(i)
                } else {
                    null
                }
                val v50 = if (e50Arr != null && i < e50Arr.length() && !e50Arr.isNull(i)) {
                    e50Arr.optDouble(i)
                } else {
                    null
                }
                parsedE20.add(if (v20 != null && v20.isFinite()) v20 else null)
                parsedE50.add(if (v50 != null && v50.isFinite()) v50 else null)
            }
        }
        candles = parsedCandles
        ema20 = parsedE20
        ema50 = parsedE50
        invalidate()
    }

    private fun formatPrice(value: Double): String {
        return if (value >= 100.0) {
            String.format(Locale.US, "%.2f", value)
        } else {
            String.format(Locale.US, "%.3f", value)
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val pad = dp(12f)
        val inset = dp(0.75f)
        bgRect.set(inset, inset, w - inset, h - inset)
        canvas.drawRoundRect(bgRect, dp(10f), dp(10f), bgPaint)
        canvas.drawRoundRect(bgRect, dp(10f), dp(10f), borderPaint)

        val headerY = pad + dp(10f)
        val titleText = if (candles.isEmpty()) {
            "$pairLabel · $timeframeLabel"
        } else {
            "$pairLabel · $timeframeLabel · ${candles.size} velas"
        }
        canvas.drawText(titleText, pad, headerY, headerPaint)
        if (qualityLabel.isNotEmpty() && candles.isNotEmpty()) {
            val tx = pad + headerPaint.measureText(titleText) + dp(6f)
            legendPaint.color = qualityColor
            canvas.drawText("[$qualityLabel]", tx, headerY, legendPaint)
        }

        // Legend top-right
        val e50Label = "EMA50"
        val e20Label = "EMA20"
        val e50W = legendPaint.measureText(e50Label)
        val e20W = legendPaint.measureText(e20Label)
        legendPaint.color = ema50Paint.color
        canvas.drawText(e50Label, w - pad - e50W, headerY, legendPaint)
        legendPaint.color = ema20Paint.color
        canvas.drawText(e20Label, w - pad - e50W - dp(10f) - e20W, headerY, legendPaint)

        if (candles.isEmpty()) {
            canvas.drawText(
                "Sin velas aún. Pulsa «Analizar» para ver el gráfico.",
                w / 2f,
                h / 2f + dp(8f),
                emptyPaint,
            )
            return
        }

        var minPrice = Double.POSITIVE_INFINITY
        var maxPrice = Double.NEGATIVE_INFINITY
        candles.forEach {
            if (it.l < minPrice) minPrice = it.l
            if (it.h > maxPrice) maxPrice = it.h
        }
        ema20.forEach { v ->
            if (v != null) {
                if (v < minPrice) minPrice = v
                if (v > maxPrice) maxPrice = v
            }
        }
        ema50.forEach { v ->
            if (v != null) {
                if (v < minPrice) minPrice = v
                if (v > maxPrice) maxPrice = v
            }
        }
        if (showRiskLevels) {
            listOf(slPrice, tp1Price, tp2Price).forEach { lvl ->
                if (lvl != null) {
                    if (lvl < minPrice) minPrice = lvl
                    if (lvl > maxPrice) maxPrice = lvl
                }
            }
        }
        if (!minPrice.isFinite() || !maxPrice.isFinite()) return

        // Expand Y-axis for active alerts ONLY within ±25% of candle range mid so candles stay readable
        val refMid = (minPrice + maxPrice) * 0.5
        val maxAlertDist = refMid * 0.25
        val inRangeAlerts = mutableListOf<Pair<String, Double>>()
        var hasAboveClipped = false
        var hasBelowClipped = false
        alertLines.forEach { (dir, target) ->
            if (abs(target - refMid) <= maxAlertDist) {
                inRangeAlerts.add(dir to target)
                if (target < minPrice) minPrice = target
                if (target > maxPrice) maxPrice = target
            } else if (target > maxPrice) {
                hasAboveClipped = true
            } else {
                hasBelowClipped = true
            }
        }

        // Expand Y-axis for open position break-even ONLY within ±25% of mid so candles remain legible
        val be = breakevenPrice
        val drawBe = be != null && abs(be - refMid) <= maxAlertDist
        if (drawBe && be != null) {
            if (be < minPrice) minPrice = be
            if (be > maxPrice) maxPrice = be
        }

        var span = maxPrice - minPrice
        if (span <= 0.0) {
            span = max(abs(maxPrice) * 0.01, 1.0)
            minPrice -= span * 0.5
            maxPrice += span * 0.5
        } else {
            val margin = span * 0.08
            minPrice -= margin
            maxPrice += margin
            span = maxPrice - minPrice
        }

        val axisLabelWidth = dp(58f)
        val plotLeft = pad
        val plotRight = w - pad - axisLabelWidth
        val plotTop = headerY + dp(14f)
        val plotBottom = h - pad - dp(4f)
        val plotW = max(1f, plotRight - plotLeft)
        val plotH = max(1f, plotBottom - plotTop)

        fun yFor(price: Double): Float {
            val ratio = ((maxPrice - price) / span).toFloat().coerceIn(0f, 1f)
            return plotTop + ratio * plotH
        }

        // Horizontal price grid + labels
        val midPrice = (maxPrice + minPrice) * 0.5
        listOf(maxPrice, midPrice, minPrice).forEach { level ->
            val y = yFor(level)
            canvas.drawLine(plotLeft, y, plotRight, y, gridPaint)
            canvas.drawText(formatPrice(level), plotRight + dp(5f), y + dp(3.5f), axisPaint)
        }

        // Draw candles
        val n = candles.size
        val step = plotW / n.toFloat()
        val bodyHalf = max(dp(1.2f), min(dp(4.5f), step * 0.34f))
        val minBodyPx = dp(1.5f)

        candles.forEachIndexed { idx, c ->
            val cx = plotLeft + (idx + 0.5f) * step
            val isBull = c.c >= c.o
            val paint = if (isBull) bullPaint else bearPaint

            val yHigh = yFor(c.h)
            val yLow = yFor(c.l)
            canvas.drawLine(cx, yHigh, cx, yLow, paint)

            val yOpen = yFor(c.o)
            val yClose = yFor(c.c)
            val top = min(yOpen, yClose)
            var bottom = max(yOpen, yClose)
            if (bottom - top < minBodyPx) {
                bottom = top + minBodyPx
            }
            canvas.drawRect(cx - bodyHalf, top, cx + bodyHalf, bottom, paint)
        }

        // Helper for EMA lines
        fun drawEma(series: List<Double?>, path: Path, paint: Paint) {
            path.reset()
            var started = false
            series.forEachIndexed { idx, v ->
                if (v == null) {
                    started = false
                } else {
                    val cx = plotLeft + (idx + 0.5f) * step
                    val cy = yFor(v)
                    if (!started) {
                        path.moveTo(cx, cy)
                        started = true
                    } else {
                        path.lineTo(cx, cy)
                    }
                }
            }
            if (!path.isEmpty) {
                canvas.drawPath(path, paint)
            }
        }

        drawEma(ema50, ema50Path, ema50Paint)
        drawEma(ema20, ema20Path, ema20Paint)

        // Optional educational ATR14 SL / TP1 / TP2 reference lines
        if (showRiskLevels) {
            listOf(
                Triple("SL", slPrice, "#DC2626"),
                Triple("TP1", tp1Price, "#0D9488"),
                Triple("TP2", tp2Price, "#059669"),
            ).forEach { (tag, lvl, hex) ->
                if (lvl != null) {
                    val ly = yFor(lvl)
                    val col = Color.parseColor(hex)
                    riskLinePaint.color = col
                    riskTextPaint.color = col
                    canvas.drawLine(plotLeft, ly, plotRight, ly, riskLinePaint)
                    val lblY = (ly - dp(2.5f)).coerceIn(plotTop + dp(8f), plotBottom - dp(2f))
                    canvas.drawText("$tag ${formatPrice(lvl)}", plotLeft + dp(2f), lblY, riskTextPaint)
                }
            }
        }

        // Active local price alerts for this pair (violet dashed lines on right side)
        inRangeAlerts.forEach { (dir, target) ->
            val ay = yFor(target)
            canvas.drawLine(plotLeft, ay, plotRight, ay, alertLinePaint)
            val sym = if (dir == "below") "≤" else "≥"
            val lblY = (ay - dp(2.5f)).coerceIn(plotTop + dp(8f), plotBottom - dp(2f))
            canvas.drawText("ALR$sym ${formatPrice(target)}", plotRight - dp(2f), lblY, alertTextPaint)
        }
        if (hasAboveClipped) {
            canvas.drawText("▲ ALR lejana", plotRight - dp(2f), plotTop + dp(8f), alertTextPaint)
        }
        if (hasBelowClipped) {
            canvas.drawText("▼ ALR lejana", plotRight - dp(2f), plotBottom - dp(2f), alertTextPaint)
        }

        // Open PAPER position exact break-even line
        if (drawBe && be != null) {
            val by = yFor(be)
            canvas.drawLine(plotLeft, by, plotRight, by, breakevenLinePaint)
            val lblY = (by + dp(10f)).coerceIn(plotTop + dp(9f), plotBottom - dp(2f))
            canvas.drawText("BE ${formatPrice(be)}", plotLeft + dp(2f), lblY, breakevenTextPaint)
        }

        // Last close dashed line + badge
        val lastClose = candles.last().c
        val lastY = yFor(lastClose)
        canvas.drawLine(plotLeft, lastY, plotRight, lastY, lastLinePaint)

        val badgeH = dp(16f)
        val badgeLeft = plotRight + dp(2f)
        val badgeRight = w - dp(4f)
        val badgeTop = (lastY - badgeH / 2f).coerceIn(plotTop - dp(4f), plotBottom - badgeH + dp(4f))
        badgeRect.set(badgeLeft, badgeTop, badgeRight, badgeTop + badgeH)
        canvas.drawRoundRect(badgeRect, dp(4f), dp(4f), lastBadgePaint)
        val textBaseline = badgeRect.centerY() - (lastBadgeTextPaint.descent() + lastBadgeTextPaint.ascent()) / 2f
        canvas.drawText(formatPrice(lastClose), badgeRect.centerX(), textBaseline, lastBadgeTextPaint)
    }
}
