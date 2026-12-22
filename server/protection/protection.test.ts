import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DbManager } from './dbManager';
import { BackupService } from './backupService';
import { createBackupBundle, decryptAndValidateBackup } from './backupCrypto';

function makeTempDbDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ti-test-db-'));
}

test('DbManager initializes 3 separate SQLite DBs with idempotent migrations', () => {
  const dir = makeTempDbDir();
  try {
    const mgr = new DbManager(dir);
    const snap = mgr.init();
    assert.equal(snap.state, 'READY');
    assert.equal(snap.writesBlocked, false);
    assert.equal(snap.databases.length, 3);
    for (const db of snap.databases) {
      assert.equal(db.integrityOk, true);
      assert.equal(db.foreignKeysOk, true);
      assert.equal(db.schemaVersion, db.expectedVersion);
      assert.ok(fs.existsSync(path.join(dir, db.fileName)));
    }
    const expectedTotalMigrations = snap.databases.reduce((acc, d) => acc + d.expectedVersion, 0);
    mgr.closeAll();

    // Re-init must be idempotent
    const mgr2 = new DbManager(dir);
    const snap2 = mgr2.init();
    assert.equal(snap2.state, 'READY');
    assert.equal(snap2.migrations.length, expectedTotalMigrations);
    mgr2.closeAll();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DbManager recovers interrupted tasks on reboot and sets DEGRADED state', () => {
  const dir = makeTempDbDir();
  try {
    const mgr1 = new DbManager(dir);
    mgr1.init();
    const taskId = mgr1.startTask('analisis_multitemporal', 'Ejecución simulada previa a cierre');
    // Simulate crash: close without calling finishTask
    mgr1.closeAll();

    const mgr2 = new DbManager(dir);
    const snap = mgr2.init();
    assert.equal(snap.state, 'DEGRADED');
    assert.ok(snap.interruptedTasks.some((t) => t.id === taskId && t.status === 'interrupted'));
    mgr2.closeAll();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DbManager blocks writes when a SQLite file is corrupted', () => {
  const dir = makeTempDbDir();
  try {
    const mgr1 = new DbManager(dir);
    mgr1.init();
    mgr1.closeAll();

    // Corrupt paper.db
    fs.writeFileSync(path.join(dir, 'paper.db'), Buffer.from('corrupted-not-sqlite-data'));

    const mgr2 = new DbManager(dir);
    const snap = mgr2.init();
    assert.equal(snap.state, 'ERROR');
    assert.equal(snap.writesBlocked, true);
    assert.throws(() => mgr2.assertWritable());
    mgr2.closeAll();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Encrypted backup verifies with right password and rejects wrong password or tampering', () => {
  const dir = makeTempDbDir();
  try {
    const mgr = new DbManager(dir);
    mgr.init();
    const service = new BackupService(mgr);

    const exported = service.exportBackup('ClaveSegura2026!');
    assert.equal(exported.encrypted, true);

    // Wrong password rejected
    const badPw = service.verifyBackup(exported.buffer, 'ClaveIncorrecta!');
    assert.equal(badPw.valid, false);
    assert.match(badPw.error ?? '', /incorrecta|alterado/i);

    // Missing password prompts cleanly
    const noPw = service.verifyBackup(exported.buffer, '');
    assert.equal(noPw.valid, false);
    assert.equal(noPw.requiresPassword, true);

    // Tampered ciphertext rejected
    const tampered = Buffer.from(exported.buffer);
    tampered[tampered.length - 5] ^= 0xff;
    const tamperedCheck = service.verifyBackup(tampered, 'ClaveSegura2026!');
    assert.equal(tamperedCheck.valid, false);

    // Valid password succeeds and passes PRAGMA integrity_check
    const good = service.verifyBackup(exported.buffer, 'ClaveSegura2026!');
    assert.equal(good.valid, true);
    assert.equal(good.sqliteChecks.paper?.ok, true);
    assert.equal(good.sqliteChecks.evidence?.ok, true);
    assert.equal(good.sqliteChecks.security?.ok, true);

    mgr.closeAll();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('End-to-end 10-step restore recovers prior data without harming live DBs on invalid file', () => {
  const dir = makeTempDbDir();
  try {
    const mgr = new DbManager(dir);
    mgr.init();
    const paperDb = mgr.getHandle('paper');
    const now = new Date().toISOString();
    paperDb
      .prepare(
        'INSERT INTO paper_accounts (id, name, base_currency, initial_balance, virtual_deposits, available_cash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('acc-1', 'Cartera Principal', 'USDT', 10000, 0, 10000, now, now);

    const service = new BackupService(mgr);
    const snap = service.exportBackup('MiBackupSeguro99');

    // Mutate live DB after backup
    mgr.getHandle('paper')
      .prepare('UPDATE paper_accounts SET available_cash = 4200 WHERE id = ?')
      .run('acc-1');

    // Attempt restore with invalid buffer must NOT destroy live state
    const badRestore = service.restoreBackup(Buffer.from('invalid-junk'), 'MiBackupSeguro99');
    assert.equal(badRestore.restored, false);
    const stillMutated = mgr
      .getHandle('paper')
      .prepare('SELECT available_cash as cash FROM paper_accounts WHERE id = ?')
      .get('acc-1') as { cash: number };
    assert.equal(stillMutated.cash, 4200);

    // Restore valid encrypted backup -> returns cash back to 10000
    const goodRestore = service.restoreBackup(snap.buffer, 'MiBackupSeguro99');
    assert.equal(goodRestore.restored, true);
    assert.equal(goodRestore.rolledBack, false);
    const afterRestore = mgr
      .getHandle('paper')
      .prepare('SELECT available_cash as cash FROM paper_accounts WHERE id = ?')
      .get('acc-1') as { cash: number };
    assert.equal(afterRestore.cash, 10000);

    // Sanity check direct helper rejects short password
    const bufs = mgr.readDatabaseBuffers();
    assert.throws(() => createBackupBundle(bufs, mgr.getSchemaVersions(), '123'));
    assert.throws(() => decryptAndValidateBackup(Buffer.from('short')));

    mgr.closeAll();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
