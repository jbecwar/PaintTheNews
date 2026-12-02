// Star ratings for Paint the News (talks to /api/rating, see _worker.js).
//
//   var rating = PaintRating.create(document.getElementById('rating'));
//   rating.show('20261202150030', [4.2, 17], { live: true });
//
// A painting is named by the runtime of the run that painted it. The second
// argument is the [average, votes] baked into the page by gallery.py, or null.
// With live: true the current numbers are fetched from the API instead; if that
// fails the widget hides itself, so a missing API never shows broken stars.
// Each visitor's own vote is remembered in localStorage.
(function () {
    'use strict';

    var API = '/api/rating';
    var STORE = 'ptn-ratings';

    function loadVotes() {
        try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
    }

    function saveVote(painting, stars) {
        var votes = loadVotes();
        votes[painting] = stars;
        try { localStorage.setItem(STORE, JSON.stringify(votes)); } catch (e) { /* private mode */ }
    }

    function summaryText(average, votes) {
        if (!votes) return 'No ratings yet. Be the first.';
        return average.toFixed(1) + ' average from ' + votes + (votes === 1 ? ' rating' : ' ratings');
    }

    function create(root) {
        var current = null;     // painting being shown
        var fresh = {};         // painting -> [average, votes] from the API this visit

        root.textContent = '';
        var label = document.createElement('span');
        label.className = 'rating-label';
        label.textContent = 'Rate this painting';
        var stars = document.createElement('div');
        stars.className = 'stars';
        stars.setAttribute('role', 'group');
        stars.setAttribute('aria-label', 'Rate this painting');
        var summary = document.createElement('span');
        summary.className = 'rating-summary';
        summary.setAttribute('aria-live', 'polite');

        var buttons = [];
        for (var n = 1; n <= 5; n++) {
            var b = document.createElement('button');
            b.type = 'button';
            b.textContent = '★';
            b.setAttribute('aria-label', n + (n === 1 ? ' star' : ' stars'));
            b.addEventListener('click', vote.bind(null, n));
            buttons.push(b);
            stars.appendChild(b);
        }
        root.appendChild(label);
        root.appendChild(stars);
        root.appendChild(summary);

        function fill(mine) {
            buttons.forEach(function (b, i) {
                b.classList.toggle('on', mine != null && i < mine);
                b.setAttribute('aria-pressed', mine === i + 1 ? 'true' : 'false');
            });
            label.textContent = mine ? 'Your rating' : 'Rate this painting';
        }

        function render(painting, stats, note) {
            if (painting !== current) return;     // the visitor already moved on
            fill(loadVotes()[painting]);
            summary.textContent = (note ? note + ' ' : '') +
                (stats ? summaryText(stats[0], stats[1]) : summaryText(0, 0));
        }

        function remember(data) {
            fresh[data.painting] = [data.average || 0, data.votes];
            if (data.mine) saveVote(data.painting, data.mine);
        }

        function vote(stars) {
            var painting = current;
            if (!painting || root.classList.contains('saving')) return;
            var previous = loadVotes()[painting];
            saveVote(painting, stars);
            fill(stars);
            root.classList.add('saving');
            fetch(API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ painting: painting, stars: stars }),
            })
                .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
                .then(function (data) {
                    remember(data);
                    render(painting, fresh[painting], 'Thanks!');
                })
                .catch(function () {
                    saveVote(painting, previous);
                    render(painting, fresh[painting], 'Sorry, your rating could not be saved.');
                })
                .then(function () { root.classList.remove('saving'); });
        }

        function show(painting, baked, options) {
            current = painting || null;
            root.classList.remove('saving');
            if (!current) { root.hidden = true; return; }
            if (fresh[current] || !(options && options.live)) {
                root.hidden = false;
                render(current, fresh[current] || baked);
                return;
            }
            root.hidden = true;
            fetch(API + '?p=' + encodeURIComponent(current), { cache: 'no-store' })
                .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
                .then(function (data) {
                    remember(data);
                    if (data.painting !== current) return;
                    root.hidden = false;
                    render(current, fresh[current]);
                })
                .catch(function () { /* API not available: leave the stars hidden */ });
        }

        return { show: show };
    }

    window.PaintRating = { create: create };
})();
