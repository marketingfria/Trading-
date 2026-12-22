package com.tradinginteligente.paper

import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONObject
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var stateText: TextView
    private lateinit var detailsText: TextView
    private lateinit var agentsText: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        TradingWorkScheduler.scheduleDefaults(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#F8FAFC"))
            setPadding(40, 48, 40, 48)
        }

        val title = TextView(this).apply {
            text = "Trading Inteligente"
            textSize = 22f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#0F172A"))
        }

        val subtitle = TextView(this).apply {
            text = "v1.0.0 · Kotlin · Chaquopy Python 3.11 · SQLite ×3 · PAPER"
            textSize = 12f
            setTextColor(Color.parseColor("#64748B"))
            setPadding(0, 6, 0, 28)
        }

        stateText = TextView(this).apply {
            text = "INICIANDO..."
            textSize = 15f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#059669"))
            setPadding(0, 0, 0, 8)
        }

        detailsText = TextView(this).apply {
            text = "Inicializando bases SQLite locales (paper, evidence, security)..."
            textSize = 13f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(6f, 1.0f)
        }

        agentsText = TextView(this).apply {
            text = ""
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#0F172A"))
            setLineSpacing(6f, 1.0f)
        }

        val runBtn = Button(this).apply {
            text = "Ejecutar diagnóstico SQLite y 6 agentes"
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F172A"))
                cornerRadius = 14f
            }
            setOnClickListener { runLocalEngine() }
        }

        root.addView(title)
        root.addView(subtitle)
        root.addView(makeCard(listOf(stateText, detailsText)))
        root.addView(makeSpacer(20))
        root.addView(makeCard(listOf(agentsText)))
        root.addView(makeSpacer(24))
        root.addView(runBtn)

        val scroll = ScrollView(this).apply { addView(root) }
        setContentView(scroll)

        runLocalEngine()
    }

    private fun makeCard(views: List<TextView>): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(32, 28, 32, 28)
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = 16f
                setStroke(2, Color.parseColor("#E2E8F0"))
            }
            views.forEach { addView(it) }
        }
    }

    private fun makeSpacer(heightPx: Int): TextView {
        return TextView(this).apply { height = heightPx }
    }

    private fun runLocalEngine() {
        try {
            if (!Python.isStarted()) {
                Python.start(AndroidPlatform(this))
            }
            val dbDir = File(filesDir, "sqlite").absolutePath
            val rawJson = Python.getInstance()
                .getModule("ti_engine")
                .callAttr("initialize_and_diagnose", dbDir)
                .toString()

            val report = JSONObject(rawJson)
            val state = report.optString("state", "UNKNOWN")
            val recovered = report.optInt("interruptedRecovered", 0)
            val dbs = report.getJSONArray("databases")

            stateText.text = "ESTADO: $state · MODO: PAPER"
            stateText.setTextColor(
                Color.parseColor(
                    if (state == "READY") "#059669" else if (state == "DEGRADED") "#D97706" else "#DC2626"
                )
            )

            val dbLines = StringBuilder()
            for (i in 0 until dbs.length()) {
                val db = dbs.getJSONObject(i)
                val okLabel = if (db.optBoolean("integrityOk") && db.optBoolean("foreignKeysOk")) "OK" else "ERROR"
                dbLines.append("${db.optString("fileName")} · v${db.optInt("schemaVersion")} · $okLabel\n")
            }
            dbLines.append("Tareas interrumpidas recuperadas: $recovered\n")
            dbLines.append("WorkManager: 15 min (ligera) · 60 min (completa)")
            detailsText.text = dbLines.toString().trim()

            val sup = report.getJSONObject("supervisor")
            val agents = sup.getJSONArray("agents")
            val agLines = StringBuilder()
            agLines.append("COORDINADOR — 6 AGENTES LOCALES\n")
            agLines.append("DECISIÓN: ${sup.optString("decision")} (${sup.optString("execution")})\n")
            agLines.append("EJECUCIÓN REAL: BLOQUEADA\n\n")
            for (i in 0 until agents.length()) {
                val a = agents.getJSONObject(i)
                agLines.append("• ${a.optString("id")}: ${a.optString("detail")}\n")
            }
            agentsText.text = agLines.toString().trim()
        } catch (err: Exception) {
            stateText.text = "ESTADO: ERROR"
            stateText.setTextColor(Color.parseColor("#DC2626"))
            detailsText.text = err.message ?: "No se pudo iniciar el motor Python 3.11."
        }
    }
}
