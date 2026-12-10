// Token Radar: a pre-token protocol radar, run with Node 22 (standard library only).
//
//   node main.ts --input ../token-radar-01-kit/input/snapshot.json --output out
//
// The program reads the sealed DefiLlama snapshot, keeps the protocols whose record carries no token,
// removes the ones that are a wrapped, staked, bridged or exchange product of a token that already
// trades, and values each survivor against the tokenized protocols that look most like it. The value
// model is described in the README and in the dashboard; every row keeps the exact peer list, peer
// count, median multiple and multipliers that produced its number.
//
// Outputs, as the competition's gate reads them:
//   <output>/board.json      {rows:[...]}  every watchlist slug plus the early rows below the floor
//   <output>/data.js         window.RADAR=...   the dashboard's data, loaded beside the page
//   <output>/dashboard/      a copy of this repository's dashboard/
//   <output>/screenshots/    a copy of this repository's screenshots/
//   <output>/dossier.json    buildDossier() of the output directory (vendor/makefun-board.ts)
//
// This file is TypeScript that Node 22 runs as-is: types are erasable, nothing is compiled.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

// ---------------------------------------------------------------- types

/** One protocol in the sealed snapshot: exactly the ten fields it carries. */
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

/** A tokenized protocol kept as a possible comparable. */
interface Peer {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

/** How the peer set for one protocol was chosen, and what it produced. */
interface PeerSet {
  level: PeerLevel;
  peers: Peer[];
  pool_size: number;
  median: number;
  p25: number;
  p75: number;
  multiple: number;
}

type PeerLevel = 'category-size' | 'category' | 'family-size' | 'family' | 'size-band' | 'all';

/** One farm step: the action, what it costs, how long it takes. */
interface FarmStep {
  action: string;
  cost: string;
  time: string;
}

/** The rows board.json carries; extras are allowed by the gate. */
interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_status: 'pre-token';
  watchlist: boolean;
  implied_value_usd: number;
  valuation: {
    method: 'peer-median-mcap-tvl';
    peer_level: PeerLevel;
    peer_count: number;
    peer_multiple_raw: number;
    peer_multiple_p25: number;
    peer_multiple_p75: number;
    multiple: number;
    base_value_usd: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    peers: Peer[];
  };
  farm_steps: string[];
  farm: FarmStep[];
}

interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  multiple: number;
}

interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: {
    multiple_floor: number;
    multiple_cap: number;
    growth_weight: number;
    growth_floor: number;
    growth_cap: number;
    maturity_floor: number;
    maturity_range: number;
    maturity_days: number;
    unknown_age_days: number;
    peer_size_low: number;
    peer_size_high: number;
    peer_wide_low: number;
    peer_wide_high: number;
  };
  stats: {
    protocols: number;
    watchlist: number;
    board: number;
    early: number;
    pre_token: number;
    eligible: number;
    token_pool: number;
    exclusions: { reason: string; count: number }[];
  };
  rows: BoardRow[];
  live: LiveRow[];
}

// ---------------------------------------------------------------- constants

const MODEL_VERSION = 'comps-1';

/** The multiple window: a median this low or high is not a useful market reading. */
const MULTIPLE_FLOOR = 0.03;
const MULTIPLE_CAP = 5;

/** The growth tilt is deliberately small: TVL growth is noisy, the peer multiple is the claim. */
const GROWTH_WEIGHT = 0.15;
const GROWTH_FLOOR = -50;
const GROWTH_CAP = 80;

/** Maturity: an older protocol has had longer to earn a premium, all else equal. */
const MATURITY_FLOOR = 0.85;
const MATURITY_RANGE = 0.15;
const MATURITY_DAYS = 1095;
const UNKNOWN_AGE_DAYS = 365;

/** The TVL window, relative to the target, that counts as "similar size". */
const PEER_SIZE_LOW = 0.2;
const PEER_SIZE_HIGH = 5;

/** A related category's peers are only used as a fallback when even its widest peer is within 20x. */
const PEER_WIDE_LOW = 0.05;
const PEER_WIDE_HIGH = 20;

