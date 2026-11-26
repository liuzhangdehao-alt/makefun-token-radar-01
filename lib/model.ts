// Token launch radar, model "radar-2": one sealed snapshot in, one ranked board out.
//
// The board ranks only protocols that record no token AND are not a wrapped,
// staked or bridged product of a token that already trades. The snapshot's
// watchlist applies that rule at a $50M TVL floor; this model applies the
// same rule to every row it ranks, so a wrapped token (WBTC), a staked
// product (Binance staked ETH) or a bridge can never top the board as a
// "launch that has not happened yet".
//
// Implied value follows only from the snapshot's own figures, never from a
// hardcoded list of names:
//
//   multiple   = the category's median mcap/TVL among the snapshot's own
//                token-bearing protocols (at least 3 comparables, else the
//                whole snapshot's median 0.205), clamped to [0.02, 1.00]
//   base       = tvl_usd x multiple
//   growthMult = 1 + clamp(change_7d, -60, 120)% x 0.5
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4
//                (age unknown: 365 days; a protocol that ran longer with no
//                token has more pent-up launch value)
//   chainMult  = 1 + min(chains, 8) x 0.015 (wider distribution, more holders)
//   implied    = max(1, round(base x growthMult x maturity x chainMult))
//
// Farm plans are built from the protocol's own record (category, first
// chain, TVL, age): a category action, a capital tier from TVL, a hold
// window from age, and gas from the chain. No protocol name is special-cased.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    multiple: number;
    comparables: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  v: string;
  as_of: string;
  source: string;
  floor_usd: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  global_multiple: number;
  cats: string[];
  chains: string[];
  multiples: Array<[number, number, number]>;
  gas: Record<string, string>;
  rows: Array<Array<string | number | number[] | null>>;
  live: Array<Array<string | number | number[] | null>>;
  tpl: Record<string, FarmStep[]>;
  common: FarmStep[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word wrapped, staked or staking in the name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** A name that begins with an exchange's name is that exchange's product. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token and not a wrapped, staked or bridged product. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Median of a sorted list of numbers. */
function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 0 ? (v[mid - 1]! + v[mid]!) / 2 : v[mid]!;
}

/**
 * The category multiples, derived from the snapshot itself: for each category,
 * the median mcap/TVL of its token-bearing protocols (at least 3 comparables),
 * else the whole snapshot's median. Clamped to [0.02, 1.00].
 */
export function categoryMultiples(snapshot: Snapshot): { byCategory: Map<string, { multiple: number; n: number }>; global: number } {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.tvl_usd > 0 && p.category !== null) {
      const ratio = p.mcap_usd / p.tvl_usd;
      if (Number.isFinite(ratio) && ratio > 0) {
        all.push(ratio);
        const list = byCat.get(p.category) ?? [];
        list.push(ratio);
        byCat.set(p.category, list);
      }
    }
  }
  const global = Math.min(Math.max(median(all), 0.02), 1.0);
  const byCategory = new Map<string, { multiple: number; n: number }>();
  for (const [cat, ratios] of byCat) {
    if (ratios.length >= 3) byCategory.set(cat, { multiple: Math.min(Math.max(median(ratios), 0.02), 1.0), n: ratios.length });
  }
  return { byCategory, global };
}

/** The four multipliers and the implied value one protocol gets. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiples: { byCategory: Map<string, { multiple: number; n: number }>; global: number },
): { implied: number; multiple: number; comparables: number; growthPct: number; growthMult: number; maturityMult: number; chainMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const found = protocol.category !== null ? multiples.byCategory.get(protocol.category) : undefined;
  const multiple = found !== undefined ? found.multiple : multiples.global;
  const comparables = found !== undefined ? found.n : 0;
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(120, Math.max(-60, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * 0.5;
  const ageForModel = age ?? 365;
  const maturityMult = 0.6 + (Math.min(Math.max(ageForModel, 0), 1095) / 1095) * 0.4;
  const chainMult = 1 + Math.min(protocol.chains.length, 8) * 0.015;
  const base = protocol.tvl_usd * multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * chainMult));
  return { implied, multiple, comparables, growthPct, growthMult, maturityMult, chainMult, age };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Typical gas for one transaction on a chain, in dollars. */
