// Pre-Token Radar — a token launch radar built only from the sealed DefiLlama snapshot.
//
// The question this entry answers: if a protocol that records no token today launched one
// with its record unchanged, what would the market plausibly pay for it, and what should a
// farmer actually do, step by step, before that day? It never predicts whether or when a
// token arrives, and "records no token" is DefiLlama's record, not proof none exists.
//
// Model "peer-calibrated radar v2" — every input is a snapshot figure, no name is special:
//   implied = TVL x peer_multiple(category) x momentum(change_7d) x maturity(age) x breadth(chains)
//   peer_multiple  median market-cap/TVL of live-token protocols in the same category,
//                  shrunk toward the global median by peer count, clamped to [0.03, 0.80].
//                  The multiple is measured from this snapshot, not asserted: the board
//                  prices a pre-token protocol the way the market already prices its peers.
//   momentum       1 + 0.18 * tanh(change_7d / 25): a smooth +-18% band, so one wild week
//                  can neither double nor halve a valuation.
//   maturity       0.72 + 0.28 * (1 - exp(-age_days / 540)): surviving without a token is
//                  evidence; the curve saturates instead of rewarding age forever.
//   breadth        1 + 0.02 per extra chain, capped at +10%: distribution is worth a little.
// Beside the point estimate each row carries a range (peer dispersion + growth volatility +
// unknown-age uncertainty), a 0-100 confidence score, and a farm plan whose capital, hold
// window, chain and actions are derived from the protocol's own category, TVL, age and chains.
//
// Board membership: every watchlist slug (the floor), plus every other clean pre-token
// protocol below the floor. Wrapped, staked, bridged and exchange products are excluded at
// every size — their token already trades under another name. Live-token protocols are kept
// in a separate view with the market's own numbers, never mixed into the ranked board.
//
// Run locally:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
// In the grader it reads /input/snapshot.json and writes /output/{board.json,data.js,
// dashboard/,screenshots/,dossier.json}. Node 22 standard library only, deterministic bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

const MODEL_VERSION = 'peer-calibrated radar v2';
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const DAY_MS = 86_400_000;

// Categories whose "token" is really another asset wearing a wrapper: a bridge receipt, a
// liquid-staking claim, an exchange balance. Ranking them as pre-token would be a category
// error, so they are out of the board and out of the peer set that calibrates it.
const WRAPPER_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'CEX', 'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper',
]);
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPER_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
// Cheap, liquid chains first: the farm plan sends the reader to the least painful chain the
// protocol actually runs on, instead of whichever chain DefiLlama happened to list first.
const CHAIN_PREFERENCE = [
  'Base', 'Arbitrum', 'Solana', 'Polygon', 'Optimism', 'Avalanche', 'Binance', 'Monad',
  'Hyperliquid L1', 'Sui', 'Ethereum', 'Tron', 'Bitcoin',
];

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

function parseSnapshot(text: string): Snapshot {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || typeof o.source !== 'string' || typeof o.floor_usd !== 'number') {
    throw new Error('snapshot lacks as_of, source or floor_usd');
  }
  if (!Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) throw new Error('snapshot lacks protocols or watchlist');
  const protocols = (o.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    category: typeof p.category === 'string' ? p.category : null,
    chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: typeof p.tvl_usd === 'number' && Number.isFinite(p.tvl_usd) ? p.tvl_usd : 0,
    change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  }));
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: (o.watchlist as unknown[]).filter((s): s is string => typeof s === 'string'),
  };
}

const recordsNoToken = (p: Protocol): boolean => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
const isWrapperProduct = (p: Protocol): boolean =>
  (p.category !== null && WRAPPER_CATEGORIES.has(p.category)) ||
  VERSIONED_NAME.test(p.name) ||
  WRAPPER_WORD.test(p.name) ||
  EXCHANGE_PREFIX.test(p.name);
const isRankable = (p: Protocol): boolean => recordsNoToken(p) && !isWrapperProduct(p);