/** Protocol categories whose products are wrappers or venues, never a launch of their own. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whole-word wrapped / staked / staking, in any case. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** An exchange's own product, named after the exchange. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Related-category families used when a category has fewer than three tokenized peers. */
const FAMILY: Record<string, string> = {
  Lending: 'lending',
  CDP: 'lending',
  'CDP Manager': 'lending',
  'Uncollateralized Lending': 'lending',
  'Collateral Markets': 'lending',
  'Collateral Management': 'lending',
  Dexs: 'dex',
  'Liquidity Manager': 'dex',
  'Leveraged Farming': 'dex',
  Farm: 'dex',
  Yield: 'yield',
  'Yield Aggregator': 'yield',
  'Basis Trading': 'yield',
  CeDeFi: 'yield',
  'Risk Curators': 'asset-management',
  'Onchain Capital Allocator': 'asset-management',
  RWA: 'rwa',
  'Stablecoin Wrapper': 'rwa',
  Payments: 'rwa',
  Derivatives: 'derivatives',
  Options: 'derivatives',
  Synthetics: 'derivatives',
  'Interest Rate Derivatives': 'derivatives',
  'Prediction Market': 'derivatives',
  'Staking Pool': 'staking',
  Restaking: 'staking',
  'Anchor BTC': 'staking',
  'Decentralized BTC': 'staking',
  Chain: 'chain',
};

const familyOf = (category: string | null): string => FAMILY[category ?? ''] ?? 'other';

// ---------------------------------------------------------------- parsing

class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The snapshot out of a file's text, refused unless it is the shape this model scores. */
function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

// ---------------------------------------------------------------- selection

/** Whether the record carries no token at all: no market cap, no CoinGecko id, no ticker. */
const recordsNoToken = (p: Protocol): boolean => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;

/** A product of another protocol's token, or of an exchange: never a protocol waiting on its own token. */
function isWrapperProduct(p: Protocol): boolean {
  return (
    EXCLUDED_CATEGORIES.has(p.category ?? '') ||
    VERSIONED.test(p.name) ||
    WRAPPED_WORD.test(p.name) ||
    EXCHANGE_PREFIX.test(p.name)
  );
}

/** The reason a pre-token protocol is out of the radar; null when it is in. */
function exclusionReason(p: Protocol): string | null {
  if (!recordsNoToken(p)) return 'token already recorded';
  if (EXCLUDED_CATEGORIES.has(p.category ?? '')) return `category ${p.category}`;
  if (VERSIONED.test(p.name)) return 'versioned pool name';
  if (WRAPPED_WORD.test(p.name)) return 'name says wrapped or staked';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange product name';
  return null;
}

/** Every pre-token protocol the radar considers, watchlist rows first so coverage cannot depend on a filter. */
function selectTargets(snapshot: Snapshot): { targets: Protocol[]; exclusionCounts: { reason: string; count: number }[] } {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const counts = new Map<string, number>();
  for (const p of snapshot.protocols) {
    if (chosen.has(p.slug)) continue;
    const reason = exclusionReason(p);
    if (reason === null) {
      chosen.set(p.slug, p);
    } else if (recordsNoToken(p)) {
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
  }
  const targets = [...chosen.values()];
  const exclusionCounts = [...counts.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || (a.reason < b.reason ? -1 : 1));
  return { targets, exclusionCounts };
}

/** The tokenized protocols whose market cap and TVL can be read as a multiple. */
function tokenPool(snapshot: Snapshot): Peer[] {
  const out: Peer[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    if (EXCLUDED_CATEGORIES.has(p.category ?? '')) continue;
    if (VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name)) continue;
    out.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      multiple: p.mcap_usd / p.tvl_usd,
    });
  }
  return out;
}

// ---------------------------------------------------------------- statistics

/** The median of a non-empty list. */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const a = [...values].sort((x, y) => x - y);
  const n = a.length;
  return n % 2 === 1 ? a[(n - 1) / 2]! : (a[n / 2 - 1]! + a[n / 2]!) / 2;
}

/** The p-th percentile (nearest rank) of a non-empty list. */
function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const a = [...values].sort((x, y) => x - y);
  const rank = Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1));
  return a[rank]!;
}

