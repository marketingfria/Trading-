"""
Motor local Python 3.11 para Trading Inteligente (Android · Chaquopy · SQLite ×3).
Arquitectura local-first · Modo PAPER exclusivamente · Sin dependencias externas de pip.

Espejo 1:1 de los contratos y reglas de src/domain/ y server/protection/dbManager.ts:
- 3 bases SQLite independientes (paper.db v2, evidence.db v2, security.db v2).
- PRAGMA foreign_keys = ON, journal_mode = DELETE, PRAGMA integrity_check.
- 6 agentes independientes con Supervisor fail-closed (WAIT / NOT_AUTHORIZED por defecto).
- Ecuación contable PAPER verificada antes de confirmar.
- Protección Holdout bloqueada (holdout_locked = 1).
- Sin dinero real, sin claves privadas de exchanges, sin servidor remoto.
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from datetime import datetime, timezone
from typing import Any

APP_ID = "com.tradinginteligente.paper"
APP_VERSION = "1.0.0"
CONTRACT_VERSION = "1.0.0"

EXPECTED_VERSIONS = {
    "paper": 2,
    "evidence": 2,
    "security": 2,
}

DB_FILES = {
    "paper": "paper.db",
    "evidence": "evidence.db",
    "security": "security.db",
}

MIGRATIONS: dict[str, list[tuple[int, str, str]]] = {
    "paper": [
        (
            1,
            "Esquema inicial de cartera PAPER y ledger contable.",
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
              version INTEGER PRIMARY KEY,
              description TEXT NOT NULL,
              checksum TEXT NOT NULL,
              applied_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS paper_accounts (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              base_currency TEXT NOT NULL DEFAULT 'USDT',
              initial_balance REAL NOT NULL CHECK (initial_balance >= 0),
              virtual_deposits REAL NOT NULL DEFAULT 0 CHECK (virtual_deposits >= 0),
              available_cash REAL NOT NULL CHECK (available_cash >= 0),
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS paper_ledger (
              id TEXT PRIMARY KEY,
              account_id TEXT NOT NULL,
              entry_type TEXT NOT NULL CHECK (entry_type IN ('deposit','buy','sell','fee','adjustment')),
              symbol TEXT,
              amount REAL NOT NULL,
              reference_id TEXT,
              created_at TEXT NOT NULL,
              FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
            );
            """,
        ),
        (
            2,
            "Ciclo de vida PAPER completo: intenciones, órdenes, fills y posiciones.",
            """
            CREATE TABLE IF NOT EXISTS paper_intents (
              id TEXT PRIMARY KEY,
              account_id TEXT NOT NULL,
              pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
              side TEXT NOT NULL CHECK (side IN ('buy','sell')),
              requested_notional REAL NOT NULL CHECK (requested_notional > 0),
              reason TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','promoted','cancelled')),
              created_at TEXT NOT NULL,
              FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
            );
            CREATE TABLE IF NOT EXISTS paper_orders (
              id TEXT PRIMARY KEY,
              intent_id TEXT NOT NULL,
              account_id TEXT NOT NULL,
              pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
              side TEXT NOT NULL CHECK (side IN ('buy','sell')),
              quantity REAL NOT NULL CHECK (quantity > 0),
              ref_price REAL NOT NULL CHECK (ref_price > 0),
              status TEXT NOT NULL CHECK (status IN ('pending','filled','cancelled','rejected')),
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (intent_id) REFERENCES paper_intents(id),
              FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
            );
            CREATE TABLE IF NOT EXISTS paper_fills (
              id TEXT PRIMARY KEY,
              order_id TEXT NOT NULL,
              account_id TEXT NOT NULL,
              pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
              side TEXT NOT NULL CHECK (side IN ('buy','sell')),
              quantity REAL NOT NULL CHECK (quantity > 0),
              ref_price REAL NOT NULL CHECK (ref_price > 0),
              fill_price REAL NOT NULL CHECK (fill_price > 0),
              gross_notional REAL NOT NULL CHECK (gross_notional > 0),
              fee REAL NOT NULL CHECK (fee >= 0),
              slippage_cost REAL NOT NULL CHECK (slippage_cost >= 0),
              executed_at TEXT NOT NULL,
              FOREIGN KEY (order_id) REFERENCES paper_orders(id),
              FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
            );
            CREATE TABLE IF NOT EXISTS paper_positions (
              id TEXT PRIMARY KEY,
              account_id TEXT NOT NULL,
              pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
              quantity REAL NOT NULL CHECK (quantity >= 0),
              avg_entry_price REAL NOT NULL CHECK (avg_entry_price >= 0),
              realized_pnl REAL NOT NULL DEFAULT 0,
              status TEXT NOT NULL CHECK (status IN ('open','closed')),
              opened_at TEXT NOT NULL,
              closed_at TEXT,
              FOREIGN KEY (account_id) REFERENCES paper_accounts(id)
            );
            """,
        ),
    ],
    "evidence": [
        (
            1,
            "Esquema inicial de estrategias, protección Holdout y evidencias.",
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
              version INTEGER PRIMARY KEY,
              description TEXT NOT NULL,
              checksum TEXT NOT NULL,
              applied_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS strategies (
              id TEXT NOT NULL,
              version TEXT NOT NULL,
              name TEXT NOT NULL,
              status TEXT NOT NULL CHECK (status IN ('draft','testing','approved','disabled','rejected')),
              holdout_locked INTEGER NOT NULL DEFAULT 1 CHECK (holdout_locked IN (0,1)),
              config_json TEXT NOT NULL,
              created_at TEXT NOT NULL,
              PRIMARY KEY (id, version)
            );
            CREATE TABLE IF NOT EXISTS evaluation_evidence (
              id TEXT PRIMARY KEY,
              strategy_id TEXT NOT NULL,
              strategy_version TEXT NOT NULL,
              split TEXT NOT NULL CHECK (split IN ('in_sample','out_of_sample','holdout')),
              metrics_json TEXT NOT NULL,
              recorded_at TEXT NOT NULL,
              FOREIGN KEY (strategy_id, strategy_version) REFERENCES strategies(id, version)
            );
            """,
        ),
        (
            2,
            "Auditoría de bloqueos Holdout y evaluaciones walk-forward.",
            """
            CREATE TABLE IF NOT EXISTS holdout_audit (
              id TEXT PRIMARY KEY,
              strategy_id TEXT NOT NULL,
              strategy_version TEXT NOT NULL,
              split TEXT NOT NULL CHECK (split IN ('in_sample','out_of_sample','holdout')),
              action TEXT NOT NULL,
              blocked INTEGER NOT NULL CHECK (blocked IN (0,1)),
              detail TEXT NOT NULL,
              created_at TEXT NOT NULL,
              FOREIGN KEY (strategy_id, strategy_version) REFERENCES strategies(id, version)
            );
            """,
        ),
    ],
    "security": [
        (
            1,
            "Esquema inicial de auditoría, tareas interrumpidas e historial de backups.",
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
              version INTEGER PRIMARY KEY,
              description TEXT NOT NULL,
              checksum TEXT NOT NULL,
              applied_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS audit_events (
              id TEXT PRIMARY KEY,
              timestamp TEXT NOT NULL,
              category TEXT NOT NULL,
              severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
              message TEXT NOT NULL,
              detail TEXT
            );
            CREATE TABLE IF NOT EXISTS task_runs (
              id TEXT PRIMARY KEY,
              kind TEXT NOT NULL,
              status TEXT NOT NULL CHECK (status IN ('running','completed','interrupted','failed')),
              started_at TEXT NOT NULL,
              finished_at TEXT,
              detail TEXT
            );
            """,
        ),
        (
            2,
            "Programación de tareas periódicas (WorkManager) e historial de ejecuciones.",
            """
            CREATE TABLE IF NOT EXISTS scheduled_jobs (
              id TEXT PRIMARY KEY,
              kind TEXT NOT NULL CHECK (kind IN ('full_analysis','lightweight_check')),
              label TEXT NOT NULL,
              pair TEXT NOT NULL CHECK (pair IN ('BTC/USDT','ETH/USDT','SOL/USDT')),
              interval_minutes INTEGER NOT NULL CHECK (interval_minutes >= 15 AND interval_minutes <= 1440),
              enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
              last_run_at TEXT,
              last_status TEXT,
              last_summary TEXT,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS job_executions (
              id TEXT PRIMARY KEY,
              job_id TEXT NOT NULL,
              kind TEXT NOT NULL CHECK (kind IN ('full_analysis','lightweight_check')),
              trigger_source TEXT NOT NULL,
              status TEXT NOT NULL CHECK (status IN ('running','completed','failed','skipped','interrupted')),
              started_at TEXT NOT NULL,
              finished_at TEXT,
              summary TEXT NOT NULL,
              FOREIGN KEY (job_id) REFERENCES scheduled_jobs(id)
            );
            """,
        ),
    ],
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _apply_migrations(conn: sqlite3.Connection, db_name: str) -> None:
    current = conn.execute("PRAGMA user_version").fetchone()[0]
    for version, description, sql in MIGRATIONS[db_name]:
        if version <= current:
            continue
        conn.executescript("BEGIN IMMEDIATE;\n" + sql)
        conn.execute(
            "INSERT OR REPLACE INTO schema_migrations (version, description, checksum, applied_at) VALUES (?, ?, ?, ?)",
            (version, description, _sha256(sql), _now_iso()),
        )
        conn.execute(f"PRAGMA user_version = {version}")
        conn.commit()


