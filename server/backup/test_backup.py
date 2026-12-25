import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import patch

import backup


class BackupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.project = backup.PROJECT["staging"]
        self.cfg = dict(recipient="age1"+"a"*58, host=f"db.{self.project}.supabase.co",
                        pg_dump=sys.executable, age=sys.executable, ca=__file__, passfile=__file__)

    @patch.dict(os.environ, {"PGHOSTADDR":"unrelated", "PGPASSWORD":"fixture"})
    def test_isolation(self):
        dump, encrypt, env = backup.commands(self.cfg, self.project)
        self.assertNotIn("PGHOSTADDR", env)
        self.assertNotIn("PGPASSWORD", env)
        self.assertEqual(env["PGSSLMODE"], "verify-full")
        self.assertIn("--no-password", dump)
        self.assertEqual(encrypt[1], "-r")
        with self.assertRaises(ValueError):
            backup.commands(self.cfg, backup.PROJECT["production"])

    def test_failed_producer(self):
        with self.assertRaises(RuntimeError):
            backup.pipeline([sys.executable, "-c", "exit(2)"], [sys.executable, "-c", "pass"], backup.sp.DEVNULL)

    @patch("backup.pipeline")
    def test_partial(self, mock):
        mock.side_effect = RuntimeError("simulated failure")
        with self.assertRaises(RuntimeError):
            backup.backup(self.cfg, self.project, self.out)
        self.assertEqual(list(self.out.iterdir()), [])

    @patch("backup.pipeline")
    def test_integrity(self, mock):
        mock.side_effect = lambda a, b, file, env: file.write(b"age-encryption.org/v1\n"+b"fixture"*128)
        path = backup.backup(self.cfg, self.project, self.out)
        self.assertEqual(backup.check(self.project, self.out), path)
        with self.assertRaisesRegex(RuntimeError, "recent"):
            backup.check(self.project, self.out, datetime.now(timezone.utc)+timedelta(days=2))
        path.write_bytes(b"broken")
        with self.assertRaisesRegex(RuntimeError, "Checksum"):
            backup.check(self.project, self.out)


if __name__ == "__main__":
    unittest.main()
