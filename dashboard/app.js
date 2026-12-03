'use strict';
/* Pre-Token Ledger dashboard.
   The model, fitted by main.ts on the sealed snapshot and re-derived here:
     launch value  log10(launch) = a + b*log10(TVL) + c*log10(chains + 1)
                   peers = dated clean protocols whose token trades with a
                   recorded market cap. Growth was tested in launch value
                   and dropped: it worsened leave-one-out and walk-forward.
     token odds    logistic(size, 7-day growth, age with no token recorded)
                   over every clean protocol; growth and age each earn
                   their place in the 5-fold Brier score.
     implied       = launch value x token odds.
   integrityCheck() below recomputes every row's implied value from the
   printed coefficients and the row's own inputs, in the page, so the
   screenshots and the code cannot disagree silently. */
const META = window.RADAR.meta;
// Row layout: slug, name, category, tvl, change7d, ageDays, chains,
// primaryChain, watchlist, launch, odds, implied, verdict, net,
// netPerHour, breakeven, nearestPeers[[name, tvl, mcap] x3]
const ROWS = window.RADAR.rows.map((r, i) => ({
  rank: i + 1, slug: r[0], name: r[1], category: r[2], tvl: r[3],
  change7d: r[4], ageDays: r[5], chains: r[6], chain: r[7],
  watch: r[8] === 1, launch: r[9], odds: r[10], implied: r[11],
  verdict: r[12], net: r[13], netPerHour: r[14], breakeven: r[15],
  peers: r[16],
}));

