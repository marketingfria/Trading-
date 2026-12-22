import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BackupRestoreResult,
  BackupVerifyResult,
  DatabaseName,
} from '../../src/types/system';
import {
  createBackupBundle,
  decryptAndValidateBackup,
  parseEnvelopeHeader,
} from './backupCrypto';
import {
  DB_META,
  DB_ORDER,
  DbManager,
  getExpectedSchemaVersion,
} from './dbManager';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDirSafe(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup issues
  }
}

export class BackupService {
  constructor(private readonly dbManager: DbManager) {}

  public exportBackup(password?: string): {
    buffer: Buffer;
    fileName: string;
    encrypted: boolean;
    sizeBytes: number;
  } {
    const buffers = this.dbManager.readDatabaseBuffers();
    const versions = this.dbManager.getSchemaVersions();
    const { buffer, fileName, manifest } = createBackupBundle(buffers, versions, password);

    if (!this.dbManager.isWritesBlocked()) {
      this.dbManager.recordBackupEvent({
        action: 'export',
        fileName,
        encrypted: manifest.encrypted,
        sizeBytes: buffer.length,
        verified: true,
        status: 'ok',
        detail: `Copia creada (${DB_ORDER.length} bases SQLite).`,
      });
      this.dbManager.recordAudit(
        'backup',
        'info',
        manifest.encrypted ? 'Respaldo cifrado exportado' : 'Respaldo sin cifrar exportado',
        `${fileName} · ${(buffer.length / 1024).toFixed(1)} KB.`
      );
    }

    return {
      buffer,
      fileName,
      encrypted: manifest.encrypted,
      sizeBytes: buffer.length,
    };
  }

  /**
   * Non-destructive verification (Steps 1–6 of Section 7):
   * Reads header, decrypts/authenticates if encrypted, stages copies in temp dir,
   * and executes real SQLite PRAGMA integrity_check + schema version check.
   */
  public verifyBackup(raw: Buffer, password?: string, fileName = 'backup.tibak'): BackupVerifyResult {
    let headerEncrypted = false;
    try {
      const { header } = parseEnvelopeHeader(raw);
      headerEncrypted = header.encrypted;
    } catch (err) {
      return {
        valid: false,
        encrypted: false,
        requiresPassword: false,
        manifest: null,
        sqliteChecks: {},
        error: (err as Error).message,
      };
    }

    if (headerEncrypted && (!password || password.length === 0)) {
      return {
        valid: false,
        encrypted: true,
        requiresPassword: true,
        manifest: null,
        sqliteChecks: {},
        error: 'Esta copia está cifrada. Introduce la contraseña para verificarla.',
      };
    }

    let decrypted;
    try {
      decrypted = decryptAndValidateBackup(raw, password);
    } catch (err) {
      const code = (err as Error & { code?: string }).code;
      if (!this.dbManager.isWritesBlocked()) {
        this.dbManager.recordBackupEvent({
          action: 'verify',
          fileName,
          encrypted: headerEncrypted,
          sizeBytes: raw.length,
          verified: false,
          status: 'rejected',
          detail: (err as Error).message,
        });
      }
      return {
        valid: false,
        encrypted: headerEncrypted,
        requiresPassword: code === 'PASSWORD_REQUIRED',
        manifest: null,
        sqliteChecks: {},
        error: (err as Error).message,
      };
    }

    // Stage SQLite files in temp directory and run real PRAGMA integrity_check
    const stagingDir = makeTempDir('ti-verify-');
    const sqliteChecks: BackupVerifyResult['sqliteChecks'] = {};
    try {
      let allOk = true;
      let firstError: string | null = null;

      for (const name of DB_ORDER) {
        const tmpFile = path.join(stagingDir, DB_META[name].fileName);
        fs.writeFileSync(tmpFile, decrypted.databases[name]);
        let testDb: DatabaseSync | null = null;
        try {
          testDb = new DatabaseSync(tmpFile, { readOnly: true });
          const check = testDb.prepare('PRAGMA integrity_check').get() as
            | { integrity_check?: string }
            | undefined;
          const uv = testDb.prepare('PRAGMA user_version').get() as
            | { user_version?: number }
            | undefined;
          const schemaVersion = uv?.user_version ?? 0;
          const expected = getExpectedSchemaVersion(name);
          const detail = check?.integrity_check ?? 'unknown';
          const ok = detail === 'ok' && schemaVersion >= 1 && schemaVersion <= expected;

          sqliteChecks[name] = {
            ok,
            detail:
              schemaVersion > expected
                ? `Versión de esquema (${schemaVersion}) superior a la soportada (${expected}).`
                : detail,
            schemaVersion,
          };

          if (!ok) {
            allOk = false;
            firstError = `${DB_META[name].fileName}: ${sqliteChecks[name]!.detail}`;
          }
        } catch (err) {
          allOk = false;
          sqliteChecks[name] = {
            ok: false,
            detail: (err as Error).message,
            schemaVersion: 0,
          };
          firstError = `${DB_META[name].fileName}: ${(err as Error).message}`;
        } finally {
          try {
            testDb?.close();
          } catch {
            // ignore
          }
        }
      }

      if (!this.dbManager.isWritesBlocked()) {
        this.dbManager.recordBackupEvent({
          action: 'verify',
          fileName,
          encrypted: decrypted.manifest.encrypted,
          sizeBytes: raw.length,
          verified: allOk,
          status: allOk ? 'ok' : 'rejected',
          detail: allOk ? 'Copia verificada sin modificar datos activos.' : firstError,
        });
      }

      return {
        valid: allOk,
        encrypted: decrypted.manifest.encrypted,
        requiresPassword: false,
        manifest: decrypted.manifest,
        sqliteChecks,
        error: firstError,
      };
    } finally {
      removeDirSafe(stagingDir);
    }
  }

