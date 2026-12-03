// Pre-Token Ledger — token launch radar (make.fun token-radar-01).
// Reads the sealed DefiLlama snapshot, fits two models on the snapshot's own
// record, and writes board.json + dashboard data + dossier.json.
//
// Value model, in two fitted parts (every term kept or dropped on two
// held-out tests, leave-one-out and walk-forward by listed date):
//   launch value  log10(launch) = a + b*log10(TVL) + c*log10(chains + 1)
//                 fitted on dated, clean peers whose token already trades
//                 with a recorded market cap. A 7-day-growth term was tested
//                 and dropped: it worsened both held-out tests.
//   token odds    logistic(size, 7-day growth, age with no token recorded)
//                 fitted on every clean protocol, token recorded or not.
//   implied value = launch value x token odds.
// Farm verdicts price a $10,000, 90-day plan: expected share of a points pool
// worth 5% of implied value, pro-rata to TVL, minus gas, swap, bridge and the
// T-bill opportunity cost. Nothing is hardcoded per protocol name.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function argValue(flag: string): string | null {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}
const inputPath = argValue('--input') || process.env.MAKEFUN_INPUT || '/input/snapshot.json';
const outputDir = argValue('--output') || process.env.MAKEFUN_OUTPUT_DIR || (existsSync('/output') ? '/output' : join(here, 'out'));

const snap = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
const asOf = Date.parse(snap.as_of + 'T00:00:00Z');
const watchlist = new Set(snap.watchlist);

// --- lanes: every protocol in exactly one lane -----------------------------
// Set aside = the watchlist rule's exclusions, applied at any TVL: wrapped,
// staked or bridged products of a token that already trades, CEX balances,
// and version-suffixed duplicates. Traded = a token is recorded. The rest
// record no token and are the board.
const SET_ASIDE_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
function setAsideReason(p: Protocol): string | null {
  if (p.category && SET_ASIDE_CATEGORIES.has(p.category)) return 'category: ' + p.category;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'wrapped/staked name';
  if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name)) return 'version suffix';
  return null;
}
function recordsToken(p: Protocol): boolean {
  return Boolean(p.gecko_id || p.symbol);
}
function ageDays(p: Protocol): number | null {
  if (!p.listed_at) return null;
  const listed = Date.parse(p.listed_at + 'T00:00:00Z');
  return Math.max(0, Math.round((asOf - listed) / 86400000));
}
function growth(p: Protocol): number {
  const g = p.change_7d === null ? 0 : p.change_7d;
  return Math.max(-30, Math.min(30, g)) / 10;
}

