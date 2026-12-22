import fs from 'node:fs';
import path from 'node:path';
import { Router, Request, Response } from 'express';
import { dbManager } from './protection/dbManager';
import { BackupService } from './protection/backupService';
import {
  fetchPublicMarketSnapshot,
  fetchPublicTimeframeSeries,
  parseTimeframe,
  parseTradingPair,
} from './market/publicFeed';
import { PaperService } from './paper/paperService';
import { EvidenceService } from './evidence/evidenceService';
import { AutomationService } from './automation/automationService';
import {
  AGENT_REGISTRY,
  evaluateReleaseReadiness,
  type EvaluationSplit,
  type JobTriggerSource,
  type StrategyStatus,
} from '../src/domain';

export const apiRouter = Router();
const backupService = new BackupService(dbManager);
const paperService = new PaperService(dbManager);
const evidenceService = new EvidenceService(dbManager);
const automationService = new AutomationService(dbManager, evidenceService);

const VALID_TRIGGERS: readonly JobTriggerSource[] = ['manual', 'reopen_recovery', 'scheduler'];

const VALID_SPLITS: readonly EvaluationSplit[] = ['in_sample', 'out_of_sample', 'holdout'];
const VALID_STRATEGY_STATUSES: readonly StrategyStatus[] = [
  'draft',
  'testing',
  'approved',
  'disabled',
  'rejected',
];

function sanitizeFileName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : 'backup.tibak';
  return s.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'backup.tibak';
}

function decodeBase64Bundle(raw: unknown): Buffer {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error('No se recibió el contenido del archivo de respaldo.');
  }
  if (raw.length > 44 * 1024 * 1024) {
    throw new Error('El archivo supera el límite permitido (32 MB).');
  }
  return Buffer.from(raw, 'base64');
}

apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({
    ok: !dbManager.isWritesBlocked(),
    state: dbManager.getState(),
    mode: 'PAPER',
    timestamp: new Date().toISOString(),
  });
});

apiRouter.get('/system/status', (_req: Request, res: Response) => {
  try {
    res.json(dbManager.getStatusSnapshot());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Error leyendo el estado del sistema.' });
  }
});

apiRouter.post('/system/diagnostics', (_req: Request, res: Response) => {
  try {
    const snap = dbManager.runDiagnostics();
    res.json(snap);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'No se pudo ejecutar el diagnóstico.' });
  }
});

apiRouter.get('/system/audit', (req: Request, res: Response) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : 'todos';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 80;
    const events = dbManager.getAuditEvents(category, Number.isFinite(limit) ? limit : 80);
    res.json({ events });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Error leyendo auditoría.' });
  }
});

apiRouter.post('/system/backups/export', (req: Request, res: Response) => {
  try {
    const password = typeof req.body?.password === 'string' ? req.body.password : undefined;
    if (password !== undefined && password.trim().length > 0 && password.trim().length < 8) {
      res.status(400).json({
        error: 'La contraseña de cifrado debe tener al menos 8 caracteres.',
      });
      return;
    }

    const exported = backupService.exportBackup(password);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
    res.setHeader('X-Backup-Encrypted', exported.encrypted ? '1' : '0');
    res.setHeader('X-Backup-Filename', exported.fileName);
    res.send(exported.buffer);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo crear el respaldo.' });
  }
});

apiRouter.post('/system/backups/verify', (req: Request, res: Response) => {
  try {
    const raw = decodeBase64Bundle(req.body?.fileBase64);
    const password = typeof req.body?.password === 'string' ? req.body.password : undefined;
    const fileName = sanitizeFileName(req.body?.fileName);
    const result = backupService.verifyBackup(raw, password, fileName);
    res.status(result.valid ? 200 : 400).json(result);
  } catch (err) {
    res.status(400).json({
      valid: false,
      encrypted: false,
      requiresPassword: false,
      manifest: null,
      sqliteChecks: {},
      error: (err as Error).message || 'No se pudo verificar la copia.',
    });
  }
});

