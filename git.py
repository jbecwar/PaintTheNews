from datetime import datetime
import subprocess

DB_PATH = 'paint_the_news.db'
DB_BRANCH = 'db'


def push():
    timestamp = datetime.now().strftime('%Y%m%d%H%M%S')
    result = subprocess.run(["git",  "add", "*"], capture_output=True, text=True)
    print(result.stdout)
    result = subprocess.run(["git", "commit", "-m", "Update " + timestamp], capture_output=True, text=True)
    print(result.stdout)
    result = subprocess.run(["git", "push"], capture_output=True, text=True)
    print(result.stdout)
    print("Pushed to GitHub")
    pushDatabase(timestamp)
    return


def _git(args, input=None, cwd=None):
    result = subprocess.run(["git"] + args, input=input, capture_output=True, text=True, cwd=cwd)
    if result.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout.strip()


def pushDatabase(timestamp, dbPath=DB_PATH, branch=DB_BRANCH, remote='origin', cwd=None):
    """Replace the remote `branch` with a single commit holding the current database.

    The database is git-ignored on main so its history doesn't pile up. This builds
    a parentless commit with git plumbing (no checkout, the working tree and index
    are untouched) and force-pushes it, so the branch only ever has the latest copy.
    Old snapshots become unreferenced and git's garbage collection removes them.

    Restore with:
        git fetch origin db && git show origin/db:paint_the_news.db > paint_the_news.db
    """
    blob = _git(["hash-object", "-w", dbPath], cwd=cwd)
    tree = _git(["mktree"], input=f"100644 blob {blob}\t{dbPath}\n", cwd=cwd)
    commit = _git(["commit-tree", tree, "-m", f"Database snapshot {timestamp}"], cwd=cwd)
    _git(["push", "--force", remote, f"{commit}:refs/heads/{branch}"], cwd=cwd)
    print(f"Pushed database snapshot to {remote}/{branch}")
    return commit