// --- small linear algebra ---------------------------------------------------
function solve(matrix: number[][], vector: number[]): number[] {
  const n = vector.length;
  const m = matrix.map((row, i) => row.concat([vector[i]]));
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    const tmp = m[c]; m[c] = m[piv]; m[piv] = tmp;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let j = c; j <= n; j++) m[r][j] -= f * m[c][j];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}
function ols(rows: number[][], y: number[]): number[] {
  const n = rows[0].length;
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < n; i++) {
    a.push([]);
    for (let j = 0; j < n; j++) a[i].push(rows.reduce((s, r) => s + r[i] * r[j], 0));
    b.push(rows.reduce((s, r, k) => s + r[i] * y[k], 0));
  }
  return solve(a, b);
}
function dot(w: number[], x: number[]): number {
  return w.reduce((s, v, i) => s + v * x[i], 0);
}
function median(values: number[]): number {
  const sorted = values.slice().sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// --- launch-value model -----------------------------------------------------
// Peers: clean protocols (not set aside) whose token trades with a recorded
// market cap and a listed date, so both held-out tests can run on them.
const peers = snap.protocols.filter(
  (p) => !setAsideReason(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.listed_at,
);
function launchFeatures(p: Protocol): number[] {
  return [1, Math.log10(p.tvl_usd), Math.log10(p.chains.length + 1)];
}
function launchFeaturesWithGrowth(p: Protocol): number[] {
  return [1, Math.log10(p.tvl_usd), growth(p), Math.log10(p.chains.length + 1)];
}
function peerTarget(p: Protocol): number {
  return Math.log10(p.mcap_usd as number);
}
function looFactor(featureFn: (p: Protocol) => number[]): number {
  const errors: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const w = ols(train.map(featureFn), train.map(peerTarget));
    errors.push(Math.abs(dot(w, featureFn(peers[i])) - peerTarget(peers[i])));
  }
  return Math.pow(10, median(errors));
}
function walkFactor(featureFn: (p: Protocol) => number[]): number {
  const train = peers.filter((p) => (p.listed_at as string) <= '2023-12-31');
  const test = peers.filter((p) => (p.listed_at as string) > '2023-12-31');
  const w = ols(train.map(featureFn), train.map(peerTarget));
  return Math.pow(10, median(test.map((p) => Math.abs(dot(w, featureFn(p)) - peerTarget(p)))));
}
function flatFactor(): number {
  const errors: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const ratio = median(train.map((p) => (p.mcap_usd as number) / p.tvl_usd));
    errors.push(Math.abs(Math.log10(ratio * peers[i].tvl_usd) - peerTarget(peers[i])));
  }
  return Math.pow(10, median(errors));
}
const launchCoef = ols(peers.map(launchFeatures), peers.map(peerTarget));
function launchValue(p: Protocol): number {
  return Math.pow(10, dot(launchCoef, launchFeatures(p)));
}

// --- token-odds model -------------------------------------------------------
// Universe: every clean protocol. Label: a token is recorded today. Terms:
// size, 7-day growth, and how long it has run with no token recorded.
const cleanUniverse = snap.protocols.filter((p) => !setAsideReason(p));
function oddsFeatures(p: Protocol): number[] {
  const age = ageDays(p);
  return [
    1,
    Math.log10(p.tvl_usd) - 7.5,
    growth(p),
    Math.log10((age === null ? 365 : age) + 30) - 2.5,
  ];
}
function fitLogistic(rows: Protocol[], featureFn: (p: Protocol) => number[]): number[] {
  const x = rows.map(featureFn);
  const y = rows.map((p) => (recordsToken(p) ? 1 : 0));
  let w = new Array(x[0].length).fill(0);
  for (let iter = 0; iter < 100; iter++) {
    const grad = new Array(w.length).fill(0);
    const hess: number[][] = w.map(() => new Array(w.length).fill(0));
    for (let k = 0; k < x.length; k++) {
      const z = Math.max(-30, Math.min(30, dot(w, x[k])));
      const prob = 1 / (1 + Math.exp(-z));
      for (let i = 0; i < w.length; i++) {
        grad[i] += (prob - y[k]) * x[k][i];
        for (let j = 0; j < w.length; j++) hess[i][j] += prob * (1 - prob) * x[k][i] * x[k][j];
      }
    }
    for (let i = 1; i < w.length; i++) { grad[i] += w[i]; hess[i][i] += 1; }
    const step = solve(hess, grad);
    w = w.map((v, i) => v - step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  return w;
}
function oddsBrier(featureFn: ((p: Protocol) => number[]) | null): number {
  const ordered = cleanUniverse.slice().sort((a, b) => (a.slug < b.slug ? -1 : 1));
  let total = 0;
  for (let fold = 0; fold < 5; fold++) {
    const test = ordered.filter((_, i) => i % 5 === fold);
    const train = ordered.filter((_, i) => i % 5 !== fold);
    let predict: (p: Protocol) => number;
    if (featureFn === null) {
      const base = train.filter(recordsToken).length / train.length;
      predict = () => base;
    } else {
      const w = fitLogistic(train, featureFn);
      predict = (p) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, dot(w, featureFn(p))))));
    }
    for (const p of test) total += Math.pow(predict(p) - (recordsToken(p) ? 1 : 0), 2);
  }
  return total / ordered.length;
}
const oddsCoef = fitLogistic(cleanUniverse, oddsFeatures);
function tokenOdds(p: Protocol): number {
  const z = Math.max(-30, Math.min(30, dot(oddsCoef, oddsFeatures(p))));
  return 1 / (1 + Math.exp(-z));
}

