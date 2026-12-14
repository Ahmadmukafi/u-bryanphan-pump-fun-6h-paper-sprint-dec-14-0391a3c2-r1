// Selective momentum-breakout paper bot for pump.fun bonding curves.
// Idea: do not chase a coin on its first green candles. Wait until buy flow
// has stayed dominant across many separate trades and many distinct buyers,
// the curve already holds real SOL depth, and price is holding near its
// high well above where it started. Confirm that picture on three separate
// slots before spending anything, keep each position small, and leave fast
// when the move stalls, fades, or has paid enough. One attempt per coin, so
// capital keeps rotating into fresh names instead of re-trading a loser.
import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);

// Entry filters.
const MIN_AGE_SLOTS = 60; // let the launch scramble settle first
const MAX_AGE_SLOTS = 12_000; // stale curves rarely restart cleanly
const MIN_REAL_SOL = 2; // depth: also keeps the 1%-of-reserve cap usable
const MIN_TRADES = 6;
const MIN_BUYERS = 4;
const RECENT_TRADES = 25;
const MIN_RECENT_BUY_SHARE = 0.58; // share of recent volume that is buys
const MIN_RECENT_BUYS = 5;
const MIN_RISE_FROM_LOW = 1.25; // price at least +25% over its seen low
const MAX_RISE_FROM_LOW = 6; // beyond this the move is already spent
const NEAR_HIGH = 0.88; // price still within 8% of its seen high
const CONFIRMATIONS = 2; // separate slots the full picture must hold
const CONFIRM_GAP_SLOTS = 10;

// Sizing and exits.
const MAX_POSITION_SOL = 0.5;
const MIN_POSITION_SOL = 0.03;
const RESERVE_FRACTION = 0.0095; // stay under the 100bps-of-reserve cap
const TAKE_PROFIT = 1.25;
const STOP_LOSS = 0.88;
const TRAIL_ARM = 1.18; // once +18%, protect the gain
const TRAIL_DROP = 0.9; // exit 10% below the best price seen in trade
const MAX_HOLD_SLOTS = 2_000; // recycle the position slot quickly
const FADE_BUY_SHARE = 0.4; // recent flow flipped to sellers
const NO_BUY_AFTER_SEC = 19_800; // final window is 6h; stop entries at 5.5h
const EXIT_ALL_AFTER_SEC = 21_240; // flatten by 5.9h, before the harness does

interface RecentTrade {
  buy: boolean;
  sol: number;
}

interface Coin {
  firstSlot: number;
  createdSlot: number | null;
  trades: number;
  buyers: Set<string>;
  recent: RecentTrade[];
  lowPrice: number;
  highPrice: number;
  price: number;
  confirms: number;
  lastConfirmSlot: number;
  attempted: boolean;
  complete: boolean;
}

interface Holding {
  entrySlot: number;
  entryPrice: number;
  peakPrice: number;
}

const coins = new Map<string, Coin>();
const holdings = new Map<string, Holding>();
let firstBlockTime: number | null = null;
let elapsedSec = 0;

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return (Number(virtualQuote) / Number(virtualToken)) * 1e6;
}

function coinFor(mint: string, slot: number): Coin {
  let coin = coins.get(mint);
  if (!coin) {
    coin = {
      firstSlot: slot,
      createdSlot: null,
      trades: 0,
      buyers: new Set<string>(),
      recent: [],
      lowPrice: Number.POSITIVE_INFINITY,
      highPrice: 0,
      price: 0,
      confirms: 0,
      lastConfirmSlot: -CONFIRM_GAP_SLOTS,
      attempted: false,
      complete: false,
    };
    coins.set(mint, coin);
  }
  return coin;
}

function observe(batch: Batch): Set<string> {
  const touched = new Set<string>();
  for (const event of batch.events) {
    if (event.block_time !== null) {
      if (firstBlockTime === null) firstBlockTime = event.block_time;
      elapsedSec = Math.max(elapsedSec, event.block_time - firstBlockTime);
    }
    const coin = coinFor(event.mint, event.slot);
    touched.add(event.mint);
    if (event.event === 'CreateEvent') {
      coin.createdSlot = event.slot;
      coin.price = priceOf(BigInt(event.virtual_quote_reserves), BigInt(event.virtual_token_reserves));
      coin.lowPrice = Math.min(coin.lowPrice, coin.price);
      coin.highPrice = Math.max(coin.highPrice, coin.price);
    } else if (event.event === 'TradeEvent') {
      coin.trades += 1;
      if (event.is_buy) coin.buyers.add(event.user);
      coin.recent.push({ buy: event.is_buy, sol: Number(BigInt(event.quote_amount)) / SOL });
      if (coin.recent.length > RECENT_TRADES) coin.recent.shift();
      coin.price = priceOf(BigInt(event.virtual_quote_reserves), BigInt(event.virtual_token_reserves));
      if (coin.price > 0) {
        coin.lowPrice = Math.min(coin.lowPrice, coin.price);
        coin.highPrice = Math.max(coin.highPrice, coin.price);
      }
    } else {
      coin.complete = true;
    }
  }
  return touched;
}

function recentBuyShare(coin: Coin): { share: number; buys: number } {
  let buySol = 0;
  let sellSol = 0;
  let buys = 0;
  for (const trade of coin.recent) {
    if (trade.buy) {
      buySol += trade.sol;
      buys += 1;
    } else {
      sellSol += trade.sol;
    }
  }
  const total = buySol + sellSol;
  return { share: total > 0 ? buySol / total : 0, buys };
}