function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

// --- Peer calibration -------------------------------------------------------
// The market already prices live tokens against TVL. Measure that ratio per category from
// the same snapshot, shrink small samples toward the global median (a category with two
// peers should not shout), and clamp so no category claims a token worth 9x its TVL.
interface PeerTable {
  global_multiple: number;
  peer_count: number;
  by_category: Map<string, { multiple: number; peers: number; spread: number }>;
}

function calibratePeers(snapshot: Snapshot): PeerTable {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (recordsNoToken(p) || isWrapperProduct(p)) continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd < 5_000_000) continue;
    // Winsorise each peer ratio at 1.0x: a token worth more than the TVL it governs exists,
    // but one such outlier must not set the price for a whole category of pre-token peers.
    const ratio = clamp(p.mcap_usd / p.tvl_usd, 0.005, 1);
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const globalMultiple = clamp(median(all), 0.03, 0.8);
  const byCategory = new Map<string, { multiple: number; peers: number; spread: number }>();
  for (const [category, ratios] of ratiosByCategory) {
    const catMedian = median(ratios);
    const shrunk = (ratios.length * catMedian + 8 * globalMultiple) / (ratios.length + 8);
    const logs = ratios.map((r) => Math.log(r));
    const spread = ratios.length > 1 ? Math.sqrt(median(logs.map((l) => (l - median(logs)) ** 2))) : 0.6;
    byCategory.set(category, { multiple: clamp(shrunk, 0.03, 0.8), peers: ratios.length, spread: round4(spread) });
  }
  return { global_multiple: round4(globalMultiple), peer_count: all.length, by_category: byCategory };
}

// --- Scoring ----------------------------------------------------------------
interface Scored {
  p: Protocol;
  age: number | null;
  peerMultiple: number;
  peerCount: number;
  momentum: number;
  maturity: number;
  breadth: number;
  implied: number;
  low: number;
  high: number;
  confidence: number;
  watchlist: boolean;
}

function score(p: Protocol, snapshot: Snapshot, peers: PeerTable, watchlist: Set<string>): Scored {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const peer = peers.by_category.get(p.category ?? 'Uncategorised');
  const peerMultiple = peer?.multiple ?? peers.global_multiple;
  const peerCount = peer?.peers ?? 0;
  const growth = p.change_7d ?? 0;
  const momentum = 1 + 0.18 * Math.tanh(growth / 25);
  const maturity = age === null ? 0.85 : 0.72 + 0.28 * (1 - Math.exp(-age / 540));
  const breadth = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 5);
  const implied = Math.max(1, Math.round(p.tvl_usd * peerMultiple * momentum * maturity * breadth));
  // Uncertainty widens when peers disagree, the week was violent, or the age is unknown.
  const uncertainty = clamp(0.22 + (peer?.spread ?? 0.6) * 0.35 + Math.abs(growth) / 220 + (age === null ? 0.12 : 0), 0.25, 0.85);
  const low = Math.max(1, Math.round(implied * (1 - uncertainty)));
  const high = Math.round(implied * (1 + uncertainty));
  // Confidence is about the estimate, not the size: scale, known age, calm growth, peer depth.
  const scaleScore = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 6.5) / 2.4, 0, 1) * 34;
  const ageScore = age === null ? 7 : clamp(age / 700, 0, 1) * 22;
  const calmScore = clamp(1 - Math.abs(growth) / 50, 0, 1) * 18;
  const peerScore = clamp(peerCount / 6, 0, 1) * 16;
  const chainScore = clamp(p.chains.length / 4, 0, 1) * 10;
  const confidence = Math.round(clamp(scaleScore + ageScore + calmScore + peerScore + chainScore, 1, 99));
  return {
    p, age, peerMultiple, peerCount, momentum, maturity, breadth, implied, low, high,
    confidence, watchlist: watchlist.has(p.slug),
  };
}