function fmtUsd(v) {
  const abs = Math.abs(v);
  if (abs >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'k';
  return '$' + (Math.abs(v) < 10 ? v.toFixed(1) : Math.round(v));
}
function fmtAge(days) {
  if (days === null) return 'no date';
  if (days >= 730) return (days / 365).toFixed(1) + 'y';
  if (days >= 60) return Math.round(days / 30.4) + 'mo';
  return days + 'd';
}
function esc(text) {
  return String(text).replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Recompute launch, odds and implied from coefficients + row inputs.
function recompute(row) {
  const lc = META.launchCoef;
  const launch = Math.pow(10, lc[0] + lc[1] * Math.log10(row.tvl)
    + lc[2] * Math.log10(row.chains + 1));
  const oc = META.oddsCoef;
  const growth = Math.max(-30, Math.min(30, row.change7d || 0)) / 10;
  const age = row.ageDays === null ? 365 : row.ageDays;
  const z = oc[0] + oc[1] * (Math.log10(row.tvl) - 7.5) + oc[2] * growth
    + oc[3] * (Math.log10(age + 30) - 2.5);
  const odds = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  return { launch, odds, implied: launch * odds };
}
function integrityCheck() {
  let mismatches = 0;
  for (const row of ROWS) {
    const again = recompute(row);
    if (Math.abs(again.implied - row.implied) / row.implied > 0.02) mismatches++;
  }
  return mismatches;
}

function renderHeader() {
  document.getElementById('asof').innerHTML =
    'Snapshot <b>' + esc(META.asOf) + '</b><br>' + esc(META.source.split(',')[0])
    + ' · floor ' + fmtUsd(META.floor);
  const mismatches = integrityCheck();
  document.getElementById('integrity').innerHTML =
    '<span><b>' + META.total + '</b> protocols accounted for: <b>' + META.traded
    + '</b> token recorded + <b>' + META.board + '</b> on this board + <b>'
    + META.setAside + '</b> set aside (wrapped / staked / bridged / CEX)</span>'
    + '<span>Watchlist covered <b>' + META.watchCovered + '/' + META.watchlist + '</b></span>'
    + '<span>Every implied value re-derived in this page: <b>'
    + (mismatches === 0 ? ROWS.length + '/' + ROWS.length + ' match' : mismatches + ' mismatches') + '</b></span>'
    + '<span>Verdicts <b>' + META.farm + ' FARM · ' + META.thin + ' THIN · '
    + META.skip + ' SKIP</b></span>';
  const lc = META.launchCoef;
  document.getElementById('equation').innerHTML =
    '<div class="eq">implied = launch × odds &nbsp;·&nbsp; log<sub>10</sub>(launch) = '
    + lc[0].toFixed(2) + ' + ' + lc[1].toFixed(2) + '·log<sub>10</sub>(TVL) '
    + (lc[2] < 0 ? '− ' : '+ ') + Math.abs(lc[2]).toFixed(2)
    + '·log<sub>10</sub>(chains+1) &nbsp;·&nbsp; odds = logistic(size, 7d growth, age)</div>'
    + '<div class="note">Fitted on ' + META.peers + ' dated peers whose token already trades. '
    + 'Held-out miss: leave-one-out <b>×' + META.loo.toFixed(2) + '</b>, walk-forward <b>×'
    + META.walk.toFixed(2) + '</b> (flat TVL multiple ×' + META.flat.toFixed(2)
    + ', size alone ×' + META.looSizeOnly.toFixed(2) + '). Growth in launch value was dropped: '
    + 'it worsened both tests (×' + META.looGrowth.toFixed(2) + ' / ×' + META.walkGrowth.toFixed(2)
    + '); in odds it earns its place (Brier ' + META.brier.toFixed(3) + ' vs base '
    + META.brierBase.toFixed(3) + ', no-growth ' + META.brierNoGrowth.toFixed(3)
    + ', no-age ' + META.brierNoAge.toFixed(3) + ').</div>';
  document.getElementById('foot').textContent =
    'A protocol here records no token on DefiLlama; that is not proof it has none. '
    + 'Implied value is this board\u2019s claim if a token launched at the fitted peer value, '
    + 'weighted by the modelled odds — not a prediction that one will. Farm verdicts price a '
    + '$10,000, 90-day plan against a points pool worth 5% of implied value shared pro-rata '
    + 'against the third of TVL assumed actively farming, after gas, bridge, swap slippage '
    + 'and the 4% T-bill return forgone net of a 3% base yield. FARM means net of $250 or more.';
}

// Farm plan, same arithmetic as main.ts farmPlan().
const GAS_USD = { Ethereum: 6.5, Bitcoin: 4.0, Solana: 0.02, Base: 0.08,
  Arbitrum: 0.12, Optimism: 0.1, Polygon: 0.03, BSC: 0.15, Binance: 0.15,
  Avalanche: 0.25, Tron: 1.2, Sui: 0.05, Monad: 0.05, Ink: 0.05,
  Plume: 0.05, 'Plume Mainnet': 0.05 };
function farmSteps(row) {
  const deposit = 10000;
  const gas = GAS_USD[row.chain] !== undefined ? GAS_USD[row.chain] : 0.35;
  const bridge = row.chains > 1 ? 2.5 : 0;
  const swap = deposit * 0.001 * 2;
  const opportunity = deposit * 0.01 * (90 / 365); // 4% T-bill net of 3% base yield
  const money = (v) => '$' + v.toFixed(2);
  return [
    'Day 0, 20 min, $0.00, 0 tx: verify ' + row.name + ' records no token on DefiLlama and read its points rules before moving any funds.',
    'Day 0, 15 min, ' + money(bridge) + ', 1 tx: bridge ' + money(deposit) + ' of stablecoins to ' + row.chain + ', the protocol\u2019s primary chain in the snapshot.',
    'Day 0, 10 min, ' + money(swap / 2) + ', 1 tx: swap into the deposit asset ' + row.name + ' accepts, allowing 0.10% slippage on the ' + money(deposit) + ' leg.',
    'Day 0, 10 min, ' + money(gas) + ', 1 tx: approve and deposit ' + money(deposit) + ' into ' + row.name + '; screenshot the position and points balance.',
    'Day 1, 15 min, ' + money(gas) + ', 1 tx: stake or lock the receipt token if ' + row.name + ' pays points for it; otherwise leave the deposit liquid.',
    'Days 7-84, 10 min weekly, ' + money(gas * 2) + ', 2 tx: claim or compound any points weekly and top up only if TVL falls, keeping share pro-rata.',
    'Day 45, 20 min, $0.00, 0 tx: recheck the token record and TVL; exit early if a token launches without a points conversion.',
    'Day 90, 15 min, ' + money(gas * 2) + ', 2 tx: withdraw the deposit and unstake, then bridge back if the reward pays on another chain.',
    'Day 90, 15 min, ' + money(swap / 2 + gas) + ', 1 tx: sell any airdropped token into stablecoins and log net against the ' + money(opportunity) + ' net T-bill cost.',
  ];
}

const state = { search: '', verdict: '', category: '', watchOnly: false,
  sort: 'implied', selected: null };
function visibleRows() {
  let list = ROWS.filter((r) =>
    (!state.verdict || r.verdict === state.verdict)
    && (!state.category || r.category === state.category)
    && (!state.watchOnly || r.watch)
    && (!state.search || (r.name + ' ' + r.slug + ' ' + r.category)
      .toLowerCase().includes(state.search)));
  const key = { implied: 'implied', tvl: 'tvl', odds: 'odds', net: 'net',
    growth: 'change7d' }[state.sort];
  list = list.slice().sort((a, b) => (b[key] || -999) - (a[key] || -999));
  return list;
}
function renderBoard() {
  const list = visibleRows();
  document.getElementById('count').textContent =
    list.length + ' of ' + ROWS.length + ' protocols';
  document.getElementById('rows').innerHTML = list.map((r) => {
    const growth = r.change7d === null ? '—'
      : (r.change7d >= 0 ? '+' : '') + r.change7d.toFixed(1) + '%';
    const growthClass = r.change7d === null ? '' : r.change7d >= 0 ? 'pos' : 'neg';
    return '<tr data-slug="' + esc(r.slug) + '"'
      + (state.selected === r.slug ? ' class="selected"' : '') + '>'
      + '<td class="num rank">' + r.rank + '</td>'
      + '<td><span class="name">' + esc(r.name) + '</span>'
      + (r.watch ? '<span class="watch">watchlist</span>' : '')
      + '<span class="slug">' + esc(r.slug) + ' · ' + esc(r.chain)
      + (r.chains > 1 ? ' +' + (r.chains - 1) : '') + '</span></td>'
      + '<td>' + esc(r.category) + '</td>'
      + '<td class="num">' + fmtUsd(r.tvl) + '</td>'
      + '<td class="num ' + growthClass + '">' + growth + '</td>'
      + '<td class="num">' + fmtAge(r.ageDays) + '</td>'
      + '<td class="num">' + fmtUsd(r.launch) + '</td>'
      + '<td class="num">' + Math.round(r.odds * 100) + '%</td>'
      + '<td class="num implied">' + fmtUsd(r.implied) + '</td>'
      + '<td><span class="chip ' + r.verdict + '">' + r.verdict + '</span></td>'
      + '<td class="num">' + (r.netPerHour >= 0 ? '+' : '−')
      + fmtUsd(Math.abs(r.netPerHour)).slice(0) + '</td></tr>';
  }).join('');
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => selectRow(tr.dataset.slug, true));
  }
}
function selectRow(slug, scroll) {
  state.selected = slug;
  const row = ROWS.find((r) => r.slug === slug);
  const box = document.getElementById('detail');
  if (!row) { box.hidden = true; return; }
  const again = recompute(row);
  const gross = 0.05 * row.implied * (10000 / (row.tvl / 3 + 10000));
  box.innerHTML =
    '<h2>#' + row.rank + ' ' + esc(row.name)
    + (row.watch ? '<span class="watch">watchlist</span>' : '') + '</h2>'
    + '<p class="meta">' + esc(row.category) + ' · ' + esc(row.chain)
    + (row.chains > 1 ? ' and ' + (row.chains - 1) + ' more chains' : '')
    + ' · records no token · listed ' + fmtAge(row.ageDays) + ' ago</p>'
    + '<div class="grid"><div>'
    + '<h3>Value, term by term</h3>'
    + '<div class="kv"><span>TVL</span><b>' + fmtUsd(row.tvl) + '</b></div>'
    + '<div class="kv"><span>Launch value (size + chains curve)</span><b>'
    + fmtUsd(row.launch) + '</b></div>'
    + '<div class="kv"><span>Token odds (size, growth, age)</span><b>'
    + Math.round(row.odds * 100) + '%</b></div>'
    + '<div class="bar"><i style="width:' + Math.round(row.odds * 100) + '%"></i></div>'
    + '<div class="kv"><span>Implied value = launch × odds</span><b>'
    + fmtUsd(row.implied) + '</b></div>'
    + '<div class="kv"><span>Re-derived in this page</span><b>'
    + fmtUsd(again.implied) + '</b></div>'
    + '<h3 style="margin-top:16px">Nearest traded peers by TVL</h3>'
    + row.peers.map((p) => '<div class="kv"><span>' + esc(p[0])
      + ' · TVL ' + fmtUsd(p[1]) + '</span><b>mcap ' + fmtUsd(p[2])
      + ' (' + (p[2] / p[1]).toFixed(2) + '× TVL)</b></div>').join('')
    + '</div><div>'
    + '<h3>Farm plan — $10,000 for 90 days</h3>'
    + '<div class="kv"><span>Verdict</span><span class="chip ' + row.verdict
    + '">' + row.verdict + '</span></div>'
    + '<div class="kv"><span>Expected reward (5% pool, vs active TVL)</span><b>'
    + fmtUsd(gross) + '</b></div>'
    + '<div class="kv"><span>Net after gas, bridge, swap, T-bill</span><b>'
    + (row.net >= 0 ? '+' : '−') + fmtUsd(Math.abs(row.net)) + '</b></div>'
    + '<div class="kv"><span>Net per hour (3.5 h of work)</span><b>'
    + (row.netPerHour >= 0 ? '+' : '−') + fmtUsd(Math.abs(row.netPerHour))
    + '/hr</b></div>'
    + '<div class="kv"><span>Breakeven deposit (incl. time)</span><b>'
    + (row.breakeven > 0 ? fmtUsd(row.breakeven) : 'never at this TVL')
    + '</b></div>'
    + '<h3 style="margin-top:16px">Steps, costed</h3><ol class="steps">'
    + farmSteps(row).map((s) => '<li>' + esc(s) + '</li>').join('')
    + '</ol></div></div>';
  box.hidden = false;
  renderBoard();
  if (scroll) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function init() {
  renderHeader();
  const categories = [...new Set(ROWS.map((r) => r.category))].sort();
  const categorySelect = document.getElementById('category');
  for (const c of categories) {
    const option = document.createElement('option');
    option.value = c; option.textContent = c;
    categorySelect.appendChild(option);
  }
  const params = new URLSearchParams(location.search);
  if (params.get('verdict')) {
    state.verdict = params.get('verdict');
    document.getElementById('verdict').value = state.verdict;
  }
  if (params.get('category')) {
    state.category = params.get('category');
    categorySelect.value = state.category;
  }
  if (params.get('search')) {
    state.search = params.get('search').toLowerCase();
    document.getElementById('search').value = params.get('search');
  }
  if (params.get('watch') === '1') {
    state.watchOnly = true;
    document.getElementById('watchOnly').checked = true;
  }
  if (params.get('sort')) {
    state.sort = params.get('sort');
    document.getElementById('sort').value = state.sort;
  }
  document.getElementById('search').addEventListener('input', (e) => {
    state.search = e.target.value.trim().toLowerCase(); renderBoard();
  });
  document.getElementById('verdict').addEventListener('change', (e) => {
    state.verdict = e.target.value; renderBoard();
  });
  categorySelect.addEventListener('change', (e) => {
    state.category = e.target.value; renderBoard();
  });
  document.getElementById('watchOnly').addEventListener('change', (e) => {
    state.watchOnly = e.target.checked; renderBoard();
  });
  document.getElementById('sort').addEventListener('change', (e) => {
    state.sort = e.target.value; renderBoard();
  });
  renderBoard();
  if (params.get('detail')) selectRow(params.get('detail'), false);
}
init();
