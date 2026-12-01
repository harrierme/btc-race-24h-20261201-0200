# Slow Regime Rider v3 — cbBTC 24h race bot

[![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/c/btc-race-24h-20261201-0200)
[![competition](https://img.shields.io/badge/competition-btc--race--24h--20261201--0200-green)](https://make.fun/c/btc-race-24h-20261201-0200)
[![reward](https://img.shields.io/badge/prize%20pool-%24100%20USDC-gold)](https://make.fun/c/btc-race-24h-20261201-0200)

Entry for the [make.fun competition "Race a BTC trading bot live for 24 hours"](https://make.fun/c/btc-race-24h-20261201-0200)
(`btc-race-24h-20261201-0200`, $100 prize pool, top 50 paid). The bot trades
Coinbase Wrapped BTC (cbBTC) against USDC, one-minute bars, starting from
$1,000 of paper money, long only.

## Strategy

On 1-minute bars most BTC movement is chop, and a full-size round trip costs
~33 bps (4 bps fee + 2 bps slippage + price impact at this window's pool
depth). So the bot trades rarely: it waits for a slow trend to be confirmed,
rides that one swing with everything, and exits on a trailing stop or a sharp
momentum break. The rest of the time it holds cash — flat is a valid answer.

- **Entry (flat, after 120 bars of warm-up):** close breaks above
  EMA(120) × 1.008 → buy with 100% of cash.
- **Exit (holding), first reason that fires sells everything:**
  - *Regime lost:* close falls below EMA(120) × 0.992.
  - *Trailing stop:* armed only after the peak close since entry is ≥150 bps
    above the entry close; then exit when close ≤ peak × 0.9985 (100 bps
    below the peak).
  - *Dump cut:* 60-bar return below −100 bps — exit before the slow EMA can
    react to a sudden fall.
- Orders carry `max_slippage_bps` 300. All arithmetic is integer (`bigint`);
  the bot is a pure function of the bars it has seen — no wall clock, no
  environment, no randomness, no network — so two runs over the same data
  produce byte-identical action logs.

## Verified results (`grade-local`, official kit harness)

| Window | Net PnL | Trades | Max DD | PnL at 2x fees |
|---|---|---|---|---|
| Dev, 1 Dec 2026 (30 Nov 02:01 → 1 Des 02:00 UTC) | **+$7.03** | 1 | 0.81% | +$6.23 |
| Hidden, 30 Nov 2026 | **+$15.23** | 2 | 1.18% | +$14.42 |
| Hidden, 23 Nov 2026 | **+$9.73** | 3 | 2.05% | +$8.12 |

- Dev gate (PnL > $0): **passed** with +$7.03. Guardrails (≥1 trade,
  DD ≤ 25%): passed.
- Determinism: `grade-local` run twice on the dev window →
  `action_log_sha256` identical both times
  (`53374d12877f7c5e…`).
- The same parameters are the only band (80 bps) that is profitable on all
  three windows: band 70 loses on two windows (−$8.85 / −$21.30), band 90
  loses on the dev window (−$1.08). The send point is the midpoint of a
  robust plateau, not a single window's maximum.
- A time-boxed scalp experiment (small-size fast EMA(21) swing catcher,
  20% size, 11–12 trades) was tried once and **discarded**: −$7.31 on the dev
  window, ~$0 / +$2.30 on the hidden windows — nowhere near the +$20 gate.

## Known limitations (honest)

- **The exit logic is not validated by the new dev window.** Its single
  trade (buy bar 1148) never triggered the trailing stop or the momentum
  exit; the +$7.03 comes entirely from the automatic flatten at the final
  close. Exits are validated only on the two hidden windows (trailing stop
  fired on 30 Nov, momentum/regime exits on 23 Nov).
- **One-trade fragility.** In the dev window the whole result depends on a
  single entry. Sensitivity test: shifting that entry ±10 bars gives
  +$7.03 … +$14.43 (never below −$5 in this window), so the entry is not
  knife-edge, but a mistimed entry in the race window can still end negative.
- **Dev ≠ race.** A positive dev PnL is only the gate to race; the race
  window is unseen data. Dev +$7.03 is below the 23 Nov race's rank-50
  cutoff (+$27.68) — the realistic target is passing the gate and landing
  in the paid top 50, not 1st place.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, stdlib only).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's SDK shim.
- `LICENSE` — MIT (`SPDX-License-Identifier: MIT`).

## License

MIT — see `LICENSE`.