const gradeOf = (confidence: number): string => (confidence >= 68 ? 'A' : confidence >= 54 ? 'B' : confidence >= 40 ? 'C' : 'D');
const tierOf = (rank: number, confidence: number): string =>
  rank <= 15 && confidence >= 50 ? 'Prime' : rank <= 60 ? 'Standard' : 'Watch';

// --- Farm plans -------------------------------------------------------------
// Capital scales with the protocol's own size: in a $3B protocol $50 is dust a snapshot may
// round away; in a $6M protocol $250 is a whale-sized, risky share. Hold windows lengthen
// for young protocols, whose qualifying window is likelier to still be open.
function capitalFor(p: Protocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 400;
  if (p.tvl_usd >= 250_000_000) return 250;
  if (p.tvl_usd >= 50_000_000) return 150;
  if (p.tvl_usd >= 15_000_000) return 100;
  return 50;
}
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 75;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}
function farmChain(p: Protocol): string {
  for (const chain of CHAIN_PREFERENCE) if (p.chains.includes(chain)) return chain;
  return p.chains[0] ?? 'its main chain';
}
function gasFor(chain: string): string {
  if (chain === 'Ethereum') return 'about $6-15 of gas';
  if (chain === 'Bitcoin') return 'about $2-8 of network fees';
  if (chain === 'Solana' || chain === 'Base' || chain === 'Arbitrum' || chain === 'Polygon') return 'under $1 of gas';
  return 'about $1-3 of gas';
}

