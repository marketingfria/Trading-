import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RELEASE_VERSION,
  STABLE_PACKAGE_ID,
  evaluateReleaseReadiness,
  isVersionNonDecreasing,
  validateStablePackageId,
  type ReleaseReadinessInput,
} from './releaseReadiness';

function makeHealthyInput(overrides: Partial<ReleaseReadinessInput> = {}): ReleaseReadinessInput {
  return {
    appId: STABLE_PACKAGE_ID,
    appVersion: RELEASE_VERSION,
    mode: 'PAPER',
    writesBlocked: false,
    databases: [
      { name: 'paper', integrityOk: true, foreignKeysOk: true, schemaVersion: 2, expectedVersion: 2 },
      { name: 'evidence', integrityOk: true, foreignKeysOk: true, schemaVersion: 2, expectedVersion: 2 },
      { name: 'security', integrityOk: true, foreignKeysOk: true, schemaVersion: 2, expectedVersion: 2 },
    ],
    holdoutLockedCount: 2,
    totalStrategies: 2,
    agentsCount: 6,
    agentsWithRealOrderPermission: 0,
    agentsRequiringRemoteServer: 0,
    verifiedBackupCount: 1,
    pwaManifestPresent: true,
    serviceWorkerPresent: true,
    androidManifestSpecPresent: true,
    androidGuidePresent: true,
    ...overrides,
  };
}

test('F7.1 — releaseReadiness.ts es puro y sin dependencias externas', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.resolve(dir, 'releaseReadiness.ts'), 'utf8');
  for (const forbidden of ['node:', 'express', 'react', 'fetch(']) {
    assert.equal(src.includes(forbidden), false, `No debe incluir "${forbidden}"`);
  }
});

test('F7.2 — identidad estable y progresión semver protegen actualizaciones locales', () => {
  assert.equal(validateStablePackageId('com.tradinginteligente.paper'), true);
  assert.equal(validateStablePackageId('com.otro.paquete'), false);
  assert.equal(isVersionNonDecreasing('0.6.0-fase6', '1.0.0'), true);
  assert.equal(isVersionNonDecreasing('1.0.0', '1.0.1'), true);
  assert.equal(isVersionNonDecreasing('1.0.0', '0.9.9'), false);
});

test('F7.3 — Release listo cuando todos los bloqueadores pasan', () => {
  const report = evaluateReleaseReadiness(makeHealthyInput());
  assert.equal(report.status, 'ready_for_android_build');
  assert.equal(report.blockingFailures, 0);
  assert.equal(report.recommendedWarnings, 0);
  assert.equal(report.passedCount, report.totalCount);
});

test('F7.4 — Release se bloquea si Holdout, SQLite o permiso real incumplen reglas', () => {
  const report = evaluateReleaseReadiness(
    makeHealthyInput({
      holdoutLockedCount: 1,
      agentsWithRealOrderPermission: 1,
      writesBlocked: true,
      verifiedBackupCount: 0,
    })
  );
  assert.equal(report.status, 'blocked');
  assert.equal(report.blockingFailures, 3);
  assert.equal(report.recommendedWarnings, 1);
});
