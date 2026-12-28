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

class EquityCurveView(context: Context) : View(context) {

    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Float = v * density
    private fun sp(v: Float): Float = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_SP,
        v,
        resources.displayMetrics,
    )

    private var initialBalance: Double = 10000.0
    private var maxDrawdownPct: Double = 0.0
    private var points: List<Double> = emptyList()

    private val bgRect = RectF()
    private val linePath = Path()
    private val fillPath = Path()

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#F8FAFC")
        style = Paint.Style.FILL
    }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#E2E8F0")
        style = Paint.Style.STROKE
        strokeWidth = dp(1f)
    }
    private val headerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#0F172A")
        textSize = sp(10.5f)
        typeface = Typeface.DEFAULT_BOLD
    }
    private val badgePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = sp(9.5f)
        typeface = Typeface.MONOSPACE
    }
    private val axisPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#64748B")
        textSize = sp(9f)
        typeface = Typeface.MONOSPACE
    }
    private val emptyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#64748B")
        textSize = sp(10.5f)
        textAlign = Paint.Align.CENTER
    }
    private val basePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.parseColor("#94A3B8")
        style = Paint.Style.STROKE
        strokeWidth = dp(1f)
        pathEffect = DashPathEffect(floatArrayOf(dp(4f), dp(3f)), 0f)
    }
    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(2f)
        strokeJoin = Paint.Join.ROUND
        strokeCap = Paint.Cap.ROUND
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }

    fun setData(curveJson: JSONObject?) {
        if (curveJson == null || !curveJson.optBoolean("hasAccount")) {
            points = emptyList()
            maxDrawdownPct = 0.0
            invalidate()
            return
        }
        initialBalance = curveJson.optDouble("initialBalance", 10000.0)
        maxDrawdownPct = curveJson.optDouble("maxDrawdownPct", 0.0)
        val arr = curveJson.optJSONArray("points")
        val parsed = mutableListOf<Double>()
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val v = arr.optDouble(i)
                if (v.isFinite()) parsed.add(v)
            }
        }
        points = parsed
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val pad = dp(10f)
        val inset = dp(0.75f)
        bgRect.set(inset, inset, w - inset, h - inset)
        canvas.drawRoundRect(bgRect, dp(8f), dp(8f), bgPaint)
        canvas.drawRoundRect(bgRect, dp(8f), dp(8f), borderPaint)

        val headerY = pad + dp(9f)
        canvas.drawText("Curva de patrimonio realizado", pad, headerY, headerPaint)
        if (points.size >= 2) {
            val ddLabel = String.format(Locale.US, "DD max: %.2f%%", maxDrawdownPct)
            badgePaint.color = if (maxDrawdownPct > 5.0) Color.parseColor("#DC2626") else Color.parseColor("#475569")
            val ddW = badgePaint.measureText(ddLabel)
            canvas.drawText(ddLabel, w - pad - ddW, headerY, badgePaint)
        }

        if (points.size < 2) {
            canvas.drawText(
                "Sin cierres PAPER aún para trazar la curva.",
                w / 2f,
                h / 2f + dp(8f),
                emptyPaint,
            )
            return
        }

        var minVal = initialBalance
        var maxVal = initialBalance
        points.forEach {
            if (it < minVal) minVal = it
            if (it > maxVal) maxVal = it
        }
        var span = maxVal - minVal
        if (span <= 0.0) {
            span = max(abs(initialBalance) * 0.01, 10.0)
            minVal -= span * 0.5
            maxVal += span * 0.5
        } else {
            val m = span * 0.14
            minVal -= m
            maxVal += m
            span = maxVal - minVal
        }

        val axisW = dp(58f)
        val plotLeft = pad
        val plotRight = w - pad - axisW
        val plotTop = headerY + dp(12f)
        val plotBottom = h - pad - dp(4f)
        val plotW = max(1f, plotRight - plotLeft)
        val plotH = max(1f, plotBottom - plotTop)

        fun yFor(v: Double): Float {
            val ratio = ((maxVal - v) / span).toFloat().coerceIn(0f, 1f)
            return plotTop + ratio * plotH
        }

        val baseY = yFor(initialBalance)
        canvas.drawLine(plotLeft, baseY, plotRight, baseY, basePaint)
        canvas.drawText(String.format(Locale.US, "%.0f", maxVal), plotRight + dp(5f), plotTop + dp(7f), axisPaint)
        canvas.drawText(String.format(Locale.US, "%.0f", minVal), plotRight + dp(5f), plotBottom, axisPaint)

        val isUp = points.last() >= initialBalance
        val strokeHex = if (isUp) "#059669" else "#DC2626"
        val fillHex = if (isUp) "#22059669" else "#22DC2626"
        linePaint.color = Color.parseColor(strokeHex)
        fillPaint.color = Color.parseColor(fillHex)
        dotPaint.color = Color.parseColor(strokeHex)

        linePath.reset()
        fillPath.reset()
        val step = plotW / (points.size - 1).toFloat()
        var lastX = plotLeft
        var lastY = baseY
        points.forEachIndexed { idx, v ->
            val x = plotLeft + idx * step
            val y = yFor(v)
            if (idx == 0) {
                linePath.moveTo(x, y)
                fillPath.moveTo(x, baseY)
                fillPath.lineTo(x, y)
            } else {
                linePath.lineTo(x, y)
                fillPath.lineTo(x, y)
            }
            lastX = x
            lastY = y
        }
        fillPath.lineTo(lastX, baseY)
        fillPath.close()

        canvas.drawPath(fillPath, fillPaint)
        canvas.drawPath(linePath, linePaint)
        canvas.drawCircle(lastX, lastY, dp(3f), dotPaint)
    }
}
