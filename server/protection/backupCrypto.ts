import crypto from 'node:crypto';
import {
  APP_ID,
  APP_VERSION,
  type BackupManifest,
  type DatabaseName,
} from '../../src/types/system';
import { DB_ORDER } from './dbManager';

const MAGIC = Buffer.from('TIBAKV1\n', 'utf8'); // 8 bytes magic header
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'utf8');
const MAX_HEADER_BYTES = 64 * 1024; // 64 KB
const MAX_BUNDLE_BYTES = 32 * 1024 * 1024; // 32 MB

interface EnvelopeHeader {
  format: 'TI_BACKUP_V1';
  encrypted: boolean;
  saltHex?: string;
  ivHex?: string;
  tagHex?: string;
  kdf?: {
    algo: 'scrypt';
    N: number;
    r: number;
    p: number;
  };
  manifest: BackupManifest;
}

export interface DecryptedBackupPayload {
  manifest: BackupManifest;
  databases: Record<DatabaseName, Buffer>;
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function deriveKey(password: string, salt: Buffer, N = 16384, r = 8, p = 1): Buffer {
  return crypto.scryptSync(password, salt, 32, { N, r, p });
}

export function isValidSqliteMagic(buf: Buffer): boolean {
  return buf.length >= 100 && buf.subarray(0, 16).equals(SQLITE_MAGIC);
}

export function createBackupBundle(
  databases: Record<DatabaseName, Buffer>,
  schemaVersions: Record<DatabaseName, number>,
  password?: string
): { buffer: Buffer; manifest: BackupManifest; fileName: string } {
  const trimmedPassword = password?.trim() ?? '';
  if (password !== undefined && trimmedPassword.length > 0 && trimmedPassword.length < 8) {
    throw new Error('La contraseña de cifrado debe tener al menos 8 caracteres.');
  }
  const encrypted = trimmedPassword.length >= 8;

  const checksums = {} as Record<DatabaseName, string>;
  const sizes = {} as Record<DatabaseName, number>;
  const encodedDbs = {} as Record<DatabaseName, string>;

  for (const name of DB_ORDER) {
    const buf = databases[name];
    if (!buf || !isValidSqliteMagic(buf)) {
      throw new Error(`El archivo ${name}.db no es un SQLite válido para respaldar.`);
    }
    checksums[name] = sha256Hex(buf);
    sizes[name] = buf.length;
    encodedDbs[name] = buf.toString('base64');
  }

  const manifest: BackupManifest = {
    format: 'TI_BACKUP_V1',
    appId: APP_ID,
    appVersion: APP_VERSION,
    createdAt: new Date().toISOString(),
    encrypted,
    schemaVersions,
    checksums,
    sizes,
  };

  const plaintext = Buffer.from(
    JSON.stringify({ manifest, databases: encodedDbs }),
    'utf8'
  );

  let header: EnvelopeHeader;
  let payload: Buffer;

  if (encrypted) {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = deriveKey(trimmedPassword, salt);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    header = {
      format: 'TI_BACKUP_V1',
      encrypted: true,
      saltHex: salt.toString('hex'),
      ivHex: iv.toString('hex'),
      tagHex: tag.toString('hex'),
      kdf: { algo: 'scrypt', N: 16384, r: 8, p: 1 },
      manifest,
    };
    payload = ciphertext;
  } else {
    header = {
      format: 'TI_BACKUP_V1',
      encrypted: false,
      manifest,
    };
    payload = plaintext;
  }

  const headerBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(headerBuf.length, 0);

  const stamp = manifest.createdAt.replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `trading-inteligente-${stamp}${encrypted ? '-enc' : ''}.tibak`;

  return {
    buffer: Buffer.concat([MAGIC, lenBuf, headerBuf, payload]),
    manifest,
    fileName,
  };
}

export function parseEnvelopeHeader(raw: Buffer): { header: EnvelopeHeader; payload: Buffer } {
  if (!Buffer.isBuffer(raw) || raw.length < MAGIC.length + 4) {
    throw new Error('Archivo demasiado pequeño o formato de respaldo no reconocido.');
  }
  if (raw.length > MAX_BUNDLE_BYTES) {
    throw new Error('El respaldo supera el límite máximo permitido (32 MB).');
  }
  if (!raw.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Encabezado inválido: el archivo no corresponde a una copia TI_BACKUP_V1.');
  }
  const headerLen = raw.readUInt32BE(MAGIC.length);
  if (headerLen <= 2 || headerLen > MAX_HEADER_BYTES || MAGIC.length + 4 + headerLen > raw.length) {
    throw new Error('Estructura de metadatos corrupta en la copia de seguridad.');
  }
  const headerStr = raw.subarray(MAGIC.length + 4, MAGIC.length + 4 + headerLen).toString('utf8');
  let parsed: EnvelopeHeader;
  try {
    parsed = JSON.parse(headerStr) as EnvelopeHeader;
  } catch {
    throw new Error('Los metadatos JSON de la copia no se pueden leer.');
  }

  if (parsed?.format !== 'TI_BACKUP_V1' || !parsed?.manifest) {
    throw new Error('Versión o manifiesto de respaldo incompatible.');
  }

  return {
    header: parsed,
    payload: raw.subarray(MAGIC.length + 4 + headerLen),
  };
}

export function decryptAndValidateBackup(
  raw: Buffer,
  password?: string
): DecryptedBackupPayload {
  const { header, payload } = parseEnvelopeHeader(raw);

  let plaintext: Buffer;
  if (header.encrypted) {
    if (!password || password.length === 0) {
      const err = new Error('Esta copia está cifrada. Introduce la contraseña para verificarla.');
      (err as Error & { code?: string }).code = 'PASSWORD_REQUIRED';
      throw err;
    }
    if (!header.saltHex || !header.ivHex || !header.tagHex) {
      throw new Error('Parámetros criptográficos incompletos en la copia cifrada.');
    }
    const salt = Buffer.from(header.saltHex, 'hex');
    const iv = Buffer.from(header.ivHex, 'hex');
    const tag = Buffer.from(header.tagHex, 'hex');
    const N = header.kdf?.N ?? 16384;
    const r = header.kdf?.r ?? 8;
    const p = header.kdf?.p ?? 1;

    try {
      const key = deriveKey(password, salt, N, r, p);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      plaintext = Buffer.concat([decipher.update(payload), decipher.final()]);
    } catch {
      const err = new Error('Contraseña incorrecta o archivo cifrado alterado.');
      (err as Error & { code?: string }).code = 'AUTH_FAILED';
      throw err;
    }
  } else {
    plaintext = payload;
  }

  let body: { manifest?: BackupManifest; databases?: Record<string, string> };
  try {
    body = JSON.parse(plaintext.toString('utf8'));
  } catch {
    throw new Error('Contenido interno de la copia inválido o corrupto.');
  }

  if (!body.manifest || !body.databases || typeof body.databases !== 'object') {
    throw new Error('La copia no contiene las secciones esperadas.');
  }

  // Verify manifest matches authenticated inner manifest (prevents header spoofing)
  if (JSON.stringify(body.manifest.checksums) !== JSON.stringify(header.manifest.checksums)) {
    throw new Error('Discrepancia entre el encabezado y el manifiesto autenticado.');
  }

  const databases = {} as Record<DatabaseName, Buffer>;
  for (const name of DB_ORDER) {
    const b64 = body.databases[name];
    if (typeof b64 !== 'string' || b64.length === 0) {
      throw new Error(`Falta la base de datos ${name}.db dentro de la copia.`);
    }
    const buf = Buffer.from(b64, 'base64');
    const digest = sha256Hex(buf);
    if (digest !== body.manifest.checksums[name]) {
      throw new Error(`La suma SHA-256 de ${name}.db no coincide. Archivo dañado o manipulado.`);
    }
    if (!isValidSqliteMagic(buf)) {
      throw new Error(`El contenido de ${name}.db no tiene encabezado SQLite válido.`);
    }
    databases[name] = buf;
  }

  return {
    manifest: body.manifest,
    databases,
  };
}
