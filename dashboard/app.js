// Pre-Token Radar dashboard. Everything rendered here comes from window.RADAR, the data.js
// main.ts writes beside this page from the sealed snapshot — no fetch, no network, and the
// numbers on screen are the same rows board.json carries, farm plans included.
(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { tab: 'board', q: '', category: 'all', chain: 'all', scope: 'all', grade: 'all', sort: 'rank', dir: 1, selected: null };

  // ---------- formatting ----------
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return days + ' days';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function logWidth(value, max) {
    if (value <= 0 || max <= 0) return 2;
    return Math.max(2, Math.min(100, (Math.log10(value) / Math.log10(max)) * 100));
  }

  // ---------- hash routing (deep links + screenshot scenes) ----------
  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('scope')) state.scope = params.get('scope');
    if (params.get('grade')) state.grade = params.get('grade');
    if (params.get('sort')) state.sort = params.get('sort');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('p')) state.selected = params.get('p');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.scope !== 'all') params.set('scope', state.scope);
    if (state.grade !== 'all') params.set('grade', state.grade);
    if (state.sort !== 'rank') params.set('sort', state.sort);
    if (state.selected) params.set('p', state.selected);
    var hash = params.toString();
    window.history.replaceState(null, '', hash ? '#' + hash : window.location.pathname + window.location.search);
  }

  // ---------- filtering & sorting ----------
  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { if (r.category) seen[r.category] = true; });
    return Object.keys(seen).sort();
  }
  function chains() {
    var counts = {};
    DATA.rows.forEach(function (r) { r.chains.forEach(function (c) { counts[c] = (counts[c] || 0) + 1; }); });
    return Object.keys(counts).filter(function (c) { return counts[c] >= 3; })
      .sort(function (a, b) { return counts[b] - counts[a]; });
  }
  var SORTS = {
    rank: function (r) { return r.rank; },
    implied: function (r) { return r.implied_value_usd; },
    tvl: function (r) { return r.tvl_usd; },
    momentum: function (r) { return r.change_7d === null ? -999 : r.change_7d; },
    confidence: function (r) { return r.confidence; },
    age: function (r) { return r.age_days === null ? -1 : r.age_days; },
    capital: function (r) { return r.farm_capital_usd; }
  };
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.scope === 'watchlist' && !r.watchlist) return false;
      if (state.scope === 'early' && r.watchlist) return false;
      if (state.scope === 'prime' && r.farm_tier !== 'Prime') return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (state.grade !== 'all' && r.confidence_grade !== state.grade) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = SORTS[state.sort] || SORTS.rank;
    rows.sort(function (a, b) { return (key(a) - key(b)) * state.dir || a.rank - b.rank; });
    return rows;
  }

  // ---------- pieces ----------
  function radarSvg() {
    var rings = [86, 64, 42, 20].map(function (r) {
      return '<circle cx="95" cy="95" r="' + r + '" fill="none" stroke="#1d3049" stroke-width="1.5"/>';
    }).join('');
    var blips = [[140, 52, 5, '#b6f09c'], [62, 70, 4, '#7fd4ff'], [118, 128, 4, '#ffc46b'],
      [44, 122, 3, '#c3a6ff'], [152, 108, 3, '#7ee08a'], [84, 38, 3, '#b6f09c']].map(function (b) {
      return '<circle cx="' + b[0] + '" cy="' + b[1] + '" r="' + b[2] + '" fill="' + b[3] + '"/>' +
        '<circle cx="' + b[0] + '" cy="' + b[1] + '" r="' + (b[2] + 6) + '" fill="none" stroke="' + b[3] + '" stroke-opacity=".35"/>';
    }).join('');
    return '<svg class="radar-art" width="148" height="148" viewBox="0 0 190 190" role="img" aria-label="Radar sweep with protocol blips">' +
      rings +
      '<line x1="95" y1="9" x2="95" y2="181" stroke="#16283f"/><line x1="9" y1="95" x2="181" y2="95" stroke="#16283f"/>' +
      '<path d="M95 95 L95 9 A86 86 0 0 1 156 34 Z" fill="#7ee08a" fill-opacity=".13"/>' +
      '<line x1="95" y1="95" x2="156" y2="34" stroke="#7ee08a" stroke-width="2"/>' + blips +
      '<circle cx="95" cy="95" r="4" fill="#e8f1f8"/></svg>';
  }

  function header() {
    var totalImplied = DATA.rows.reduce(function (sum, r) { return sum + r.implied_value_usd; }, 0);
    var top = DATA.rows[0];
    return '<header class="hero"><div>' +
      '<p class="eyebrow">Token launch radar · snapshot ' + esc(DATA.as_of) + ' · DefiLlama sealed input</p>' +
      '<h1>Pre-Token Radar <span class="thin">— value before the token exists</span></h1>' +
      '<p class="lede"><strong>' + DATA.board_size + ' protocols that record no token</strong>, ranked by what a token would ' +
      'plausibly be worth if it launched with today&rsquo;s record unchanged — priced the way the market already prices ' +
      'their live-token peers, never by a hand-picked list. Every row carries a farm plan with capital, cost and time.</p>' +
      '</div>' + radarSvg() + '</header>' +
      '<section class="stats" aria-label="Board summary">' +
      stat(DATA.watchlist_size + '/' + DATA.watchlist_size, 'Watchlist covered', 'every house slug is on the board') +
      stat(String(DATA.early_size), 'Early rows', 'clean pre-token protocols below the $50M floor') +
      stat(usd(totalImplied), 'Total implied value', 'sum of the board&rsquo;s point estimates') +
      stat(DATA.global_multiple.toFixed(2) + '×', 'Global peer multiple', 'median mcap/TVL of ' + DATA.peer_count + ' live peers') +
      stat(usd(top.implied_value_usd), 'Top of the board', esc(top.name) + ' · rank 1') +
      '</section>' +
      '<section class="model-strip" aria-label="The model">' +
      '<span class="formula">implied = TVL × <b>peer multiple</b> × <b>momentum</b> × <b>maturity</b> × <b>breadth</b></span>' +
      '<p>Peer multiple is measured per category from live tokens in this same snapshot, shrunk toward the global ' +
      'median; momentum is a ±18% tanh band on 7-day change; maturity saturates with age; breadth adds up to +10%. ' +
      'Wrapped, staked, bridged and exchange products are excluded — their token already trades.</p></section>';
  }
  function stat(value, key, sub) {
    return '<div class="stat"><div class="v">' + value + '</div><div class="k">' + key + '</div><div class="s">' + sub + '</div></div>';
  }

  function options(values, current, allLabel) {
    var html = '<option value="all">' + allLabel + '</option>';
    values.forEach(function (v) {
      html += '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
    });
    return html;
  }

  function controls(rows) {
    var tabs = [['board', 'Ranked board'], ['live', 'Live tokens (separate)'], ['method', 'Method & peers']]
      .map(function (t) {
        return '<button class="tab" role="tab" data-tab="' + t[0] + '" aria-selected="' + (state.tab === t[0]) + '">' + t[1] + '</button>';
      }).join('');
    var sortOptions = [['rank', 'Rank (implied value)'], ['implied', 'Implied value'], ['tvl', 'TVL'],
      ['momentum', '7-day momentum'], ['confidence', 'Confidence'], ['age', 'Age without a token'], ['capital', 'Farm capital']]
      .map(function (s) {
        return '<option value="' + s[0] + '"' + (state.sort === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
      }).join('');
    return '<section class="controls"><div class="tabs" role="tablist">' + tabs + '</div>' +
      (state.tab === 'board'
        ? '<div class="filters">' +
          '<div class="field"><label for="q">Search</label><input id="q" type="search" placeholder="Protocol, category or chain…" value="' + esc(state.q) + '"></div>' +
          '<div class="field"><label for="scope">Scope</label><select id="scope">' +
            '<option value="all"' + sel(state.scope, 'all') + '>Whole board</option>' +
            '<option value="watchlist"' + sel(state.scope, 'watchlist') + '>Watchlist only (' + DATA.watchlist_size + ')</option>' +
            '<option value="early"' + sel(state.scope, 'early') + '>Early rows only (' + DATA.early_size + ')</option>' +
            '<option value="prime"' + sel(state.scope, 'prime') + '>Prime farm tier</option></select></div>' +
          '<div class="field"><label for="category">Category</label><select id="category">' + options(categories(), state.category, 'All categories') + '</select></div>' +
          '<div class="field"><label for="chain">Chain</label><select id="chain">' + options(chains(), state.chain, 'All chains') + '</select></div>' +
          '<div class="field"><label for="grade">Confidence</label><select id="grade">' +
            '<option value="all"' + sel(state.grade, 'all') + '>Any grade</option>' +
            ['A', 'B', 'C', 'D'].map(function (g) { return '<option value="' + g + '"' + sel(state.grade, g) + '>Grade ' + g + '</option>'; }).join('') +
            '</select></div>' +
          '<div class="field"><label for="sort">Sort by</label><select id="sort">' + sortOptions + '</select></div>' +
          '<button class="reset" id="reset" type="button">Reset filters</button></div>' +
          '<p class="result-line">Showing <b>' + rows.length + '</b> of ' + DATA.board_size +
          ' ranked protocols · click any row for its model breakdown and farm plan</p>'
        : '') +
      '</section>';
  }
  function sel(current, value) { return current === value ? ' selected' : ''; }

  function boardTable(rows) {
    if (rows.length === 0) {
      return '<div class="table-wrap"><p class="empty"><b>No protocol matches those filters.</b><br>' +
        'Loosen the search or reset the filters to see the whole board again.</p></div>';
    }
    var maxImplied = DATA.rows[0].implied_value_usd;
    var head = '<thead><tr><th>Rank</th><th>Protocol</th>' +
      '<th><button data-sort="implied" type="button">Implied value ↕</button></th>' +
      '<th><button data-sort="tvl" type="button">TVL ↕</button></th>' +
      '<th><button data-sort="momentum" type="button">7-day ↕</button></th>' +
      '<th><button data-sort="age" type="button">No-token age ↕</button></th>' +
      '<th>Chains</th>' +
      '<th><button data-sort="confidence" type="button">Confidence ↕</button></th>' +
      '<th><button data-sort="capital" type="button">Farm plan ↕</button></th></tr></thead>';
    var body = rows.map(function (r) {
      var moveClass = r.change_7d === null ? 'flat' : r.change_7d > 0.05 ? 'up' : r.change_7d < -0.05 ? 'down' : 'flat';
      return '<tr data-slug="' + esc(r.slug) + '"' + (state.selected === r.slug ? ' class="selected"' : '') +
        ' tabindex="0" aria-label="Open ' + esc(r.name) + ' detail">' +
        '<td class="rank">#' + r.rank + '</td>' +
        '<td class="proto"><span class="name">' + esc(r.name) + '</span>' +
          (r.watchlist ? '<span class="badge watch">watchlist</span>' : '<span class="badge early">early</span>') +
          (r.farm_tier === 'Prime' ? '<span class="badge prime">prime farm</span>' : '') +
          '<div class="meta">' + esc(r.category || 'Uncategorised') + ' · records no token</div></td>' +
        '<td><span class="num implied">' + usd(r.implied_value_usd) + '</span>' +
          '<div class="range">' + usd(r.implied_low_usd) + ' – ' + usd(r.implied_high_usd) + '</div>' +
          '<div class="bar"><i style="width:' + logWidth(r.implied_value_usd, maxImplied).toFixed(1) + '%"></i></div></td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + moveClass + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + age(r.age_days) + '</td>' +
        '<td class="chains" title="' + esc(r.chains.join(', ')) + '">' + esc(r.chains.slice(0, 3).join(' · ') || '—') +
          (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
        '<td><span class="grade ' + r.confidence_grade + '">' + r.confidence_grade + '</span>' +
          '<div class="conf-sub">' + r.confidence + '/100</div></td>' +
        '<td class="num">' + usd(r.farm_capital_usd) + ' · ' + r.farm_hold_days + 'd<div class="range">on ' + esc(r.farm_chain) + '</div></td></tr>';
    }).join('');
    return '<div class="table-wrap"><table>' + head + '<tbody>' + body + '</tbody></table></div>';
  }

  function waterfall(r) {
    var m = r.model;
    var rows = [
      ['TVL (snapshot)', usd(r.tvl_usd), logWidth(r.tvl_usd, DATA.rows[0].tvl_usd * 1.4), 'base'],
      ['× peer multiple (' + (m.peer_count ? m.peer_count + ' peers' : 'global') + ')', m.peer_multiple.toFixed(3) + '×', m.peer_multiple / 0.8 * 100, 'pos'],
      ['× momentum (7-day ' + pct(r.change_7d) + ')', m.momentum_multiplier.toFixed(3) + '×',
        Math.abs(m.momentum_multiplier - 1) / 0.18 * 100, m.momentum_multiplier >= 1 ? 'pos' : 'neg'],
      ['× maturity (' + age(r.age_days) + ')', m.maturity_multiplier.toFixed(3) + '×', m.maturity_multiplier * 100, 'pos'],
      ['× breadth (' + r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') + ')', m.breadth_multiplier.toFixed(3) + '×',
        (m.breadth_multiplier - 1) / 0.1 * 100, 'pos']
    ];
    return '<div class="waterfall">' + rows.map(function (row) {
      return '<div class="wf-row"><span class="wf-k">' + esc(row[0]) + '</span>' +
        '<span class="wf-track"><i class="' + row[3] + '" style="left:0;width:' + Math.max(2, Math.min(100, row[2])).toFixed(1) + '%"></i></span>' +
        '<span class="wf-v">' + esc(row[1]) + '</span></div>';
    }).join('') + '</div>';
  }

  function detail(r) {
    if (!r) return '';
    var facts = [
      ['TVL', usd(r.tvl_usd)], ['7-day change', pct(r.change_7d)],
      ['Listed by DefiLlama', r.listed_at || 'not recorded'], ['Confidence', r.confidence + '/100 · grade ' + r.confidence_grade]
    ].map(function (f) {
      return '<div class="fact"><div class="k">' + f[0] + '</div><div class="v">' + esc(f[1]) + '</div></div>';
    }).join('');
    return '<section class="detail" id="detail" aria-label="' + esc(r.name) + ' detail">' +
      '<button class="back" id="back" type="button">← Back to the board</button>' +
      '<div class="detail-head"><div><h2>#' + r.rank + ' · ' + esc(r.name) +
        (r.watchlist ? '<span class="badge watch">watchlist</span>' : '<span class="badge early">early</span>') + '</h2>' +
        '<p class="sub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.length ? r.chains.slice(0, 6).join(', ') + (r.chains.length > 6 ? ' +' + (r.chains.length - 6) + ' more' : '') : 'no chains recorded') +
        ' · records no token in the ' + esc(DATA.as_of) + ' snapshot</p></div>' +
        '<div class="detail-value"><div class="lbl">Implied token value</div><div class="big">' + usd(r.implied_value_usd) + '</div>' +
        '<div class="rng">range ' + usd(r.implied_low_usd) + ' – ' + usd(r.implied_high_usd) + ' · farm tier ' + esc(r.farm_tier) + '</div></div></div>' +
      '<div class="detail-grid"><div><h3>How the model gets there</h3>' + waterfall(r) +
        '<div class="facts">' + facts + '</div></div>' +
        '<div><h3>Signals worth knowing</h3><ul class="signals">' +
        r.signals.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul></div></div>' +
      '<div class="farm"><h3>Farm plan — concrete steps, cost and time</h3>' +
        '<div class="farm-summary"><span class="chip">capital ' + usd(r.farm_capital_usd) + '</span>' +
        '<span class="chip">hold ≥ ' + r.farm_hold_days + ' days</span>' +
        '<span class="chip">chain: ' + esc(r.farm_chain) + '</span>' +
        '<span class="chip warn">a launch is never promised — size to lose</span></div>' +
        '<ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>' +
      '</section>';
  }

  function liveView() {
    var rows = DATA.live.map(function (r, i) {
      var moveClass = r.change_7d === null ? 'flat' : r.change_7d > 0.05 ? 'up' : r.change_7d < -0.05 ? 'down' : 'flat';
      return '<tr data-live="1"><td class="rank">#' + (i + 1) + '</td>' +
        '<td class="proto"><span class="name">' + esc(r.name) + '</span>' +
        (r.symbol ? '<span class="badge early">' + esc(r.symbol) + '</span>' : '') +
        '<div class="meta">' + esc(r.category || 'Uncategorised') + ' · token already trades</div></td>' +
        '<td class="num implied">' + usd(r.mcap_usd) + '</td><td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num">' + r.mcap_tvl_ratio.toFixed(3) + '×</td>' +
        '<td class="num ' + moveClass + '">' + pct(r.change_7d) + '</td>' +
        '<td class="chains">' + esc(r.chains.slice(0, 3).join(' · ')) + '</td></tr>';
    }).join('');
    return '<section class="section"><h2>Live tokens — kept apart on purpose</h2>' +
      '<p class="intro">These protocols already trade, so the board never ranks them: their market cap is the market&rsquo;s ' +
      'number, not a model&rsquo;s. They earn their place here as the peer set — the mcap/TVL ratios below are what ' +
      'calibrate every implied value on the ranked board.</p>' +
      '<div class="table-wrap"><table><thead><tr><th>#</th><th>Protocol</th><th>Market cap</th><th>TVL</th>' +
      '<th>mcap / TVL</th><th>7-day</th><th>Chains</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>';
  }

  function methodView() {
    var peers = DATA.category_peers.filter(function (p) { return p.peers >= 2; }).map(function (p) {
      return '<div class="peer"><div class="cat">' + esc(p.category) + '</div>' +
        '<div class="mult">' + p.multiple.toFixed(3) + '×</div>' +
        '<div class="n">shrunk median of ' + p.peers + ' live peers</div></div>';
    }).join('');
    return '<section class="section"><h2>Method &amp; peer calibration</h2>' +
      '<p class="intro">The model (' + esc(DATA.model_version) + ') reads only the sealed snapshot: ' + DATA.protocol_count +
      ' protocols as of ' + esc(DATA.as_of) + ' (' + esc(DATA.source) + '). No protocol name is special-cased; the same ' +
      'function scores every row, and the dashboard shows the same rows board.json carries.</p>' +
      '<div class="peer-grid">' + peers + '</div>' +
      '<div class="method">' +
      '<article><h3>1 · Price like the peers</h3><p>For each category, the median market-cap/TVL of live-token protocols ' +
      'is shrunk toward the global median (' + DATA.global_multiple.toFixed(3) + '× across ' + DATA.peer_count + ' peers) by peer count and ' +
      'clamped to 0.03–0.80×. A pre-token protocol is priced the way its traded neighbours already are.</p></article>' +
      '<article><h3>2 · Momentum, maturity, breadth</h3><p>Seven-day TVL change enters through a tanh band capped at ' +
      '±18%, so one violent week cannot dominate. Maturity rises with time survived without a token and saturates. ' +
      'Each extra chain adds 2%, capped at +10%.</p></article>' +
      '<article><h3>3 · Range &amp; confidence</h3><p>Every estimate ships with a range widened by peer disagreement, ' +
      'growth volatility and unknown age, plus a 0–100 confidence grade. A precise-looking number with a wide range ' +
      'is labelled as exactly that.</p></article>' +
      '<article><h3>What is excluded, and why</h3><p>Bridges, liquid staking, wrapped and exchange products are out at ' +
      'every size: their token already trades under another name. Protocols above the $50M floor that the house ' +
      'watchlist excluded stay excluded — that rule saw parent-protocol data this snapshot does not carry.</p></article>' +
      '<article><h3>Farm plans</h3><p>Capital scales with protocol size, hold windows lengthen for young protocols, ' +
      'the chain is the cheapest one the protocol runs on, and the core action and named risk follow its category. ' +
      'Every step states its cost and time.</p></article>' +
      '<article><h3>Honest limits</h3><p>&ldquo;Records no token&rdquo; is DefiLlama&rsquo;s record, not proof none exists. ' +
      'Implied value is this entry&rsquo;s model claim if a token launched with the record unchanged — it does not ' +
      'predict whether or when one arrives, and it is not financial advice.</p></article>' +
      '</div></section>';
  }

  function footer() {
    return '<footer><span>Pre-Token Radar · ' + esc(DATA.model_version) + ' · snapshot ' + esc(DATA.as_of) +
      ' · static page, no network, renders from data.js</span>' +
      '<span>Implied values are a model&rsquo;s claim, not a promise of a launch.</span></footer>';
  }

  // ---------- render & events ----------
  function render() {
    var rows = visibleRows();
    var selected = DATA.rows.filter(function (r) { return r.slug === state.selected; })[0] || null;
    var main = '';
    if (state.tab === 'live') main = liveView();
    else if (state.tab === 'method') main = methodView();
    else main = detail(selected) + boardTable(rows);
    app.innerHTML = header() + controls(rows) + main + footer();
    app.setAttribute('aria-busy', 'false');
    document.body.classList.toggle('detail-open', Boolean(selected) && state.tab === 'board');
    bind(rows, selected);
    writeHash();
  }

  function bind(rows, selected) {
    app.querySelectorAll('[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () { state.tab = btn.getAttribute('data-tab'); render(); });
    });
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () {
      state.q = q.value;
      var pos = q.selectionStart;
      render();
      var next = document.getElementById('q');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
    ['scope', 'category', 'chain', 'grade'].forEach(function (id) {
      var node = document.getElementById(id);
      if (node) node.addEventListener('change', function () { state[id] = node.value; render(); });
    });
    var sort = document.getElementById('sort');
    if (sort) sort.addEventListener('change', function () {
      state.sort = sort.value;
      state.dir = state.sort === 'rank' || state.sort === 'capital' ? 1 : -1;
      render();
    });
    var reset = document.getElementById('reset');
    if (reset) reset.addEventListener('click', function () {
      state.q = ''; state.category = 'all'; state.chain = 'all'; state.scope = 'all';
      state.grade = 'all'; state.sort = 'rank'; state.dir = 1; state.selected = null;
      render();
    });
    app.querySelectorAll('th button[data-sort]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'capital' ? 1 : -1; }
        render();
      });
    });
    app.querySelectorAll('tr[data-slug]').forEach(function (tr) {
      function open() {
        state.selected = tr.getAttribute('data-slug');
        render();
        var node = document.getElementById('detail');
        if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      tr.addEventListener('click', open);
      tr.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
      });
    });
    var back = document.getElementById('back');
    if (back) back.addEventListener('click', function () {
      state.selected = null;
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    void rows; void selected;
  }

  readHash();
  if (state.sort !== 'rank' && state.sort !== 'capital') state.dir = -1;
  render();
})();
