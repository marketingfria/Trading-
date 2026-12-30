package com.tradinginteligente.paper

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var stateBadge: TextView
    private lateinit var stateText: TextView
    private lateinit var detailsText: TextView
    private lateinit var candleChart: CandleChartView
    private lateinit var equityCurveView: EquityCurveView
    private lateinit var agentsText: TextView
    private lateinit var paperText: TextView
    private lateinit var riskBreakdownText: TextView
    private lateinit var automationText: TextView
    private lateinit var evidenceText: TextView
    private lateinit var backupText: TextView
    private lateinit var auditText: TextView
    private lateinit var storageText: TextView
    private lateinit var historyText: TextView
    private lateinit var pairJournalText: TextView
    private lateinit var scannerText: TextView
    private lateinit var marketBtn: Button
    private lateinit var scanBtn: Button
    private lateinit var evalBtn: Button
    private lateinit var evalAllBtn: Button
    private lateinit var multipairEvalText: TextView
    private lateinit var buyPaperBtn: Button
    private lateinit var sellPaperBtn: Button
    private lateinit var copyReportBtn: Button
    private lateinit var fullToggleBtn: Button
    private lateinit var fullPairBtn: Button
    private lateinit var riskLevelsBtn: Button
    private lateinit var alertsText: TextView
    private lateinit var alertPriceInput: EditText
    private lateinit var alertAboveBtn: Button
    private lateinit var alertBelowBtn: Button
    private lateinit var alertCreateBtn: Button

    private val allowedPairs = listOf("BTC/USDT", "ETH/USDT", "SOL/USDT")
    private val chartTimeframes = listOf("4h", "1h", "15m", "5m")
    private val evalTimeframes = listOf("1h", "4h")
    private val buySizes = listOf(100.0, 250.0, 500.0)
    private val sellFractions = listOf(0.25, 0.50, 1.0)
    private val pairButtons = mutableMapOf<String, Button>()
    private val tfButtons = mutableMapOf<String, Button>()
    private val evalTfButtons = mutableMapOf<String, Button>()
    private val buySizeButtons = mutableMapOf<Double, Button>()
    private val sellPctButtons = mutableMapOf<Double, Button>()
    private val feeProfileButtons = mutableMapOf<String, Button>()
    private val lastLivePrices = mutableMapOf<String, Double>()
    private val lastLivePriceAtMs = mutableMapOf<String, Long>()
    private val lastBreakevenByPair = mutableMapOf<String, Double>()
    private val lastChartByPair = mutableMapOf<String, JSONObject>()
    private val lastChartsByPairTf = mutableMapOf<String, JSONObject>()
    private var lastPaperSummary: JSONObject? = null
    private var selectedPair: String = "BTC/USDT"
    private var selectedChartTf: String = "15m"
    private var selectedEvalTf: String = "1h"
    private var selectedBuyUsdt: Double = 500.0
    private var selectedSellFraction: Double = 1.0
    private var selectedFeeProfile: String = "bnb"
    private var pythonFeeSynced: Boolean = false
    private var selectedAlertDir: String = "above"
    private var fullJobEnabled: Boolean = true
    private var showRiskLevelsOnChart: Boolean = true
    private var lastLiveAnalysisReport: String = "Sin análisis en vivo ejecutado aún."
    private var lastScannerReport: String = "Sin escaneo de 3 pares ejecutado aún."
    private var lastMultipairEvalReport: String = "Sin comparativa Walk-Forward de 3 pares aún."
    private var lastAlertsReport: String = "Sin alertas locales configuradas."
    private var lastRiskBreakdownReport: String = "Sin desglose de exposición calculado aún."

    private fun dp(value: Float): Int = (value * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        loadPrefs()
        TradingWorkScheduler.scheduleDefaults(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#F8FAFC"))
            setPadding(40, 48, 40, 48)
        }

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val titleBlock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val title = TextView(this).apply {
            text = "Trading Inteligente"
            textSize = 21f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#0F172A"))
        }
        val subtitle = TextView(this).apply {
            text = "v1.0.0 · Kotlin · Python 3.11 · SQLite ×3"
            textSize = 11.5f
            setTextColor(Color.parseColor("#64748B"))
            setPadding(0, dp(2f), 0, 0)
        }
        titleBlock.addView(title)
        titleBlock.addView(subtitle)

        stateBadge = TextView(this).apply {
            text = "INICIANDO"
            textSize = 10.5f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#065F46"))
            setPadding(dp(10f), dp(5f), dp(10f), dp(5f))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#D1FAE5"))
                cornerRadius = dp(999f).toFloat()
            }
        }
        headerRow.addView(titleBlock)
        headerRow.addView(stateBadge)

        stateText = TextView(this).apply {
            text = "INICIANDO..."
            textSize = 13.5f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#059669"))
            setPadding(0, 0, 0, dp(4f))
        }

        detailsText = TextView(this).apply {
            text = "Inicializando bases SQLite locales (paper, evidence, security)..."
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(6f, 1.0f)
            setTextIsSelectable(true)
        }

        agentsText = TextView(this).apply {
            text = ""
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#0F172A"))
            setLineSpacing(6f, 1.0f)
            setTextIsSelectable(true)
        }

        paperText = TextView(this).apply {
            text = "CARTERA PAPER · Sin cuenta creada"
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(6f, 1.0f)
            setTextIsSelectable(true)
        }

        riskBreakdownText = TextView(this).apply {
            text = "RIESGO Y EXPOSICIÓN · Topes 25% por par / 60% total"
            textSize = 11.2f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#0F766E"))
            setLineSpacing(5f, 1.0f)
            setPadding(0, dp(8f), 0, 0)
            setTextIsSelectable(true)
        }

        automationText = TextView(this).apply {
            text = "AUTOMATIZACIÓN · WorkManager inicializando..."
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(6f, 1.0f)
            setTextIsSelectable(true)
        }

        evidenceText = TextView(this).apply {
            text = "EVIDENCIAS (evidence.db v2) · Sin evaluación aún"
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(6f, 1.0f)
            setTextIsSelectable(true)
        }

        multipairEvalText = TextView(this).apply {
            text = "COMPARATIVA 3 PARES (OOS) · Pulsa 'Comparar 3 pares' para rankear BTC, ETH y SOL."
            textSize = 11.5f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#4C1D95"))
            setLineSpacing(5f, 1.0f)
            setTextIsSelectable(true)
        }

        backupText = TextView(this).apply {
            text = "RESPALDO LOCAL (SHA-256) · Sin copia aún"
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(6f, 1.0f)
            setTextIsSelectable(true)
        }

        auditText = TextView(this).apply {
            text = "AUDITORÍA (security.db v2) · Sin eventos aún"
            textSize = 11.5f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(5f, 1.0f)
            setTextIsSelectable(true)
        }

        storageText = TextView(this).apply {
            text = "ALMACENAMIENTO LOCAL · Calculando..."
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#475569"))
            setLineSpacing(4f, 1.0f)
            setPadding(0, dp(6f), 0, dp(4f))
            setTextIsSelectable(true)
        }

        historyText = TextView(this).apply {
            text = "HISTORIAL DE FILLS (paper.db v2) · Sin operaciones aún"
            textSize = 11.5f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(5f, 1.0f)
            setTextIsSelectable(true)
        }

        pairJournalText = TextView(this).apply {
            text = "DIARIO $selectedPair · Sin operaciones en este par."
            textSize = 11.2f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#1E3A8A"))
            setLineSpacing(5f, 1.0f)
            setPadding(0, dp(6f), 0, dp(4f))
            setTextIsSelectable(true)
        }

        scannerText = TextView(this).apply {
            text = "ESCÁNER 3 PARES (1h · 15m) · Pulsa 'Escanear 3 pares' para actualizar precios y sesgos."
            textSize = 11.5f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(5f, 1.0f)
            setTextIsSelectable(true)
        }

        alertsText = TextView(this).apply {
            text = "ALERTAS LOCALES (PAPER) · Sin alertas configuradas."
            textSize = 11.5f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#334155"))
            setLineSpacing(5f, 1.0f)
            setTextIsSelectable(true)
        }

        alertPriceInput = EditText(this).apply {
            hint = "Precio objetivo USDT (ej. 95000)"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            textSize = 13f
            setPadding(dp(10f), dp(8f), dp(10f), dp(8f))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FFFFFF"))
                setStroke(dp(1f), Color.parseColor("#CBD5E1"))
                cornerRadius = dp(8f).toFloat()
            }
        }

        val pairRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        allowedPairs.forEachIndexed { idx, pair ->
            val btn = Button(this).apply {
                text = pair
                isAllCaps = false
                textSize = 12f
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f,
                ).apply {
                    if (idx < allowedPairs.lastIndex) rightMargin = 8
                }
                setOnClickListener { selectPair(pair) }
            }
            pairButtons[pair] = btn
            pairRow.addView(btn)
        }

        val tfRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        chartTimeframes.forEachIndexed { idx, tf ->
            val btn = Button(this).apply {
                text = tf
                isAllCaps = false
                textSize = 11.5f
                minHeight = 0
                minimumHeight = 0
                setPadding(dp(4f), dp(6f), dp(4f), dp(6f))
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f,
                ).apply {
                    rightMargin = dp(6f)
                }
                setOnClickListener { selectChartTimeframe(tf) }
            }
            tfButtons[tf] = btn
            tfRow.addView(btn)
        }
        riskLevelsBtn = Button(this).apply {
            text = "SL/TP"
            isAllCaps = false
            textSize = 11f
            minHeight = 0
            minimumHeight = 0
            setPadding(dp(4f), dp(6f), dp(4f), dp(6f))
            layoutParams = LinearLayout.LayoutParams(
                0,
                LinearLayout.LayoutParams.WRAP_CONTENT,
                1.2f,
            )
            setOnClickListener { toggleRiskLevels() }
        }
        tfRow.addView(riskLevelsBtn)

        candleChart = CandleChartView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(220f),
            )
        }

        equityCurveView = EquityCurveView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(135f),
            )
        }

        val evalTfRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        evalTimeframes.forEachIndexed { idx, tf ->
            val btn = Button(this).apply {
                text = "Walk-Forward $tf"
                isAllCaps = false
                textSize = 11.5f
                minHeight = 0
                minimumHeight = 0
                setPadding(dp(6f), dp(6f), dp(6f), dp(6f))
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f,
                ).apply {
                    if (idx < evalTimeframes.lastIndex) rightMargin = dp(6f)
                }
                setOnClickListener { selectEvalTimeframe(tf) }
            }
            evalTfButtons[tf] = btn
            evalTfRow.addView(btn)
        }

        val buySizeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        buySizes.forEachIndexed { idx, amt ->
            val btn = Button(this).apply {
                text = "${amt.toInt()} USDT"
                isAllCaps = false
                textSize = 11.5f
                minHeight = 0
                minimumHeight = 0
                setPadding(dp(4f), dp(6f), dp(4f), dp(6f))
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f,
                ).apply {
                    if (idx < buySizes.lastIndex) rightMargin = dp(6f)
                }
                setOnClickListener { selectBuySize(amt) }
            }
            buySizeButtons[amt] = btn
            buySizeRow.addView(btn)
        }

        val sellPctRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        sellFractions.forEachIndexed { idx, frac ->
            val pctLabel = if (frac >= 0.999) "100%" else "${(frac * 100).toInt()}%"
            val btn = Button(this).apply {
                text = "Vender $pctLabel"
                isAllCaps = false
                textSize = 11.5f
                minHeight = 0
                minimumHeight = 0
                setPadding(dp(4f), dp(6f), dp(4f), dp(6f))
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f,
                ).apply {
                    if (idx < sellFractions.lastIndex) rightMargin = dp(6f)
                }
                setOnClickListener { selectSellFraction(frac) }
            }
            sellPctButtons[frac] = btn
            sellPctRow.addView(btn)
        }

        val feeProfileRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        listOf("bnb" to "Comisión BNB (0,075%)", "standard" to "Estándar (0,10%)").forEachIndexed { idx, (key, label) ->
            val btn = Button(this).apply {
                text = label
                isAllCaps = false
                textSize = 11.5f
                minHeight = 0
                minimumHeight = 0
                setPadding(dp(4f), dp(6f), dp(4f), dp(6f))
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f,
                ).apply {
                    if (idx == 0) rightMargin = dp(6f)
                }
                setOnClickListener { selectFeeProfile(key) }
            }
            feeProfileButtons[key] = btn
            feeProfileRow.addView(btn)
        }

        val diagBtn = makeButton("Diagnóstico SQLite y 6 agentes", "#0F172A") { runLocalEngine() }
        marketBtn = makeButton("Analizar $selectedPair (4h · 1h · 15m · 5m)", "#1D4ED8") { runLiveAnalysis() }
        scanBtn = makeButton("Escanear 3 pares (BTC · ETH · SOL)", "#0369A1") { runMultiPairScan() }
        evalBtn = makeButton("Evaluar 3 estrategias ($selectedPair · $selectedEvalTf)", "#6D28D9") { runWalkForwardEval() }
        evalAllBtn = makeButton("Comparar 3 pares (BTC · ETH · SOL · $selectedEvalTf)", "#4C1D95") { runMultipairWalkForwardEval() }
        val createPaperBtn = makeButton("Crear cartera PAPER (10.000 USDT)", "#059669") { createVirtualAccount() }
        buyPaperBtn = makeButton("Simular compra ${selectedBuyUsdt.toInt()} USDT ($selectedPair)", "#334155") { simulatePaperBuy() }
        sellPaperBtn = makeButton("Simular venta total ($selectedPair)", "#B91C1C") { simulatePaperSell() }
        val resetPaperBtn = makeButton("Reiniciar cartera PAPER (10.000 USDT)", "#7C2D12") { confirmResetPaper() }
        val lightJobBtn = makeButton("Ejecutar comprobación ligera (15m)", "#475569") { runLightweightCheck() }
        val fullJobBtn = makeButton("Ejecutar análisis completo (60m)", "#1D4ED8") { runFullCheck() }
        val autoCfgRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fullToggleBtn = Button(this).apply {
            text = "Pausar 60m"
            isAllCaps = false
            textSize = 11.5f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#B45309"))
                cornerRadius = 12f
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = 8 }
            setOnClickListener { toggleFullJob() }
        }
        fullPairBtn = Button(this).apply {
            text = "Usar $selectedPair en 60m"
            isAllCaps = false
            textSize = 11.5f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F766E"))
                cornerRadius = 12f
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { setFullJobPair() }
        }
        autoCfgRow.addView(fullToggleBtn)
        autoCfgRow.addView(fullPairBtn)
        val backupRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val bkCreateBtn = Button(this).apply {
            text = "Respaldar"
            isAllCaps = false
            textSize = 12f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F766E"))
                cornerRadius = 12f
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = 8 }
            setOnClickListener { createBackupNow() }
        }
        val bkVerifyBtn = Button(this).apply {
            text = "Verificar"
            isAllCaps = false
            textSize = 12f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1E40AF"))
                cornerRadius = 12f
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = 8 }
            setOnClickListener { verifyBackupNow() }
        }
        val bkRestoreBtn = Button(this).apply {
            text = "Restaurar"
            isAllCaps = false
            textSize = 12f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#9A3412"))
                cornerRadius = 12f
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { confirmRestoreBackup() }
        }
        backupRow.addView(bkCreateBtn)
        backupRow.addView(bkVerifyBtn)
        backupRow.addView(bkRestoreBtn)
        copyReportBtn = makeButton("Copiar resultados para revisar", "#0E7490") { copyDiagnosticReport() }

        root.addView(headerRow)
        root.addView(makeSpacer(dp(12f)))
        root.addView(makeCard(listOf(stateText, detailsText)))
        root.addView(makeSpacer(dp(10f)))
        root.addView(copyReportBtn)
        root.addView(makeSpacer(dp(12f)))
        root.addView(pairRow)
        root.addView(makeSpacer(dp(8f)))
        root.addView(tfRow)
        root.addView(makeSpacer(dp(8f)))
        root.addView(candleChart)
        root.addView(makeSpacer(dp(12f)))
        root.addView(makeCard(listOf(agentsText)))
        root.addView(makeSpacer(dp(12f)))
        root.addView(makeCard(listOf(paperText, riskBreakdownText)))
        root.addView(makeSpacer(dp(12f)))
        root.addView(makeCollapsibleSection("Escáner rápido (BTC · ETH · SOL)", listOf(scannerText, scanBtn), initiallyExpanded = false))
        root.addView(makeSpacer(dp(10f)))
        val alertDirRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        alertAboveBtn = Button(this).apply {
            text = "≥ Arriba"
            isAllCaps = false
            textSize = 11.5f
            minHeight = 0
            minimumHeight = 0
            setPadding(dp(6f), dp(6f), dp(6f), dp(6f))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(6f) }
            setOnClickListener { selectAlertDirection("above") }
        }
        alertBelowBtn = Button(this).apply {
            text = "≤ Abajo"
            isAllCaps = false
            textSize = 11.5f
            minHeight = 0
            minimumHeight = 0
            setPadding(dp(6f), dp(6f), dp(6f), dp(6f))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { selectAlertDirection("below") }
        }
        alertDirRow.addView(alertAboveBtn)
        alertDirRow.addView(alertBelowBtn)
        alertCreateBtn = makeButton("Crear alerta ($selectedPair)", "#0284C7") { addPriceAlert() }
        val alertActionsRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val alertEvalBtn = Button(this).apply {
            text = "Evaluar"
            isAllCaps = false
            textSize = 11.5f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0F766E"))
                cornerRadius = 12f
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = 8 }
            setOnClickListener { evaluateStoredAlerts(showFeedback = true) }
        }
        val alertCleanBtn = Button(this).apply {
            text = "Limpiar listas"
            isAllCaps = false
            textSize = 11.5f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#64748B"))
                cornerRadius = 12f
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = 8 }
            setOnClickListener { clearTriggeredAlerts() }
        }
        val alertResetBtn = Button(this).apply {
            text = "Borrar todo"
            isAllCaps = false
            textSize = 11.5f
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#9A3412"))
                cornerRadius = 12f
            }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { confirmClearAllAlerts() }
        }
        alertActionsRow.addView(alertEvalBtn)
        alertActionsRow.addView(alertCleanBtn)
        alertActionsRow.addView(alertResetBtn)
        val alertFromRiskBtn = makeButton("Cargar SL y TP2 del análisis", "#7C3AED") { addAlertsFromRiskPlan() }
        root.addView(makeCollapsibleSection("Alertas de precio locales (PAPER)", listOf(alertsText, alertPriceInput, alertDirRow, alertCreateBtn, alertFromRiskBtn, alertActionsRow), initiallyExpanded = false))
        root.addView(makeSpacer(dp(10f)))
        val copyEvCsvBtn = makeButton("Copiar evidencias CSV", "#5B21B6") { copyEvidenceCsv() }
        root.addView(makeCollapsibleSection("Evidencias Walk-Forward (IS / OOS / Holdout)", listOf(evidenceText, multipairEvalText, evalTfRow, evalBtn, evalAllBtn, copyEvCsvBtn), initiallyExpanded = false))
        root.addView(makeSpacer(dp(10f)))
        root.addView(makeCollapsibleSection("Respaldo local SHA-256", listOf(backupText, backupRow), initiallyExpanded = false))
        root.addView(makeSpacer(dp(10f)))
        root.addView(makeCollapsibleSection("Automatización WorkManager", listOf(automationText, lightJobBtn, fullJobBtn, autoCfgRow), initiallyExpanded = false))
        root.addView(makeSpacer(dp(10f)))
        val pruneBtn = makeButton("Limpiar registros antiguos (security.db)", "#64748B") { confirmPruneSecurityLogs() }
        root.addView(makeCollapsibleSection("Auditoría y eventos recientes", listOf(storageText, pruneBtn, auditText), initiallyExpanded = false))
        root.addView(makeSpacer(dp(10f)))
        val copyCsvBtn = makeButton("Copiar historial CSV PAPER", "#0F766E") { copyPaperCsv() }
        root.addView(makeCollapsibleSection("Historial de fills PAPER", listOf(equityCurveView, pairJournalText, historyText, copyCsvBtn), initiallyExpanded = false))
        root.addView(makeSpacer(dp(14f)))
        root.addView(marketBtn)
        root.addView(makeSpacer(dp(8f)))
        root.addView(diagBtn)
        root.addView(makeSpacer(dp(8f)))
        root.addView(createPaperBtn)
        root.addView(makeSpacer(dp(8f)))
        root.addView(feeProfileRow)
        root.addView(makeSpacer(dp(8f)))
        root.addView(buySizeRow)
        root.addView(makeSpacer(dp(6f)))
        root.addView(buyPaperBtn)
        root.addView(makeSpacer(dp(8f)))
        root.addView(sellPctRow)
        root.addView(makeSpacer(dp(6f)))
        root.addView(sellPaperBtn)
        root.addView(makeSpacer(dp(8f)))
        root.addView(resetPaperBtn)

        val scroll = ScrollView(this).apply { addView(root) }
        setContentView(scroll)

        refreshPairButtons()
        refreshTimeframeButtons()
        refreshEvalTfButtons()
        refreshFeeProfileButtons()
        refreshBuySizeButtons()
        refreshSellPctButtons()
        refreshAlertDirButtons()
        renderStoredAlerts()
        renderActiveChart()
        runLocalEngine()
    }

    private fun sellLabelFor(frac: Double, pair: String): String {
        return if (frac >= 0.999) {
            "Simular venta total ($pair)"
        } else {
            "Simular venta ${(frac * 100).toInt()}% ($pair)"
        }
    }

    private fun loadPrefs() {
        val prefs = getSharedPreferences("ti_prefs", Context.MODE_PRIVATE)
        val p = prefs.getString("pair", selectedPair)
        if (p != null && p in allowedPairs) selectedPair = p
        val tf = prefs.getString("chartTf", selectedChartTf)
        if (tf != null && tf in chartTimeframes) selectedChartTf = tf
        val etf = prefs.getString("evalTf", selectedEvalTf)
        if (etf != null && etf in evalTimeframes) selectedEvalTf = etf
        val buy = prefs.getFloat("buyUsdt", selectedBuyUsdt.toFloat()).toDouble()
        if (buy in buySizes) selectedBuyUsdt = buy
        val sell = prefs.getFloat("sellFrac", selectedSellFraction.toFloat()).toDouble()
        if (sellFractions.any { kotlin.math.abs(it - sell) < 0.001 }) {
            selectedSellFraction = sellFractions.first { kotlin.math.abs(it - sell) < 0.001 }
        }
        val fee = prefs.getString("feeProfile", selectedFeeProfile)
        if (fee == "bnb" || fee == "standard") selectedFeeProfile = fee
        showRiskLevelsOnChart = prefs.getBoolean("showRiskLevels", true)
    }

    private fun savePrefs() {
        getSharedPreferences("ti_prefs", Context.MODE_PRIVATE).edit()
            .putString("pair", selectedPair)
            .putString("chartTf", selectedChartTf)
            .putString("evalTf", selectedEvalTf)
            .putFloat("buyUsdt", selectedBuyUsdt.toFloat())
            .putFloat("sellFrac", selectedSellFraction.toFloat())
            .putString("feeProfile", selectedFeeProfile)
            .putBoolean("showRiskLevels", showRiskLevelsOnChart)
            .apply()
    }

    private fun selectFeeProfile(profile: String) {
        if (profile != "bnb" && profile != "standard") return
        selectedFeeProfile = profile
        pythonFeeSynced = false
        savePrefs()
        refreshFeeProfileButtons()
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                mod.callAttr("set_fee_profile", profile)
                pythonFeeSynced = true
                val label = if (profile == "bnb") "BNB 0,075% (-25%)" else "Estándar 0,10%"
                runOnUiThread {
                    lastPaperSummary?.let { renderPaperSummary(it) }
                    Toast.makeText(this, "Comisión activa: $label por lado.", Toast.LENGTH_SHORT).show()
                }
            } catch (err: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "Error cambiando comisión: ${err.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }.start()
    }

    private fun refreshFeeProfileButtons() {
        feeProfileButtons.forEach { (key, btn) ->
            val active = key == selectedFeeProfile
            val activeColor = if (key == "bnb") "#059669" else "#334155"
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#334155"))
            btn.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) activeColor else "#E2E8F0"))
                cornerRadius = dp(8f).toFloat()
            }
        }
    }

    private fun selectSellFraction(frac: Double) {
        selectedSellFraction = frac
        savePrefs()
        refreshSellPctButtons()
        sellPaperBtn.text = sellLabelFor(selectedSellFraction, selectedPair)
    }

    private fun refreshSellPctButtons() {
        sellPctButtons.forEach { (frac, btn) ->
            val active = frac == selectedSellFraction
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#334155"))
            btn.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) "#B91C1C" else "#E2E8F0"))
                cornerRadius = dp(8f).toFloat()
            }
        }
    }

    private fun selectPair(pair: String) {
        selectedPair = pair
        savePrefs()
        refreshPairButtons()
        marketBtn.text = "Analizar $selectedPair (4h · 1h · 15m · 5m)"
        evalBtn.text = "Evaluar 3 estrategias ($selectedPair · $selectedEvalTf)"
        buyPaperBtn.text = "Simular compra ${selectedBuyUsdt.toInt()} USDT ($selectedPair)"
        sellPaperBtn.text = sellLabelFor(selectedSellFraction, selectedPair)
        fullPairBtn.text = "Usar $selectedPair en 60m"
        alertCreateBtn.text = "Crear alerta ($selectedPair)"
        syncChartAlerts()
        candleChart.setBreakevenPrice(lastBreakevenByPair[selectedPair])
        refreshPairJournal()
        renderActiveChart()
    }

    private fun selectBuySize(amt: Double) {
        selectedBuyUsdt = amt
        savePrefs()
        refreshBuySizeButtons()
        buyPaperBtn.text = "Simular compra ${selectedBuyUsdt.toInt()} USDT ($selectedPair)"
    }

    private fun refreshBuySizeButtons() {
        buySizeButtons.forEach { (amt, btn) ->
            val active = amt == selectedBuyUsdt
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#334155"))
            btn.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) "#0F172A" else "#E2E8F0"))
                cornerRadius = dp(8f).toFloat()
            }
        }
    }

    private fun selectEvalTimeframe(tf: String) {
        selectedEvalTf = tf
        savePrefs()
        refreshEvalTfButtons()
        evalBtn.text = "Evaluar 3 estrategias ($selectedPair · $selectedEvalTf)"
        evalAllBtn.text = "Comparar 3 pares (BTC · ETH · SOL · $selectedEvalTf)"
    }

    private fun refreshEvalTfButtons() {
        evalTfButtons.forEach { (tf, btn) ->
            val active = tf == selectedEvalTf
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#334155"))
            btn.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) "#6D28D9" else "#E2E8F0"))
                cornerRadius = dp(8f).toFloat()
            }
        }
    }

    private fun selectChartTimeframe(tf: String) {
        selectedChartTf = tf
        savePrefs()
        refreshTimeframeButtons()
        renderActiveChart()
    }

    private fun toggleRiskLevels() {
        showRiskLevelsOnChart = !showRiskLevelsOnChart
        savePrefs()
        candleChart.setShowRiskLevels(showRiskLevelsOnChart)
        refreshRiskLevelsButton()
    }

    private fun refreshRiskLevelsButton() {
        riskLevelsBtn.text = if (showRiskLevelsOnChart) "SL/TP ✓" else "SL/TP"
        riskLevelsBtn.setTextColor(if (showRiskLevelsOnChart) Color.WHITE else Color.parseColor("#334155"))
        riskLevelsBtn.background = GradientDrawable().apply {
            setColor(Color.parseColor(if (showRiskLevelsOnChart) "#0D9488" else "#E2E8F0"))
            cornerRadius = dp(8f).toFloat()
        }
    }

    private fun renderActiveChart() {
        val byTf = lastChartsByPairTf[selectedPair]
        val chartObj = when {
            byTf != null && byTf.has(selectedChartTf) -> byTf.optJSONObject(selectedChartTf)
            selectedChartTf == "15m" -> lastChartByPair[selectedPair]
            else -> null
        }
        candleChart.setShowRiskLevels(showRiskLevelsOnChart)
        candleChart.setData(selectedPair, chartObj, selectedChartTf)
        refreshRiskLevelsButton()
    }

    private fun refreshTimeframeButtons() {
        tfButtons.forEach { (tf, btn) ->
            val active = tf == selectedChartTf
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#334155"))
            btn.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) "#1D4ED8" else "#E2E8F0"))
                cornerRadius = dp(8f).toFloat()
            }
        }
    }

    private fun refreshPairButtons() {
        pairButtons.forEach { (pair, btn) ->
            val active = pair == selectedPair
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#334155"))
            btn.background = GradientDrawable().apply {
                setColor(Color.parseColor(if (active) "#0F172A" else "#E2E8F0"))
                cornerRadius = 12f
            }
        }
    }

    private fun makeButton(label: String, colorHex: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(Color.WHITE)
            background = GradientDrawable().apply {
                setColor(Color.parseColor(colorHex))
                cornerRadius = 14f
            }
            setOnClickListener { onClick() }
        }
    }

    private fun makeCard(views: List<View>): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14f), dp(12f), dp(14f), dp(12f))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(10f).toFloat()
                setStroke(dp(1f), Color.parseColor("#E2E8F0"))
            }
            views.forEach { addView(it) }
        }
    }

    private fun makeCollapsibleSection(
        title: String,
        contentViews: List<View>,
        initiallyExpanded: Boolean = false,
    ): LinearLayout {
        var expanded = initiallyExpanded
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(10f).toFloat()
                setStroke(dp(1f), Color.parseColor("#E2E8F0"))
            }
        }
        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14f), 0, dp(14f), dp(12f))
            visibility = if (expanded) View.VISIBLE else View.GONE
        }
        contentViews.forEachIndexed { idx, v ->
            if (idx > 0) body.addView(makeSpacer(dp(8f)))
            body.addView(v)
        }
        val headerBtn = TextView(this).apply {
            text = "${if (expanded) "▾" else "▸"}  $title"
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(Color.parseColor("#0F172A"))
            setPadding(dp(14f), dp(12f), dp(14f), dp(12f))
            setOnClickListener {
                expanded = !expanded
                body.visibility = if (expanded) View.VISIBLE else View.GONE
                text = "${if (expanded) "▾" else "▸"}  $title"
            }
        }
        container.addView(headerBtn)
        container.addView(body)
        return container
    }

    private fun updateStateBadge(state: String) {
        val (label, bgHex, fgHex) = when (state) {
            "READY" -> Triple("READY · PAPER", "#D1FAE5", "#065F46")
            "DEGRADED" -> Triple("DEGRADED", "#FEF3C7", "#92400E")
            else -> Triple("ERROR", "#FEE2E2", "#991B1B")
        }
        stateBadge.text = label
        stateBadge.setTextColor(Color.parseColor(fgHex))
        stateBadge.background = GradientDrawable().apply {
            setColor(Color.parseColor(bgHex))
            cornerRadius = dp(999f).toFloat()
        }
    }

    private fun makeSpacer(heightPx: Int): TextView {
        return TextView(this).apply { height = heightPx }
    }

    private fun ensurePython(): Python {
        if (!Python.isStarted()) {
            Python.start(AndroidPlatform(this))
            pythonFeeSynced = false
        }
        val py = Python.getInstance()
        if (!pythonFeeSynced) {
            py.getModule("ti_engine").callAttr("set_fee_profile", selectedFeeProfile)
            pythonFeeSynced = true
        }
        return py
    }

    private fun dbDirPath(): String = File(filesDir, "sqlite").absolutePath

    private fun backupDirPath(): String = File(filesDir, "backups").absolutePath

    private fun runLocalEngine() {
        Thread {
            try {
                val py = ensurePython()
                val mod = py.getModule("ti_engine")
                val dbDir = dbDirPath()
                val report = JSONObject(mod.callAttr("initialize_and_diagnose", dbDir).toString())
                val paper = JSONObject(mod.callAttr("get_paper_summary", dbDir).toString())
                val auto = JSONObject(mod.callAttr("get_automation_summary", dbDir).toString())
                val ev = JSONObject(mod.callAttr("get_evidence_summary", dbDir).toString())
                val bk = JSONObject(mod.callAttr("get_backup_summary_json", backupDirPath()).toString())
                val aud = JSONObject(mod.callAttr("get_audit_log_summary", dbDir, 12).toString())
                val hist = JSONObject(mod.callAttr("get_paper_history", dbDir, 10).toString())
                val health = JSONObject(mod.callAttr("get_app_health_checklist", dbDir, backupDirPath()).toString())

                runOnUiThread {
                    val state = report.optString("state", "UNKNOWN")
                    val recovered = report.optInt("interruptedRecovered", 0)
                    val dbs = report.getJSONArray("databases")

                    updateStateBadge(state)
                    stateText.text = "ESTADO: $state · MODO: PAPER"
                    stateText.setTextColor(
                        Color.parseColor(
                            when (state) {
                                "READY" -> "#059669"
                                "DEGRADED" -> "#D97706"
                                else -> "#DC2626"
                            }
                        )
                    )

                    val dbLines = StringBuilder()
                    for (i in 0 until dbs.length()) {
                        val db = dbs.getJSONObject(i)
                        val okLabel = if (db.optBoolean("integrityOk") && db.optBoolean("foreignKeysOk")) "OK" else "ERROR"
                        dbLines.append("${db.optString("fileName")} · v${db.optInt("schemaVersion")} · $okLabel\n")
                    }
                    val eqTag = if (health.optBoolean("paperBalanced")) "OK" else "ERR"
                    val hoTag = if (health.optBoolean("holdoutLocked")) "BLQ" else "ERR"
                    val realTag = if (health.optBoolean("realOrdersBlocked")) "NO" else "ERR"
                    val bkTag = when {
                        health.optBoolean("backupHasError") -> "ERR"
                        health.optBoolean("backupPresent") -> "OK"
                        else -> "SIN"
                    }
                    val feeTag = if (health.optString("feeProfile") == "standard") "Estándar" else "BNB"
                    val feePct = health.optDouble("commissionRatePct", 0.075)
                    val rtPct = health.optDouble("roundTripCostPct", 0.25)
                    dbLines.append("Autochequeo: Contable $eqTag · Holdout $hoTag · Real $realTag · Respaldo $bkTag\n")
                    dbLines.append("Tarifa Binance: $feeTag ${feePct}%/lado (${rtPct}% ida/vuelta)\n")
                    dbLines.append("Tareas: ${health.optInt("activeJobs")} activas / ${health.optInt("pausedJobs")} pausadas · Recuperadas: $recovered")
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

                    renderPaperSummary(paper)
                    renderEvidenceSummary(ev)
                    renderBackupSummary(bk)
                    renderAutomationSummary(auto)
                    renderAuditSummary(aud)
                    renderHistorySummary(hist)
                }
            } catch (err: Exception) {
                runOnUiThread {
                    updateStateBadge("ERROR")
                    stateText.text = "ESTADO: ERROR"
                    stateText.setTextColor(Color.parseColor("#DC2626"))
                    detailsText.text = err.message ?: "No se pudo iniciar Python 3.11."
                }
            }
        }.start()
    }

    private fun runLiveAnalysis() {
        val pair = selectedPair
        runOnUiThread {
            agentsText.text = "Consultando velas cerradas $pair (4h · 1h · 15m · 5m) y 6 agentes..."
        }
        Thread {
            try {
                val res = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("run_multitimeframe_analysis", pair)
                        .toString()
                )
                runOnUiThread {
                    if (!res.optBoolean("available")) {
                        val msg = "MERCADO NO DISPONIBLE ($pair)\n${res.optString("error")}\nDECISIÓN: WAIT (NOT_AUTHORIZED)"
                        lastLiveAnalysisReport = msg
                        agentsText.text = msg
                        return@runOnUiThread
                    }
                    val price = res.optDouble("lastClose", 0.0)
                    if (price > 0.0) {
                        lastLivePrices[pair] = price
                        lastLivePriceAtMs[pair] = System.currentTimeMillis()
                        lastPaperSummary?.let { renderPaperSummary(it) }
                        evaluateStoredAlerts(showFeedback = false)
                    }
                    val chartObj = res.optJSONObject("chart")
                    if (chartObj != null) {
                        lastChartByPair[pair] = chartObj
                    }
                    val chartByTf = res.optJSONObject("chartByTimeframe")
                    if (chartByTf != null) {
                        lastChartsByPairTf[pair] = chartByTf
                    }
                    if (pair == selectedPair) {
                        renderActiveChart()
                    }
                    val tfs = res.getJSONObject("timeframes")
                    val sup = res.getJSONObject("supervisor")
                    val agents = sup.getJSONArray("agents")

                    val reportText = buildString {
                        append("$pair · MULTITEMPORAL (${res.optString("alignment")})\n")
                        append("CIERRE 15m: $price USDT\n")
                        listOf("4h", "1h", "15m", "5m").forEach { tf ->
                            val o = tfs.getJSONObject(tf)
                            val ind = o.getJSONObject("indicators")
                            val emaNote = if (tf == "4h" || tf == "1h") " · E20 ${ind.opt("ema20")} / E50 ${ind.opt("ema50")}" else ""
                            append("[$tf] ${o.optString("bias")} · velas ${o.optInt("closedCount")} · RSI ${ind.opt("rsi14")}$emaNote · huecos ${o.optInt("gaps")}\n")
                        }
                        append("\n6 AGENTES INDEPENDIENTES:\n")
                        for (i in 0 until agents.length()) {
                            val a = agents.getJSONObject(i)
                            val flag = if (a.optBoolean("ok")) "OK" else "AVISO"
                            append("• ${a.optString("id")} [$flag]: ${a.optString("detail")}\n")
                        }
                        val rp = sup.optJSONObject("riskPlan")
                        if (rp != null && rp.optBoolean("available")) {
                            val capTag = if (rp.optBoolean("cappedByPairLimit")) " (tope 25%)" else ""
                            val feeTag = if (rp.optString("feeProfile") == "standard") "Estándar" else "BNB"
                            val netSl = rp.optDouble("netSlPct", -rp.optDouble("stopPct"))
                            val netTp1 = rp.optDouble("netTp1Pct", 0.0)
                            val netTp2 = rp.optDouble("netTp2Pct", 0.0)
                            val bePx = rp.optDouble("breakevenPrice", 0.0)
                            val bePct = rp.optDouble("breakevenPct", 0.0)
                            val tp1Sign = if (netTp1 >= 0.0) "+" else ""
                            val tp2Sign = if (netTp2 >= 0.0) "+" else ""
                            val rrTag = rp.optString("riskRewardVerdict", "")
                            append("\nREFERENCIA RIESGO PAPER ($feeTag ${rp.optDouble("roundTripCostPct")}% ida/vuelta · no es orden):\n")
                            if (bePx > 0.0) {
                                append("• Punto equilibrio (0% neto): $bePx (+${String.format(java.util.Locale.US, "%.3f", bePct)}%)\n")
                            }
                            append("• SL 1.5×ATR: ${rp.optDouble("stopPrice")} (neto ${String.format(java.util.Locale.US, "%.2f", netSl)}%)\n")
                            append("• TP1 2×ATR: ${rp.optDouble("tp1Price")} (neto $tp1Sign${String.format(java.util.Locale.US, "%.2f", netTp1)}% · RR 1:${rp.optDouble("netRrToTp1")})\n")
                            append("• TP2 3×ATR: ${rp.optDouble("tp2Price")} (neto $tp2Sign${String.format(java.util.Locale.US, "%.2f", netTp2)}% · RR 1:${rp.optDouble("netRrToTp2")}${if (rrTag.isNotEmpty()) " · $rrTag" else ""})\n")
                            val costGateReason = rp.optString("costGateReason", "")
                            if (costGateReason.isNotEmpty()) {
                                val gateTag = if (rp.optBoolean("passesCostGate")) "APROBADA" else "BLOQUEADA"
                                append("• Compuerta costes fijos [$gateTag]: $costGateReason\n")
                            }
                            append("• Tamaño ref. 1% riesgo: ${rp.optDouble("suggestedNotionalUsdt")} USDT$capTag\n")
                        }
                        append("DECISIÓN: ${res.optString("decision")} (${res.optString("execution")})")
                    }
                    lastLiveAnalysisReport = reportText
                    agentsText.text = reportText
                }
            } catch (err: Exception) {
                runOnUiThread {
                    val msg = "Error analizando $pair: ${err.message}"
                    lastLiveAnalysisReport = msg
                    agentsText.text = msg
                }
            }
        }.start()
    }

    private fun createVirtualAccount() {
        Thread {
            try {
                val res = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("create_paper_account", dbDirPath(), "Cartera PAPER Android", 10000.0)
                        .toString()
                )
                runOnUiThread { renderPaperSummary(res) }
            } catch (err: Exception) {
                runOnUiThread { paperText.text = "Error PAPER: ${err.message}" }
            }
        }.start()
    }

    private fun quoteAgeSecondsFor(pair: String): Int {
        val ts = lastLivePriceAtMs[pair] ?: return 0
        return ((System.currentTimeMillis() - ts) / 1000L).coerceAtLeast(0L).toInt()
    }

    private fun simulatePaperBuy() {
        val pair = selectedPair
        val amount = selectedBuyUsdt
        val refPrice = lastLivePrices[pair] ?: 0.0
        if (refPrice <= 0.0) {
            paperText.text = "Ejecuta primero 'Analizar $pair' para usar un precio de cierre real."
            return
        }
        val ageSec = quoteAgeSecondsFor(pair)
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val preview = JSONObject(
                    mod.callAttr("compute_paper_order_preview", dbDir, pair, "buy", amount, refPrice, ageSec).toString()
                )
                val risk = JSONObject(
                    mod.callAttr("check_paper_order_risk", dbDir, pair, amount, refPrice).toString()
                )
                val stale = preview.optBoolean("quoteStale", false)
                val previewLine = if (preview.optBoolean("ok")) {
                    val notice = preview.optString("costNotice", "")
                    val noticeSuffix = if (notice.isNotEmpty()) "\n$notice" else ""
                    "Cantidad est.: ${preview.optDouble("estimatedQty")} · Costes: ${(preview.optDouble("estimatedFee") + preview.optDouble("estimatedSlippage"))} USDT · Total débito: ${preview.optDouble("totalDebit")} USDT$noticeSuffix"
                } else {
                    ""
                }
                if (!risk.optBoolean("ok")) {
                    val reasonsArr = risk.optJSONArray("reasons")
                    val reasonMsg = buildString {
                        if (reasonsArr != null) {
                            for (i in 0 until reasonsArr.length()) {
                                append("• ${reasonsArr.optString(i)}\n")
                            }
                        }
                    }.trim()
                    if (risk.optBoolean("requiresOverride")) {
                        val staleBlock = if (stale) "\n\n⚠ ${preview.optString("staleMessage")}" else ""
                        runOnUiThread {
                            AlertDialog.Builder(this)
                                .setTitle("Aviso de exposición ($pair)")
                                .setMessage("$reasonMsg\n\n$previewLine$staleBlock\n\n¿Ejecutar de todas formas en modo PAPER virtual?")
                                .setPositiveButton("Sí, simular") { _, _ -> executePaperBuyNow(pair, amount, refPrice) }
                                .setNegativeButton("Cancelar", null)
                                .show()
                        }
                        return@Thread
                    }
                    runOnUiThread {
                        val costLine = risk.optString("costSummary", "")
                        val extra = if (costLine.isNotEmpty()) "\n$costLine" else ""
                        paperText.text = "Compra bloqueada:\n$reasonMsg$extra"
                    }
                    return@Thread
                }
                if (stale) {
                    runOnUiThread {
                        AlertDialog.Builder(this)
                            .setTitle("Cotización atrasada ($pair)")
                            .setMessage("${preview.optString("staleMessage")}\n\nPrecio guardado: $refPrice USDT\n$previewLine\n\n¿Simular compra PAPER igualmente?")
                            .setPositiveButton("Sí, simular") { _, _ -> executePaperBuyNow(pair, amount, refPrice) }
                            .setNegativeButton("Cancelar", null)
                            .show()
                    }
                    return@Thread
                }
                executePaperBuyNow(pair, amount, refPrice)
            } catch (err: Exception) {
                runOnUiThread { paperText.text = "Compra bloqueada: ${err.message}" }
            }
        }.start()
    }

    private fun executePaperBuyNow(pair: String, amount: Double, refPrice: Double) {
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val res = JSONObject(
                    mod.callAttr("execute_paper_buy_cycle", dbDir, pair, amount, refPrice).toString()
                )
                val hist = JSONObject(mod.callAttr("get_paper_history", dbDir, 10).toString())
                runOnUiThread {
                    renderPaperSummary(res)
                    renderHistorySummary(hist)
                }
            } catch (err: Exception) {
                runOnUiThread { paperText.text = "Compra bloqueada: ${err.message}" }
            }
        }.start()
    }

    private fun simulatePaperSell() {
        val pair = selectedPair
        val frac = selectedSellFraction
        val refPrice = lastLivePrices[pair] ?: 0.0
        if (refPrice <= 0.0) {
            paperText.text = "Ejecuta primero 'Analizar $pair' para usar un precio de cierre real."
            return
        }
        val ageSec = quoteAgeSecondsFor(pair)
        Thread {
            try {
                val preview = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("compute_paper_order_preview", dbDirPath(), pair, "sell", frac, refPrice, ageSec)
                        .toString()
                )
                if (!preview.optBoolean("ok")) {
                    runOnUiThread { paperText.text = "Venta bloqueada: ${preview.optString("error")}" }
                    return@Thread
                }
                val stale = preview.optBoolean("quoteStale", false)
                val feeTrap = !preview.optBoolean("clearsFixedCosts", true) && preview.optDouble("grossPricePnl", 0.0) > 0.0
                if (frac >= 0.999 || stale || feeTrap) {
                    val pctTxt = if (frac >= 0.999) "100%" else "${(frac * 100).toInt()}%"
                    val title = when {
                        feeTrap -> "Alerta de comisión ($pair)"
                        stale && frac < 0.999 -> "Cotización atrasada ($pair)"
                        else -> "Confirmar cierre $pctTxt ($pair)"
                    }
                    val staleLine = if (stale) "\n\n⚠ ${preview.optString("staleMessage")}" else ""
                    val costWarn = preview.optString("costWarning", "")
                    val costWarnLine = if (costWarn.isNotEmpty()) "\n\n$costWarn" else ""
                    val msg = "Cantidad: ${preview.optDouble("estimatedQty")} @ $refPrice USDT\n" +
                        "Costes salida: ${(preview.optDouble("estimatedFee") + preview.optDouble("estimatedSlippage"))} USDT\n" +
                        "Crédito neto est.: ${preview.optDouble("netCredit")} USDT\n" +
                        "PnL neto est. (ida/vuelta): ${preview.optDouble("estimatedNetPnl")} USDT$costWarnLine$staleLine\n\n¿Continuar?"
                    runOnUiThread {
                        AlertDialog.Builder(this)
                            .setTitle(title)
                            .setMessage(msg)
                            .setPositiveButton("Sí, cerrar $pctTxt") { _, _ -> executePaperSellNow(pair, refPrice, frac) }
                            .setNegativeButton("Cancelar", null)
                            .show()
                    }
                    return@Thread
                }
                executePaperSellNow(pair, refPrice, frac)
            } catch (err: Exception) {
                runOnUiThread { paperText.text = "Venta bloqueada: ${err.message}" }
            }
        }.start()
    }

    private fun executePaperSellNow(pair: String, refPrice: Double, fraction: Double) {
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val res = JSONObject(
                    mod.callAttr("execute_paper_sell_fraction", dbDir, pair, refPrice, fraction).toString()
                )
                val hist = JSONObject(mod.callAttr("get_paper_history", dbDir, 10).toString())
                runOnUiThread {
                    renderPaperSummary(res)
                    renderHistorySummary(hist)
                }
            } catch (err: Exception) {
                runOnUiThread { paperText.text = "Venta bloqueada: ${err.message}" }
            }
        }.start()
    }

    private fun confirmResetPaper() {
        AlertDialog.Builder(this)
            .setTitle("Reiniciar cartera PAPER")
            .setMessage("Se borrarán las operaciones virtuales simuladas y se creará una cartera nueva de 10.000 USDT virtuales. ¿Continuar?")
            .setPositiveButton("Sí, reiniciar") { _, _ -> resetVirtualAccount() }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun resetVirtualAccount() {
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val res = JSONObject(mod.callAttr("reset_paper_account", dbDir, 10000.0).toString())
                val hist = JSONObject(mod.callAttr("get_paper_history", dbDir, 10).toString())
                runOnUiThread {
                    renderPaperSummary(res)
                    renderHistorySummary(hist)
                    Toast.makeText(this, "Cartera PAPER reiniciada a 10.000 USDT.", Toast.LENGTH_SHORT).show()
                }
            } catch (err: Exception) {
                runOnUiThread { paperText.text = "Error reiniciando PAPER: ${err.message}" }
            }
        }.start()
    }

    private fun renderHistorySummary(hist: JSONObject) {
        equityCurveView.setData(hist.optJSONObject("equityCurve"))
        if (!hist.optBoolean("hasAccount")) {
            historyText.text = "HISTORIAL Y MÉTRICAS (paper.db v2)\nSin cuenta virtual creada aún."
            return
        }
        val lines = StringBuilder()
        val stats = hist.optJSONObject("stats")
        if (stats != null && stats.optInt("closedTrades", 0) > 0) {
            val closed = stats.optInt("closedTrades", 0)
            lines.append("RENDIMIENTO CERRADO ($closed ops · neto ${stats.optDouble("netReturnPct", 0.0)}%)\n")
            lines.append("Acierto: ${stats.optDouble("winRatePct", 0.0)}% (${stats.optInt("wins", 0)}G/${stats.optInt("losses", 0)}P) · PF: ${stats.optDouble("profitFactor", 0.0)}\n")
            lines.append("Esperanza: ${stats.optDouble("expectancyUsdt", 0.0)} USDT · Racha neg: ${stats.optInt("maxConsecutiveLosses", 0)}\n")
            val effPct = stats.optDouble("effectiveCostPct", 0.0)
            lines.append("Costes: com ${stats.optDouble("totalFeesUsdt", 0.0)} + desl ${stats.optDouble("totalSlippageUsdt", 0.0)} USDT (${effPct}% vol.)\n")
            if (!stats.isNull("grossRealizedPnlUsdt")) {
                val grossV = stats.optDouble("grossRealizedPnlUsdt", 0.0)
                val netV = stats.optDouble("netRealizedPnlUsdt", 0.0)
                val shareTag = if (!stats.isNull("costShareOfGrossPct")) " · ${stats.optDouble("costShareOfGrossPct", 0.0)}% del bruto" else ""
                val trapTag = if (stats.optBoolean("flippedByFees", false)) " · ⚠ TRAMPA DE COMISIÓN" else ""
                lines.append("Bruto → Neto: ${String.format(java.util.Locale.US, "%.2f", grossV)} → ${String.format(java.util.Locale.US, "%.2f", netV)} USDT$shareTag$trapTag\n")
            }
            lines.append("\n")
        }
        val total = hist.optInt("totalFills", 0)
        val fills = hist.optJSONArray("fills")
        if (fills == null || fills.length() == 0) {
            lines.append("ÚLTIMOS FILLS (paper.db v2)\nSin operaciones simuladas aún.")
            historyText.text = lines.toString().trim()
            return
        }
        lines.append("ÚLTIMOS FILLS (total: $total)\n")
        for (i in 0 until fills.length()) {
            val f = fills.getJSONObject(i)
            val side = if (f.optString("side") == "buy") "COMPRA" else "VENTA"
            val cost = f.optDouble("fee", 0.0) + f.optDouble("slippageCost", 0.0)
            val ts = f.optString("executedAt", "").take(19).replace("T", " ")
            lines.append("• [$side] ${f.optString("pair")} ${f.optDouble("quantity")} @ ${f.optDouble("fillPrice")}\n")
            lines.append("  Coste: ${String.format(java.util.Locale.US, "%.4f", cost)} USDT · $ts\n")
        }
        historyText.text = lines.toString().trim()
    }

    private fun runLightweightCheck() {
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                mod.callAttr("run_scheduled_job", dbDir, "job-lightweight-check", "lightweight_check", selectedPair, "manual")
                val auto = JSONObject(mod.callAttr("get_automation_summary", dbDir).toString())
                val aud = JSONObject(mod.callAttr("get_audit_log_summary", dbDir, 12).toString())
                runOnUiThread {
                    renderAutomationSummary(auto)
                    renderAuditSummary(aud)
                }
            } catch (err: Exception) {
                runOnUiThread { automationText.text = "Error en tarea: ${err.message}" }
            }
        }.start()
    }

    private fun runFullCheck() {
        automationText.text = "Ejecutando análisis completo manual ($selectedPair)..."
        val pair = selectedPair
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                mod.callAttr("run_scheduled_job", dbDir, "job-full-analysis", "full_analysis", pair, "manual")
                val auto = JSONObject(mod.callAttr("get_automation_summary", dbDir).toString())
                val aud = JSONObject(mod.callAttr("get_audit_log_summary", dbDir, 12).toString())
                runOnUiThread {
                    renderAutomationSummary(auto)
                    renderAuditSummary(aud)
                }
            } catch (err: Exception) {
                runOnUiThread { automationText.text = "Error en análisis completo: ${err.message}" }
            }
        }.start()
    }

    private fun toggleFullJob() {
        val nextEnabled = !fullJobEnabled
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val auto = JSONObject(mod.callAttr("set_scheduled_job_enabled", dbDir, "job-full-analysis", nextEnabled).toString())
                val aud = JSONObject(mod.callAttr("get_audit_log_summary", dbDir, 12).toString())
                runOnUiThread {
                    renderAutomationSummary(auto)
                    renderAuditSummary(aud)
                    Toast.makeText(
                        this,
                        if (nextEnabled) "Análisis automático 60m reactivado." else "Análisis automático 60m pausado.",
                        Toast.LENGTH_SHORT,
                    ).show()
                }
            } catch (err: Exception) {
                runOnUiThread { automationText.text = "Error actualizando tarea: ${err.message}" }
            }
        }.start()
    }

    private fun setFullJobPair() {
        val pair = selectedPair
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val auto = JSONObject(mod.callAttr("set_scheduled_job_pair", dbDir, "job-full-analysis", pair).toString())
                val aud = JSONObject(mod.callAttr("get_audit_log_summary", dbDir, 12).toString())
                runOnUiThread {
                    renderAutomationSummary(auto)
                    renderAuditSummary(aud)
                    Toast.makeText(this, "Tarea 60m fijada en $pair.", Toast.LENGTH_SHORT).show()
                }
            } catch (err: Exception) {
                runOnUiThread { automationText.text = "Error cambiando par: ${err.message}" }
            }
        }.start()
    }

    private fun renderPaperSummary(paper: JSONObject) {
        lastPaperSummary = paper
        if (!paper.optBoolean("hasAccount")) {
            paperText.text = "CARTERA PAPER · Sin cuenta virtual.\nPulsa 'Crear cartera PAPER' (no usa dinero real)."
            return
        }
        val eq = paper.getJSONObject("invariant")
        val pos = paper.getJSONArray("openPositions")
        val cash = paper.optDouble("availableCash", 0.0)
        val feeRate = if (selectedFeeProfile == "standard") 0.001 else 0.00075
        val costRate = feeRate + 0.0005 // comisión Binance + deslizamiento 0.05% por lado
        var totalMv = 0.0
        var totalExitCost = 0.0
        var totalUnrealized = 0.0
        var feeTrapCount = 0
        var missingMark = false
        val posLines = StringBuilder()

        for (i in 0 until pos.length()) {
            val p = pos.getJSONObject(i)
            val pPair = p.optString("pair")
            val qty = p.optDouble("quantity", 0.0)
            val entry = p.optDouble("avgEntryPrice", 0.0)
            val mark = lastLivePrices[pPair]
            if (mark != null && mark > 0.0) {
                val mv = qty * mark
                val entryCost = qty * entry * costRate
                val exitCost = mv * costRate
                val grossUnr = (mark - entry) * qty
                val netUnr = grossUnr - entryCost - exitCost
                val inTrap = mark > entry && netUnr <= 0.0
                if (inTrap) feeTrapCount += 1
                totalMv += mv
                totalExitCost += exitCost
                totalUnrealized += netUnr
                val sign = if (netUnr >= 0.0) "+" else ""
                val unrStr = String.format(java.util.Locale.US, "%s%.2f", sign, netUnr)
                val trapNote = if (inTrap) {
                    " · ⚠ TRAMPA COMISIÓN (bruto +${String.format(java.util.Locale.US, "%.2f", grossUnr)})"
                } else ""
                posLines.append("  • $pPair: $qty @ $entry (flotante neto: $unrStr USDT$trapNote)\n")
            } else {
                missingMark = true
                posLines.append("  • $pPair: $qty @ $entry (analiza $pPair para valorar)\n")
            }
        }
        paperText.text = buildString {
            append("CARTERA PAPER (${paper.optString("name")})\n")
            append("Efectivo disponible: $cash USDT\n")
            if (pos.length() > 0 && !missingMark) {
                val estEquity = cash + totalMv - totalExitCost
                val sign = if (totalUnrealized >= 0.0) "+" else ""
                val trapSummary = if (feeTrapCount > 0) " · ⚠ $feeTrapCount en trampa comisión" else ""
                append("Patrimonio est. (tras salida): ${String.format(java.util.Locale.US, "%.2f", estEquity)} USDT (flotante ${sign}${String.format(java.util.Locale.US, "%.2f", totalUnrealized)}$trapSummary)\n")
            }
            append("Costes acumulados: ${paper.optDouble("totalCosts")} USDT · PnL realizado: ${paper.optDouble("realizedPnlTotal")} USDT\n")
            val feeLabel = if (selectedFeeProfile == "standard") "Estándar 0,10% (0,30% ida/vuelta)" else "BNB 0,075% (0,25% ida/vuelta)"
            append("Tarifa Binance: $feeLabel · desliz. 0,05%/lado\n")
            append("Fills: ${paper.optInt("fillsCount")} · Abiertas: ${pos.length()} · Cerradas: ${paper.optInt("closedPositionsCount")}\n")
            if (posLines.isNotEmpty()) append(posLines.toString())
            append("Ecuación contable: ${if (eq.optBoolean("balanced")) "CUADRADA" else "ERROR"} (dif ${eq.optDouble("difference")})")
        }
        refreshRiskBreakdown()
        refreshPairJournal()
    }

    private fun refreshRiskBreakdown() {
        val pricesObj = JSONObject()
        lastLivePrices.forEach { (k, v) -> pricesObj.put(k, v) }
        val pricesJson = pricesObj.toString()
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val rb = JSONObject(
                    mod.callAttr("get_paper_portfolio_risk_breakdown", dbDir, pricesJson).toString()
                )
                val beRes = JSONObject(
                    mod.callAttr("get_paper_open_positions_targets", dbDir, pricesJson).toString()
                )
                val beMap = mutableMapOf<String, Double>()
                val beArr = beRes.optJSONArray("positions")
                if (beArr != null) {
                    for (i in 0 until beArr.length()) {
                        val pos = beArr.getJSONObject(i)
                        val p = pos.optString("pair")
                        val beVal = pos.optDouble("breakevenPrice", 0.0)
                        if (p.isNotEmpty() && beVal > 0.0) {
                            beMap[p] = beVal
                        }
                    }
                }
                if (!rb.optBoolean("hasAccount")) {
                    val emptyMsg = "RIESGO Y EXPOSICIÓN · Sin cartera creada."
                    lastRiskBreakdownReport = emptyMsg
                    runOnUiThread {
                        lastBreakevenByPair.clear()
                        candleChart.setBreakevenPrice(null)
                        riskBreakdownText.text = emptyMsg
                    }
                    return@Thread
                }
                val srcLabel = when (rb.optString("valuationSource")) {
                    "MARK_TO_MARKET" -> "tiempo real"
                    "COST_BASIS" -> "base de costo"
                    else -> "efectivo"
                }
                val lines = StringBuilder()
                val rbFeeTag = if (rb.optString("feeProfile") == "standard") "Estándar" else "BNB"
                val rbRtCost = rb.optDouble("roundTripCostPct", 0.25)
                val feesUsdt = rb.optDouble("totalFeesUsdt", 0.0)
                val slipUsdt = rb.optDouble("totalSlippageUsdt", 0.0)
                lines.append("EXPOSICIÓN ($srcLabel · tope ${rb.optDouble("maxPairPct").toInt()}% par / ${rb.optDouble("maxTotalPct").toInt()}% total)\n")
                lines.append("Total: ${rb.optDouble("totalExposurePct")}% · Margen total: ${rb.optDouble("remainingTotalBudgetUsdt")} USDT · Costes: ${rb.optDouble("costDragPct")}%\n")
                lines.append("Tarifa $rbFeeTag $rbRtCost% i/v · Comis. ${String.format(java.util.Locale.US, "%.2f", feesUsdt)} / Desliz. ${String.format(java.util.Locale.US, "%.2f", slipUsdt)} USDT\n")
                val feeTrapCount = rb.optInt("feeTrapCount", 0)
                val beGapTotal = rb.optDouble("totalBreakevenGapUsdt", 0.0)
                if (feeTrapCount > 0) {
                    lines.append("⚠ Trampa de comisión en $feeTrapCount pos. (falta ${String.format(java.util.Locale.US, "%.2f", beGapTotal)} USDT p/ equilibrio)\n")
                } else if (beGapTotal > 0.0) {
                    lines.append("Brecha total p/ equilibrio: ${String.format(java.util.Locale.US, "%.2f", beGapTotal)} USDT\n")
                }
                val pairs = rb.optJSONArray("pairs")
                if (pairs != null) {
                    for (i in 0 until pairs.length()) {
                        val p = pairs.getJSONObject(i)
                        val st = when (p.optString("status")) {
                            "OVER_CAP" -> "EXCESO"
                            "NEAR_CAP" -> "CERCA"
                            "OK" -> "OK"
                            else -> "LIBRE"
                        }
                        val trapTag = if (p.optBoolean("inFeeTrap", false)) " · ⚠ COMISIÓN" else ""
                        lines.append("  • ${p.optString("pair")}: ${p.optDouble("exposurePct")}% [$st$trapTag] (margen ${p.optDouble("headroomUsdt")} USDT)\n")
                    }
                }
                if (beArr != null && beArr.length() > 0) {
                    val beFeeTag = if (beRes.optString("feeProfile") == "standard") "Estándar" else "BNB"
                    val beRtCost = beRes.optDouble("roundTripCostPct", 0.25)
                    lines.append("METAS NETAS ($beFeeTag $beRtCost% ida/vuelta):\n")
                    for (i in 0 until beArr.length()) {
                        val pos = beArr.getJSONObject(i)
                        val distTag = if (!pos.isNull("distanceToBreakevenPct")) {
                            val d = pos.optDouble("distanceToBreakevenPct", 0.0)
                            when {
                                pos.optBoolean("inFeeTrap", false) ->
                                    " [⚠ TRAMPA COMISIÓN: bruto +${String.format(java.util.Locale.US, "%.2f", pos.optDouble("grossReturnPct", 0.0))}% / neto ${String.format(java.util.Locale.US, "%.2f", pos.optDouble("netReturnPct", 0.0))}%]"
                                pos.optBoolean("inProfitAfterCosts", false) ->
                                    " [+${String.format(java.util.Locale.US, "%.2f", kotlin.math.abs(d))}% s/BE]"
                                else ->
                                    " [falta +${String.format(java.util.Locale.US, "%.2f", d)}%]"
                            }
                        } else ""
                        lines.append(
                            "  • ${pos.optString("pair")} BE ${pos.optDouble("breakevenPrice")}$distTag · " +
                                "-1% ${pos.optDouble("stopLoss1PctPrice")} · +1% ${pos.optDouble("target1PctPrice")} · +2% ${pos.optDouble("target2PctPrice")}\n"
                        )
                    }
                }
                val flags = rb.optJSONArray("flags")
                if (flags != null && flags.length() > 0) {
                    val fl = (0 until flags.length()).joinToString(", ") { flags.optString(it) }
                    lines.append("Avisos: $fl")
                }
                val textOut = lines.toString().trim()
                lastRiskBreakdownReport = textOut
                runOnUiThread {
                    lastBreakevenByPair.clear()
                    lastBreakevenByPair.putAll(beMap)
                    candleChart.setBreakevenPrice(lastBreakevenByPair[selectedPair])
                    riskBreakdownText.text = textOut
                    riskBreakdownText.setTextColor(
                        Color.parseColor(if (flags != null && flags.length() > 0) "#B45309" else "#0F766E")
                    )
                }
            } catch (_: Exception) {
                // Silencioso para no interrumpir el resumen principal PAPER
            }
        }.start()
    }

    private fun renderAutomationSummary(auto: JSONObject) {
        val jobs = auto.getJSONArray("jobs")
        val lines = StringBuilder("AUTOMATIZACIÓN (WorkManager · security.db v2)\n")
        for (i in 0 until jobs.length()) {
            val j = jobs.getJSONObject(i)
            val enabled = j.optBoolean("enabled", true)
            val stateTag = if (enabled) "ACTIVA" else "PAUSADA"
            val pairTag = j.optString("pair", "BTC/USDT")
            if (j.optString("id") == "job-full-analysis") {
                fullJobEnabled = enabled
                fullToggleBtn.text = if (enabled) "Pausar 60m" else "Reanudar 60m"
                fullToggleBtn.background = GradientDrawable().apply {
                    setColor(Color.parseColor(if (enabled) "#B45309" else "#059669"))
                    cornerRadius = 12f
                }
            }
            val status = if (j.isNull("lastStatus")) "pendiente" else j.optString("lastStatus", "pendiente")
            val summary = if (j.isNull("lastSummary")) "Sin ejecuciones aún" else j.optString("lastSummary", "Sin ejecuciones aún")
            lines.append("• ${j.optString("label")} (${j.optInt("intervalMinutes")}m · $pairTag · $stateTag): $status\n")
            lines.append("  $summary\n")
        }
        automationText.text = lines.toString().trim()
    }

    private fun renderAuditSummary(aud: JSONObject) {
        val total = aud.optInt("totalCount", 0)
        val events = aud.optJSONArray("events")
        if (events == null || events.length() == 0) {
            auditText.text = "AUDITORÍA (security.db v2)\nSin eventos registrados aún."
            return
        }
        val lines = StringBuilder("AUDITORÍA (total: $total eventos)\n")
        for (i in 0 until events.length()) {
            val e = events.getJSONObject(i)
            val ts = e.optString("timestamp", "").take(19).replace("T", " ")
            lines.append("• [${e.optString("severity")}] ${e.optString("category")} · $ts\n")
            lines.append("  ${e.optString("message")}\n")
        }
        auditText.text = lines.toString().trim()
        refreshStorageSummary()
    }

    private fun refreshStorageSummary() {
        Thread {
            try {
                val rep = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("get_local_storage_report", dbDirPath(), backupDirPath())
                        .toString()
                )
                val cnt = rep.optJSONObject("counts") ?: JSONObject()
                val dbs = rep.optJSONObject("dbBytes") ?: JSONObject()
                val paperKb = String.format(java.util.Locale.US, "%.1f", dbs.optLong("paper", 0L) / 1024.0)
                val evKb = String.format(java.util.Locale.US, "%.1f", dbs.optLong("evidence", 0L) / 1024.0)
                val secKb = String.format(java.util.Locale.US, "%.1f", dbs.optLong("security", 0L) / 1024.0)
                val hint = if (rep.optBoolean("needsPruning", false)) " · Recomendado limpiar" else ""
                val textOut = "ESPACIO LOCAL: ${rep.optDouble("totalKb")} KB$hint\n" +
                    "paper ${paperKb}KB (${cnt.optInt("paperFills")} fills) · evidence ${evKb}KB (${cnt.optInt("evidenceSplits")} splits) · security ${secKb}KB (${cnt.optInt("auditEvents")} evt / ${cnt.optInt("jobExecutions")} ejec)"
                runOnUiThread {
                    storageText.text = textOut
                    storageText.setTextColor(
                        Color.parseColor(if (rep.optBoolean("needsPruning", false)) "#B45309" else "#475569")
                    )
                }
            } catch (_: Exception) {
                // Silencioso para no interrumpir la UI
            }
        }.start()
    }

    private fun confirmPruneSecurityLogs() {
        AlertDialog.Builder(this)
            .setTitle("Limpiar registros antiguos")
            .setMessage("Se conservarán los últimos 150 eventos de auditoría y las últimas 100 ejecuciones (y cualquier tarea activa). Tus datos PAPER y evidencias Walk-Forward no se tocan. ¿Continuar?")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Limpiar") { _, _ ->
                Thread {
                    try {
                        val mod = ensurePython().getModule("ti_engine")
                        val dbDir = dbDirPath()
                        val res = JSONObject(mod.callAttr("prune_old_security_logs", dbDir, 100, 150).toString())
                        val aud = JSONObject(mod.callAttr("get_audit_log_summary", dbDir, 12).toString())
                        runOnUiThread {
                            renderAuditSummary(aud)
                            Toast.makeText(
                                this,
                                "Poda OK: ${res.optInt("deletedExecutions")} ejec. y ${res.optInt("deletedAudits")} evt. eliminados.",
                                Toast.LENGTH_LONG,
                            ).show()
                        }
                    } catch (err: Exception) {
                        runOnUiThread {
                            Toast.makeText(this, "Error limpiando registros: ${err.message}", Toast.LENGTH_LONG).show()
                        }
                    }
                }.start()
            }
            .show()
    }

    private fun runWalkForwardEval() {
        val pair = selectedPair
        val evalTf = selectedEvalTf
        runOnUiThread {
            evidenceText.text = "Evaluando 3 estrategias (EMA 9/21, RSI 14, Bollinger 20) en $pair ($evalTf · 500 velas cerradas)..."
        }
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val res = JSONObject(mod.callAttr("run_strategy_suite_evaluation", dbDir, pair, evalTf).toString())
                val ev = JSONObject(mod.callAttr("get_evidence_summary", dbDir).toString())
                runOnUiThread {
                    if (!res.optBoolean("available")) {
                        evidenceText.text = "EVALUACIÓN NO DISPONIBLE ($pair · $evalTf)\n${res.optString("error")}"
                        return@runOnUiThread
                    }
                    renderEvidenceSummary(ev)
                }
            } catch (err: Exception) {
                runOnUiThread {
                    evidenceText.text = "Error en walk-forward: ${err.message}"
                }
            }
        }.start()
    }

    private fun renderEvidenceSummary(ev: JSONObject) {
        if (!ev.optBoolean("hasEvidence")) {
            evidenceText.text = "EVIDENCIAS (evidence.db v2)\nSin evaluaciones aún. Pulsa 'Evaluar 3 estrategias'."
            return
        }
        val lines = StringBuilder()
        lines.append("WALK-FORWARD · Ranking solo OOS (Holdout bloqueado)\n")
        lines.append("Splits: ${ev.optInt("evidenceCount")} · Auditorías HO: ${ev.optInt("holdoutAuditCount")}\n")

        val arr = ev.optJSONArray("strategies")
        if (arr != null && arr.length() > 0) {
            for (i in 0 until arr.length()) {
                val item = arr.getJSONObject(i)
                val splits = item.getJSONObject("splits")
                val locked = if (item.optBoolean("holdoutLocked")) "SI" else "NO"
                lines.append("\n#${i + 1} ${item.optString("id")} (${item.optString("pair")} ${item.optString("interval")})\n")
                lines.append("Veredicto: ${item.optString("verdict")} · Estado: ${item.optString("status")} · HO blq: $locked\n")
                listOf("in_sample" to "IS", "out_of_sample" to "OOS", "holdout" to "HO").forEach { (key, label) ->
                    if (splits.has(key)) {
                        val s = splits.getJSONObject(key)
                        val trapN = s.optInt("feeTrapTrades", 0)
                        val flipped = s.optBoolean("flippedByFees", false)
                        val costTag = when {
                            flipped -> " · ⚠ COMISIÓN (bruto ${s.optDouble("grossReturnPct", 0.0)}%)"
                            trapN > 0 -> " · ⚠ $trapN trampa(s) com."
                            else -> ""
                        }
                        lines.append(
                            "• $label: ${s.optInt("trades")} ops · neto ${s.optDouble("netReturnPct")}%$costTag (BH ${s.optDouble("buyHoldReturnPct", 0.0)}% · α ${s.optDouble("alphaVsHoldPct", 0.0)}%) · PF ${s.optDouble("profitFactor")} · DD ${s.optDouble("maxDrawdownPct")}% · racha ${s.optInt("maxConsecutiveLosses", 0)}\n"
                        )
                    }
                }
            }
        } else {
            val st = ev.getJSONObject("latestStrategy")
            val splits = ev.getJSONObject("latestSplits")
            lines.append("\n${st.optString("id")} (${st.optString("pair")} ${st.optString("interval")})\n")
            lines.append("Veredicto: ${st.optString("verdict")} · Estado: ${st.optString("status")}\n")
            listOf("in_sample" to "IS", "out_of_sample" to "OOS", "holdout" to "HO").forEach { (key, label) ->
                if (splits.has(key)) {
                    val s = splits.getJSONObject(key)
                    lines.append("• $label: ${s.optInt("trades")} ops · neto ${s.optDouble("netReturnPct")}% · PF ${s.optDouble("profitFactor")} · DD ${s.optDouble("maxDrawdownPct")}%\n")
                }
            }
        }
        evidenceText.text = lines.toString().trim()
    }

    private fun renderBackupSummary(bk: JSONObject) {
        if (!bk.optBoolean("hasBackup")) {
            backupText.text = "RESPALDO LOCAL (SHA-256)\nSin copia creada aún. Pulsa 'Respaldar'."
            return
        }
        if (bk.has("error") && !bk.isNull("error")) {
            backupText.text = "RESPALDO LOCAL · ERROR\n${bk.optString("error")}"
            return
        }
        val sha = bk.optString("manifestSha256", "").take(12)
        backupText.text = buildString {
            append("RESPALDO LOCAL (SQLite ×3 · SHA-256)\n")
            append("Archivo: ${bk.optString("fileName")} (${bk.optLong("backupFileBytes")} B)\n")
            append("Hash: $sha... · Cifrado externo: NO (privado app)\n")
            append("Fecha: ${bk.optString("createdAt")}")
        }
    }

    private fun createBackupNow() {
        Thread {
            try {
                val res = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("create_backup_json", dbDirPath(), backupDirPath())
                        .toString()
                )
                val bk = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("get_backup_summary_json", backupDirPath())
                        .toString()
                )
                runOnUiThread {
                    renderBackupSummary(bk)
                    val ok = res.optBoolean("ok")
                    Toast.makeText(
                        this,
                        if (ok) "Respaldo local SHA-256 creado." else "Error creando respaldo.",
                        Toast.LENGTH_SHORT,
                    ).show()
                }
            } catch (err: Exception) {
                runOnUiThread { backupText.text = "Error creando respaldo: ${err.message}" }
            }
        }.start()
    }

    private fun verifyBackupNow() {
        Thread {
            try {
                val res = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("verify_backup_json", backupDirPath())
                        .toString()
                )
                runOnUiThread {
                    if (res.optBoolean("ok")) {
                        val sha = res.optString("manifestSha256", "").take(12)
                        backupText.text = "RESPALDO VERIFICADO: OK\nSHA-256: $sha... · 3 bases SQLite íntegras."
                        Toast.makeText(this, "Respaldo verificado OK.", Toast.LENGTH_SHORT).show()
                    } else {
                        backupText.text = "VERIFICACIÓN FALLIDA\n${res.optString("error")}"
                    }
                }
            } catch (err: Exception) {
                runOnUiThread { backupText.text = "Error verificando respaldo: ${err.message}" }
            }
        }.start()
    }

    private fun confirmRestoreBackup() {
        AlertDialog.Builder(this)
            .setTitle("Restaurar respaldo local")
            .setMessage("Se verificará el hash SHA-256 y se restaurarán las 3 bases SQLite (guardando antes una copia de seguridad previa). ¿Continuar?")
            .setPositiveButton("Sí, restaurar") { _, _ -> restoreBackupNow() }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun restoreBackupNow() {
        Thread {
            try {
                val res = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("restore_backup_json", dbDirPath(), backupDirPath())
                        .toString()
                )
                runOnUiThread {
                    if (res.optBoolean("ok")) {
                        Toast.makeText(this, "Restauración completada OK.", Toast.LENGTH_SHORT).show()
                        runLocalEngine()
                    } else {
                        backupText.text = "RESTAURACIÓN RECHAZADA\n${res.optString("error")}"
                    }
                }
            } catch (err: Exception) {
                runOnUiThread { backupText.text = "Error restaurando: ${err.message}" }
            }
        }.start()
    }

    private fun copyDiagnosticReport() {
        copyReportBtn.text = "Generando reporte..."
        val pair = selectedPair
        val liveSnapshot = lastLiveAnalysisReport
        val scannerSnapshot = lastScannerReport
        val multipairSnapshot = lastMultipairEvalReport
        val alertsSnapshot = lastAlertsReport
        val riskSnapshot = lastRiskBreakdownReport
        Thread {
            try {
                val pyReport = ensurePython().getModule("ti_engine")
                    .callAttr("build_diagnostic_export", dbDirPath(), pair)
                    .toString()
                val deviceInfo = buildString {
                    append("[DISPOSITIVO]\n")
                    append("- Modelo: ${Build.MANUFACTURER} ${Build.MODEL}\n")
                    append("- Android: ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})\n")
                    append("- ABIs: ${Build.SUPPORTED_ABIS.joinToString(", ")}\n\n")
                    append("[ÚLTIMO ANÁLISIS EN VIVO]\n")
                    append(liveSnapshot)
                    append("\n\n")
                    append("[ESCÁNER 3 PARES]\n")
                    append(scannerSnapshot)
                    append("\n\n")
                    append("[EXPOSICIÓN Y RIESGO PAPER]\n")
                    append(riskSnapshot)
                    append("\n\n")
                    append("[ALERTAS LOCALES]\n")
                    append(alertsSnapshot)
                    append("\n\n")
                    append("[WALK-FORWARD 3 PARES]\n")
                    append(multipairSnapshot)
                    append("\n\n")
                }
                val fullText = deviceInfo + pyReport

                runOnUiThread {
                    val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    clipboard.setPrimaryClip(ClipData.newPlainText("TradingInteligenteReporte", fullText))
                    copyReportBtn.text = "¡Copiado! Pégalo en el chat"
                    Toast.makeText(
                        this,
                        "Reporte copiado al portapapeles. Pégalo aquí para revisarlo.",
                        Toast.LENGTH_LONG,
                    ).show()
                    copyReportBtn.postDelayed(
                        { copyReportBtn.text = "Copiar resultados para revisar" },
                        2500,
                    )
                }
            } catch (err: Exception) {
                runOnUiThread {
                    copyReportBtn.text = "Copiar resultados para revisar"
                    Toast.makeText(
                        this,
                        "No se pudo copiar el reporte: ${err.message}",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            }
        }.start()
    }

    private fun runMultiPairScan() {
        scanBtn.isEnabled = false
        scanBtn.text = "Escaneando BTC · ETH · SOL..."
        scannerText.text = "Consultando velas cerradas 1h y 15m para BTC/USDT, ETH/USDT y SOL/USDT..."
        Thread {
            try {
                val res = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("scan_all_pairs")
                        .toString()
                )
                runOnUiThread {
                    val items = res.optJSONArray("pairs")
                    val lines = StringBuilder()
                    val avail = res.optInt("availableCount", 0)
                    val total = res.optInt("totalPairs", 3)
                    val feeTag = if (res.optString("feeProfile") == "standard") "Estándar" else "BNB"
                    val rtCost = res.optDouble("roundTripCostPct", 0.25)
                    lines.append("ESCÁNER ($avail/$total disponibles · 1h + 15m · $feeTag $rtCost% ida/vuelta)\n")
                    var updatedPrices = 0
                    if (items != null) {
                        for (i in 0 until items.length()) {
                            val it = items.getJSONObject(i)
                            val pair = it.optString("pair")
                            if (!it.optBoolean("available")) {
                                lines.append("• $pair: NO DISPONIBLE (${it.optString("error")}) · WAIT\n")
                                continue
                            }
                            val price = it.optDouble("lastClose", 0.0)
                            if (price > 0.0) {
                                lastLivePrices[pair] = price
                                lastLivePriceAtMs[pair] = System.currentTimeMillis()
                                updatedPrices++
                            }
                            val qTag = when {
                                !it.optBoolean("freshnessOk", false) || !it.optBoolean("integrityOk", false) -> "[ATRASO]"
                                it.optInt("gaps", 0) > 0 -> "[HUECOS:${it.optInt("gaps")}]"
                                else -> "[OK]"
                            }
                            val edge = if (it.optBoolean("costEdgeOk", false)) "OK" else "ESTRECHO"
                            val gate = if (it.optBoolean("passesCostGate", false)) "APROBADA" else "BLOQUEADA"
                            val atrStr = if (it.isNull("atrPct")) "N/D" else "${it.optDouble("atrPct")}%"
                            val rsiStr = if (it.isNull("rsi14")) "N/D" else "${it.opt("rsi14")}"
                            lines.append("• $pair $qTag: $price USDT\n")
                            lines.append("  1h=${it.optString("bias1h")} · 15m=${it.optString("bias15m")} (${it.optString("alignment")})\n")
                            if (!it.isNull("netSlPct") && !it.isNull("netTp2Pct")) {
                                val slN = it.optDouble("netSlPct")
                                val tp2N = it.optDouble("netTp2Pct")
                                val rrN = it.optDouble("netRrToTp2")
                                val tp2Sign = if (tp2N >= 0.0) "+" else ""
                                lines.append("  SL neto ${String.format(java.util.Locale.US, "%.2f", slN)}% | TP2 neto $tp2Sign${String.format(java.util.Locale.US, "%.2f", tp2N)}% (RR 1:$rrN) · Costes [$gate]\n")
                            }
                            lines.append("  RSI14 $rsiStr · ATR14 $atrStr ($edge) · WAIT\n")
                        }
                    }
                    val bestPair = if (res.isNull("bestCostAdjustedPair")) "" else res.optString("bestCostAdjustedPair", "")
                    if (bestPair.isNotEmpty()) {
                        lines.append("Mejor margen neto (solo ref.): $bestPair · WAIT (Holdout bloqueado)")
                    } else {
                        lines.append("Ningún par supera la compuerta de costes fijos · WAIT")
                    }
                    val textOut = lines.toString().trim()
                    lastScannerReport = textOut
                    scannerText.text = textOut
                    if (updatedPrices > 0) {
                        lastPaperSummary?.let { renderPaperSummary(it) }
                        evaluateStoredAlerts(showFeedback = false)
                    }
                    scanBtn.isEnabled = true
                    scanBtn.text = "Escanear 3 pares (BTC · ETH · SOL)"
                }
            } catch (err: Exception) {
                runOnUiThread {
                    val msg = "Error en escáner: ${err.message}"
                    lastScannerReport = msg
                    scannerText.text = msg
                    scanBtn.isEnabled = true
                    scanBtn.text = "Escanear 3 pares (BTC · ETH · SOL)"
                }
            }
        }.start()
    }

    private fun copyPaperCsv() {
        Thread {
            try {
                val csv = ensurePython().getModule("ti_engine")
                    .callAttr("build_paper_csv_export", dbDirPath())
                    .toString()
                runOnUiThread {
                    val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    clipboard.setPrimaryClip(ClipData.newPlainText("TradingInteligenteCSV", csv))
                    Toast.makeText(
                        this,
                        "Historial CSV PAPER copiado al portapapeles.",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            } catch (err: Exception) {
                runOnUiThread {
                    Toast.makeText(
                        this,
                        "Error exportando CSV: ${err.message}",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            }
        }.start()
    }

    private fun copyEvidenceCsv() {
        Thread {
            try {
                val csv = ensurePython().getModule("ti_engine")
                    .callAttr("build_evidence_csv_export", dbDirPath())
                    .toString()
                runOnUiThread {
                    val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    clipboard.setPrimaryClip(ClipData.newPlainText("TradingInteligenteEvidenciasCSV", csv))
                    Toast.makeText(
                        this,
                        "Evidencias Walk-Forward CSV copiadas al portapapeles.",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            } catch (err: Exception) {
                runOnUiThread {
                    Toast.makeText(
                        this,
                        "Error exportando evidencias CSV: ${err.message}",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            }
        }.start()
    }

    private fun runMultipairWalkForwardEval() {
        val evalTf = selectedEvalTf
        runOnUiThread {
            evalAllBtn.isEnabled = false
            multipairEvalText.text = "Comparando BTC, ETH y SOL ($evalTf · 500 velas c/u)..."
        }
        Thread {
            try {
                val mod = ensurePython().getModule("ti_engine")
                val dbDir = dbDirPath()
                val res = JSONObject(mod.callAttr("run_multipair_walk_forward_suite", dbDir, evalTf).toString())
                val ev = JSONObject(mod.callAttr("get_evidence_summary", dbDir).toString())
                val aud = JSONObject(mod.callAttr("get_audit_log_summary", dbDir, 12).toString())
                val lines = StringBuilder()
                val feeTag = if (res.optString("feeProfile") == "standard") "Estándar" else "BNB"
                val rtCost = res.optDouble("roundTripCostPct", 0.25)
                lines.append("COMPARATIVA OOS 3 PARES ($evalTf · $feeTag $rtCost% ida/vuelta · Holdout bloqueado)\n")
                lines.append("Disponibles: ${res.optInt("availableCount")}/${res.optInt("totalPairs")} · Aprobadas: ${res.optInt("approvedCount")}/3 · Decisión: ${res.optString("decision")}\n")
                val pairs = res.optJSONArray("pairs")
                if (pairs != null) {
                    for (i in 0 until pairs.length()) {
                        val p = pairs.getJSONObject(i)
                        if (!p.optBoolean("available")) {
                            lines.append("${i + 1}. ${p.optString("pair")}: ERROR (${p.optString("error")})\n")
                        } else {
                            val flipNote = if (p.optBoolean("oosFlippedByFees", false)) " · ⚠ COMISIONES" else ""
                            val trapCount = p.optInt("oosFeeTrapTrades", 0)
                            val trapSuffix = if (trapCount > 0) " · ⚠ $trapCount trampa(s)" else ""
                            lines.append(
                                "${i + 1}. ${p.optString("pair")} · ${p.optString("bestStrategyId")} · ${p.optString("verdict")}$flipNote\n" +
                                    "   OOS neto ${p.optDouble("oosNetPct")}% (bruto ${p.optDouble("oosGrossPct")}% · costes ${p.optDouble("oosTotalCostPct")}%$trapSuffix)\n" +
                                    "   BH ${p.optDouble("oosBuyHoldPct")}% · α ${p.optDouble("oosAlphaPct")}% · PF ${p.optDouble("oosProfitFactor")} · DD ${p.optDouble("oosDrawdownPct")}%\n"
                            )
                        }
                    }
                }
                val textOut = lines.toString().trim()
                lastMultipairEvalReport = textOut
                runOnUiThread {
                    evalAllBtn.isEnabled = true
                    multipairEvalText.text = textOut
                    renderEvidenceSummary(ev)
                    renderAuditSummary(aud)
                }
            } catch (err: Exception) {
                val msg = "Error comparando 3 pares: ${err.message}"
                lastMultipairEvalReport = msg
                runOnUiThread {
                    evalAllBtn.isEnabled = true
                    multipairEvalText.text = msg
                }
            }
        }.start()
    }

    private fun selectAlertDirection(dir: String) {
        selectedAlertDir = if (dir == "below") "below" else "above"
        refreshAlertDirButtons()
    }

    private fun refreshAlertDirButtons() {
        val aboveActive = selectedAlertDir == "above"
        alertAboveBtn.setTextColor(if (aboveActive) Color.WHITE else Color.parseColor("#334155"))
        alertAboveBtn.background = GradientDrawable().apply {
            setColor(Color.parseColor(if (aboveActive) "#059669" else "#E2E8F0"))
            cornerRadius = dp(8f).toFloat()
        }
        alertBelowBtn.setTextColor(if (!aboveActive) Color.WHITE else Color.parseColor("#334155"))
        alertBelowBtn.background = GradientDrawable().apply {
            setColor(Color.parseColor(if (!aboveActive) "#DC2626" else "#E2E8F0"))
            cornerRadius = dp(8f).toFloat()
        }
    }

    private fun loadStoredAlertsJson(): String {
        val prefs = getSharedPreferences("ti_alerts", Context.MODE_PRIVATE)
        return prefs.getString("alerts_json", "[]") ?: "[]"
    }

    private fun saveStoredAlertsJson(jsonStr: String) {
        getSharedPreferences("ti_alerts", Context.MODE_PRIVATE)
            .edit()
            .putString("alerts_json", jsonStr)
            .apply()
    }

    private fun addPriceAlert() {
        val raw = alertPriceInput.text.toString().trim().replace(",", ".")
        val target = raw.toDoubleOrNull()
        if (target == null || target <= 0.0) {
            Toast.makeText(this, "Ingresa un precio objetivo positivo.", Toast.LENGTH_SHORT).show()
            return
        }
        val candidates = JSONArray().apply {
            put(JSONObject().apply {
                put("pair", selectedPair)
                put("direction", selectedAlertDir)
                put("target", target)
            })
        }
        val sym = if (selectedAlertDir == "above") "≥" else "≤"
        appendAlertsWithPython(
            candidates,
            clearInput = true,
            successMsg = "Alerta local creada: $selectedPair $sym $target",
        )
    }

    private fun addAlertsFromRiskPlan() {
        val tfMap = lastChartsByPairTf[selectedPair]
        val chartObj = tfMap?.optJSONObject(selectedChartTf) ?: tfMap?.optJSONObject("15m")
        val rp = chartObj?.optJSONObject("riskPlan")
        if (rp == null || !rp.optBoolean("available")) {
            Toast.makeText(this, "Analiza primero $selectedPair para cargar SL y TP2.", Toast.LENGTH_SHORT).show()
            return
        }
        val sl = rp.optDouble("stopPrice", 0.0)
        val tp2 = rp.optDouble("tp2Price", 0.0)
        val candidates = JSONArray()
        if (sl > 0.0) {
            candidates.put(JSONObject().apply {
                put("pair", selectedPair)
                put("direction", "below")
                put("target", sl)
            })
        }
        if (tp2 > 0.0) {
            candidates.put(JSONObject().apply {
                put("pair", selectedPair)
                put("direction", "above")
                put("target", tp2)
            })
        }
        if (candidates.length() == 0) {
            Toast.makeText(this, "No hay niveles SL/TP2 válidos disponibles.", Toast.LENGTH_SHORT).show()
            return
        }
        appendAlertsWithPython(
            candidates,
            clearInput = false,
            successMsg = "Alertas SL/TP2 cargadas para $selectedPair ($selectedChartTf).",
        )
    }

    private fun appendAlertsWithPython(
        candidates: JSONArray,
        clearInput: Boolean,
        successMsg: String,
    ) {
        val existing = loadStoredAlertsJson()
        val candStr = candidates.toString()
        Thread {
            try {
                val res = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("dedupe_append_price_alerts", existing, candStr)
                        .toString()
                )
                val updated = res.optJSONArray("alerts") ?: JSONArray()
                saveStoredAlertsJson(updated.toString())
                val added = res.optInt("addedCount", 0)
                val dups = res.optInt("skippedDuplicates", 0)
                val cap = res.optInt("skippedCap", 0)
                runOnUiThread {
                    if (clearInput && added > 0) alertPriceInput.setText("")
                    renderStoredAlerts()
                    if (added > 0) {
                        evaluateStoredAlerts(showFeedback = false)
                        val note = if (dups > 0) " ($dups duplicada/s omitida/s)" else ""
                        Toast.makeText(this, "$successMsg$note", Toast.LENGTH_LONG).show()
                    } else if (cap > 0) {
                        Toast.makeText(this, "Tope alcanzado: máximo ${res.optInt("maxActive", 20)} alertas activas.", Toast.LENGTH_LONG).show()
                    } else if (dups > 0) {
                        Toast.makeText(this, "Esas alertas ya están activas en $selectedPair.", Toast.LENGTH_SHORT).show()
                    } else {
                        Toast.makeText(this, "No se añadieron alertas válidas.", Toast.LENGTH_SHORT).show()
                    }
                }
            } catch (err: Exception) {
                runOnUiThread {
                    Toast.makeText(this, "Error guardando alerta: ${err.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }.start()
    }

    private fun clearTriggeredAlerts() {
        val arr = try {
            JSONArray(loadStoredAlertsJson())
        } catch (_: Exception) {
            JSONArray()
        }
        val kept = JSONArray()
        var removed = 0
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            if (obj.optBoolean("triggered", false)) {
                removed++
            } else {
                kept.put(obj)
            }
        }
        saveStoredAlertsJson(kept.toString())
        renderStoredAlerts()
        Toast.makeText(this, "Alertas disparadas eliminadas: $removed", Toast.LENGTH_SHORT).show()
    }

    private fun confirmClearAllAlerts() {
        AlertDialog.Builder(this)
            .setTitle("Borrar todas las alertas")
            .setMessage("Se eliminarán todas las alertas locales de precio guardadas en este dispositivo.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Borrar") { _, _ ->
                saveStoredAlertsJson("[]")
                renderStoredAlerts()
            }
            .show()
    }

    private fun syncChartAlerts() {
        val arr = try {
            JSONArray(loadStoredAlertsJson())
        } catch (_: Exception) {
            JSONArray()
        }
        val lines = mutableListOf<Pair<String, Double>>()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            if (!o.optBoolean("triggered", false) && o.optString("pair") == selectedPair) {
                val dir = o.optString("direction", "above")
                val target = o.optDouble("target", 0.0)
                if (target > 0.0) lines.add(dir to target)
            }
        }
        candleChart.setAlertLines(lines)
    }

    private fun refreshPairJournal() {
        val pair = selectedPair
        Thread {
            try {
                val pj = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("get_paper_pair_journal", dbDirPath(), pair)
                        .toString()
                )
                val msg = if (!pj.optBoolean("hasAccount")) {
                    "DIARIO $pair · Sin cartera PAPER creada."
                } else {
                    val fills = pj.optInt("fillsCount")
                    if (fills == 0) {
                        "DIARIO $pair · Sin operaciones registradas aún."
                    } else {
                        val openStr = if (pj.optBoolean("hasOpenPosition")) {
                            "Abierta ${pj.optDouble("openQuantity")} @ ${pj.optDouble("openAvgEntry")}"
                        } else {
                            "Sin posición abierta"
                        }
                        val grossLine = if (!pj.isNull("grossRealizedPnl")) {
                            " · Bruto: ${pj.optDouble("grossRealizedPnl")} USDT"
                        } else {
                            ""
                        }
                        val feeFlipLine = if (pj.optBoolean("flippedByFees", false)) {
                            "\n⚠ TRAMPA DE COMISIÓN: bruto positivo pero neto negativo tras costes."
                        } else {
                            ""
                        }
                        "DIARIO $pair · $openStr\n" +
                            "Fills: $fills (${pj.optInt("buyCount")}C/${pj.optInt("sellCount")}V) · Cerradas: ${pj.optInt("closedTrades")} · Acierto: ${pj.optDouble("winRatePct")}%\n" +
                            "PnL neto: ${pj.optDouble("realizedPnl")} USDT$grossLine (mejor ${pj.optDouble("bestTradePnl")} / peor ${pj.optDouble("worstTradePnl")})\n" +
                            "Costes: ${pj.optDouble("totalCosts")} USDT (com. ${pj.optDouble("totalFees")} + desliz. ${pj.optDouble("totalSlippage")} · ${pj.optDouble("effectiveCostPct")}%/lado)$feeFlipLine"
                    }
                }
                runOnUiThread { pairJournalText.text = msg }
            } catch (_: Exception) {
                // Silencioso para no interrumpir la UI principal
            }
        }.start()
    }

    private fun renderStoredAlerts() {
        val arr = try {
            JSONArray(loadStoredAlertsJson())
        } catch (_: Exception) {
            JSONArray()
        }
        if (arr.length() == 0) {
            val msg = "ALERTAS LOCALES (PAPER · solo informativas)\nSin alertas guardadas. Elige par, dirección y precio."
            lastAlertsReport = msg
            alertsText.text = msg
            syncChartAlerts()
            return
        }
        var active = 0
        var fired = 0
        val lines = StringBuilder()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val pair = o.optString("pair")
            val sym = if (o.optString("direction") == "below") "≤" else "≥"
            val target = o.optDouble("target", 0.0)
            if (o.optBoolean("triggered", false)) {
                fired++
                lines.append("• [DISPARADA] $pair $sym $target (a ${o.optDouble("triggeredPrice", 0.0)})\n")
            } else {
                active++
                lines.append("• [ACTIVA] $pair $sym $target\n")
            }
        }
        val header = "ALERTAS LOCALES (activas: $active · disparadas: $fired · sin órdenes)\n"
        val out = (header + lines.toString()).trim()
        lastAlertsReport = out
        alertsText.text = out
        syncChartAlerts()
    }

    private fun evaluateStoredAlerts(showFeedback: Boolean) {
        val alertsJson = loadStoredAlertsJson()
        val pricesObj = JSONObject()
        lastLivePrices.forEach { (k, v) -> pricesObj.put(k, v) }
        if (pricesObj.length() == 0) {
            if (showFeedback) {
                Toast.makeText(this, "Actualiza precios (Analizar o Escanear) antes de evaluar.", Toast.LENGTH_SHORT).show()
            }
            return
        }
        Thread {
            try {
                val res = JSONObject(
                    ensurePython().getModule("ti_engine")
                        .callAttr("evaluate_price_alerts", alertsJson, pricesObj.toString())
                        .toString()
                )
                val updatedArr = res.optJSONArray("alerts") ?: JSONArray()
                saveStoredAlertsJson(updatedArr.toString())
                val newly = res.optJSONArray("newlyTriggered") ?: JSONArray()
                runOnUiThread {
                    renderStoredAlerts()
                    if (newly.length() > 0) {
                        val first = newly.getJSONObject(0)
                        val sym = if (first.optString("direction") == "below") "≤" else "≥"
                        Toast.makeText(
                            this,
                            "¡Alerta alcanzada! ${first.optString("pair")} $sym ${first.optDouble("target")} (${newly.length()} nueva/s)",
                            Toast.LENGTH_LONG,
                        ).show()
                    } else if (showFeedback) {
                        Toast.makeText(
                            this,
                            "Alertas evaluadas: ${res.optInt("activeCount")} activa/s, sin disparos nuevos.",
                            Toast.LENGTH_SHORT,
                        ).show()
                    }
                }
            } catch (err: Exception) {
                if (showFeedback) {
                    runOnUiThread {
                        Toast.makeText(this, "Error evaluando alertas: ${err.message}", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }.start()
    }
}
