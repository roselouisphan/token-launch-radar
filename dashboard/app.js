// Token Launch Radar, the page. It never trusts a precomputed number: it takes the raw DefiLlama snapshot
// (window.RADAR_SNAPSHOT, copied by main.ts into data.js), re-runs RadarModel.build() from model.js, and
// verifyBoard() checks every rank and implied value against board.json's own (window.RADAR_BOARD).
// Views: the ranked pre-token board (sort any column, filter by search, sector, tier, chain, growth,
// kin token), a detail page per protocol (#p=<slug>) with the value bridge, its comparables and a costed
// farm plan, and the Token trades and Set aside lists that keep live tokens out of the ranking.
(function () {
  'use strict';
  var M = window.RadarModel, SNAP = window.RADAR_SNAPSHOT, BOARD = window.RADAR_BOARD || [];
  var app = document.getElementById('app');
  if (!M || !SNAP) { app.textContent = 'data.js or model.js did not load: run main.ts first.'; return; }

  var R = M.build(SNAP);
  var bySlug = {};
  R.board.forEach(function (r) { bySlug[r.p.slug] = r; });

  /** board.json vs this page: same slugs, same ranks, same whole-dollar values, or the page says so. */
  function verifyBoard() {
    var bad = [];
    BOARD.forEach(function (b) { var r = bySlug[b[0]]; if (!r || r.rank !== b[1] || r.implied !== b[2]) bad.push(b[0]); });
    return { ok: BOARD.length - bad.length, total: BOARD.length, match: !bad.length && BOARD.length === R.board.length, bad: bad };
  }
  var CHECK = verifyBoard();

  var DEF = { tab: 'pre', q: '', sector: '', tier: '', chain: '', grow: '', nokin: '', sort: 'rank', dir: '1', p: '', budget: '1000' };
  var S = {};

  // ---- formatting -----------------------------------------------------------------------------------
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function usd(n) {
    if (n == null || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    return a >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : a >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : a >= 1e3 ? '$' + (n / 1e3).toFixed(0) + 'K' : M.money(n);
  }
  function pct(n) { return n == null ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function age(d) { return d == null ? 'unlisted' : d >= 365 ? (d / 365).toFixed(1) + ' y' : d + ' d'; }
  function x(n) { return n.toFixed(n < 0.1 ? 3 : 2) + '×'; }
  function sign(n) { return n == null ? '' : n >= 0 ? 'up' : 'down'; }
  var TIER = { watchlist: ['WL', 'On the watchlist: $50M+ TVL, no token on record'], 'off-list': ['P', '$50M+ but off the list: its record names a parent protocol'], early: ['E', 'Early radar: below the $50M floor'] };

  // ---- state in the URL hash, so every view is a link -------------------------------------------------
  function readHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    S = {};
    Object.keys(DEF).forEach(function (k) { S[k] = h.has(k) ? h.get(k) : DEF[k]; });
  }
  function go(patch) {
    Object.keys(patch).forEach(function (k) { S[k] = patch[k]; });
    var h = new URLSearchParams();
    Object.keys(DEF).forEach(function (k) { if (S[k] !== DEF[k]) h.set(k, S[k]); });
    location.hash = h.toString();
  }

  // ---- the board ------------------------------------------------------------------------------------
  var SORTS = {
    rank: function (r) { return r.rank; }, implied: function (r) { return -r.implied; }, name: function (r) { return r.p.name.toLowerCase(); },
    tvl: function (r) { return -r.p.tvl_usd; }, growth: function (r) { return r.p.change_7d == null ? 1e9 : -r.p.change_7d; },
    runway: function (r) { return r.age == null ? 1e9 : -r.age; }, multiple: function (r) { return -r.multiple; },
    cost: function (r) { return r.plan.cost; }, per1k: function (r) { return -r.per1k; }
  };
  function filtered() {
    var q = S.q.trim().toLowerCase();
    var list = R.board.filter(function (r) {
      var p = r.p;
      if (S.sector && r.sector !== S.sector) return false;
      if (S.tier && r.tier !== S.tier) return false;
      if (S.chain && p.chains.indexOf(S.chain) < 0) return false;
      if (S.grow && !(p.change_7d > 0)) return false;
      if (S.nokin && r.kin) return false;
      return !q || (p.name + ' ' + p.slug + ' ' + p.category + ' ' + p.chains.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
    var key = SORTS[S.sort] || SORTS.rank, dir = S.dir === '-1' ? -1 : 1;
    return list.sort(function (a, b) { var u = key(a), v = key(b); return (u < v ? -1 : u > v ? 1 : a.rank - b.rank) * dir; });
  }
  function th(key, label, cls) {
    var on = S.sort === key;
    return '<th class="' + (cls || '') + '" aria-sort="' + (on ? (S.dir === '-1' ? 'descending' : 'ascending') : 'none') + '"><button data-sort="' + key + '">' + label + (on ? '<i>' + (S.dir === '-1' ? '↑' : '↓') + '</i>' : '') + '</button></th>';
  }
  function select(name, label, options, value) {
    return '<label class="field"><span>' + label + '</span><select data-f="' + name + '">' + options.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('') + '</select></label>';
  }
  function tabs() {
    var t = [['pre', 'Pre-token board', R.board.length, 'ranked by implied value'], ['live', 'Token trades', R.live.length, 'set apart: the market prices these'], ['aside', 'Set aside', R.aside.length, 'wrapped, staked, bridged, CEX']];
    return '<nav class="tabs" aria-label="Token status">' + t.map(function (x) {
      return '<button data-tab="' + x[0] + '" aria-pressed="' + (S.tab === x[0]) + '"><b>' + x[1] + '</b><span class="n">' + x[2] + '</span><small>' + x[3] + '</small></button>';
    }).join('') + '</nav>';
  }
  function kpis() {
    var total = R.board.reduce(function (s, r) { return s + r.implied; }, 0);
    var wl = SNAP.watchlist.filter(function (s) { return bySlug[s]; }).length;
    var costs = R.board.map(function (r) { return r.plan.cost; }).sort(function (a, b) { return a - b; });
    var count = function (t) { return R.board.filter(function (r) { return r.tier === t; }).length; };
    var k = [
      ['Watchlist covered', wl + ' / ' + SNAP.watchlist.length, 'every $50M+ protocol with no token on record'],
      ['Pre-token ranked', R.board.length, count('watchlist') + ' watchlist · ' + count('off-list') + ' parent on record · ' + count('early') + ' early'],
      ['Combined implied value', usd(total), 'if each record stayed as it is'],
      ['Calibrated on', R.cal.market.n + ' live tokens', 'market median ' + x(R.cal.market.multiple) + ' TVL'],
      ['Median farm plan', M.money(costs[costs.length >> 1]), 'per $1,000 position, all fees in']
    ];
    return '<section class="kpis">' + k.map(function (c) { return '<div class="kpi"><span>' + c[0] + '</span><b>' + c[1] + '</b><small>' + esc(c[2]) + '</small></div>'; }).join('') + '</section>';
  }
  function filters(shown) {
    var sectors = ['Vaults', 'Credit', 'Trading', 'Dollars & RWA', 'Networks', 'Staking', 'Other'].filter(function (s) { return R.board.some(function (r) { return r.sector === s; }); });
    var chains = {};
    R.board.forEach(function (r) { r.p.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; }); });
    var chainOpts = Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a] || (a < b ? -1 : 1); }).slice(0, 30).map(function (c) { return [c, c + ' (' + chains[c] + ')']; });
    var chips = [];
    if (S.q) chips.push(['q', '“' + S.q + '”']);
    if (S.sector) chips.push(['sector', S.sector]);
    if (S.tier) chips.push(['tier', TIER[S.tier] ? TIER[S.tier][1].split(':')[0] : S.tier]);
    if (S.chain) chips.push(['chain', 'on ' + S.chain]);
    if (S.grow) chips.push(['grow', 'TVL growing this week']);
    if (S.nokin) chips.push(['nokin', 'no kin token']);
    return '<section class="filters">' +
      '<label class="field search"><span>Search</span><input type="search" data-f="q" value="' + esc(S.q) + '" placeholder="Name, category or chain"></label>' +
      '<div class="field"><span>Sector</span><div class="seg">' + [''].concat(sectors).map(function (s) {
        return '<button data-sector="' + esc(s) + '" aria-pressed="' + (S.sector === s) + '">' + esc(s || 'All') + '</button>';
      }).join('') + '</div></div>' +
      select('tier', 'Tier', [['', 'All tiers'], ['watchlist', 'Watchlist ($50M+)'], ['off-list', 'Parent on record'], ['early', 'Early (under $50M)']], S.tier) +
      select('chain', 'Chain', [['', 'All chains']].concat(chainOpts), S.chain) +
      '<div class="toggles"><label><input type="checkbox" data-f="grow"' + (S.grow ? ' checked' : '') + '> Growing 7d</label><label><input type="checkbox" data-f="nokin"' + (S.nokin ? ' checked' : '') + '> Hide kin-token rows</label></div>' +
      '<div class="active"><b>' + shown + '</b> of ' + R.board.length + ' shown' + chips.map(function (c) { return '<button class="chip" data-clear="' + c[0] + '">' + esc(c[1]) + ' ×</button>'; }).join('') +
      (chips.length ? '<button class="link" data-reset>Reset</button>' : '') + '</div></section>';
  }
  function boardTable(list) {
    var max = R.board[0].implied;
    var rows = list.map(function (r) {
      var p = r.p, t = TIER[r.tier];
      return '<tr data-p="' + esc(p.slug) + '" tabindex="0">' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td class="proto"><b>' + esc(p.name) + '</b><span class="tier t-' + r.tier + '" title="' + esc(t[1]) + '">' + t[0] + '</span>' + (r.kin ? '<span class="kin" title="Kin record trades as ' + esc(r.kin.symbol) + '">' + esc(r.kin.symbol) + '</span>' : '') +
        '<small>' + esc(p.category || 'Uncategorised') + ' · ' + esc(p.chains.slice(0, 2).join(', ') || 'no chain') + (p.chains.length > 2 ? ' +' + (p.chains.length - 2) : '') + '</small></td>' +
        '<td class="num">' + usd(p.tvl_usd) + '</td>' +
        '<td class="num ' + sign(p.change_7d) + '">' + pct(p.change_7d) + '</td>' +
        '<td class="num">' + age(r.age) + '</td>' +
        '<td class="num dim">' + x(r.multiple) + '</td>' +
        '<td class="val"><i style="width:' + Math.max(2, Math.sqrt(r.implied / max) * 100).toFixed(1) + '%"></i><b>' + usd(r.implied) + '</b></td>' +
        '<td class="num plan">' + M.money(r.plan.cost) + '<small>' + r.plan.days + ' d · ' + esc(r.plan.chain) + '</small></td>' +
        '<td class="num">' + M.money(r.per1k) + '</td></tr>';
    }).join('');
    if (!list.length) rows = '<tr><td colspan="9" class="empty">No protocol matches these filters. <button class="link" data-reset>Clear them</button></td></tr>';
    return '<div class="card table"><table><thead><tr>' + th('rank', '#', 'num') + th('name', 'Protocol') + th('tvl', 'TVL', 'num') + th('growth', '7d', 'num') +
      th('runway', 'No token for', 'num') + th('multiple', 'Comps', 'num') + th('implied', 'Implied value') + th('cost', 'Farm cost', 'num') + th('per1k', 'Per $1k*', 'num') +
      '</tr></thead><tbody>' + rows + '</tbody></table><p class="note">* Illustration: what a $1,000 position would hold if ' + R.model.depositor_share * 100 + '% of implied value went to depositors pro rata to TVL. Select a row for its value bridge and farm plan.</p></div>';
  }
  function rail(list) {
    var m = R.model, cal = R.cal;
    var secs = Object.keys(cal.sectors).filter(function (s) { return cal.sectors[s].n; }).sort(function (a, b) { return cal.sectors[b].multiple - cal.sectors[a].multiple; });
    return '<aside class="rail">' + radarMap(list) + '<section class="card method"><h2>How implied value is built</h2>' +
      '<p class="formula">implied = <b>TVL</b> × <b>comps multiple</b> × <b>growth</b> × <b>runway</b></p><ol>' +
      '<li><b>Comps multiple</b>: median market cap / TVL of the ' + cal.market.n + ' tokens that trade in this snapshot, by category, shrunk toward its sector (n / (n + ' + m.shrink_k + ')) and the sector toward the market.</li>' +
      '<li><b>Growth</b>: (1 + 7-day TVL change)<sup>' + m.growth_elasticity + '</sup>, change clamped to ' + m.growth_floor + '% … +' + m.growth_cap + '%.</li>' +
      '<li><b>Runway</b>: ' + m.runway_floor + ' + ' + (1 - m.runway_floor).toFixed(2) + ' × (1 − e<sup>−days/' + m.runway_tau_days + '</sup>): TVL that stayed with no token counts more.</li></ol>' +
      '<p class="fine">No name is special-cased: one function scores all ' + R.board.length + ' rows. Model ' + esc(m.version) + '.</p></section>' +
      '<section class="card"><h2>Calibration, from live tokens</h2><table class="mini"><thead><tr><th>Sector</th><th class="num">Comps</th><th class="num">Median</th><th class="num">Used</th></tr></thead><tbody>' +
      secs.map(function (s) { var c = cal.sectors[s]; return '<tr><td>' + esc(s) + '</td><td class="num">' + c.n + '</td><td class="num dim">' + x(c.raw) + '</td><td class="num">' + x(c.multiple) + '</td></tr>'; }).join('') +
      '<tr class="sum"><td>Market</td><td class="num">' + cal.market.n + '</td><td class="num dim">' + x(cal.market.multiple) + '</td><td class="num">' + x(cal.market.multiple) + '</td></tr></tbody></table>' +
      '<p class="fine">One comp per token: its cap against the TVL of all its records, clipped to ' + m.ratio_floor + '–' + m.ratio_cap + '×. Thin sectors lean on the market.</p></section></aside>';
  }
  /** The radar map: every ranked protocol by time with no token (x) and TVL (y, log); dot area is implied value; rows the filters hide go grey. */
  function radarMap(list) {
    var shown = {};
    list.forEach(function (r) { shown[r.p.slug] = true; });
    var W = 268, H = 200, L = 34, B = 20, maxAge = 1460, lo = 6.7, hi = 9.75, top = R.board[0].implied;
    var px = function (d) { return L + Math.min(d == null ? 365 : d, maxAge) / maxAge * (W - L - 6); };
    var rad = function (r) { return 1.6 + Math.sqrt(r.implied / top) * 9; };
    var py = function (v) { return H - B - (Math.log(v) / Math.LN10 - lo) / (hi - lo) * (H - B - 8); };
    var grid = [[1e7, '$10M'], [1e8, '$100M'], [1e9, '$1B']].map(function (t) {
      return '<line x1="' + L + '" x2="' + W + '" y1="' + py(t[0]).toFixed(1) + '" y2="' + py(t[0]).toFixed(1) + '"></line><text x="' + (L - 4) + '" y="' + (py(t[0]) + 4).toFixed(1) + '" class="ya">' + t[1] + '</text>';
    }).join('') + [0, 1, 2, 3, 4].map(function (y) { return '<text x="' + px(y * 365).toFixed(1) + '" y="' + (H - 4) + '" class="xa">' + (y ? y + 'y' : '0') + '</text>'; }).join('');
    var dots = R.board.slice().reverse().map(function (r) {
      return '<circle class="d-' + (shown[r.p.slug] ? r.tier : 'out') + '" cx="' + px(r.age).toFixed(1) + '" cy="' + py(r.p.tvl_usd).toFixed(1) + '" r="' + rad(r).toFixed(1) + '"><title>' + esc(r.p.name + ' ' + usd(r.implied)) + '</title></circle>';
    }).join('');
    // Name the top three still shown: each label takes the first free spot (right, left, above, below)
    // that stays inside the plot and clears the other named dots and the labels already placed.
    var lead = R.board.filter(function (r) { return shown[r.p.slug]; }).slice(0, 3), boxes = [];
    var tags = lead.map(function (r) {
      var t = '#' + r.rank + ' ' + r.p.name.split(' ')[0], w = t.length * 5.8, cx = px(r.age), cy = py(r.p.tvl_usd), g = rad(r) + 4;
      var hit = function (c) {
        return c[0] < 2 || c[0] + w > W || boxes.some(function (b) { return c[0] < b[0] + b[2] + 4 && b[0] < c[0] + w + 4 && Math.abs(b[1] - c[1]) < 11; }) ||
          lead.some(function (o) { var ox = px(o.age); return o !== r && ox > c[0] - 4 && ox < c[0] + w + 4 && Math.abs(py(o.p.tvl_usd) - c[1] + 4) < 8; });
      };
      var at = [[cx + g, cy + 4], [cx - g - w, cy + 4], [cx + g, cy - 8], [cx - g - w, cy - 8], [cx + g, cy + 16], [cx - g - w, cy + 16]].filter(function (c) { return !hit(c); })[0] || [cx + g, cy + 4];
      boxes.push([at[0], at[1], w]);
      return '<text class="tag" x="' + at[0].toFixed(1) + '" y="' + at[1].toFixed(1) + '">' + esc(t) + '</text>';
    }).join('');
    return '<section class="card map"><h2>Radar map</h2><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="TVL against time with no token">' + grid + dots + tags + '</svg>' +
      '<p class="fine">x: time listed with no token · y: TVL · dot: implied value</p><p class="keys">' + Object.keys(TIER).map(function (k) {
        return '<span><span class="tier t-' + k + '">' + TIER[k][0] + '</span>' + esc(TIER[k][1].split(':')[0]) + '</span>';
      }).join('') + '<span><span class="kin">TKR</span>kin record trades as TKR</span></p></section>';
  }

  // ---- token trades and set aside ---------------------------------------------------------------------
  function liveTable() {
    var rows = R.live.map(function (l) {
      var p = l.p, c = l.comp;
      return '<tr><td class="proto"><b>' + esc(p.name) + '</b><small>' + esc(p.category || 'Uncategorised') + ' · ' + esc(p.chains.slice(0, 2).join(', ')) + '</small></td>' +
        '<td>' + (l.status === 'live' ? '<span class="pill live">trades</span>' : '<span class="pill parent">parent ticker</span>') + ' <code>' + esc(p.symbol || p.gecko_id) + '</code></td>' +
        '<td class="num">' + usd(p.tvl_usd) + '</td><td class="num">' + usd(p.mcap_usd) + '</td>' +
        '<td class="num">' + (c ? x(c.mcap_usd / c.tvl_usd) + (c.records > 1 ? '<small>' + c.records + ' records, ' + usd(c.tvl_usd) + '</small>' : '') : 'n/a') + '</td>' +
        '<td class="num">' + (c ? (c.slug === p.slug ? '✓ comp' : 'in ' + esc(c.name)) : '') + '</td></tr>';
    }).join('');
    return '<div class="card table"><p class="lede">These ' + R.live.length + ' protocols carry a token, so the market prices them and they are never ranked; the ' + R.cal.market.n + ' with a market cap calibrate the comps multiple.</p>' +
      '<table><thead><tr><th>Protocol</th><th>Token</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Mcap / token TVL</th><th class="num">Calibrates</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  function asideTable() {
    return '<div class="card table"><p class="lede">Pre-token on record, but a product of a traded token under the house’s watchlist rule, applied below the floor too.</p>' +
      '<table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th>Why it is set aside</th></tr></thead><tbody>' + R.aside.map(function (a) {
        return '<tr><td class="proto"><b>' + esc(a.p.name) + '</b></td><td>' + esc(a.p.category || 'Uncategorised') + '</td><td class="num">' + usd(a.p.tvl_usd) + '</td><td class="dim">' + esc(a.why) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  // ---- detail page ------------------------------------------------------------------------------------
  /** The value bridge: TVL, then each factor in turn, ending on the implied value. */
  function bridge(r) {
    var steps = [['TVL', r.p.tvl_usd, ''], ['× comps ' + x(r.multiple), r.p.tvl_usd * r.multiple, 'c'], ['× growth ' + r.growth.toFixed(3), r.p.tvl_usd * r.multiple * r.growth, 'g'], ['× runway ' + r.runway.toFixed(3), r.implied, 'v']];
    var W = 620, H = 210, top = 26, bw = 118, gap = (W - 4 * bw) / 3, max = r.p.tvl_usd;
    var svg = steps.map(function (s, i) {
      var h = Math.max(3, (s[1] / max) * (H - top - 34)), xx = i * (bw + gap), y = H - 34 - h;
      return '<rect class="b' + s[2] + '" x="' + xx + '" y="' + y + '" width="' + bw + '" height="' + h + '" rx="4"></rect>' +
        '<text class="v" x="' + (xx + bw / 2) + '" y="' + (y - 8) + '">' + usd(s[1]) + '</text><text class="l" x="' + (xx + bw / 2) + '" y="' + (H - 12) + '">' + s[0] + '</text>';
    }).join('');
    return '<svg class="bridge" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Value bridge from TVL to implied value">' + svg + '</svg>';
  }
  function compsFor(r) {
    var same = R.cal.comps.filter(function (p) { return p.category === r.p.category; });
    var byTvl = function (a, b) { return b.tvl_usd - a.tvl_usd; };
    var kin = R.cal.comps.filter(function (p) { return p.category !== r.p.category && M.sectorOf(p.category) === r.sector; });
    return same.sort(byTvl).concat(same.length >= 4 ? [] : kin.sort(byTvl)).slice(0, 6);
  }
  function detail(r) {
    var p = r.p, t = TIER[r.tier], budget = +S.budget || 1000;
    var plan = M.farmPlan(p, r.age, budget, R.model);
    var share = budget / p.tvl_usd * r.implied;
    var breakEven = plan.cost / share * 100;
    var b = BOARD.filter(function (x) { return x[0] === p.slug; })[0];
    var prev = R.board[r.rank - 2], next = R.board[r.rank];
    var calRow = R.cal.categories[p.category];
    var comps = compsFor(r);
    return '<div class="crumbs"><button class="link" data-back>← Board</button><span>Rank ' + r.rank + ' of ' + R.board.length + '</span>' +
      (prev ? '<button class="link" data-p="' + esc(prev.p.slug) + '">‹ ' + esc(prev.p.name) + '</button>' : '') + (next ? '<button class="link" data-p="' + esc(next.p.slug) + '">' + esc(next.p.name) + ' ›</button>' : '') + '</div>' +
      '<section class="hero"><div><p class="eyebrow"><span class="tier t-' + r.tier + '">' + t[0] + '</span>' + esc(t[1]) + '</p><h1>' + esc(p.name) + '</h1>' +
      '<p class="sub">' + esc(p.category || 'Uncategorised') + ' · ' + esc(r.sector) + ' sector · ' + esc(p.chains.join(', ') || 'no chain on record') + '</p>' +
      (r.kin ? '<p class="warn">Kin record <b>' + esc(r.kin.name) + '</b> trades as <b>' + esc(r.kin.symbol) + '</b>: a launch here may be that token, not a new one.</p>' : '') + '</div>' +
      '<div class="big"><span>Implied value</span><b>' + usd(r.implied) + '</b><small>#' + r.rank + ' · ' + (r.implied / p.tvl_usd).toFixed(3) + '× TVL · ' + (b && b[2] === r.implied ? '✓ matches board.json' : '✗ differs from board.json') + '</small></div></section>' +
      '<div class="detail-grid"><div class="col">' +
      '<section class="card"><h2>Value bridge</h2>' + bridge(r) +
      '<p class="eq">' + usd(p.tvl_usd) + ' × ' + r.multiple + ' × ' + r.growth + ' × ' + r.runway + ' = <b>$' + r.implied.toLocaleString('en-US') + '</b></p>' +
      '<dl class="facts"><div><dt>Comps multiple</dt><dd>' + x(r.multiple) + '</dd><small>' + (calRow ? esc(p.category) + ': ' + calRow.n + ' comp' + (calRow.n === 1 ? '' : 's') + ', raw ' + x(calRow.raw) + ', shrunk to sector' : 'no ' + esc(p.category || '') + ' comps: ' + esc(r.sector) + ' sector multiple') + '</small></div>' +
      '<div><dt>Growth factor</dt><dd>' + r.growth + '</dd><small>7-day TVL ' + pct(p.change_7d) + '</small></div>' +
      '<div><dt>Runway factor</dt><dd>' + r.runway + '</dd><small>' + (r.age == null ? 'no listing date: 365 days assumed' : r.age + ' days listed with no token') + '</small></div></dl></section>' +
      '<section class="card"><h2>Comparables that calibrate it</h2><table class="mini"><thead><tr><th>Live token</th><th class="num">TVL</th><th class="num">Mcap</th><th class="num">Mcap / TVL</th></tr></thead><tbody>' +
      comps.map(function (c) { var same = c.category === p.category; return '<tr' + (same ? ' class="same"' : '') + '><td>' + esc(c.name) + ' <code>' + esc(c.symbol || '') + '</code><small>' + esc(c.category) + (same ? ' · same category' : ' · same sector') + '</small></td><td class="num">' + usd(c.tvl_usd) + '</td><td class="num">' + usd(c.mcap_usd) + '</td><td class="num">' + x(c.mcap_usd / c.tvl_usd) + '</td></tr>'; }).join('') +
      '</tbody></table></section>' +
      '<section class="card"><h2>Snapshot record</h2><dl class="raw">' + [['slug', p.slug], ['tvl_usd', '$' + p.tvl_usd.toLocaleString('en-US')], ['change_7d', p.change_7d], ['listed_at', p.listed_at], ['category', p.category], ['chains', p.chains.length + ': ' + p.chains.join(', ')], ['gecko_id / symbol', 'null / null (no token on record)']].map(function (f) {
        return '<div><dt>' + f[0] + '</dt><dd>' + esc(f[1] == null ? 'null' : f[1]) + '</dd></div>';
      }).join('') + '</dl></section></div>' +
      '<div class="col"><section class="card plan"><div class="plan-head"><h2>Farm plan</h2><div class="seg">' + [500, 1000, 5000].map(function (v) {
        return '<button data-budget="' + v + '" aria-pressed="' + (budget === v) + '">$' + v.toLocaleString('en-US') + '</button>';
      }).join('') + '</div></div>' +
      '<div class="totals"><div><span>Out of pocket</span><b>' + M.money(plan.cost) + '</b></div><div><span>Hands-on time</span><b>' + M.minutes(plan.mins) + '</b></div><div><span>Calendar</span><b>' + plan.days + ' days</b></div><div><span>Farm on</span><b>' + esc(plan.chain) + '</b><small>gas ' + M.money(plan.gas) + '/tx</small></div></div>' +
      '<ol class="steps">' + plan.steps.map(function (s) {
        return '<li><b>' + esc(s.k) + '</b><p>' + esc(s.text) + '</p><span class="cost">' + M.money(s.cost) + ' <small>' + esc(s.note) + '</small></span><span class="time">' + (s.days ? s.days + ' days' : M.minutes(s.mins)) + '</span></li>';
      }).join('') + '</ol>' +
      '<p class="be">Pays for itself if <b>' + (breakEven < 0.1 ? '<0.1' : breakEven.toFixed(1)) + '%</b> of the implied value reaches depositors pro rata to TVL: your $' + budget.toLocaleString('en-US') + ' is ' + (budget / p.tvl_usd * 1e6).toFixed(2) + ' ppm of TVL, a ' + usd(share) + ' slice of implied value.</p></section>' + peers(r) + '</div></div>';
  }
  /** The protocol's neighbours on the board within its sector, nearest rank first. */
  function peers(r) {
    var list = R.board.filter(function (o) { return o.sector === r.sector; })
      .sort(function (a, b) { return Math.abs(a.rank - r.rank) - Math.abs(b.rank - r.rank) || a.rank - b.rank; }).slice(0, 7)
      .sort(function (a, b) { return a.rank - b.rank; });
    return '<section class="card"><h2>' + esc(r.sector) + ' peers on the board</h2><table class="mini"><thead><tr><th>#</th><th>Protocol</th><th class="num">TVL</th><th class="num">Implied</th><th class="num">Farm cost</th><th class="num">Per $1k</th></tr></thead><tbody>' +
      list.map(function (o) {
        return '<tr data-p="' + esc(o.p.slug) + '"' + (o === r ? ' class="same"' : '') + '><td class="dim">' + o.rank + '</td><td>' + esc(o.p.name) + '<span class="tier t-' + o.tier + '">' + TIER[o.tier][0] + '</span></td><td class="num">' + usd(o.p.tvl_usd) + '</td><td class="num">' + usd(o.implied) + '</td><td class="num">' + M.money(o.plan.cost) + '</td><td class="num">' + M.money(o.per1k) + '</td></tr>';
      }).join('') + '</tbody></table></section>';
  }

  // ---- render -----------------------------------------------------------------------------------------
  function render() {
    readHash();
    var r = S.p && bySlug[S.p];
    document.getElementById('meta').innerHTML = '<span>Snapshot ' + esc(SNAP.as_of) + '</span><span>DefiLlama · ' + SNAP.protocols.length + ' protocols ≥ $5M</span><span>Model ' + esc(R.model.version) + '</span>' +
      '<span class="check ' + (CHECK.match ? 'ok' : 'bad') + '" title="verifyBoard(): page re-derivation vs board.json">' + (CHECK.match ? '✓ ' : '✗ ') + CHECK.ok + '/' + CHECK.total + ' rows re-derived = board.json</span>';
    var html;
    if (r) html = detail(r);
    else if (S.tab === 'live') html = kpis() + tabs() + liveTable();
    else if (S.tab === 'aside') html = kpis() + tabs() + asideTable();
    else { var list = filtered(); html = kpis() + tabs() + filters(list.length) + '<div class="board-grid">' + boardTable(list) + rail(list) + '</div>'; }
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    document.body.dataset.view = r ? 'detail' : S.tab;
    document.getElementById('foot').textContent = 'Implied value: what a token would be worth if the record stayed as it is. Not a launch forecast, not advice. Source: ' + SNAP.source + '.';
  }

  app.addEventListener('click', function (e) {
    var t = e.target.closest('button, tr[data-p]');
    if (!t) return;
    var d = t.dataset;
    if (d.sort) go({ sort: d.sort, dir: S.sort === d.sort && S.dir === '1' ? '-1' : '1' });
    else if (d.tab) go({ tab: d.tab, p: '' });
    else if (d.sector !== undefined) go({ sector: d.sector });
    else if (d.clear) { var o = {}; o[d.clear] = ''; go(o); }
    else if ('reset' in d) go({ q: '', sector: '', tier: '', chain: '', grow: '', nokin: '' });
    else if (d.budget) go({ budget: d.budget });
    else if ('back' in d) go({ p: '' });
    else if (d.p) { go({ p: d.p }); window.scrollTo(0, 0); }
  });
  app.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.dataset.p) go({ p: e.target.dataset.p }); });
  app.addEventListener('change', function (e) {
    var f = e.target.dataset.f;
    if (!f) return;
    var o = {};
    o[f] = e.target.type === 'checkbox' ? (e.target.checked ? '1' : '') : e.target.value;
    go(o);
  });
  var typing;
  app.addEventListener('input', function (e) {
    if (e.target.dataset.f !== 'q') return;
    clearTimeout(typing);
    var v = e.target.value;
    typing = setTimeout(function () { go({ q: v }); var i = app.querySelector('[data-f="q"]'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } }, 200);
  });
  window.addEventListener('hashchange', render);
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.p) go({ p: '' }); });
  render();
})();
