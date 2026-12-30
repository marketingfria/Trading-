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
import threading
import time
import urllib.request
import uuid
from datetime import datetime, timezone
from typing import Any

import ti_backup
import ti_evaluation
import ti_indicators

ALLOWED_PAIRS = {
    "BTC/USDT": "BTCUSDT",
    "ETH/USDT": "ETHUSDT",
    "SOL/USDT": "SOLUSDT",
}
COMMISSION_RATE_STANDARD = 0.001   # Binance Spot estándar: 0.10% por lado
COMMISSION_RATE_BNB = 0.00075      # Binance Spot pagando con BNB (-25%): 0.075% por lado
FEE_PROFILES: dict[str, float] = {
    "bnb": COMMISSION_RATE_BNB,
    "standard": COMMISSION_RATE_STANDARD,
}
FEE_PROFILE = "bnb"
COMMISSION_RATE = COMMISSION_RATE_BNB
SLIPPAGE_RATE = 0.0005             # Deslizamiento conservador: 0.05% por lado


def _fee_profile_payload() -> dict[str, Any]:
    rt_fee_pct = round(COMMISSION_RATE * 2.0 * 100.0, 3)
    slip_pct = round(SLIPPAGE_RATE * 100.0, 3)
    comm_pct = round(COMMISSION_RATE * 100.0, 3)
    rt_cost_pct = round((COMMISSION_RATE + SLIPPAGE_RATE) * 2.0 * 100.0, 3)
    label = "Binance Spot con BNB (-25%)" if FEE_PROFILE == "bnb" else "Binance Spot estándar"
    return {
        "feeProfile": FEE_PROFILE,
        "label": label,
        "commissionRate": COMMISSION_RATE,
        "slippageRate": SLIPPAGE_RATE,
        "sideCostRate": round(COMMISSION_RATE + SLIPPAGE_RATE, 6),
        "commissionRatePct": comm_pct,
        "slippageRatePct": slip_pct,
        "roundTripFeePct": rt_fee_pct,
        "roundTripCostPct": rt_cost_pct,
    }


def get_fee_profile() -> str:
    """Devuelve el perfil activo de comisiones de Binance (bnb por defecto o standard)."""
    return json.dumps(_fee_profile_payload(), ensure_ascii=False)


def set_fee_profile(profile: str) -> str:
    """Actualiza el perfil activo de comisiones en memoria ('bnb' = 0.075% o 'standard' = 0.10%)."""
    global FEE_PROFILE, COMMISSION_RATE
    normalized = str(profile or "").strip().lower()
    if normalized not in FEE_PROFILES:
        raise ValueError("Perfil de comisión no válido. Usa 'bnb' o 'standard'.")
    FEE_PROFILE = normalized
    COMMISSION_RATE = FEE_PROFILES[normalized]
    return json.dumps(_fee_profile_payload(), ensure_ascii=False)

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


def initialize_and_diagnose(base_dir: str, recover_running: bool = True) -> str:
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
                # Recover interrupted jobs/tasks from prior abrupt close only when requested
                if recover_running:
                    rows = conn.execute(
                        "SELECT id, started_at FROM job_executions WHERE status = 'running'"
                    ).fetchall()
                else:
                    rows = []
                now_dt = datetime.now(timezone.utc)
                for run_id, started_at_str in rows:
                    is_stale = True
                    try:
                        parsed = datetime.fromisoformat(started_at_str.replace("Z", "+00:00"))
                        if parsed.tzinfo is None:
                            parsed = parsed.replace(tzinfo=timezone.utc)
                        is_stale = (now_dt - parsed).total_seconds() >= 120
                    except Exception:
                        is_stale = True
                    if not is_stale:
                        continue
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


def _open_db(base_dir: str, name: str) -> sqlite3.Connection:
    os.makedirs(base_dir, exist_ok=True)
    db_path = os.path.join(base_dir, DB_FILES[name])
    conn = sqlite3.connect(db_path, timeout=3.0)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = DELETE")
    _apply_migrations(conn, name)
    return conn


def _make_id(prefix: str) -> str:
    return f"{prefix}-{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}"


def create_paper_account(base_dir: str, name: str = "Cartera PAPER Principal", initial_balance: float = 10000.0) -> str:
    if initial_balance <= 0:
        raise ValueError("El saldo inicial virtual debe ser mayor que cero.")
    conn = _open_db(base_dir, "paper")
    try:
        existing = conn.execute("SELECT id FROM paper_accounts LIMIT 1").fetchone()
        if existing:
            return get_paper_summary(base_dir)
        now = _now_iso()
        acc_id = _make_id("acc")
        conn.execute(
            """INSERT INTO paper_accounts
               (id, name, base_currency, initial_balance, virtual_deposits, available_cash, created_at, updated_at)
               VALUES (?, ?, 'USDT', ?, 0, ?, ?, ?)""",
            (acc_id, name.strip() or "Cartera PAPER Principal", initial_balance, initial_balance, now, now),
        )
        conn.commit()
    finally:
        conn.close()
    return get_paper_summary(base_dir)


def get_paper_summary(base_dir: str) -> str:
    conn = _open_db(base_dir, "paper")
    try:
        row = conn.execute(
            "SELECT id, name, initial_balance, virtual_deposits, available_cash FROM paper_accounts LIMIT 1"
        ).fetchone()
        if not row:
            return json.dumps({"hasAccount": False, "mode": "PAPER"}, ensure_ascii=False)

        acc_id, name, initial_bal, deposits, cash = row
        buys = conn.execute(
            "SELECT COALESCE(SUM(gross_notional), 0) FROM paper_fills WHERE account_id = ? AND side = 'buy'",
            (acc_id,),
        ).fetchone()[0]
        sells = conn.execute(
            "SELECT COALESCE(SUM(gross_notional), 0) FROM paper_fills WHERE account_id = ? AND side = 'sell'",
            (acc_id,),
        ).fetchone()[0]
        costs = conn.execute(
            "SELECT COALESCE(SUM(fee + slippage_cost), 0) FROM paper_fills WHERE account_id = ?",
            (acc_id,),
        ).fetchone()[0]
        fills_count = conn.execute(
            "SELECT COUNT(*) FROM paper_fills WHERE account_id = ?", (acc_id,)
        ).fetchone()[0]
        positions = conn.execute(
            "SELECT pair, quantity, avg_entry_price FROM paper_positions WHERE account_id = ? AND status = 'open'",
            (acc_id,),
        ).fetchall()
        closed_count = conn.execute(
            "SELECT COUNT(*) FROM paper_positions WHERE account_id = ? AND status = 'closed'",
            (acc_id,),
        ).fetchone()[0]
        realized_pnl_total = conn.execute(
            "SELECT COALESCE(SUM(realized_pnl), 0) FROM paper_positions WHERE account_id = ?",
            (acc_id,),
        ).fetchone()[0]

        eq = validate_paper_equation(initial_bal, deposits, buys, sells, costs, cash)
        return json.dumps(
            {
                "hasAccount": True,
                "mode": "PAPER",
                "accountId": acc_id,
                "name": name,
                "initialBalance": round(initial_bal, 2),
                "availableCash": round(cash, 2),
                "totalCosts": round(costs, 4),
                "realizedPnlTotal": round(realized_pnl_total, 4),
                "fillsCount": fills_count,
                "closedPositionsCount": closed_count,
                "openPositions": [
                    {"pair": p[0], "quantity": round(p[1], 8), "avgEntryPrice": round(p[2], 4)}
                    for p in positions
                ],
                "invariant": eq,
            },
            ensure_ascii=False,
        )
    finally:
        conn.close()


def get_paper_history(base_dir: str, limit: int = 10) -> str:
    """Devuelve los últimos fills PAPER registrados en paper.db (sin modificar nada)."""
    safe_limit = max(1, min(int(limit), 50))
    conn = _open_db(base_dir, "paper")
    try:
        acc = conn.execute("SELECT id FROM paper_accounts LIMIT 1").fetchone()
        if not acc:
            return json.dumps({"hasAccount": False, "totalFills": 0, "fills": []}, ensure_ascii=False)
        acc_id = acc[0]
        total = conn.execute(
            "SELECT COUNT(*) FROM paper_fills WHERE account_id = ?", (acc_id,)
        ).fetchone()[0]
        rows = conn.execute(
            """SELECT executed_at, pair, side, quantity, fill_price, gross_notional, fee, slippage_cost
               FROM paper_fills WHERE account_id = ?
               ORDER BY executed_at DESC LIMIT ?""",
            (acc_id, safe_limit),
        ).fetchall()
        return json.dumps(
            {
                "hasAccount": True,
                "totalFills": total,
                "fills": [
                    {
                        "executedAt": r[0],
                        "pair": r[1],
                        "side": r[2],
                        "quantity": round(float(r[3]), 8),
                        "fillPrice": round(float(r[4]), 4),
                        "grossNotional": round(float(r[5]), 2),
                        "fee": round(float(r[6]), 4),
                        "slippageCost": round(float(r[7]), 4),
                    }
                    for r in rows
                ],
                "stats": json.loads(get_paper_performance_stats(base_dir)),
                "equityCurve": json.loads(get_paper_equity_curve(base_dir)),
            },
            ensure_ascii=False,
        )
    finally:
        conn.close()


def get_paper_performance_stats(base_dir: str) -> str:
    """Calcula métricas reales de operaciones cerradas PAPER (sin modificar paper.db)."""
    conn = _open_db(base_dir, "paper")
    try:
        acc = conn.execute(
            "SELECT id, initial_balance, virtual_deposits FROM paper_accounts LIMIT 1"
        ).fetchone()
        if not acc:
            return json.dumps(
                {
                    "hasAccount": False,
                    "closedTrades": 0,
                    "wins": 0,
                    "losses": 0,
                    "breakeven": 0,
                    "winRatePct": 0.0,
                    "profitFactor": 0.0,
                    "expectancyUsdt": 0.0,
                    "avgWinUsdt": 0.0,
                    "avgLossUsdt": 0.0,
                    "bestTradeUsdt": 0.0,
                    "worstTradeUsdt": 0.0,
                    "maxConsecutiveLosses": 0,
                    "totalFeesUsdt": 0.0,
                    "totalSlippageUsdt": 0.0,
                    "totalCostsUsdt": 0.0,
                    "tradedNotionalUsdt": 0.0,
                    "effectiveCostPct": 0.0,
                    "hasOpenPositions": False,
                    "grossRealizedPnlUsdt": None,
                    "costShareOfGrossPct": None,
                    "flippedByFees": False,
                    "netRealizedPnlUsdt": 0.0,
                    "netReturnPct": 0.0,
                },
                ensure_ascii=False,
            )

        acc_id, initial_bal, deposits = acc
        closed_rows = conn.execute(
            """SELECT realized_pnl FROM paper_positions
               WHERE account_id = ? AND status = 'closed'
               ORDER BY closed_at ASC, id ASC""",
            (acc_id,),
        ).fetchall()
        fee_slip = conn.execute(
            """SELECT COALESCE(SUM(fee), 0), COALESCE(SUM(slippage_cost), 0), COALESCE(SUM(gross_notional), 0)
               FROM paper_fills WHERE account_id = ?""",
            (acc_id,),
        ).fetchone()
        open_count = int(
            conn.execute(
                "SELECT COUNT(*) FROM paper_positions WHERE account_id = ? AND status = 'open'",
                (acc_id,),
            ).fetchone()[0]
        )
        total_fees = float(fee_slip[0])
        total_slip = float(fee_slip[1])
        traded_notional = float(fee_slip[2])
        total_costs = total_fees + total_slip
        effective_cost_pct = (total_costs / traded_notional) * 100.0 if traded_notional > 1e-9 else 0.0

        pnls = [float(r[0]) for r in closed_rows]
        n = len(pnls)
        wins_list = [x for x in pnls if x > 1e-9]
        losses_list = [x for x in pnls if x < -1e-9]
        breakeven = n - len(wins_list) - len(losses_list)

        pos_sum = sum(wins_list)
        neg_sum = abs(sum(losses_list))
        if neg_sum > 0:
            pf = round(pos_sum / neg_sum, 3)
        elif pos_sum > 0:
            pf = 99.0
        else:
            pf = 0.0

        max_streak = 0
        cur_streak = 0
        for x in pnls:
            if x < -1e-9:
                cur_streak += 1
                if cur_streak > max_streak:
                    max_streak = cur_streak
            else:
                cur_streak = 0

        net_pnl = sum(pnls)
        has_open = open_count > 0
        if not has_open and n > 0:
            gross_pnl_val: float | None = round(net_pnl + total_costs, 4)
            cost_share_pct: float | None = (
                round((total_costs / gross_pnl_val) * 100.0, 1) if gross_pnl_val > 1e-9 else None
            )
            flipped_by_fees = (gross_pnl_val > 1e-9) and (net_pnl <= 0.0)
        else:
            gross_pnl_val = None
            cost_share_pct = None
            flipped_by_fees = False
        base_capital = max(float(initial_bal) + float(deposits), 1e-9)
        return json.dumps(
            {
                "hasAccount": True,
                "closedTrades": n,
                "wins": len(wins_list),
                "losses": len(losses_list),
                "breakeven": breakeven,
                "winRatePct": round((len(wins_list) / n) * 100.0, 1) if n > 0 else 0.0,
                "profitFactor": pf,
                "expectancyUsdt": round(net_pnl / n, 4) if n > 0 else 0.0,
                "avgWinUsdt": round(pos_sum / len(wins_list), 4) if wins_list else 0.0,
                "avgLossUsdt": round(sum(losses_list) / len(losses_list), 4) if losses_list else 0.0,
                "bestTradeUsdt": round(max(pnls), 4) if pnls else 0.0,
                "worstTradeUsdt": round(min(pnls), 4) if pnls else 0.0,
                "maxConsecutiveLosses": max_streak,
                "totalFeesUsdt": round(total_fees, 4),
                "totalSlippageUsdt": round(total_slip, 4),
                "totalCostsUsdt": round(total_costs, 4),
                "tradedNotionalUsdt": round(traded_notional, 2),
                "effectiveCostPct": round(effective_cost_pct, 3),
                "hasOpenPositions": has_open,
                "grossRealizedPnlUsdt": gross_pnl_val,
                "costShareOfGrossPct": cost_share_pct,
                "flippedByFees": flipped_by_fees,
                "netRealizedPnlUsdt": round(net_pnl, 4),
                "netReturnPct": round((net_pnl / base_capital) * 100.0, 3),
            },
            ensure_ascii=False,
        )
    finally:
        conn.close()


def compute_paper_equity_snapshot(base_dir: str, prices_json: str) -> str:
    """Calcula patrimonio estimado y PnL flotante neto (exactamente igual al cierre real PAPER) sin modificar paper.db."""
    paper = json.loads(get_paper_summary(base_dir))
    if not paper.get("hasAccount"):
        return json.dumps({"hasAccount": False}, ensure_ascii=False)

    try:
        raw_prices = json.loads(prices_json) if prices_json else {}
        if not isinstance(raw_prices, dict):
            raw_prices = {}
    except Exception:
        raw_prices = {}

    cost_rate = COMMISSION_RATE + SLIPPAGE_RATE
    round_trip_cost_pct = round(cost_rate * 2.0 * 100.0, 3)
    cash = float(paper["availableCash"])
    total_mv = 0.0
    total_exit_cost = 0.0
    total_rt_cost = 0.0
    total_gross_unrealized = 0.0
    total_net_unrealized = 0.0
    fee_trap_count = 0
    valued_count = 0
    unvalued_count = 0
    details: list[dict[str, Any]] = []

    for p in paper["openPositions"]:
        pair = p["pair"]
        qty = float(p["quantity"])
        avg_entry = float(p["avgEntryPrice"])
        raw_price = raw_prices.get(pair)
        mark = float(raw_price) if isinstance(raw_price, (int, float)) and raw_price > 0 else None
        be_price = avg_entry * (1.0 + cost_rate) / max(1.0 - cost_rate, 1e-9)
        if mark is None:
            unvalued_count += 1
            details.append(
                {
                    "pair": pair,
                    "quantity": qty,
                    "avgEntryPrice": avg_entry,
                    "breakevenPrice": round(be_price, 4),
                    "markPrice": None,
                    "grossUnrealizedPnl": None,
                    "netUnrealizedPnl": None,
                    "inFeeTrap": False,
                }
            )
            continue
        mv = qty * mark
        entry_cost = qty * avg_entry * cost_rate
        exit_cost = mv * cost_rate
        rt_cost = entry_cost + exit_cost
        gross_unrealized = (mark - avg_entry) * qty
        net_unrealized = gross_unrealized - rt_cost
        in_trap = (mark > avg_entry) and (net_unrealized <= 0.0)
        if in_trap:
            fee_trap_count += 1
        total_mv += mv
        total_exit_cost += exit_cost
        total_rt_cost += rt_cost
        total_gross_unrealized += gross_unrealized
        total_net_unrealized += net_unrealized
        valued_count += 1
        details.append(
            {
                "pair": pair,
                "quantity": qty,
                "avgEntryPrice": avg_entry,
                "breakevenPrice": round(be_price, 4),
                "markPrice": round(mark, 4),
                "marketValue": round(mv, 2),
                "grossUnrealizedPnl": round(gross_unrealized, 4),
                "estimatedRoundTripCost": round(rt_cost, 4),
                "netUnrealizedPnl": round(net_unrealized, 4),
                "inFeeTrap": in_trap,
            }
        )

    estimated_equity = cash + total_mv - total_exit_cost if unvalued_count == 0 else None
    return json.dumps(
        {
            "hasAccount": True,
            "feeProfile": FEE_PROFILE,
            "roundTripCostPct": round_trip_cost_pct,
            "availableCash": round(cash, 2),
            "valuedPositionsCount": valued_count,
            "unvaluedPositionsCount": unvalued_count,
            "marketValueTotal": round(total_mv, 2),
            "estimatedExitCosts": round(total_exit_cost, 4),
            "estimatedRoundTripCosts": round(total_rt_cost, 4),
            "grossUnrealizedPnl": round(total_gross_unrealized, 4),
            "netUnrealizedPnl": round(total_net_unrealized, 4),
            "feeTrapCount": fee_trap_count,
            "estimatedEquity": round(estimated_equity, 2) if estimated_equity is not None else None,
            "positions": details,
        },
        ensure_ascii=False,
    )


