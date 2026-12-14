/* Firstlight · app.js — draws the board, the filters, the detail view and the model card.
 * Every figure comes from Firstlight.run (model.js) over window.SNAPSHOT (../data.js), the same
 * call main.ts makes to write board.json, so the page and the board cannot disagree. */
(function () {
  'use strict';
  const F = window.Firstlight;
  const M = F.run(window.SNAPSHOT);
  const usd = F.usd;
  const BY_SLUG = new Map(window.SNAPSHOT.protocols.map((p) => [p.slug, p]));
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;
  const yrs = (a) => (a < 1 ? `${Math.round(a * 12)} mo` : `${a.toFixed(1)} y`);
  const chg = (v) => (v === null ? '<span class="psub">n/a</span>' : `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : ''}${v.toFixed(1)}%</span>`);

  // State starts from the address, so any view (a filter, a protocol) is a link you can share.
  const qs = new URLSearchParams(location.search);
  const S = {
    tab: qs.get('tab') || 'board', q: qs.get('q') || '', fam: qs.get('fam') || 'all', chain: qs.get('chain') || 'all',
    tier: qs.get('tier') || 'all', verdict: qs.get('verdict') || 'all', minTvl: Number(qs.get('min') || 0),
    sort: qs.get('sort') || 'rank', dir: Number(qs.get('dir') || 1), slug: qs.get('slug'), deposit: Number(qs.get('deposit') || F.ASSUME.deposit),
  };
  const topRow = M.rows[0].implied;

  /* ---------- header and the 758-protocol ledger ---------- */
  function renderMeta() {
    $('meta').innerHTML = `Snapshot <b>${esc(M.asOf)}</b> · DefiLlama /protocols · <b>${M.total}</b> protocols ≥ $5M TVL · watchlist floor <b>${usd(M.floor)}</b>`;
  }
  function renderLedger() {
    const c = M.counts;
    const parts = [
      ['priced', 'var(--teal)', `${c.priced} token trades, priced`, 'record a token with a market cap: they fit the size curve'],
      ['traded', '#2f7f75', `${c.traded} token, no mcap`, 'record a token but no market cap: set aside'],
      ['derivative', '#56607a', `${c.derivative} rule set-asides`, 'bridge, liquid staking, CEX, wrapped/staked or versioned names'],
      ['parent', '#7c6a9e', `${c.parent} parent`, 'over the floor, no token, kept off the watchlist by a DefiLlama parent'],
      ['watchlist', 'var(--dawn)', `${c.watchlist} watchlist`, 'the house list: all ranked'],
      ['early', 'var(--dawn2)', `${c.early} early`, 'below the floor, no token, no set-aside: ranked too'],
    ];
    $('ledger').innerHTML = `<h2>All ${M.total}</h2><div class="bar">${parts.map(([k, col, label]) => `<div style="flex:${c[k]};background:${col}" title="${esc(label)}">${esc(label)}</div>`).join('')}</div>
      <div class="legend">${parts.map(([k, col, label, why]) => `<span><i style="background:${col}"></i>${esc(why)}</span>`).join('')}<span><b style="color:var(--ink)">${M.rows.length} ranked</b> = ${c.watchlist} watchlist + ${c.early} early</span></div>
      <h2>Audit</h2><div class="audit">${F.selfCheck(M, window.SNAPSHOT).map(([k, ok, text]) => `<span class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${esc(text)}</span>`).join('')}<span class="psub">selfCheck, run live on this page's board, the one main.ts writes</span></div>`;
  }

  /* ---------- filters ---------- */
  const chainCounts = {};
  for (const r of M.rows) for (const ch of r.chains) chainCounts[ch] = (chainCounts[ch] || 0) + 1;
  const CHAIN_LIST = Object.keys(chainCounts).sort((a, b) => chainCounts[b] - chainCounts[a] || (a < b ? -1 : 1)).slice(0, 24);
  function seg(key, opts) {
    return `<span class="seg">${opts.map(([v, l]) => `<button data-k="${key}" data-v="${v}" class="${String(S[key]) === v ? 'on' : ''}">${l}</button>`).join('')}</span>`;
  }
  function renderFilters() {
    const fams = Object.entries(F.FAMILIES).map(([k, f]) => `<option value="${k}" ${S.fam === k ? 'selected' : ''}>${f.label}</option>`).join('');
    const chains = CHAIN_LIST.map((c) => `<option ${S.chain === c ? 'selected' : ''}>${esc(c)}</option>`).join('');
    $('filters').innerHTML = `<input id="q" placeholder="Search protocol or category" value="${esc(S.q)}">
      <select id="fam"><option value="all">All families</option>${fams}</select>
      <select id="chain"><option value="all">All chains</option>${chains}</select>
      ${seg('tier', [['all', 'All'], ['watch', 'Watchlist'], ['early', 'Early']])}
      ${seg('verdict', [['all', 'Any plan'], ['farm', 'Farm'], ['watch', 'Watch'], ['skip', 'Skip']])}
      <select id="min"><option value="0">Any TVL</option>${[5e6, 1e7, 2.5e7, 5e7, 1e8].map((v) => `<option value="${v}" ${S.minTvl === v ? 'selected' : ''}>TVL ≥ ${usd(v)}</option>`).join('')}</select>
      <span class="count" id="count"></span>`;
    $('q').oninput = (e) => { S.q = e.target.value; renderBoard(); };
    for (const id of ['fam', 'chain', 'min']) $(id).onchange = (e) => { S[id === 'min' ? 'minTvl' : id] = id === 'min' ? Number(e.target.value) : e.target.value; renderBoard(); };
    for (const b of $('filters').querySelectorAll('.seg button')) b.onclick = () => { S[b.dataset.k] = b.dataset.v; renderFilters(); renderBoard(); };
  }

  function visibleRows() {
    const q = S.q.trim().toLowerCase();
    const rows = M.rows.filter((r) => (S.fam === 'all' || r.fam === S.fam)
      && (S.chain === 'all' || r.chains.includes(S.chain))
      && (S.tier === 'all' || (S.tier === 'watch') === r.watchlist)
      && (S.verdict === 'all' || r.plan.verdict === S.verdict)
      && r.tvl >= S.minTvl
      && (!q || r.name.toLowerCase().includes(q) || String(r.category).toLowerCase().includes(q)));
    const key = COLS.find((c) => c.k === S.sort) || COLS[0];
    return rows.sort((a, b) => (key.v(a) - key.v(b)) * S.dir || a.rank - b.rank);
  }

  /* ---------- the board ---------- */
  const COLS = [
    { k: 'rank', t: '#', v: (r) => r.rank, num: true },
    { k: 'name', t: 'Protocol', v: (r) => r.rank },
    { k: 'tvl', t: 'TVL', v: (r) => -r.tvl, num: true },
    { k: 'change', t: '7d', v: (r) => -(r.change7d ?? -1e9), num: true, x: true },
    { k: 'age', t: 'No token', v: (r) => -r.noTokenYears, num: true, x: true },
    { k: 'launch', t: 'Launch value', v: (r) => -r.launchValue, num: true, x: true },
    { k: 'odds', t: '12-mo odds', v: (r) => -r.odds, num: true, x: true },
    { k: 'implied', t: 'Implied value ▾', v: (r) => -r.implied, num: true },
    { k: 'farm', t: 'Farm $/10k', v: (r) => -r.plan.ev, num: true },
  ];
  function renderBoard() {
    const rows = visibleRows();
    const sum = rows.reduce((s, r) => s + r.implied, 0);
    const active = [S.fam !== 'all' && F.FAMILIES[S.fam].label, S.chain !== 'all' && S.chain, S.tier !== 'all' && (S.tier === 'watch' ? 'watchlist' : 'early'), S.verdict !== 'all' && `plan: ${S.verdict}`, S.minTvl && `TVL ≥ ${usd(S.minTvl)}`, S.q && `“${S.q}”`].filter(Boolean);
    $('count').innerHTML = `${active.map((a) => `<span class="chip">${esc(a)}</span>`).join(' ')} <b>${rows.length}</b> of ${M.rows.length} rows · implied value <b>${usd(sum)}</b>`;
    const head = `<thead><tr>${COLS.map((c) => `<th data-k="${c.k}" class="${c.num ? 'num' : ''} ${c.x ? 'col-x' : ''} ${S.sort === c.k ? 'sorted' : ''}">${c.t}</th>`).join('')}</tr></thead>`;
    const body = rows.map((r) => `<tr class="row ${S.slug === r.slug ? 'sel' : ''}" data-s="${esc(r.slug)}">
      <td class="rk num">${r.rank}<div class="psub" title="90% bootstrap rank range">${r.rankLo}–${r.rankHi}</div></td>
      <td><div class="pname">${esc(r.name)}${r.watchlist ? '<em>WATCH</em>' : ''}</div><div class="psub">${esc(r.category ?? 'uncategorised')} · ${esc(r.chains.slice(0, 2).join(', '))}${r.chains.length > 2 ? ` +${r.chains.length - 2}` : ''}</div></td>
      <td class="num">${usd(r.tvl)}</td><td class="num col-x">${chg(r.change7d)}</td><td class="num col-x" ${r.listed ? '' : 'title="tracked before the earliest listed_at: a floor"'}>${r.listed ? '' : '≥'}${yrs(r.noTokenYears)}</td>
      <td class="num col-x">${usd(r.launchValue)}</td>
      <td class="num col-x"><span class="odds"><i style="width:${pct(r.odds)}"></i></span>${pct(r.odds)}</td>
      <td class="num"><div class="iv"><span class="b" style="width:${Math.max(3, Math.round((S.slug ? 30 : 44) * Math.sqrt(r.implied / topRow)))}px"></span><b>${usd(r.implied)}</b></div></td>
      <td class="num"><span class="pill ${r.plan.verdict}">${r.plan.verdict}</span> ${usd(r.plan.ev)}</td></tr>`).join('');
    $('board').innerHTML = head + `<tbody>${body}</tbody>`;
    for (const th of $('board').querySelectorAll('th')) th.onclick = () => { S.dir = S.sort === th.dataset.k ? -S.dir : 1; S.sort = th.dataset.k; renderBoard(); };
    for (const tr of $('board').querySelectorAll('tr.row')) tr.onclick = () => { S.slug = tr.dataset.s; renderSide(); renderBoard(); };
    const sel = $('board').querySelector('tr.sel');
    if (sel) sel.scrollIntoView({ block: 'center' });
  }

  /* ---------- the model card: formula, held-out tests, the size curve ---------- */
  const AXIS = { 6: '$1M', 7: '$10M', 8: '$100M', 9: '$1B', 10: '$10B' };
  function scatter(sel) {
    const W = 468, H = 210, x0 = 6.6, x1 = 10.6, y0 = 5.4, y1 = 11;
    const X = (v) => 30 + ((v - x0) / (x1 - x0)) * (W - 40), Y = (v) => H - 22 - ((v - y0) / (y1 - y0)) * (H - 34);
    const ticks = [7, 8, 9, 10].map((t) => `<line x1="${X(t)}" x2="${X(t)}" y1="8" y2="${H - 22}" stroke="#1f2940"/><text x="${X(t)}" y="${H - 8}" text-anchor="middle">${AXIS[t]}</text>`).join('')
      + [6, 7, 8, 9, 10].map((t) => `<line x1="30" x2="${W - 10}" y1="${Y(t)}" y2="${Y(t)}" stroke="#1f2940"/><text x="26" y="${Y(t) + 3}" text-anchor="end">${AXIS[t]}</text>`).join('');
    const line = `<line x1="${X(x0)}" y1="${Y(M.curve.a + M.curve.b * x0)}" x2="${X(x1)}" y2="${Y(M.curve.a + M.curve.b * x1)}" stroke="var(--teal)" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    const peers = M.peers.map((q) => `<circle cx="${X(q.x).toFixed(1)}" cy="${Y(q.y).toFixed(1)}" r="2.6" fill="var(--teal)" opacity=".55"><title>${esc(q.name)}: TVL ${usd(q.tvl)}, mcap ${usd(q.mcap)}</title></circle>`).join('');
    const rows = M.rows.map((r) => {
      const x = Math.log10(r.tvl), y = Math.log10(r.launchValue), on = sel && sel.slug === r.slug;
      return `<rect x="${(X(x) - (on ? 5 : 2.5)).toFixed(1)}" y="${(Y(y) - (on ? 5 : 2.5)).toFixed(1)}" width="${on ? 10 : 5}" height="${on ? 10 : 5}" transform="rotate(45 ${X(x).toFixed(1)} ${Y(y).toFixed(1)})" fill="${on ? 'var(--dawn2)' : 'var(--dawn)'}" opacity="${on ? 1 : 0.7}"/>`;
    }).join('');
    return `<svg class="fit" viewBox="0 0 ${W} ${H}" role="img" aria-label="Market cap against TVL">${ticks}${line}${peers}${rows}
      <text x="${W - 12}" y="${H - 26}" text-anchor="end">TVL →</text><text x="34" y="14">market cap / launch value ↑</text></svg>`;
  }
  function modelCard() {
    const t = M.curveTest, o = M.odds;
    return `<div class="card"><h3>Value model <span>firstlight-1, computed in this page</span></h3>
      <div class="formula"><b>implied value</b><span class="x">=</span>launch value<span class="x">×</span>12-month odds<span class="x">×</span>carry</div>
      ${scatter(null)}
      <p class="note"><span style="color:var(--teal)">●</span> ${t.n} protocols whose token trades (market cap on TVL), fitted by <b>fitSizeCurve</b>: a Huber line, slope ${M.curve.b.toFixed(2)}, plus a shrunk offset per family. <span style="color:var(--dawn)">◆</span> each ranked protocol at its launch value on that curve.</p>
      <div class="tests">
        <div class="test"><b>×${t.missCurve.toFixed(2)}</b><span>leave-one-out median miss; a flat median multiple misses by ×${t.missFlat.toFixed(2)}</span></div>
        <div class="test"><b>×${t.missWalk.toFixed(2)}</b><span>walk-forward: fit on peers listed before ${esc(t.walkCut)}, scored on the ${t.walkN} after</span></div>
        <div class="test"><b>×${t.missPlacebo.toFixed(2)}</b><span>placebo: TVL shuffled across peers, the curve loses its edge</span></div>
        <div class="test"><b>${o.cvAuc.toFixed(2)} AUC</b><span>peer odds, 5-fold held out on ${o.n}; Brier ${o.brier.toFixed(3)} vs ${o.brierBase.toFixed(3)}</span></div>
      </div>
      <p class="note">Slope ${M.curve.b.toFixed(2)} (90% bootstrap ${M.boot.slope[0].toFixed(2)}–${M.boot.slope[1].toFixed(2)}): a protocol ten times larger is worth about ${(10 ** M.curve.b).toFixed(1)}× more. 7-day change vs curve residual r = ${t.growthR.toFixed(2)}: no pricing power, so it moves TVL only. Every rank carries its 90% range from <b>bootstrapRanks</b>, ${M.boot.B} refits of both models.</p></div>
      <div class="card"><h3>How each term is set <span>from the snapshot's own fields</span></h3>
      <p class="note" style="margin:0"><b style="color:var(--ink)">Launch value</b>: what the token would trade at if valued like traded peers of its TVL and family (tvl_usd, category → mcap_usd).<br>
      <b style="color:var(--ink)">12-month odds</b>: <b>fitLaunchOdds</b> fits “records a token” on log TVL, years since listed_at, chain reach and family over ${o.n} protocols. Read along years it is a launch curve F(age); a protocol that has gone <i>a</i> years with no token launches within 12 months with odds (F(a+1) − F(a)) / (1 − F(a)).<br>
      <b style="color:var(--ink)">Carry</b>: change_7d compounded two more weeks, capped. Farm math in <b>farmPlan</b>: ${pct(F.ASSUME.airdropShare)} of launch value to users, pro rata to TVL, ${F.ASSUME.holdDays}-day hold, time at $${F.ASSUME.hourUsd}/h.<br>
      DefiLlama's record is not proof: a ranked protocol <i>records</i> no token; it may still have one.</p></div>`;
  }

  /* ---------- the detail view ---------- */
  function sizeTable(r) {
    const rows = [1000, 10000, 50000, 100000].map((d) => [d, F.farmPlan(r, d)]);
    return `<table class="sens"><thead><tr><th>Deposit</th><th class="num">Share of TVL</th><th class="num">Expected</th><th class="num">Cost</th><th class="num">Net</th><th class="num">Plan</th></tr></thead><tbody>${rows.map(([d, p]) => `<tr><td>${usd(d)}</td><td class="num">${(p.share * 100).toFixed(3)}%</td><td class="num">${usd(p.ev)}</td><td class="num">${usd(p.cost)}</td><td class="num ${p.ev >= p.cost ? 'up' : 'down'}">${usd(p.ev - p.cost)}</td><td class="num"><span class="pill ${p.verdict}">${p.verdict}</span></td></tr>`).join('')}</tbody></table>`;
  }
  function detail(r) {
    const p = BY_SLUG.get(r.slug);
    const plan = F.farmPlan(r, S.deposit);
    const feats = M.odds.features(p);
    const drivers = M.odds.terms.map((t, j) => [t, M.odds.w[j] * feats[j]]).filter(([t, v], j) => j > 0 && Math.abs(v) > 0.005);
    const maxD = Math.max(...drivers.map(([, v]) => Math.abs(v)), 0.5);
    const scale = Math.log10(r.high) + 0.05;
    const bar = (v, col) => `<div class="track"><i style="left:0;width:${Math.max(1, (Math.log10(Math.max(v, 1)) / scale) * 100).toFixed(1)}%;background:${col}"></i></div>`;
    const peers = M.peers.filter((q) => q.fam === r.fam).map((q) => [Math.abs(q.x - Math.log10(r.tvl)), q]).sort((a, b) => a[0] - b[0]).slice(0, 4).map(([, q]) => q);
    return `<div class="dgrid"><div><div class="card">
      <div class="dh"><div><div class="big">${esc(r.name)}</div><div class="psub">${esc(r.category ?? 'uncategorised')} · ${esc(F.FAMILIES[r.fam].label)} · ${esc(r.chains.join(', '))}</div>
      <div class="psub">Records no token on DefiLlama · ${r.listed ? `tracked since ${esc(r.listed)} (${yrs(r.noTokenYears)} with no token)` : `tracked before ${esc(M.odds.oldest)}, so at least ${yrs(r.noTokenYears)} with no token`} · ${r.watchlist ? '<span style="color:var(--dawn)">on the watchlist</span>' : 'below the floor: early'}</div></div>
      <div class="rank"><b>#${r.rank}</b>${r.rankLo}–${r.rankHi} in 90% of refits</div><button class="close" id="close" title="Back to the model">✕</button></div>
      <div class="facts"><div><b>${usd(r.tvl)}</b><span>TVL</span></div><div><b>${chg(r.change7d)}</b><span>7-day change</span></div><div><b>${pct(r.odds)}</b><span>12-month odds</span></div><div><b style="color:var(--dawn)">${usd(r.implied)}</b><span>implied value</span></div></div></div>
      <div class="card"><h3>How the value is built <span>log scale</span></h3><div class="wf">
        <span class="lab">TVL</span>${bar(r.tvl, '#3a4866')}<span class="val">${usd(r.tvl)}</span>
        <span class="lab">Launch value</span>${bar(r.launchValue, 'var(--teal)')}<span class="val">${usd(r.launchValue)}</span>
        <span class="lab">80% band</span><div class="track"><i style="left:${((Math.log10(r.low) / scale) * 100).toFixed(1)}%;width:${(((Math.log10(r.high) - Math.log10(r.low)) / scale) * 100).toFixed(1)}%;background:#24524c"></i></div><span class="val">${usd(r.low)}–${usd(r.high)}</span>
        <span class="lab">× 12-mo odds ${pct(r.odds)}</span>${bar(r.launchValue * r.odds, 'var(--violet)')}<span class="val">${usd(r.launchValue * r.odds)}</span>
        <span class="lab">× carry ${r.carry.toFixed(2)}</span>${bar(r.implied, 'var(--dawn)')}<span class="val"><b>${usd(r.implied)}</b></span>
      </div>
      <p class="note">Peers of its family trade at ${usd(10 ** (M.curve.predict(Math.log10(r.tvl), r.fam) - Math.log10(r.tvl)) * 1e6).replace('$', '$')} of market cap per $1M of TVL at this size. Nearest traded peers: ${peers.map((q) => `${esc(q.name)} ${usd(q.mcap)} on ${usd(q.tvl)}`).join(' · ') || 'none in its family'}.</p>
      <h3 style="margin-top:10px">What moves its odds <span>logit terms vs. a blank protocol</span></h3><p class="note" style="margin:0 0 6px">${pct(r.peerShare)} of look-alike protocols carry a token; having gone ${r.listed ? '' : 'at least '}${yrs(r.noTokenYears)} without one, its odds of a launch in the next 12 months are ${pct(r.odds)}.</p><div class="drivers">${drivers.map(([t, v]) => `<span class="psub">${esc(t)}</span><div class="zero"><i style="${v >= 0 ? 'left:50%' : `right:50%`};width:${((Math.abs(v) / maxD) * 50).toFixed(1)}%;background:${v >= 0 ? 'var(--teal)' : 'var(--rose)'}"></i></div><span class="num">${v >= 0 ? '+' : ''}${v.toFixed(2)}</span>`).join('')}</div></div>
      <div class="card"><h3>Where it sits on the size curve <span>◆ this protocol</span></h3>${scatter(r)}</div></div><div><div class="card"><h3>Farm plan <span class="pill ${plan.verdict}">${plan.verdict}</span></h3>
      <div class="slider">Deposit <input id="dep" type="range" min="1000" max="100000" step="1000" value="${S.deposit}"><b style="color:var(--ink)">${usd(S.deposit)}</b></div>
      <div class="costs"><div><b>${usd(plan.gas)}</b>gas + fees</div><div><b>${F.ASSUME.hours} h</b>your time</div><div><b>${F.ASSUME.holdDays} d</b>hold</div><div><b>${usd(plan.ev)}</b>expected</div><div><b>${pct(plan.apr, 1)}</b>a year extra</div></div>
      <ol class="steps">${plan.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>
      <div class="card"><h3>Does size change the answer? <span>same model, other deposits</span></h3>${sizeTable(r)}</div></div></div>`;
  }

  function renderSide() {
    const r = S.slug && M.rows.find((x) => x.slug === S.slug);
    $('side').innerHTML = r ? detail(r) : modelCard();
    document.body.classList.toggle('detail', Boolean(r));
    if (r) {
      $('close').onclick = () => { S.slug = null; renderBoard(); renderSide(); };
      $('dep').oninput = (e) => { S.deposit = Number(e.target.value); renderSide(); };
    }
  }

  /* ---------- traded peers: the set the board keeps apart ---------- */
  function renderPeers() {
    const rows = [...M.peers].sort((a, b) => b.mcap - a.mcap);
    $('filters').innerHTML = `<span class="count"><b>${rows.length}</b> protocols whose token trades: they price the curve and are never ranked</span>`;
    $('board').innerHTML = `<thead><tr><th>Protocol</th><th>Family</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Curve</th><th class="num">Mcap / TVL</th></tr></thead><tbody>${rows.map((q) => `<tr><td class="pname">${esc(q.name)}</td><td class="psub">${esc(F.FAMILIES[q.fam].label)}</td><td class="num">${usd(q.tvl)}</td><td class="num">${usd(q.mcap)}</td><td class="num">${usd(q.fit)}</td><td class="num">${(q.mcap / q.tvl).toFixed(2)}×</td></tr>`).join('')}</tbody>`;
  }

  function renderTab() {
    for (const b of $('tabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === S.tab);
    renderSide();
    if (S.tab === 'peers') renderPeers(); else { renderFilters(); renderBoard(); }
  }
  for (const b of $('tabs').querySelectorAll('button')) b.onclick = () => { S.tab = b.dataset.tab; renderTab(); };

  renderMeta();
  renderLedger();
  renderTab();
  document.body.dataset.ready = '1';
})();
