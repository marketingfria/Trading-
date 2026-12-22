import { Router, Request, Response } from 'express';
import { dbManager } from './protection/dbManager';
import { BackupService } from './protection/backupService';

export const apiRouter = Router();
const backupService = new BackupService(dbManager);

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