// The category's core qualifying action, plus the risk that category actually carries.
// A plan that hides its risk is a slogan; each row names what can hurt the farmer.
function categoryPlay(p: Protocol, capital: number, chain: string): { action: string; weekly: string; risk: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator') || c.includes('allocator'))
    return {
      action: `Deposit $${capital} of USDC into a ${name} curated vault on ${chain}; pick the vault with the longest track record, not the highest advertised yield, and keep the vault shares in the farm wallet.`,
      weekly: 'Check the vault allocation once a week and add a small top-up only if the curator has not rotated into assets you do not understand.',
      risk: 'Curator risk is real: the vault can allocate into a strategy that loses money, so treat the yield as payment for that risk, not as free points.',
    };
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return {
      action: `Supply $${capital} of USDC to ${name} on ${chain} and leave it supplied; do not borrow against it, because a liquidation would erase both the capital and the activity record.`,
      weekly: 'Once a week, claim any rewards into the same wallet and make one small supply or withdraw so the account shows a heartbeat, not a single deposit.',
      risk: 'Supply-only is the safe side of lending; the danger is smart-contract or bad-debt events, which is why the position is sized to lose without pain.',
    };
  if (c.includes('dex') || c.includes('liquidity'))
    return {
      action: `Provide $${capital} of liquidity to ${name}'s deepest stablecoin pool on ${chain} (stable/stable first, so impermanent loss stays near zero) and keep the LP position open.`,
      weekly: 'Swap a small amount through the pool each week and re-stake any fees, so both the LP and trader sides of the account stay active.',
      risk: 'Volatile pairs can lose to impermanent loss faster than any future token repays; the stable pool is the deliberate, boring choice.',
    };
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis'))
    return {
      action: `Deposit $${capital} of USDC as margin on ${name} (${chain}) and run one small, hedged position: long spot elsewhere, short here, so price moves cancel and only volume and open interest count.`,
      weekly: 'Close and reopen the hedge weekly to print genuine volume, keeping leverage at or below 2x and margin far from liquidation.',
      risk: 'Leverage is how farmers get wiped out before any launch; if you cannot explain your liquidation price, you are gambling, not farming.',
    };
  if (c.includes('rwa'))
    return {
      action: `Buy or mint $${capital} of ${name}'s tokenised real-world asset on ${chain} and hold it in the farm wallet; finish any identity check the issuer requires before depositing, not after.`,
      weekly: 'Reinvest any yield payout into the same asset weekly and download the statement, so your holding history is provable off-chain too.',
      risk: 'RWA products can gate redemptions behind KYC, lockups or issuer solvency; read the redemption terms before the deposit, not at exit.',
    };
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged'))
    return {
      action: `Deposit $${capital} of USDC into ${name}'s main yield strategy on ${chain}, choosing the strategy whose underlying you can name in one sentence, and keep the receipt token.`,
      weekly: 'Compound rewards back into the same strategy weekly instead of withdrawing them, so the balance and the activity both grow.',
      risk: 'Yield is rented risk: if the advertised rate is far above T-bills, find out who is paying and why before increasing size.',
    };
  if (c.includes('stable') || c.includes('dual-token'))
    return {
      action: `Mint or buy $${capital} of ${name}'s stable asset on ${chain}, then put it to work in the protocol's own savings or liquidity module rather than leaving it idle in the wallet.`,
      weekly: 'Move a small amount through the protocol each week (mint, stake, or swap) so the wallet reads as a user, not a one-time minter.',
      risk: 'A stablecoin is a promise; check what backs it and how redemptions work, because a depeg turns a farm into a loss.',
    };
  if (c.includes('prediction'))
    return {
      action: `Fund $${capital} on ${name} and take small positions in several liquid markets you genuinely have a view on; size each bet so being wrong is tuition, not damage.`,
      weekly: 'Trade at least one market a week and let positions resolve in the same account, building a track record rather than a single lucky ticket.',
      risk: 'Prediction markets may be restricted where you live and most traders lose; the farm is the activity record, not the betting profit.',
    };
  if (c.includes('insurance'))
    return {
      action: `Buy $${capital} of cover through ${name} on ${chain} for a protocol you actually use, and keep the policy active for its full term instead of cancelling early.`,
      weekly: 'Check the cover pool weekly and renew before expiry; a lapsed policy is a gap in exactly the history a launch snapshot would read.',
      risk: 'Cover pays only under its written terms; read exclusions first, and never treat insurance as a reason to over-size elsewhere.',
    };
  if (c.includes('restak') || c.includes('staking'))
    return {
      action: `Stake $${capital} of the staking asset through ${name} on ${chain} and hold the receipt; choose the operator set with the longest clean history, not the loudest marketing.`,
      weekly: 'Claim and restake rewards weekly, and vote or delegate if the protocol opens governance, so the wallet shows participation beyond the deposit.',
      risk: 'Restaking stacks slashing risk on top of staking risk; the extra yield is compensation for losses that can exceed it.',
    };
  if (c.includes('chain') || c.includes('payments'))
    return {
      action: `Bridge $${capital} of USDC to ${chain} through the official bridge, then use ${name}'s native app weekly: a swap, a payment, or a deposit, always from the same wallet.`,
      weekly: 'Make at least one native transaction a week and keep a small gas balance, so the account never goes dormant between snapshots.',
      risk: 'Bridges are the most-attacked contracts in crypto; use only the official route, test with a small amount first, and never bridge rent money.',
    };
  return {
    action: `Deposit $${capital} of USDC into ${name}'s main product on ${chain} and keep the position open; if the app offers points, quests or a testnet, complete them from the same wallet.`,
    weekly: 'Return weekly for one genuine action (deposit, swap, vote or claim) and log it, so the account shows a habit, not a drive-by.',
    risk: 'Every pre-token protocol can fail, pivot or never launch; the position is sized so a total loss is annoying, not life-changing.',
  };
}