def check_paper_order_risk(
    base_dir: str,
    pair: str,
    notional_usdt: float,
    ref_price: float,
    max_pair_pct: float = 0.25,
    max_total_pct: float = 0.60,
) -> str:
    """Evalúa riesgo pre-orden PAPER (efectivo, tope 25% por par y 60% exposición total) sin modificar paper.db."""
    if pair not in ALLOWED_PAIRS:
        return json.dumps({"ok": False, "insufficientCash": False, "requiresOverride": False, "reasons": ["Par no permitido."]}, ensure_ascii=False)
    if notional_usdt <= 0 or ref_price <= 0:
        return json.dumps({"ok": False, "insufficientCash": False, "requiresOverride": False, "reasons": ["Monto y precio deben ser positivos."]}, ensure_ascii=False)

    paper = json.loads(get_paper_summary(base_dir))
    if not paper.get("hasAccount"):
        return json.dumps({"ok": False, "insufficientCash": False, "requiresOverride": False, "reasons": ["Crea primero una cartera PAPER virtual."]}, ensure_ascii=False)

    cash = float(paper["availableCash"])
    cost_rate = COMMISSION_RATE + SLIPPAGE_RATE
    fee = float(notional_usdt) * COMMISSION_RATE
    slippage = float(notional_usdt) * SLIPPAGE_RATE
    entry_cost = fee + slippage
    round_trip_cost = float(notional_usdt) * cost_rate * 2.0
    round_trip_cost_pct = round(cost_rate * 2.0 * 100.0, 3)
    be_price = float(ref_price) * (1.0 + cost_rate) / max(1.0 - cost_rate, 1e-9)
    min_move_pct = ((be_price / float(ref_price)) - 1.0) * 100.0
    total_debit = float(notional_usdt) + entry_cost
    fee_tag = "BNB" if FEE_PROFILE == "bnb" else "Estándar"
    cost_summary = (
        f"Tarifa {fee_tag} {round_trip_cost_pct:.2f}% i/v: requiere subir +{min_move_pct:.2f}% "
        f"(a {be_price:.4f} USDT) para cubrir {round_trip_cost:.2f} USDT de costes fijos."
    )

    pair_basis = 0.0
    total_basis = 0.0
    for p in paper["openPositions"]:
        pos_val = float(p["quantity"]) * float(p["avgEntryPrice"])
        total_basis += pos_val
        if p["pair"] == pair:
            pair_basis += pos_val

    equity_basis = max(cash + total_basis, 1e-9)
    proj_pair_pct = ((pair_basis + float(notional_usdt)) / equity_basis) * 100.0
    proj_total_pct = ((total_basis + float(notional_usdt)) / equity_basis) * 100.0

    reasons: list[str] = []
    insufficient = total_debit > cash + 1e-9
    if insufficient:
        reasons.append(f"Efectivo insuficiente: requiere {total_debit:.2f} USDT (disponible {cash:.2f} USDT).")
    exceeds_pair = (pair_basis + float(notional_usdt)) / equity_basis > max_pair_pct + 1e-9
    if exceeds_pair:
        reasons.append(f"Exposición en {pair} subiría a {proj_pair_pct:.1f}% (límite {max_pair_pct * 100:.0f}%).")
    exceeds_total = (total_basis + float(notional_usdt)) / equity_basis > max_total_pct + 1e-9
    if exceeds_total:
        reasons.append(f"Exposición total subiría a {proj_total_pct:.1f}% (límite {max_total_pct * 100:.0f}%).")

    return json.dumps(
        {
            "ok": len(reasons) == 0,
            "insufficientCash": insufficient,
            "requiresOverride": (not insufficient) and (exceeds_pair or exceeds_total),
            "pair": pair,
            "notionalUsdt": round(float(notional_usdt), 2),
            "totalDebitUsdt": round(total_debit, 2),
            "feeProfile": FEE_PROFILE,
            "roundTripCostPct": round_trip_cost_pct,
            "estimatedEntryFeeUsdt": round(fee, 4),
            "estimatedEntrySlippageUsdt": round(slippage, 4),
            "estimatedEntryCostUsdt": round(entry_cost, 4),
            "estimatedRoundTripCostUsdt": round(round_trip_cost, 4),
            "breakevenPrice": round(be_price, 4),
            "minMoveToBreakevenPct": round(min_move_pct, 3),
            "costSummary": cost_summary,
            "pairExposurePct": round(proj_pair_pct, 1),
            "totalExposurePct": round(proj_total_pct, 1),
            "maxPairPct": round(max_pair_pct * 100.0, 1),
            "maxTotalPct": round(max_total_pct * 100.0, 1),
            "reasons": reasons,
        },
        ensure_ascii=False,
    )


def execute_paper_buy_cycle(base_dir: str, pair: str, notional_usdt: float, ref_price: float) -> str:
    """Ciclo atómico PAPER: intención → orden → fill → posición → validación contable antes de COMMIT."""
    if pair not in ALLOWED_PAIRS:
        raise ValueError("Par no permitido. Usa BTC/USDT, ETH/USDT o SOL/USDT.")
    if notional_usdt <= 0 or ref_price <= 0:
        raise ValueError("Monto y precio de referencia deben ser positivos.")

    conn = _open_db(base_dir, "paper")
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT id, initial_balance, virtual_deposits, available_cash FROM paper_accounts LIMIT 1"
        ).fetchone()
        if not row:
            conn.execute("ROLLBACK")
            raise ValueError("Crea primero una cartera PAPER virtual.")

        acc_id, initial_bal, deposits, cash = row
        gross = float(notional_usdt)
        fee = gross * COMMISSION_RATE
        slippage = gross * SLIPPAGE_RATE
        total_debit = gross + fee + slippage

        if total_debit > cash:
            conn.execute("ROLLBACK")
            raise ValueError(f"Efectivo PAPER insuficiente: requiere {total_debit:.2f} USDT y hay {cash:.2f} USDT.")

        qty = gross / float(ref_price)
        fill_price = float(ref_price) * (1.0 + SLIPPAGE_RATE)
        now = _now_iso()
        intent_id = _make_id("int")
        order_id = _make_id("ord")
        fill_id = _make_id("fil")

        conn.execute(
            """INSERT INTO paper_intents (id, account_id, pair, side, requested_notional, reason, status, created_at)
               VALUES (?, ?, ?, 'buy', ?, 'Simulación PAPER local', 'promoted', ?)""",
            (intent_id, acc_id, pair, gross, now),
        )
        conn.execute(
            """INSERT INTO paper_orders (id, intent_id, account_id, pair, side, quantity, ref_price, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'buy', ?, ?, 'filled', ?, ?)""",
            (order_id, intent_id, acc_id, pair, qty, float(ref_price), now, now),
        )
        conn.execute(
            """INSERT INTO paper_fills (id, order_id, account_id, pair, side, quantity, ref_price, fill_price, gross_notional, fee, slippage_cost, executed_at)
               VALUES (?, ?, ?, ?, 'buy', ?, ?, ?, ?, ?, ?, ?)""",
            (fill_id, order_id, acc_id, pair, qty, float(ref_price), fill_price, gross, fee, slippage, now),
        )

        pos = conn.execute(
            "SELECT id, quantity, avg_entry_price FROM paper_positions WHERE account_id = ? AND pair = ? AND status = 'open'",
            (acc_id, pair),
        ).fetchone()
        if pos:
            pos_id, old_qty, old_avg = pos
            new_qty = old_qty + qty
            new_avg = ((old_qty * old_avg) + (qty * float(ref_price))) / new_qty
            conn.execute(
                "UPDATE paper_positions SET quantity = ?, avg_entry_price = ? WHERE id = ?",
                (new_qty, new_avg, pos_id),
            )
        else:
            conn.execute(
                """INSERT INTO paper_positions (id, account_id, pair, quantity, avg_entry_price, realized_pnl, status, opened_at)
                   VALUES (?, ?, ?, ?, ?, 0, 'open', ?)""",
                (_make_id("pos"), acc_id, pair, qty, float(ref_price), now),
            )

        new_cash = cash - total_debit
        conn.execute(
            "UPDATE paper_accounts SET available_cash = ?, updated_at = ? WHERE id = ?",
            (new_cash, now, acc_id),
        )

        buys = conn.execute(
            "SELECT COALESCE(SUM(gross_notional), 0) FROM paper_fills WHERE account_id = ? AND side = 'buy'",
            (acc_id,),
        ).fetchone()[0]
        sells = conn.execute(
            "SELECT COALESCE(SUM(gross_notional), 0) FROM paper_fills WHERE account_id = ? AND side = 'sell'",
            (acc_id,),
        ).fetchone()[0]
        costs = conn.execute(
            "SELECT COALESCE(SUM(fee + slippage_cost), 0) FROM paper_fills WHERE account_id = ?",
            (acc_id,),
        ).fetchone()[0]
        eq = validate_paper_equation(initial_bal, deposits, buys, sells, costs, new_cash)
        if not eq["balanced"]:
            conn.execute("ROLLBACK")
            raise RuntimeError(f"Transacción revertida: ecuación contable descuadrada (dif {eq['difference']}).")

        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        conn.close()

    return get_paper_summary(base_dir)


def run_live_market_analysis(pair: str = "BTC/USDT", interval: str = "15m") -> str:
    """Consulta pública de solo lectura (sin claves privadas). Si falla, emite WAIT sin inventar precios."""
    if pair not in ALLOWED_PAIRS:
        return json.dumps({"available": False, "error": "Par no permitido.", "decision": "WAIT"})

    interval_ms_map = {"1m": 60_000, "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000}
    if interval not in interval_ms_map:
        return json.dumps({"available": False, "error": "Temporalidad no permitida.", "decision": "WAIT"})

    symbol = ALLOWED_PAIRS[pair]
    url = f"https://data-api.binance.vision/api/v3/klines?symbol={symbol}&interval={interval}&limit=100"
    now_ms = int(time.time() * 1000)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "TradingInteligente/1.0"})
        with urllib.request.urlopen(req, timeout=6) as resp:
            raw_rows = json.loads(resp.read().decode("utf-8"))
        candles = [
            {
                "openTime": r[0],
                "open": float(r[1]),
                "high": float(r[2]),
                "low": float(r[3]),
                "close": float(r[4]),
                "volume": float(r[5]),
                "closeTime": r[6],
            }
            for r in raw_rows
        ]
        filtered = ti_indicators.filter_closed_candles(candles, now_ms, interval_ms_map[interval])
        tech = ti_indicators.analyze_technicals(filtered["candles"])
        return json.dumps(
            {
                "available": True,
                "pair": pair,
                "interval": interval,
                "closedCount": len(filtered["candles"]),
                "freshnessOk": filtered["freshnessOk"],
                "integrityOk": filtered["integrityOk"],
                "gaps": filtered["gaps"],
                "lastClose": tech["lastClose"],
                "bias": tech["bias"],
                "indicators": tech["indicators"],
                "decision": "WAIT",
                "execution": "NOT_AUTHORIZED",
                "reason": "Evaluación técnica completada. Estrategias deshabilitadas hasta superar Holdout.",
            },
            ensure_ascii=False,
        )
    except Exception as exc:
        return json.dumps(
            {
                "available": False,
                "pair": pair,
                "interval": interval,
                "decision": "WAIT",
                "execution": "NOT_AUTHORIZED",
                "error": f"Sin conexión pública ({type(exc).__name__}); no se usan cotizaciones antiguas.",
            },
            ensure_ascii=False,
        )


def execute_paper_sell_cycle(
    base_dir: str,
    pair: str,
    ref_price: float,
    quantity: float | None = None,
) -> str:
    """Ciclo atómico de venta/cierre PAPER: intención → orden → fill → cierre/reducción → validación contable."""
    if pair not in ALLOWED_PAIRS:
        raise ValueError("Par no permitido. Usa BTC/USDT, ETH/USDT o SOL/USDT.")
    if ref_price <= 0:
        raise ValueError("El precio de referencia debe ser positivo.")
    if quantity is not None and quantity <= 0:
        raise ValueError("La cantidad a vender debe ser positiva.")

    conn = _open_db(base_dir, "paper")
    try:
        conn.execute("BEGIN IMMEDIATE")
        acc = conn.execute(
            "SELECT id, initial_balance, virtual_deposits, available_cash FROM paper_accounts LIMIT 1"
        ).fetchone()
        if not acc:
            conn.execute("ROLLBACK")
            raise ValueError("Crea primero una cartera PAPER virtual.")

        acc_id, initial_bal, deposits, cash = acc
        pos = conn.execute(
            "SELECT id, quantity, avg_entry_price, realized_pnl FROM paper_positions WHERE account_id = ? AND pair = ? AND status = 'open'",
            (acc_id, pair),
        ).fetchone()
        if not pos:
            conn.execute("ROLLBACK")
            raise ValueError(f"No hay posición abierta en {pair} para cerrar.")

        pos_id, open_qty, avg_entry, prior_realized = pos
        sell_qty = open_qty if quantity is None else float(quantity)
        if sell_qty > open_qty + 1e-12:
            conn.execute("ROLLBACK")
            raise ValueError(f"Cantidad insuficiente en {pair}: abierta {open_qty:.8f}, solicitada {sell_qty:.8f}.")
        if sell_qty >= open_qty - 1e-12:
            sell_qty = open_qty

        gross = sell_qty * float(ref_price)
        fee = gross * COMMISSION_RATE
        slippage = gross * SLIPPAGE_RATE
        net_credit = gross - fee - slippage
        fill_price = float(ref_price) * (1.0 - SLIPPAGE_RATE)
        # Include pro-rata entry costs (commission + slippage) so net realized PnL equals exact cash delta
        entry_costs = avg_entry * sell_qty * (COMMISSION_RATE + SLIPPAGE_RATE)
        leg_realized_pnl = (float(ref_price) - avg_entry) * sell_qty - entry_costs - fee - slippage
        now = _now_iso()

        intent_id = _make_id("int")
        order_id = _make_id("ord")
        fill_id = _make_id("fil")

        conn.execute(
            """INSERT INTO paper_intents (id, account_id, pair, side, requested_notional, reason, status, created_at)
               VALUES (?, ?, ?, 'sell', ?, 'Cierre PAPER local', 'promoted', ?)""",
            (intent_id, acc_id, pair, gross, now),
        )
        conn.execute(
            """INSERT INTO paper_orders (id, intent_id, account_id, pair, side, quantity, ref_price, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'sell', ?, ?, 'filled', ?, ?)""",
            (order_id, intent_id, acc_id, pair, sell_qty, float(ref_price), now, now),
        )
        conn.execute(
            """INSERT INTO paper_fills (id, order_id, account_id, pair, side, quantity, ref_price, fill_price, gross_notional, fee, slippage_cost, executed_at)
               VALUES (?, ?, ?, ?, 'sell', ?, ?, ?, ?, ?, ?, ?)""",
            (fill_id, order_id, acc_id, pair, sell_qty, float(ref_price), fill_price, gross, fee, slippage, now),
        )

        remaining_qty = open_qty - sell_qty
        if remaining_qty <= 1e-12:
            conn.execute(
                """UPDATE paper_positions
                   SET quantity = 0, realized_pnl = ?, status = 'closed', closed_at = ?
                   WHERE id = ?""",
                (prior_realized + leg_realized_pnl, now, pos_id),
            )
        else:
            conn.execute(
                """UPDATE paper_positions
                   SET quantity = ?, realized_pnl = ?
                   WHERE id = ?""",
                (remaining_qty, prior_realized + leg_realized_pnl, pos_id),
            )

        new_cash = cash + net_credit
        conn.execute(
            "UPDATE paper_accounts SET available_cash = ?, updated_at = ? WHERE id = ?",
            (new_cash, now, acc_id),
        )

        buys = conn.execute(
            "SELECT COALESCE(SUM(gross_notional), 0) FROM paper_fills WHERE account_id = ? AND side = 'buy'",
            (acc_id,),
        ).fetchone()[0]
        sells = conn.execute(
            "SELECT COALESCE(SUM(gross_notional), 0) FROM paper_fills WHERE account_id = ? AND side = 'sell'",
            (acc_id,),
        ).fetchone()[0]
        costs = conn.execute(
            "SELECT COALESCE(SUM(fee + slippage_cost), 0) FROM paper_fills WHERE account_id = ?",
            (acc_id,),
        ).fetchone()[0]
        eq = validate_paper_equation(initial_bal, deposits, buys, sells, costs, new_cash)
        if not eq["balanced"]:
            conn.execute("ROLLBACK")
            raise RuntimeError(f"Transacción revertida: ecuación contable descuadrada (dif {eq['difference']}).")

        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        conn.close()

    return get_paper_summary(base_dir)


