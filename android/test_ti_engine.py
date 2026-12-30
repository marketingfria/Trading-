import json
import os
import sqlite3
import tempfile
import unittest
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "app", "src", "main", "python"))
import ti_engine  # noqa: E402
import ti_evaluation  # noqa: E402
import ti_indicators  # noqa: E402


class TestTiEnginePython(unittest.TestCase):
    def test_initialize_and_recover_interrupted_jobs(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw = ti_engine.initialize_and_diagnose(tmp)
            data = json.loads(raw)
            self.assertEqual(data["appId"], "com.tradinginteligente.paper")
            self.assertEqual(data["appVersion"], "1.0.0")
            self.assertEqual(data["mode"], "PAPER")
            self.assertEqual(data["state"], "READY")
            self.assertEqual(data["allowsRealOrders"], False)
            self.assertEqual(len(data["databases"]), 3)
            for db in data["databases"]:
                self.assertEqual(db["schemaVersion"], 2)
                self.assertTrue(db["integrityOk"])
                self.assertTrue(db["foreignKeysOk"])

            # Simulate crash leaving a running execution
            sec_path = os.path.join(tmp, "security.db")
            conn = sqlite3.connect(sec_path)
            conn.execute(
                """INSERT INTO job_executions
                   (id, job_id, kind, trigger_source, status, started_at, summary)
                   VALUES ('run-crash', 'job-lightweight-check', 'lightweight_check', 'scheduler', 'running', '2026-12-22T00:00:00Z', 'En curso')"""
            )
            conn.commit()
            conn.close()

            data2 = json.loads(ti_engine.initialize_and_diagnose(tmp))
            self.assertEqual(data2["state"], "DEGRADED")
            self.assertEqual(data2["interruptedRecovered"], 1)

    def test_paper_equation_and_holdout_lock(self):
        eq = ti_engine.validate_paper_equation(10000, 500, 1000, 200, 2.5, 9697.5)
        self.assertTrue(eq["balanced"])
        bad = ti_engine.validate_paper_equation(10000, 0, 500, 0, 1, 9500)
        self.assertFalse(bad["balanced"])

        blocked = ti_engine.evaluate_holdout_mutation(True, "holdout")
        self.assertFalse(blocked["allowed"])
        allowed = ti_engine.evaluate_holdout_mutation(True, "in_sample")
        self.assertTrue(allowed["allowed"])

    def test_supervisor_defaults_to_wait_not_authorized(self):
        res = ti_engine.run_six_agents_fail_closed("BTC/USDT", market_fresh=False)
        self.assertEqual(res["decision"], "WAIT")
        self.assertEqual(res["execution"], "NOT_AUTHORIZED")
        self.assertFalse(res["canExecuteRealOrders"])
        self.assertEqual(len(res["agents"]), 6)

    def test_full_paper_buy_cycle_and_insufficient_cash_block(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            acc = json.loads(ti_engine.create_paper_account(tmp, "Test Android", 1000.0))
            self.assertTrue(acc["hasAccount"])
            self.assertEqual(acc["availableCash"], 1000.0)

            after_buy = json.loads(ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 500.0, 50000.0))
            # BNB por defecto: 500 + 0.375 fee (0.075%) + 0.25 slippage (0.05%) = 500.625 -> remaining 499.375 (499.38 redondeado 2 dec)
            self.assertAlmostEqual(after_buy["availableCash"], 499.38, places=2)
            self.assertEqual(after_buy["fillsCount"], 1)
            self.assertEqual(len(after_buy["openPositions"]), 1)
            self.assertTrue(after_buy["invariant"]["balanced"])
            self.assertEqual(after_buy["invariant"]["difference"], 0.0)

            with self.assertRaises(ValueError):
                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 600.0, 50000.0)
            with self.assertRaises(ValueError):
                ti_engine.execute_paper_buy_cycle(tmp, "DOGE/USDT", 50.0, 0.2)

    def test_indicators_and_closed_candle_filtering(self):
        interval_ms = 900_000
        start = 1_700_000_000_000
        candles = []
        price = 40000.0
        for i in range(60):
            price += 35.0
            candles.append(
                {
                    "openTime": start + i * interval_ms,
                    "closeTime": start + (i + 1) * interval_ms - 1,
                    "open": price - 20,
                    "high": price + 25,
                    "low": price - 30,
                    "close": price,
                    "volume": 100.0,
                }
            )
        # Append one unclosed bar that MUST be discarded
        candles.append(
            {
                "openTime": start + 60 * interval_ms,
                "closeTime": start + 61 * interval_ms - 1,
                "open": price,
                "high": price + 10,
                "low": price - 10,
                "close": price + 5,
                "volume": 10.0,
            }
        )
        # Append a duplicate of the first closed bar (MUST be deduplicated)
        candles.append(dict(candles[0]))
        now_ms = start + 60 * interval_ms + 5000
        filtered = ti_indicators.filter_closed_candles(candles, now_ms, interval_ms)
        self.assertEqual(len(filtered["candles"]), 60)
        self.assertEqual(filtered["discardedOpen"], 1)
        self.assertEqual(filtered["discardedDuplicates"], 1)
        self.assertTrue(filtered["integrityOk"])
        self.assertTrue(filtered["freshnessOk"])

        tech = ti_indicators.analyze_technicals(filtered["candles"])
        self.assertEqual(tech["bias"], "BULLISH")
        self.assertIsNotNone(tech["indicators"]["ema20"])
        self.assertIsNotNone(tech["indicators"]["rsi14"])
        self.assertIsNotNone(tech["indicators"]["macd"])
        self.assertIsNotNone(tech["indicators"]["bollinger"])

    def test_paper_sell_cycle_partial_and_full_close(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "Test Venta", 2000.0)
            # Buy 500 USDT at 50000 => 0.01 BTC, buy costs = 0.625 (BNB 0.075% + 0.05%), cash = 1499.375
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 500.0, 50000.0)

            # Partial sell: 0.004 BTC at 55000 => price PnL +20.00, entry costs 0.25, exit costs 0.275 => net +19.475
            after_partial = json.loads(
                ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 55000.0, quantity=0.004)
            )
            self.assertAlmostEqual(after_partial["availableCash"], 1719.1, places=2)
            self.assertEqual(len(after_partial["openPositions"]), 1)
            self.assertAlmostEqual(after_partial["openPositions"][0]["quantity"], 0.006, places=8)
            self.assertAlmostEqual(after_partial["realizedPnlTotal"], 19.475, places=4)
            self.assertTrue(after_partial["invariant"]["balanced"])

            # Over-sell MUST be rejected without mutating DB
            with self.assertRaises(ValueError):
                ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 55000.0, quantity=0.01)

            # Full close remaining 0.006 BTC at 52000 => price PnL +12.00, entry costs 0.375, exit costs 0.39 => net +11.235
            # Total net realized PnL = 19.475 + 11.235 = 30.71 == final cash (2030.71) - initial (2000.0)
            after_close = json.loads(ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 52000.0))
            self.assertEqual(len(after_close["openPositions"]), 0)
            self.assertEqual(after_close["closedPositionsCount"], 1)
            self.assertEqual(after_close["fillsCount"], 3)
            self.assertAlmostEqual(after_close["availableCash"], 2030.71, places=2)
            self.assertAlmostEqual(after_close["realizedPnlTotal"], 30.71, places=4)
            self.assertAlmostEqual(
                after_close["realizedPnlTotal"],
                after_close["availableCash"] - after_close["initialBalance"],
                places=2,
            )
            self.assertTrue(after_close["invariant"]["balanced"])
            self.assertEqual(after_close["invariant"]["difference"], 0.0)

            # Selling again with no open position MUST fail
            with self.assertRaises(ValueError):
                ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 52000.0)

    def test_scheduled_job_runner_and_automation_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "Auto PAPER", 1000.0)

            job_res = json.loads(
                ti_engine.run_scheduled_job(
                    tmp,
                    "job-lightweight-check",
                    "lightweight_check",
                    "ETH/USDT",
                    "workmanager",
                )
            )
            self.assertEqual(job_res["status"], "completed")
            self.assertIn("READY", job_res["summary"])
            self.assertIn("cuadrada", job_res["summary"])

            auto = json.loads(ti_engine.get_automation_summary(tmp))
            self.assertEqual(len(auto["jobs"]), 2)
            self.assertEqual(auto["jobs"][0]["id"], "job-lightweight-check")
            self.assertEqual(auto["jobs"][0]["lastStatus"], "completed")
            self.assertEqual(len(auto["recentExecutions"]), 1)
            self.assertEqual(auto["recentExecutions"][0]["triggerSource"], "workmanager")

            # Verify audit event was written in security.db
            conn = sqlite3.connect(os.path.join(tmp, "security.db"))
            audit_count = conn.execute(
                "SELECT COUNT(*) FROM audit_events WHERE category = 'automation'"
            ).fetchone()[0]
            conn.close()
            self.assertEqual(audit_count, 1)

    def test_build_diagnostic_export_contains_all_sections(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "Diag PAPER", 5000.0)
            ti_engine.execute_paper_buy_cycle(tmp, "SOL/USDT", 250.0, 125.0)
            ti_engine.run_scheduled_job(tmp, "job-lightweight-check", "lightweight_check", "SOL/USDT", "manual")

            report = ti_engine.build_diagnostic_export(tmp, "SOL/USDT")
            self.assertIn("=== REPORTE TRADING INTELIGENTE ===", report)
            self.assertIn("Estado: READY | Modo: PAPER | Órdenes reales: False", report)
            self.assertIn("paper.db: v2/2 | OK", report)
            self.assertIn("evidence.db: v2/2 | OK", report)
            self.assertIn("security.db: v2/2 | OK", report)
            self.assertIn("Holdout bloqueado: SI", report)
            self.assertIn("Ecuación contable: CUADRADA", report)
            self.assertIn("SOL/USDT", report)
            self.assertIn("[AUTOMATIZACIÓN WORKMANAGER]", report)
            self.assertIn("completed", report)

    def test_same_price_round_trip_pnl_matches_costs(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "RoundTrip", 10000.0)
            # Match exact 2-cycle 22-fill report: 19 buys -> close, then 1 buy -> close
            for _ in range(19):
                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 500.0, 46923.99)
            ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 46923.99)
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 500.0, 46923.99)
            closed = json.loads(ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 46923.99))
            self.assertEqual(closed["fillsCount"], 22)
            self.assertEqual(closed["closedPositionsCount"], 2)
            # 10,000 USDT comprados y vendidos al mismo precio con BNB (0.25% ida/vuelta) = 25.00 USDT coste
            self.assertEqual(closed["availableCash"], 9975.0)
            self.assertEqual(closed["totalCosts"], 25.0)
            self.assertEqual(closed["realizedPnlTotal"], -25.0)
            self.assertTrue(closed["invariant"]["balanced"])
            self.assertEqual(closed["invariant"]["difference"], 0.0)

    def test_fresh_running_job_not_interrupted(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            sec_path = os.path.join(tmp, "security.db")
            conn = sqlite3.connect(sec_path)
            conn.execute(
                """INSERT INTO job_executions
                   (id, job_id, kind, trigger_source, status, started_at, summary)
                   VALUES ('run-fresh', 'job-lightweight-check', 'lightweight_check', 'workmanager', 'running', ?, 'En curso')""",
                (ti_engine._now_iso(),),
            )
            conn.commit()
            conn.close()

            diag = json.loads(ti_engine.initialize_and_diagnose(tmp))
            self.assertEqual(diag["state"], "READY")
            self.assertEqual(diag["interruptedRecovered"], 0)

    def test_multitimeframe_alignment_and_six_agents(self):
        self.assertEqual(
            ti_engine.evaluate_multitimeframe_alignment({"1h": "BULLISH", "15m": "BULLISH", "5m": "BULLISH"}),
            "ALIGNED_BULLISH",
        )
        self.assertEqual(
            ti_engine.evaluate_multitimeframe_alignment({"1h": "BEARISH", "15m": "BEARISH", "5m": "BEARISH"}),
            "ALIGNED_BEARISH",
        )
        self.assertEqual(
            ti_engine.evaluate_multitimeframe_alignment({"1h": "BULLISH", "15m": "BULLISH", "5m": "RANGING"}),
            "PARTIAL_BULLISH",
        )
        self.assertEqual(
            ti_engine.evaluate_multitimeframe_alignment({"1h": "BULLISH", "15m": "RANGING", "5m": "BEARISH"}),
            "MIXED",
        )
        self.assertEqual(
            ti_engine.evaluate_multitimeframe_alignment({"1h": "UNKNOWN", "15m": "BULLISH", "5m": "BULLISH"}),
            "UNKNOWN",
        )

        self.assertEqual(
            ti_engine.evaluate_multitimeframe_alignment({"4h": "BULLISH", "1h": "BULLISH", "15m": "BULLISH", "5m": "BULLISH"}),
            "ALIGNED_BULLISH",
        )
        self.assertEqual(
            ti_engine.evaluate_multitimeframe_alignment({"4h": "BEARISH", "1h": "BEARISH", "15m": "RANGING", "5m": "BULLISH"}),
            "PARTIAL_BEARISH",
        )
        mock_tf = {
            "4h": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BULLISH", "indicators": {"atr14": 900.0}},
            "1h": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BULLISH", "indicators": {"atr14": 450.0}},
            "15m": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BULLISH", "indicators": {"rsi14": 60.2, "ema20": 49900.0, "ema50": 49600.0, "atr14": 300.0}},
            "5m": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BULLISH", "indicators": {"atr14": 120.0}},
        }
        sup = ti_engine.build_live_six_agent_report("BTC/USDT", mock_tf)
        self.assertEqual(sup["alignment"], "ALIGNED_BULLISH")
        self.assertIn("4h=BULLISH", sup["agents"][2]["detail"])
        self.assertIn("1h=BULLISH", sup["agents"][2]["detail"])
        self.assertEqual(sup["decision"], "WAIT")
        self.assertEqual(sup["execution"], "NOT_AUTHORIZED")
        self.assertFalse(sup["canExecuteRealOrders"])
        self.assertEqual(len(sup["agents"]), 6)
        self.assertTrue(sup["costEdgeOk"])  # ATR 0.60% >= 1.5 * 0.25% (BNB)

    def test_reset_paper_account_clears_history_and_audits(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "Old", 10000.0)
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 500.0, 50000.0)
            ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 50000.0)

            reset = json.loads(ti_engine.reset_paper_account(tmp, 10000.0))
            self.assertEqual(reset["availableCash"], 10000.0)
            self.assertEqual(reset["fillsCount"], 0)
            self.assertEqual(reset["closedPositionsCount"], 0)
            self.assertEqual(reset["realizedPnlTotal"], 0.0)
            self.assertTrue(reset["invariant"]["balanced"])

            conn = sqlite3.connect(os.path.join(tmp, "security.db"))
            aud = conn.execute("SELECT COUNT(*) FROM audit_events WHERE category = 'paper'").fetchone()[0]
            conn.close()
            self.assertEqual(aud, 1)

    def test_walk_forward_split_and_evidence_persistence(self):
        import math
        import ti_evaluation

        # Build 300 deterministic oscillating closed candles (zero network)
        interval_ms = 3_600_000
        start = 1_700_000_000_000
        candles = []
        for i in range(300):
            base = 40000.0 + (i * 15.0) + math.sin(i / 5.0) * 800.0
            candles.append(
                {
                    "openTime": start + i * interval_ms,
                    "closeTime": start + (i + 1) * interval_ms - 1,
                    "open": base - 50.0,
                    "high": base + 120.0,
                    "low": base - 120.0,
                    "close": base,
                    "volume": 50.0,
                }
            )

        splits = ti_evaluation.split_walk_forward(candles)
        self.assertEqual(len(splits["in_sample"]), 180)
        self.assertEqual(len(splits["out_of_sample"]), 60)
        self.assertEqual(len(splits["holdout"]), 60)
        self.assertLess(splits["in_sample"][-1]["openTime"], splits["out_of_sample"][0]["openTime"])
        self.assertLess(splits["out_of_sample"][-1]["openTime"], splits["holdout"][0]["openTime"])

        eval_res = ti_evaluation.evaluate_walk_forward(candles, fast=9, slow=21)
        self.assertTrue(eval_res["holdoutLocked"])
        self.assertIn(eval_res["strategyStatus"], ("testing", "rejected"))
        self.assertEqual(eval_res["roundTripCostPct"], 0.25)
        self.assertGreater(eval_res["splits"]["in_sample"]["trades"], 0)

        # Ensure flat/choppy losing series is strictly REJECTED
        flat = [
            {
                "openTime": start + i * interval_ms,
                "closeTime": start + (i + 1) * interval_ms - 1,
                "open": 100.0,
                "high": 101.0,
                "low": 99.0,
                "close": 100.0 + (0.01 if i % 2 == 0 else -0.01),
                "volume": 10.0,
            }
            for i in range(200)
        ]
        bad_res = ti_evaluation.evaluate_walk_forward(flat, fast=9, slow=21)
        self.assertFalse(bad_res["passedGate"])
        self.assertEqual(bad_res["strategyStatus"], "rejected")
        self.assertEqual(bad_res["verdict"], "RECHAZADA")

        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.persist_walk_forward_evidence(tmp, "BTC/USDT", "1h", eval_res)
            summary = json.loads(ti_engine.get_evidence_summary(tmp))
            self.assertTrue(summary["hasEvidence"])
            self.assertEqual(summary["evidenceCount"], 3)
            self.assertEqual(summary["holdoutAuditCount"], 1)
            self.assertTrue(summary["latestStrategy"]["holdoutLocked"])

            report = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
            self.assertIn("[EVIDENCIAS WALK-FORWARD]", report)
            self.assertIn("ema-cross-9-21", report)
            self.assertIn("in_sample:", report)
            self.assertIn("out_of_sample:", report)
            self.assertIn("holdout:", report)

    def test_local_backup_verify_tamper_and_restore(self):
        with tempfile.TemporaryDirectory() as root:
            db_dir = os.path.join(root, "sqlite")
            backup_dir = os.path.join(root, "backups")

            ti_engine.initialize_and_diagnose(db_dir)
            ti_engine.create_paper_account(db_dir, "BackupTest", 10000.0)
            ti_engine.execute_paper_buy_cycle(db_dir, "BTC/USDT", 500.0, 50000.0)

            created = json.loads(ti_engine.create_backup_json(db_dir, backup_dir))
            self.assertTrue(created["ok"])
            self.assertFalse(created["encrypted"])
            self.assertTrue(os.path.exists(created["path"]))

            verified = json.loads(ti_engine.verify_backup_json(backup_dir))
            self.assertTrue(verified["ok"])
            self.assertEqual(set(verified["databases"].keys()), {"paper", "evidence", "security"})

            # Reset live wallet to 2500.0, then restore and confirm exact recovery of 9499.38 (BNB) + 1 fill
            ti_engine.reset_paper_account(db_dir, 2500.0)
            wiped = json.loads(ti_engine.get_paper_summary(db_dir))
            self.assertEqual(wiped["availableCash"], 2500.0)
            self.assertEqual(wiped["fillsCount"], 0)

            restored = json.loads(ti_engine.restore_backup_json(db_dir, backup_dir))
            self.assertTrue(restored["ok"])
            self.assertTrue(restored["preRestoreSaved"])

            after = json.loads(ti_engine.get_paper_summary(db_dir))
            self.assertAlmostEqual(after["availableCash"], 9499.38, places=2)
            self.assertEqual(after["fillsCount"], 1)
            self.assertTrue(after["invariant"]["balanced"])

            # Verify diagnostic export includes [RESPALDO LOCAL]
            report = ti_engine.build_diagnostic_export(db_dir, "BTC/USDT")
            self.assertIn("[RESPALDO LOCAL]", report)
            self.assertIn("SHA-256:", report)

            # Tamper with manifest hash -> MUST reject verification and restore cleanly without mutating live DB
            with open(created["path"], "r", encoding="utf-8") as f:
                tampered = json.load(f)
            tampered["payload"]["totalRawBytes"] += 1
            with open(created["path"], "w", encoding="utf-8") as f:
                json.dump(tampered, f)

            bad_verify = json.loads(ti_engine.verify_backup_json(backup_dir))
            self.assertFalse(bad_verify["ok"])
            bad_restore = json.loads(ti_engine.restore_backup_json(db_dir, backup_dir))
            self.assertFalse(bad_restore["ok"])

            still_intact = json.loads(ti_engine.get_paper_summary(db_dir))
            self.assertAlmostEqual(still_intact["availableCash"], 9499.38, places=2)

    def test_build_chart_series_alignment(self):
        empty = ti_engine.build_chart_series([])
        self.assertEqual(empty, {"candles": [], "ema20": [], "ema50": []})

        # 60 closed candles -> max_bars=48 trims evenly with aligned EMA20/EMA50
        candles = []
        for i in range(60):
            base = 45000.0 + i * 25.0
            candles.append(
                {
                    "open": base - 10.0,
                    "high": base + 30.0,
                    "low": base - 25.0,
                    "close": base,
                }
            )
        series = ti_engine.build_chart_series(candles, max_bars=48)
        self.assertEqual(len(series["candles"]), 48)
        self.assertEqual(len(series["ema20"]), 48)
        self.assertEqual(len(series["ema50"]), 48)
        # First 12 trimmed -> indices 0..6 for EMA20 (period 20 -> 19 leading Nones) are None
        self.assertIsNone(series["ema20"][0])
        self.assertIsNotNone(series["ema20"][-1])
        # EMA50 (period 50 -> 49 leading Nones, 12 trimmed -> 37 leading Nones in slice)
        self.assertIsNone(series["ema50"][36])
        self.assertIsNotNone(series["ema50"][37])
        self.assertIsNotNone(series["ema50"][-1])
        last_bar = series["candles"][-1]
        self.assertEqual(set(last_bar.keys()), {"o", "h", "l", "c"})
        self.assertEqual(last_bar["c"], 45000.0 + 59 * 25.0)

    def test_strategy_suite_three_strategies_oos_ranking(self):
        import math
        import ti_evaluation

        interval_ms = 3_600_000
        start = 1_700_000_000_000
        # 400 oscillating trending candles so all 3 strategies trigger real trades
        candles = []
        for i in range(400):
            base = 40000.0 + (i * 12.0) + math.sin(i / 4.5) * 950.0 + math.cos(i / 11.0) * 400.0
            candles.append(
                {
                    "openTime": start + i * interval_ms,
                    "closeTime": start + (i + 1) * interval_ms - 1,
                    "open": base - 40.0,
                    "high": base + 140.0,
                    "low": base - 140.0,
                    "close": base,
                    "volume": 80.0,
                }
            )

        # Too-short series must stay safely empty with zero trades
        short_suite = ti_evaluation.evaluate_strategy_suite(candles[:20])
        self.assertEqual(len(short_suite["strategies"]), 3)
        for st in short_suite["strategies"]:
            self.assertEqual(st["splits"]["in_sample"]["trades"], 0)
            self.assertEqual(st["strategyStatus"], "rejected")

        suite = ti_evaluation.evaluate_strategy_suite(candles)
        self.assertEqual(suite["rankingBasis"], "out_of_sample_only")
        self.assertTrue(suite["holdoutLocked"])
        ids = {s["strategyId"] for s in suite["strategies"]}
        self.assertEqual(ids, {"ema-cross-9-21", "rsi-mean-reversion-14", "bollinger-breakout-20"})

        for st in suite["strategies"]:
            self.assertTrue(st["holdoutLocked"])
            self.assertIn(st["strategyStatus"], ("testing", "rejected"))
            for sp_name in ("in_sample", "out_of_sample", "holdout"):
                sp = st["splits"][sp_name]
                self.assertIn("maxConsecutiveLosses", sp)
                self.assertIn("sharpeLike", sp)
                self.assertIn("expectancyPct", sp)
                self.assertGreaterEqual(sp["maxConsecutiveLosses"], 0)

        # Confirm persisted ranking matches strictly OOS-first order
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            for st in suite["strategies"]:
                ti_engine.persist_walk_forward_evidence(tmp, "BTC/USDT", "1h", st)
            summary = json.loads(ti_engine.get_evidence_summary(tmp))
            self.assertTrue(summary["hasEvidence"])
            self.assertEqual(summary["rankingBasis"], "out_of_sample_only")
            self.assertEqual(summary["evidenceCount"], 9)
            self.assertEqual(summary["holdoutAuditCount"], 3)
            self.assertEqual(len(summary["strategies"]), 3)
            self.assertEqual(summary["strategies"][0]["id"], suite["bestStrategyId"])

            report = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
            self.assertIn("Ranking: solo OOS", report)
            self.assertIn("ema-cross-9-21", report)
            self.assertIn("rsi-mean-reversion-14", report)
            self.assertIn("bollinger-breakout-20", report)
            self.assertIn("racha ", report)
            self.assertIn("SR ", report)

    def test_audit_log_summary_and_export(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            empty = json.loads(ti_engine.get_audit_log_summary(tmp, 10))
            self.assertEqual(empty["totalCount"], 0)
            self.assertEqual(empty["events"], [])

            ti_engine.create_paper_account(tmp, "AudTest", 10000.0)
            ti_engine.reset_paper_account(tmp, 10000.0)
            ti_engine.run_scheduled_job(tmp, "job-lightweight-check", "lightweight_check", "BTC/USDT", "manual")

            summary = json.loads(ti_engine.get_audit_log_summary(tmp, 1))
            self.assertEqual(summary["totalCount"], 2)
            self.assertEqual(len(summary["events"]), 1)
            self.assertEqual(summary["events"][0]["category"], "automation")

            # Bounds clamping (never raises on extreme limits)
            clamped = json.loads(ti_engine.get_audit_log_summary(tmp, 999))
            self.assertEqual(len(clamped["events"]), 2)

            report = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
            self.assertIn("[AUDITORÍA RECIENTE]", report)
            self.assertIn("automation", report)
            self.assertIn("paper", report)

    def test_equity_snapshot_matches_actual_sell_close(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "EqTest", 10000.0)
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 500.0, 50000.0)

            # Without live price, estimatedEquity MUST stay None (never invent stale prices)
            no_px = json.loads(ti_engine.compute_paper_equity_snapshot(tmp, "{}"))
            self.assertEqual(no_px["unvaluedPositionsCount"], 1)
            self.assertIsNone(no_px["estimatedEquity"])

            # At 52000 mark price, snapshot MUST match actual execute_paper_sell_cycle exactly
            snap = json.loads(ti_engine.compute_paper_equity_snapshot(tmp, json.dumps({"BTC/USDT": 52000.0})))
            closed = json.loads(ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 52000.0))

            self.assertEqual(snap["valuedPositionsCount"], 1)
            self.assertEqual(snap["unvaluedPositionsCount"], 0)
            self.assertAlmostEqual(snap["netUnrealizedPnl"], closed["realizedPnlTotal"], places=2)
            self.assertAlmostEqual(snap["estimatedEquity"], closed["availableCash"], places=2)

    def test_check_paper_order_risk_caps_and_insufficient_cash(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "RiskTest", 1000.0)

            # 200 USDT out of 1000 -> 20% <= 25% OK
            ok_chk = json.loads(ti_engine.check_paper_order_risk(tmp, "BTC/USDT", 200.0, 50000.0))
            self.assertTrue(ok_chk["ok"])
            self.assertFalse(ok_chk["requiresOverride"])
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 200.0, 50000.0)

            # Another 100 USDT in BTC -> ~30% > 25% pair cap (requires override, not insufficient cash)
            pair_cap = json.loads(ti_engine.check_paper_order_risk(tmp, "BTC/USDT", 100.0, 50000.0))
            self.assertFalse(pair_cap["ok"])
            self.assertTrue(pair_cap["requiresOverride"])
            self.assertFalse(pair_cap["insufficientCash"])

            # 500 USDT across ETH + SOL pushes total > 60%
            ti_engine.execute_paper_buy_cycle(tmp, "ETH/USDT", 250.0, 3000.0)
            total_cap = json.loads(ti_engine.check_paper_order_risk(tmp, "SOL/USDT", 200.0, 150.0))
            self.assertFalse(total_cap["ok"])
            self.assertTrue(total_cap["requiresOverride"])

            # 900 USDT exceeds remaining cash -> blocked cleanly (no override)
            cash_blk = json.loads(ti_engine.check_paper_order_risk(tmp, "SOL/USDT", 900.0, 150.0))
            self.assertFalse(cash_blk["ok"])
            self.assertTrue(cash_blk["insufficientCash"])
            self.assertFalse(cash_blk["requiresOverride"])

    def test_paper_history_ordering_clamping_and_export(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            empty = json.loads(ti_engine.get_paper_history(tmp, 10))
            self.assertFalse(empty["hasAccount"])
            self.assertEqual(empty["totalFills"], 0)

            ti_engine.create_paper_account(tmp, "HistTest", 10000.0)
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 250.0, 50000.0)
            ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 51000.0)

            limited = json.loads(ti_engine.get_paper_history(tmp, 1))
            self.assertTrue(limited["hasAccount"])
            self.assertEqual(limited["totalFills"], 2)
            self.assertEqual(len(limited["fills"]), 1)
            self.assertEqual(limited["fills"][0]["side"], "sell")

            clamped = json.loads(ti_engine.get_paper_history(tmp, 999))
            self.assertEqual(len(clamped["fills"]), 2)

            report = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
            self.assertIn("- Últimos fills:", report)
            self.assertIn("[SELL]", report)
            self.assertIn("[BUY]", report)

    def test_paper_performance_stats_and_export(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            empty = json.loads(ti_engine.get_paper_performance_stats(tmp))
            self.assertFalse(empty["hasAccount"])
            self.assertEqual(empty["closedTrades"], 0)

            ti_engine.create_paper_account(tmp, "StatsTest", 10000.0)
            # Trade 1: WIN (+10% price move)
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 500.0, 50000.0)
            ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 55000.0)
            # Trade 2: LOSS (-10% price move)
            ti_engine.execute_paper_buy_cycle(tmp, "ETH/USDT", 500.0, 3000.0)
            ti_engine.execute_paper_sell_cycle(tmp, "ETH/USDT", 2700.0)

            stats = json.loads(ti_engine.get_paper_performance_stats(tmp))
            self.assertTrue(stats["hasAccount"])
            self.assertEqual(stats["closedTrades"], 2)
            self.assertEqual(stats["wins"], 1)
            self.assertEqual(stats["losses"], 1)
            self.assertEqual(stats["winRatePct"], 50.0)
            self.assertEqual(stats["maxConsecutiveLosses"], 1)
            self.assertGreater(stats["totalFeesUsdt"], 0.0)
            self.assertGreater(stats["totalSlippageUsdt"], 0.0)
            self.assertAlmostEqual(
                stats["totalCostsUsdt"],
                stats["totalFeesUsdt"] + stats["totalSlippageUsdt"],
                places=3,
            )
            self.assertGreater(stats["bestTradeUsdt"], 0.0)
            self.assertLess(stats["worstTradeUsdt"], 0.0)

            paper = json.loads(ti_engine.get_paper_summary(tmp))
            self.assertAlmostEqual(stats["netRealizedPnlUsdt"], paper["realizedPnlTotal"], places=3)

            hist = json.loads(ti_engine.get_paper_history(tmp, 10))
            self.assertEqual(hist["stats"]["closedTrades"], 2)

            report = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
            self.assertIn("- Rendimiento cerrado (2 ops):", report)
            self.assertIn("Desglose costes:", report)

    def test_paper_csv_export_header_and_rows(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            empty_csv = ti_engine.build_paper_csv_export(tmp)
            self.assertEqual(
                empty_csv,
                "tipo,fecha_utc,par,lado,cantidad,precio,nocional_usdt,comision_usdt,deslizamiento_usdt,pnl_realizado_usdt",
            )

            ti_engine.create_paper_account(tmp, "CsvTest", 10000.0)
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 250.0, 50000.0)
            ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 52500.0)

            csv_text = ti_engine.build_paper_csv_export(tmp)
            rows = csv_text.splitlines()
            # 1 header + 2 fills + 1 closed position summary
            self.assertEqual(len(rows), 4)
            self.assertTrue(rows[1].startswith("fill,"))
            self.assertTrue(rows[2].startswith("fill,"))
            self.assertTrue(rows[3].startswith("cierre,"))
            self.assertIn("BTC/USDT", rows[3])

    def test_scan_all_pairs_and_partial_failure(self):
        import io
        import time
        from unittest.mock import patch

        now_ms = int(time.time() * 1000)

        def make_rows(interval_ms: int, base_price: float, step: float):
            rows = []
            # 60 closed candles ending just before now_ms so freshnessOk=True
            start = ((now_ms // interval_ms) - 61) * interval_ms
            for i in range(60):
                op = start + i * interval_ms
                cl = op + interval_ms - 1
                px = base_price + i * step
                rows.append([op, str(px - 10), str(px + 30), str(px - 20), str(px), "12.5", cl])
            return rows

        def fake_urlopen(req, timeout=6):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "SOLUSDT" in url:
                raise OSError("timeout simulado")
            interval_ms = 3_600_000 if "interval=1h" in url else 900_000
            base = 50000.0 if "BTCUSDT" in url else 3000.0
            step = 100.0 if "BTCUSDT" in url else 10.0
            payload = json.dumps(make_rows(interval_ms, base, step)).encode("utf-8")

            class _Resp(io.BytesIO):
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    self.close()

            return _Resp(payload)

        with patch("ti_engine.urllib.request.urlopen", side_effect=fake_urlopen):
            res = json.loads(ti_engine.scan_all_pairs())

        self.assertEqual(res["totalPairs"], 3)
        self.assertEqual(res["availableCount"], 2)
        self.assertEqual(res["decision"], "WAIT")
        self.assertEqual(res["execution"], "NOT_AUTHORIZED")
        by_pair = {p["pair"]: p for p in res["pairs"]}
        self.assertTrue(by_pair["BTC/USDT"]["available"])
        self.assertTrue(by_pair["ETH/USDT"]["available"])
        self.assertFalse(by_pair["SOL/USDT"]["available"])
        self.assertEqual(by_pair["SOL/USDT"]["decision"], "WAIT")
        self.assertEqual(by_pair["BTC/USDT"]["bias15m"], "BULLISH")
        self.assertEqual(by_pair["BTC/USDT"]["alignment"], "ALIGNED_BULLISH")
        self.assertIn("costEdgeOk", by_pair["BTC/USDT"])
        self.assertTrue(by_pair["BTC/USDT"]["freshnessOk"])

    def test_sell_fraction_and_equity_curve(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            empty_curve = json.loads(ti_engine.get_paper_equity_curve(tmp))
            self.assertFalse(empty_curve["hasAccount"])
            self.assertEqual(empty_curve["points"], [])

            ti_engine.create_paper_account(tmp, "CurveTest", 10000.0)
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)

            with self.assertRaises(ValueError):
                ti_engine.execute_paper_sell_fraction(tmp, "BTC/USDT", 50000.0, 0.0)
            with self.assertRaises(ValueError):
                ti_engine.execute_paper_sell_fraction(tmp, "BTC/USDT", 50000.0, 1.5)

            # Partial 25% sell leaves 75% open and keeps accounting balanced
            after_25 = json.loads(ti_engine.execute_paper_sell_fraction(tmp, "BTC/USDT", 55000.0, 0.25))
            self.assertTrue(after_25["invariant"]["balanced"])
            self.assertEqual(len(after_25["openPositions"]), 1)
            self.assertAlmostEqual(after_25["openPositions"][0]["quantity"], 0.015, places=6)

            # Close remaining 100% cleanly at a loss to produce drawdown > 0
            after_100 = json.loads(ti_engine.execute_paper_sell_fraction(tmp, "BTC/USDT", 45000.0, 1.0))
            self.assertTrue(after_100["invariant"]["balanced"])
            self.assertEqual(len(after_100["openPositions"]), 0)
            self.assertEqual(after_100["closedPositionsCount"], 1)

            # Second trade wins so equity curve records 3 points (initial, loss, recovery)
            ti_engine.execute_paper_buy_cycle(tmp, "ETH/USDT", 500.0, 3000.0)
            ti_engine.execute_paper_sell_fraction(tmp, "ETH/USDT", 3300.0, 1.0)

            curve = json.loads(ti_engine.get_paper_equity_curve(tmp))
            self.assertTrue(curve["hasAccount"])
            self.assertEqual(len(curve["points"]), 3)
            self.assertEqual(curve["points"][0], 10000.0)
            self.assertGreater(curve["maxDrawdownPct"], 0.0)

            hist = json.loads(ti_engine.get_paper_history(tmp, 10))
            self.assertEqual(hist["equityCurve"]["points"], curve["points"])

    def test_scheduled_job_pause_resume_and_pair_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)

            # Reject invalid pair
            with self.assertRaises(ValueError):
                ti_engine.set_scheduled_job_pair(tmp, "job-full-analysis", "DOGE/USDT")

            # Persist ETH/USDT as preferred pair for 60m job
            auto_pair = json.loads(ti_engine.set_scheduled_job_pair(tmp, "job-full-analysis", "ETH/USDT"))
            full_job = [j for j in auto_pair["jobs"] if j["id"] == "job-full-analysis"][0]
            self.assertEqual(full_job["pair"], "ETH/USDT")
            self.assertTrue(full_job["enabled"])

            # Pause 60m job -> workmanager trigger MUST skip immediately with no execution row
            auto_paused = json.loads(ti_engine.set_scheduled_job_enabled(tmp, "job-full-analysis", False))
            full_job = [j for j in auto_paused["jobs"] if j["id"] == "job-full-analysis"][0]
            self.assertFalse(full_job["enabled"])

            skipped = json.loads(
                ti_engine.run_scheduled_job(tmp, "job-full-analysis", "full_analysis", "BTC/USDT", "workmanager")
            )
            self.assertEqual(skipped["status"], "skipped")
            self.assertEqual(skipped["pair"], "ETH/USDT")
            self.assertIsNone(skipped["executionId"])

            # Re-enable and verify audit trail recorded all changes
            auto_resumed = json.loads(ti_engine.set_scheduled_job_enabled(tmp, "job-full-analysis", True))
            full_job = [j for j in auto_resumed["jobs"] if j["id"] == "job-full-analysis"][0]
            self.assertTrue(full_job["enabled"])

            audit = json.loads(ti_engine.get_audit_log_summary(tmp, 10))
            self.assertGreaterEqual(audit["totalCount"], 3)

    def test_walk_forward_buy_and_hold_benchmark(self):
        import ti_evaluation

        interval_ms = 3_600_000
        start = 1_700_000_000_000
        # 120 monotonic upward candles (+100 per bar) so Buy & Hold return is strictly positive on every split
        candles = []
        for i in range(120):
            base = 10000.0 + i * 100.0
            candles.append(
                {
                    "openTime": start + i * interval_ms,
                    "closeTime": start + (i + 1) * interval_ms - 1,
                    "open": base,
                    "high": base + 50.0,
                    "low": base - 10.0,
                    "close": base + 40.0,
                    "volume": 25.0,
                }
            )
        ev = ti_evaluation.evaluate_walk_forward(candles, fast=9, slow=21, commission_rate=0.001, slippage_rate=0.0005)
        cost_side = 0.0015
        splits = ti_evaluation.split_walk_forward(candles)
        for name in ("in_sample", "out_of_sample", "holdout"):
            sp = ev["splits"][name]
            sc = splits[name]
            expected_bh = round(
                (((sc[-1]["close"] * (1.0 - cost_side)) / (sc[0]["open"] * (1.0 + cost_side))) - 1.0) * 100.0,
                3,
            )
            self.assertAlmostEqual(sp["buyHoldReturnPct"], expected_bh, places=3)
            self.assertGreater(sp["buyHoldReturnPct"], 0.0)
            self.assertAlmostEqual(
                sp["alphaVsHoldPct"],
                round(sp["netReturnPct"] - sp["buyHoldReturnPct"], 3),
                places=2,
            )

        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.persist_walk_forward_evidence(tmp, "BTC/USDT", "1h", ev)
            report = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
            self.assertIn(" | BH ", report)
            self.assertIn(" | α ", report)

    def test_compute_paper_risk_plan_and_net_rr(self):
        self.assertIsNone(ti_engine.compute_paper_risk_plan(None, 100.0))
        self.assertIsNone(ti_engine.compute_paper_risk_plan(50000.0, 0.0))

        # High ATR (1000 on 50000 = 2%) -> raw notional capped cleanly at 25% (2500 USDT)
        plan = ti_engine.compute_paper_risk_plan(50000.0, 1000.0, account_equity=10000.0)
        self.assertIsNotNone(plan)
        self.assertEqual(plan["stopPrice"], 48500.0)
        self.assertEqual(plan["tp1Price"], 52000.0)
        self.assertEqual(plan["tp2Price"], 53000.0)
        # BNB cost = 125 USDT round trip (0.25%) -> net RR TP2 = (3000-125)/(1500+125) = 2875/1625 = 1.77
        self.assertAlmostEqual(plan["netRrToTp2"], round(2875.0 / 1625.0, 2), places=2)
        self.assertLess(plan["netRrToTp2"], 2.0)  # Strictly lower than gross 2.0 RR
        self.assertEqual(plan["suggestedNotionalUsdt"], 2500.0)
        self.assertTrue(plan["cappedByPairLimit"])

        # Very large ATR (5000 on 50000 = 10%) -> sized below 25% cap strictly by 1% risk budget (100 USDT)
        wide = ti_engine.compute_paper_risk_plan(50000.0, 5000.0, account_equity=10000.0)
        self.assertFalse(wide["cappedByPairLimit"])
        self.assertLess(wide["suggestedNotionalUsdt"], 1000.0)

        # Embedded cleanly inside build_live_six_agent_report without authorizing orders
        tf_mock = {
            "15m": {
                "freshnessOk": True,
                "integrityOk": True,
                "gaps": 0,
                "lastClose": 50000.0,
                "bias": "BULLISH",
                "indicators": {"atr14": 1000.0, "rsi14": 58.0, "ema20": 49800.0, "ema50": 49500.0},
            }
        }
        rep = ti_engine.build_live_six_agent_report("BTC/USDT", tf_mock)
        self.assertEqual(rep["decision"], "WAIT")
        self.assertEqual(rep["execution"], "NOT_AUTHORIZED")
        self.assertIsNotNone(rep["riskPlan"])

    def test_multitimeframe_attaches_risk_plan_to_charts(self):
        import io
        import time
        from unittest.mock import patch

        now_ms = int(time.time() * 1000)

        def fake_urlopen(req, timeout=6):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "interval=4h" in url:
                interval_ms = 14_400_000
            elif "interval=1h" in url:
                interval_ms = 3_600_000
            elif "interval=5m" in url:
                interval_ms = 300_000
            else:
                interval_ms = 900_000
            start = ((now_ms // interval_ms) - 61) * interval_ms
            rows = []
            for i in range(60):
                op = start + i * interval_ms
                cl = op + interval_ms - 1
                px = 50000.0 + i * 25.0
                rows.append([op, str(px - 10), str(px + 30), str(px - 20), str(px), "10.0", cl])
            payload = json.dumps(rows).encode("utf-8")

            class _Resp(io.BytesIO):
                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    self.close()

            return _Resp(payload)

        with patch("ti_engine.urllib.request.urlopen", side_effect=fake_urlopen):
            res = json.loads(ti_engine.run_multitimeframe_analysis("BTC/USDT"))

        self.assertTrue(res["available"])
        self.assertEqual(res["decision"], "WAIT")
        for tf in ("4h", "1h", "15m", "5m"):
            chart = res["chartByTimeframe"][tf]
            self.assertIn("meta", chart)
            self.assertIn("riskPlan", chart)
            rp = chart["riskPlan"]
            self.assertTrue(rp["available"])
            self.assertLess(rp["stopPrice"], rp["entryPrice"])
            self.assertGreater(rp["tp2Price"], rp["tp1Price"])

    def test_evidence_csv_export_header_and_rows(self):
        import ti_evaluation

        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            empty_csv = ti_engine.build_evidence_csv_export(tmp)
            self.assertEqual(
                empty_csv,
                "fecha_utc,estrategia_id,version,par,temporalidad,bloque,operaciones,neto_pct,buy_hold_pct,alfa_pct,profit_factor,drawdown_pct,esperanza_pct,racha_neg,sharpe_like,veredicto,holdout_bloqueado",
            )

            interval_ms = 3_600_000
            start = 1_700_000_000_000
            candles = [
                {
                    "openTime": start + i * interval_ms,
                    "closeTime": start + (i + 1) * interval_ms - 1,
                    "open": 10000.0 + i * 50.0,
                    "high": 10040.0 + i * 50.0,
                    "low": 9990.0 + i * 50.0,
                    "close": 10020.0 + i * 50.0,
                    "volume": 20.0,
                }
                for i in range(90)
            ]
            ev = ti_evaluation.evaluate_walk_forward(candles, fast=9, slow=21)
            ti_engine.persist_walk_forward_evidence(tmp, "BTC/USDT", "1h", ev)

            csv_text = ti_engine.build_evidence_csv_export(tmp)
            rows = csv_text.splitlines()
            # 1 header + 3 splits (holdout, in_sample, out_of_sample)
            self.assertEqual(len(rows), 4)
            self.assertIn("ema-cross-9-21", rows[1])
            self.assertTrue(any(",holdout," in r and r.endswith(",SI") for r in rows[1:]))

    def test_app_health_checklist(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_dir = os.path.join(tmp, "sqlite")
            bk_dir = os.path.join(tmp, "backups")
            ti_engine.initialize_and_diagnose(db_dir)

            initial = json.loads(ti_engine.get_app_health_checklist(db_dir, bk_dir))
            self.assertTrue(initial["ok"])
            self.assertTrue(initial["sqliteOk"])
            self.assertTrue(initial["paperBalanced"])
            self.assertTrue(initial["holdoutLocked"])
            self.assertTrue(initial["realOrdersBlocked"])
            self.assertFalse(initial["backupPresent"])
            self.assertEqual(initial["activeJobs"], 2)
            self.assertEqual(initial["pausedJobs"], 0)

            ti_engine.create_backup_json(db_dir, bk_dir)
            ti_engine.set_scheduled_job_enabled(db_dir, "job-full-analysis", False)

            after = json.loads(ti_engine.get_app_health_checklist(db_dir, bk_dir))
            self.assertTrue(after["ok"])
            self.assertTrue(after["backupPresent"])
            self.assertFalse(after["backupHasError"])
            self.assertEqual(after["activeJobs"], 1)
            self.assertEqual(after["pausedJobs"], 1)

    def test_multipair_walk_forward_ranking_and_partial_failure(self):
        from unittest.mock import patch

        def fake_suite(_base_dir, pair, interval):
            if pair == "ETH/USDT":
                return json.dumps({"available": False, "error": "Timeout simulado"})
            if pair == "BTC/USDT":
                return json.dumps(
                    {
                        "available": True,
                        "pair": pair,
                        "interval": interval,
                        "closedCount": 499,
                        "gaps": 0,
                        "suite": {
                            "strategies": [
                                {
                                    "strategyId": "ema-cross-9-21",
                                    "name": "Cruce EMA 9/21",
                                    "verdict": "RECHAZADA",
                                    "splits": {
                                        "out_of_sample": {
                                            "trades": 6,
                                            "netReturnPct": -1.2,
                                            "buyHoldReturnPct": 0.5,
                                            "alphaVsHoldPct": -1.7,
                                            "profitFactor": 0.85,
                                            "maxDrawdownPct": 4.2,
                                        },
                                        "holdout": {"netReturnPct": 25.0},
                                    },
                                }
                            ]
                        },
                    }
                )
            return json.dumps(
                {
                    "available": True,
                    "pair": pair,
                    "interval": interval,
                    "closedCount": 499,
                    "gaps": 0,
                    "suite": {
                        "strategies": [
                            {
                                "strategyId": "rsi-mean-reversion-14",
                                "name": "Reversión RSI 14 (30/55)",
                                "verdict": "CANDIDATA_PAPER",
                                "splits": {
                                    "out_of_sample": {
                                        "trades": 8,
                                        "netReturnPct": 3.4,
                                        "buyHoldReturnPct": 1.1,
                                        "alphaVsHoldPct": 2.3,
                                        "profitFactor": 1.45,
                                        "maxDrawdownPct": 2.1,
                                    },
                                    "holdout": {"netReturnPct": -9.0},
                                },
                            }
                        ]
                    },
                }
            )

        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            bad = json.loads(ti_engine.run_multipair_walk_forward_suite(tmp, "5m"))
            self.assertFalse(bad["available"])
            self.assertTrue(bad["holdoutLocked"])

            with patch("ti_engine.run_strategy_suite_evaluation", side_effect=fake_suite):
                res = json.loads(ti_engine.run_multipair_walk_forward_suite(tmp, "1h"))

            self.assertTrue(res["available"])
            self.assertEqual(res["availableCount"], 2)
            self.assertEqual(res["totalPairs"], 3)
            self.assertEqual(res["rankingBasis"], "out_of_sample_only")
            self.assertTrue(res["holdoutLocked"])
            self.assertEqual(res["decision"], "WAIT")
            self.assertEqual(res["execution"], "NOT_AUTHORIZED")
            # Ranked strictly by OOS (SOL beats BTC even though BTC has higher Holdout!)
            self.assertEqual(res["pairs"][0]["pair"], "SOL/USDT")
            self.assertEqual(res["pairs"][1]["pair"], "BTC/USDT")
            self.assertEqual(res["pairs"][2]["pair"], "ETH/USDT")
            self.assertFalse(res["pairs"][2]["available"])

    def test_evaluate_price_alerts_validation_and_single_shot(self):
        alerts = [
            {"id": "a1", "pair": "BTC/USDT", "direction": "above", "target": 95000.0, "triggered": False},
            {"id": "a2", "pair": "ETH/USDT", "direction": "below", "target": 3000.0, "triggered": False},
            {"id": "a3", "pair": "SOL/USDT", "direction": "above", "target": 250.0, "triggered": False},
            {"id": "bad1", "pair": "DOGE/USDT", "direction": "above", "target": 1.0, "triggered": False},
            {"id": "bad2", "pair": "BTC/USDT", "direction": "sideways", "target": 100.0, "triggered": False},
            {"id": "bad3", "pair": "BTC/USDT", "direction": "below", "target": -5.0, "triggered": False},
        ]
        prices = {"BTC/USDT": 95500.0, "ETH/USDT": 3100.0, "SOL/USDT": 200.0}

        first = json.loads(ti_engine.evaluate_price_alerts(json.dumps(alerts), json.dumps(prices)))
        self.assertEqual(first["decision"], "WAIT")
        self.assertEqual(first["execution"], "NOT_AUTHORIZED")
        self.assertEqual(len(first["alerts"]), 3)  # Invalid alerts stripped
        self.assertEqual(first["activeCount"], 2)
        self.assertEqual(first["triggeredCount"], 1)
        self.assertEqual(len(first["newlyTriggered"]), 1)
        self.assertEqual(first["newlyTriggered"][0]["id"], "a1")
        self.assertEqual(first["newlyTriggered"][0]["triggeredPrice"], 95500.0)

        # Second evaluation with same price must NOT re-trigger a1 (single shot anti-spam)
        second = json.loads(ti_engine.evaluate_price_alerts(json.dumps(first["alerts"]), json.dumps(prices)))
        self.assertEqual(len(second["newlyTriggered"]), 0)
        self.assertEqual(second["triggeredCount"], 1)
        self.assertEqual(second["activeCount"], 2)

        # ETH drops below 3000 -> fires once
        prices_drop = {"BTC/USDT": 96000.0, "ETH/USDT": 2950.0}
        third = json.loads(ti_engine.evaluate_price_alerts(json.dumps(second["alerts"]), json.dumps(prices_drop)))
        self.assertEqual(len(third["newlyTriggered"]), 1)
        self.assertEqual(third["newlyTriggered"][0]["id"], "a2")
        self.assertEqual(third["triggeredCount"], 2)
        self.assertEqual(third["activeCount"], 1)

    def test_paper_portfolio_risk_breakdown_and_caps(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            no_acc = json.loads(ti_engine.get_paper_portfolio_risk_breakdown(tmp))
            self.assertFalse(no_acc["hasAccount"])

            ti_engine.create_paper_account(tmp, "Cartera Riesgo", 10000.0)
            cash_only = json.loads(ti_engine.get_paper_portfolio_risk_breakdown(tmp))
            self.assertTrue(cash_only["hasAccount"])
            self.assertEqual(cash_only["valuationSource"], "CASH_ONLY")
            self.assertEqual(cash_only["totalExposurePct"], 0.0)
            self.assertEqual(cash_only["remainingTotalBudgetUsdt"], 6000.0)

            # Open 2700 USDT BTC (exceeds 25% cap) + 1000 USDT ETH (OK)
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 2700.0, 50000.0)
            ti_engine.execute_paper_buy_cycle(tmp, "ETH/USDT", 1000.0, 2500.0)

            # Missing mark for ETH -> explicit COST_BASIS fallback + UNVALUED_POSITIONS flag
            partial = json.loads(
                ti_engine.get_paper_portfolio_risk_breakdown(tmp, json.dumps({"BTC/USDT": 51000.0}))
            )
            self.assertEqual(partial["valuationSource"], "COST_BASIS")
            self.assertIn("UNVALUED_POSITIONS", partial["flags"])
            self.assertIn("PAIR_CAP_EXCEEDED", partial["flags"])

            # Full live prices -> exact MARK_TO_MARKET valuation
            full = json.loads(
                ti_engine.get_paper_portfolio_risk_breakdown(
                    tmp, json.dumps({"BTC/USDT": 51000.0, "ETH/USDT": 2500.0})
                )
            )
            self.assertEqual(full["valuationSource"], "MARK_TO_MARKET")
            self.assertNotIn("UNVALUED_POSITIONS", full["flags"])
            self.assertIn("PAIR_CAP_EXCEEDED", full["flags"])
            btc = [p for p in full["pairs"] if p["pair"] == "BTC/USDT"][0]
            sol = [p for p in full["pairs"] if p["pair"] == "SOL/USDT"][0]
            self.assertEqual(btc["status"], "OVER_CAP")
            self.assertEqual(btc["headroomUsdt"], 0.0)
            self.assertGreater(btc["netUnrealizedPnl"], 0.0)
            self.assertEqual(sol["status"], "NO_POSITION")
            self.assertGreater(full["costDragPct"], 0.0)

    def test_paper_pair_journal_metrics(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "Cartera Diario", 10000.0)
            bad = json.loads(ti_engine.get_paper_pair_journal(tmp, "XRP/USDT"))
            self.assertFalse(bad["hasAccount"])

            # One winning closed trade on BTC, one open trade on ETH, zero on SOL
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)
            ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 55000.0, None)
            ti_engine.execute_paper_buy_cycle(tmp, "ETH/USDT", 500.0, 2500.0)

            btc_j = json.loads(ti_engine.get_paper_pair_journal(tmp, "BTC/USDT"))
            self.assertTrue(btc_j["hasAccount"])
            self.assertFalse(btc_j["hasOpenPosition"])
            self.assertEqual(btc_j["fillsCount"], 2)
            self.assertEqual(btc_j["buyCount"], 1)
            self.assertEqual(btc_j["sellCount"], 1)
            self.assertEqual(btc_j["closedTrades"], 1)
            self.assertEqual(btc_j["winCount"], 1)
            self.assertEqual(btc_j["winRatePct"], 100.0)
            self.assertGreater(btc_j["realizedPnl"], 0.0)
            self.assertEqual(len(btc_j["lastFills"]), 2)

            eth_j = json.loads(ti_engine.get_paper_pair_journal(tmp, "ETH/USDT"))
            self.assertTrue(eth_j["hasOpenPosition"])
            self.assertEqual(eth_j["closedTrades"], 0)
            self.assertEqual(eth_j["fillsCount"], 1)

            sol_j = json.loads(ti_engine.get_paper_pair_journal(tmp, "SOL/USDT"))
            self.assertFalse(sol_j["hasOpenPosition"])
            self.assertEqual(sol_j["fillsCount"], 0)

    def test_dedupe_append_price_alerts_and_cap(self):
        existing = [
            {"id": "e1", "pair": "BTC/USDT", "direction": "below", "target": 90000.0, "triggered": False},
            {"id": "e2", "pair": "BTC/USDT", "direction": "above", "target": 95000.0, "triggered": True},
        ]
        candidates = [
            {"pair": "BTC/USDT", "direction": "below", "target": 90000.0},  # duplicate active
            {"pair": "BTC/USDT", "direction": "above", "target": 95000.0},  # allowed (existing is triggered)
            {"pair": "ETH/USDT", "direction": "above", "target": 3200.0},
            {"pair": "DOGE/USDT", "direction": "above", "target": 1.0},     # invalid pair
        ]
        res = json.loads(
            ti_engine.dedupe_append_price_alerts(json.dumps(existing), json.dumps(candidates), max_active=2)
        )
        # Only 1 new active slot remains (max_active=2 with e1 already active)
        self.assertEqual(res["addedCount"], 1)
        self.assertEqual(res["skippedDuplicates"], 1)
        self.assertEqual(res["skippedCap"], 1)
        self.assertEqual(res["skippedInvalid"], 1)
        self.assertEqual(res["activeCount"], 2)

        # Adding SL + TP2 with generous cap adds both cleanly
        pair_res = json.loads(
            ti_engine.dedupe_append_price_alerts(
                "[]",
                json.dumps([
                    {"pair": "SOL/USDT", "direction": "below", "target": 140.5},
                    {"pair": "SOL/USDT", "direction": "above", "target": 162.0},
                ]),
            )
        )
        self.assertEqual(pair_res["addedCount"], 2)
        self.assertEqual(pair_res["activeCount"], 2)

    def test_compute_paper_order_preview_and_stale_quote(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "Cartera Preview", 10000.0)

            buy_fresh = json.loads(
                ti_engine.compute_paper_order_preview(tmp, "BTC/USDT", "buy", 500.0, 50000.0, quote_age_seconds=30)
            )
            self.assertTrue(buy_fresh["ok"])
            self.assertFalse(buy_fresh["quoteStale"])
            self.assertEqual(buy_fresh["estimatedQty"], 0.01)
            self.assertEqual(buy_fresh["feeProfile"], "bnb")
            self.assertEqual(buy_fresh["roundTripCostPct"], 0.25)
            self.assertAlmostEqual(buy_fresh["totalDebit"], round(500.625, 2), places=2)  # 0.125% entry cost (BNB)

            buy_stale = json.loads(
                ti_engine.compute_paper_order_preview(tmp, "BTC/USDT", "buy", 500.0, 50000.0, quote_age_seconds=900)
            )
            self.assertTrue(buy_stale["quoteStale"])
            self.assertIn("15.0 min", buy_stale["staleMessage"])

            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)
            # Same-price sell preview MUST show exact -2.50 USDT round-trip cost (-0.25% with BNB)
            sell_same = json.loads(
                ti_engine.compute_paper_order_preview(tmp, "BTC/USDT", "sell", 1.0, 50000.0, quote_age_seconds=45)
            )
            self.assertTrue(sell_same["ok"])
            self.assertFalse(sell_same["quoteStale"])
            self.assertAlmostEqual(sell_same["estimatedNetPnl"], -2.5, places=2)

    def test_paper_open_positions_breakeven_and_targets(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            ti_engine.create_paper_account(tmp, "Cartera BE", 10000.0)
            empty = json.loads(ti_engine.get_paper_open_positions_targets(tmp, "{}"))
            self.assertTrue(empty["hasAccount"])
            self.assertEqual(empty["positions"], [])

            # Open 1000 USDT BTC @ 50000
            ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)
            res = json.loads(
                ti_engine.get_paper_open_positions_targets(tmp, json.dumps({"BTC/USDT": 50000.0}))
            )
            self.assertEqual(len(res["positions"]), 1)
            pos = res["positions"][0]
            be = pos["breakevenPrice"]
            tp1 = pos["target1PctPrice"]
            tp2 = pos["target2PctPrice"]
            sl1 = pos["stopLoss1PctPrice"]

            # Strictly ordered targets around entry
            self.assertLess(sl1, pos["avgEntryPrice"])
            self.assertGreater(be, pos["avgEntryPrice"])
            self.assertGreater(tp1, be)
            self.assertGreater(tp2, tp1)
            # At mark == entry, net PnL is negative so not yet in profit after costs
            self.assertFalse(pos["inProfitAfterCosts"])
            self.assertGreater(pos["distanceToBreakevenPct"], 0.0)

            # Closing at exact break-even price yields ≈ 0.00 USDT net realized PnL
            closed = json.loads(ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", be, None))
            self.assertAlmostEqual(closed["realizedPnlTotal"], 0.0, places=2)

    def test_local_storage_report_and_safe_pruning(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_dir = os.path.join(tmp, "sqlite")
            bk_dir = os.path.join(tmp, "backups")
            ti_engine.initialize_and_diagnose(db_dir)
            ti_engine.create_paper_account(db_dir, "Cartera Storage", 10000.0)
            ti_engine.execute_paper_buy_cycle(db_dir, "BTC/USDT", 500.0, 50000.0)

            # Seed 25 audit events + 15 job executions (including 1 active 'running' job that MUST survive!)
            sec = ti_engine._open_db(db_dir, "security")
            try:
                ti_engine._ensure_default_jobs(sec, "2026-01-01T00:00:00+00:00")
                for i in range(25):
                    sec.execute(
                        "INSERT INTO audit_events (id, timestamp, category, severity, message, detail) VALUES (?, ?, 'test', 'info', ?, '')",
                        (f"aud-{i:03d}", f"2026-01-01T00:{i:02d}:00+00:00", f"evt {i}"),
                    )
                for i in range(14):
                    sec.execute(
                        "INSERT INTO job_executions (id, job_id, kind, trigger_source, status, started_at, summary) VALUES (?, 'job-lightweight-check', 'lightweight_check', 'manual', 'completed', ?, 'ok')",
                        (f"exe-{i:03d}", f"2026-01-01T01:{i:02d}:00+00:00"),
                    )
                sec.execute(
                    "INSERT INTO job_executions (id, job_id, kind, trigger_source, status, started_at, summary) VALUES ('exe-run', 'job-lightweight-check', 'lightweight_check', 'workmanager', 'running', '2025-12-01T00:00:00+00:00', 'activa')"
                )
                sec.commit()
            finally:
                sec.close()

            rep_before = json.loads(ti_engine.get_local_storage_report(db_dir, bk_dir))
            self.assertGreater(rep_before["totalDbBytes"], 0)
            self.assertEqual(rep_before["counts"]["paperFills"], 1)
            self.assertGreaterEqual(rep_before["counts"]["auditEvents"], 25)
            self.assertEqual(rep_before["counts"]["jobExecutions"], 15)

            pruned = json.loads(ti_engine.prune_old_security_logs(db_dir, keep_executions=10, keep_audits=20))
            self.assertTrue(pruned["ok"])
            self.assertEqual(pruned["integrity"], "ok")
            # 4 oldest completed executions deleted; 10 newest + 1 old 'running' remain = 11
            self.assertEqual(pruned["deletedExecutions"], 4)
            self.assertEqual(pruned["remainingExecutions"], 11)
            self.assertGreater(pruned["deletedAudits"], 0)

            # Verify 'running' row and paper.db fill are completely untouched
            sec_after = ti_engine._open_db(db_dir, "security")
            try:
                still_running = sec_after.execute("SELECT COUNT(*) FROM job_executions WHERE id = 'exe-run'").fetchone()[0]
                self.assertEqual(still_running, 1)
            finally:
                sec_after.close()
            rep_after = json.loads(ti_engine.get_local_storage_report(db_dir, bk_dir))
            self.assertEqual(rep_after["counts"]["paperFills"], 1)

    def test_fee_profile_bnb_and_standard_switch(self):
        try:
            default_fp = json.loads(ti_engine.get_fee_profile())
            self.assertEqual(default_fp["feeProfile"], "bnb")
            self.assertAlmostEqual(default_fp["commissionRatePct"], 0.075, places=4)
            self.assertAlmostEqual(default_fp["roundTripCostPct"], 0.25, places=3)

            with self.assertRaises(ValueError):
                ti_engine.set_fee_profile("vip99")

            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                ti_engine.create_paper_account(tmp, "Cartera Tarifas", 10000.0)

                prev_bnb = json.loads(
                    ti_engine.compute_paper_order_preview(tmp, "BTC/USDT", "buy", 1000.0, 50000.0)
                )
                self.assertEqual(prev_bnb["feeProfile"], "bnb")
                self.assertAlmostEqual(prev_bnb["estimatedFee"], 0.75, places=4)
                self.assertAlmostEqual(prev_bnb["estimatedSlippage"], 0.50, places=4)
                self.assertAlmostEqual(prev_bnb["totalDebit"], 1001.25, places=2)

                std_fp = json.loads(ti_engine.set_fee_profile("standard"))
                self.assertEqual(std_fp["feeProfile"], "standard")
                self.assertAlmostEqual(std_fp["commissionRatePct"], 0.1, places=4)
                self.assertAlmostEqual(std_fp["roundTripCostPct"], 0.3, places=3)

                prev_std = json.loads(
                    ti_engine.compute_paper_order_preview(tmp, "BTC/USDT", "buy", 1000.0, 50000.0)
                )
                self.assertEqual(prev_std["feeProfile"], "standard")
                self.assertAlmostEqual(prev_std["estimatedFee"], 1.0, places=4)
                self.assertAlmostEqual(prev_std["totalDebit"], 1001.50, places=2)

                plan_std = ti_engine.compute_paper_risk_plan(50000.0, 500.0)
                self.assertEqual(plan_std["roundTripCostPct"], 0.3)

                diag = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
                self.assertIn("Binance Spot estándar", diag)
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_risk_plan_net_percentages_and_agent_scenario_summary(self):
        try:
            ti_engine.set_fee_profile("bnb")
            rp_bnb = ti_engine.compute_paper_risk_plan(50000.0, 200.0, account_equity=10000.0)
            self.assertIsNotNone(rp_bnb)
            self.assertEqual(rp_bnb["feeProfile"], "bnb")
            self.assertEqual(rp_bnb["roundTripCostPct"], 0.25)
            # SL bruto = -0.60%, neto con BNB (-0.25%) = -0.85%
            self.assertAlmostEqual(rp_bnb["grossSlPct"], -0.6, places=2)
            self.assertAlmostEqual(rp_bnb["netSlPct"], -0.85, places=2)
            # TP1 bruto = +0.80%, neto = +0.55%; TP2 bruto = +1.20%, neto = +0.95%
            self.assertAlmostEqual(rp_bnb["netTp1Pct"], 0.55, places=2)
            self.assertAlmostEqual(rp_bnb["netTp2Pct"], 0.95, places=2)
            self.assertGreater(rp_bnb["breakevenPrice"], 50000.0)
            self.assertAlmostEqual(rp_bnb["breakevenPct"], 0.25, places=2)
            self.assertEqual(rp_bnb["riskRewardVerdict"], "ESTRECHO")

            mock_tf = {
                "4h": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "RANGING", "indicators": {"atr14": 800.0}},
                "1h": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BEARISH", "indicators": {"atr14": 400.0}},
                "15m": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BEARISH", "indicators": {"rsi14": 41.8, "ema20": 49900.0, "ema50": 50100.0, "atr14": 200.0}},
                "5m": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BEARISH", "indicators": {"atr14": 150.0}},
            }
            sup = ti_engine.build_live_six_agent_report("BTC/USDT", mock_tf)
            self.assertEqual(sup["decision"], "WAIT")
            self.assertEqual(sup["execution"], "NOT_AUTHORIZED")
            self.assertIn("BNB", sup["scenarioSummary"])
            self.assertIn("SL neto -0.85%", sup["scenarioSummary"])
            self.assertIn("TP2 neto +0.95%", sup["scenarioSummary"])
            self.assertIn("4h=RANGING", sup["scenarioSummary"])

            # Verify switching to standard fee increases net loss / lowers net gain by 0.05%
            ti_engine.set_fee_profile("standard")
            rp_std = ti_engine.compute_paper_risk_plan(50000.0, 200.0, account_equity=10000.0)
            self.assertEqual(rp_std["feeProfile"], "standard")
            self.assertAlmostEqual(rp_std["netSlPct"], -0.90, places=2)
            self.assertAlmostEqual(rp_std["netTp2Pct"], 0.90, places=2)
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_fixed_commission_cost_hurdle_gate_buy_sell_and_risk_plan(self):
        try:
            ti_engine.set_fee_profile("bnb")
            # Tiny ATR (50 on 50000 = 0.10%, TP1 = +0.20% < 0.25% BNB) MUST fail clearsFixedCostsTp1 and passesCostGate
            low_rp = ti_engine.compute_paper_risk_plan(50000.0, 50.0, account_equity=10000.0)
            self.assertFalse(low_rp["clearsFixedCostsTp1"])
            self.assertFalse(low_rp["passesCostGate"])
            self.assertIn("BLOQUEADO", low_rp["costGateReason"])

            mock_low_tf = {
                "4h": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BULLISH", "indicators": {"atr14": 500.0}},
                "1h": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BULLISH", "indicators": {"atr14": 200.0}},
                "15m": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BULLISH", "indicators": {"rsi14": 60.0, "ema20": 50010.0, "ema50": 49900.0, "atr14": 50.0}},
                "5m": {"freshnessOk": True, "integrityOk": True, "gaps": 0, "lastClose": 50000.0, "bias": "BULLISH", "indicators": {"atr14": 40.0}},
            }
            sup = ti_engine.build_live_six_agent_report("BTC/USDT", mock_low_tf)
            riesgo_agent = next(a for a in sup["agents"] if a["id"] == "riesgo")
            self.assertFalse(riesgo_agent["ok"])
            self.assertIn("BLOQUEADO", riesgo_agent["detail"])

            # Valid larger ATR (200 on 50000 = 0.40%) still blocked if RR neto < 1.20
            mid_rp = ti_engine.compute_paper_risk_plan(50000.0, 200.0, account_equity=10000.0)
            self.assertTrue(mid_rp["clearsFixedCostsTp1"])
            self.assertFalse(mid_rp["passesCostGate"])

            # Healthy ATR (1000 on 50000 = 2.0%) passes cost gate
            ok_rp = ti_engine.compute_paper_risk_plan(50000.0, 1000.0, account_equity=10000.0)
            self.assertTrue(ok_rp["passesCostGate"])
            self.assertIn("OK:", ok_rp["costGateReason"])

            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                ti_engine.create_paper_account(tmp, "Cost Gate", 10000.0)

                buy_prev = json.loads(ti_engine.compute_paper_order_preview(tmp, "BTC/USDT", "buy", 1000.0, 50000.0))
                self.assertGreater(buy_prev["breakevenPrice"], 50000.0)
                self.assertAlmostEqual(buy_prev["minMovePct"], 0.25, places=2)
                self.assertIn("Para no perder", buy_prev["costNotice"])

                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)
                # +0.15% gross gain (50075) is BELOW 0.25% BNB round-trip cost -> TRAMPA DE COMISIÓN
                trap_prev = json.loads(ti_engine.compute_paper_order_preview(tmp, "BTC/USDT", "sell", 1.0, 50075.0))
                self.assertGreater(trap_prev["grossPricePnl"], 0.0)
                self.assertLess(trap_prev["estimatedNetPnl"], 0.0)
                self.assertFalse(trap_prev["clearsFixedCosts"])
                self.assertIn("TRAMPA DE COMISIÓN", trap_prev["costWarning"])

                # +0.50% gross gain (50250) clears 0.25% BNB round-trip cost
                win_prev = json.loads(ti_engine.compute_paper_order_preview(tmp, "BTC/USDT", "sell", 1.0, 50250.0))
                self.assertTrue(win_prev["clearsFixedCosts"])
                self.assertGreater(win_prev["estimatedNetPnl"], 0.0)
                self.assertIn("OK: supera costes fijos", win_prev["costWarning"])
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_scan_all_pairs_includes_cost_gate_and_net_percentages(self):
        interval_map = {"1h": 3_600_000, "15m": 900_000}

        def _fake_urlopen(req, timeout=6):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            interval = "1h" if "interval=1h" in url else "15m"
            step_ms = interval_map[interval]
            now_ms = int(ti_engine.time.time() * 1000)
            base_t = now_ms - 101 * step_ms
            if "BTCUSDT" in url:
                # Tiny range (ATR ~0.05%) -> MUST fail fixed commission cost gate
                base_p, amp, trend = 50000.0, 25.0, 5.0
            elif "ETHUSDT" in url:
                # Healthy range (ATR ~2.0%) + steady uptrend -> MUST pass cost gate & win ranking
                base_p, amp, trend = 3000.0, 60.0, 12.0
            else:
                # Simulate offline SOL
                raise OSError("network unreachable")
            rows = []
            for i in range(100):
                t0 = base_t + i * step_ms
                c0 = base_p + i * trend
                rows.append([t0, str(c0), str(c0 + amp), str(c0 - amp), str(c0 + trend * 0.5), "100", t0 + step_ms - 1])

            class _Resp:
                def __enter__(self_inner):
                    return self_inner
                def __exit__(self_inner, *args):
                    return False
                def read(self_inner):
                    return json.dumps(rows).encode("utf-8")

            return _Resp()

        orig_urlopen = ti_engine.urllib.request.urlopen
        try:
            ti_engine.set_fee_profile("bnb")
            ti_engine.urllib.request.urlopen = _fake_urlopen
            res = json.loads(ti_engine.scan_all_pairs())
            self.assertEqual(res["feeProfile"], "bnb")
            self.assertEqual(res["roundTripCostPct"], 0.25)
            self.assertEqual(res["availableCount"], 2)
            self.assertEqual(res["decision"], "WAIT")
            self.assertEqual(res["execution"], "NOT_AUTHORIZED")
            self.assertEqual(res["bestCostAdjustedPair"], "ETH/USDT")
            self.assertEqual(res["passingCostGateCount"], 1)

            by_pair = {it["pair"]: it for it in res["pairs"]}
            self.assertFalse(by_pair["BTC/USDT"]["passesCostGate"])
            self.assertTrue(by_pair["ETH/USDT"]["passesCostGate"])
            self.assertIsNotNone(by_pair["ETH/USDT"]["netSlPct"])
            self.assertIsNotNone(by_pair["ETH/USDT"]["netTp2Pct"])
            self.assertGreater(by_pair["ETH/USDT"]["netTp2Pct"], 0.0)
            self.assertFalse(by_pair["SOL/USDT"]["available"])
            self.assertFalse(by_pair["SOL/USDT"]["passesCostGate"])
        finally:
            ti_engine.urllib.request.urlopen = orig_urlopen
            ti_engine.set_fee_profile("bnb")

    def test_scheduled_full_analysis_evaluates_fixed_costs_and_health_fee_profile(self):
        orig_live = ti_engine.run_live_market_analysis
        try:
            ti_engine.set_fee_profile("bnb")
            with tempfile.TemporaryDirectory() as tmp:
                bk_dir = os.path.join(tmp, "backups")
                ti_engine.initialize_and_diagnose(tmp)

                health = json.loads(ti_engine.get_app_health_checklist(tmp, bk_dir))
                self.assertEqual(health["feeProfile"], "bnb")
                self.assertAlmostEqual(health["commissionRatePct"], 0.075, places=4)
                self.assertAlmostEqual(health["roundTripCostPct"], 0.25, places=3)

                # Mock low-volatility live analysis -> MUST log BLOQUEADA + BNB 0.25%
                ti_engine.run_live_market_analysis = lambda pair, interval="15m": json.dumps(
                    {
                        "available": True,
                        "lastClose": 50000.0,
                        "bias": "BEARISH",
                        "indicators": {"atr14": 50.0},
                    }
                )
                job_low = json.loads(
                    ti_engine.run_scheduled_job(tmp, "job-full-analysis", "full_analysis", "BTC/USDT", "manual")
                )
                self.assertEqual(job_low["status"], "completed")
                self.assertIn("Costes [BLOQUEADA]", job_low["summary"])
                self.assertIn("BNB 0.25%", job_low["summary"])
                self.assertIn("WAIT", job_low["summary"])

                # Mock healthy-volatility live analysis -> MUST log APROBADA
                ti_engine.run_live_market_analysis = lambda pair, interval="15m": json.dumps(
                    {
                        "available": True,
                        "lastClose": 50000.0,
                        "bias": "BULLISH",
                        "indicators": {"atr14": 1000.0},
                    }
                )
                job_ok = json.loads(
                    ti_engine.run_scheduled_job(tmp, "job-full-analysis", "full_analysis", "BTC/USDT", "manual")
                )
                self.assertEqual(job_ok["status"], "completed")
                self.assertIn("Costes [APROBADA]", job_ok["summary"])
                self.assertIn("TP2 +5.75%", job_ok["summary"])
        finally:
            ti_engine.run_live_market_analysis = orig_live
            ti_engine.set_fee_profile("bnb")

    def test_paper_pair_journal_fee_audit_and_gross_to_net_flip(self):
        try:
            ti_engine.set_fee_profile("bnb")
            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                ti_engine.create_paper_account(tmp, "Fee Audit", 10000.0)

                # Buy 1000 @ 50000, sell @ 50075 (+0.15% gross gain < 0.25% BNB round-trip cost)
                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)
                ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 50075.0)

                pj = json.loads(ti_engine.get_paper_pair_journal(tmp, "BTC/USDT"))
                self.assertTrue(pj["hasAccount"])
                self.assertFalse(pj["hasOpenPosition"])
                self.assertEqual(pj["closedTrades"], 1)
                self.assertAlmostEqual(pj["grossRealizedPnl"], 1.50, places=2)
                self.assertLess(pj["realizedPnl"], 0.0)
                self.assertAlmostEqual(pj["realizedPnl"], -1.00, places=2)
                self.assertAlmostEqual(pj["totalCosts"], 2.50, places=2)
                self.assertGreater(pj["totalFees"], pj["totalSlippage"])
                self.assertAlmostEqual(pj["effectiveCostPct"], 0.125, places=3)
                self.assertTrue(pj["flippedByFees"])

                # With an open position, grossRealizedPnl stays None (no misleading mix of open entry costs)
                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 500.0, 50000.0)
                pj_open = json.loads(ti_engine.get_paper_pair_journal(tmp, "BTC/USDT"))
                self.assertTrue(pj_open["hasOpenPosition"])
                self.assertIsNone(pj_open["grossRealizedPnl"])
                self.assertFalse(pj_open["flippedByFees"])
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_multipair_walk_forward_fee_audit_and_flip(self):
        orig_suite = ti_engine.run_strategy_suite_evaluation

        def _fake_suite(base_dir, pair, interval="1h"):
            if pair == "BTC/USDT":
                # Gross positive (+0.20%) but killed by BNB fees (-0.25%) -> net -0.05%
                oos = {"trades": 1, "grossReturnPct": 0.20, "netReturnPct": -0.05, "totalCostPct": 0.25, "buyHoldReturnPct": 0.1, "alphaVsHoldPct": -0.15, "profitFactor": 0.0, "maxDrawdownPct": 0.05}
            elif pair == "ETH/USDT":
                oos = {"trades": 2, "grossReturnPct": 4.5, "netReturnPct": 4.0, "totalCostPct": 0.5, "buyHoldReturnPct": 2.0, "alphaVsHoldPct": 2.0, "profitFactor": 2.1, "maxDrawdownPct": 1.2}
            else:
                return json.dumps({"available": False, "error": "Sin red"})
            return json.dumps(
                {
                    "available": True,
                    "closedCount": 500,
                    "gaps": 0,
                    "suite": {
                        "strategies": [
                            {
                                "strategyId": "ema-cross-9-21",
                                "name": "EMA 9/21",
                                "verdict": "RECHAZADA",
                                "splits": {"out_of_sample": oos, "holdout": {"netReturnPct": -0.5}},
                            }
                        ]
                    },
                }
            )

        try:
            ti_engine.set_fee_profile("bnb")
            ti_engine.run_strategy_suite_evaluation = _fake_suite
            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                res = json.loads(ti_engine.run_multipair_walk_forward_suite(tmp, "1h"))
                self.assertEqual(res["feeProfile"], "bnb")
                self.assertEqual(res["roundTripCostPct"], 0.25)
                self.assertEqual(res["approvedCount"], 0)
                self.assertEqual(res["availableCount"], 2)
                by_pair = {p["pair"]: p for p in res["pairs"]}
                self.assertTrue(by_pair["BTC/USDT"]["oosFlippedByFees"])
                self.assertAlmostEqual(by_pair["BTC/USDT"]["oosTotalCostPct"], 0.25, places=3)
                self.assertFalse(by_pair["ETH/USDT"]["oosFlippedByFees"])
                self.assertEqual(res["pairs"][0]["pair"], "ETH/USDT")
        finally:
            ti_engine.run_strategy_suite_evaluation = orig_suite
            ti_engine.set_fee_profile("bnb")

    def test_open_positions_targets_detects_fee_trap_and_net_pct(self):
        try:
            ti_engine.set_fee_profile("bnb")
            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                ti_engine.create_paper_account(tmp, "Trap Targets", 10000.0)
                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)

                # Mark +0.15% above entry (50075) -> BELOW BNB 0.25% break-even => inFeeTrap = True
                res_trap = json.loads(
                    ti_engine.get_paper_open_positions_targets(tmp, json.dumps({"BTC/USDT": 50075.0}))
                )
                self.assertEqual(res_trap["feeProfile"], "bnb")
                self.assertAlmostEqual(res_trap["roundTripCostPct"], 0.25, places=3)
                p_trap = res_trap["positions"][0]
                self.assertTrue(p_trap["inFeeTrap"])
                self.assertFalse(p_trap["inProfitAfterCosts"])
                self.assertGreater(p_trap["grossReturnPct"], 0.0)
                self.assertLess(p_trap["netReturnPct"], 0.0)

                # Mark +1.0% above entry (50500) -> clears break-even => inFeeTrap = False, inProfitAfterCosts = True
                res_ok = json.loads(
                    ti_engine.get_paper_open_positions_targets(tmp, json.dumps({"BTC/USDT": 50500.0}))
                )
                p_ok = res_ok["positions"][0]
                self.assertFalse(p_ok["inFeeTrap"])
                self.assertTrue(p_ok["inProfitAfterCosts"])
                self.assertAlmostEqual(p_ok["netReturnPct"], 0.75, places=2)
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_portfolio_risk_breakdown_fee_split_and_fee_trap(self):
        try:
            ti_engine.set_fee_profile("bnb")
            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                ti_engine.create_paper_account(tmp, "Risk Fee Trap", 10000.0)
                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)
                ti_engine.execute_paper_buy_cycle(tmp, "ETH/USDT", 1000.0, 2500.0)

                # BTC +0.15% gross (50075) < 0.25% BNB break-even => fee trap!
                # ETH +2.0% gross (2550) > 0.25% BNB break-even => healthy net profit
                rb = json.loads(
                    ti_engine.get_paper_portfolio_risk_breakdown(
                        tmp, json.dumps({"BTC/USDT": 50075.0, "ETH/USDT": 2550.0})
                    )
                )
                self.assertEqual(rb["feeProfile"], "bnb")
                self.assertAlmostEqual(rb["roundTripCostPct"], 0.25, places=3)
                # 2000 USDT traded * 0.075% = 1.50 fee; * 0.05% = 1.00 slippage
                self.assertAlmostEqual(rb["totalFeesUsdt"], 1.50, places=2)
                self.assertAlmostEqual(rb["totalSlippageUsdt"], 1.00, places=2)
                self.assertEqual(rb["feeTrapCount"], 1)
                self.assertGreater(rb["totalBreakevenGapUsdt"], 0.0)
                self.assertIn("FEE_TRAP_OPEN", rb["flags"])

                by_pair = {p["pair"]: p for p in rb["pairs"]}
                self.assertTrue(by_pair["BTC/USDT"]["inFeeTrap"])
                self.assertGreater(by_pair["BTC/USDT"]["breakevenGapUsdt"], 0.0)
                self.assertFalse(by_pair["ETH/USDT"]["inFeeTrap"])
                self.assertEqual(by_pair["ETH/USDT"]["breakevenGapUsdt"], 0.0)

                # If BTC clears break-even (50500), trap clears completely
                rb_clear = json.loads(
                    ti_engine.get_paper_portfolio_risk_breakdown(
                        tmp, json.dumps({"BTC/USDT": 50500.0, "ETH/USDT": 2550.0})
                    )
                )
                self.assertEqual(rb_clear["feeTrapCount"], 0)
                self.assertEqual(rb_clear["totalBreakevenGapUsdt"], 0.0)
                self.assertNotIn("FEE_TRAP_OPEN", rb_clear["flags"])
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_paper_performance_stats_gross_vs_net_and_fee_flip(self):
        try:
            ti_engine.set_fee_profile("bnb")
            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                ti_engine.create_paper_account(tmp, "Perf Fee Flip", 10000.0)

                # Closed trade: buy 1000 @ 50000, sell @ 50075 (+0.15% gross = +1.50 USDT < 2.50 BNB cost)
                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)
                ti_engine.execute_paper_sell_cycle(tmp, "BTC/USDT", 50075.0)

                st = json.loads(ti_engine.get_paper_performance_stats(tmp))
                self.assertTrue(st["hasAccount"])
                self.assertFalse(st["hasOpenPositions"])
                self.assertAlmostEqual(st["tradedNotionalUsdt"], 2001.5, places=1)
                self.assertAlmostEqual(st["effectiveCostPct"], 0.125, places=3)
                self.assertAlmostEqual(st["grossRealizedPnlUsdt"], 1.50, places=2)
                self.assertAlmostEqual(st["netRealizedPnlUsdt"], -1.00, places=2)
                self.assertGreater(st["costShareOfGrossPct"], 100.0)
                self.assertTrue(st["flippedByFees"])

                diag = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
                self.assertIn("TRAMPA DE COMISIÓN", diag)
                self.assertIn("efectivo 0.125%", diag)

                # Opening a new position MUST hide grossRealizedPnlUsdt so open entry costs don't skew closed stats
                ti_engine.execute_paper_buy_cycle(tmp, "ETH/USDT", 500.0, 2500.0)
                st_open = json.loads(ti_engine.get_paper_performance_stats(tmp))
                self.assertTrue(st_open["hasOpenPositions"])
                self.assertIsNone(st_open["grossRealizedPnlUsdt"])
                self.assertIsNone(st_open["costShareOfGrossPct"])
                self.assertFalse(st_open["flippedByFees"])
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_check_paper_order_risk_includes_fixed_commission_breakeven(self):
        try:
            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                ti_engine.create_paper_account(tmp, "PreOrder Cost", 10000.0)

                ti_engine.set_fee_profile("bnb")
                r_bnb = json.loads(ti_engine.check_paper_order_risk(tmp, "BTC/USDT", 1000.0, 50000.0))
                self.assertTrue(r_bnb["ok"])
                self.assertEqual(r_bnb["feeProfile"], "bnb")
                self.assertAlmostEqual(r_bnb["roundTripCostPct"], 0.25, places=3)
                self.assertAlmostEqual(r_bnb["estimatedEntryFeeUsdt"], 0.75, places=4)
                self.assertAlmostEqual(r_bnb["estimatedEntrySlippageUsdt"], 0.50, places=4)
                self.assertAlmostEqual(r_bnb["estimatedEntryCostUsdt"], 1.25, places=4)
                self.assertAlmostEqual(r_bnb["estimatedRoundTripCostUsdt"], 2.50, places=4)
                self.assertGreater(r_bnb["breakevenPrice"], 50000.0)
                self.assertAlmostEqual(r_bnb["minMoveToBreakevenPct"], 0.25, places=2)
                self.assertIn("Tarifa BNB 0.25%", r_bnb["costSummary"])

                # Switch to standard fee -> higher round-trip cost & break-even price
                ti_engine.set_fee_profile("standard")
                r_std = json.loads(ti_engine.check_paper_order_risk(tmp, "BTC/USDT", 1000.0, 50000.0))
                self.assertEqual(r_std["feeProfile"], "standard")
                self.assertAlmostEqual(r_std["roundTripCostPct"], 0.30, places=3)
                self.assertAlmostEqual(r_std["estimatedRoundTripCostUsdt"], 3.00, places=4)
                self.assertGreater(r_std["breakevenPrice"], r_bnb["breakevenPrice"])
                self.assertIn("Tarifa Estándar 0.30%", r_std["costSummary"])
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_equity_snapshot_fee_audit_and_fee_trap(self):
        try:
            ti_engine.set_fee_profile("bnb")
            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                ti_engine.create_paper_account(tmp, "Snapshot Fee", 10000.0)
                ti_engine.execute_paper_buy_cycle(tmp, "BTC/USDT", 1000.0, 50000.0)

                # Mark +0.15% gross (50075) < 0.25% BNB round-trip cost => fee trap!
                snap_trap = json.loads(
                    ti_engine.compute_paper_equity_snapshot(tmp, json.dumps({"BTC/USDT": 50075.0}))
                )
                self.assertEqual(snap_trap["feeProfile"], "bnb")
                self.assertAlmostEqual(snap_trap["roundTripCostPct"], 0.25, places=3)
                self.assertGreater(snap_trap["grossUnrealizedPnl"], 0.0)
                self.assertLess(snap_trap["netUnrealizedPnl"], 0.0)
                self.assertGreater(snap_trap["estimatedRoundTripCosts"], 2.4)
                self.assertEqual(snap_trap["feeTrapCount"], 1)
                p = snap_trap["positions"][0]
                self.assertTrue(p["inFeeTrap"])
                self.assertGreater(p["breakevenPrice"], 50075.0)

                # Mark +1.0% gross (50500) clears BNB costs => no fee trap
                snap_ok = json.loads(
                    ti_engine.compute_paper_equity_snapshot(tmp, json.dumps({"BTC/USDT": 50500.0}))
                )
                self.assertEqual(snap_ok["feeTrapCount"], 0)
                self.assertGreater(snap_ok["netUnrealizedPnl"], 0.0)
                self.assertFalse(snap_ok["positions"][0]["inFeeTrap"])
        finally:
            ti_engine.set_fee_profile("bnb")

    def test_evaluation_split_metrics_detects_fee_trap_trades_and_flip(self):
        # 2 trades: first is +0.15% gross killed by 0.25% BNB cost (-0.10% net); second is +0.10% gross (-0.15% net)
        m_trap = ti_evaluation._compute_split_metrics(
            candle_count=100,
            trade_returns_gross=[0.0015, 0.0010],
            trade_returns_net=[-0.0010, -0.0015],
            equity=0.9990 * 0.9985,
            max_dd=0.0025,
            buy_hold_pct=0.2,
        )
        self.assertEqual(m_trap["feeTrapTrades"], 2)
        self.assertTrue(m_trap["flippedByFees"])
        self.assertGreater(m_trap["grossReturnPct"], 0.0)
        self.assertLess(m_trap["netReturnPct"], 0.0)

        # Healthy trades clearing fees -> 0 fee-trap trades and not flipped
        m_ok = ti_evaluation._compute_split_metrics(
            candle_count=100,
            trade_returns_gross=[0.02, -0.005],
            trade_returns_net=[0.0175, -0.0075],
            equity=1.0175 * 0.9925,
            max_dd=0.0075,
            buy_hold_pct=0.5,
        )
        self.assertEqual(m_ok["feeTrapTrades"], 0)
        self.assertFalse(m_ok["flippedByFees"])

        # Empty metrics keep defaults cleanly
        m_empty = ti_evaluation._empty_split_metrics(50)
        self.assertEqual(m_empty["feeTrapTrades"], 0)
        self.assertFalse(m_empty["flippedByFees"])

    def test_diagnostic_and_multipair_propagate_fee_trap_counts(self):
        orig_suite = ti_engine.run_strategy_suite_evaluation

        def _fake_suite(base_dir, pair, interval="1h"):
            oos = {
                "trades": 3,
                "grossReturnPct": 0.4,
                "netReturnPct": -0.35,
                "totalCostPct": 0.75,
                "feeTrapTrades": 2 if pair == "BTC/USDT" else 1,
                "flippedByFees": True,
                "buyHoldReturnPct": 0.1,
                "alphaVsHoldPct": -0.45,
                "profitFactor": 0.5,
                "maxDrawdownPct": 0.6,
            }
            return json.dumps(
                {
                    "available": True,
                    "closedCount": 500,
                    "gaps": 0,
                    "suite": {
                        "strategies": [
                            {
                                "strategyId": "ema-cross-9-21",
                                "name": "EMA 9/21",
                                "verdict": "RECHAZADA",
                                "splits": {"in_sample": oos, "out_of_sample": oos, "holdout": oos},
                            }
                        ]
                    },
                }
            )

        try:
            ti_engine.set_fee_profile("bnb")
            ti_engine.run_strategy_suite_evaluation = _fake_suite
            with tempfile.TemporaryDirectory() as tmp:
                ti_engine.initialize_and_diagnose(tmp)
                res = json.loads(ti_engine.run_multipair_walk_forward_suite(tmp, "1h"))
                by_pair = {p["pair"]: p for p in res["pairs"]}
                self.assertEqual(by_pair["BTC/USDT"]["oosFeeTrapTrades"], 2)
                self.assertEqual(by_pair["ETH/USDT"]["oosFeeTrapTrades"], 1)
                self.assertTrue(by_pair["BTC/USDT"]["oosFlippedByFees"])

                # Persist an evidence record containing feeTrapTrades and verify diagnostic export includes warning
                eval_payload = {
                    "strategyId": "ema-cross-9-21",
                    "strategyVersion": "1.0.0",
                    "strategyName": "EMA 9/21",
                    "strategyStatus": "disabled",
                    "verdict": "RECHAZADA",
                    "passedGate": False,
                    "reasons": ["Costes superan ganancia bruta en IS"],
                    "roundTripCostPct": 0.25,
                    "splits": {
                        "in_sample": {
                            "trades": 2,
                            "grossReturnPct": 0.3,
                            "netReturnPct": -0.2,
                            "totalCostPct": 0.5,
                            "feeTrapTrades": 1,
                            "flippedByFees": True,
                            "buyHoldReturnPct": 0.1,
                            "alphaVsHoldPct": -0.3,
                            "profitFactor": 0.4,
                            "maxDrawdownPct": 0.2,
                            "expectancyPct": -0.1,
                            "maxConsecutiveLosses": 2,
                            "sharpeLike": -1.0,
                        },
                        "out_of_sample": {
                            "trades": 2,
                            "grossReturnPct": 1.2,
                            "netReturnPct": 0.7,
                            "totalCostPct": 0.5,
                            "feeTrapTrades": 1,
                            "flippedByFees": False,
                            "buyHoldReturnPct": 0.5,
                            "alphaVsHoldPct": 0.2,
                            "profitFactor": 1.5,
                            "maxDrawdownPct": 0.3,
                            "expectancyPct": 0.35,
                            "maxConsecutiveLosses": 1,
                            "sharpeLike": 1.1,
                        },
                        "holdout": {
                            "trades": 1,
                            "grossReturnPct": 0.5,
                            "netReturnPct": 0.25,
                            "totalCostPct": 0.25,
                            "feeTrapTrades": 0,
                            "flippedByFees": False,
                            "buyHoldReturnPct": 0.2,
                            "alphaVsHoldPct": 0.05,
                            "profitFactor": 99.0,
                            "maxDrawdownPct": 0.0,
                            "expectancyPct": 0.25,
                            "maxConsecutiveLosses": 0,
                            "sharpeLike": 0.0,
                        },
                    },
                }
                ti_engine.persist_walk_forward_evidence(tmp, "BTC/USDT", "1h", eval_payload)
                diag = ti_engine.build_diagnostic_export(tmp, "BTC/USDT")
                self.assertIn("[⚠ COMISIÓN bruto 0.3%]", diag)
                self.assertIn("trampas com. 1", diag)
        finally:
            ti_engine.run_strategy_suite_evaluation = orig_suite
            ti_engine.set_fee_profile("bnb")

    def test_run_scheduled_job_prevents_concurrent_overlap(self):
        with tempfile.TemporaryDirectory() as tmp:
            ti_engine.initialize_and_diagnose(tmp)
            job_key = (os.path.abspath(tmp), "job-lightweight-check")
            with ti_engine._JOB_RUN_LOCK:
                ti_engine._ACTIVE_JOB_KEYS.add(job_key)
            try:
                skipped = json.loads(
                    ti_engine.run_scheduled_job(tmp, "job-lightweight-check", "lightweight_check", "BTC/USDT", "manual")
                )
                self.assertEqual(skipped["status"], "skipped")
                self.assertIsNone(skipped["executionId"])
                self.assertIn("solape", skipped["summary"])
            finally:
                with ti_engine._JOB_RUN_LOCK:
                    ti_engine._ACTIVE_JOB_KEYS.discard(job_key)

            # Once released, job executes normally and releases lock cleanly
            ok = json.loads(
                ti_engine.run_scheduled_job(tmp, "job-lightweight-check", "lightweight_check", "BTC/USDT", "manual")
            )
            self.assertEqual(ok["status"], "completed")
            with ti_engine._JOB_RUN_LOCK:
                self.assertNotIn(job_key, ti_engine._ACTIVE_JOB_KEYS)


if __name__ == "__main__":
    unittest.main()
