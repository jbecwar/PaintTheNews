"""Build the JSON data behind website/gallery.html.

Each run of main.py copies the *previous* painting into website/old/<timestamp>.png
(and .mp4) before generating a new one. So the painting in old/<T>.png was made by
the most recent run whose runtime is earlier than T, and its headlines are the
headlines stored under that runtime.

Output:
  website/old/gallery.json             list of paintings, newest first
  website/old/headlines/<YYYYMMDD>.json  headlines for each painting, one file per day

Headlines are split by day so the gallery only downloads what it shows, and the
site gains one file per day instead of one per painting. Files whose content
hasn't changed are not rewritten, so only today's file shows up in git.

The videos in website/old are not published (they're git-ignored as too large),
so the gallery shows images only.

Run directly (python gallery.py) to rebuild everything from scratch.
"""
import bisect
import json
import os
import re
import sqlite3
from datetime import datetime
from urllib.parse import urlparse

from rss import FEEDS

OLD_DIR = 'website/old'
DB_PATH = 'paint_the_news.db'

# Feeds that were used in the past but are no longer in rss.FEEDS.
RETIRED_FEEDS = {
    'http://www.reddit.com/.rss': 'Reddit',
}

_IMAGE_NAME = re.compile(r'^(\d{14})\.png$')


def feedName(url):
    names = dict(RETIRED_FEEDS)
    names.update({feedUrl: name for name, feedUrl in FEEDS})
    if url in names:
        return names[url]
    host = urlparse(url).hostname or url
    return host[4:] if host.startswith('www.') else host


def loadRuns(dbPath=DB_PATH):
    """Return {runtime: {'source': url, 'headlines': [[title, url], ...]}}."""
    conn = sqlite3.connect(dbPath)
    try:
        rows = conn.execute(
            'SELECT runtime, source, title, url FROM headlines '
            'WHERE runtime IS NOT NULL ORDER BY runtime, id'
        ).fetchall()
    finally:
        conn.close()
    runs = {}
    for runtime, source, title, url in rows:
        run = runs.setdefault(runtime, {'source': source, 'headlines': []})
        run['headlines'].append([title, url])
    return runs


def listImages(oldDir=OLD_DIR):
    stamps = []
    for name in os.listdir(oldDir):
        match = _IMAGE_NAME.match(name)
        if match:
            stamps.append(match.group(1))
    return sorted(stamps)


def isoTime(stamp):
    return datetime.strptime(stamp, '%Y%m%d%H%M%S').isoformat()


def collectPaintings(oldDir=OLD_DIR, dbPath=DB_PATH):
    """Match every archived image to the run that painted it, oldest first."""
    runs = loadRuns(dbPath)
    runtimes = sorted(runs)
    paintings = []
    usedRuntimes = set()
    for stamp in listImages(oldDir):
        i = bisect.bisect_left(runtimes, stamp) - 1
        runtime = runtimes[i] if i >= 0 else None
        if runtime is not None and runtime in usedRuntimes:
            # A run died after archiving but before fetching headlines, so the
            # next run archived the same painting again. Keep the first copy.
            continue
        usedRuntimes.add(runtime)
        run = runs.get(runtime, {'source': '', 'headlines': []})
        paintings.append({
            'id': stamp,
            'painted': isoTime(runtime) if runtime else None,
            'source': feedName(run['source']) if run['source'] else '',
            'headlines': run['headlines'],
        })
    return paintings


def _writeIfChanged(path, data):
    text = json.dumps(data, ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    if os.path.exists(path):
        with open(path, 'r', encoding='utf-8') as f:
            if f.read() == text:
                return False
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)
    return True


def buildGallery(oldDir=OLD_DIR, dbPath=DB_PATH):
    paintings = collectPaintings(oldDir, dbPath)

    index = [
        {key: p[key] for key in ('id', 'painted', 'source')}
        for p in reversed(paintings)
    ]
    _writeIfChanged(os.path.join(oldDir, 'gallery.json'), {'paintings': index})

    byDay = {}
    for p in paintings:
        byDay.setdefault(p['id'][:8], {})[p['id']] = p['headlines']
    headlineDir = os.path.join(oldDir, 'headlines')
    os.makedirs(headlineDir, exist_ok=True)
    for day, headlines in byDay.items():
        _writeIfChanged(os.path.join(headlineDir, day + '.json'), headlines)

    return len(paintings)


if __name__ == '__main__':
    print(f'Gallery built with {buildGallery()} paintings.')
