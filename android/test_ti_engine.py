import json
import os
import sqlite3
import tempfile
import unittest
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "app", "src", "main", "python"))
import ti_engine  # noqa: E402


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


if __name__ == "__main__":
    unittest.main()
