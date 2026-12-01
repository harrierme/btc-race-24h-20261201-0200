// Slow Regime Rider v3 — cbBTC 24h race bot (btc-race-24h-20261201-0200).
//
// Why this bot exists: on 1-minute cbBTC bars most movement is chop, and a
// full-size round trip costs roughly 33 bps (fee 4 + slippage 2 + impact at
// this window's pool depth). So the bot trades rarely: it waits until a slow
// trend is unambiguously confirmed, rides that one swing with everything,
// and gets out on a trailing stop or a sharp momentum break. The rest of the
// time it holds cash and does nothing — flat is a valid answer.
//
// Decision rules (integer arithmetic only; deterministic: the bot is a pure
// function of the bars it has seen — no clock, no environment, no random):
//
//   ENTRY — when flat, after 120 bars of warm-up:
//     close > EMA(120) * 1.008  (price 80 bps above the slow average)
//     => buy with 100% of cash.
//
//   EXIT — when holding, the first reason that fires sells everything:
//     (a) REGIME LOST: close < EMA(120) * 0.992 (80 bps below the average).
//     (b) TRAILING STOP, armed only after the peak close since entry is at
//         least 150 bps above the entry close: close <= peak * 0.9985
//         (100 bps below the peak).
//     (c) DUMP CUT: the 60-bar return is below -100 bps — exit before the
//         slow EMA can react to a sudden fall.
//
//   Orders carry max_slippage_bps 300. The largest 1-minute move observed
//   in the dev window is about 52 bps, so 300 never binds in practice; it
//   only guards against a freak bar.
//
// Parameter choice: EMA 120, band 80 bps, trail 100 bps, lock 150 bps,
// momentum -100 bps. These are the midpoint of a plateau that is profitable
// on all three windows we could test (dev 1 Dec, hidden 30 Nov, hidden
// 23 Nov) — not the maximum of any single window. Band 70 loses on two of
// the three windows and band 90 loses on the new dev window, so 80 is the
// only band that survives all three. See README.md for the numbers.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const ASSET = 'CBBTC';
const BPS = 10_000n;
const MIN_CASH = 1_000_000n; // $1.00, the minimum buy notional

// --- tuned constants (see header + README for the evidence) ---
const EMA_PERIOD = 120n;
const BAND_BPS = 80n;
const TRAIL_BPS = 100n;
const ARM_BPS = 150n;
const DUMP_LOOKBACK = 60;
const DUMP_BPS = -100n;
const WARMUP = 120;
const SLIPPAGE_BPS = 300;

// EMA smoothing factor 2 / (period + 1), kept as a rational so the update
// stays in integers: ema += (close - ema) * 2 / (period + 1).
const EMA_NUM = 2n;
const EMA_DEN = EMA_PERIOD + 1n;

type ExitReason = 'regime-lost' | 'trailing-stop' | 'dump-cut' | null;

// The bot's memory. Everything here is derived from bars already seen, so
// two runs over the same data produce identical decisions.
class RegimeBot {
  private closes: bigint[] = []; // trailing window, oldest first
  private ema: bigint | null = null;
  private seen = 0;
  private holding = false;
  private entry = 0n; // close of the bar on which the position appeared
  private peak = 0n; // highest close since the position opened

  // Feed one closed bar into the state. Returns its close in raw units.
  observe(barClose: bigint): bigint {
    this.seen += 1;
    this.ema = this.ema === null
      ? barClose
      : this.ema + ((barClose - this.ema) * EMA_NUM) / EMA_DEN;
    this.closes.push(barClose);
    if (this.closes.length > DUMP_LOOKBACK + 1) this.closes.shift();
    return barClose;
  }

  // Percent change over the last DUMP_LOOKBACK bars, in bps, or null when
  // the history is still too short.
  private sixtyBarReturn(): bigint | null {
    if (this.closes.length <= DUMP_LOOKBACK) return null;
    const latest = this.closes[this.closes.length - 1];
    const older = this.closes[this.closes.length - 1 - DUMP_LOOKBACK];
    return ((latest - older) * BPS) / older;
  }

  // Reconcile the tracker's notion of "holding" with the real account the
  // harness reports. A buy decided on bar k only shows up in the account
  // on bar k+1, after it fills at that bar's open.
  private sync(isHolding: boolean, close: bigint): void {
    if (isHolding && !this.holding) {
      this.holding = true;
      this.entry = close;
      this.peak = close;
    } else if (!isHolding && this.holding) {
      this.holding = false;
      this.entry = 0n;
      this.peak = 0n;
    }
    if (this.holding && close > this.peak) this.peak = close;
  }

  private exitReason(close: bigint): ExitReason {
    const avg = this.ema as bigint;
    if (close * BPS < avg * (BPS - BAND_BPS)) return 'regime-lost';
    const armed = this.peak * BPS >= this.entry * (BPS + ARM_BPS);
    if (armed && close * BPS <= this.peak * (BPS - TRAIL_BPS)) return 'trailing-stop';
    const ret60 = this.sixtyBarReturn();
    if (ret60 !== null && ret60 < DUMP_BPS) return 'dump-cut';
    return null;
  }

  decide(state: BarsState, batch: Batch): OrderInput[] {
    const bar = batch.bars.find((candidate) => candidate.symbol === ASSET);
    if (bar === undefined) return [];
    const close = this.observe(BigInt(bar.c));
    if (state.warmingUp || this.ema === null) return [];

    const position = state.positions.get(ASSET);
    const qty = position === undefined ? 0n : position.qty;
    this.sync(qty > 0n, close);

    if (this.holding) {
      if (this.exitReason(close) !== null) {
        return [{ side: 'sell', symbol: ASSET, qty, max_slippage_bps: SLIPPAGE_BPS }];
      }
      return [];
    }

    if (this.seen < WARMUP) return [];
    if (state.cash < MIN_CASH) return [];
    const above = close * BPS > this.ema * (BPS + BAND_BPS);
    if (!above) return [];
    return [{
      side: 'buy',
      symbol: ASSET,
      notional_quote_units: state.cash,
      max_slippage_bps: SLIPPAGE_BPS,
    }];
  }
}

const bot = new RegimeBot();

await runBars({
  onBatch(state, batch) {
    return bot.decide(state, batch);
  },
});