export function gasFor(chain: string): string {
  const table: Record<string, string> = {
    Ethereum: '$3-8',
    Base: '$0.10-0.50',
    Arbitrum: '$0.10-0.50',
    Optimism: '$0.10-0.50',
    Solana: 'about $0.01',
    BSC: 'about $0.30',
    Polygon: 'about $0.10',
    Avalanche: 'about $0.50',
    zkSync: '$0.20-0.60',
    Linea: '$0.10-0.40',
    Scroll: '$0.10-0.40',
    Blast: '$0.10-0.40',
  };
  return table[chain] ?? 'about $1';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The action branch a category takes: the same if-chain actionFor uses, so the template key can never drift from the steps. */
function actionBranch(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('collateral') || c.includes('cdp')) return 'lend';
  if (c.includes('dex') || c.includes('liquidity manager') || c.includes('leveraged farm')) return 'dex';
  if (c.includes('yield') || c.includes('farm')) return 'yield';
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('synthetic') || c.includes('option')) return 'perp';
  if (c.includes('prediction')) return 'pred';
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return 'curator';
  if (c.includes('stable') || c.includes('reserve currency') || c.includes('algo-stable')) return 'stable';
  if (c.includes('rwa')) return 'rwa';
  if (c.includes('insurance')) return 'ins';
  if (c.includes('staking') || c.includes('restak')) return 'stake';
  if (c.includes('payment') || c.includes('card')) return 'pay';
  if (c.includes('launchpad') || c.includes('locker')) return 'launch';
  if (c.includes('bridge') || c.includes('cross chain')) return 'bridge';
  if (c.includes('nft')) return 'nft';
  return 'other';
}

/** The weekly-action branch a category takes: the same if-chain weeklyFor uses. */
function weeklyBranch(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('collateral') || c.includes('cdp')) return 'lend';
  if (c.includes('dex') || c.includes('liquidity manager')) return 'dex';
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('synthetic') || c.includes('option')) return 'perp';
  if (c.includes('prediction')) return 'pred';
  return 'other';
}

/** The category's main action, in the words a farmer can follow. */
function actionFor(params: FarmParams): string {
  const name = params.name;
  const capital = params.capital;
  const chain = params.chain;
  switch (actionBranch(params.category)) {
    case 'lend': return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open, borrowing no more than 40% of it.`;
    case 'dex': return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} in a narrow range and keep the position open.`;
    case 'yield': return `Deposit $${capital} of USDC into ${name}'s highest-yield vault on ${chain} and keep the shares.`;
    case 'perp': return `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small hedged position.`;
    case 'pred': return `Fund $${capital} on ${name} and place one position on a market that settles within 30 days.`;
    case 'curator': return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares for the full epoch.`;
    case 'stable': return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
    case 'rwa': return `Mint $${capital} of the protocol's yield-bearing asset on ${chain} and hold it.`;
    case 'ins': return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
    case 'stake': return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
    case 'pay': return `Move $${capital} through ${name} on ${chain} and keep a balance for weekly use.`;
    case 'launch': return `Lock $${capital} in ${name}'s launch pool on ${chain} and join one sale.`;
    case 'bridge': return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
    case 'nft': return `Buy or list one item on ${name} on ${chain} and keep the wallet active.`;
    default: return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
  }
}

/** The weekly qualifying action, flavored by category. */
function weeklyFor(category: string | null): string {
  switch (weeklyBranch(category)) {
    case 'lend': return `Make one qualifying action each week: a deposit, a borrow, a repayment or a vote.`;
    case 'dex': return `Make one qualifying action each week: a swap, adding or removing liquidity, or a vote.`;
    case 'perp': return `Make one qualifying action each week: one small trade or a funding-fee settlement.`;
    case 'pred': return `Make one qualifying action each week: one new market position or a claim.`;
    default: return `Make one qualifying action each week: a deposit, a swap, a vote or a claim.`;
  }
}

/** The inputs a farm plan is built from: real values for board.json, placeholders for the dashboard template. */
export interface FarmParams {
  name: string;
  chain: string;
  capital: string | number;
  hold: string | number;
  gas: string;
  category: string | null;
}