def _ensure_default_jobs(conn: sqlite3.Connection, now: str) -> None:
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


_JOB_RUN_LOCK = threading.Lock()
_ACTIVE_JOB_KEYS: set[tuple[str, str]] = set()


def run_scheduled_job(
    base_dir: str,
    job_id: str,
    kind: str,
    pair: str = "BTC/USDT",
    trigger_source: str = "workmanager",
) -> str:
    """Ejecuta una tarea programada (ligera o completa) y registra su resultado real en security.db."""
    if kind not in ("lightweight_check", "full_analysis"):
        raise ValueError("Tipo de tarea no válido.")
    safe_pair = pair if pair in ALLOWED_PAIRS else "BTC/USDT"
    job_key = (os.path.abspath(base_dir), job_id)
    with _JOB_RUN_LOCK:
        if job_key in _ACTIVE_JOB_KEYS:
            return json.dumps(
                {
                    "executionId": None,
                    "jobId": job_id,
                    "kind": kind,
                    "pair": safe_pair,
                    "triggerSource": trigger_source,
                    "status": "skipped",
                    "summary": "Tarea ya en ejecución; se omite solape para proteger SQLite.",
                    "finishedAt": _now_iso(),
                },
                ensure_ascii=False,
            )
        _ACTIVE_JOB_KEYS.add(job_key)
    try:
        return _run_scheduled_job_locked(base_dir, job_id, kind, safe_pair, trigger_source)
    finally:
        with _JOB_RUN_LOCK:
            _ACTIVE_JOB_KEYS.discard(job_key)


def _run_scheduled_job_locked(
    base_dir: str,
    job_id: str,
    kind: str,
    safe_pair: str,
    trigger_source: str,
) -> str:
    started_at = _now_iso()
    exec_id = _make_id("exe")

    sec_conn = _open_db(base_dir, "security")
    try:
        _ensure_default_jobs(sec_conn, started_at)
        sec_conn.execute(
            """INSERT OR IGNORE INTO scheduled_jobs
               (id, kind, label, pair, interval_minutes, enabled, updated_at)
               VALUES (?, ?, ?, ?, ?, 1, ?)""",
            (
                job_id,
                kind,
                "Comprobación ligera" if kind == "lightweight_check" else "Análisis completo",
                safe_pair,
                15 if kind == "lightweight_check" else 60,
                started_at,
            ),
        )
        cfg_row = sec_conn.execute(
            "SELECT enabled, pair FROM scheduled_jobs WHERE id = ?",
            (job_id,),
        ).fetchone()
        if cfg_row:
            is_enabled = bool(cfg_row[0])
            db_pair = cfg_row[1]
            if trigger_source == "workmanager" and db_pair in ALLOWED_PAIRS:
                safe_pair = db_pair
            if trigger_source == "workmanager" and not is_enabled:
                sec_conn.commit()
                return json.dumps(
                    {
                        "executionId": None,
                        "jobId": job_id,
                        "kind": kind,
                        "pair": safe_pair,
                        "triggerSource": trigger_source,
                        "status": "skipped",
                        "summary": "Tarea pausada por el usuario (sin uso de red ni CPU).",
                        "finishedAt": _now_iso(),
                    },
                    ensure_ascii=False,
                )
        sec_conn.execute(
            """INSERT INTO job_executions (id, job_id, kind, trigger_source, status, started_at, summary)
               VALUES (?, ?, ?, ?, 'running', ?, 'En ejecución...')""",
            (exec_id, job_id, kind, trigger_source, started_at),
        )
        sec_conn.commit()
    finally:
        sec_conn.close()

    status = "completed"
    summary = ""
    try:
        if kind == "lightweight_check":
            diag = json.loads(initialize_and_diagnose(base_dir, recover_running=False))
            paper_sum = json.loads(get_paper_summary(base_dir))
            eq_label = (
                "cuadrada"
                if (not paper_sum.get("hasAccount") or paper_sum["invariant"]["balanced"])
                else "DESCUADRADA"
            )
            summary = f"SQLite×3 {diag['state']} · Cartera {eq_label} · WAIT."
            if diag["state"] == "ERROR":
                status = "failed"
        else:
            analysis = json.loads(run_live_market_analysis(safe_pair, "15m"))
            if analysis.get("available"):
                atr_val = (analysis.get("indicators") or {}).get("atr14")
                rp = compute_paper_risk_plan(analysis.get("lastClose"), atr_val)
                if rp:
                    fee_tag = "BNB" if FEE_PROFILE == "bnb" else "Estándar"
                    gate_tag = "APROBADA" if rp["passesCostGate"] else "BLOQUEADA"
                    summary = (
                        f"{safe_pair} {analysis['lastClose']} USDT · Sesgo {analysis['bias']} · "
                        f"Costes [{gate_tag}] (SL {rp['netSlPct']:+.2f}% / TP2 {rp['netTp2Pct']:+.2f}% · "
                        f"{fee_tag} {rp['roundTripCostPct']}%) · WAIT."
                    )
                else:
                    summary = f"{safe_pair} {analysis['lastClose']} USDT · Sesgo {analysis['bias']} · WAIT."
            else:
                status = "skipped"
                summary = f"Sin red pública para {safe_pair}; WAIT sin caché antiguo."
    except Exception as exc:
        status = "failed"
        summary = f"Error ejecutando tarea: {type(exc).__name__}"

    finished_at = _now_iso()
    sec_conn = _open_db(base_dir, "security")
    try:
        sec_conn.execute(
            """UPDATE job_executions
               SET status = ?, finished_at = ?, summary = ?
               WHERE id = ?""",
            (status, finished_at, summary, exec_id),
        )
        sec_conn.execute(
            """UPDATE scheduled_jobs
               SET last_run_at = ?, last_status = ?, last_summary = ?, updated_at = ?
               WHERE id = ?""",
            (finished_at, status, summary, finished_at, job_id),
        )
        sec_conn.execute(
            """INSERT INTO audit_events (id, timestamp, category, severity, message, detail)
               VALUES (?, ?, 'automation', ?, ?, ?)""",
            (
                _make_id("aud"),
                finished_at,
                "warning" if status in ("failed", "skipped") else "info",
                f"Tarea {kind} ({trigger_source}): {status}",
                summary,
            ),
        )
        sec_conn.commit()
    finally:
        sec_conn.close()

    return json.dumps(
        {
            "executionId": exec_id,
            "jobId": job_id,
            "kind": kind,
            "pair": safe_pair,
            "triggerSource": trigger_source,
            "status": status,
            "summary": summary,
            "finishedAt": finished_at,
        },
        ensure_ascii=False,
    )


def get_automation_summary(base_dir: str) -> str:
    """Devuelve el estado persistido de tareas programadas y las últimas ejecuciones."""
    sec_conn = _open_db(base_dir, "security")
    try:
        _ensure_default_jobs(sec_conn, _now_iso())
        sec_conn.commit()
        jobs = sec_conn.execute(
            """SELECT id, kind, label, pair, interval_minutes, enabled, last_run_at, last_status, last_summary
               FROM scheduled_jobs ORDER BY interval_minutes ASC"""
        ).fetchall()
        recent = sec_conn.execute(
            """SELECT job_id, kind, trigger_source, status, started_at, summary
               FROM job_executions ORDER BY started_at DESC LIMIT 5"""
        ).fetchall()
        return json.dumps(
            {
                "jobs": [
                    {
                        "id": j[0],
                        "kind": j[1],
                        "label": j[2],
                        "pair": j[3],
                        "intervalMinutes": j[4],
                        "enabled": bool(j[5]),
                        "lastRunAt": j[6],
                        "lastStatus": j[7],
                        "lastSummary": j[8],
                    }
                    for j in jobs
                ],
                "recentExecutions": [
                    {
                        "jobId": r[0],
                        "kind": r[1],
                        "triggerSource": r[2],
                        "status": r[3],
                        "startedAt": r[4],
                        "summary": r[5],
                    }
                    for r in recent
                ],
            },
            ensure_ascii=False,
        )
    finally:
        sec_conn.close()