apiRouter.post('/system/backups/restore', (req: Request, res: Response) => {
  try {
    const raw = decodeBase64Bundle(req.body?.fileBase64);
    const password = typeof req.body?.password === 'string' ? req.body.password : undefined;
    const fileName = sanitizeFileName(req.body?.fileName);
    const result = backupService.restoreBackup(raw, password, fileName);
    res.status(result.restored ? 200 : 400).json(result);
  } catch (err) {
    res.status(400).json({
      restored: false,
      rolledBack: false,
      manifest: null,
      status: null,
      error: (err as Error).message || 'Error al restaurar la copia.',
    });
  }
});

// ---- Fase 3: Motor de mercado público (solo lectura, sin claves privadas) ----
apiRouter.get('/market/snapshot', async (req: Request, res: Response) => {
  const pair = parseTradingPair(req.query.pair ?? 'BTC/USDT');
  if (!pair) {
    res.status(400).json({ error: 'Par no permitido. Usa BTC/USDT, ETH/USDT o SOL/USDT.' });
    return;
  }
  try {
    const snapshot = await fetchPublicMarketSnapshot(pair);
    res.status(snapshot.available ? 200 : 503).json(snapshot);
  } catch (err) {
    res.status(502).json({
      error: (err as Error).message || 'No se pudo consultar el motor de mercado público.',
    });
  }
});

apiRouter.get('/market/series', async (req: Request, res: Response) => {
  const pair = parseTradingPair(req.query.pair ?? 'BTC/USDT');
  const timeframe = parseTimeframe(req.query.timeframe ?? '15m');
  if (!pair || !timeframe) {
    res.status(400).json({ error: 'Par o temporalidad no permitidos.' });
    return;
  }
  try {
    const result = await fetchPublicTimeframeSeries(pair, timeframe);
    res.status(result.error ? 503 : 200).json(result);
  } catch (err) {
    res.status(502).json({
      error: (err as Error).message || 'No se pudo consultar la serie de velas.',
    });
  }
});

// ---- Fase 5: Cartera virtual PAPER (paper.db v2) ----
apiRouter.get('/paper/state', (_req: Request, res: Response) => {
  try {
    res.json(paperService.getState());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Error leyendo cartera PAPER.' });
  }
});

apiRouter.post('/paper/accounts', (req: Request, res: Response) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name : 'Cartera PAPER Principal';
    const initialBalance = Number(req.body?.initialBalance);
    res.status(201).json(paperService.createAccount(name, initialBalance));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo crear la cartera PAPER.' });
  }
});

apiRouter.post('/paper/deposit', (req: Request, res: Response) => {
  try {
    const amount = Number(req.body?.amount);
    res.json(paperService.addVirtualDeposit(amount));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo registrar el depósito virtual.' });
  }
});

apiRouter.post('/paper/intents', (req: Request, res: Response) => {
  try {
    const pair = parseTradingPair(req.body?.pair);
    const side = req.body?.side === 'buy' || req.body?.side === 'sell' ? req.body.side : null;
    const requestedNotional = Number(req.body?.requestedNotional);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    if (!pair || !side) {
      res.status(400).json({ error: 'Par o dirección (buy/sell) inválidos.' });
      return;
    }
    res.status(201).json(paperService.createIntent(pair, side, requestedNotional, reason));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo registrar la intención.' });
  }
});

apiRouter.post('/paper/intents/:id/order', async (req: Request, res: Response) => {
  try {
    const intentId = String(req.params.id || '').trim();
    const rawPrice = req.body?.refPrice !== undefined ? Number(req.body.refPrice) : undefined;
    let refPrice = rawPrice && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : 0;

    if (refPrice <= 0) {
      const pair = parseTradingPair(req.body?.pair);
      if (!pair) {
        res.status(400).json({ error: 'Indica un precio de referencia válido o un par permitido.' });
        return;
      }
      const live = await fetchPublicTimeframeSeries(pair, '1m', 30);
      const last = live.series.candles[live.series.candles.length - 1];
      if (!last) {
        res.status(503).json({ error: 'No hay precio de cierre reciente disponible para crear la orden.' });
        return;
      }
      refPrice = last.close;
    }

    res.status(201).json(paperService.promoteIntentToOrder(intentId, refPrice));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo convertir la intención en orden.' });
  }
});