const round = (n: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

// ---------------------------------------------------------------- valuation

/**
 * The peer set for a pre-token protocol. The steps are tried in order and the first one holding at
 * least three tokenized protocols wins:
 *   1. same category, TVL within 0.2x..5x of the target
 *   2. same category, any TVL
 *   3. related category family, TVL within 0.2x..5x
 *   4. related category family, TVL within 0.05x..20x
 *   5. any category, TVL within 0.25x..4x
 *   6. every tokenized comparable
 * The multiple is the median market-cap/TVL of that set, clipped to 0.03..5.
 */
function peerSet(target: Protocol, pool: Peer[]): PeerSet {
  const same = pool.filter((q) => q.category === target.category);
  const family = pool.filter((q) => q.category !== target.category && familyOf(q.category) === familyOf(target.category));
  const inWindow = (list: Peer[], low: number, high: number): Peer[] => list.filter((q) => q.tvl_usd >= target.tvl_usd * low && q.tvl_usd <= target.tvl_usd * high);

  let peers: Peer[] = [];
  let level: PeerLevel = 'all';
  const attempts: [Peer[], PeerLevel][] = [
    [inWindow(same, PEER_SIZE_LOW, PEER_SIZE_HIGH), 'category-size'],
    [same, 'category'],
    [inWindow(family, PEER_SIZE_LOW, PEER_SIZE_HIGH), 'family-size'],
    [inWindow(family, PEER_WIDE_LOW, PEER_WIDE_HIGH), 'family'],
    [inWindow(pool, 0.25, 4), 'size-band'],
  ];
  for (const [list, name] of attempts) {
    if (list.length >= 3) {
      peers = list;
      level = name;
      break;
    }
  }
  if (peers.length === 0) peers = pool;

  const ratios = peers.map((q) => q.multiple);
  const raw = median(ratios);
  const multiple = Math.min(MULTIPLE_CAP, Math.max(MULTIPLE_FLOOR, raw));
  // The detail view shows a readable, size-adjacent slice; the median above uses the whole pool.
  const shown = [...peers].sort((a, b) => Math.abs(Math.log(a.tvl_usd / target.tvl_usd)) - Math.abs(Math.log(b.tvl_usd / target.tvl_usd)) || b.tvl_usd - a.tvl_usd).slice(0, 6);
  return {
    level,
    peers: shown.map((q) => ({ ...q, multiple: round(q.multiple, 4) })),
    pool_size: peers.length,
    median: round(raw, 4),
    p25: round(percentile(ratios, 25), 4),
    p75: round(percentile(ratios, 75), 4),
    multiple: round(multiple, 4),
  };
}

const DAY_MS = 86_400_000;

/** Whole days from listed_at to the snapshot date, or null when the date is missing or bad. */
function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

interface Valuation {
  implied: number;
  base: number;
  peers: PeerSet;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
}

/**
 * implied = TVL x peer multiple x growth multiplier x maturity multiplier
 *   peer multiple  median market-cap/TVL of the peer set, clipped 0.03..5
 *   growth         clamp(change_7d, -50, 80) x 0.15, so a +100% week adds +15%, a -50% week -7.5%
 *   maturity       0.85 + min(age_days, 1095)/1095 x 0.15, or 0.9 when the age is unknown
 */
function valueProtocol(target: Protocol, pool: Peer[], asOf: string): Valuation {
  const peers = peerSet(target, pool);
  const age = ageDays(asOf, target.listed_at);
  const rawGrowth = target.change_7d ?? 0;
  const growthPct = Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * GROWTH_WEIGHT;
  const ageForModel = age ?? UNKNOWN_AGE_DAYS;
  const maturityMult = MATURITY_FLOOR + (Math.min(Math.max(ageForModel, 0), MATURITY_DAYS) / MATURITY_DAYS) * MATURITY_RANGE;
  const base = target.tvl_usd * peers.multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, base, peers, growthPct, growthMult, maturityMult, age };
}