def set_scheduled_job_enabled(base_dir: str, job_id: str, enabled: bool) -> str:
    """Activa o pausa una tarea programada en security.db y audita el cambio."""
    now = _now_iso()
    sec_conn = _open_db(base_dir, "security")
    try:
        _ensure_default_jobs(sec_conn, now)
        row = sec_conn.execute("SELECT label FROM scheduled_jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            raise ValueError("Tarea programada no encontrada.")
        flag = 1 if bool(enabled) else 0
        sec_conn.execute(
            "UPDATE scheduled_jobs SET enabled = ?, updated_at = ? WHERE id = ?",
            (flag, now, job_id),
        )
        sec_conn.execute(
            """INSERT INTO audit_events (id, timestamp, category, severity, message, detail)
               VALUES (?, ?, 'automation', 'info', ?, ?)""",
            (
                _make_id("aud"),
                now,
                f"Tarea {row[0]} {'reactivada' if flag else 'pausada'}",
                f"job_id={job_id} · enabled={bool(flag)}",
            ),
        )
        sec_conn.commit()
    finally:
        sec_conn.close()
    return get_automation_summary(base_dir)


def set_scheduled_job_pair(base_dir: str, job_id: str, pair: str) -> str:
    """Actualiza el par objetivo de una tarea programada (BTC/ETH/SOL) y audita el cambio."""
    if pair not in ALLOWED_PAIRS:
        raise ValueError("Par no permitido. Usa BTC/USDT, ETH/USDT o SOL/USDT.")
    now = _now_iso()
    sec_conn = _open_db(base_dir, "security")
    try:
        _ensure_default_jobs(sec_conn, now)
        row = sec_conn.execute("SELECT label FROM scheduled_jobs WHERE id = ?", (job_id,)).fetchone()
        if not row:
            raise ValueError("Tarea programada no encontrada.")
        sec_conn.execute(
            "UPDATE scheduled_jobs SET pair = ?, updated_at = ? WHERE id = ?",
            (pair, now, job_id),
        )
        sec_conn.execute(
            """INSERT INTO audit_events (id, timestamp, category, severity, message, detail)
               VALUES (?, ?, 'automation', 'info', ?, ?)""",
            (
                _make_id("aud"),
                now,
                f"Par de tarea {row[0]} cambiado a {pair}",
                f"job_id={job_id} · pair={pair}",
            ),
        )
        sec_conn.commit()
    finally:
        sec_conn.close()
    return get_automation_summary(base_dir)


def build_diagnostic_export(base_dir: str, pair: str = "BTC/USDT") -> str:
    """Genera un informe de diagnóstico en texto plano (sin secretos) listo para copiar."""
    diag = json.loads(initialize_and_diagnose(base_dir, recover_running=False))
    paper = json.loads(get_paper_summary(base_dir))
    auto = json.loads(get_automation_summary(base_dir))
    holdout_check = evaluate_holdout_mutation(True, "holdout")
    safe_pair = pair if pair in ALLOWED_PAIRS else "BTC/USDT"

    lines = [
        "=== REPORTE TRADING INTELIGENTE ===",
        f"App: {diag['appId']} v{diag['appVersion']}",
        f"Fecha UTC: {diag['checkedAt']}",
        f"Estado: {diag['state']} | Modo: {diag['mode']} | Órdenes reales: {diag['allowsRealOrders']}",
        f"Par seleccionado: {safe_pair}",
        f"Interrumpidas recuperadas: {diag['interruptedRecovered']}",
        "",
        "[BASES SQLITE]",
    ]
    for db in diag["databases"]:
        ok_str = "OK" if (db["integrityOk"] and db["foreignKeysOk"]) else "ERROR"
        lines.append(
            f"- {db['fileName']}: v{db['schemaVersion']}/{db['expectedVersion']} | {ok_str} | {db['sizeBytes']} B"
        )

    lines.append("")
    lines.append("[HOLDOUT Y SUPERVISOR]")
    lines.append(
        f"- Holdout bloqueado: {'SI' if not holdout_check['allowed'] else 'NO'}"
    )
    sup = diag["supervisor"]
    lines.append(
        f"- Supervisor base: {sup['decision']} ({sup['execution']}) | Agentes: {len(sup['agents'])}"
    )

    lines.append("")
    lines.append("[CARTERA PAPER]")
    if not paper.get("hasAccount"):
        lines.append("- Sin cuenta virtual creada todavía.")
    else:
        eq = paper["invariant"]
        lines.append(
            f"- Cuenta: {paper['name']} | Inicial: {paper['initialBalance']} USDT | Efectivo: {paper['availableCash']} USDT"
        )
        lines.append(
            f"- Costes: {paper['totalCosts']} USDT | PnL realizado: {paper['realizedPnlTotal']} USDT"
        )
        lines.append(
            f"- Fills: {paper['fillsCount']} | Abiertas: {len(paper['openPositions'])} | Cerradas: {paper['closedPositionsCount']}"
        )
        for p in paper["openPositions"]:
            lines.append(
                f"  * Abierta {p['pair']}: {p['quantity']} @ {p['avgEntryPrice']}"
            )
        lines.append(
            f"- Ecuación contable: {'CUADRADA' if eq['balanced'] else 'ERROR'} (dif {eq['difference']})"
        )
        hist = json.loads(get_paper_history(base_dir, 5))
        st_p = hist.get("stats") or {}
        if st_p.get("closedTrades", 0) > 0:
            lines.append(
                f"- Rendimiento cerrado ({st_p['closedTrades']} ops): acierto {st_p['winRatePct']}% ({st_p['wins']}G/{st_p['losses']}P) | PF {st_p['profitFactor']} | exp {st_p['expectancyUsdt']} USDT | racha neg {st_p['maxConsecutiveLosses']}"
            )
            extra_cost_audit = f" | efectivo {st_p.get('effectiveCostPct', 0.0)}% del volumen"
            if st_p.get("grossRealizedPnlUsdt") is not None:
                extra_cost_audit += f" | bruto {st_p['grossRealizedPnlUsdt']} → neto {st_p['netRealizedPnlUsdt']} USDT"
                if st_p.get("costShareOfGrossPct") is not None:
                    extra_cost_audit += f" ({st_p['costShareOfGrossPct']}% del bruto)"
                if st_p.get("flippedByFees"):
                    extra_cost_audit += " [⚠ TRAMPA DE COMISIÓN]"
            lines.append(
                f"- Desglose costes: comisiones {st_p['totalFeesUsdt']} USDT | deslizamiento {st_p['totalSlippageUsdt']} USDT{extra_cost_audit}"
            )
        fp = _fee_profile_payload()
        lines.append(
            f"- Perfil comisiones activo: {fp['label']} ({fp['commissionRatePct']}% com. + {fp['slippageRatePct']}% desliz. = {fp['roundTripCostPct']}% ida/vuelta)"
        )
        if hist["fills"]:
            lines.append("- Últimos fills:")
            for fl in hist["fills"]:
                cost_fl = round(fl["fee"] + fl["slippageCost"], 4)
                lines.append(
                    f"  * [{fl['side'].upper()}] {fl['pair']} {fl['quantity']} @ {fl['fillPrice']} (coste {cost_fl} USDT) · {fl['executedAt']}"
                )

    lines.append("")
    lines.append("[AUTOMATIZACIÓN WORKMANAGER]")
    for j in auto["jobs"]:
        st = j["lastStatus"] if j["lastStatus"] is not None else "pendiente"
        sm = j["lastSummary"] if j["lastSummary"] is not None else "Sin ejecuciones aún"
        lines.append(f"- {j['label']} ({j['intervalMinutes']}m): {st} | {sm}")

    if auto["recentExecutions"]:
        lines.append("- Últimas ejecuciones:")
        for ex in auto["recentExecutions"]:
            lines.append(
                f"  * [{ex['status']}] {ex['kind']} ({ex['triggerSource']}) {ex['startedAt']}: {ex['summary']}"
            )

    ev = json.loads(get_evidence_summary(base_dir))
    lines.append("")
    lines.append("[EVIDENCIAS WALK-FORWARD]")
    if not ev.get("hasEvidence"):
        lines.append("- Sin evaluaciones walk-forward ejecutadas aún.")
    else:
        lines.append(
            f"- Registros: {ev['evidenceCount']} splits | Auditorías Holdout: {ev['holdoutAuditCount']} | Ranking: solo OOS"
        )
        items = ev.get("strategies") or []
        if items:
            for item in items:
                lines.append(
                    f"- {item['id']} ({item['pair']} {item['interval']}): {item['verdict']} | Estado: {item['status']} | Holdout bloqueado: {'SI' if item['holdoutLocked'] else 'NO'}"
                )
                for sp_name in ("in_sample", "out_of_sample", "holdout"):
                    sp = item["splits"].get(sp_name)
                    if sp:
                        streak = sp.get("maxConsecutiveLosses", 0)
                        exp_pct = sp.get("expectancyPct", 0.0)
                        sh = sp.get("sharpeLike", 0.0)
                        bh = sp.get("buyHoldReturnPct", 0.0)
                        alpha = sp.get("alphaVsHoldPct", 0.0)
                        trap_n = int(sp.get("feeTrapTrades", 0))
                        flipped = bool(sp.get("flippedByFees", False))
                        fee_flag = ""
                        if flipped:
                            fee_flag = f" | [⚠ COMISIÓN bruto {sp.get('grossReturnPct', 0.0)}%]"
                        elif trap_n > 0:
                            fee_flag = f" | trampas com. {trap_n}"
                        lines.append(
                            f"  * {sp_name}: {sp['trades']} ops | neto {sp['netReturnPct']}% | BH {bh}% | α {alpha}% | PF {sp['profitFactor']} | DD {sp['maxDrawdownPct']}% | exp {exp_pct}% | racha {streak} | SR {sh}{fee_flag}"
                        )
        else:
            st = ev["latestStrategy"]
            lines.append(
                f"- Estrategia: {st['id']} v{st['version']} | Estado: {st['status']} | Holdout bloqueado: {'SI' if st['holdoutLocked'] else 'NO'}"
            )
            for sp_name in ("in_sample", "out_of_sample", "holdout"):
                sp = ev["latestSplits"].get(sp_name)
                if sp:
                    lines.append(
                        f"  * {sp_name}: {sp['trades']} ops | neto {sp['netReturnPct']}% | PF {sp['profitFactor']} | DD {sp['maxDrawdownPct']}%"
                    )

    backup_dir = os.path.join(os.path.dirname(os.path.abspath(base_dir)), "backups")
    bk = ti_backup.get_backup_summary(backup_dir)
    lines.append("")
    lines.append("[RESPALDO LOCAL]")
    if not bk.get("hasBackup"):
        lines.append("- Sin respaldo local creado aún.")
    elif bk.get("error"):
        lines.append(f"- Estado respaldo: ERROR ({bk['error']})")
    else:
        sha_short = (bk.get("manifestSha256") or "")[:12]
        lines.append(
            f"- Archivo: {bk['fileName']} | {bk['backupFileBytes']} B | SHA-256: {sha_short}..."
        )
        lines.append(
            f"- Fecha: {bk.get('createdAt')} | Cifrado externo: {'SI' if bk.get('encrypted') else 'NO (solo almacenamiento privado)'}"
        )

    audit = json.loads(get_audit_log_summary(base_dir, 8))
    lines.append("")
    lines.append("[AUDITORÍA RECIENTE]")
    if not audit["events"]:
        lines.append("- Sin eventos de auditoría registrados aún.")
    else:
        for ev_row in audit["events"]:
            lines.append(
                f"- [{ev_row['severity']}] {ev_row['category']} · {ev_row['timestamp']}: {ev_row['message']}"
            )

    return "\n".join(lines)


def evaluate_multitimeframe_alignment(biases: dict[str, str]) -> str:
    """Determina si 4h, 1h, 15m y 5m coinciden (4h+1h definen el contexto macro)."""
    tfs = [tf for tf in ("4h", "1h", "15m", "5m") if tf in biases] if "4h" in biases else ["1h", "15m", "5m"]
    vals = [biases.get(tf, "UNKNOWN") for tf in tfs]
    if any(v == "UNKNOWN" for v in vals):
        return "UNKNOWN"
    if all(v == "BULLISH" for v in vals):
        return "ALIGNED_BULLISH"
    if all(v == "BEARISH" for v in vals):
        return "ALIGNED_BEARISH"
    if vals[0] == vals[1] and vals[0] in ("BULLISH", "BEARISH"):
        return f"PARTIAL_{vals[0]}"
    return "MIXED"


def compute_paper_risk_plan(
    last_close: float | None,
    atr14: float | None,
    account_equity: float = 10000.0,
    risk_pct: float = 0.01,
    max_pair_pct: float = 0.25,
) -> dict[str, Any] | None:
    """Calcula niveles educativos PAPER basados en ATR14 (SL 1.5x, TP1 2x, TP2 3x) con costes ida/vuelta.
    Nunca ejecuta órdenes ni sustituye la aprobación de Holdout."""
    if last_close is None or atr14 is None or last_close <= 0 or atr14 <= 0:
        return None
    price = float(last_close)
    atr = float(atr14)
    equity = max(float(account_equity), 0.0)
    cost_side = COMMISSION_RATE + SLIPPAGE_RATE
    round_trip_cost_rate = cost_side * 2.0
    cost_abs = price * round_trip_cost_rate
    breakeven_price = price * (1.0 + cost_side) / (1.0 - cost_side)
    breakeven_pct = ((breakeven_price - price) / price) * 100.0

    sl_dist = atr * 1.5
    tp1_dist = atr * 2.0
    tp2_dist = atr * 3.0

    stop_price = max(0.0, price - sl_dist)
    tp1_price = price + tp1_dist
    tp2_price = price + tp2_dist

    # Riesgo/recompensa neto tras descontar comisión y deslizamiento ida/vuelta
    net_loss_at_sl = sl_dist + cost_abs
    net_gain_at_tp1 = tp1_dist - cost_abs
    net_gain_at_tp2 = tp2_dist - cost_abs
    net_rr_tp1 = round(net_gain_at_tp1 / net_loss_at_sl, 2) if net_loss_at_sl > 0 else 0.0
    net_rr_tp2 = round(net_gain_at_tp2 / net_loss_at_sl, 2) if net_loss_at_sl > 0 else 0.0

    net_sl_pct = -round((net_loss_at_sl / price) * 100.0, 2)
    net_tp1_pct = round((net_gain_at_tp1 / price) * 100.0, 2)
    net_tp2_pct = round((net_gain_at_tp2 / price) * 100.0, 2)
    if net_rr_tp2 >= 1.5:
        rr_verdict = "FAVORABLE"
    elif net_rr_tp2 >= 1.2:
        rr_verdict = "MODERADO"
    else:
        rr_verdict = "ESTRECHO"

    clears_tp1 = net_gain_at_tp1 > 0.0
    clears_tp2 = net_gain_at_tp2 > 0.0
    min_recommended_move_pct = round(round_trip_cost_rate * 1.5 * 100.0, 3)
    atr_pct_val = (atr / price) * 100.0
    passes_cost_gate = (atr_pct_val >= min_recommended_move_pct) and clears_tp1 and (net_rr_tp2 >= 1.2)
    fee_tag = "BNB" if FEE_PROFILE == "bnb" else "Estándar"
    rt_pct_disp = round(round_trip_cost_rate * 100.0, 3)
    if passes_cost_gate:
        cost_gate_reason = f"OK: supera costes fijos {fee_tag} ({rt_pct_disp}%) con margen neto."
    elif not clears_tp1:
        cost_gate_reason = f"BLOQUEADO: TP1 ({net_tp1_pct:+.2f}%) no cubre costes fijos {fee_tag} ({rt_pct_disp}%)."
    elif atr_pct_val < min_recommended_move_pct:
        cost_gate_reason = f"BLOQUEADO: ATR14 {atr_pct_val:.3f}% bajo mínimo {min_recommended_move_pct}% ({fee_tag})."
    else:
        cost_gate_reason = f"BLOQUEADO: RR neto TP2 {net_rr_tp2} insuficiente (<1.20) frente a costes {fee_tag} ({rt_pct_disp}%)."

    # Tamaño sugerido arriesgando risk_pct del capital, limitado al tope de 25% por par
    risk_usdt = equity * float(risk_pct)
    stop_pct_with_costs = net_loss_at_sl / price
    raw_notional = (risk_usdt / stop_pct_with_costs) if stop_pct_with_costs > 0 else 0.0
    cap_notional = equity * float(max_pair_pct)
    suggested_notional = min(raw_notional, cap_notional)

    return {
        "available": True,
        "reference": "LONG_EDUCATIONAL_PAPER",
        "feeProfile": FEE_PROFILE,
        "entryPrice": round(price, 4),
        "atr14": round(atr, 4),
        "breakevenPrice": round(breakeven_price, 4),
        "breakevenPct": round(breakeven_pct, 3),
        "stopPrice": round(stop_price, 4),
        "stopPct": round((sl_dist / price) * 100.0, 2),
        "grossSlPct": -round((sl_dist / price) * 100.0, 2),
        "grossTp1Pct": round((tp1_dist / price) * 100.0, 2),
        "grossTp2Pct": round((tp2_dist / price) * 100.0, 2),
        "netSlPct": net_sl_pct,
        "netTp1Pct": net_tp1_pct,
        "netTp2Pct": net_tp2_pct,
        "tp1Price": round(tp1_price, 4),
        "tp2Price": round(tp2_price, 4),
        "roundTripCostPct": rt_pct_disp,
        "minRecommendedMovePct": min_recommended_move_pct,
        "clearsFixedCostsTp1": clears_tp1,
        "clearsFixedCostsTp2": clears_tp2,
        "passesCostGate": passes_cost_gate,
        "costGateReason": cost_gate_reason,
        "netRrToTp1": net_rr_tp1,
        "netRrToTp2": net_rr_tp2,
        "riskRewardVerdict": rr_verdict,
        "riskAmountUsdt": round(risk_usdt, 2),
        "suggestedNotionalUsdt": round(suggested_notional, 2),
        "cappedByPairLimit": raw_notional > cap_notional + 1e-9,
    }


def build_live_six_agent_report(pair: str, tf_results: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Evalúa los 6 agentes independientes con datos cerrados multitemporales (4h/1h/15m/5m, fail-closed)."""
    tfs = [tf for tf in ("4h", "1h", "15m", "5m") if tf in tf_results]
    if not tfs:
        tfs = ["4h", "1h", "15m", "5m"]

    all_fresh = all(
        tf_results.get(tf, {}).get("freshnessOk", False)
        and tf_results.get(tf, {}).get("integrityOk", False)
        for tf in tfs
    )
    biases = {tf: tf_results.get(tf, {}).get("bias", "UNKNOWN") for tf in tfs}
    alignment = evaluate_multitimeframe_alignment(biases)

    ref_15m = tf_results.get("15m", {})
    last_close = ref_15m.get("lastClose") or tf_results.get("1h", {}).get("lastClose")
    atr14 = (ref_15m.get("indicators") or {}).get("atr14")
    round_trip_cost_pct = round((COMMISSION_RATE + SLIPPAGE_RATE) * 2 * 100, 3)
    atr_pct = round((atr14 / last_close) * 100, 3) if (atr14 and last_close and last_close > 0) else None
    cost_edge_ok = (atr_pct is not None) and (atr_pct >= round_trip_cost_pct * 1.5)
    risk_plan = compute_paper_risk_plan(last_close, atr14)

    gaps_total = sum(int(tf_results.get(tf, {}).get("gaps", 0)) for tf in tfs)
    tf_label = "/".join(tfs)
    mercado_detail = (
        f"{tf_label} frescos · huecos: {gaps_total}."
        if all_fresh
        else f"Calidad parcial o atraso ({tf_label}) · huecos: {gaps_total}."
    )
    ind_15m = ref_15m.get("indicators") or {}
    tecnico_detail = (
        f"15m {biases.get('15m', 'UNKNOWN')} · RSI14 {ind_15m.get('rsi14')} · EMA20 {ind_15m.get('ema20')} · EMA50 {ind_15m.get('ema50')}."
    )
    mtf_parts = " · ".join(f"{tf}={biases[tf]}" for tf in tfs)
    mtf_detail = f"{mtf_parts} → {alignment}."
    oportunidades_detail = "Sin señal operable: estrategias deshabilitadas (Holdout bloqueado)."
    riesgo_ok = cost_edge_ok and (risk_plan is None or bool(risk_plan.get("passesCostGate", False)))
    riesgo_detail = (
        f"ATR14 {atr_pct}% vs coste ida/vuelta {round_trip_cost_pct}% ({'OK' if riesgo_ok else 'ESTRECHO'})."
        if atr_pct is not None
        else f"ATR14 no disponible · coste ida/vuelta {round_trip_cost_pct}%."
    )
    if risk_plan is not None:
        riesgo_detail = f"{riesgo_detail} {risk_plan['costGateReason']}"
    supervisor_detail = "WAIT / NOT_AUTHORIZED (ninguna estrategia aprobada en Holdout)."
    fee_tag = "BNB" if FEE_PROFILE == "bnb" else "Estándar"
    if risk_plan:
        scenario_summary = (
            f"WAIT / NOT_AUTHORIZED ({mtf_parts}). "
            f"Escenario ref. compra PAPER ({fee_tag} {round_trip_cost_pct}% ida/vuelta): "
            f"BE +{risk_plan['breakevenPct']:.3f}% | "
            f"SL neto {risk_plan['netSlPct']:+.2f}% | "
            f"TP1 neto {risk_plan['netTp1Pct']:+.2f}% | "
            f"TP2 neto {risk_plan['netTp2Pct']:+.2f}% "
            f"(RR neto {risk_plan['netRrToTp2']} · {risk_plan['riskRewardVerdict']}). "
            f"{risk_plan['costGateReason']}"
        )
    else:
        scenario_summary = (
            f"WAIT / NOT_AUTHORIZED ({mtf_parts}). ATR14 no disponible para estimar porcentajes netos."
        )

    return {
        "pair": pair,
        "executedAt": _now_iso(),
        "contractVersion": CONTRACT_VERSION,
        "mode": "PAPER",
        "feeProfile": FEE_PROFILE,
        "alignment": alignment,
        "lastClose": last_close,
        "atrPct": atr_pct,
        "roundTripCostPct": round_trip_cost_pct,
        "costEdgeOk": cost_edge_ok,
        "riskPlan": risk_plan,
        "scenarioSummary": scenario_summary,
        "decision": "WAIT",
        "strategy": "DISABLED",
        "execution": "NOT_AUTHORIZED",
        "canExecuteRealOrders": False,
        "agents": [
            {"id": "mercado", "ok": all_fresh, "detail": mercado_detail},
            {"id": "tecnico", "ok": biases.get("15m", "UNKNOWN") != "UNKNOWN", "detail": tecnico_detail},
            {"id": "multitemporal", "ok": alignment in ("ALIGNED_BULLISH", "ALIGNED_BEARISH"), "detail": mtf_detail},
            {"id": "oportunidades", "ok": True, "detail": oportunidades_detail},
            {"id": "riesgo", "ok": riesgo_ok, "detail": riesgo_detail},
            {"id": "supervisor", "ok": True, "detail": supervisor_detail},
        ],
    }


def build_chart_series(candles: list[dict[str, Any]], max_bars: int = 48) -> dict[str, Any]:
    """Genera las últimas velas cerradas y series alineadas EMA20/EMA50 para el gráfico nativo Android."""
    if not candles:
        return {"candles": [], "ema20": [], "ema50": []}
    closes = [float(c["close"]) for c in candles]
    e20_raw = ti_indicators.ema_series(closes, 20)
    e50_raw = ti_indicators.ema_series(closes, 50)
    # Pad leading values with None so indices match candles 1:1
    e20_full: list[float | None] = [None] * (len(candles) - len(e20_raw)) + [round(x, 4) for x in e20_raw]
    e50_full: list[float | None] = [None] * (len(candles) - len(e50_raw)) + [round(x, 4) for x in e50_raw]
    start = max(0, len(candles) - max_bars)
    return {
        "candles": [
            {
                "o": round(float(c["open"]), 4),
                "h": round(float(c["high"]), 4),
                "l": round(float(c["low"]), 4),
                "c": round(float(c["close"]), 4),
            }
            for c in candles[start:]
        ],
        "ema20": e20_full[start:],
        "ema50": e50_full[start:],
    }


def run_multitimeframe_analysis(pair: str = "BTC/USDT") -> str:
    """Consulta pública de solo lectura en 4h, 1h, 15m y 5m y evalúa los 6 agentes independientes."""
    if pair not in ALLOWED_PAIRS:
        return json.dumps({"available": False, "error": "Par no permitido.", "decision": "WAIT"})

    intervals = [("4h", 14_400_000), ("1h", 3_600_000), ("15m", 900_000), ("5m", 300_000)]
    symbol = ALLOWED_PAIRS[pair]
    now_ms = int(time.time() * 1000)
    tf_results: dict[str, dict[str, Any]] = {}
    chart_by_tf: dict[str, dict[str, Any]] = {}
    chart_payload: dict[str, Any] = {"candles": [], "ema20": [], "ema50": []}

    try:
        for interval, interval_ms in intervals:
            url = f"https://data-api.binance.vision/api/v3/klines?symbol={symbol}&interval={interval}&limit=100"
            req = urllib.request.Request(url, headers={"User-Agent": "TradingInteligente/1.0"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                raw_rows = json.loads(resp.read().decode("utf-8"))
            candles = [
                {
                    "openTime": r[0],
                    "open": float(r[1]),
                    "high": float(r[2]),
                    "low": float(r[3]),
                    "close": float(r[4]),
                    "volume": float(r[5]),
                    "closeTime": r[6],
                }
                for r in raw_rows
            ]
            filtered = ti_indicators.filter_closed_candles(candles, now_ms, interval_ms)
            tech = ti_indicators.analyze_technicals(filtered["candles"])
            tf_chart = build_chart_series(filtered["candles"], max_bars=48)
            tf_chart["meta"] = {
                "freshnessOk": bool(filtered["freshnessOk"]),
                "integrityOk": bool(filtered["integrityOk"]),
                "gaps": int(filtered["gaps"]),
                "bias": tech["bias"],
            }
            tf_risk = compute_paper_risk_plan(
                tech["lastClose"],
                (tech.get("indicators") or {}).get("atr14"),
            )
            if tf_risk is not None:
                tf_chart["riskPlan"] = tf_risk
            chart_by_tf[interval] = tf_chart
            if interval == "15m":
                chart_payload = tf_chart
            tf_results[interval] = {
                "closedCount": len(filtered["candles"]),
                "freshnessOk": filtered["freshnessOk"],
                "integrityOk": filtered["integrityOk"],
                "gaps": filtered["gaps"],
                "lastClose": tech["lastClose"],
                "bias": tech["bias"],
                "indicators": tech["indicators"],
            }

        supervisor = build_live_six_agent_report(pair, tf_results)
        return json.dumps(
            {
                "available": True,
                "pair": pair,
                "lastClose": supervisor["lastClose"],
                "alignment": supervisor["alignment"],
                "timeframes": tf_results,
                "chart": chart_payload,
                "chartByTimeframe": chart_by_tf,
                "supervisor": supervisor,
                "decision": "WAIT",
                "execution": "NOT_AUTHORIZED",
            },
            ensure_ascii=False,
        )
    except Exception as exc:
        return json.dumps(
            {
                "available": False,
                "pair": pair,
                "decision": "WAIT",
                "execution": "NOT_AUTHORIZED",
                "error": f"Sin conexión pública multitemporal ({type(exc).__name__}); no se usan datos antiguos.",
            },
            ensure_ascii=False,
        )


def reset_paper_account(base_dir: str, initial_balance: float = 10000.0) -> str:
    """Reinicia la simulación PAPER desde cero (solo virtual, nunca dinero real) y audita el evento."""
    if initial_balance <= 0:
        raise ValueError("El saldo inicial virtual debe ser mayor que cero.")

    conn = _open_db(base_dir, "paper")
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM paper_fills")
        conn.execute("DELETE FROM paper_orders")
        conn.execute("DELETE FROM paper_intents")
        conn.execute("DELETE FROM paper_positions")
        conn.execute("DELETE FROM paper_ledger")
        conn.execute("DELETE FROM paper_accounts")

        now = _now_iso()
        acc_id = _make_id("acc")
        conn.execute(
            """INSERT INTO paper_accounts
               (id, name, base_currency, initial_balance, virtual_deposits, available_cash, created_at, updated_at)
               VALUES (?, 'Cartera PAPER Android', 'USDT', ?, 0, ?, ?, ?)""",
            (acc_id, float(initial_balance), float(initial_balance), now, now),
        )
        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        conn.close()

    sec_conn = _open_db(base_dir, "security")
    try:
        now = _now_iso()
        sec_conn.execute(
            """INSERT INTO audit_events (id, timestamp, category, severity, message, detail)
               VALUES (?, ?, 'paper', 'info', 'Reinicio manual de cartera PAPER', ?)""",
            (_make_id("aud"), now, f"Nuevo saldo virtual inicial: {initial_balance:.2f} USDT."),
        )
        sec_conn.commit()
    finally:
        sec_conn.close()

    return get_paper_summary(base_dir)


def persist_walk_forward_evidence(
    base_dir: str,
    pair: str,
    interval: str,
    eval_result: dict[str, Any],
) -> dict[str, Any]:
    """Guarda la estrategia y sus 3 bloques (IS/OOS/Holdout) en evidence.db manteniendo Holdout bloqueado."""
    now = _now_iso()
    ev_conn = _open_db(base_dir, "evidence")
    try:
        config_json = json.dumps(
            {
                "pair": pair,
                "interval": interval,
                "params": eval_result.get("params", {"fast": eval_result.get("fast"), "slow": eval_result.get("slow")}),
                "fast": eval_result.get("fast"),
                "slow": eval_result.get("slow"),
                "roundTripCostPct": eval_result["roundTripCostPct"],
                "verdict": eval_result["verdict"],
                "reasons": eval_result["reasons"],
            },
            ensure_ascii=False,
        )
        ev_conn.execute(
            """INSERT OR REPLACE INTO strategies
               (id, version, name, status, holdout_locked, config_json, created_at)
               VALUES (?, ?, ?, ?, 1, ?, ?)""",
            (
                eval_result["strategyId"],
                eval_result["strategyVersion"],
                eval_result["strategyName"],
                eval_result["strategyStatus"],
                config_json,
                now,
            ),
        )
        for split_name in ("in_sample", "out_of_sample", "holdout"):
            metrics = dict(eval_result["splits"][split_name])
            metrics["pair"] = pair
            metrics["interval"] = interval
            metrics["verdict"] = eval_result["verdict"]
            ev_conn.execute(
                """INSERT INTO evaluation_evidence
                   (id, strategy_id, strategy_version, split, metrics_json, recorded_at)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    _make_id("ev"),
                    eval_result["strategyId"],
                    eval_result["strategyVersion"],
                    split_name,
                    json.dumps(metrics, ensure_ascii=False),
                    now,
                ),
            )
        ev_conn.execute(
            """INSERT INTO holdout_audit
               (id, strategy_id, strategy_version, split, action, blocked, detail, created_at)
               VALUES (?, ?, ?, 'holdout', 'walk_forward_read_only', 0, ?, ?)""",
            (
                _make_id("ho"),
                eval_result["strategyId"],
                eval_result["strategyVersion"],
                f"Holdout evaluado en solo lectura ({pair} {interval}); parámetros no ajustados.",
                now,
            ),
        )
        ev_conn.commit()
    finally:
        ev_conn.close()

    sec_conn = _open_db(base_dir, "security")
    try:
        sec_conn.execute(
            """INSERT INTO audit_events (id, timestamp, category, severity, message, detail)
               VALUES (?, ?, 'evaluation', ?, ?, ?)""",
            (
                _make_id("aud"),
                now,
                "info" if eval_result["passedGate"] else "warning",
                f"Walk-forward {eval_result['strategyId']} ({pair} {interval}): {eval_result['verdict']}",
                " | ".join(eval_result["reasons"]),
            ),
        )
        sec_conn.commit()
    finally:
        sec_conn.close()

    return eval_result


