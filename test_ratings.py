import os
import sqlite3
import tempfile
import unittest

import ratings



class TestRatings(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dbPath = os.path.join(self.tmp.name, 'test.db')

    def tearDown(self):
        self.tmp.cleanup()

    def test_config_needs_a_database(self):
        names = ('CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'D1_DATABASE_ID', 'D1_DATABASE_NAME')
        saved = {n: os.environ.get(n) for n in names}
        try:
            # Set but empty, so a real .env (load_dotenv doesn't override) can't interfere.
            os.environ.update({n: '' for n in names})
            os.environ.update({'CLOUDFLARE_ACCOUNT_ID': 'a', 'CLOUDFLARE_API_TOKEN': 't'})
            self.assertIsNone(ratings.d1Config())
            os.environ['D1_DATABASE_NAME'] = 'paintthenews'
            self.assertTrue(callable(ratings.d1Config()))
        finally:
            for n, v in saved.items():
                if v is None:
                    os.environ.pop(n, None)
                else:
                    os.environ[n] = v

    def test_sync_replaces_local_ratings(self):
        ratings.saveRatings([{'painting': 'old', 'votes': 3, 'average': 2.0}], self.dbPath)
        rows = [{'painting': '20261202150030', 'votes': 4, 'average': 4.25}]
        self.assertTrue(ratings.syncRatings(self.dbPath, query=lambda sql: rows))
        self.assertEqual(ratings.loadRatings(self.dbPath), {'20261202150030': (4.25, 4)})

    def test_failed_sync_keeps_last_copy(self):
        ratings.saveRatings([{'painting': 'p', 'votes': 2, 'average': 3.5}], self.dbPath)

        def broken(sql):
            raise RuntimeError('offline')

        self.assertTrue(ratings.syncRatings(self.dbPath, query=broken))
        self.assertEqual(ratings.loadRatings(self.dbPath), {'p': (3.5, 2)})

    def test_load_creates_empty_table(self):
        self.assertEqual(ratings.loadRatings(self.dbPath), {})
        conn = sqlite3.connect(self.dbPath)
        self.assertEqual(conn.execute('SELECT COUNT(*) FROM ratings').fetchone(), (0,))
        conn.close()


    def test_wrangler_errors_are_raised(self):
        with self.assertRaises(RuntimeError):
            ratings.queryD1Wrangler('SELECT 1', 'db', wrangler='/bin/false')


if __name__ == '__main__':
    unittest.main()