apiRouter.post('/paper/orders/:id/cancel', (req: Request, res: Response) => {
  try {
    const orderId = String(req.params.id || '').trim();
    res.json(paperService.cancelPendingOrder(orderId));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo cancelar la orden.' });
  }
});

apiRouter.post('/paper/orders/:id/fill', async (req: Request, res: Response) => {
  try {
    const orderId = String(req.params.id || '').trim();
    const rawPrice = req.body?.refPrice !== undefined ? Number(req.body.refPrice) : undefined;
    let execPrice = rawPrice && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : undefined;

    if (!execPrice) {
      const pair = parseTradingPair(req.body?.pair);
      if (pair) {
        const live = await fetchPublicTimeframeSeries(pair, '1m', 30);
        const last = live.series.candles[live.series.candles.length - 1];
        if (last) execPrice = last.close;
      }
    }

    res.json(paperService.fillPendingOrder(orderId, execPrice));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo ejecutar el fill simulado.' });
  }
});

// ---- Fase 5: Estrategias y protección Holdout (evidence.db v2) ----
apiRouter.get('/strategies', (_req: Request, res: Response) => {
  try {
    res.json(evidenceService.listStrategies());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Error leyendo estrategias.' });
  }
});

apiRouter.post('/strategies/:id/evaluate', async (req: Request, res: Response) => {
  try {
    const strategyId = String(req.params.id || '').trim();
    const pair = parseTradingPair(req.body?.pair ?? 'BTC/USDT');
    const timeframe = parseTimeframe(req.body?.timeframe ?? '1h');
    if (!pair || !timeframe) {
      res.status(400).json({ error: 'Par o temporalidad inválidos para evaluación histórica.' });
      return;
    }

    const live = await fetchPublicTimeframeSeries(pair, timeframe, 240);
    if (live.error || live.series.candles.length < 90) {
      res.status(503).json({
        error: live.error || 'Velas cerradas insuficientes para particionar in_sample / out_of_sample / holdout.',
      });
      return;
    }

    res.json(evidenceService.recordBacktestEvaluation(strategyId, live.series.candles));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo evaluar la estrategia.' });
  }
});

apiRouter.post('/strategies/:id/mutate-params', (req: Request, res: Response) => {
  try {
    const strategyId = String(req.params.id || '').trim();
    const split = req.body?.readingSplit as EvaluationSplit;
    if (!VALID_SPLITS.includes(split)) {
      res.status(400).json({ error: 'Partición inválida. Usa in_sample, out_of_sample o holdout.' });
      return;
    }
    const note = typeof req.body?.note === 'string' ? req.body.note : 'Intento de ajuste de parámetros.';
    const result = evidenceService.attemptParameterMutation(strategyId, split, note);
    res.status(result.allowed ? 200 : 403).json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo validar el ajuste.' });
  }
});

apiRouter.post('/strategies/:id/status', (req: Request, res: Response) => {
  try {
    const strategyId = String(req.params.id || '').trim();
    const status = req.body?.status as StrategyStatus;
    if (!VALID_STRATEGY_STATUSES.includes(status)) {
      res.status(400).json({ error: 'Estado de estrategia inválido.' });
      return;
    }
    res.json(evidenceService.updateStrategyStatus(strategyId, status));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo actualizar el estado de la estrategia.' });
  }
});

// ---- Fase 6: Automatización (modelo WorkManager / recuperación al abrir) ----
apiRouter.get('/automation/state', (_req: Request, res: Response) => {
  try {
    res.json(automationService.getState());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Error leyendo automatización.' });
  }
});