def run_walk_forward_evaluation(base_dir: str, pair: str = "BTC/USDT", interval: str = "1h") -> str:
    """Descarga hasta 500 velas cerradas públicas y ejecuta evaluación walk-forward persistida en evidence.db."""
    if pair not in ALLOWED_PAIRS:
        return json.dumps({"available": False, "error": "Par no permitido."}, ensure_ascii=False)
    interval_ms_map = {"1h": 3_600_000, "4h": 14_400_000}
    if interval not in interval_ms_map:
        return json.dumps({"available": False, "error": "Usa temporalidad 1h o 4h."}, ensure_ascii=False)

    symbol = ALLOWED_PAIRS[pair]
    url = f"https://data-api.binance.vision/api/v3/klines?symbol={symbol}&interval={interval}&limit=500"
    now_ms = int(time.time() * 1000)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "TradingInteligente/1.0"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw_rows = json.loads(resp.read().decode("utf-8"))
        candles = [
            {
                "openTime": r[0],
                "open": float(r[1]),
                "high": float(r[2]),
                "low": float(r[3]),
                "close": float(r[4]),
                "volume": float(r[5]),
                "closeTime": r[6],
            }
            for r in raw_rows
        ]
        filtered = ti_indicators.filter_closed_candles(candles, now_ms, interval_ms_map[interval])
        eval_res = ti_evaluation.evaluate_walk_forward(
            filtered["candles"],
            fast=9,
            slow=21,
            commission_rate=COMMISSION_RATE,
            slippage_rate=SLIPPAGE_RATE,
        )
        persist_walk_forward_evidence(base_dir, pair, interval, eval_res)
        return json.dumps(
            {
                "available": True,
                "pair": pair,
                "interval": interval,
                "closedCount": len(filtered["candles"]),
                "gaps": filtered["gaps"],
                "evaluation": eval_res,
            },
            ensure_ascii=False,
        )
    except Exception as exc:
        return json.dumps(
            {
                "available": False,
                "pair": pair,
                "interval": interval,
                "error": f"No se pudo evaluar ({type(exc).__name__}); sin datos antiguos.",
            },
            ensure_ascii=False,
        )


def run_strategy_suite_evaluation(base_dir: str, pair: str = "BTC/USDT", interval: str = "1h") -> str:
    """Descarga hasta 500 velas cerradas públicas y evalúa 3 estrategias sobre la misma partición IS/OOS/Holdout."""
    if pair not in ALLOWED_PAIRS:
        return json.dumps({"available": False, "error": "Par no permitido."}, ensure_ascii=False)
    interval_ms_map = {"1h": 3_600_000, "4h": 14_400_000}
    if interval not in interval_ms_map:
        return json.dumps({"available": False, "error": "Usa temporalidad 1h o 4h."}, ensure_ascii=False)

    symbol = ALLOWED_PAIRS[pair]
    url = f"https://data-api.binance.vision/api/v3/klines?symbol={symbol}&interval={interval}&limit=500"
    now_ms = int(time.time() * 1000)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "TradingInteligente/1.0"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw_rows = json.loads(resp.read().decode("utf-8"))
        candles = [
            {
                "openTime": r[0],
                "open": float(r[1]),
                "high": float(r[2]),
                "low": float(r[3]),
                "close": float(r[4]),
                "volume": float(r[5]),
                "closeTime": r[6],
            }
            for r in raw_rows
        ]
        filtered = ti_indicators.filter_closed_candles(candles, now_ms, interval_ms_map[interval])
        suite = ti_evaluation.evaluate_strategy_suite(
            filtered["candles"],
            commission_rate=COMMISSION_RATE,
            slippage_rate=SLIPPAGE_RATE,
        )
        for ev_res in suite["strategies"]:
            persist_walk_forward_evidence(base_dir, pair, interval, ev_res)
        return json.dumps(
            {
                "available": True,
                "pair": pair,
                "interval": interval,
                "closedCount": len(filtered["candles"]),
                "gaps": filtered["gaps"],
                "suite": suite,
            },
            ensure_ascii=False,
        )
    except Exception as exc:
        return json.dumps(
            {
                "available": False,
                "pair": pair,
                "interval": interval,
                "error": f"No se pudo evaluar la suite ({type(exc).__name__}); sin datos antiguos.",
            },
            ensure_ascii=False,
        )


def get_evidence_summary(base_dir: str) -> str:
    """Devuelve el resumen persistido de estrategias y sus últimos splits IS/OOS/Holdout desde evidence.db."""
    ev_conn = _open_db(base_dir, "evidence")
    try:
        all_rows = ev_conn.execute(
            """SELECT id, version, name, status, holdout_locked, config_json, created_at
               FROM strategies ORDER BY created_at DESC"""
        ).fetchall()
        ev_count = ev_conn.execute("SELECT COUNT(*) FROM evaluation_evidence").fetchone()[0]
        ho_count = ev_conn.execute("SELECT COUNT(*) FROM holdout_audit").fetchone()[0]

        if not all_rows:
            return json.dumps(
                {
                    "hasEvidence": False,
                    "evidenceCount": ev_count,
                    "holdoutAuditCount": ho_count,
                    "strategies": [],
                },
                ensure_ascii=False,
            )

        strategies_list: list[dict[str, Any]] = []
        for sid, ver, name, status, locked, cfg_json, created_at in all_rows:
            cfg = json.loads(cfg_json) if cfg_json else {}
            splits_map: dict[str, Any] = {}
            for split_name in ("in_sample", "out_of_sample", "holdout"):
                row = ev_conn.execute(
                    """SELECT metrics_json FROM evaluation_evidence
                       WHERE strategy_id = ? AND strategy_version = ? AND split = ?
                       ORDER BY recorded_at DESC LIMIT 1""",
                    (sid, ver, split_name),
                ).fetchone()
                if row:
                    splits_map[split_name] = json.loads(row[0])
            strategies_list.append(
                {
                    "id": sid,
                    "version": ver,
                    "name": name,
                    "status": status,
                    "holdoutLocked": bool(locked),
                    "pair": cfg.get("pair", "BTC/USDT"),
                    "interval": cfg.get("interval", "1h"),
                    "verdict": cfg.get("verdict", "RECHAZADA"),
                    "reasons": cfg.get("reasons", []),
                    "createdAt": created_at,
                    "splits": splits_map,
                }
            )

        # Ranking estrictamente por OOS (sin fuga de Holdout)
        strategies_list.sort(
            key=lambda item: (
                1
                if (
                    item["splits"].get("out_of_sample", {}).get("netReturnPct", -999.0) > 0
                    and item["splits"].get("out_of_sample", {}).get("profitFactor", 0.0) >= 1.1
                )
                else 0,
                item["splits"].get("out_of_sample", {}).get("netReturnPct", -999.0),
                item["splits"].get("out_of_sample", {}).get("profitFactor", 0.0),
                -item["splits"].get("out_of_sample", {}).get("maxDrawdownPct", 999.0),
            ),
            reverse=True,
        )

        # Maintain backwards compatibility with latestStrategy / latestSplits
        newest = max(strategies_list, key=lambda x: x["createdAt"])
        return json.dumps(
            {
                "hasEvidence": True,
                "evidenceCount": ev_count,
                "holdoutAuditCount": ho_count,
                "rankingBasis": "out_of_sample_only",
                "latestStrategy": {k: v for k, v in newest.items() if k != "splits"},
                "latestSplits": newest["splits"],
                "strategies": strategies_list,
            },
            ensure_ascii=False,
        )
    finally:
        ev_conn.close()


def _log_backup_audit(base_dir: str, severity: str, message: str, detail: str) -> None:
    try:
        sec_conn = _open_db(base_dir, "security")
        try:
            sec_conn.execute(
                """INSERT INTO audit_events (id, timestamp, category, severity, message, detail)
                   VALUES (?, ?, 'backup', ?, ?, ?)""",
                (_make_id("aud"), _now_iso(), severity, message, detail),
            )
            sec_conn.commit()
        finally:
            sec_conn.close()
    except Exception:
        pass


def create_backup_json(base_dir: str, backup_dir: str) -> str:
    res = ti_backup.create_local_backup(base_dir, backup_dir)
    _log_backup_audit(
        base_dir,
        "info",
        "Respaldo local SHA-256 creado",
        f"{res['fileName']} ({res['backupFileBytes']} B) · {res['manifestSha256'][:12]}...",
    )
    return json.dumps(res, ensure_ascii=False)


def verify_backup_json(backup_dir: str) -> str:
    backup_path = os.path.join(backup_dir, ti_backup.BACKUP_FILENAME)
    return json.dumps(ti_backup.verify_local_backup(backup_path), ensure_ascii=False)


def restore_backup_json(base_dir: str, backup_dir: str) -> str:
    res = ti_backup.restore_local_backup(base_dir, backup_dir)
    if res.get("ok"):
        _log_backup_audit(
            base_dir,
            "warning",
            "Restauración atómica desde respaldo local",
            f"{res['restoredFrom']} · {res['manifestSha256'][:12]}...",
        )
    else:
        _log_backup_audit(
            base_dir,
            "critical",
            "Restauración rechazada",
            res.get("error", "Error desconocido."),
        )
    return json.dumps(res, ensure_ascii=False)


def get_backup_summary_json(backup_dir: str) -> str:
    return json.dumps(ti_backup.get_backup_summary(backup_dir), ensure_ascii=False)


def get_audit_log_summary(base_dir: str, limit: int = 12) -> str:
    """Devuelve los últimos eventos de auditoría de security.db (sin secretos)."""
    safe_limit = max(1, min(int(limit), 50))
    sec_conn = _open_db(base_dir, "security")
    try:
        total = sec_conn.execute("SELECT COUNT(*) FROM audit_events").fetchone()[0]
        rows = sec_conn.execute(
            """SELECT timestamp, category, severity, message, detail
               FROM audit_events ORDER BY timestamp DESC LIMIT ?""",
            (safe_limit,),
        ).fetchall()
        return json.dumps(
            {
                "totalCount": total,
                "events": [
                    {
                        "timestamp": r[0],
                        "category": r[1],
                        "severity": r[2],
                        "message": r[3],
                        "detail": r[4],
                    }
                    for r in rows
                ],
            },
            ensure_ascii=False,
        )
    finally:
        sec_conn.close()