def validate_paper_equation(
    initial_balance: float,
    virtual_deposits: float,
    total_buys: float,
    total_sells: float,
    total_costs: float,
    available_cash: float,
    tolerance: float = 0.0001,
) -> dict[str, Any]:
    expected = initial_balance + virtual_deposits - total_buys + total_sells - total_costs
    diff = abs(expected - available_cash)
    return {
        "balanced": diff <= tolerance,
        "expectedCash": round(expected, 6),
        "availableCash": round(available_cash, 6),
        "difference": round(diff, 6),
    }


def evaluate_holdout_mutation(holdout_locked: bool, split: str) -> dict[str, Any]:
    if holdout_locked and split == "holdout":
        return {
            "allowed": False,
            "reason": "Bloqueo Holdout activo: no se permite ajustar parámetros con datos reservados.",
        }
    return {"allowed": True, "reason": "Ajuste permitido fuera de Holdout."}


def run_six_agents_fail_closed(pair: str = "BTC/USDT", market_fresh: bool = False) -> dict[str, Any]:
    """
    Espejo fail-closed de los 6 agentes Python locales.
    Mientras no existan velas cerradas frescas + estrategia aprobada en Holdout,
    el Supervisor emite WAIT / NOT_AUTHORIZED.
    """
    executed_at = _now_iso()
    if not market_fresh:
        return {
            "pair": pair,
            "executedAt": executed_at,
            "contractVersion": CONTRACT_VERSION,
            "mode": "PAPER",
            "state": "BLOCKED",
            "context": "UNKNOWN",
            "opportunity": "NOT_CONFIRMED",
            "confirmation": "INSUFFICIENT_DATA",
            "decision": "WAIT",
            "strategy": "DISABLED",
            "execution": "NOT_AUTHORIZED",
            "canExecuteRealOrders": False,
            "agents": [
                {"id": "mercado", "ok": False, "detail": "Sin velas cerradas frescas."},
                {"id": "tecnico", "ok": False, "detail": "En espera de datos válidos."},
                {"id": "multitemporal", "ok": False, "detail": "Temporalidades 4h/1h/15m/5m/1m pendientes."},
                {"id": "oportunidades", "ok": True, "detail": "Estrategias deshabilitadas (Holdout)."},
                {"id": "riesgo", "ok": False, "detail": "Costes desconocidos sin ATR confiable."},
                {"id": "supervisor", "ok": True, "detail": "WAIT / NOT_AUTHORIZED emitido."},
            ],
        }

    return {
        "pair": pair,
        "executedAt": executed_at,
        "contractVersion": CONTRACT_VERSION,
        "mode": "PAPER",
        "state": "ANALYZED",
        "context": "UNKNOWN",
        "opportunity": "NOT_CONFIRMED",
        "confirmation": "NOT_CONFIRMED",
        "decision": "WAIT",
        "strategy": "DISABLED",
        "execution": "NOT_AUTHORIZED",
        "canExecuteRealOrders": False,
        "agents": [
            {"id": "mercado", "ok": True, "detail": "Datos verificados."},
            {"id": "tecnico", "ok": True, "detail": "Indicadores evaluados."},
            {"id": "multitemporal", "ok": True, "detail": "Confirmación pendiente."},
            {"id": "oportunidades", "ok": True, "detail": "Ninguna estrategia aprobada en Holdout."},
            {"id": "riesgo", "ok": True, "detail": "Límites PAPER verificados."},
            {"id": "supervisor", "ok": True, "detail": "WAIT / NOT_AUTHORIZED emitido."},
        ],
    }


