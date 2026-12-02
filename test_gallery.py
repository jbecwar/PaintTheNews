import json
import os
import sqlite3
import tempfile
import unittest

import gallery


class TestGallery(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.oldDir = os.path.join(self.tmp.name, 'old')
        os.makedirs(self.oldDir)
        self.dbPath = os.path.join(self.tmp.name, 'test.db')
        conn = sqlite3.connect(self.dbPath)
        conn.execute('CREATE TABLE headlines (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT, title TEXT, url TEXT, date TEXT, runtime TEXT)')
        rows = [
            ('https://news.yahoo.com/rss', 'Pre-runtime row', 'https://a', 'd', None),
            ('https://news.yahoo.com/rss', 'Yahoo 1', 'https://y1', 'd', '20261101000000'),
            ('https://news.yahoo.com/rss', 'Yahoo 2', 'https://y2', 'd', '20261101000000'),
            ('http://www.reddit.com/.rss', 'Reddit 1', 'https://r1', 'd', '20261130210000'),
            ('https://example.org/feed', 'Other 1', 'https://o1', 'd', '20261201000000'),
        ]
        conn.executemany('INSERT INTO headlines (source, title, url, date, runtime) VALUES (?, ?, ?, ?, ?)', rows)
        conn.commit()
        conn.close()

    def tearDown(self):
        self.tmp.cleanup()

    def touch(self, name):
        open(os.path.join(self.oldDir, name), 'wb').close()

    def test_image_uses_headlines_of_previous_run(self):
        # Each run archives the previous painting under its own runtime, so the
        # 2026-11-01 painting is archived as 20261130210000.png.
        self.touch('20261130210000.png')
        self.touch('20261201000000.png')
        paintings = gallery.collectPaintings(self.oldDir, self.dbPath)
        self.assertEqual([p['id'] for p in paintings], ['20261130210000', '20261201000000'])
        first, second = paintings
        self.assertEqual(first['headlines'], [['Yahoo 1', 'https://y1'], ['Yahoo 2', 'https://y2']])
        self.assertEqual(first['source'], 'Yahoo News')
        self.assertEqual(first['painted'], '2026-11-01T00:00:00')
        self.assertEqual(second['source'], 'Reddit')

    def test_duplicate_archive_of_same_run_is_dropped(self):
        self.touch('20261130180000.png')   # run crashed before saving headlines
        self.touch('20261130210000.png')   # so this run re-archived the same painting
        paintings = gallery.collectPaintings(self.oldDir, self.dbPath)
        self.assertEqual([p['id'] for p in paintings], ['20261130180000'])

    def test_unknown_feed_falls_back_to_hostname(self):
        self.assertEqual(gallery.feedName('https://www.example.org/feed'), 'example.org')

    def test_build_writes_index_and_daily_headlines(self):
        self.touch('20261130210000.png')
        self.touch('20261201000000.png')
        self.assertEqual(gallery.buildGallery(self.oldDir, self.dbPath), 2)
        with open(os.path.join(self.oldDir, 'gallery.json')) as f:
            index = json.load(f)['paintings']
        self.assertEqual([p['id'] for p in index], ['20261201000000', '20261130210000'])
        self.assertNotIn('headlines', index[0])
        with open(os.path.join(self.oldDir, 'headlines', '20261130.json')) as f:
            self.assertEqual(list(json.load(f)), ['20261130210000'])
        with open(os.path.join(self.oldDir, 'headlines', '20261201.json')) as f:
            self.assertEqual(json.load(f)['20261201000000'], [['Reddit 1', 'https://r1']])

    def test_unchanged_files_are_not_rewritten(self):
        self.touch('20261130210000.png')
        gallery.buildGallery(self.oldDir, self.dbPath)
        path = os.path.join(self.oldDir, 'gallery.json')
        os.utime(path, (0, 0))
        gallery.buildGallery(self.oldDir, self.dbPath)
        self.assertEqual(os.path.getmtime(path), 0)


if __name__ == '__main__':
    unittest.main()