function pendingMints(state: BotState): Set<string> {
  const mints = new Set<string>();
  for (const pending of state.pending.values()) mints.add(pending.order.mint);
  return mints;
}

function exitOrders(state: BotState, batch: Batch, pending: Set<string>): OrderInput[] {
  const orders: OrderInput[] = [];
  for (const [mint, position] of state.positions) {
    const coin = coins.get(mint);
    const held = holdings.get(mint);
    if (!coin || coin.complete || pending.has(mint)) continue;
    if (coin.price <= 0) continue;
    if (!held) {
      holdings.set(mint, { entrySlot: batch.slot, entryPrice: coin.price, peakPrice: coin.price });
      continue;
    }
    held.peakPrice = Math.max(held.peakPrice, coin.price);
    const ratio = coin.price / held.entryPrice;
    const { share } = recentBuyShare(coin);
    const faded = coin.recent.length >= 12 && share < FADE_BUY_SHARE && ratio < 1.05;
    const trailing = held.peakPrice / held.entryPrice >= TRAIL_ARM && coin.price <= held.peakPrice * TRAIL_DROP;
    const timedOut = batch.slot - held.entrySlot >= MAX_HOLD_SLOTS;
    if (
      ratio >= TAKE_PROFIT ||
      ratio <= STOP_LOSS ||
      trailing ||
      faded ||
      timedOut ||
      elapsedSec >= EXIT_ALL_AFTER_SEC
    ) {
      orders.push({
        side: 'sell',
        mint,
        token_amount: position.token_amount,
        max_slippage_bps: 1500,
      });
      holdings.delete(mint);
    }
  }
  // Forget bookkeeping for positions the harness already closed.
  for (const mint of [...holdings.keys()]) {
    if (!state.positions.has(mint) && !pending.has(mint)) holdings.delete(mint);
  }
  return orders;
}

interface Candidate {
  mint: string;
  score: number;
  sizeSol: number;
  price: number;
}

function entryCandidates(state: BotState, batch: Batch, touched: Set<string>, pending: Set<string>): Candidate[] {
  if (elapsedSec >= NO_BUY_AFTER_SEC) return [];
  const candidates: Candidate[] = [];
  for (const mint of touched) {
    const coin = coins.get(mint);
    const curve = state.curves.get(mint);
    if (!coin || !curve || coin.complete || coin.attempted) continue;
    if (state.positions.has(mint) || pending.has(mint)) continue;
    const age = batch.slot - (coin.createdSlot ?? coin.firstSlot);
    const realSol = Number(curve.real_quote_reserves) / SOL;
    const { share, buys } = recentBuyShare(coin);
    const rise = coin.lowPrice > 0 && Number.isFinite(coin.lowPrice) ? coin.price / coin.lowPrice : 0;
    const qualifies =
      age >= MIN_AGE_SLOTS &&
      age <= MAX_AGE_SLOTS &&
      realSol >= MIN_REAL_SOL &&
      coin.trades >= MIN_TRADES &&
      coin.buyers.size >= MIN_BUYERS &&
      share >= MIN_RECENT_BUY_SHARE &&
      buys >= MIN_RECENT_BUYS &&
      rise >= MIN_RISE_FROM_LOW &&
      rise <= MAX_RISE_FROM_LOW &&
      coin.price >= coin.highPrice * NEAR_HIGH;
    if (!qualifies) {
      coin.confirms = 0;
      continue;
    }
    if (batch.slot - coin.lastConfirmSlot >= CONFIRM_GAP_SLOTS) {
      coin.confirms += 1;
      coin.lastConfirmSlot = batch.slot;
    }
    if (coin.confirms < CONFIRMATIONS) continue;
    const sizeSol = Math.min(MAX_POSITION_SOL, realSol * RESERVE_FRACTION);
    if (sizeSol < MIN_POSITION_SOL) continue;
    const score = share * Math.log1p(realSol) * Math.min(rise, 3) * Math.log1p(coin.buyers.size);
    candidates.push({ mint, score, sizeSol, price: coin.price });
  }
  candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
  return candidates;
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    const touched = observe(batch);
    const pending = pendingMints(state);
    const orders = exitOrders(state, batch, pending);

    const openSlots = state.hello.caps.max_open_positions - state.committedPositionCount();
    const buysWanted = Math.max(0, openSlots); // a pending sell does not free a position slot yet
    if (buysWanted > 0 && orders.length < state.hello.caps.max_orders_per_batch) {
      let freeCash = Number(state.freeCashLamports()) / SOL;
      for (const candidate of entryCandidates(state, batch, touched, pending)) {
        if (orders.filter((o) => o.side === 'buy').length >= buysWanted) break;
        if (orders.length >= state.hello.caps.max_orders_per_batch) break;
        if (candidate.sizeSol + 0.001 > freeCash) continue;
        const coin = coins.get(candidate.mint);
        if (!coin) continue;
        coin.attempted = true;
        holdings.set(candidate.mint, {
          entrySlot: batch.slot,
          entryPrice: candidate.price,
          peakPrice: candidate.price,
        });
        freeCash -= candidate.sizeSol + 0.001;
        orders.push({
          side: 'buy',
          mint: candidate.mint,
          quote_lamports: BigInt(Math.floor(candidate.sizeSol * SOL)),
          max_slippage_bps: 800,
        });
      }
    }
    return orders;
  },
});