// --- farm economics ---------------------------------------------------------
// Standard plan: $10,000 for 90 days. Expected reward = a points pool worth
// 5% of implied value shared pro-rata against the third of TVL assumed to be
// actively farming. Costs: per-transaction gas on the primary chain, one
// bridge, 0.10% swap slippage each way, and the 4% T-bill return forgone
// net of a 3% base deposit yield. Verdicts: FARM net >= $250 (2.5% a
// season), THIN net > $0, else SKIP.
const DEPOSIT = 10000;
const DAYS = 90;
const POOL_SHARE = 0.05;
const TBILL = 0.04;
const BASE_YIELD = 0.03;
const ACTIVE_TVL_SHARE = 1 / 3;
const GAS_USD: Record<string, number> = {
  Ethereum: 6.5, Bitcoin: 4.0, Solana: 0.02, Base: 0.08, Arbitrum: 0.12,
  Optimism: 0.1, Polygon: 0.03, BSC: 0.15, Binance: 0.15, Avalanche: 0.25,
  Tron: 1.2, Sui: 0.05, Monad: 0.05, Ink: 0.05, Plume: 0.05, 'Plume Mainnet': 0.05,
};
function gasPerTx(p: Protocol): number {
  const chain = p.chains[0] || 'Ethereum';
  return GAS_USD[chain] !== undefined ? GAS_USD[chain] : 0.35;
}
interface FarmPlan {
  gross: number; costs: number; net: number; hours: number; netPerHour: number;
  breakeven: number; verdict: string; steps: string[];
}
function money(v: number): string {
  return '$' + v.toFixed(2);
}
function farmPlan(p: Protocol, implied: number): FarmPlan {
  const gas = gasPerTx(p);
  const chain = p.chains[0] || 'its primary chain';
  const gross = POOL_SHARE * implied * (DEPOSIT / (p.tvl_usd * ACTIVE_TVL_SHARE + DEPOSIT));
  const bridge = p.chains.length > 1 ? 2.5 : 0;
  const swap = DEPOSIT * 0.001 * 2;
  const opportunity = DEPOSIT * (TBILL - BASE_YIELD) * (DAYS / 365);
  const txCount = 9;
  const costs = gas * txCount + bridge + swap + opportunity;
  const net = gross - costs;
  const hours = 3.5;
  // Deposit at which expected reward first covers fixed costs plus the
  // 3.5 hours of work valued at $25 an hour.
  const fixed = gas * txCount + bridge + 87.5;
  const rate = POOL_SHARE * implied / (p.tvl_usd * ACTIVE_TVL_SHARE) - 0.002 - (TBILL - BASE_YIELD) * (DAYS / 365);
  const breakeven = rate > 0 ? Math.ceil(fixed / rate) : -1;
  const verdict = net >= 250 ? 'FARM' : net > 0 ? 'THIN' : 'SKIP';
  const bridgeStep = p.chains.length > 1
    ? `Day 0, 15 min, ${money(bridge)}, 1 tx: bridge ${money(DEPOSIT)} of stablecoins to ${chain}, the protocol's primary chain in the snapshot.`
    : `Day 0, 5 min, $0.00, 0 tx: funds already sit on ${chain}, the protocol's only chain in the snapshot, so no bridge is needed.`;
  const steps = [
    `Day 0, 20 min, $0.00, 0 tx: verify ${p.name} records no token on DefiLlama and read its points rules before moving any funds.`,
    bridgeStep,
    `Day 0, 10 min, ${money(swap / 2 + gas)}, 1 tx: swap into the deposit asset ${p.name} accepts, allowing 0.10% slippage on the ${money(DEPOSIT)} leg.`,
    `Day 0, 10 min, ${money(gas * 2)}, 2 tx: approve and deposit ${money(DEPOSIT)} into ${p.name}; screenshot the position and points balance.`,
    `Day 1, 15 min, ${money(gas)}, 1 tx: stake or lock the receipt token if ${p.name} pays points for it; otherwise leave the deposit liquid.`,
    `Days 7-84, 10 min weekly, ${money(gas * 2)}, 2 tx: claim or compound any points weekly and top up only if TVL falls, keeping share pro-rata.`,
    `Day 45, 20 min, $0.00, 0 tx: recheck the token record and TVL; exit early if a token launches without a points conversion.`,
    `Day 90, 15 min, ${money(gas * 2)}, 2 tx: withdraw the deposit and unstake, then bridge back if the reward pays on another chain.`,
    `Day 90, 15 min, ${money(swap / 2 + gas + opportunity)}, 1 tx: sell any airdropped token into stablecoins; this step carries the ${money(opportunity)} net T-bill cost.`,
  ];
  return { gross, costs, net, hours, netPerHour: net / hours, breakeven, verdict, steps };
}