/** Shared steps every plan carries, in order: setup, hold, claim, log. */
function sharedSteps(params: FarmParams): FarmStep[] {
  return [
    { text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`, cost: `${params.gas} of gas for the first transaction`, time: '5 minutes' },
    { text: `Hold the position for at least ${params.hold} days so the activity is counted in more than one snapshot.`, cost: `the $${params.capital} stays in the position`, time: `${params.hold} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`, cost: 'nothing but the log', time: '5 minutes' },
  ];
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time.
 * Steps 1, 4, 5 and 6 are shared; steps 2 and 3 come from the protocol's
 * own category. The plan is derived from the protocol's record (category,
 * chains, TVL, age), never from a hand-written list of names.
 */
export function farmStepsFromParams(params: FarmParams): FarmStep[] {
  const shared = sharedSteps(params);
  return [
    shared[0]!,
    { text: actionFor(params), cost: `$${params.capital} of capital and about ${params.gas} of gas`, time: '15 minutes to set up' },
    { text: weeklyFor(params.category), cost: `about ${params.gas} of gas a week`, time: '10 minutes a week' },
    shared[1]!,
    shared[2]!,
    shared[3]!,
  ];
}

/** A farm plan for one protocol, from its own record. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  return farmStepsFromParams({
    name: p.name,
    chain: chainOf(p),
    capital: capitalFor(p),
    hold: holdDaysFor(age),
    gas: gasFor(chainOf(p)),
    category: p.category,
  });
}

/** The farm template the dashboard renders for a category, with placeholders the page fills per row. */
export function farmTemplate(category: string | null): FarmStep[] {
  return farmStepsFromParams({ name: '{name}', chain: '{chain}', capital: '{capital}', hold: '{hold}', gas: '{gas}', category });
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const multiples = categoryMultiples(snapshot);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it is ranked.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol, by implied value.
  // The board carries all of them: the floor is never the whole board.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, multiples);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      multiple: round4(s.multiple),
      comparables: s.comparables,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      chain_multiplier: round4(s.chainMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const multiples = categoryMultiples(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const cats: string[] = [];
  const catIdx = new Map<string, number>();
  const chains: string[] = [];
  const chainIdx = new Map<string, number>();
  const idxOf = (list: string[], map: Map<string, number>, value: string): number => {
    let i = map.get(value);
    if (i === undefined) {
      i = list.length;
      list.push(value);
      map.set(value, i);
    }
    return i;
  };
  const rows = board.map((r) => {
    const ci = r.category === null ? -1 : idxOf(cats, catIdx, r.category);
    const ch = r.chains.map((c) => idxOf(chains, chainIdx, c));
    const p = snapshot.protocols.find((x) => x.slug === r.slug)!;
    return [
      r.rank, r.slug, r.name, ci, ch, r.tvl_usd, r.change_7d, r.age_days, r.implied_value_usd,
      r.model.multiple, r.model.growth_multiplier, r.model.maturity_multiplier, r.model.chain_multiplier,
      templateKey(p.category), capitalFor(p), holdDaysFor(r.age_days),
      snapshot.watchlist.includes(r.slug) ? 1 : 0,
    ] as Array<string | number | number[] | null>;
  });
  const liveRowsCompact = live.map((p) => {
    const ci = p.category === null ? -1 : idxOf(cats, catIdx, p.category);
    const ch = p.chains.map((c) => idxOf(chains, chainIdx, c));
    return [p.slug, p.name, ci, ch, p.tvl_usd, p.mcap_usd, p.change_7d] as Array<string | number | number[] | null>;
  });
  const multRows: Array<[number, number, number]> = [...multiples.byCategory.entries()]
    .map(([cat, v]) => [idxOf(cats, catIdx, cat), round4(v.multiple), v.n] as [number, number, number])
    .sort((a, b) => b[1] - a[1]);
  const gasTable: Record<string, string> = {};
  for (const c of chains) gasTable[c] = gasFor(c);
  // Farm templates, keyed by the same category groups the model uses, so the
  // page renders the exact steps board.json carries. A template carries
  // placeholders ({name}, {chain}, {capital}, {hold}, {gas}); the page fills
  // them per row, so every row's shown plan matches its board.json plan.
  // Steps 1, 4, 5 and 6 are the same for every template, so they are stored
  // once as `common` and each template holds only its steps 2 and 3.
  const commonTemplate = farmTemplate(null);
  const common: FarmStep[] = [commonTemplate[0]!, commonTemplate[3]!, commonTemplate[4]!, commonTemplate[5]!];
  const tpl: Record<string, FarmStep[]> = {};
  const seen = new Set<string>();
  for (const r of board) {
    const p = snapshot.protocols.find((x) => x.slug === r.slug)!;
    const key = templateKey(p.category);
    if (seen.has(key)) continue;
    seen.add(key);
    const steps = farmTemplate(p.category);
    tpl[key] = [steps[1]!, steps[2]!];
  }
  const radar: RadarData = {
    v: MODEL_VERSION,
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    global_multiple: round4(multiples.global),
    cats,
    chains,
    multiples: multRows,
    gas: gasTable,
    rows,
    live: liveRowsCompact,
    tpl,
    common,
  };
  return { board, radar };
}

/** Which farm template a protocol uses: its action branch and its weekly branch together, so two categories that take different steps can never share one template. */
function templateKey(category: string | null): string {
  return `${actionBranch(category)}/${weeklyBranch(category)}`;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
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

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
