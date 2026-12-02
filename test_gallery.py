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

    def test_build_writes_a_share_page_per_painting(self):
        self.touch('20261130210000.png')
        gallery.buildGallery(self.oldDir, self.dbPath)
        with open(os.path.join(self.oldDir, '20261130210000.html'), encoding='utf-8') as f:
            page = f.read()
        self.assertIn('<meta property="og:image" content="https://paintthenews.com/old/20261130210000.png"/>', page)
        self.assertIn('<meta property="og:url" content="https://paintthenews.com/old/20261130210000"/>', page)
        self.assertIn('Paint the News · November 1, 2026 at 12:00 AM', page)
        self.assertIn('2 headlines from Yahoo News', page)
        self.assertIn('location.replace("../gallery.html#20261130210000")', page)

    def test_share_page_escapes_headlines(self):
        page = gallery.sharePage({
            'id': '20261201000000', 'painted': '2026-11-30T21:00:00', 'source': 'A & B',
            'headlines': [['"Quotes" <script>alert(1)</script>', 'https://x']],
        })
        self.assertNotIn('<script>alert', page)
        self.assertIn('&lt;script&gt;', page)
        self.assertIn('A &amp; B', page)
        self.assertIn('9:00 PM', page)

    def test_gallery_index_without_ratings_has_no_stars(self):
        self.touch('20261130210000.png')
        data = gallery.galleryIndex(gallery.collectPaintings(self.oldDir, self.dbPath))
        self.assertNotIn('ratings', data)
        self.assertNotIn('rating', data['paintings'][0])

    def test_build_bakes_in_ratings_by_runtime(self):
        import ratings
        self.touch('20261130210000.png')   # painted by the 20261101000000 run
        self.touch('20261201000000.png')   # painted by the 20261130210000 run
        ratings.saveRatings([{'painting': '20261101000000', 'votes': 3, 'average': 4.333}], self.dbPath)
        gallery.buildGallery(self.oldDir, self.dbPath, ratingsEnabled=True)
        with open(os.path.join(self.oldDir, 'gallery.json')) as f:
            data = json.load(f)
        self.assertTrue(data['ratings'])
        newest, oldest = data['paintings']
        self.assertNotIn('rating', newest)
        self.assertEqual(oldest['rating'], [4.3, 3])
        self.assertNotIn('runtime', oldest)

    def test_unchanged_files_are_not_rewritten(self):
        self.touch('20261130210000.png')
        gallery.buildGallery(self.oldDir, self.dbPath)
        path = os.path.join(self.oldDir, 'gallery.json')
        os.utime(path, (0, 0))
        gallery.buildGallery(self.oldDir, self.dbPath)
        self.assertEqual(os.path.getmtime(path), 0)


if __name__ == '__main__':
    unittest.main()