def build_paper_csv_export(base_dir: str) -> str:
    """Exporta fills y posiciones cerradas PAPER en CSV RFC-4180 (solo lectura, sin secretos)."""
    import csv
    import io

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(
        [
            "tipo",
            "fecha_utc",
            "par",
            "lado",
            "cantidad",
            "precio",
            "nocional_usdt",
            "comision_usdt",
            "deslizamiento_usdt",
            "pnl_realizado_usdt",
        ]
    )

    conn = _open_db(base_dir, "paper")
    try:
        acc = conn.execute("SELECT id FROM paper_accounts LIMIT 1").fetchone()
        if not acc:
            return buf.getvalue().strip()
        acc_id = acc[0]

        fills = conn.execute(
            """SELECT executed_at, pair, side, quantity, fill_price, gross_notional, fee, slippage_cost
               FROM paper_fills WHERE account_id = ?
               ORDER BY executed_at ASC, id ASC""",
            (acc_id,),
        ).fetchall()
        for r in fills:
            writer.writerow(
                [
                    "fill",
                    r[0],
                    r[1],
                    r[2],
                    f"{float(r[3]):.8f}",
                    f"{float(r[4]):.4f}",
                    f"{float(r[5]):.2f}",
                    f"{float(r[6]):.4f}",
                    f"{float(r[7]):.4f}",
                    "",
                ]
            )

        closed_pos = conn.execute(
            """SELECT closed_at, pair, avg_entry_price, realized_pnl
               FROM paper_positions WHERE account_id = ? AND status = 'closed'
               ORDER BY closed_at ASC, id ASC""",
            (acc_id,),
        ).fetchall()
        for p in closed_pos:
            writer.writerow(
                [
                    "cierre",
                    p[0] or "",
                    p[1],
                    "closed",
                    "",
                    f"{float(p[2]):.4f}",
                    "",
                    "",
                    "",
                    f"{float(p[3]):.4f}",
                ]
            )
        return buf.getvalue().strip()
    finally:
        conn.close()


def scan_all_pairs() -> str:
    """Escáner rápido de solo lectura para BTC/USDT, ETH/USDT y SOL/USDT (1h + 15m).
    Aísla errores por par para nunca bloquear la respuesta ni reutilizar precios antiguos."""
    now_ms = int(time.time() * 1000)
    round_trip_cost_pct = round((COMMISSION_RATE + SLIPPAGE_RATE) * 2 * 100.0, 3)
    items: list[dict[str, Any]] = []
    available_count = 0

    for pair in ("BTC/USDT", "ETH/USDT", "SOL/USDT"):
        symbol = ALLOWED_PAIRS[pair]
        try:
            tf_data: dict[str, dict[str, Any]] = {}
            for interval, interval_ms in (("1h", 3_600_000), ("15m", 900_000)):
                url = f"https://data-api.binance.vision/api/v3/klines?symbol={symbol}&interval={interval}&limit=100"
                req = urllib.request.Request(url, headers={"User-Agent": "TradingInteligente/1.0"})
                with urllib.request.urlopen(req, timeout=6) as resp:
                    raw_rows = json.loads(resp.read().decode("utf-8"))
                candles = [
                    {
                        "openTime": r[0],
                        "open": float(r[1]),
                        "high": float(r[2]),
                        "low": float(r[3]),
                        "close": float(r[4]),
                        "volume": float(r[5]),
                        "closeTime": r[6],
                    }
                    for r in raw_rows
                ]
                filtered = ti_indicators.filter_closed_candles(candles, now_ms, interval_ms)
                tech = ti_indicators.analyze_technicals(filtered["candles"])
                tf_data[interval] = {
                    "freshnessOk": bool(filtered["freshnessOk"]),
                    "integrityOk": bool(filtered["integrityOk"]),
                    "gaps": int(filtered["gaps"]),
                    "lastClose": tech["lastClose"],
                    "bias": tech["bias"],
                    "indicators": tech["indicators"],
                }

            ref_15m = tf_data["15m"]
            ref_1h = tf_data["1h"]
            last_close = ref_15m["lastClose"] or ref_1h["lastClose"]
            atr14 = (ref_15m.get("indicators") or {}).get("atr14")
            atr_pct = round((atr14 / last_close) * 100.0, 3) if (atr14 and last_close and last_close > 0) else None
            cost_edge_ok = (atr_pct is not None) and (atr_pct >= round_trip_cost_pct * 1.5)
            risk_plan = compute_paper_risk_plan(last_close, atr14)
            passes_cost_gate = bool(risk_plan.get("passesCostGate", False)) if risk_plan else False
            fresh_ok = bool(ref_15m["freshnessOk"] and ref_1h["freshnessOk"])
            integrity_ok = bool(ref_15m["integrityOk"] and ref_1h["integrityOk"])
            gaps_total = int(ref_15m["gaps"] + ref_1h["gaps"])
            b1h = ref_1h["bias"]
            b15m = ref_15m["bias"]
            if b1h in ("BULLISH", "BEARISH") and b1h == b15m:
                alignment = f"ALIGNED_{b1h}"
            elif "UNKNOWN" in (b1h, b15m):
                alignment = "UNKNOWN"
            else:
                alignment = "MIXED"

            available_count += 1
            items.append(
                {
                    "pair": pair,
                    "available": True,
                    "lastClose": last_close,
                    "bias1h": b1h,
                    "bias15m": b15m,
                    "alignment": alignment,
                    "rsi14": (ref_15m.get("indicators") or {}).get("rsi14"),
                    "atrPct": atr_pct,
                    "costEdgeOk": cost_edge_ok,
                    "passesCostGate": passes_cost_gate,
                    "netSlPct": risk_plan["netSlPct"] if risk_plan else None,
                    "netTp1Pct": risk_plan["netTp1Pct"] if risk_plan else None,
                    "netTp2Pct": risk_plan["netTp2Pct"] if risk_plan else None,
                    "netRrToTp2": risk_plan["netRrToTp2"] if risk_plan else None,
                    "riskRewardVerdict": risk_plan["riskRewardVerdict"] if risk_plan else "UNKNOWN",
                    "riskPlan": risk_plan,
                    "freshnessOk": fresh_ok,
                    "integrityOk": integrity_ok,
                    "gaps": gaps_total,
                    "decision": "WAIT",
                    "execution": "NOT_AUTHORIZED",
                }
            )
        except Exception as exc:
            items.append(
                {
                    "pair": pair,
                    "available": False,
                    "lastClose": None,
                    "error": f"Sin red ({type(exc).__name__})",
                    "passesCostGate": False,
                    "decision": "WAIT",
                    "execution": "NOT_AUTHORIZED",
                }
            )

    passing = [it for it in items if it.get("available") and it.get("passesCostGate") and it.get("netRrToTp2") is not None]
    passing.sort(key=lambda x: (1 if x.get("alignment") == "ALIGNED_BULLISH" else 0, float(x["netRrToTp2"])), reverse=True)
    best_pair = passing[0]["pair"] if passing else None

    return json.dumps(
        {
            "checkedAt": _now_iso(),
            "feeProfile": FEE_PROFILE,
            "availableCount": available_count,
            "totalPairs": 3,
            "roundTripCostPct": round_trip_cost_pct,
            "bestCostAdjustedPair": best_pair,
            "passingCostGateCount": len(passing),
            "decision": "WAIT",
            "execution": "NOT_AUTHORIZED",
            "pairs": items,
        },
        ensure_ascii=False,
    )


def get_paper_equity_curve(base_dir: str) -> str:
    """Devuelve la serie cronológica de patrimonio realizado (desde cierres PAPER) y drawdown máximo."""
    conn = _open_db(base_dir, "paper")
    try:
        acc = conn.execute(
            "SELECT id, initial_balance, virtual_deposits FROM paper_accounts LIMIT 1"
        ).fetchone()
        if not acc:
            return json.dumps(
                {
                    "hasAccount": False,
                    "initialBalance": 0.0,
                    "points": [],
                    "maxDrawdownPct": 0.0,
                },
                ensure_ascii=False,
            )
        acc_id, initial_bal, deposits = acc
        base_capital = float(initial_bal) + float(deposits)
        rows = conn.execute(
            """SELECT realized_pnl FROM paper_positions
               WHERE account_id = ? AND status = 'closed'
               ORDER BY closed_at ASC, id ASC""",
            (acc_id,),
        ).fetchall()

        equity = base_capital
        peak = base_capital
        max_dd = 0.0
        points: list[float] = [round(equity, 2)]
        for r in rows:
            equity += float(r[0])
            if equity > peak:
                peak = equity
            dd = ((peak - equity) / peak) * 100.0 if peak > 0 else 0.0
            if dd > max_dd:
                max_dd = dd
            points.append(round(equity, 2))

        return json.dumps(
            {
                "hasAccount": True,
                "initialBalance": round(base_capital, 2),
                "currentEquity": round(equity, 2),
                "points": points,
                "maxDrawdownPct": round(max_dd, 2),
            },
            ensure_ascii=False,
        )
    finally:
        conn.close()


def execute_paper_sell_fraction(
    base_dir: str,
    pair: str,
    ref_price: float,
    fraction: float = 1.0,
) -> str:
    """Cierra una fracción exacta (0 < fraction <= 1.0) de la posición PAPER abierta de forma atómica."""
    if pair not in ALLOWED_PAIRS:
        raise ValueError("Par no permitido. Usa BTC/USDT, ETH/USDT o SOL/USDT.")
    if ref_price <= 0:
        raise ValueError("El precio de referencia debe ser positivo.")
    frac = float(fraction)
    if frac <= 0.0 or frac > 1.0 + 1e-9:
        raise ValueError("La fracción de venta debe estar entre 0 y 1 (25%, 50% o 100%).")
    if frac >= 0.999999:
        return execute_paper_sell_cycle(base_dir, pair, ref_price, None)

    conn = _open_db(base_dir, "paper")
    try:
        acc = conn.execute("SELECT id FROM paper_accounts LIMIT 1").fetchone()
        if not acc:
            raise ValueError("Crea primero una cartera PAPER virtual.")
        pos = conn.execute(
            "SELECT quantity FROM paper_positions WHERE account_id = ? AND pair = ? AND status = 'open'",
            (acc[0], pair),
        ).fetchone()
        if not pos:
            raise ValueError(f"No hay posición abierta en {pair} para cerrar.")
        qty = float(pos[0]) * frac
    finally:
        conn.close()

    return execute_paper_sell_cycle(base_dir, pair, ref_price, qty)


def build_evidence_csv_export(base_dir: str) -> str:
    """Exporta todas las evaluaciones Walk-Forward (IS/OOS/Holdout) en CSV RFC-4180 (solo lectura)."""
    import csv
    import io

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(
        [
            "fecha_utc",
            "estrategia_id",
            "version",
            "par",
            "temporalidad",
            "bloque",
            "operaciones",
            "neto_pct",
            "buy_hold_pct",
            "alfa_pct",
            "profit_factor",
            "drawdown_pct",
            "esperanza_pct",
            "racha_neg",
            "sharpe_like",
            "veredicto",
            "holdout_bloqueado",
        ]
    )

    ev_conn = _open_db(base_dir, "evidence")
    try:
        rows = ev_conn.execute(
            """SELECT e.recorded_at, e.strategy_id, e.strategy_version, e.split, e.metrics_json,
                      COALESCE(s.holdout_locked, 1)
               FROM evaluation_evidence e
               LEFT JOIN strategies s
                 ON s.id = e.strategy_id AND s.version = e.strategy_version
               ORDER BY e.recorded_at ASC, e.strategy_id ASC, e.split ASC"""
        ).fetchall()
        for recorded_at, sid, ver, split, metrics_json, locked in rows:
            m = json.loads(metrics_json) if metrics_json else {}
            writer.writerow(
                [
                    recorded_at,
                    sid,
                    ver,
                    m.get("pair", ""),
                    m.get("interval", ""),
                    split,
                    int(m.get("trades", 0)),
                    m.get("netReturnPct", 0.0),
                    m.get("buyHoldReturnPct", 0.0),
                    m.get("alphaVsHoldPct", 0.0),
                    m.get("profitFactor", 0.0),
                    m.get("maxDrawdownPct", 0.0),
                    m.get("expectancyPct", 0.0),
                    int(m.get("maxConsecutiveLosses", 0)),
                    m.get("sharpeLike", 0.0),
                    m.get("verdict", ""),
                    "SI" if bool(locked) else "NO",
                ]
            )
        return buf.getvalue().strip()
    finally:
        ev_conn.close()


def get_app_health_checklist(base_dir: str, backup_dir: str) -> str:
    """Ejecuta un autochequeo rápido de 6 puntos (solo lectura) para la pantalla principal Android."""
    diag = json.loads(initialize_and_diagnose(base_dir, recover_running=False))
    paper = json.loads(get_paper_summary(base_dir))
    auto = json.loads(get_automation_summary(base_dir))
    holdout_check = evaluate_holdout_mutation(True, "holdout")
    bk = ti_backup.get_backup_summary(backup_dir)

    sqlite_ok = all(
        db.get("integrityOk") and db.get("foreignKeysOk")
        for db in (diag.get("databases") or [])
    )
    paper_ok = (not paper.get("hasAccount")) or bool(
        (paper.get("invariant") or {}).get("balanced")
    )
    holdout_locked = not bool(holdout_check.get("allowed", True))
    real_blocked = not bool(diag.get("allowsRealOrders", True))
    backup_present = bool(bk.get("hasBackup"))
    backup_error = bool(bk.get("error"))
    jobs = auto.get("jobs") or []
    active_jobs = sum(1 for j in jobs if j.get("enabled", True))
    paused_jobs = len(jobs) - active_jobs

    all_critical_ok = sqlite_ok and paper_ok and holdout_locked and real_blocked and (not backup_error)
    fp = _fee_profile_payload()
    return json.dumps(
        {
            "ok": all_critical_ok,
            "sqliteOk": sqlite_ok,
            "paperBalanced": paper_ok,
            "holdoutLocked": holdout_locked,
            "realOrdersBlocked": real_blocked,
            "backupPresent": backup_present,
            "backupHasError": backup_error,
            "activeJobs": active_jobs,
            "pausedJobs": paused_jobs,
            "feeProfile": fp["feeProfile"],
            "commissionRatePct": fp["commissionRatePct"],
            "roundTripCostPct": fp["roundTripCostPct"],
        },
        ensure_ascii=False,
    )