// --- board ------------------------------------------------------------------
const boardProtocols = snap.protocols.filter((p) => !recordsToken(p) && !setAsideReason(p));
interface Row {
  p: Protocol; launch: number; odds: number; implied: number; plan: FarmPlan;
  peersNear: { slug: string; name: string; tvl: number; mcap: number }[];
}
const rows: Row[] = boardProtocols.map((p) => {
  const launch = launchValue(p);
  const odds = tokenOdds(p);
  const implied = launch * odds;
  const near = peers
    .slice()
    .sort((a, b) => Math.abs(Math.log10(a.tvl_usd) - Math.log10(p.tvl_usd)) - Math.abs(Math.log10(b.tvl_usd) - Math.log10(p.tvl_usd)))
    .slice(0, 3)
    .map((q) => ({ slug: q.slug, name: q.name, tvl: q.tvl_usd, mcap: q.mcap_usd as number }));
  return { p, launch, odds, implied, plan: farmPlan(p, implied), peersNear: near };
});
rows.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

const tradedCount = snap.protocols.filter(recordsToken).length;
const setAsideCount = snap.protocols.filter((p) => !recordsToken(p) && setAsideReason(p)).length;
const meta = {
  asOf: snap.as_of,
  source: snap.source,
  floor: snap.floor_usd,
  total: snap.protocols.length,
  traded: tradedCount,
  board: rows.length,
  setAside: setAsideCount,
  watchlist: snap.watchlist.length,
  watchCovered: rows.filter((r) => watchlist.has(r.p.slug)).length,
  peers: peers.length,
  launchCoef: launchCoef.map((v) => Math.round(v * 10000) / 10000),
  oddsCoef: oddsCoef.map((v) => Math.round(v * 10000) / 10000),
  loo: Math.round(looFactor(launchFeatures) * 100) / 100,
  walk: Math.round(walkFactor(launchFeatures) * 100) / 100,
  looGrowth: Math.round(looFactor(launchFeaturesWithGrowth) * 100) / 100,
  walkGrowth: Math.round(walkFactor(launchFeaturesWithGrowth) * 100) / 100,
  looSizeOnly: Math.round(looFactor((p) => [1, Math.log10(p.tvl_usd)]) * 100) / 100,
  flat: Math.round(flatFactor() * 100) / 100,
  brier: Math.round(oddsBrier(oddsFeatures) * 1000) / 1000,
  brierBase: Math.round(oddsBrier(null) * 1000) / 1000,
  brierNoGrowth: Math.round(oddsBrier((p) => [oddsFeatures(p)[0], oddsFeatures(p)[1], oddsFeatures(p)[3]]) * 1000) / 1000,
  brierNoAge: Math.round(oddsBrier((p) => [oddsFeatures(p)[0], oddsFeatures(p)[1], oddsFeatures(p)[2]]) * 1000) / 1000,
  farm: rows.filter((r) => r.plan.verdict === 'FARM').length,
  thin: rows.filter((r) => r.plan.verdict === 'THIN').length,
  skip: rows.filter((r) => r.plan.verdict === 'SKIP').length,
};

