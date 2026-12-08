// Token Launch Radar: the value model and the farm planner, one file run twice. main.ts require()s it to
// write board.json; the page loads it to rebuild every row from the raw snapshot and check each number
// against board.json. No protocol name appears anywhere in this file: every value comes from the
// snapshot's own figures (TVL, 7-day change, listing date, category, chains, market caps).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RadarModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MODEL = {
    version: 'comps-3',
    shrink_k: 6,           // pseudo-comps: a category with n comps keeps n/(n+6) of its own median
    ratio_floor: 0.005,
    ratio_cap: 20,
    growth_floor: -50,     // 7-day change is clamped to [-50%, +100%] ...
    growth_cap: 100,
    growth_elasticity: 0.5, // ... and enters at half elasticity: +21% -> x1.10, -19% -> x0.90
    runway_floor: 0.55,    // a protocol listed today keeps 55% of full credit ...
    runway_tau_days: 365,  // ... and earns the rest as 1 - exp(-days / 365) of running with no token
    unknown_age_days: 365,
    budget_usd: 1000,      // the default farm position
    cash_yield: 0.04,      // what the farm capital could earn idle: its opportunity cost
    depositor_share: 0.1   // illustration only: share of implied value a points program might give depositors
  };

  // Category -> [sector, farm play]. Sectors pool thin categories; plays pick the farm route.
  var CATS = {
    'Lending': ['Credit', 'lend'], 'CDP': ['Credit', 'cdp'], 'CDP Manager': ['Credit', 'lend'],
    'Uncollateralized Lending': ['Credit', 'lend'], 'Collateral Markets': ['Credit', 'lend'],
    'Collateral Management': ['Credit', 'lend'], 'Insurance': ['Credit', 'vault'], 'Dual-Token Stablecoin': ['Dollars & RWA', 'cdp'],
    'Risk Curators': ['Vaults', 'vault'], 'Onchain Capital Allocator': ['Vaults', 'vault'], 'Yield': ['Vaults', 'vault'],
    'Yield Aggregator': ['Vaults', 'vault'], 'Liquidity Manager': ['Vaults', 'vault'], 'Leveraged Farming': ['Vaults', 'vault'],
    'Farm': ['Vaults', 'vault'], 'Options Vault': ['Vaults', 'vault'], 'Indexes': ['Vaults', 'vault'],
    'Governance Incentives': ['Vaults', 'vault'],
    'Dexs': ['Trading', 'dex'], 'OTC Marketplace': ['Trading', 'dex'], 'Derivatives': ['Trading', 'perp'],
    'Options': ['Trading', 'perp'], 'Interest Rate Derivatives': ['Trading', 'perp'], 'Prediction Market': ['Trading', 'predict'],
    'Launchpad': ['Trading', 'dex'], 'NFT Marketplace': ['Trading', 'dex'], 'Token Locker': ['Trading', 'dex'],
    'RWA': ['Dollars & RWA', 'rwa'], 'Basis Trading': ['Dollars & RWA', 'stable'], 'Stablecoin Wrapper': ['Dollars & RWA', 'stable'],
    'CeDeFi': ['Dollars & RWA', 'stable'],
    'Liquid Staking': ['Staking', 'stake'], 'Staking Pool': ['Staking', 'stake'], 'Restaking': ['Staking', 'stake'],
    'Liquid Restaking': ['Staking', 'stake'], 'Restaked BTC': ['Staking', 'stake'], 'Anchor BTC': ['Staking', 'stake'],
    'Decentralized BTC': ['Staking', 'stake'],
    'Chain': ['Networks', 'chain'], 'Bridge': ['Networks', 'chain'], 'Canonical Bridge': ['Networks', 'chain'],
    'Cross Chain Bridge': ['Networks', 'chain'], 'Payments': ['Networks', 'pay'], 'Privacy': ['Networks', 'chain'],
    'Crypto Card Issuer': ['Networks', 'pay'], 'AI Agents': ['Networks', 'chain'], 'Decentralized AI': ['Networks', 'chain']
  };
  function sectorOf(cat) { return (CATS[cat] || ['Other'])[0]; }
  function playOf(cat) { return (CATS[cat] || [0, 'vault'])[1]; }

  // The house's watchlist rule, applied below the floor too: these are products of a token that trades.
  var SET_ASIDE_CATS = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  var WRAPPED = /\b(wrapped|staked|staking)\b/i;
  var EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

  /** 'pre' records no token; 'live' trades (CoinGecko id); 'parent' rides a parent's ticker. */
  function tokenStatus(p) {
    if (p.gecko_id) return 'live';
    if (p.symbol) return 'parent';
    return 'pre';
  }
  /** Why a pre-token protocol is kept off the board, or '' when the board ranks it. */
  function setAsideReason(p) {
    if (SET_ASIDE_CATS.indexOf(p.category) >= 0) return p.category + ': a product of a token that trades';
    if (VERSIONED.test(p.name)) return 'versioned name: a release of a larger protocol';
    if (WRAPPED.test(p.name)) return 'wrapped or staked product';
    if (EXCHANGE.test(p.name)) return 'an exchange product';
    return '';
  }

  function median(xs) {
    var a = xs.slice().sort(function (x, y) { return x - y; });
    var n = a.length;
    return n === 0 ? NaN : n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
  }
  function round(x, d) { var f = Math.pow(10, d); return Math.round(x * f) / f; }
  function firstWord(name) { var w = String(name).split(/[\s-]+/)[0].toLowerCase(); return w.length >= 3 ? w : ''; }

  /**
   * A record's token family: its CoinGecko id, or for a record that only carries a parent's ticker, the
   * one traded token with that ticker on a chain it shares (Aave V3's AAVE joins Aave V2's 'aave').
   */
  function familyIndex(protocols) {
    var heads = {};
    protocols.forEach(function (p) { if (tokenStatus(p) === 'live' && p.symbol) (heads[p.symbol] = heads[p.symbol] || []).push(p); });
    return function (p) {
      if (p.gecko_id || !p.symbol || !heads[p.symbol]) return p.gecko_id;
      var ids = {};
      heads[p.symbol].forEach(function (h) { if (h.chains.some(function (c) { return p.chains.indexOf(c) >= 0; })) ids[h.gecko_id] = 1; });
      ids = Object.keys(ids);
      return ids.length === 1 ? ids[0] : null;
    };
  }
  /**
   * The comparables: one per traded token, CEX reserves excluded. DefiLlama repeats a token's market cap
   * on records that carry it (V2, V3, a lending arm), so the cap is set against the summed TVL of the
   * whole family, named by its largest record.
   */
  function comparables(protocols, familyOf) {
    var fam = {}, ids = [];
    protocols.forEach(function (p) {
      var id = familyOf(p);
      if (!id || p.category === 'CEX') return;
      var f = fam[id];
      if (!f) { f = fam[id] = { id: id, tvl: 0, mcap: 0, records: 0, lead: p }; ids.push(id); }
      f.tvl += p.tvl_usd; f.records++;
      if (p.mcap_usd > f.mcap) f.mcap = p.mcap_usd;
      if (p.tvl_usd > f.lead.tvl_usd) f.lead = p;
    });
    return ids.map(function (id) { return fam[id]; }).filter(function (f) { return f.mcap > 0 && f.tvl > 0; }).map(function (f) {
      return { id: f.id, slug: f.lead.slug, name: f.lead.name, symbol: f.lead.symbol || f.id, category: f.lead.category, tvl_usd: f.tvl, mcap_usd: f.mcap, records: f.records };
    });
  }

  /**
   * Calibrate the market's mcap/TVL multiple from the snapshot's own live tokens, in log space:
   * market median -> sector median shrunk toward it -> category median shrunk toward its sector.
   */
  function calibrate(protocols, model) {
    var familyOf = familyIndex(protocols);
    var comps = comparables(protocols, familyOf);
    var k = model.shrink_k;
    // Each comp's ratio is clipped to [0.005x, 20x] so one odd market cap cannot carry a category.
    var logs = function (list) { return list.map(function (p) { return Math.log(Math.min(model.ratio_cap, Math.max(model.ratio_floor, p.mcap_usd / p.tvl_usd))); }); };
    var shrink = function (own, n, toward) { return n === 0 ? toward : toward + (n / (n + k)) * (own - toward); };
    var market = median(logs(comps));
    var sectors = {}, categories = {};
    comps.forEach(function (p) {
      var s = sectorOf(p.category);
      (sectors[s] = sectors[s] || []).push(p);
      (categories[p.category] = categories[p.category] || []).push(p);
    });
    var out = { market: { multiple: round(Math.exp(market), 4), n: comps.length }, sectors: {}, categories: {} };
    Object.keys(sectors).concat(['Other']).forEach(function (s) {
      var list = sectors[s] || [];
      var own = list.length ? median(logs(list)) : market;
      out.sectors[s] = { log: shrink(own, list.length, market), n: list.length, raw: list.length ? round(Math.exp(own), 4) : null };
      out.sectors[s].multiple = round(Math.exp(out.sectors[s].log), 4);
    });
    Object.keys(categories).forEach(function (c) {
      var list = categories[c];
      var sec = out.sectors[sectorOf(c)];
      var log = shrink(median(logs(list)), list.length, sec.log);
      out.categories[c] = { log: log, n: list.length, raw: round(Math.exp(median(logs(list))), 4), multiple: round(Math.exp(log), 4) };
    });
    out.comps = comps;
    out.familyOf = familyOf;
    return out;
  }
  /** The calibrated multiple for a category: its own if it has comps, else its sector's. */
  function multipleFor(cat, cal) {
    var c = cal.categories[cat];
    if (c) return { multiple: c.multiple, n: c.n, basis: 'category' };
    var s = cal.sectors[sectorOf(cat)] || cal.sectors.Other;
    return { multiple: s.multiple, n: s.n, basis: 'sector' };
  }

  function ageDays(asOf, listedAt) {
    if (!listedAt) return null;
    var d = (Date.parse(asOf + 'T00:00:00Z') - Date.parse(listedAt + 'T00:00:00Z')) / 864e5;
    return isFinite(d) ? Math.max(0, Math.floor(d)) : null;
  }
  /** Momentum: the clamped 7-day TVL change at half elasticity. */
  function growthFactor(change7d, model) {
    var g = Math.min(model.growth_cap, Math.max(model.growth_floor, change7d == null ? 0 : change7d));
    return round(Math.pow(1 + g / 100, model.growth_elasticity), 4);
  }
  /** Runway: TVL that has stayed without a token is worth more, saturating over about two years. */
  function runwayFactor(age, model) {
    var d = age == null ? model.unknown_age_days : age;
    return round(model.runway_floor + (1 - model.runway_floor) * (1 - Math.exp(-d / model.runway_tau_days)), 4);
  }

  /** implied = TVL x calibrated multiple x growth x runway, in whole dollars. */
  function impliedValue(p, asOf, cal, model) {
    var age = ageDays(asOf, p.listed_at);
    var m = multipleFor(p.category, cal);
    var g = growthFactor(p.change_7d, model);
    var r = runwayFactor(age, model);
    return { implied: Math.max(1, Math.round(p.tvl_usd * m.multiple * g * r)), multiple: m.multiple, comps_n: m.n, basis: m.basis, growth: g, runway: r, age: age };
  }

  // ---- farm planner -------------------------------------------------------------------------------
  // Gas in USD for one ordinary transaction, by chain (late-2026 levels, rounded up). Unknown chains: $0.25.
  var GAS = { Ethereum: 1.5, Bitcoin: 2, Tron: 1, Binance: 0.08, Avalanche: 0.05, Polygon: 0.02, Solana: 0.01, Sui: 0.01, Aptos: 0.01,
    Sonic: 0.01, 'Hyperliquid L1': 0.01, Monad: 0.02, Algorand: 0.002, Stellar: 0.002, Ripple: 0.002, Flare: 0.01, Bittensor: 0.01, CORE: 0.02, Noble: 0.02 };
  var L2 = /^(Base|Arbitrum|Optimism|Ink|Unichain|Linea|Scroll|zkSync Era|Blast|Mantle|Katana|Plume Mainnet|World Chain|Berachain|Starknet|Plasma|Robinhood Chain|Arc|Pharos|Mezo|BSquared|Hemi|Celo|Sei|Kava|Manta|Morph|Etherlink|Ronin|Flow|Klaytn)$/;
  function gasFor(chain) { return GAS[chain] != null ? GAS[chain] : L2.test(chain) ? 0.05 : 0.25; }
  /** Farm where the TVL is but gas is cheap: the cheapest of the protocol's first three chains. */
  function farmChain(p) {
    var top = (p.chains || []).slice(0, 3);
    if (!top.length) return { chain: 'its main chain', gas: 0.25 };
    var best = top[0];
    top.forEach(function (c) { if (gasFor(c) < gasFor(best)) best = c; });
    return { chain: best, gas: gasFor(best) };
  }
  /** Days to hold: a young protocol's points season has months to run; a long-running one gets a re-checked 60. */
  function holdDays(age) { return age == null ? 90 : age < 180 ? 120 : age < 540 ? 90 : 60; }

  var PLAYS = {
    vault: { enter: 'approve and deposit {amt} USDC into the largest USDC vault {name} runs on {chain}', tx: 2, weekly: 'top up or rebalance a small amount and check its points page', wtx: 1, fee: 0 },
    lend: { enter: 'supply {amt} USDC to {name} on {chain}, then borrow 25% of it back so the wallet shows both sides of the market', tx: 3, weekly: 'repay and re-borrow a small amount', wtx: 2, fee: 0 },
    dex: { enter: "swap half of {amt} into the pair asset and add both sides to {name}'s deepest stablecoin pool on {chain}", tx: 4, weekly: 'route one swap of about $100 through it', wtx: 1, fee: 0.0005 },
    cdp: { enter: "lock {amt} of collateral in {name} on {chain}, mint its stablecoin at a 30% loan-to-value and stake what you mint where {name} pays rewards", tx: 3, weekly: 'check the collateral ratio and top it up if it drifts', wtx: 1, fee: 0 },
    perp: { enter: 'deposit {amt} USDC as margin on {name} and open one position at 2x or less, hedged elsewhere', tx: 2, weekly: 'trade about twice the margin in volume at low leverage', wtx: 2, fee: 0.0005, weeklyFee: true },
    predict: { enter: 'deposit {amt} USDC on {name} and spread it over three to five liquid markets you would hold to resolution', tx: 2, weekly: 'trade or rebalance one position', wtx: 1, fee: 0 },
    pay: { enter: 'fund a {name} wallet or channel with {amt} USDC on {chain} and make three small payments through it', tx: 2, weekly: 'make one payment through {name}', wtx: 0, fee: 0 },
    stable: { enter: "mint {name}'s dollar with {amt} USDC on {chain} and stake or lock it in its own vault", tx: 3, weekly: 'compound the yield and keep the lock active', wtx: 1, fee: 0.0005 },
    rwa: { enter: "pass {name}'s KYC check, then subscribe {amt} USDC to its tokenized yield product on {chain}", tx: 2, weekly: 'confirm the balance accrues and the redemption window is open', wtx: 0, fee: 0, kycDays: 2 },
    chain: { enter: 'bridge {amt} USDC to {chain} and put it to work in {name} or two of its native apps', tx: 3, weekly: 'make one ordinary transaction on the network', wtx: 1, fee: 0.001 },
    stake: { enter: "stake {amt} worth of the network's asset through {name} on {chain} and keep the receipt token", tx: 2, weekly: 'restake or claim rewards once', wtx: 1, fee: 0 }
  };

  function money(x) { return x >= 100 ? '$' + Math.round(x).toLocaleString('en-US') : x > 0 && x < 0.01 ? '<$0.01' : '$' + x.toFixed(2); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function minutes(m) { return m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'; }
  // Chains where USDC is not the working asset: the plan names the chain's own coin instead.
  var NATIVE = { Bitcoin: 'BTC', 'Babylon Genesis': 'BTC', Bittensor: 'TAO' };

  /**
   * The farm plan: six steps, each with what it costs and how long it takes, from the protocol's own
   * record (category -> play, chains -> cheapest chain and gas, age -> hold, 7-day change -> exit trigger).
   */
  function farmPlan(p, age, budget, model) {
    budget = budget || model.budget_usd;
    var play = PLAYS[playOf(p.category)];
    var fc = farmChain(p);
    var gas = fc.gas;
    var hold = holdDays(age);
    var weeks = Math.round(hold / 7);
    var asset = NATIVE[fc.chain] || 'USDC';
    var amt = '$' + budget.toLocaleString('en-US');
    var fill = function (s) { return s.replace('{amt} USDC', amt + ' of ' + asset).replace('{amt}', amt).replace(/\{name\}/g, p.name).replace(/\{chain\}/g, fc.chain).replace(/USDC/g, asset); };
    var fundFee = gas >= 1 ? 3 : 1;
    var tradeFee = play.weeklyFee ? 0 : budget * play.fee;
    var weeklyFee = play.weeklyFee ? budget * 2 * play.fee : 0;
    var drift = p.change_7d == null ? 'no 7-day figure on record' : (p.change_7d >= 0 ? '+' : '') + p.change_7d.toFixed(1) + '% last week';
    var steps = [
      { k: 'Fund', text: 'Make a fresh wallet used only for this farm and withdraw ' + amt + ' of ' + asset + ' from an exchange straight to ' + fc.chain + ', plus a few dollars of gas token.', cost: fundFee, note: 'exchange withdrawal fee', mins: 15 },
      { k: 'Enter', text: cap(fill(play.enter)) + ' (' + play.tx + ' transactions).', cost: play.tx * gas + tradeFee, note: play.tx + ' x ' + money(gas) + ' gas' + (tradeFee ? ' + ' + money(tradeFee) + ' fees' : ''), mins: 10, days: play.kycDays || 0 },
      { k: 'Stay active', text: 'Once a week, ' + fill(play.weekly) + ', so every points snapshot sees a live wallet (' + weeks + ' weeks).', cost: weeks * (play.wtx * gas + weeklyFee), note: play.wtx ? weeks + ' x ' + money(play.wtx * gas + weeklyFee) + ' a week' : 'off-chain or read-only', mins: weeks * 5 },
      { k: 'Hold', text: 'Keep the position ' + hold + ' days, past at least two monthly snapshots; the capital is parked, not spent.', cost: budget * model.cash_yield * hold / 365, note: 'forgone ' + model.cash_yield * 100 + '% cash yield', mins: 0, days: hold },
      { k: 'Exit rule', text: 'Withdraw early if TVL falls 25% in a week (it moved ' + drift + ') or withdrawals pause; otherwise re-check the plan on day ' + hold + '.', cost: 2 * gas, note: 'two exit transactions', mins: 10 },
      { k: 'Claim', text: "If a token is announced, claim only from the link on the protocol's own site or app, never from a DM or an ad, and log every transaction.", cost: gas, note: 'one claim transaction', mins: 10 }
    ];
    var total = 0, mins = 0;
    steps.forEach(function (s) { s.cost = s.cost > 0 ? Math.max(0.01, round(s.cost, 2)) : 0; total += s.cost; mins += s.mins; });
    return { chain: fc.chain, gas: gas, hold: hold, budget: budget, steps: steps, cost: round(total, 2), mins: mins, days: hold + (play.kycDays || 0) };
  }
  /** One step as board.json's string: action, then its cost and time. */
  function stepText(s) {
    var t = s.k + ': ' + s.text + ' Cost: ' + money(s.cost) + ' (' + s.note + '). Time: ' + (s.days ? s.days + ' days' + (s.mins ? ' + ' + minutes(s.mins) : '') : minutes(s.mins)) + '.';
    return t.length > 600 ? t.slice(0, 597) + '...' : t;
  }

  /** The whole radar from a snapshot: ranked pre-token board, live tokens, set-aside products. */
  function build(snap, model) {
    model = model || MODEL;
    var cal = calibrate(snap.protocols, model);
    var watch = {}, kin = {}, compOf = {};
    snap.watchlist.forEach(function (s) { watch[s] = true; });
    cal.comps.forEach(function (c) { compOf[c.id] = c; });
    // Kin tokens: a record that carries a token lends its ticker to pre-token records sharing its first word.
    snap.protocols.forEach(function (p) {
      var w = firstWord(p.name);
      if (w && tokenStatus(p) !== 'pre' && !kin[w]) kin[w] = { name: p.name, symbol: p.symbol || p.gecko_id };
    });
    var board = [], live = [], aside = [];
    snap.protocols.forEach(function (p) {
      var st = tokenStatus(p);
      if (st !== 'pre') { if (p.category !== 'CEX') live.push({ p: p, status: st, comp: compOf[cal.familyOf(p)] || null }); return; }
      var why = watch[p.slug] ? '' : setAsideReason(p);
      if (why) { aside.push({ p: p, why: why }); return; }
      var v = impliedValue(p, snap.as_of, cal, model);
      var plan = farmPlan(p, v.age, model.budget_usd, model);
      v.p = p;
      // Off-list above the floor: it passes every visible test of the house rule, so its record names a parent.
      v.tier = watch[p.slug] ? 'watchlist' : p.tvl_usd >= snap.floor_usd ? 'off-list' : 'early';
      v.kin = kin[firstWord(p.name)] || null;
      v.sector = sectorOf(p.category);
      v.plan = plan;
      v.per1k = round(1000 / p.tvl_usd * v.implied * model.depositor_share, 2);
      board.push(v);
    });
    board.sort(function (a, b) { return b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1); });
    board.forEach(function (r, i) { r.rank = i + 1; });
    live.sort(function (a, b) { return (b.p.mcap_usd || 0) - (a.p.mcap_usd || 0) || b.p.tvl_usd - a.p.tvl_usd; });
    aside.sort(function (a, b) { return b.p.tvl_usd - a.p.tvl_usd; });
    return { model: model, cal: cal, board: board, live: live, aside: aside };
  }

  return { MODEL: MODEL, build: build, impliedValue: impliedValue, farmPlan: farmPlan, stepText: stepText, sectorOf: sectorOf, money: money, minutes: minutes };
});
