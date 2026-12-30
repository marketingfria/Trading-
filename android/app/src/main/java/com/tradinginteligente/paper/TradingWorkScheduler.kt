package com.tradinginteligente.paper

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import java.io.File
import java.util.concurrent.TimeUnit

class DiagnosticWorker(
    appContext: Context,
    params: WorkerParameters,
) : Worker(appContext, params) {
    override fun doWork(): Result {
        return try {
            if (!Python.isStarted()) {
                Python.start(AndroidPlatform(applicationContext))
            }
            val dbDir = File(applicationContext.filesDir, "sqlite").absolutePath
            val jobId = inputData.getString(KEY_JOB_ID) ?: "job-lightweight-check"
            val kind = inputData.getString(KEY_KIND) ?: "lightweight_check"
            val pair = inputData.getString(KEY_PAIR) ?: "BTC/USDT"
            val prefs = applicationContext.getSharedPreferences("ti_prefs", Context.MODE_PRIVATE)
            val savedFee = if (prefs.getString("feeProfile", "bnb") == "standard") "standard" else "bnb"
            val mod = Python.getInstance().getModule("ti_engine")
            mod.callAttr("set_fee_profile", savedFee)
            mod.callAttr("run_scheduled_job", dbDir, jobId, kind, pair, "workmanager")
            Result.success()
        } catch (_: Exception) {
            if (runAttemptCount >= 3) Result.failure() else Result.retry()
        }
    }

    companion object {
        const val KEY_JOB_ID = "job_id"
        const val KEY_KIND = "kind"
        const val KEY_PAIR = "pair"
    }
}

object TradingWorkScheduler {
    const val LIGHTWEIGHT_WORK_NAME = "com.tradinginteligente.paper.LIGHTWEIGHT_CHECK"
    const val FULL_ANALYSIS_WORK_NAME = "com.tradinginteligente.paper.FULL_ANALYSIS"

    fun scheduleDefaults(context: Context) {
        val wm = WorkManager.getInstance(context)

        val lightConstraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.NOT_REQUIRED)
            .setRequiresBatteryNotLow(true)
            .build()

        val lightRequest = PeriodicWorkRequestBuilder<DiagnosticWorker>(15, TimeUnit.MINUTES)
            .setConstraints(lightConstraints)
            .setInputData(
                workDataOf(
                    DiagnosticWorker.KEY_JOB_ID to "job-lightweight-check",
                    DiagnosticWorker.KEY_KIND to "lightweight_check",
                    DiagnosticWorker.KEY_PAIR to "BTC/USDT",
                )
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES)
            .build()

        wm.enqueueUniquePeriodicWork(
            LIGHTWEIGHT_WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            lightRequest,
        )

        val fullConstraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(true)
            .build()

        val fullRequest = PeriodicWorkRequestBuilder<DiagnosticWorker>(60, TimeUnit.MINUTES)
            .setConstraints(fullConstraints)
            .setInputData(
                workDataOf(
                    DiagnosticWorker.KEY_JOB_ID to "job-full-analysis",
                    DiagnosticWorker.KEY_KIND to "full_analysis",
                    DiagnosticWorker.KEY_PAIR to "BTC/USDT",
                )
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES)
            .build()

        wm.enqueueUniquePeriodicWork(
            FULL_ANALYSIS_WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            fullRequest,
        )
    }
}