def run_multipair_walk_forward_suite(base_dir: str, interval: str = "1h") -> str:
    """Evalúa la suite de 3 estrategias sobre BTC/USDT, ETH/USDT y SOL/USDT con ranking exclusivo por OOS y Holdout bloqueado."""
    if interval not in ("1h", "4h"):
        return json.dumps(
            {
                "available": False,
                "interval": interval,
                "error": "Usa temporalidad 1h o 4h.",
                "rankingBasis": "out_of_sample_only",
                "holdoutLocked": True,
                "decision": "WAIT",
                "execution": "NOT_AUTHORIZED",
                "pairs": [],
            },
            ensure_ascii=False,
        )

    results: list[dict[str, Any]] = []
    available_count = 0

    for pair in ("BTC/USDT", "ETH/USDT", "SOL/USDT"):
        try:
            raw = json.loads(run_strategy_suite_evaluation(base_dir, pair, interval))
        except Exception as exc:
            raw = {"available": False, "error": f"Error ({type(exc).__name__})"}

        if not raw.get("available"):
            results.append(
                {
                    "pair": pair,
                    "available": False,
                    "interval": interval,
                    "error": raw.get("error", "No disponible."),
                    "holdoutLocked": True,
                    "decision": "WAIT",
                    "execution": "NOT_AUTHORIZED",
                }
            )
            continue

        suite = raw.get("suite") or {}
        strats = suite.get("strategies") or []
        best = strats[0] if strats else None
        oos = ((best or {}).get("splits") or {}).get("out_of_sample") or {}
        ho = ((best or {}).get("splits") or {}).get("holdout") or {}
        available_count += 1
        results.append(
            {
                "pair": pair,
                "available": True,
                "interval": interval,
                "closedCount": int(raw.get("closedCount", 0)),
                "gaps": int(raw.get("gaps", 0)),
                "bestStrategyId": (best or {}).get("strategyId"),
                "bestStrategyName": (best or {}).get("name"),
                "verdict": (best or {}).get("verdict", "RECHAZADA"),
                "oosTrades": int(oos.get("trades", 0)),
                "oosGrossPct": float(oos.get("grossReturnPct", 0.0)),
                "oosNetPct": float(oos.get("netReturnPct", 0.0)),
                "oosTotalCostPct": float(oos.get("totalCostPct", 0.0)),
                "oosFeeTrapTrades": int(oos.get("feeTrapTrades", 0)),
                "oosFlippedByFees": bool(
                    oos.get("flippedByFees", False)
                    or (float(oos.get("grossReturnPct", 0.0)) > 0.0 and float(oos.get("netReturnPct", 0.0)) <= 0.0)
                ),
                "oosBuyHoldPct": float(oos.get("buyHoldReturnPct", 0.0)),
                "oosAlphaPct": float(oos.get("alphaVsHoldPct", 0.0)),
                "oosProfitFactor": float(oos.get("profitFactor", 0.0)),
                "oosDrawdownPct": float(oos.get("maxDrawdownPct", 0.0)),
                "hoNetPct": float(ho.get("netReturnPct", 0.0)),
                "holdoutLocked": True,
                "decision": "WAIT",
                "execution": "NOT_AUTHORIZED",
            }
        )

    available_items = [item for item in results if item.get("available")]
    unavailable_items = [item for item in results if not item.get("available")]
    available_items.sort(
        key=lambda item: (
            1 if (item["oosNetPct"] > 0 and item["oosProfitFactor"] >= 1.1) else 0,
            item["oosNetPct"],
            item["oosProfitFactor"],
            -item["oosDrawdownPct"],
        ),
        reverse=True,
    )
    ranked = available_items + unavailable_items
    approved_count = sum(1 for item in available_items if item.get("verdict") == "APROBADA")
    fp = _fee_profile_payload()

    if available_count > 0:
        top = available_items[0]
        _log_backup_audit(
            base_dir,
            "info",
            f"Comparativa Walk-Forward 3 pares ({interval})",
            f"{available_count}/3 pares · tarifa {fp['feeProfile']} ({fp['roundTripCostPct']}%) · líder OOS {top['pair']} ({top['bestStrategyId']} {top['oosNetPct']}%)",
        )

    return json.dumps(
        {
            "available": available_count > 0,
            "checkedAt": _now_iso(),
            "interval": interval,
            "feeProfile": fp["feeProfile"],
            "roundTripCostPct": fp["roundTripCostPct"],
            "availableCount": available_count,
            "approvedCount": approved_count,
            "totalPairs": 3,
            "rankingBasis": "out_of_sample_only",
            "holdoutLocked": True,
            "decision": "WAIT",
            "execution": "NOT_AUTHORIZED",
            "pairs": ranked,
        },
        ensure_ascii=False,
    )


def evaluate_price_alerts(alerts_json: str, prices_json: str) -> str:
    """Evalúa alertas locales de precio (disparo único anti-spam) usando solo cotizaciones públicas recibidas."""
    try:
        raw_alerts = json.loads(alerts_json) if alerts_json else []
    except Exception:
        raw_alerts = []
    if not isinstance(raw_alerts, list):
        raw_alerts = []

    try:
        raw_prices = json.loads(prices_json) if prices_json else {}
    except Exception:
        raw_prices = {}
    if not isinstance(raw_prices, dict):
        raw_prices = {}

    now = _now_iso()
    updated: list[dict[str, Any]] = []
    newly_triggered: list[dict[str, Any]] = []
    active_count = 0
    triggered_count = 0

    for item in raw_alerts:
        if not isinstance(item, dict):
            continue
        pair = str(item.get("pair", ""))
        direction = str(item.get("direction", "")).lower()
        try:
            target = float(item.get("target", 0.0))
        except (TypeError, ValueError):
            continue
        if pair not in ALLOWED_PAIRS or direction not in ("above", "below") or target <= 0.0:
            continue

        triggered = bool(item.get("triggered", False))
        entry: dict[str, Any] = {
            "id": str(item.get("id") or _make_id("alr")),
            "pair": pair,
            "direction": direction,
            "target": round(target, 6),
            "triggered": triggered,
            "triggeredPrice": item.get("triggeredPrice"),
            "triggeredAt": item.get("triggeredAt"),
            "createdAt": str(item.get("createdAt") or now),
        }

        if not triggered and pair in raw_prices:
            try:
                live_price = float(raw_prices[pair])
            except (TypeError, ValueError):
                live_price = 0.0
            if live_price > 0.0:
                hit = (direction == "above" and live_price >= target) or (
                    direction == "below" and live_price <= target
                )
                if hit:
                    entry["triggered"] = True
                    entry["triggeredPrice"] = round(live_price, 6)
                    entry["triggeredAt"] = now
                    newly_triggered.append(entry)

        if entry["triggered"]:
            triggered_count += 1
        else:
            active_count += 1
        updated.append(entry)

    return json.dumps(
        {
            "checkedAt": now,
            "activeCount": active_count,
            "triggeredCount": triggered_count,
            "newlyTriggered": newly_triggered,
            "alerts": updated,
            "decision": "WAIT",
            "execution": "NOT_AUTHORIZED",
        },
        ensure_ascii=False,
    )


def get_paper_portfolio_risk_breakdown(
    base_dir: str,
    prices_json: str = "{}",
    max_pair_pct: float = 0.25,
    max_total_pct: float = 0.60,
) -> str:
    """Calcula desglose de exposición por par, margen disponible antes de topes (25%/60%) y arrastre de costes PAPER."""
    try:
        raw_prices = json.loads(prices_json) if prices_json else {}
    except Exception:
        raw_prices = {}
    if not isinstance(raw_prices, dict):
        raw_prices = {}

    paper = json.loads(get_paper_summary(base_dir))
    cost_rate = COMMISSION_RATE + SLIPPAGE_RATE
    round_trip_cost_pct = round(cost_rate * 2.0 * 100.0, 3)
    if not paper.get("hasAccount"):
        return json.dumps(
            {
                "hasAccount": False,
                "valuationSource": "NONE",
                "equityBaseUsdt": 0.0,
                "totalExposureUsdt": 0.0,
                "totalExposurePct": 0.0,
                "remainingTotalBudgetUsdt": 0.0,
                "maxPairPct": round(max_pair_pct * 100.0, 1),
                "maxTotalPct": round(max_total_pct * 100.0, 1),
                "feeProfile": FEE_PROFILE,
                "roundTripCostPct": round_trip_cost_pct,
                "totalFeesUsdt": 0.0,
                "totalSlippageUsdt": 0.0,
                "totalCostsUsdt": 0.0,
                "costDragPct": 0.0,
                "feeTrapCount": 0,
                "totalBreakevenGapUsdt": 0.0,
                "flags": [],
                "pairs": [],
            },
            ensure_ascii=False,
        )

    total_fees_usdt = 0.0
    total_slippage_usdt = 0.0
    conn = _open_db(base_dir, "paper")
    try:
        acc_row = conn.execute("SELECT id FROM paper_accounts LIMIT 1").fetchone()
        if acc_row:
            cost_row = conn.execute(
                "SELECT COALESCE(SUM(fee), 0.0), COALESCE(SUM(slippage_cost), 0.0) FROM paper_fills WHERE account_id = ?",
                (acc_row[0],),
            ).fetchone()
            total_fees_usdt = float(cost_row[0] or 0.0)
            total_slippage_usdt = float(cost_row[1] or 0.0)
    finally:
        conn.close()

    cash = float(paper.get("availableCash", 0.0))
    initial_bal = float(paper.get("initialBalance", 0.0))
    deposits = float(paper.get("virtualDeposits", 0.0))
    total_costs = float(paper.get("totalCosts", 0.0))
    base_capital = max(initial_bal + deposits, 1e-9)
    cost_drag_pct = (total_costs / base_capital) * 100.0

    open_map: dict[str, dict[str, Any]] = {}
    for p in paper.get("openPositions") or []:
        open_map[p["pair"]] = p

    all_valued = True
    total_val_mtm = 0.0
    total_exit_cost = 0.0
    total_basis = 0.0
    fee_trap_count = 0
    total_be_gap = 0.0
    pair_values: dict[str, float] = {}
    pair_basis: dict[str, float] = {}
    pair_unr: dict[str, float | None] = {}
    pair_fee_trap: dict[str, bool] = {}
    pair_be_gap: dict[str, float | None] = {}

    for pair in ("BTC/USDT", "ETH/USDT", "SOL/USDT"):
        pos = open_map.get(pair)
        if not pos:
            pair_values[pair] = 0.0
            pair_basis[pair] = 0.0
            pair_unr[pair] = 0.0
            pair_fee_trap[pair] = False
            pair_be_gap[pair] = 0.0
            continue
        qty = float(pos["quantity"])
        entry = float(pos["avgEntryPrice"])
        basis = qty * entry
        pair_basis[pair] = basis
        total_basis += basis
        mark_raw = raw_prices.get(pair)
        try:
            mark = float(mark_raw) if mark_raw is not None else 0.0
        except (TypeError, ValueError):
            mark = 0.0
        if mark > 0.0:
            mv = qty * mark
            entry_cost = basis * cost_rate
            exit_cost = mv * cost_rate
            net_unr = (mark - entry) * qty - entry_cost - exit_cost
            be_price = entry * (1.0 + cost_rate) / max(1.0 - cost_rate, 1e-9)
            be_gap = max(0.0, (be_price - mark) * qty)
            in_trap = (mark > entry) and (net_unr <= 0.0)
            if in_trap:
                fee_trap_count += 1
            total_be_gap += be_gap
            pair_values[pair] = mv
            pair_unr[pair] = net_unr
            pair_fee_trap[pair] = in_trap
            pair_be_gap[pair] = be_gap
            total_val_mtm += mv
            total_exit_cost += exit_cost
        else:
            all_valued = False
            pair_values[pair] = basis
            pair_unr[pair] = None
            pair_fee_trap[pair] = False
            pair_be_gap[pair] = None

    has_open = len(open_map) > 0
    if has_open and all_valued:
        equity_base = max(cash + total_val_mtm - total_exit_cost, 1e-9)
        total_exposure = total_val_mtm
        valuation_source = "MARK_TO_MARKET"
    elif has_open:
        equity_base = max(cash + total_basis, 1e-9)
        total_exposure = total_basis
        valuation_source = "COST_BASIS"
    else:
        equity_base = max(cash, 1e-9)
        total_exposure = 0.0
        valuation_source = "CASH_ONLY"

    flags: list[str] = []
    if has_open and not all_valued:
        flags.append("UNVALUED_POSITIONS")
    if fee_trap_count > 0:
        flags.append("FEE_TRAP_OPEN")

    pair_items: list[dict[str, Any]] = []
    near_pair_threshold = max_pair_pct * 0.80  # 20% when cap is 25%
    for pair in ("BTC/USDT", "ETH/USDT", "SOL/USDT"):
        val = pair_values[pair] if (has_open and all_valued) else pair_basis[pair]
        exp_pct = (val / equity_base) * 100.0
        headroom = max(0.0, equity_base * max_pair_pct - val)
        if val <= 1e-9:
            status = "NO_POSITION"
        elif val / equity_base > max_pair_pct + 1e-9:
            status = "OVER_CAP"
            if "PAIR_CAP_EXCEEDED" not in flags:
                flags.append("PAIR_CAP_EXCEEDED")
        elif val / equity_base >= near_pair_threshold - 1e-9:
            status = "NEAR_CAP"
            if "PAIR_CAP_NEAR" not in flags:
                flags.append("PAIR_CAP_NEAR")
        else:
            status = "OK"

        unr = pair_unr[pair]
        gap = pair_be_gap[pair]
        pair_items.append(
            {
                "pair": pair,
                "valueUsdt": round(val, 2),
                "exposurePct": round(exp_pct, 1),
                "headroomUsdt": round(headroom, 2),
                "netUnrealizedPnl": round(unr, 2) if unr is not None else None,
                "inFeeTrap": pair_fee_trap[pair],
                "breakevenGapUsdt": round(gap, 2) if gap is not None else None,
                "status": status,
            }
        )

    total_exp_pct = (total_exposure / equity_base) * 100.0
    total_headroom = max(0.0, equity_base * max_total_pct - total_exposure)
    if total_exposure / equity_base > max_total_pct + 1e-9:
        flags.append("TOTAL_CAP_EXCEEDED")
    elif total_exposure / equity_base >= max_total_pct * 0.80 - 1e-9:
        flags.append("TOTAL_CAP_NEAR")

    return json.dumps(
        {
            "hasAccount": True,
            "valuationSource": valuation_source,
            "equityBaseUsdt": round(equity_base, 2),
            "availableCashUsdt": round(cash, 2),
            "totalExposureUsdt": round(total_exposure, 2),
            "totalExposurePct": round(total_exp_pct, 1),
            "remainingTotalBudgetUsdt": round(total_headroom, 2),
            "maxPairPct": round(max_pair_pct * 100.0, 1),
            "maxTotalPct": round(max_total_pct * 100.0, 1),
            "feeProfile": FEE_PROFILE,
            "roundTripCostPct": round_trip_cost_pct,
            "totalFeesUsdt": round(total_fees_usdt, 2),
            "totalSlippageUsdt": round(total_slippage_usdt, 2),
            "totalCostsUsdt": round(total_costs, 2),
            "costDragPct": round(cost_drag_pct, 3),
            "feeTrapCount": fee_trap_count,
            "totalBreakevenGapUsdt": round(total_be_gap, 2),
            "flags": flags,
            "pairs": pair_items,
        },
        ensure_ascii=False,
    )


def get_paper_pair_journal(base_dir: str, pair: str = "BTC/USDT") -> str:
    """Resumen de diario PAPER filtrado por par (solo lectura): posición abierta, win rate, mejor/peor cierre y últimos fills."""
    if pair not in ALLOWED_PAIRS:
        return json.dumps({"hasAccount": False, "pair": pair, "error": "Par no permitido."}, ensure_ascii=False)

    conn = _open_db(base_dir, "paper")
    try:
        acc = conn.execute("SELECT id FROM paper_accounts LIMIT 1").fetchone()
        if not acc:
            return json.dumps({"hasAccount": False, "pair": pair}, ensure_ascii=False)
        acc_id = acc[0]

        open_row = conn.execute(
            """SELECT quantity, avg_entry_price, realized_pnl
               FROM paper_positions
               WHERE account_id = ? AND pair = ? AND status = 'open'
               LIMIT 1""",
            (acc_id, pair),
        ).fetchone()

        closed_rows = conn.execute(
            """SELECT realized_pnl FROM paper_positions
               WHERE account_id = ? AND pair = ? AND status = 'closed'""",
            (acc_id, pair),
        ).fetchall()

        closed_pnls = [float(r[0]) for r in closed_rows]
        wins = sum(1 for v in closed_pnls if v > 0.0)
        win_rate = round((wins / len(closed_pnls)) * 100.0, 1) if closed_pnls else 0.0
        realized_total = sum(closed_pnls) + (float(open_row[2]) if open_row else 0.0)

        fill_rows = conn.execute(
            """SELECT side, quantity, fill_price, gross_notional, fee, slippage_cost, executed_at
               FROM paper_fills
               WHERE account_id = ? AND pair = ?
               ORDER BY executed_at DESC, id DESC""",
            (acc_id, pair),
        ).fetchall()

        buy_count = sum(1 for r in fill_rows if r[0] == "buy")
        sell_count = sum(1 for r in fill_rows if r[0] == "sell")
        total_fees = sum(float(r[4]) for r in fill_rows)
        total_slippage = sum(float(r[5]) for r in fill_rows)
        total_costs = total_fees + total_slippage
        traded_notional = sum(float(r[3]) for r in fill_rows)
        effective_cost_pct = round((total_costs / traded_notional) * 100.0, 3) if traded_notional > 0.0 else 0.0
        # PnL bruto exacto solo cuando no hay posición abierta (evita mezclar costes de entrada abiertos)
        gross_realized_pnl = round(realized_total + total_costs, 2) if (open_row is None and closed_pnls) else None
        flipped_by_fees = bool(gross_realized_pnl is not None and gross_realized_pnl > 0.0 and realized_total <= 0.0)
        last_fills = [
            {
                "side": r[0],
                "quantity": round(float(r[1]), 6),
                "fillPrice": round(float(r[2]), 4),
                "grossNotional": round(float(r[3]), 2),
                "executedAt": r[6],
            }
            for r in fill_rows[:3]
        ]

        return json.dumps(
            {
                "hasAccount": True,
                "pair": pair,
                "hasOpenPosition": open_row is not None,
                "openQuantity": round(float(open_row[0]), 6) if open_row else 0.0,
                "openAvgEntry": round(float(open_row[1]), 4) if open_row else 0.0,
                "fillsCount": len(fill_rows),
                "buyCount": buy_count,
                "sellCount": sell_count,
                "closedTrades": len(closed_pnls),
                "winCount": wins,
                "winRatePct": win_rate,
                "realizedPnl": round(realized_total, 2),
                "grossRealizedPnl": gross_realized_pnl,
                "totalFees": round(total_fees, 4),
                "totalSlippage": round(total_slippage, 4),
                "totalCosts": round(total_costs, 2),
                "tradedNotional": round(traded_notional, 2),
                "effectiveCostPct": effective_cost_pct,
                "flippedByFees": flipped_by_fees,
                "bestTradePnl": round(max(closed_pnls), 2) if closed_pnls else 0.0,
                "worstTradePnl": round(min(closed_pnls), 2) if closed_pnls else 0.0,
                "lastFills": last_fills,
            },
            ensure_ascii=False,
        )
    finally:
        conn.close()