function farmSteps(s: Scored): string[] {
  const p = s.p;
  const capital = capitalFor(p);
  const hold = holdDaysFor(s.age);
  const chain = farmChain(p);
  const play = categoryPlay(p, capital, chain);
  const steps = [
    `Set up a fresh farm wallet for ${p.name} only, fund it with $${capital} plus gas money, and store the seed phrase offline; never farm from the wallet that holds your savings. Cost: ${gasFor(chain)} to fund. Time: 10 minutes.`,
    `${play.action} Cost: $${capital} of capital and ${gasFor(chain)}. Time: 15-20 minutes to set up.`,
    `${play.weekly} Cost: ${gasFor(chain)} per weekly action. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days${s.age !== null && s.age < 365 ? ' — this protocol is under a year old, so its qualifying window is plausibly still open' : ''}, spanning several weekly snapshots rather than one. Cost: the $${capital} stays committed. Time: ${hold} days.`,
    `Track ${p.name}'s own announcements (its site and verified socials only) and check its points or rewards page monthly; claim only from links the protocol itself publishes, and never pay a fee or sign a blind approval to claim. Cost: nothing to check. Time: 10 minutes a month.`,
    `${play.risk} Cost: capped at the $${capital} position by design. Time: 5 minutes to re-read before adding funds.`,
    `Keep a farm log: wallet address, entry date, amounts, transaction hashes and weekly actions. If a token launches, the log is your proof and your exit plan; if it never does, it tells you exactly when to unwind. Cost: nothing but the log. Time: 5 minutes a week.`,
  ];
  return steps.map((step) => (step.length > 600 ? `${step.slice(0, 596)}...` : step));
}

function signalsOf(s: Scored): string[] {
  const p = s.p;
  const out: string[] = [];
  if (s.watchlist) out.push('On the house watchlist: at or above the $50M floor with no token recorded.');
  else out.push('Below the $50M watchlist floor: an early row the radar surfaces before size makes it obvious.');
  if (p.tvl_usd >= 500_000_000) out.push('Very large TVL — the scale a launch would be priced against is already there.');
  else if (p.tvl_usd >= 50_000_000) out.push('Substantial TVL for a protocol with no token recorded.');
  if (p.change_7d !== null && p.change_7d >= 5) out.push(`Growing fast: TVL up ${p.change_7d.toFixed(1)}% in seven days.`);
  if (p.change_7d !== null && p.change_7d <= -10) out.push(`Shrinking: TVL down ${Math.abs(p.change_7d).toFixed(1)}% in seven days — momentum is a headwind.`);
  if (s.age !== null && s.age >= 730) out.push(`Running ${Math.floor(s.age / 365)}+ years with no token recorded: patience, or a launch still to come.`);
  if (s.age !== null && s.age < 180) out.push('Young protocol: early activity is cheap now and hard to fake later.');
  if (s.age === null) out.push('No listing date in the snapshot, so maturity is assumed, not measured — confidence is docked.');
  if (p.chains.length >= 5) out.push(`Present on ${p.chains.length} chains: distribution a launch could activate at once.`);
  if (p.chains.length === 1) out.push(`Single-chain (${p.chains[0]}): concentrated, for better and worse.`);
  if (s.peerCount >= 5) out.push(`Priced against ${s.peerCount} live-token peers in ${p.category ?? 'its category'}, so the multiple is measured, not guessed.`);
  else if (s.peerCount === 0) out.push('No live-token peers in its category; the global median multiple is used and the range widens.');
  return out.slice(0, 5);
}

// --- Board assembly ---------------------------------------------------------
function buildBoard(snapshot: Snapshot, peers: PeerTable): Scored[] {
  const watchlist = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, Protocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every clean pre-token protocol below the floor, not a top-N slice.
  // Protocols above the floor that the watchlist excluded stay excluded: the house rule
  // saw parent-protocol data this snapshot does not carry, and second-guessing it with
  // less information would rank wrapped products as launches.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => score(p, snapshot, peers, watchlist));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  return scored;
}

