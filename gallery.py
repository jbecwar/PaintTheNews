"""Build the JSON data behind website/gallery.html.

Each run of main.py copies the *previous* painting into website/old/<timestamp>.png
(and .mp4) before generating a new one. So the painting in old/<T>.png was made by
the most recent run whose runtime is earlier than T, and its headlines are the
headlines stored under that runtime.

Output:
  website/old/gallery.json             list of paintings, newest first, with their
                                       star ratings once ratings are set up (ratings.py)
  website/old/headlines/<YYYYMMDD>.json  headlines for each painting, one file per day
  website/old/<T>.html                 share page for each painting (see sharePage)

Headlines are split by day so the gallery only downloads what it shows, and the
site gains one file per day instead of one per painting. Files whose content
hasn't changed are not rewritten, so only today's file shows up in git.

The videos in website/old are not published (they're git-ignored as too large),
so the gallery shows images only.

Run directly (python gallery.py) to rebuild everything from scratch.
"""
import bisect
import html
import json
import os
import re
import sqlite3
from datetime import datetime
from urllib.parse import urlparse

from ratings import loadRatings
from rss import FEEDS
from siteConfig import SITE_NAME, SITE_URL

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
            'runtime': runtime,
            'painted': isoTime(runtime) if runtime else None,
            'source': feedName(run['source']) if run['source'] else '',
            'headlines': run['headlines'],
        })
    return paintings


def displayTime(iso):
    if not iso:
        return 'an unknown date'
    t = datetime.fromisoformat(iso)
    return f"{t:%B} {t.day}, {t.year} at {t.hour % 12 or 12}:{t:%M} {'AM' if t.hour < 12 else 'PM'}"


def _shorten(text, limit):
    return text if len(text) <= limit else text[:limit - 1].rstrip() + '…'


def sharePage(painting):
    """A tiny page per painting whose only job is to give link previews.

    Link-preview bots (Facebook, iMessage, Slack, Discord, X...) read the Open
    Graph tags but don't run JavaScript, so the gallery's single page can't give
    each painting its own preview. People who open the link are sent straight to
    the painting in the gallery.
    """
    pid = painting['id']
    when = displayTime(painting['painted'])
    headlines = painting['headlines']
    description = f"A painting of the news, made from {len(headlines)} headlines from {painting['source'] or 'the news'} on {when}."
    if headlines:
        description += f' Including: “{_shorten(headlines[0][0], 120)}”'
    title = f'{SITE_NAME} · {when}'
    image = f'{SITE_URL}/old/{pid}.png'
    url = f'{SITE_URL}/old/{pid}'
    target = f'../gallery.html#{pid}'
    e = lambda value: html.escape(value, quote=True)
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>{e(title)}</title>
<meta name="description" content="{e(description)}"/>
<link rel="canonical" href="{e(url)}"/>
<meta property="og:type" content="article"/>
<meta property="og:site_name" content="{e(SITE_NAME)}"/>
<meta property="og:title" content="{e(title)}"/>
<meta property="og:description" content="{e(description)}"/>
<meta property="og:url" content="{e(url)}"/>
<meta property="og:image" content="{e(image)}"/>
<meta property="og:image:width" content="1024"/>
<meta property="og:image:height" content="576"/>
<meta property="og:image:alt" content="Painting generated from the news headlines of {e(when)}"/>
<meta name="twitter:card" content="summary_large_image"/>
<meta name="twitter:title" content="{e(title)}"/>
<meta name="twitter:description" content="{e(description)}"/>
<meta name="twitter:image" content="{e(image)}"/>
<script>location.replace({json.dumps(target)});</script>
</head>
<body style="background:#0a0a0a;color:#e6e6e6;font-family:Arial,sans-serif;text-align:center;padding-top:3em">
<p><a style="color:#feca57" href="{e(target)}">View this painting in the {e(SITE_NAME)} gallery</a></p>
</body>
</html>
'''


def _writeIfChanged(path, data):
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    if os.path.exists(path):
        with open(path, 'r', encoding='utf-8') as f:
            if f.read() == text:
                return False
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)
    return True


def galleryIndex(paintings, ratings=None):
    """The contents of gallery.json. With ratings ({runtime: (average, votes)}, see
    ratings.py) the gallery shows stars, and rated paintings carry [average, votes]."""
    index = []
    for p in reversed(paintings):
        entry = {key: p[key] for key in ('id', 'painted', 'source')}
        if ratings and p['runtime'] in ratings:
            average, votes = ratings[p['runtime']]
            entry['rating'] = [round(average, 1), votes]
        index.append(entry)
    data = {'paintings': index}
    if ratings is not None:
        data['ratings'] = True
    return data


def buildGallery(oldDir=OLD_DIR, dbPath=DB_PATH, ratingsEnabled=False):
    paintings = collectPaintings(oldDir, dbPath)

    ratings = loadRatings(dbPath) if ratingsEnabled else None
    _writeIfChanged(os.path.join(oldDir, 'gallery.json'), galleryIndex(paintings, ratings))

    byDay = {}
    for p in paintings:
        byDay.setdefault(p['id'][:8], {})[p['id']] = p['headlines']
    headlineDir = os.path.join(oldDir, 'headlines')
    os.makedirs(headlineDir, exist_ok=True)
    for day, headlines in byDay.items():
        _writeIfChanged(os.path.join(headlineDir, day + '.json'), headlines)

    for p in paintings:
        _writeIfChanged(os.path.join(oldDir, p['id'] + '.html'), sharePage(p))

    return len(paintings)


if __name__ == '__main__':
    from ratings import syncRatings
    print(f'Gallery built with {buildGallery(ratingsEnabled=syncRatings())} paintings.')
