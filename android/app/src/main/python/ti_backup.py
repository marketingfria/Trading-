"""
Módulo de copia de seguridad local, verificación SHA-256 y restauración atómica
para las 3 bases SQLite independientes (paper.db, evidence.db, security.db).

Sin dependencias externas de pip (usa exclusivamente sqlite3, gzip, base64, hashlib, json).
Almacenamiento privado interno de la app (encrypted=False: integridad verificada por SHA-256,
sin cifrado externo para mantener compilación 100% fiable en 32 bits armeabi-v7a).
"""

from __future__ import annotations

import base64
import gzip
import hashlib
import json
import os
import shutil
import sqlite3
import tempfile
from datetime import datetime, timezone
from typing import Any

APP_ID = "com.tradinginteligente.paper"
FORMAT_VERSION = 1
BACKUP_FILENAME = "trading_inteligente_latest.tibak.json"
PRE_RESTORE_FILENAME = "trading_inteligente_pre_restore.tibak.json"

DB_FILES = {
    "paper": "paper.db",
    "evidence": "evidence.db",
    "security": "security.db",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _manifest_hash(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return _sha256_bytes(canonical)


def _check_sqlite_file(db_path: str) -> dict[str, Any]:
    if not os.path.exists(db_path):
        raise FileNotFoundError(f"No existe la base {os.path.basename(db_path)}.")
    conn = sqlite3.connect(db_path, timeout=3.0)
    try:
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
        fk_issues = conn.execute("PRAGMA foreign_key_check").fetchall()
        user_version = int(conn.execute("PRAGMA user_version").fetchone()[0])
        return {
            "integrityOk": integrity == "ok",
            "foreignKeysOk": len(fk_issues) == 0,
            "schemaVersion": user_version,
        }
    finally:
        conn.close()


def _snapshot_sqlite_bytes(db_path: str) -> bytes:
    """Usa la API online backup de SQLite para obtener una copia consistente."""
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        src = sqlite3.connect(db_path, timeout=3.0)
        dst = sqlite3.connect(tmp_path)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()
        with open(tmp_path, "rb") as f:
            return f.read()
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def _build_backup_object(base_dir: str) -> dict[str, Any]:
    entries: dict[str, Any] = {}
    total_raw = 0
    for name, file_name in DB_FILES.items():
        db_path = os.path.join(base_dir, file_name)
        check = _check_sqlite_file(db_path)
        if not (check["integrityOk"] and check["foreignKeysOk"]):
            raise RuntimeError(f"Respaldo cancelado: {file_name} no supera integrity_check/foreign_key_check.")
        raw = _snapshot_sqlite_bytes(db_path)
        compressed = gzip.compress(raw, compresslevel=6)
        total_raw += len(raw)
        entries[name] = {
            "fileName": file_name,
            "schemaVersion": check["schemaVersion"],
            "rawSizeBytes": len(raw),
            "compressedSizeBytes": len(compressed),
            "sha256": _sha256_bytes(raw),
            "dataB64": base64.b64encode(compressed).decode("ascii"),
        }

    payload = {
        "appId": APP_ID,
        "formatVersion": FORMAT_VERSION,
        "createdAt": _now_iso(),
        "encrypted": False,
        "integrityAlgorithm": "SHA-256",
        "totalRawBytes": total_raw,
        "databases": entries,
    }
    return {
        "payload": payload,
        "manifestSha256": _manifest_hash(payload),
    }


def _write_json_atomic(target_path: str, obj: dict[str, Any]) -> None:
    os.makedirs(os.path.dirname(target_path), exist_ok=True)
    tmp_path = target_path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp_path, target_path)


def create_local_backup(base_dir: str, backup_dir: str, file_name: str = BACKUP_FILENAME) -> dict[str, Any]:
    """Crea un respaldo atómico de las 3 bases SQLite con hashes SHA-256."""
    os.makedirs(backup_dir, exist_ok=True)
    bundle = _build_backup_object(base_dir)
    target_path = os.path.join(backup_dir, file_name)
    _write_json_atomic(target_path, bundle)
    file_size = os.path.getsize(target_path)
    return {
        "ok": True,
        "fileName": file_name,
        "path": target_path,
        "createdAt": bundle["payload"]["createdAt"],
        "manifestSha256": bundle["manifestSha256"],
        "totalRawBytes": bundle["payload"]["totalRawBytes"],
        "backupFileBytes": file_size,
        "encrypted": False,
        "schemaVersions": {k: v["schemaVersion"] for k, v in bundle["payload"]["databases"].items()},
    }


def verify_local_backup(backup_path: str) -> dict[str, Any]:
    """Verifica manifiesto, SHA-256 por base, integridad SQLite y claves foráneas sin tocar datos vivos."""
    if not os.path.exists(backup_path):
        return {"ok": False, "error": "No existe ningún respaldo local aún."}

    try:
        with open(backup_path, "r", encoding="utf-8") as f:
            bundle = json.load(f)
        payload = bundle["payload"]
        expected_manifest = bundle["manifestSha256"]
    except Exception as exc:
        return {"ok": False, "error": f"Archivo de respaldo inválido ({type(exc).__name__})."}

    if payload.get("appId") != APP_ID or payload.get("formatVersion") != FORMAT_VERSION:
        return {"ok": False, "error": "Identificador o versión de formato de respaldo incompatible."}

    actual_manifest = _manifest_hash(payload)
    if actual_manifest != expected_manifest:
        return {"ok": False, "error": "Checksum global SHA-256 no coincide (archivo alterado)."}

    dbs = payload.get("databases") or {}
    if set(dbs.keys()) != set(DB_FILES.keys()):
        return {"ok": False, "error": "Faltan bases SQLite en el respaldo."}

    checked: dict[str, Any] = {}
    with tempfile.TemporaryDirectory() as stage_dir:
        for name, file_name in DB_FILES.items():
            entry = dbs[name]
            try:
                compressed = base64.b64decode(entry["dataB64"])
                raw = gzip.decompress(compressed)
            except Exception:
                return {"ok": False, "error": f"Datos corruptos al descomprimir {file_name}."}

            if _sha256_bytes(raw) != entry.get("sha256"):
                return {"ok": False, "error": f"SHA-256 inválido en {file_name}."}

            stage_path = os.path.join(stage_dir, file_name)
            with open(stage_path, "wb") as out:
                out.write(raw)

            check = _check_sqlite_file(stage_path)
            if not (check["integrityOk"] and check["foreignKeysOk"]):
                return {"ok": False, "error": f"Fallo de integridad SQLite o FK en {file_name}."}

            checked[name] = {
                "fileName": file_name,
                "schemaVersion": check["schemaVersion"],
                "rawSizeBytes": len(raw),
                "ok": True,
            }

    return {
        "ok": True,
        "fileName": os.path.basename(backup_path),
        "createdAt": payload.get("createdAt"),
        "manifestSha256": actual_manifest,
        "totalRawBytes": payload.get("totalRawBytes", 0),
        "backupFileBytes": os.path.getsize(backup_path),
        "encrypted": bool(payload.get("encrypted", False)),
        "databases": checked,
    }


def restore_local_backup(base_dir: str, backup_dir: str, file_name: str = BACKUP_FILENAME) -> dict[str, Any]:
    """Restaura las 3 bases SQLite en forma atómica previa verificación y copia de seguridad previa."""
    backup_path = os.path.join(backup_dir, file_name)
    check = verify_local_backup(backup_path)
    if not check.get("ok"):
        return {"ok": False, "error": check.get("error", "Respaldo inválido.")}

    with open(backup_path, "r", encoding="utf-8") as f:
        bundle = json.load(f)
    dbs = bundle["payload"]["databases"]

    # Safety snapshot before overwriting live DBs
    pre_restore_ok = False
    try:
        create_local_backup(base_dir, backup_dir, PRE_RESTORE_FILENAME)
        pre_restore_ok = True
    except Exception:
        pre_restore_ok = False

    os.makedirs(base_dir, exist_ok=True)
    with tempfile.TemporaryDirectory() as stage_dir:
        staged_paths: dict[str, str] = {}
        for name, db_file in DB_FILES.items():
            raw = gzip.decompress(base64.b64decode(dbs[name]["dataB64"]))
            stage_path = os.path.join(stage_dir, db_file)
            with open(stage_path, "wb") as out:
                out.write(raw)
            db_check = _check_sqlite_file(stage_path)
            if not (db_check["integrityOk"] and db_check["foreignKeysOk"]):
                return {"ok": False, "error": f"Validación previa falló en {db_file}; datos vivos intactos."}
            staged_paths[name] = stage_path

        try:
            for name, db_file in DB_FILES.items():
                target = os.path.join(base_dir, db_file)
                tmp_target = target + ".restore_tmp"
                shutil.copy2(staged_paths[name], tmp_target)
                os.replace(tmp_target, target)
        except Exception as exc:
            # Roll back from pre-restore snapshot if swap failed midway
            if pre_restore_ok:
                try:
                    pre_path = os.path.join(backup_dir, PRE_RESTORE_FILENAME)
                    with open(pre_path, "r", encoding="utf-8") as pf:
                        pre_dbs = json.load(pf)["payload"]["databases"]
                    for name, db_file in DB_FILES.items():
                        raw = gzip.decompress(base64.b64decode(pre_dbs[name]["dataB64"]))
                        rollback_tmp = os.path.join(base_dir, db_file + ".rb_tmp")
                        with open(rollback_tmp, "wb") as rf:
                            rf.write(raw)
                        os.replace(rollback_tmp, os.path.join(base_dir, db_file))
                except Exception:
                    pass
            return {"ok": False, "error": f"Error durante restauración ({type(exc).__name__}); revertido."}

    return {
        "ok": True,
        "restoredFrom": file_name,
        "manifestSha256": check["manifestSha256"],
        "preRestoreSaved": pre_restore_ok,
        "databases": check["databases"],
    }


def get_backup_summary(backup_dir: str, file_name: str = BACKUP_FILENAME) -> dict[str, Any]:
    """Devuelve metadatos ligeros del último respaldo local sin descomprimir las bases."""
    backup_path = os.path.join(backup_dir, file_name)
    if not os.path.exists(backup_path):
        return {"hasBackup": False, "fileName": file_name, "encrypted": False}
    try:
        with open(backup_path, "r", encoding="utf-8") as f:
            bundle = json.load(f)
        payload = bundle["payload"]
        return {
            "hasBackup": True,
            "fileName": file_name,
            "createdAt": payload.get("createdAt"),
            "manifestSha256": bundle.get("manifestSha256"),
            "totalRawBytes": payload.get("totalRawBytes", 0),
            "backupFileBytes": os.path.getsize(backup_path),
            "encrypted": bool(payload.get("encrypted", False)),
            "schemaVersions": {
                k: v.get("schemaVersion") for k, v in (payload.get("databases") or {}).items()
            },
        }
    except Exception as exc:
        return {"hasBackup": True, "fileName": file_name, "error": f"Corrupto ({type(exc).__name__})"}
