"""Copy star ratings from Cloudflare D1 into the local database.

Visitors' votes are stored in a Cloudflare D1 database by website/_worker.js. Each
run, syncRatings() pulls the average and vote count for every painting into the
`ratings` table of paint_the_news.db, where gallery.py bakes them into the site.
Keeping a copy here also means the ratings are backed up with the database.

Ratings are keyed by painting: the runtime (YYYYMMDDHHMMSS) of the run that painted it.

Configuration comes from the environment, or from a git-ignored .env file. Either
use wrangler's login (run `wrangler login` once):
  D1_DATABASE_NAME        the D1 database's name
  WRANGLER                optional: path to wrangler, for cron jobs that lack it on PATH
or an API token, which never expires:
  CLOUDFLARE_ACCOUNT_ID   the account that owns the D1 database
  CLOUDFLARE_API_TOKEN    an API token with D1 Edit permission
  D1_DATABASE_ID          the D1 database's ID

Usage:
  python ratings.py setup   create the votes table in D1 (once)
  python ratings.py         sync ratings now and print a summary
"""
import glob
import json
import os
import shutil
import sqlite3
import subprocess
import sys

import requests
from dotenv import load_dotenv

DB_PATH = 'paint_the_news.db'

# The table website/_worker.js writes to. One row per visitor per painting.
D1_SCHEMA = '''CREATE TABLE IF NOT EXISTS votes (
    painting TEXT NOT NULL,
    voter    TEXT NOT NULL,
    stars    INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
    created  INTEGER NOT NULL,
    PRIMARY KEY (painting, voter)
) WITHOUT ROWID'''

D1_TOTALS = 'SELECT painting, COUNT(*) AS votes, AVG(stars) AS average FROM votes GROUP BY painting'


def d1Config():
    """Return a function that runs SQL on D1 and returns rows, or None if ratings
    aren't set up. An API token is preferred over wrangler when both are configured."""
    load_dotenv()
    env = lambda name: os.environ.get(name, '').strip()
    rest = (env('CLOUDFLARE_ACCOUNT_ID'), env('CLOUDFLARE_API_TOKEN'), env('D1_DATABASE_ID'))
    if all(rest):
        return lambda sql: queryD1Api(sql, rest)
    if env('D1_DATABASE_NAME'):
        return lambda sql: queryD1Wrangler(sql, env('D1_DATABASE_NAME'), env('WRANGLER') or None)
    return None


def findWrangler():
    """wrangler on PATH, or the newest one installed with nvm (cron's PATH lacks nvm)."""
    found = shutil.which('wrangler')
    if found:
        return found
    installs = sorted(glob.glob(os.path.expanduser('~/.nvm/versions/node/*/bin/wrangler')))
    return installs[-1] if installs else None


def queryD1Wrangler(sql, database, wrangler=None):
    wrangler = wrangler or findWrangler()
    if not wrangler:
        raise RuntimeError('wrangler not found; set WRANGLER in .env')
    # wrangler is a node script: put its node first on PATH for cron's bare environment.
    env = dict(os.environ, PATH=os.path.dirname(os.path.realpath(wrangler)) + os.pathsep
               + os.path.dirname(wrangler) + os.pathsep + os.environ.get('PATH', ''))
    result = subprocess.run(
        [wrangler, 'd1', 'execute', database, '--remote', '--yes', '--json', '--command', sql],
        capture_output=True, text=True, timeout=120, env=env,
    )
    if result.returncode != 0:
        raise RuntimeError(f'wrangler d1 execute failed: {(result.stderr or result.stdout).strip()[-500:]}')
    data = json.loads(result.stdout)
    if not data or not data[0].get('success'):
        raise RuntimeError(f'D1 query failed: {result.stdout.strip()[-500:]}')
    return data[0].get('results', [])


def queryD1Api(sql, config, params=None):
    account, token, database = config
    response = requests.post(
        f'https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}/query',
        headers={'Authorization': f'Bearer {token}'},
        json={'sql': sql, 'params': params or []},
        timeout=30,
    )
    try:
        data = response.json()
    except ValueError:
        response.raise_for_status()
        raise
    if not data.get('success'):
        messages = '; '.join(e.get('message', str(e)) for e in data.get('errors', [])) or response.status_code
        raise RuntimeError(f'D1 query failed: {messages}')
    return data['result'][0].get('results', [])


def createRatingsTable(dbPath=DB_PATH):
    conn = sqlite3.connect(dbPath)
    try:
        conn.execute('CREATE TABLE IF NOT EXISTS ratings '
                     '(painting TEXT PRIMARY KEY, votes INTEGER NOT NULL, average REAL NOT NULL)')
        conn.commit()
    finally:
        conn.close()


def saveRatings(rows, dbPath=DB_PATH):
    """Replace the local ratings with `rows`, dicts of painting, votes and average."""
    createRatingsTable(dbPath)
    conn = sqlite3.connect(dbPath)
    try:
        with conn:
            conn.execute('DELETE FROM ratings')
            conn.executemany(
                'INSERT INTO ratings (painting, votes, average) VALUES (?, ?, ?)',
                [(str(r['painting']), int(r['votes']), float(r['average'])) for r in rows if r['votes']],
            )
    finally:
        conn.close()


def loadRatings(dbPath=DB_PATH):
    """Return {painting: (average, votes)} from the local database."""
    createRatingsTable(dbPath)
    conn = sqlite3.connect(dbPath)
    try:
        rows = conn.execute('SELECT painting, average, votes FROM ratings').fetchall()
    finally:
        conn.close()
    return {painting: (average, votes) for painting, average, votes in rows}


def syncRatings(dbPath=DB_PATH, query=None):
    """Pull the latest ratings from D1. Returns True if ratings are set up.

    A failed sync is reported but never stops the run: the ratings from the last
    good sync stay in place, and the site keeps showing them.
    """
    query = query or d1Config()
    if query is None:
        return False
    try:
        rows = query(D1_TOTALS)
    except Exception as e:
        print(f'Could not sync ratings, keeping the last copy: {e}')
        createRatingsTable(dbPath)
        return True
    saveRatings(rows, dbPath)
    print(f'Synced ratings for {len(rows)} paintings')
    return True


def setup():
    query = d1Config()
    if query is None:
        sys.exit('Set D1_DATABASE_NAME (or the API token settings) in .env first. See the top of ratings.py.')
    query(D1_SCHEMA)
    print('The votes table is ready in D1.')


if __name__ == '__main__':
    if sys.argv[1:] == ['setup']:
        setup()
    elif sys.argv[1:]:
        sys.exit(__doc__)
    elif syncRatings():
        ratings = loadRatings()
        print(f'{sum(v for _, v in ratings.values())} votes on {len(ratings)} paintings.')
    else:
        sys.exit('Ratings are not set up. See the top of ratings.py.')