  /**
   * Full 10-step safe atomic restore with automatic rollback on failure.
   */
  public restoreBackup(
    raw: Buffer,
    password?: string,
    fileName = 'backup.tibak'
  ): BackupRestoreResult {
    // Steps 1–6: Verify strictly BEFORE touching live DBs
    const verification = this.verifyBackup(raw, password, fileName);
    if (!verification.valid || !verification.manifest) {
      return {
        restored: false,
        rolledBack: false,
        manifest: null,
        status: null,
        error: verification.error || 'La copia no superó la verificación previa.',
      };
    }

    const decrypted = decryptAndValidateBackup(raw, password);

    // Step 7: Snapshot current live DB files for rollback
    const rollbackDir = makeTempDir('ti-rollback-');
    const savedRollbacks = new Map<DatabaseName, string>();
    for (const name of DB_ORDER) {
      const livePath = this.dbManager.getDbPath(name);
      if (fs.existsSync(livePath)) {
        const backupPath = path.join(rollbackDir, DB_META[name].fileName);
        fs.copyFileSync(livePath, backupPath);
        savedRollbacks.set(name, backupPath);
      }
    }

    // Step 8: Close live handles and swap files via temp + rename
    const swapSuffix = `.restore-${crypto.randomBytes(4).toString('hex')}.tmp`;
    this.dbManager.closeAll();

    try {
      for (const name of DB_ORDER) {
        const livePath = this.dbManager.getDbPath(name);
        const tmpTarget = `${livePath}${swapSuffix}`;
        fs.writeFileSync(tmpTarget, decrypted.databases[name]);
        fs.renameSync(tmpTarget, livePath);
        // Clean any stale WAL/SHM files if they existed
        for (const ext of ['-wal', '-shm']) {
          const sidecar = `${livePath}${ext}`;
          if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true });
        }
      }

      // Step 9: Reopen and verify integrity
      const status = this.dbManager.init();
      if (status.writesBlocked || status.state === 'ERROR') {
        throw new Error(status.stateReason || 'La integridad posterior a la restauración falló.');
      }

      this.dbManager.recordBackupEvent({
        action: 'restore',
        fileName,
        encrypted: decrypted.manifest.encrypted,
        sizeBytes: raw.length,
        verified: true,
        status: 'ok',
        detail: 'Restauración completada y verificada en las 3 bases SQLite.',
      });
      this.dbManager.recordAudit(
        'restauracion',
        'warning',
        'Copia de seguridad restaurada y verificada',
        `${fileName} · Esquemas: paper v${decrypted.manifest.schemaVersions.paper}, evidence v${decrypted.manifest.schemaVersions.evidence}, security v${decrypted.manifest.schemaVersions.security}.`
      );

      return {
        restored: true,
        rolledBack: false,
        manifest: decrypted.manifest,
        status: this.dbManager.getStatusSnapshot(),
        error: null,
      };
    } catch (err) {
      // Step 10: Automatic rollback to prior live state
      this.dbManager.closeAll();
      for (const name of DB_ORDER) {
        const livePath = this.dbManager.getDbPath(name);
        const tmpTarget = `${livePath}${swapSuffix}`;
        if (fs.existsSync(tmpTarget)) {
          fs.rmSync(tmpTarget, { force: true });
        }
        const saved = savedRollbacks.get(name);
        if (saved && fs.existsSync(saved)) {
          fs.copyFileSync(saved, livePath);
        }
      }

      const restoredPrev = this.dbManager.init();
      if (!restoredPrev.writesBlocked) {
        this.dbManager.recordBackupEvent({
          action: 'restore',
          fileName,
          encrypted: decrypted.manifest.encrypted,
          sizeBytes: raw.length,
          verified: false,
          status: 'rolled_back',
          detail: `Reversión automática ejecutada: ${(err as Error).message}`,
        });
        this.dbManager.recordAudit(
          'restauracion',
          'critical',
          'Restauración fallida — estado anterior recuperado',
          (err as Error).message
        );
      }

      return {
        restored: false,
        rolledBack: true,
        manifest: null,
        status: this.dbManager.getStatusSnapshot(),
        error: `La restauración falló y se recuperó el estado anterior: ${(err as Error).message}`,
      };
    } finally {
      removeDirSafe(rollbackDir);
    }
  }
}
