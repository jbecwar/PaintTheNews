// Ratings API for Paint the News, run by Cloudflare Pages ("advanced mode" worker).
//
// _routes.json sends only /api/* here, so every other request is served as a
// static file without counting against the free tier's daily request limit.
//
//   GET  /api/rating?p=<painting>          -> {painting, votes, average, mine}
//   POST /api/rating {painting, stars}     -> the same, after saving the vote
//
// <painting> is the 14-digit runtime of the run that painted it (YYYYMMDDHHMMSS).
// Votes live in the D1 database bound as RATINGS_DB (schema in ratings.py).
// Each visitor gets one vote per painting; voting again changes it. Visitors are
// told apart by a salted hash of their IP address and the painting, so no IP is
// stored and one visitor's votes on different paintings can't be linked.

const PAINTING = /^\d{14}$/;
const FIRST_PAINTING = '20250101000000';

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname !== '/api/rating') {
            return env.ASSETS.fetch(request);
        }
        if (!env.RATINGS_DB) {
            return json({ error: 'Ratings are not set up yet.' }, 503);
        }
        try {
            if (request.method === 'GET') return await getRating(request, env, url);
            if (request.method === 'POST') return await postRating(request, env, url);
            return json({ error: 'Method not allowed.' }, 405, { Allow: 'GET, POST' });
        } catch (err) {
            console.error(err);
            return json({ error: 'Ratings are unavailable right now.' }, 503);
        }
    },
};

async function getRating(request, env, url) {
    const painting = url.searchParams.get('p') || '';
    if (!isPainting(painting)) return json({ error: 'Unknown painting.' }, 400);
    const voter = await voterId(request, env, painting);
    const [stats, mine] = await env.RATINGS_DB.batch([
        statsQuery(env, painting),
        env.RATINGS_DB.prepare('SELECT stars FROM votes WHERE painting = ?1 AND voter = ?2').bind(painting, voter),
    ]);
    return json(result(painting, stats.results[0], mine.results[0]?.stars ?? null));
}

async function postRating(request, env, url) {
    const origin = request.headers.get('Origin');
    if (origin && new URL(origin).host !== url.host) {
        return json({ error: 'Cross-site votes are not accepted.' }, 403);
    }
    let body;
    try {
        body = await request.json();
    } catch {
        return json({ error: 'Expected a JSON body.' }, 400);
    }
    const painting = String(body?.painting ?? '');
    const stars = body?.stars;
    if (!isPainting(painting)) return json({ error: 'Unknown painting.' }, 400);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
        return json({ error: 'Stars must be a whole number from 1 to 5.' }, 400);
    }
    const voter = await voterId(request, env, painting);
    const [, stats] = await env.RATINGS_DB.batch([
        env.RATINGS_DB.prepare(
            'INSERT INTO votes (painting, voter, stars, created) VALUES (?1, ?2, ?3, ?4) ' +
            'ON CONFLICT (painting, voter) DO UPDATE SET stars = excluded.stars, created = excluded.created'
        ).bind(painting, voter, stars, Math.floor(Date.now() / 1000)),
        statsQuery(env, painting),
    ]);
    return json(result(painting, stats.results[0], stars));
}

function statsQuery(env, painting) {
    return env.RATINGS_DB
        .prepare('SELECT COUNT(*) AS votes, AVG(stars) AS average FROM votes WHERE painting = ?1')
        .bind(painting);
}

function result(painting, stats, mine) {
    const votes = stats?.votes ?? 0;
    const average = votes ? Math.round(stats.average * 10) / 10 : null;
    return { painting, votes, average, mine };
}

// A 14-digit timestamp from the life of the site. Anything later than a day from
// now can't be a painting yet (runtimes are the painting machine's local time).
function isPainting(value) {
    if (!PAINTING.test(value) || value < FIRST_PAINTING) return false;
    const latest = new Date(Date.now() + 86400000).toISOString().replace(/\D/g, '').slice(0, 14);
    return value <= latest;
}

async function voterId(request, env, painting) {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const salt = env.RATING_SALT || 'paint-the-news';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${ip}|${painting}`));
    return btoa(String.fromCharCode(...new Uint8Array(digest))).slice(0, 32);
}

function json(data, status = 200, headers = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
    });
}