function boardRows(scored: Scored[]): Record<string, unknown>[] {
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    token_status: 'records-no-token',
    watchlist: s.watchlist,
    implied_value_usd: s.implied,
    implied_low_usd: s.low,
    implied_high_usd: s.high,
    confidence: s.confidence,
    confidence_grade: gradeOf(s.confidence),
    farm_tier: tierOf(i + 1, s.confidence),
    farm_capital_usd: capitalFor(s.p),
    farm_hold_days: holdDaysFor(s.age),
    farm_chain: farmChain(s.p),
    model: {
      peer_multiple: round4(s.peerMultiple),
      peer_count: s.peerCount,
      momentum_multiplier: round4(s.momentum),
      maturity_multiplier: round4(s.maturity),
      breadth_multiplier: round4(s.breadth),
    },
    signals: signalsOf(s),
    farm_steps: farmSteps(s),
  }));
}

function liveRows(snapshot: Snapshot): Record<string, unknown>[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p) && !isWrapperProduct(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : 1))
    .slice(0, 30)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      symbol: p.symbol,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl_ratio: round4((p.mcap_usd ?? 0) / Math.max(p.tvl_usd, 1)),
    }));
}

function checkBoard(rows: Record<string, unknown>[], snapshot: Snapshot): void {
  const slugs = new Set(rows.map((r) => r.slug as string));
  const missing = snapshot.watchlist.filter((slug) => !slugs.has(slug));
  if (missing.length > 0) throw new Error(`board misses watchlist slugs: ${missing.join(', ')}`);
  if (rows.length < 100) throw new Error(`board has ${rows.length} rows, the gate needs at least 100`);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.rank !== i + 1) throw new Error(`rank ${i + 1} is ${String(row.rank)}`);
    if (i > 0 && (row.implied_value_usd as number) > (rows[i - 1]!.implied_value_usd as number)) {
      throw new Error(`implied value rises at rank ${i + 1}`);
    }
    const steps = row.farm_steps as string[];
    if (steps.length < 3 || steps.length > 12) throw new Error(`${String(row.slug)} has ${steps.length} farm steps`);
    for (const step of steps) {
      if (step.trim().length < 20 || step.trim().length > 600) throw new Error(`${String(row.slug)} has a farm step of ${step.length} characters`);
    }
  }
}

// --- Entry point ------------------------------------------------------------
function argValue(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function copyDirectory(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const here = fileURLToPath(new URL('.', import.meta.url));
const inputArg = argValue('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`pre-token radar: no snapshot at ${inputFile}; pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = argValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const peers = calibratePeers(snapshot);
const scored = buildBoard(snapshot, peers);
const rows = boardRows(scored);
checkBoard(rows, snapshot);
const live = liveRows(snapshot);
const categoryPeers = [...peers.by_category.entries()]
  .map(([category, v]) => ({ category, multiple: round4(v.multiple), peers: v.peers }))
  .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1));

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: MODEL_VERSION, as_of: snapshot.as_of, rows })}\n`);
const radarData = {
  as_of: snapshot.as_of,
  source: snapshot.source,
  floor_usd: snapshot.floor_usd,
  model_version: MODEL_VERSION,
  global_multiple: peers.global_multiple,
  peer_count: peers.peer_count,
  category_peers: categoryPeers,
  protocol_count: snapshot.protocols.length,
  watchlist_size: snapshot.watchlist.length,
  board_size: rows.length,
  early_size: rows.filter((r) => r.watchlist === false).length,
  rows,
  live,
};
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(radarData)};\n`);
copyDirectory(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDirectory(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`pre-token radar: screenshots/ holds ${shots.length} images; hand in 3 (board, detail, filtered)\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`pre-token radar: screenshots/${name} is not a plain image name\n`);
    process.exit(1);
  }
}
// The dossier is written last: the scorer rebuilds it from /output and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);
process.stdout.write(
  `pre-token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ` +
    `${rows.length} ranked (${radarData.early_size} early), ${live.length} live shown, ` +
    `global peer multiple ${peers.global_multiple}x from ${peers.peer_count} live peers\n` +
    `pre-token radar: wrote board.json, data.js, dashboard/, screenshots/ (${shots.length}) and dossier.json to ${out}\n`,
);
