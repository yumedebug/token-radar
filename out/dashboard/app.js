/* Token Radar dashboard: reads window.RADAR from ../data.js. No fetch, no network, no framework. */
(function () {
  'use strict';

  var DATA = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  var overlay = $('overlay');
  var detailBody = $('detail-body');

  if (!DATA || !Array.isArray(DATA.rows)) {
    $('board-sub').textContent = 'No data.js was found. Run main.ts to write the board data beside this page, then reload.';
    $('rows').innerHTML = '';
    return;
  }

  var state = { q: '', category: 'all', tvl: 'all', implied: 'all', sort: 'rank' };
  var bySlug = {};

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2).replace(/\.?0+$/, '') + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 1 : 2).replace(/\.?0+$/, '') + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1).replace(/\.?0+$/, '') + 'K';
    return '$' + Math.round(n);
  }

  function fullMoney(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function mult(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n < 1 ? n.toFixed(2) : n.toFixed(2)) + '×';
  }

  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function deltaClass(n) {
    if (n === null || n === undefined || Math.abs(n) < 0.05) return 'flat';
    return n > 0 ? 'up' : 'down';
  }

  function chainsText(c) {
    if (!c || !c.length) return '—';
    var head = c.slice(0, 2).join(' · ');
    return c.length > 2 ? head + ' +' + (c.length - 2) : head;
  }

  function inBand(v, band) {
    if (band === 'all') return true;
    if (band === 'lt50') return v < 50e6;
    if (band === '50-150') return v >= 50e6 && v < 150e6;
    if (band === '150-500') return v >= 150e6 && v < 500e6;
    if (band === '500-1000') return v >= 500e6 && v < 1e9;
    if (band === 'gt1000') return v >= 1e9;
    if (band === 'lt10') return v < 10e6;
    if (band === '10-50') return v >= 10e6 && v < 50e6;
    if (band === '50-200') return v >= 50e6 && v < 200e6;
    if (band === '200-1000') return v >= 200e6 && v < 1e9;
    return true;
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (!inBand(r.tvl_usd, state.tvl)) return false;
      if (!inBand(r.implied_value_usd, state.implied)) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  // ---------------------------------------------------------------- summary

  function renderStats() {
    var medianImplied = DATA.rows.length ? DATA.rows[Math.floor(DATA.rows.length / 2)].implied_value_usd : 0;
    var watchCovered = DATA.rows.filter(function (r) { return r.watchlist; }).length;
    $('snapshot').innerHTML =
      '<strong>' + esc(DATA.as_of) + '</strong>' +
      '<span>sealed DefiLlama snapshot</span><br>' +
      '<span class="pill">' + DATA.rows.length + ' rows</span>';
    $('stats').innerHTML = [
      ['Board rows', DATA.rows.length, 'pre-token protocols ranked'],
      ['Watchlist', watchCovered + '<small> / ' + DATA.stats.watchlist + '</small>', 'every watchlist slug covered'],
      ['Early radar', DATA.stats.early, 'rows below the $50M floor'],
      ['Peer pool', DATA.stats.token_pool, 'tokenized protocols with mcap and TVL'],
      ['Median implied', money(medianImplied), 'middle row of the board']
    ].map(function (s, i) {
      return '<div class="stat' + (i === 4 ? ' hot' : '') + '"><div class="k">' + s[0] + '</div>' +
        '<div class="v">' + s[1] + '</div><div class="n">' + s[2] + '</div></div>';
    }).join('');
    $('model-version').textContent = DATA.model_version;
    $('source').textContent = 'Source: ' + DATA.source + '. Snapshot floor: ' + fullMoney(DATA.floor_usd) + ' TVL.';

    var ex = (DATA.stats.exclusions || []).filter(function (e) { return e.reason !== 'token already recorded'; });
    $('exclusions').innerHTML = ex.map(function (e) {
      return '<span>' + esc(e.reason) + ' <b>' + e.count + '</b></span>';
    }).join('');
  }

  function renderControls() {
    var cats = {};
    DATA.rows.forEach(function (r) { cats[r.category || 'Uncategorised'] = true; });
    var select = $('category');
    Object.keys(cats).sort().forEach(function (c) {
      var o = document.createElement('option');
      o.value = c;
      o.textContent = c;
      select.appendChild(o);
    });
  }

  // ---------------------------------------------------------------- board

  function renderBoard() {
    var rows = filtered();
    var total = DATA.rows.length;
    rows.sort(function (a, b) {
      if (state.sort === 'tvl') return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
      if (state.sort === 'change') return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d) || a.rank - b.rank;
      if (state.sort === 'multiple') return b.valuation.multiple - a.valuation.multiple || a.rank - b.rank;
      if (state.sort === 'name') return a.name.localeCompare(b.name) || a.rank - b.rank;
      return a.rank - b.rank;
    });
    $('board-sub').textContent = 'Ranked by implied value · ' + total + ' pre-token protocols, ' + DATA.stats.watchlist + ' watchlist slugs and ' + DATA.stats.early + ' early rows. Click a row for its evidence and farm plan.';
    $('count').innerHTML = '<strong>' + rows.length + '</strong> of ' + total + ' protocols' + (rows.length !== total ? ' match these filters' : ' · full board');

    var chips = [];
    if (state.q) chips.push('search: ' + state.q);
    if (state.category !== 'all') chips.push(state.category);
    if (state.tvl !== 'all') chips.push('TVL ' + $('tvl').selectedOptions[0].textContent);
    if (state.implied !== 'all') chips.push('value ' + $('implied').selectedOptions[0].textContent);
    if (state.sort !== 'rank') chips.push('sorted: ' + $('sort').selectedOptions[0].textContent);
    $('chips').innerHTML = chips.map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('');

    $('rows').innerHTML = rows.map(function (r) {
      var top = r.rank <= 3 ? ' top' + r.rank : '';
      return '<tr class="' + top.trim() + '" data-slug="' + esc(r.slug) + '" tabindex="0" aria-label="' + esc(r.name) + ', rank ' + r.rank + '">' +
        '<td class="num"><span class="rank">' + r.rank + '</span></td>' +
        '<td><div class="pname"><span class="nm">' + esc(r.name) + '</span>' +
        '<span class="tag ' + (r.watchlist ? 'watch' : 'early') + '">' + (r.watchlist ? 'watchlist' : 'early') + '</span></div>' +
        '<span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td class="cat">' + esc(r.category || 'Uncategorised') + '</td>' +
        '<td class="chains">' + esc(chainsText(r.chains)) + '</td>' +
        '<td class="num nums tvl">' + money(r.tvl_usd) + '</td>' +
        '<td class="num nums delta ' + deltaClass(r.change_7d) + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num nums mult">' + mult(r.valuation.multiple) + ' <small>' + r.valuation.peer_count + 'p</small></td>' +
        '<td class="num nums implied">' + money(r.implied_value_usd) + '</td>' +
        '<td class="chev" aria-hidden="true">›</td></tr>';
    }).join('');

    $('empty').hidden = rows.length !== 0;
    $('rows').querySelectorAll('tr').forEach(function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(tr.getAttribute('data-slug')); }
      });
    });
  }

  // ---------------------------------------------------------------- detail

  function peerLevelText(level) {
    var map = {
      'category-size': 'Same category and similar TVL (0.2×–5×)',
      'category': 'Same category, any TVL',
      'family-size': 'Related categories and similar TVL (0.2×–5×)',
      'family': 'Related categories, TVL within 0.05×–20×',
      'size-band': 'All categories, similar TVL (0.25×–4×)',
      'all': 'All tokenized protocols (last-resort fallback)'
    };
    return map[level] || level;
  }

  function openDetail(slug, updateHash) {
    var r = bySlug[slug];
    if (!r) return;
    var v = r.valuation;
    var peers = v.peers || [];
    var base = Math.round(r.tvl_usd * v.multiple);
    var ageText = r.age_days === null ? 'unknown' : r.age_days + ' days';

    var calc = '' +
      '<div><span class="lbl">TVL</span><span class="op">=</span>' + fullMoney(r.tvl_usd) + '</div>' +
      '<div><span class="lbl">× peer multiple</span><span class="op">=</span>' + mult(v.multiple) + '  <span class="lbl">(median of ' + v.peer_count + '):</span> ' + fullMoney(base) + '</div>' +
      '<div><span class="lbl">× growth</span><span class="op">=</span>' + v.growth_multiplier.toFixed(4) + '×  <span class="lbl">(7d ' + pct(r.change_7d) + ')</span></div>' +
      '<div><span class="lbl">× maturity</span><span class="op">=</span>' + v.maturity_multiplier.toFixed(4) + '×  <span class="lbl">(age ' + ageText + ')</span></div>' +
      '<div><span class="lbl">= implied value</span><span class="op">=</span><span class="res">' + fullMoney(r.implied_value_usd) + '</span></div>';

    var peerRows = peers.map(function (p) {
      return '<tr><td class="nm">' + esc(p.name) + '<small>' + esc(p.slug) + '</small></td>' +
        '<td>' + esc(p.category || '—') + '</td>' +
        '<td class="num">' + money(p.tvl_usd) + '</td>' +
        '<td class="num">' + money(p.mcap_usd) + '</td>' +
        '<td class="num m">' + mult(p.multiple) + '</td></tr>';
    }).join('');

    var farm = r.farm.map(function (s) {
      return '<li>' + esc(s.action) +
        '<div class="meta"><span><b>Cost</b> ' + esc(s.cost) + '</span><span><b>Time</b> ' + esc(s.time) + '</span></div></li>';
    }).join('');

    detailBody.innerHTML =
      '<div class="d-head"><div>' +
        '<h2 id="d-name">' + esc(r.name) + '</h2>' +
        '<p class="d-slug">' + esc(r.slug) + ' · rank ' + r.rank + ' of ' + DATA.rows.length + '</p>' +
        '<div class="d-tags"><span class="t">' + esc(r.category || 'Uncategorised') + '</span>' +
          '<span class="t">' + (r.watchlist ? 'watchlist' : 'early radar') + '</span>' +
          '<span class="t">' + esc(chainsText(r.chains)) + '</span>' +
          '<span class="t">no token on record</span></div>' +
      '</div></div>' +
      '<div class="d-hero"><div class="d-value">' +
        '<div class="k">Estimated implied value</div>' +
        '<div class="v">' + fullMoney(r.implied_value_usd) + '</div>' +
        '<div class="n">Built from ' + v.peer_count + ' tokenized comparables · not a price target</div>' +
      '</div><div class="d-grid">' +
        '<div class="d-cell"><div class="k">TVL</div><div class="v">' + fullMoney(r.tvl_usd) + '</div></div>' +
        '<div class="d-cell"><div class="k">7-day TVL change</div><div class="v">' + pct(r.change_7d) + '</div></div>' +
        '<div class="d-cell"><div class="k">Peer mcap ÷ TVL</div><div class="v">' + mult(v.multiple) + ' <small>median</small></div></div>' +
        '<div class="d-cell"><div class="k">Tracked since</div><div class="v">' + esc(r.listed_at || 'unknown') + '</div></div>' +
      '</div></div>' +
      '<div class="d-sec"><h3>The calculation</h3><div class="calc">' + calc + '</div>' +
        '<p class="note">Every figure above is from the sealed snapshot. The multiple is a market-cap ÷ TVL median, not an FDV multiple: the snapshot carries no fully diluted valuation. Implied value is an estimate, not a promise of a token or a price.</p></div>' +
      '<div class="d-sec"><h3>Comparable set</h3>' +
        '<div class="peer-level"><span class="lab">' + esc(peerLevelText(v.peer_level)) + '</span>' +
          '<span class="num">' + v.peer_count + ' peers · median ' + mult(v.peer_multiple_raw) +
          ' · interquartile range ' + mult(v.peer_multiple_p25) + '–' + mult(v.peer_multiple_p75) + '</span></div>' +
        '<table class="peers"><thead><tr><th>Tokenized protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Mcap÷TVL</th></tr></thead><tbody>' +
        peerRows + '</tbody></table>' +
        '<p class="spread">' + (peers.length < v.peer_count ? 'Showing the ' + peers.length + ' closest by TVL; the median uses all ' + v.peer_count + ' peers. ' : '') +
        'The multiple is clipped to 0.03×–5× before it is used.</p></div>' +
      '<div class="d-sec"><h3>Farm plan</h3><ol class="farm">' + farm + '</ol>' +
        '<p class="disclaimer">No campaign, snapshot date or reward is confirmed in the snapshot. Steps 2–4 are operational actions derived from the protocol\'s category and TVL; eligibility rules and any claim page are unconfirmed. Never pay a fee to claim.</p></div>';

    overlay.hidden = false;
    overlay.scrollTop = 0;
    document.body.style.overflow = 'hidden';
    if (updateHash !== false) history.replaceState(null, '', '#detail=' + encodeURIComponent(slug));
    $('close').focus({ preventScroll: true });
  }

  function closeDetail() {
    overlay.hidden = true;
    document.body.style.overflow = '';
    history.replaceState(null, '', location.pathname + location.search);
  }

  // ---------------------------------------------------------------- reference

  function renderReference() {
    $('ref-count').textContent = DATA.live.length + ' non-CEX tokenized protocols';
    $('ref-rows').innerHTML = DATA.live.map(function (p) {
      return '<tr><td class="nm" style="font-weight:600">' + esc(p.name) + ' <span class="slug" style="display:inline">' + esc(p.chains.slice(0, 1).join('')) + '</span></td>' +
        '<td>' + esc(p.category || '—') + '</td>' +
        '<td class="num">' + money(p.tvl_usd) + '</td>' +
        '<td class="num">' + money(p.mcap_usd) + '</td>' +
        '<td class="num m">' + mult(p.multiple) + '</td></tr>';
    }).join('');
  }

  // ---------------------------------------------------------------- wiring

  function setStateFromControls() {
    state.q = $('q').value;
    state.category = $('category').value;
    state.tvl = $('tvl').value;
    state.implied = $('implied').value;
    state.sort = $('sort').value;
    renderBoard();
  }

  function reset() {
    state = { q: '', category: 'all', tvl: 'all', implied: 'all', sort: 'rank' };
    $('q').value = '';
    $('category').value = 'all';
    $('tvl').value = 'all';
    $('implied').value = 'all';
    $('sort').value = 'rank';
    history.replaceState(null, '', location.pathname + location.search);
    renderBoard();
  }

  function applyHash() {
    var h = location.hash.length > 1 ? decodeURIComponent(location.hash.slice(1)) : '';
    if (!h) return;
    if (h.indexOf('detail=') === 0) {
      openDetail(h.slice(7), false);
      return;
    }
    var p;
    try { p = new URLSearchParams(h); } catch (e) { return; }
    if (p.get('q')) { state.q = p.get('q'); $('q').value = state.q; }
    if (p.get('category')) { state.category = p.get('category'); $('category').value = state.category; }
    if (p.get('tvl')) { state.tvl = p.get('tvl'); $('tvl').value = state.tvl; }
    if (p.get('implied')) { state.implied = p.get('implied'); $('implied').value = state.implied; }
    if (p.get('sort')) { state.sort = p.get('sort'); $('sort').value = state.sort; }
    renderBoard();
    if (p.get('view') === 'board') window.scrollTo(0, 0);
  }

  DATA.rows.forEach(function (r) { bySlug[r.slug] = r; });
  renderStats();
  renderControls();
  renderBoard();
  renderReference();

  $('q').addEventListener('input', setStateFromControls);
  $('category').addEventListener('change', setStateFromControls);
  $('tvl').addEventListener('change', setStateFromControls);
  $('implied').addEventListener('change', setStateFromControls);
  $('sort').addEventListener('change', setStateFromControls);
  $('clear').addEventListener('click', reset);
  $('close').addEventListener('click', closeDetail);
  overlay.addEventListener('click', function (e) { if (e.target === overlay) closeDetail(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !overlay.hidden) closeDetail();
  });
  window.addEventListener('hashchange', applyHash);
  applyHash();
})();