// Compact dashboard rows: slug, name, category, tvl, change7d, ageDays,
// chains, primaryChain, watchlist flag, launch, odds, implied, verdict,
// net, netPerHour, breakeven, nearest peers [name, tvl, mcap] x3.
const dashboardRows = rows.map((r) => [
  r.p.slug,
  r.p.name,
  r.p.category || 'Uncategorised',
  r.p.tvl_usd,
  r.p.change_7d === null ? null : Math.round(r.p.change_7d * 10) / 10,
  ageDays(r.p),
  r.p.chains.length,
  r.p.chains[0] || '-',
  watchlist.has(r.p.slug) ? 1 : 0,
  Math.round(r.launch),
  Math.round(r.odds * 1000) / 1000,
  Math.round(r.implied),
  r.plan.verdict,
  Math.round(r.plan.net * 10) / 10,
  Math.round(r.plan.netPerHour * 10) / 10,
  r.plan.breakeven,
  r.peersNear.map((q) => [q.name, q.tvl, q.mcap]),
]);

// Self-check before anything is written: the board must cover the whole
// watchlist, rank by implied value without rising, and carry a costed plan
// of 3-12 steps on every row. A failed check stops the run, not the reader.
{
  const slugs = new Set(rows.map((r) => r.p.slug));
  for (const slug of snap.watchlist) {
    if (!slugs.has(slug)) throw new Error('watchlist slug missing from board: ' + slug);
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied > rows[i - 1].implied) throw new Error('board not sorted by implied value');
  }
  for (const r of rows) {
    if (r.plan.steps.length < 3 || r.plan.steps.length > 12) throw new Error('farm steps out of range: ' + r.p.slug);
    for (const step of r.plan.steps) {
      if (step.trim().length < 20 || step.trim().length > 600) throw new Error('farm step length: ' + r.p.slug);
    }
  }
  if (meta.traded + meta.board + meta.setAside !== meta.total) throw new Error('lanes do not sum to snapshot total');
}

mkdirSync(outputDir, { recursive: true });
mkdirSync(join(outputDir, 'dashboard'), { recursive: true });
mkdirSync(join(outputDir, 'screenshots'), { recursive: true });

const board = {
  as_of: snap.as_of,
  model: 'implied = launch(size, chains) x odds(size, growth, age); see dashboard source',
  rows: rows.map((r, i) => ({
    slug: r.p.slug,
    name: r.p.name,
    rank: i + 1,
    implied_value_usd: Math.max(1, Math.round(r.implied)),
    launch_value_usd: Math.round(r.launch),
    token_odds: Math.round(r.odds * 1000) / 1000,
    tvl_usd: r.p.tvl_usd,
    category: r.p.category,
    watchlist: watchlist.has(r.p.slug),
    farm_verdict: r.plan.verdict,
    farm_net_usd: Math.round(r.plan.net),
    farm_steps: r.plan.steps,
  })),
};
writeFileSync(join(outputDir, 'board.json'), JSON.stringify(board, null, 1) + '\n');

for (const file of readdirSync(join(here, 'dashboard'))) {
  copyFileSync(join(here, 'dashboard', file), join(outputDir, 'dashboard', file));
}
writeFileSync(
  join(outputDir, 'dashboard', 'data.js'),
  'window.RADAR=' + JSON.stringify({ meta, rows: dashboardRows }) + ';\n',
);
for (const file of readdirSync(join(here, 'screenshots'))) {
  copyFileSync(join(here, 'screenshots', file), join(outputDir, 'screenshots', file));
}
writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, { text_max_bytes: 65536 }));
console.log(
  `board ${rows.length} rows, watchlist ${meta.watchCovered}/${meta.watchlist}, ` +
  `lanes ${meta.traded}+${meta.board}+${meta.setAside}=${meta.total}, ` +
  `LOO x${meta.loo} walk x${meta.walk} Brier ${meta.brier}`,
);