def dedupe_append_price_alerts(
    existing_json: str,
    candidates_json: str,
    max_active: int = 20,
) -> str:
    """Agrega alertas locales válidas evitando duplicados activos (mismo par, dirección y precio ≈) y respetando tope."""
    try:
        existing_raw = json.loads(existing_json) if existing_json else []
    except Exception:
        existing_raw = []
    if not isinstance(existing_raw, list):
        existing_raw = []

    try:
        candidates_raw = json.loads(candidates_json) if candidates_json else []
    except Exception:
        candidates_raw = []
    if not isinstance(candidates_raw, list):
        candidates_raw = []

    now = _now_iso()
    alerts: list[dict[str, Any]] = []
    active_keys: set[tuple[str, str, float]] = set()
    active_count = 0

    for item in existing_raw:
        if not isinstance(item, dict):
            continue
        pair = str(item.get("pair", ""))
        direction = str(item.get("direction", "")).lower()
        try:
            target = round(float(item.get("target", 0.0)), 6)
        except (TypeError, ValueError):
            continue
        if pair not in ALLOWED_PAIRS or direction not in ("above", "below") or target <= 0.0:
            continue
        triggered = bool(item.get("triggered", False))
        entry = {
            "id": str(item.get("id") or _make_id("alr")),
            "pair": pair,
            "direction": direction,
            "target": target,
            "triggered": triggered,
            "triggeredPrice": item.get("triggeredPrice"),
            "triggeredAt": item.get("triggeredAt"),
            "createdAt": str(item.get("createdAt") or now),
        }
        alerts.append(entry)
        if not triggered:
            active_count += 1
            active_keys.add((pair, direction, round(target, 4)))

    added = 0
    skipped_dup = 0
    skipped_cap = 0
    skipped_invalid = 0

    for cand in candidates_raw:
        if not isinstance(cand, dict):
            skipped_invalid += 1
            continue
        pair = str(cand.get("pair", ""))
        direction = str(cand.get("direction", "")).lower()
        try:
            target = round(float(cand.get("target", 0.0)), 6)
        except (TypeError, ValueError):
            skipped_invalid += 1
            continue
        if pair not in ALLOWED_PAIRS or direction not in ("above", "below") or target <= 0.0:
            skipped_invalid += 1
            continue
        key = (pair, direction, round(target, 4))
        if key in active_keys:
            skipped_dup += 1
            continue
        if active_count >= max_active:
            skipped_cap += 1
            continue
        alerts.append(
            {
                "id": _make_id("alr"),
                "pair": pair,
                "direction": direction,
                "target": target,
                "triggered": False,
                "triggeredPrice": None,
                "triggeredAt": None,
                "createdAt": now,
            }
        )
        active_keys.add(key)
        active_count += 1
        added += 1

    return json.dumps(
        {
            "addedCount": added,
            "skippedDuplicates": skipped_dup,
            "skippedCap": skipped_cap,
            "skippedInvalid": skipped_invalid,
            "activeCount": active_count,
            "maxActive": max_active,
            "alerts": alerts,
        },
        ensure_ascii=False,
    )


def compute_paper_order_preview(
    base_dir: str,
    pair: str,
    side: str,
    value: float,
    ref_price: float,
    quote_age_seconds: int = 0,
    max_quote_age_seconds: int = 600,
) -> str:
    """Calcula vista previa exacta PAPER (cantidad, comisión, deslizamiento, PnL neto estimado y frescura de cotización)."""
    safe_side = str(side).lower()
    if pair not in ALLOWED_PAIRS or safe_side not in ("buy", "sell"):
        return json.dumps({"ok": False, "error": "Par o lado no permitido."}, ensure_ascii=False)
    if float(ref_price) <= 0.0 or float(value) <= 0.0:
        return json.dumps({"ok": False, "error": "Valor y precio deben ser positivos."}, ensure_ascii=False)

    age_s = max(0, int(quote_age_seconds))
    quote_stale = age_s > int(max_quote_age_seconds)
    age_min = round(age_s / 60.0, 1)
    stale_msg = (
        f"Cotización con {age_min} min de antigüedad (límite {int(max_quote_age_seconds // 60)} min). Actualiza antes si deseas precio reciente."
        if quote_stale
        else ""
    )

    cost_side = COMMISSION_RATE + SLIPPAGE_RATE
    rt_cost_pct = round(cost_side * 2.0 * 100.0, 3)
    fee_tag = "BNB" if FEE_PROFILE == "bnb" else "Estándar"

    if safe_side == "buy":
        gross = float(value)
        fee = gross * COMMISSION_RATE
        slip = gross * SLIPPAGE_RATE
        qty = gross / float(ref_price)
        be_price = float(ref_price) * (1.0 + cost_side) / (1.0 - cost_side)
        min_move_pct = round(((be_price - float(ref_price)) / float(ref_price)) * 100.0, 3)
        est_rt_cost_usdt = round((fee + slip) * 2.0, 4)
        cost_notice = (
            f"Para no perder, debe subir al menos +{min_move_pct:.3f}% (≥ {round(be_price, 2)} USDT) "
            f"para cubrir costes fijos {fee_tag} (~{est_rt_cost_usdt:.2f} USDT ida/vuelta)."
        )
        return json.dumps(
            {
                "ok": True,
                "side": "buy",
                "pair": pair,
                "refPrice": round(float(ref_price), 4),
                "estimatedQty": round(qty, 6),
                "grossNotional": round(gross, 2),
                "estimatedFee": round(fee, 4),
                "estimatedSlippage": round(slip, 4),
                "totalDebit": round(gross + fee + slip, 2),
                "breakevenPrice": round(be_price, 4),
                "minMovePct": min_move_pct,
                "roundTripCostUsdt": est_rt_cost_usdt,
                "costNotice": cost_notice,
                "quoteAgeSeconds": age_s,
                "quoteStale": quote_stale,
                "staleMessage": stale_msg,
                "feeProfile": FEE_PROFILE,
                "roundTripCostPct": rt_cost_pct,
            },
            ensure_ascii=False,
        )

    # sell preview using fraction (0 < value <= 1.0)
    frac = float(value)
    if frac > 1.0 + 1e-9:
        return json.dumps({"ok": False, "error": "Fracción de venta inválida."}, ensure_ascii=False)
    paper = json.loads(get_paper_summary(base_dir))
    if not paper.get("hasAccount"):
        return json.dumps({"ok": False, "error": "Crea primero una cartera PAPER virtual."}, ensure_ascii=False)
    pos = next((p for p in (paper.get("openPositions") or []) if p["pair"] == pair), None)
    if not pos:
        return json.dumps({"ok": False, "error": f"No hay posición abierta en {pair}."}, ensure_ascii=False)

    open_qty = float(pos["quantity"])
    avg_entry = float(pos["avgEntryPrice"])
    sell_qty = open_qty if frac >= 0.999999 else open_qty * frac
    gross = sell_qty * float(ref_price)
    fee = gross * COMMISSION_RATE
    slip = gross * SLIPPAGE_RATE
    entry_costs = avg_entry * sell_qty * cost_side
    total_rt_cost = entry_costs + fee + slip
    gross_price_pnl = (float(ref_price) - avg_entry) * sell_qty
    est_net_pnl = gross_price_pnl - total_rt_cost
    clears_fixed_costs = est_net_pnl > 0.0
    if gross_price_pnl > 0.0 and not clears_fixed_costs:
        cost_warning = (
            f"TRAMPA DE COMISIÓN: ganancia bruta +{gross_price_pnl:.2f} USDT, "
            f"pero PIERDES {est_net_pnl:.2f} USDT netos tras costes fijos {fee_tag} ({total_rt_cost:.2f} USDT)."
        )
    elif not clears_fixed_costs:
        cost_warning = (
            f"PÉRDIDA NETA tras costes fijos {fee_tag} ({total_rt_cost:.2f} USDT): {est_net_pnl:.2f} USDT."
        )
    else:
        cost_warning = (
            f"OK: supera costes fijos {fee_tag} ({total_rt_cost:.2f} USDT) · ganancia neta +{est_net_pnl:.2f} USDT."
        )

    return json.dumps(
        {
            "ok": True,
            "side": "sell",
            "pair": pair,
            "refPrice": round(float(ref_price), 4),
            "fraction": round(frac, 2),
            "estimatedQty": round(sell_qty, 6),
            "grossNotional": round(gross, 2),
            "estimatedFee": round(fee, 4),
            "estimatedSlippage": round(slip, 4),
            "netCredit": round(gross - fee - slip, 2),
            "grossPricePnl": round(gross_price_pnl, 2),
            "totalRoundTripCostUsdt": round(total_rt_cost, 4),
            "estimatedNetPnl": round(est_net_pnl, 2),
            "clearsFixedCosts": clears_fixed_costs,
            "costWarning": cost_warning,
            "quoteAgeSeconds": age_s,
            "quoteStale": quote_stale,
            "staleMessage": stale_msg,
            "feeProfile": FEE_PROFILE,
            "roundTripCostPct": rt_cost_pct,
        },
        ensure_ascii=False,
    )


def get_paper_open_positions_targets(base_dir: str, prices_json: str = "{}") -> str:
    """Calcula break-even exacto y objetivos netos (-1%, +1%, +2%) tras comisiones y deslizamiento para posiciones PAPER abiertas."""
    try:
        raw_prices = json.loads(prices_json) if prices_json else {}
    except Exception:
        raw_prices = {}
    if not isinstance(raw_prices, dict):
        raw_prices = {}

    cost_side = COMMISSION_RATE + SLIPPAGE_RATE
    denom = 1.0 - cost_side

    def _price_for_net_pct(entry_price: float, target_pct: float) -> float:
        return entry_price * (1.0 + cost_side + target_pct) / denom

    paper = json.loads(get_paper_summary(base_dir))
    if not paper.get("hasAccount"):
        return json.dumps({"hasAccount": False, "feeProfile": FEE_PROFILE, "positions": []}, ensure_ascii=False)

    out_positions: list[dict[str, Any]] = []
    for pos in paper.get("openPositions") or []:
        pair = pos["pair"]
        qty = float(pos["quantity"])
        entry = float(pos["avgEntryPrice"])
        if qty <= 0.0 or entry <= 0.0:
            continue

        be_price = _price_for_net_pct(entry, 0.0)
        tp_1 = _price_for_net_pct(entry, 0.01)
        tp_2 = _price_for_net_pct(entry, 0.02)
        sl_1 = _price_for_net_pct(entry, -0.01)

        mark_raw = raw_prices.get(pair)
        try:
            mark = float(mark_raw) if mark_raw is not None else 0.0
        except (TypeError, ValueError):
            mark = 0.0

        if mark > 0.0:
            dist_pct = ((be_price - mark) / mark) * 100.0
            in_profit = mark > be_price
            gross_pct = ((mark - entry) / entry) * 100.0
            entry_cost = entry * qty * cost_side
            exit_cost = mark * qty * cost_side
            net_pct = (((mark - entry) * qty - entry_cost - exit_cost) / (entry * qty)) * 100.0
            in_fee_trap = (mark > entry) and (not in_profit)
        else:
            mark = 0.0
            dist_pct = None
            in_profit = None
            gross_pct = None
            net_pct = None
            in_fee_trap = False

        out_positions.append(
            {
                "pair": pair,
                "quantity": round(qty, 6),
                "avgEntryPrice": round(entry, 4),
                "breakevenPrice": round(be_price, 4),
                "stopLoss1PctPrice": round(sl_1, 4),
                "target1PctPrice": round(tp_1, 4),
                "target2PctPrice": round(tp_2, 4),
                "markPrice": round(mark, 4) if mark > 0.0 else None,
                "grossReturnPct": round(gross_pct, 2) if gross_pct is not None else None,
                "netReturnPct": round(net_pct, 2) if net_pct is not None else None,
                "inFeeTrap": in_fee_trap,
                "distanceToBreakevenPct": round(dist_pct, 2) if dist_pct is not None else None,
                "inProfitAfterCosts": in_profit,
            }
        )

    return json.dumps(
        {
            "hasAccount": True,
            "feeProfile": FEE_PROFILE,
            "costPerSidePct": round(cost_side * 100.0, 3),
            "roundTripCostPct": round(cost_side * 2.0 * 100.0, 3),
            "positions": out_positions,
        },
        ensure_ascii=False,
    )


def get_local_storage_report(base_dir: str, backup_dir: str = "") -> str:
    """Reporte de solo lectura del tamaño en disco de las 3 bases SQLite, respaldos y conteo de filas."""
    db_sizes: dict[str, int] = {}
    total_db_bytes = 0
    for key, fname in DB_FILES.items():
        fpath = os.path.join(base_dir, fname)
        sz = os.path.getsize(fpath) if os.path.exists(fpath) else 0
        db_sizes[key] = int(sz)
        total_db_bytes += int(sz)

    backup_bytes = 0
    if backup_dir and os.path.isdir(backup_dir):
        for entry in os.listdir(backup_dir):
            full = os.path.join(backup_dir, entry)
            if os.path.isfile(full):
                backup_bytes += int(os.path.getsize(full))

    fills_count = 0
    ev_count = 0
    audit_count = 0
    exec_count = 0

    if os.path.exists(os.path.join(base_dir, DB_FILES["paper"])):
        c = _open_db(base_dir, "paper")
        try:
            fills_count = int(c.execute("SELECT COUNT(*) FROM paper_fills").fetchone()[0])
        finally:
            c.close()
    if os.path.exists(os.path.join(base_dir, DB_FILES["evidence"])):
        c = _open_db(base_dir, "evidence")
        try:
            ev_count = int(c.execute("SELECT COUNT(*) FROM evaluation_evidence").fetchone()[0])
        finally:
            c.close()
    if os.path.exists(os.path.join(base_dir, DB_FILES["security"])):
        c = _open_db(base_dir, "security")
        try:
            audit_count = int(c.execute("SELECT COUNT(*) FROM audit_events").fetchone()[0])
            exec_count = int(c.execute("SELECT COUNT(*) FROM job_executions").fetchone()[0])
        finally:
            c.close()

    total_kb = round((total_db_bytes + backup_bytes) / 1024.0, 1)
    needs_pruning = (exec_count > 200) or (audit_count > 300)
    return json.dumps(
        {
            "dbBytes": db_sizes,
            "totalDbBytes": total_db_bytes,
            "backupBytes": backup_bytes,
            "totalKb": total_kb,
            "counts": {
                "paperFills": fills_count,
                "evidenceSplits": ev_count,
                "auditEvents": audit_count,
                "jobExecutions": exec_count,
            },
            "needsPruning": needs_pruning,
        },
        ensure_ascii=False,
    )


def prune_old_security_logs(
    base_dir: str,
    keep_executions: int = 100,
    keep_audits: int = 150,
) -> str:
    """Poda únicamente registros antiguos en security.db (nunca toca running, paper.db ni evidence.db)."""
    keep_e = max(10, int(keep_executions))
    keep_a = max(20, int(keep_audits))

    conn = _open_db(base_dir, "security")
    try:
        conn.execute("BEGIN IMMEDIATE")
        del_exec = conn.execute(
            """DELETE FROM job_executions
               WHERE status != 'running'
                 AND id NOT IN (
                   SELECT id FROM job_executions
                   ORDER BY started_at DESC, id DESC
                   LIMIT ?
                 )""",
            (keep_e,),
        ).rowcount
        del_audit = conn.execute(
            """DELETE FROM audit_events
               WHERE id NOT IN (
                 SELECT id FROM audit_events
                 ORDER BY timestamp DESC, id DESC
                 LIMIT ?
               )""",
            (keep_a,),
        ).rowcount
        if del_exec > 0 or del_audit > 0:
            conn.execute(
                """INSERT INTO audit_events (id, timestamp, category, severity, message, detail)
                   VALUES (?, ?, 'maintenance', 'info', ?, ?)""",
                (
                    _make_id("aud"),
                    _now_iso(),
                    "Poda de registros antiguos en security.db",
                    f"Ejecuciones eliminadas: {del_exec} · Eventos eliminados: {del_audit}",
                ),
            )
        conn.commit()
        if del_exec > 0 or del_audit > 0:
            conn.execute("VACUUM")
        remaining_exec = int(conn.execute("SELECT COUNT(*) FROM job_executions").fetchone()[0])
        remaining_audit = int(conn.execute("SELECT COUNT(*) FROM audit_events").fetchone()[0])
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
        return json.dumps(
            {
                "ok": integrity == "ok",
                "deletedExecutions": int(del_exec),
                "deletedAudits": int(del_audit),
                "remainingExecutions": remaining_exec,
                "remainingAudits": remaining_audit,
                "integrity": str(integrity),
            },
            ensure_ascii=False,
        )
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        conn.close()