// ---------------------------------------------------------------- farm plans

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: Protocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 500_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, longer for a younger protocol whose record is thinner. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The one action that puts capital into this category, and the risk that comes with it. */
function actionFor(p: Protocol, capital: number, chain: string): { action: string; risk: string } {
  const family = familyOf(p.category);
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend')) {
    return {
      action: `Supply $${capital} of USDC (or the chain's native stablecoin) to ${p.name} on ${chain} and keep the receipt token.`,
      risk: 'smart-contract, bad-debt and oracle risk',
    };
  }
  if (c.includes('cdp')) {
    return {
      action: `Open a ${p.name} vault on ${chain} with $${capital} of collateral, mint well under half its value and keep the vault over-collateralised.`,
      risk: 'liquidation and oracle risk on the collateral',
    };
  }
  if (family === 'dex') {
    return {
      action: `Provide $${capital} of liquidity to ${p.name}'s deepest pool on ${chain} and keep the LP receipt.`,
      risk: 'impermanent loss and pool-token risk',
    };
  }
  if (family === 'yield') {
    return {
      action: `Deposit $${capital} of USDC into ${p.name}'s main vault on ${chain} and keep the vault shares.`,
      risk: 'strategy, curator and smart-contract risk',
    };
  }
  if (family === 'asset-management') {
    return {
      action: `Deposit $${capital} of USDC into a ${p.name}-managed vault on ${chain} after reading its strategy page and curator.`,
      risk: 'curator, strategy and liquidity risk',
    };
  }
  if (family === 'rwa') {
    return {
      action: `Mint or buy $${capital} of ${p.name}'s yield-bearing asset on ${chain} and hold the receipt.`,
      risk: 'issuer, redemption and liquidity risk',
    };
  }
  if (family === 'derivatives') {
    return {
      action: `Deposit $${capital} of USDC as collateral on ${p.name} on ${chain} and open one small position.`,
      risk: 'liquidation, funding and oracle risk',
    };
  }
  if (family === 'staking') {
    return {
      action: `Stake $${capital} worth of ${chain}'s native asset through ${p.name} and keep the receipt token.`,
      risk: 'slashing, validator and unbonding risk',
    };
  }
  if (family === 'chain') {
    return {
      action: `Put $${capital} of USDC to work in a leading app on ${p.name}'s chain through ${p.name}'s own bridge or deposit page, and keep the receipt.`,
      risk: 'chain, bridge and liquidity risk',
    };
  }
  return {
    action: `Deposit $${capital} of USDC into ${p.name} on ${chain} and keep the position open.`,
    risk: 'smart-contract and liquidity risk',
  };
}

/**
 * Seven farm steps, derived from the protocol's own record: category, chains, TVL, age. They describe
 * how to open, hold and unwind a position; no campaign, snapshot or reward is invented. Anything the
 * snapshot cannot establish is marked unconfirmed.
 */
function farmPlan(p: Protocol, age: number | null): FarmStep[] {
  const chain = p.chains[0] ?? 'its main chain';
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const { action, risk } = actionFor(p, capital, chain);
  return [
    {
      action: 'Create a fresh wallet for this position only; keep the seed phrase offline and fund it with no more than you can afford to leave locked.',
      cost: '$2-5 of gas to fund and approve',
      time: '10 minutes',
    },
    {
      action: `${action} Size it to the risk: ${risk}.`,
      cost: `$${capital} of capital plus about $${capital >= 150 ? 8 : 4} of gas`,
      time: '20 minutes to open',
    },
    {
      action: `Use ${p.name} once a month while the position is open, through its own app on ${chain}, and keep every receipt and transaction hash.`,
      cost: 'about $2-4 of gas a month',
      time: '10 minutes a month',
    },
    {
      action: `Keep the position open for at least ${hold} days so its activity spans more than one weekly snapshot.`,
      cost: `$${capital} stays in the position; check the exit route before you need it`,
      time: `${hold} days`,
    },
    {
      action: `Check ${p.name}'s own site and docs for a points or claim page before withdrawing. Any token launch, snapshot date or eligibility rule is unconfirmed in this snapshot; never pay a fee to claim.`,
      cost: 'nothing to check',
      time: '15 minutes',
    },
    {
      action: `Reduce or close the position if the protocol pauses withdrawals, its TVL falls sharply or its governance changes the terms; ${risk} is the reason to size small.`,
      cost: 'gas plus slippage to unwind',
      time: '10 minutes to unwind',
    },
    {
      action: 'Write the wallet, dates, amounts and every transaction in a farm log so the position can be repeated or closed without guesswork.',
      cost: 'no cost',
      time: '5 minutes',
    },
  ];
}

