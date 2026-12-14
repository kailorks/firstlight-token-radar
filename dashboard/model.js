/* Firstlight · model.js
 * The whole value model in one file. main.ts runs it in Node to write board.json; the page runs the
 * same file in the browser on the same snapshot, so every number on screen is computed here, live.
 *   implied value = launch value (size curve fitted on traded peers)
 *                 x launch odds  (logistic fit: share of look-alike protocols that record a token)
 *                 x carry        (two more weeks of the 7-day TVL trend, capped at +/-25%)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Firstlight = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DAY_MS = 86400000;
  // The house rule's set-asides: products of a token that already trades.
  const RULE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
  const VERSION_SUFFIX = /\s(?:[vV]\d+(?:\.\d+)*|\d+\.\d+)$/;
  const WRAP_WORD = /\b(?:wrapped|staked|staking)\b/i;

  // Eight families, so a category with three protocols still borrows strength from its neighbours.
  const FAMILIES = {
    lending: { label: 'Lending & CDP', cats: ['Lending', 'Uncollateralized Lending', 'CDP', 'CDP Manager', 'Collateral Management'] },
    vaults: { label: 'Curated vaults', cats: ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Leveraged Farming', 'Farm', 'Indexes', 'Options Vault', 'Governance Incentives', 'Liquidity Manager'] },
    dex: { label: 'DEX & markets', cats: ['Dexs', 'OTC Marketplace', 'Launchpad', 'NFT Marketplace', 'Prediction Market'] },
    derivs: { label: 'Derivatives & basis', cats: ['Derivatives', 'Options', 'Synthetics', 'Interest Rate Derivatives', 'Basis Trading'] },
    rwa: { label: 'RWA & CeDeFi', cats: ['RWA', 'CeDeFi'] },
    stables: { label: 'Stablecoins', cats: ['Dual-Token Stablecoin', 'Algo-Stables', 'Stablecoin Issuer', 'Stablecoin Wrapper', 'Reserve Currency'] },
    staking: { label: 'Staking & restaking', cats: ['Staking Pool', 'Restaking', 'Collateral Markets', 'Decentralized BTC', 'Anchor BTC', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC'] },
    infra: { label: 'Infra & other', cats: [] },
  };
  const FAMILY_KEYS = Object.keys(FAMILIES);
  const CAT_FAMILY = {};
  for (const k of FAMILY_KEYS) for (const c of FAMILIES[k].cats) CAT_FAMILY[c] = k;
  const family = (cat) => CAT_FAMILY[cat] || 'infra';

  // Gas per transaction (USD) and minutes to fund from an exchange, for the chains a plan may use.
  const CHAINS = {
    Base: [0.03, 4], Arbitrum: [0.04, 4], Optimism: [0.04, 4], Ink: [0.03, 6], Unichain: [0.03, 6], Solana: [0.01, 3],
    Monad: [0.02, 6], Plasma: [0.01, 6], Sui: [0.01, 5], Aptos: [0.01, 5], Sonic: [0.02, 6], Berachain: [0.03, 8],
    Hyperliquid: [0.02, 5], 'Hyperliquid L1': [0.02, 5], Polygon: [0.02, 8], Avalanche: [0.05, 5], Binance: [0.06, 4],
    Mantle: [0.05, 10], Linea: [0.06, 10], Scroll: [0.08, 10], Katana: [0.03, 10], Stellar: [0.01, 5], Algorand: [0.01, 5],
    Ripple: [0.01, 5], Flare: [0.02, 10], TON: [0.03, 5], Near: [0.01, 5], Starknet: [0.05, 12], Tron: [1.2, 4],
    Cardano: [0.2, 10], Bitcoin: [2.5, 60], Ethereum: [3.5, 10],
  };
  const DEFAULT_CHAIN = [0.1, 15];

  // Stated assumptions of the farm math; the page shows each one beside the plan.
  const ASSUME = { deposit: 10000, airdropShare: 0.06, holdDays: 90, hourUsd: 30, hours: 2.5, carryWeeks: 2, carryCap: 0.25 };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const sigmoid = (z) => 1 / (1 + Math.exp(-z));
  function median(a) {
    const s = [...a].sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0;
  }
  function quantile(a, q) {
    const s = [...a].sort((x, y) => x - y);
    const at = (s.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
    return s[lo] + (s[hi] - s[lo]) * (at - lo);
  }

  /** Which of the snapshot's buckets a protocol falls in: every one of the 758 lands in exactly one. */
  function classify(p, watch, floor) {
    const recordsToken = p.gecko_id !== null || p.symbol !== null;
    if (recordsToken) return p.mcap_usd ? 'priced' : 'traded';
    if (watch.has(p.slug)) return 'watchlist';
    const ruleOut = RULE_CATEGORIES.has(p.category) || VERSION_SUFFIX.test(p.name) || WRAP_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name);
    if (ruleOut) return 'derivative';
    if (p.tvl_usd >= floor) return 'parent';
    return 'early';
  }

  function ageYears(p, asOfMs) {
    if (!p.listed_at) return null;
    return Math.max(0, (asOfMs - Date.parse(`${p.listed_at}T00:00:00Z`)) / (365.25 * DAY_MS));
  }

  /** Robust line y = a + b x: iteratively reweighted least squares with Huber weights (k = 1.345 sigma). */
  function huberLine(xs, ys) {
    let a = 0, b = 1, w = xs.map(() => 1);
    for (let it = 0; it < 60; it += 1) {
      let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let i = 0; i < xs.length; i += 1) {
        sw += w[i]; sx += w[i] * xs[i]; sy += w[i] * ys[i];
        sxx += w[i] * xs[i] * xs[i]; sxy += w[i] * xs[i] * ys[i];
      }
      const mx = sx / sw, my = sy / sw;
      const den = sxx / sw - mx * mx, nb = den > 1e-12 ? (sxy / sw - mx * my) / den : 0, na = my - nb * mx;
      const r = ys.map((y, i) => y - na - nb * xs[i]);
      const k = 1.345 * (median(r.map(Math.abs)) / 0.6745 || 1e-9);
      w = r.map((v) => (Math.abs(v) <= k ? 1 : k / Math.abs(v)));
      const done = Math.abs(na - a) < 1e-12 && Math.abs(nb - b) < 1e-12;
      a = na; b = nb;
      if (done) break;
    }
    return { a, b };
  }

  /** The size curve: log10 market cap on log10 TVL across traded peers. A family offset (shrink > 0 finite) is
   *  available but off: sizeTerms finds it lowers the leave-one-out miss and raises the walk-forward one. */
  function fitSizeCurve(peers, shrink = Infinity) {
    const { a, b } = huberLine(peers.map((q) => q.x), peers.map((q) => q.y));
    const sum = {}, n = {};
    for (const q of peers) {
      sum[q.fam] = (sum[q.fam] || 0) + (q.y - a - b * q.x);
      n[q.fam] = (n[q.fam] || 0) + 1;
    }
    const off = {};
    for (const f of FAMILY_KEYS) off[f] = n[f] ? sum[f] / (n[f] + shrink) : 0;
    return { a, b, off, n, predict: (x, fam) => a + b * x + (off[fam] || 0) };
  }

  /** Leave-one-out: refit without each peer, record how far its market cap lands from the curve (log10). */
  function looErrors(peers, fit) {
    return peers.map((q, i) => {
      const rest = peers.filter((_, j) => j !== i);
      return q.y - fit(rest)(q);
    });
  }

  /** A seeded generator, so the bootstrap and the placebo draw the same numbers on every run. */
  function mulberry32(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Tests the page prints on the cover: the curve against a flat median multiple, walk-forward by listing
   *  date, a placebo with TVL shuffled, and 7-day change as a value term. */
  function testSizeCurve(peers) {
    const curveOf = (rest) => { const c = fitSizeCurve(rest); return (q) => c.predict(q.x, q.fam); };
    const curveErr = looErrors(peers, curveOf);
    const flatErr = looErrors(peers, (rest) => { const m = median(rest.map((q) => q.y - q.x)); return (q) => q.x + m; });
    const c = fitSizeCurve(peers);
    const res = peers.map((q) => q.y - c.predict(q.x, q.fam));
    const g = peers.map((q) => q.g);
    const mg = g.reduce((s, v) => s + v, 0) / g.length, mr = res.reduce((s, v) => s + v, 0) / res.length;
    let sgg = 0, sgr = 0, srr = 0;
    for (let i = 0; i < g.length; i += 1) { sgg += (g[i] - mg) ** 2; sgr += (g[i] - mg) * (res[i] - mr); srr += (res[i] - mr) ** 2; }
    // Walk-forward: fit on the 70% listed first (no listed_at = oldest), score the 30% listed last.
    const byDate = [...peers].sort((p, q) => (p.listed || '') < (q.listed || '') ? -1 : (p.listed || '') > (q.listed || '') ? 1 : 0);
    const cut = Math.floor(byDate.length * 0.7), old = fitSizeCurve(byDate.slice(0, cut));
    const wf = byDate.slice(cut).map((q) => Math.abs(q.y - old.predict(q.x, q.fam)));
    // Band honesty: the 80% band built from the older peers' own leave-one-out misses, scored on the later ones.
    const oldErr = looErrors(byDate.slice(0, cut), curveOf);
    const lo = quantile(oldErr, 0.1), hi = quantile(oldErr, 0.9);
    const held = byDate.slice(cut).filter((q) => { const e = q.y - old.predict(q.x, q.fam); return e >= lo && e <= hi; }).length;
    // Placebo: the same fit with TVL shuffled across peers must lose its edge.
    const rnd = mulberry32(758);
    const xs = peers.map((q) => q.x);
    for (let i = xs.length - 1; i > 0; i -= 1) { const j = Math.floor(rnd() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; }
    const shuffled = peers.map((q, i) => ({ ...q, x: xs[i] }));
    const placeboErr = looErrors(shuffled, curveOf);
    return {
      n: peers.length,
      missWalk: 10 ** median(wf), walkN: wf.length, walkCut: byDate[cut].listed, bandHeld: held / wf.length,
      missPlacebo: 10 ** median(placeboErr.map(Math.abs)),
      missCurve: 10 ** median(curveErr.map(Math.abs)),
      missFlat: 10 ** median(flatErr.map(Math.abs)),
      band: [quantile(curveErr, 0.1), quantile(curveErr, 0.9)],
      growthR: sgr / Math.sqrt(sgg * srr || 1),
    };
  }

  /** Solve A x = v by Gaussian elimination with partial pivoting (A is small and square). */
  function solve(A, v) {
    const n = v.length, M = A.map((row, i) => [...row, v[i]]);
    for (let c = 0; c < n; c += 1) {
      let p = c;
      for (let r = c + 1; r < n; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = c + 1; r < n; r += 1) {
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k += 1) M[r][k] -= f * M[c][k];
      }
    }
    const x = new Array(n).fill(0);
    for (let r = n - 1; r >= 0; r -= 1) {
      let s = M[r][n];
      for (let k = r + 1; k < n; k += 1) s -= M[r][k] * x[k];
      x[r] = s / M[r][r];
    }
    return x;
  }

  /** Ridge logistic regression by Newton steps; the intercept (column 0) is not penalised. */
  function fitLogit(X, y, lambda = 1) {
    const d = X[0].length;
    let w = new Array(d).fill(0);
    for (let it = 0; it < 40; it += 1) {
      const g = w.map((v, j) => (j ? lambda * v : 0));
      const H = Array.from({ length: d }, (_, i) => Array.from({ length: d }, (_, j) => (i === j && i ? lambda : 0)));
      for (let i = 0; i < X.length; i += 1) {
        const xi = X[i], p = sigmoid(xi.reduce((s, v, j) => s + v * w[j], 0)), q = p * (1 - p);
        for (let j = 0; j < d; j += 1) {
          g[j] += (p - y[i]) * xi[j];
          for (let k = 0; k < d; k += 1) H[j][k] += q * xi[j] * xi[k];
        }
      }
      const step = solve(H, g);
      w = w.map((v, j) => v - step[j]);
      if (Math.max(...step.map(Math.abs)) < 1e-9) break;
    }
    return w;
  }

  /** Odds features: size, years run with no token, 7-day growth (per 10%) and family; oddsTerms keeps each. A protocol with no listed_at was
   *  tracked before the snapshot's earliest listed_at, so it is counted from that day: a floor, never a guess. */
  function oddsFeatures(p, asOfMs, oldestMs) {
    const age = ageYears(p, asOfMs) ?? (asOfMs - oldestMs) / (365.25 * DAY_MS);
    const fam = family(p.category);
    return [1, Math.log10(p.tvl_usd) - 8, age, growth(p), ...FAMILY_KEYS.map((f) => (f === fam ? 1 : 0))];
  }
  const growth = (p) => clamp((p.change_7d || 0) / 10, -5, 5);
  const ODDS_TERMS = ['intercept', 'log10 TVL', 'years tracked', '7-day growth', ...FAMILY_KEYS.map((f) => FAMILIES[f].label)];

  /** Area under the ROC curve by ranks (ties share their mean rank). */
  function auc(scores, labels) {
    const idx = scores.map((s, i) => i).sort((i, j) => scores[i] - scores[j]);
    const rank = new Array(scores.length);
    for (let i = 0; i < idx.length;) {
      let j = i;
      while (j + 1 < idx.length && scores[idx[j + 1]] === scores[idx[i]]) j += 1;
      for (let k = i; k <= j; k += 1) rank[idx[k]] = (i + j) / 2 + 1;
      i = j + 1;
    }
    const pos = labels.filter(Boolean).length, neg = labels.length - pos;
    const sumPos = rank.reduce((s, r, i) => s + (labels[i] ? r : 0), 0);
    return (sumPos - (pos * (pos + 1)) / 2) / (pos * neg);
  }

  /** Launch odds. The peer model is a ridge logit of "records a token" over every protocol the rule keeps,
   *  tested 5-fold. Read along its years-tracked term it is a launch curve F(age); a protocol that has gone
   *  a years with no token launches within the next 12 months with odds (F(a+1) - F(a)) / (1 - F(a)). */
  function fitLaunchOdds(universe, asOfMs, cv = true) {
    const oldestMs = Math.min(...universe.filter((p) => p.listed_at).map((p) => Date.parse(`${p.listed_at}T00:00:00Z`)));
    const X = universe.map((p) => oddsFeatures(p, asOfMs, oldestMs));
    const y = universe.map((p) => (p.gecko_id !== null || p.symbol !== null ? 1 : 0));
    const w = fitLogit(X, y);
    const peer = (p) => sigmoid(oddsFeatures(p, asOfMs, oldestMs).reduce((s, v, j) => s + v * w[j], 0));
    const odds = (p) => {
      const now = peer(p), next = sigmoid(Math.log(now / (1 - now)) + w[2]);
      return clamp((next - now) / (1 - now), 0.005, 0.95);
    };
    if (!cv) return { w, odds };
    const base = y.reduce((s, v) => s + v, 0) / y.length, held = cvLogit(X, y);
    return {
      w, terms: ODDS_TERMS, n: y.length, base,
      cvAuc: held.auc, brier: held.brier, brierBase: base * (1 - base),
      peer, odds, features: (p) => oddsFeatures(p, asOfMs, oldestMs), oldest: new Date(oldestMs).toISOString().slice(0, 10),
    };
  }

  /** Two more weeks of the 7-day trend, capped: momentum moves TVL, it does not re-price the curve. */
  function carry(change7d) {
    if (change7d === null || change7d === undefined) return 1;
    return clamp((1 + change7d / 100) ** ASSUME.carryWeeks, 1 - ASSUME.carryCap, 1 + ASSUME.carryCap);
  }

  /** The cheapest chain the protocol runs on, by gas, for the farm plan. */
  function bestChain(chains) {
    let best = null;
    for (const c of chains) {
      const cost = CHAINS[c] || DEFAULT_CHAIN;
      if (!best || cost[0] < best.gas) best = { name: c, gas: cost[0], fundMin: cost[1] };
    }
    return best || { name: 'Ethereum', gas: CHAINS.Ethereum[0], fundMin: CHAINS.Ethereum[1] };
  }

  const usd = (v) => {
    const a = Math.abs(v);
    const s = a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e4 ? `${(a / 1e3).toFixed(0)}k` : a >= 100 ? a.toFixed(0) : a.toFixed(2);
    return `${v < 0 ? '-' : ''}$${s}`;
  };

  const ACTIONS = {
    lending: (n, c) => `Supply USDC to ${n}'s largest stablecoin market on ${c}. If you borrow to loop, keep the loan under 30% of collateral so a 20% price drop cannot liquidate you`,
    vaults: (n, c) => `Deposit USDC into the biggest ${n} vault on ${c}; read its curator notes and market list first, and avoid vaults that lend against a single illiquid collateral`,
    dex: (n, c) => `Add liquidity to ${n}'s deepest stablecoin or blue-chip pool on ${c}, and swap a few hundred dollars a week, since DEX points programs usually count both liquidity and volume`,
    derivs: (n, c) => `Post USDC margin on ${n} on ${c} and trade delta-neutral (equal long and short, or its basis vault) so volume builds without market exposure; taker fees run about 0.05% of notional`,
    rwa: (n, c) => `Pass ${n}'s onboarding (RWA issuers often need KYC, 1 to 3 days) and buy into its tokenised T-bill or credit product on ${c}; note the minimum ticket and redemption window`,
    stables: (n, c) => `Mint or buy ${n}'s stablecoin on ${c} and put it in the protocol's own savings or staking module, which is what its points usually track`,
    staking: (n, c) => `Stake or restake through ${n} on ${c}; write down the unbonding period first, because it is the real cost of leaving`,
    infra: (n, c) => `Use ${n}${n === c ? '' : ` on ${c}`} for its core action (deposit, transfer or payment) every week: repeat use is what most points programs reward over a single deposit`,
  };
  // Where a category farms differently from its family, its own first step.
  const CATEGORY_ACTIONS = {
    'Basis Trading': (n, c) => `Mint or deposit into ${n}'s delta-neutral dollar or basis vault on ${c} with USDC; it earns perp funding, so check the cooldown before redemption (often 1 to 7 days)`,
    'Risk Curators': (n, c) => `Deposit USDC into the largest ${n}-curated lending vault on ${c}; read its market list and caps first, since the curator, not you, picks the collateral`,
    'Onchain Capital Allocator': (n, c) => `Deposit USDC or ETH into ${n}'s flagship vault on ${c}; note its withdrawal window, because allocators often settle exits in batches`,
    'Prediction Market': (n, c) => `Fund ${n} on ${c} and place small, opposite-side positions on liquid markets each week, since prediction-market points track volume and open interest`,
    Payments: (n, c) => `Open a ${n} channel or account on ${c} and route a few real payments a week through it; repeat use counts, idle balances rarely do`,
    Chain: (n, c) => `Bridge to ${c} and use its two or three largest native apps every week (swap, lend, stake); chain airdrops reward active wallets over idle ones`,
    Insurance: (n, c) => `Buy a small cover policy on ${n} on ${c}, or deposit into its underwriting pool, which is the side its points usually reward`,
    'Crypto Card Issuer': (n, c) => `Open a ${n} card account (KYC, 1 to 3 days), fund it on ${c} and spend with it weekly: card programmes reward spend volume`,
    Dexs: (n, c) => `Add liquidity to ${n}'s deepest stablecoin or blue-chip pool on ${c}, and swap a few hundred dollars a week, since DEX points usually count both liquidity and volume`,
    CDP: (n, c) => `Deposit collateral in ${n} on ${c} and mint its stablecoin at a safe ratio (under 40% of the limit), then stake the minted coin in its savings module`,
  };
  const RISKS = {
    lending: 'smart-contract and oracle risk; bad debt from a single collateral',
    vaults: 'curator and smart-contract risk; withdrawals can queue when markets are fully lent',
    dex: 'impermanent loss on volatile pairs; contract risk',
    derivs: 'funding can flip negative; liquidation if one leg is closed alone',
    rwa: 'issuer and custody risk; redemptions settle in days, not minutes',
    stables: 'depeg risk; peg mechanism is the protocol itself',
    staking: 'slashing and unbonding delay',
    infra: 'contract risk; points rules can change without notice',
  };

  /** A costed plan: what to do, what it costs, how long it takes, and what it pays at the model's numbers. */
  function farmPlan(row, deposit = ASSUME.deposit) {
    const ch = bestChain(row.chains);
    const txs = row.fam === 'dex' || row.fam === 'derivs' ? 8 : 5;
    const gas = ch.gas * txs + (ch.name === 'Ethereum' ? 0 : 1.5);
    const timeCost = ASSUME.hourUsd * ASSUME.hours;
    const share = deposit / (row.tvl + deposit);
    const pool = row.launchValue * ASSUME.airdropShare;
    const gross = pool * share;
    const ev = gross * row.odds;
    const apr = (ev / deposit) * (365 / ASSUME.holdDays);
    const cost = gas + timeCost;
    const verdict = ev >= 2 * cost ? 'farm' : ev >= cost ? 'watch' : 'skip';
    const breakeven = cost / (ASSUME.airdropShare * share * Math.max(row.odds, 1e-6));
    const steps = [
      `Fund: put ${usd(deposit)} of USDC on ${ch.name}, the cheapest chain ${row.name} runs on. Funding from an exchange takes about ${ch.fundMin} min and ${ch.name === 'Ethereum' ? 'one withdrawal fee' : 'about $1.50 in bridge or withdrawal fees'}; keep $${Math.max(2, Math.ceil(ch.gas * 4))} of gas token aside.`,
      `Enter: ${(CATEGORY_ACTIONS[row.category] || ACTIONS[row.fam])(row.name, ch.name)}. About ${txs} transactions over the life of the position, roughly ${usd(ch.gas * txs)} of gas, 15 minutes to set up.`,
      `Hold ${ASSUME.holdDays} days and check it weekly (10 minutes a visit, about ${ASSUME.hours} h in all). Points usually weight balance x time, so a steady early position beats a late large one.`,
      `Payoff if a token launches: ${usd(row.launchValue)} launch value x ${ASSUME.airdropShare * 100}% to users = ${usd(pool)} pool; your ${usd(deposit)} is ${(share * 100).toFixed(share < 0.001 ? 4 : 2)}% of ${usd(row.tvl)} TVL, so ${usd(gross)} gross, x ${(row.odds * 100).toFixed(0)}% odds = ${usd(ev)} expected (${(apr * 100).toFixed(1)}% a year on top of base yield).`,
      `Cost: ${usd(gas)} gas and fees plus ${ASSUME.hours} h of your time at $${ASSUME.hourUsd}/h = ${usd(cost)}. It breaks even if the token launches at ${usd(breakeven)} or more. Main risk: ${RISKS[row.fam]}.`,
      verdict === 'farm'
        ? `Verdict FARM: expected ${usd(ev)} is ${(ev / cost).toFixed(1)}x the ${usd(cost)} it costs. Size it at most 5% of what you hold on ${ch.name}, and exit if TVL falls 30% in a week.`
        : verdict === 'watch'
          ? `Verdict WATCH: expected ${usd(ev)} only just covers the ${usd(cost)} cost. Enter with a smaller ticket only if a points programme is announced, which raises the odds.`
          : `Verdict SKIP for now: expected ${usd(ev)} is below the ${usd(cost)} cost, because ${usd(row.tvl)} of TVL dilutes a ${usd(deposit)} share. Re-check when a points programme or a token announcement appears.`,
    ];
    return { chain: ch, txs, gas, timeCost, cost, share, pool, gross, ev, apr, verdict, breakeven, steps };
  }

  /** How sure is each rank? Refit both models on 100 seeded resamples (peers and universe drawn with
   *  replacement), re-rank the board each time, and keep each row's 5th to 95th percentile rank. */
  function bootstrapRanks(peers, universe, rows, all, asOfMs, B = 100) {
    const rnd = mulberry32(20261114);
    const bySlug = new Map(all.map((p) => [p.slug, p]));
    const ranks = rows.map(() => []), slopes = [];
    for (let b = 0; b < B; b += 1) {
      const c = fitSizeCurve(peers.map(() => peers[Math.floor(rnd() * peers.length)]));
      const o = fitLaunchOdds(universe.map(() => universe[Math.floor(rnd() * universe.length)]), asOfMs, false);
      slopes.push(c.b);
      const v = rows.map((r) => 10 ** c.predict(Math.log10(r.tvl), r.fam) * o.odds(bySlug.get(r.slug)) * r.carry);
      v.map((x, i) => i).sort((i, j) => v[j] - v[i]).forEach((i, k) => ranks[i].push(k + 1));
    }
    rows.forEach((r, i) => { r.rankLo = Math.round(quantile(ranks[i], 0.05)); r.rankHi = Math.round(quantile(ranks[i], 0.95)); });
    return { B, slope: [quantile(slopes, 0.05), quantile(slopes, 0.95)] };
  }

  /** Size-curve terms, one at a time: a model term stays only if removing it raises both the leave-one-out
   *  and the walk-forward miss; a candidate joins (as a slope on the curve's residuals) only if it lowers both.
   *  A placebo, the length of the protocol's name, must fail. */
  function sizeTerms(peers) {
    const byDate = [...peers].sort((p, q) => ((p.listed || '') < (q.listed || '') ? -1 : (p.listed || '') > (q.listed || '') ? 1 : 0));
    const cut = Math.floor(byDate.length * 0.7);
    const miss = (fit) => {
      const loo = peers.map((q, i) => Math.abs(q.y - fit(peers.filter((_, j) => j !== i))(q)));
      const f = fit(byDate.slice(0, cut));
      return [10 ** median(loo), 10 ** median(byDate.slice(cut).map((q) => Math.abs(q.y - f(q))))];
    };
    const curveFit = (noTvl, fam) => (rest) => {
      const c = fitSizeCurve(noTvl ? rest.map((q) => ({ ...q, x: 0 })) : rest, fam ? 6 : Infinity);
      return (q) => c.predict(noTvl ? 0 : q.x, q.fam);
    };
    const withTerm = (z) => (rest) => {
      const base = curveFit(false, false)(rest), r = rest.map((q) => q.y - base(q)), zs = rest.map(z);
      const mz = zs.reduce((s, v) => s + v, 0) / zs.length, mr = r.reduce((s, v) => s + v, 0) / r.length;
      let szz = 0, szr = 0;
      zs.forEach((v, i) => { szz += (v - mz) ** 2; szr += (v - mz) * (r[i] - mr); });
      const c = szz ? szr / szz : 0;
      return (q) => base(q) + mr + c * (z(q) - mz);
    };
    const full = miss(curveFit(false, false));
    const better = (a, b) => a[0] < b[0] && a[1] < b[1];
    const without = miss(curveFit(true, false));
    const inModel = [{ term: 'log10 TVL (size)', miss: full, without, kept: better(full, without) }];
    const fam = miss(curveFit(false, true));
    const cands = [{ term: 'family offset (shrunk)', miss: fam, without: full, kept: better(fam, full) }, ...[['7-day TVL growth', (q) => q.g], ['years tracked', (q) => q.age], ['chain reach', (q) => Math.log2(1 + q.nChains)], ['placebo: name length', (q) => q.name.length]]
      .map(([t, z]) => { const w = miss(withTerm(z)); return { term: t, miss: w, without: full, kept: better(w, full) }; })];
    return [...inModel, ...cands];
  }

  /** 5-fold held-out AUC and Brier of a logit on the columns given. */
  function cvLogit(X, y) {
    const oof = new Array(X.length);
    for (let f = 0; f < 5; f += 1) {
      const tr = X.map((_, i) => i).filter((i) => i % 5 !== f);
      const wf = fitLogit(tr.map((i) => X[i]), tr.map((i) => y[i]));
      for (let i = f; i < X.length; i += 5) oof[i] = sigmoid(X[i].reduce((s, v, j) => s + v * wf[j], 0));
    }
    return { auc: auc(oof, y), brier: oof.reduce((s, p, i) => s + (p - y[i]) ** 2, 0) / y.length };
  }

  /** Odds terms, one at a time, by 5-fold held-out Brier score: a term stays only if it lowers Brier by at least
   *  BRIER_FLOOR (fold noise is about that size); same placebo. */
  const BRIER_FLOOR = 0.0005;
  function oddsTerms(universe, odds) {
    const X = universe.map((p) => odds.features(p)), y = universe.map((p) => (p.gecko_id !== null || p.symbol !== null ? 1 : 0));
    const full = cvLogit(X, y);
    const drop = [['log10 TVL', [1]], ['years tracked', [2]], ['7-day growth', [3]], ['family', [4, 5, 6, 7, 8, 9, 10, 11]]]
      .map(([t, cols]) => { const w = cvLogit(X.map((r) => r.filter((_, j) => !cols.includes(j))), y); return { term: t, cv: full, without: w, kept: w.brier - full.brier >= BRIER_FLOOR }; });
    const add = [['chain reach', (p) => Math.log2(1 + p.chains.length)], ['placebo: name length', (p) => p.name.length / 10]]
      .map(([t, z]) => { const w = cvLogit(X.map((r, i) => [...r, z(universe[i])]), y); return { term: t, cv: w, without: full, kept: full.brier - w.brier >= BRIER_FLOOR }; });
    return [...drop, ...add];
  }

  /** FNV-1a over slug:rank:value lines: main.ts prints it into board.json and data.js, the page recomputes it. */
  function checksum(rows) {
    let h = 0x811c9dc5;
    for (const ch of rows.map((r) => `${r.slug}:${r.rank}:${r.implied}\n`).join('')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return h.toString(16).padStart(8, '0');
  }

  /** The board's own audit, run on every load: each line is a rule the board must hold, checked live. */
  function selfCheck(model, snapshot) {
    const rows = model.rows, known = new Map(snapshot.protocols.map((p) => [p.slug, p])), slugs = new Set(rows.map((r) => r.slug));
    const steps = rows.flatMap((r) => r.plan.steps);
    const boxes = Object.values(model.counts).reduce((s, v) => s + v, 0);
    return [
      ['ranks', rows.every((r, i) => r.rank === i + 1), `ranks 1–${rows.length}, once each`],
      ['order', rows.every((r, i) => !i || r.implied <= rows[i - 1].implied) && new Set(rows.map((r) => r.implied)).size > 1, 'value never rises with rank'],
      ['watchlist', snapshot.watchlist.every((s) => slugs.has(s)), `watchlist ${snapshot.watchlist.filter((s) => slugs.has(s)).length}/${snapshot.watchlist.length} covered`],
      ['tokens', rows.every((r) => known.has(r.slug) && known.get(r.slug).gecko_id === null && known.get(r.slug).symbol === null), 'every row is a snapshot protocol that records no token'],
      ['steps', rows.every((r) => r.plan.steps.length >= 3 && r.plan.steps.length <= 12) && steps.every((s) => s.trim().length >= 20 && s.trim().length <= 600), `${steps.length} farm steps, 3–12 a row, 20–600 chars`],
      ['ledger', boxes === snapshot.protocols.length, `${boxes} of ${snapshot.protocols.length} protocols in exactly one box`],
    ];
  }

  /** Run the whole model over a snapshot: buckets, fits, tests and the ranked board. */
  function run(snapshot) {
    const asOfMs = Date.parse(`${snapshot.as_of}T00:00:00Z`);
    const watch = new Set(snapshot.watchlist);
    const floor = snapshot.floor_usd;
    const all = snapshot.protocols.map((p) => ({ ...p, bucket: classify(p, watch, floor), fam: family(p.category) }));
    const counts = {};
    for (const p of all) counts[p.bucket] = (counts[p.bucket] || 0) + 1;

    const oldestMs = Math.min(...all.filter((p) => p.listed_at).map((p) => Date.parse(`${p.listed_at}T00:00:00Z`)));
    const peers = all.filter((p) => p.bucket === 'priced' && p.mcap_usd > 0 && p.tvl_usd > 0)
      .map((p) => ({ slug: p.slug, name: p.name, fam: p.fam, listed: p.listed_at, age: ageYears(p, asOfMs) ?? (asOfMs - oldestMs) / (365.25 * DAY_MS), nChains: p.chains.length, x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd), g: Math.log10(1 + clamp((p.change_7d || 0) / 100, -0.9, 9)), tvl: p.tvl_usd, mcap: p.mcap_usd }));
    const curve = fitSizeCurve(peers);
    const curveTest = testSizeCurve(peers);
    for (const q of peers) q.fit = 10 ** curve.predict(q.x, q.fam);

    const universe = all.filter((p) => p.bucket !== 'derivative' && p.bucket !== 'parent');
    const odds = fitLaunchOdds(universe, asOfMs);

    const rows = all.filter((p) => p.bucket === 'watchlist' || p.bucket === 'early').map((p) => {
      const launchValue = 10 ** curve.predict(Math.log10(p.tvl_usd), p.fam);
      const o = odds.odds(p);
      const k = carry(p.change_7d);
      const age = ageYears(p, asOfMs);
      return {
        slug: p.slug, name: p.name, category: p.category, fam: p.fam, chains: p.chains, tvl: p.tvl_usd, change7d: p.change_7d,
        listed: p.listed_at, ageYears: age, watchlist: p.bucket === 'watchlist',
        launchValue, low: launchValue * 10 ** curveTest.band[0], high: launchValue * 10 ** curveTest.band[1],
        odds: o, peerShare: odds.peer(p), noTokenYears: odds.features(p)[2], carry: k, implied: Math.max(1, Math.round(launchValue * o * k)),
      };
    });
    rows.sort((r, s) => s.implied - r.implied || (r.slug < s.slug ? -1 : 1));
    rows.forEach((r, i) => {
      r.rank = i + 1;
      r.plan = farmPlan(r);
    });
    const boot = bootstrapRanks(peers, universe, rows, all, asOfMs);
    const terms = { size: sizeTerms(peers), odds: oddsTerms(universe, odds) };
    return { asOf: snapshot.as_of, source: snapshot.source, floor, total: all.length, counts, peers, curve, curveTest, odds, boot, terms, rows, sum: checksum(rows), assume: ASSUME, families: FAMILIES };
  }

  return { run, selfCheck, checksum, farmPlan, carry, classify, family, fitSizeCurve, testSizeCurve, fitLaunchOdds, huberLine, auc, usd, FAMILIES, ASSUME };
});
