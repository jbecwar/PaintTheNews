import os
import tempfile
import unittest

import htmlHelper

PAGE = '''<!DOCTYPE html>
<html><head><meta charset="utf-8"/><title>T</title>
<meta content="old" property="og:description"/>
</head><body><div id="headlineSource">x</div><div class="rating" hidden="" id="rating"></div>
<video poster="paint.png"><source src="generated.mp4" type="video/mp4"/><img alt="" src="paint.png"/></video>
<img alt="logo" src="icon-192.png"/></body></html>'''


class TestShareTags(unittest.TestCase):
    def setUp(self):
        fd, self.path = tempfile.mkstemp(suffix='.html')
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(PAGE)

    def tearDown(self):
        os.remove(self.path)

    def read(self):
        with open(self.path, encoding='utf-8') as f:
            return f.read()

    def test_updates_existing_and_adds_missing_tags(self):
        htmlHelper.update_share_tags(self.path, '20261202090008', 'Yahoo News', 'December 02, 2026 at 09:00 AM', 19)
        page = self.read()
        self.assertEqual(page.count('property="og:description"'), 1)
        self.assertIn('19 headlines from Yahoo News on December 02, 2026 at 09:00 AM', page)
        self.assertIn('content="https://paintthenews.com/paint.png?v=20261202090008" property="og:image"', page)
        self.assertIn('name="twitter:image"', page)
        self.assertIn('name="description"', page)

    def test_repeated_runs_do_not_duplicate_tags(self):
        for runtime in ('20261202090008', '20261202120008'):
            htmlHelper.update_share_tags(self.path, runtime, 'NPR', 'now', 3)
            htmlHelper.update_div_content(self.path, 'headlineSource', 'NPR')
        page = self.read()
        self.assertEqual(page.count('property="og:image"'), 1)
        self.assertIn('v=20261202120008', page)
        self.assertNotIn('v=20261202090008', page)


    def test_rating_painting_is_set_and_removed(self):
        htmlHelper.set_rating_painting(self.path, '20261202150030')
        self.assertIn('data-painting="20261202150030"', self.read())
        htmlHelper.set_rating_painting(self.path, None)
        self.assertNotIn('data-painting', self.read())

    def test_asset_versions_change_each_run(self):
        for runtime in ('20261202090008', '20261202120008'):
            htmlHelper.set_asset_versions(self.path, runtime)
        page = self.read()
        self.assertIn('poster="paint.png?v=20261202120008"', page)
        self.assertIn('src="generated.mp4?v=20261202120008"', page)
        self.assertIn('src="paint.png?v=20261202120008"', page)
        self.assertNotIn('20261202090008', page)
        self.assertIn('src="icon-192.png"', page)


if __name__ == '__main__':
    unittest.main()
