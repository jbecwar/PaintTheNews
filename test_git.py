import os
import subprocess
import tempfile
import unittest

import git


def run(args, cwd):
    return subprocess.run(args, cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class TestPushDatabase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.remote = os.path.join(self.tmp.name, 'remote.git')
        self.repo = os.path.join(self.tmp.name, 'repo')
        run(['git', 'init', '-q', '--bare', self.remote], self.tmp.name)
        run(['git', 'init', '-q', self.repo], self.tmp.name)
        for key, value in (('user.name', 'Test'), ('user.email', 'test@example.com')):
            run(['git', 'config', key, value], self.repo)
        run(['git', 'remote', 'add', 'origin', self.remote], self.repo)
        with open(os.path.join(self.repo, 'site.txt'), 'w') as f:
            f.write('site')
        run(['git', 'add', 'site.txt'], self.repo)
        run(['git', 'commit', '-q', '-m', 'site'], self.repo)
        run(['git', 'push', '-q', 'origin', 'HEAD:refs/heads/main'], self.repo)

    def tearDown(self):
        self.tmp.cleanup()

    def writeDb(self, content):
        with open(os.path.join(self.repo, 'paint_the_news.db'), 'w') as f:
            f.write(content)

    def test_branch_only_ever_holds_the_latest_database(self):
        self.writeDb('version 1')
        git.pushDatabase('1', cwd=self.repo)
        self.writeDb('version 2')
        git.pushDatabase('2', cwd=self.repo)

        self.assertEqual(run(['git', 'rev-list', '--count', 'db'], self.remote), '1')
        self.assertEqual(run(['git', 'ls-tree', '--name-only', 'db'], self.remote), 'paint_the_news.db')
        self.assertEqual(run(['git', 'show', 'db:paint_the_news.db'], self.remote), 'version 2')

    def test_main_branch_and_working_tree_are_untouched(self):
        mainBefore = run(['git', 'rev-parse', 'main'], self.remote)
        headBefore = run(['git', 'rev-parse', 'HEAD'], self.repo)
        self.writeDb('version 1')
        git.pushDatabase('1', cwd=self.repo)
        self.assertEqual(run(['git', 'rev-parse', 'main'], self.remote), mainBefore)
        self.assertEqual(run(['git', 'rev-parse', 'HEAD'], self.repo), headBefore)
        self.assertEqual(run(['git', 'status', '--porcelain'], self.repo), '?? paint_the_news.db')

    def test_failure_raises(self):
        with self.assertRaises(RuntimeError):
            git.pushDatabase('1', cwd=self.repo)   # no database file


if __name__ == '__main__':
    unittest.main()