apiRouter.post('/automation/reconcile', (_req: Request, res: Response) => {
  try {
    res.json(automationService.reconcileOnOpen());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'No se pudo reconciliar el estado al abrir.' });
  }
});

apiRouter.patch('/automation/jobs/:id', (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.id || '').trim();
    const state = automationService.updateJob(jobId, {
      intervalMinutes: req.body?.intervalMinutes,
      pair: req.body?.pair,
      enabled: req.body?.enabled,
    });
    res.json(state);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo actualizar la tarea.' });
  }
});

apiRouter.post('/automation/jobs/:id/run', async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.id || '').trim();
    const rawTrigger = req.body?.triggerSource as JobTriggerSource | undefined;
    const trigger: JobTriggerSource =
      rawTrigger && VALID_TRIGGERS.includes(rawTrigger) ? rawTrigger : 'manual';
    const result = await automationService.runJob(jobId, trigger);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo ejecutar la tarea.' });
  }
});

// ---- Fase 7: Verificación Release v1.0.0 y manifiesto Android ----
function buildLiveReleaseReport() {
  const status = dbManager.getStatusSnapshot();
  const strategies = evidenceService.listStrategies().items;
  const holdoutLockedCount = strategies.filter((s) => s.strategy.holdoutLocked).length;
  const verifiedBackupCount = status.backupHistory.filter((b) => b.verified && b.status === 'ok').length;
  const root = process.cwd();

  return evaluateReleaseReadiness({
    appId: status.appId,
    appVersion: status.appVersion,
    mode: status.mode,
    writesBlocked: status.writesBlocked,
    databases: status.databases.map((d) => ({
      name: d.name,
      integrityOk: d.integrityOk,
      foreignKeysOk: d.foreignKeysOk,
      schemaVersion: d.schemaVersion,
      expectedVersion: d.expectedVersion,
    })),
    holdoutLockedCount,
    totalStrategies: strategies.length,
    agentsCount: AGENT_REGISTRY.length,
    agentsWithRealOrderPermission: AGENT_REGISTRY.filter((a) => a.canExecuteRealOrders).length,
    agentsRequiringRemoteServer: AGENT_REGISTRY.filter((a) => a.requiresRemoteServer).length,
    verifiedBackupCount,
    pwaManifestPresent: fs.existsSync(path.join(root, 'public', 'manifest.webmanifest')),
    serviceWorkerPresent: fs.existsSync(path.join(root, 'public', 'sw.js')),
    androidManifestSpecPresent: fs.existsSync(path.join(root, 'android-scaffold', 'release-manifest.json')),
    androidGuidePresent: fs.existsSync(path.join(root, 'docs', 'ANDROID_RELEASE_GUIDE.md')),
  });
}

apiRouter.get('/system/release-readiness', (_req: Request, res: Response) => {
  try {
    res.json(buildLiveReleaseReport());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Error evaluando preparación Release.' });
  }
});

apiRouter.post('/system/release-readiness/check', (_req: Request, res: Response) => {
  try {
    const report = buildLiveReleaseReport();
    dbManager.recordAudit(
      'seguridad',
      report.status === 'ready_for_android_build' ? 'info' : 'warning',
      `Verificación Release v${report.version}: ${report.status === 'ready_for_android_build' ? 'lista para build Android' : 'bloqueada'}`,
      `${report.passedCount}/${report.totalCount} controles superados · ${report.blockingFailures} bloqueador(es) · ${report.recommendedWarnings} aviso(s).`
    );
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Error registrando verificación Release.' });
  }
});

apiRouter.get('/system/release-manifest', (_req: Request, res: Response) => {
  try {
    const manifestPath = path.join(process.cwd(), 'android-scaffold', 'release-manifest.json');
    if (!fs.existsSync(manifestPath)) {
      res.status(404).json({ error: 'No se encontró android-scaffold/release-manifest.json.' });
      return;
    }
    const content = fs.readFileSync(manifestPath, 'utf8');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="release-manifest-1.0.0.json"');
    res.send(content);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'No se pudo leer el manifiesto Release.' });
  }
});