/** One farm step as the board's string: action, cost, time. Within the gate's 20..600 characters. */
function stepText(step: FarmStep): string {
  let s = `${step.action} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Check the protocol's own page before acting.`;
  return s;
}

// ---------------------------------------------------------------- the board

interface BuiltBoard {
  board: BoardRow[];
  live: LiveRow[];
  stats: RadarData['stats'];
}

/** The ranked board, its live reference set and the statistics the page reports. */
function buildBoard(snapshot: Snapshot): BuiltBoard {
  const { targets, exclusionCounts } = selectTargets(snapshot);
  const pool = tokenPool(snapshot);
  const watchlist = new Set(snapshot.watchlist);

  const scored = targets.map((p) => ({ p, v: valueProtocol(p, pool, snapshot.as_of) }));
  scored.sort((a, b) => b.v.implied - a.v.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));

  const board: BoardRow[] = scored.map(({ p, v }, i) => {
    const farm = farmPlan(p, v.age);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      age_days: v.age,
      token_status: 'pre-token',
      watchlist: watchlist.has(p.slug),
      implied_value_usd: v.implied,
      valuation: {
        method: 'peer-median-mcap-tvl',
        peer_level: v.peers.level,
        peer_count: v.peers.pool_size,
        peer_multiple_raw: v.peers.median,
        peer_multiple_p25: v.peers.p25,
        peer_multiple_p75: v.peers.p75,
        multiple: v.peers.multiple,
        base_value_usd: Math.round(v.base),
        growth_pct: round(v.growthPct, 4),
        growth_multiplier: round(v.growthMult, 4),
        maturity_multiplier: round(v.maturityMult, 4),
        peers: v.peers.peers,
      },
      farm_steps: farm.map(stepText),
      farm,
    };
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX')
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      change_7d: p.change_7d,
      multiple: round((p.mcap_usd as number) / p.tvl_usd, 4),
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd || b.tvl_usd - a.tvl_usd);

  const preToken = snapshot.protocols.filter(recordsNoToken).length;
  const early = board.filter((r) => !r.watchlist).length;
  return {
    board,
    live,
    stats: {
      protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      board: board.length,
      early,
      pre_token: preToken,
      eligible: targets.length,
      token_pool: pool.length,
      exclusions: exclusionCounts,
    },
  };
}

/** Why a board is not one the gate takes, or null. */
function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug(s): ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board holds ${board.length} rows, under the gate's 100`;
  if (new Set(board.map((r) => r.slug)).size !== board.length) return 'a slug appears twice';
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value';
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
  }
  return null;
}

// ---------------------------------------------------------------- output

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, live, stats } = buildBoard(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

const radar: RadarData = {
  as_of: snapshot.as_of,
  source: snapshot.source,
  floor_usd: snapshot.floor_usd,
  model_version: MODEL_VERSION,
  model: {
    multiple_floor: MULTIPLE_FLOOR,
    multiple_cap: MULTIPLE_CAP,
    growth_weight: GROWTH_WEIGHT,
    growth_floor: GROWTH_FLOOR,
    growth_cap: GROWTH_CAP,
    maturity_floor: MATURITY_FLOOR,
    maturity_range: MATURITY_RANGE,
    maturity_days: MATURITY_DAYS,
    unknown_age_days: UNKNOWN_AGE_DAYS,
    peer_size_low: PEER_SIZE_LOW,
    peer_size_high: PEER_SIZE_HIGH,
    peer_wide_low: PEER_WIDE_LOW,
    peer_wide_high: PEER_WIDE_HIGH,
  },
  stats,
  rows: board,
  live,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${stats.eligible} pre-token targets selected, ${board.length} rows scored (${stats.early} early, ${live.length} tokenized comparables)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