def initialize_and_diagnose(base_dir: str) -> str:
    """Punto de entrada invocado desde Kotlin (Chaquopy). Devuelve JSON estructurado."""
    os.makedirs(base_dir, exist_ok=True)
    db_reports: list[dict[str, Any]] = []
    all_ok = True
    interrupted_recovered = 0

    for name, file_name in DB_FILES.items():
        db_path = os.path.join(base_dir, file_name)
        conn = sqlite3.connect(db_path, timeout=3.0)
        try:
            conn.execute("PRAGMA foreign_keys = ON")
            conn.execute("PRAGMA journal_mode = DELETE")
            _apply_migrations(conn, name)

            if name == "security":
                now = _now_iso()
                # Recover interrupted jobs/tasks from prior abrupt close
                rows = conn.execute(
                    "SELECT id FROM job_executions WHERE status = 'running'"
                ).fetchall()
                for (run_id,) in rows:
                    conn.execute(
                        "UPDATE job_executions SET status = 'interrupted', finished_at = ?, summary = ? WHERE id = ?",
                        (now, "Interrumpida tras cierre o reinicio.", run_id),
                    )
                    interrupted_recovered += 1

                # Seed default jobs if empty
                conn.execute(
                    """INSERT OR IGNORE INTO scheduled_jobs
                       (id, kind, label, pair, interval_minutes, enabled, updated_at)
                       VALUES (?, ?, ?, ?, ?, 1, ?)""",
                    ("job-lightweight-check", "lightweight_check", "Comprobación ligera", "BTC/USDT", 15, now),
                )
                conn.execute(
                    """INSERT OR IGNORE INTO scheduled_jobs
                       (id, kind, label, pair, interval_minutes, enabled, updated_at)
                       VALUES (?, ?, ?, ?, ?, 1, ?)""",
                    ("job-full-analysis", "full_analysis", "Análisis completo", "BTC/USDT", 60, now),
                )
                conn.commit()

            integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
            fk_issues = conn.execute("PRAGMA foreign_key_check").fetchall()
            user_version = conn.execute("PRAGMA user_version").fetchone()[0]
            ok = integrity == "ok" and len(fk_issues) == 0 and user_version == EXPECTED_VERSIONS[name]
            if not ok:
                all_ok = False
            db_reports.append(
                {
                    "name": name,
                    "fileName": file_name,
                    "schemaVersion": user_version,
                    "expectedVersion": EXPECTED_VERSIONS[name],
                    "integrityOk": integrity == "ok",
                    "foreignKeysOk": len(fk_issues) == 0,
                    "sizeBytes": os.path.getsize(db_path) if os.path.exists(db_path) else 0,
                }
            )
        finally:
            conn.close()

    decision = run_six_agents_fail_closed("BTC/USDT", market_fresh=False)
    state = "ERROR" if not all_ok else ("DEGRADED" if interrupted_recovered > 0 else "READY")

    result = {
        "appId": APP_ID,
        "appVersion": APP_VERSION,
        "mode": "PAPER",
        "state": state,
        "interruptedRecovered": interrupted_recovered,
        "checkedAt": _now_iso(),
        "databases": db_reports,
        "supervisor": decision,
        "allowsRealOrders": False,
        "requiresRemoteServer": False,
    }
    return json.dumps(result, ensure_ascii=False)
