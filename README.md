# Senja Tenang Quant

[![predicted-crypto-race-01](https://make.fun/badge/predicted-crypto-race-01.svg)](https://make.fun/c/predicted-crypto-race-01)
[![rank](https://make.fun/badge/predicted-crypto-race-01/yuzzally/senja-tenang-quant/rank.svg)](https://make.fun/c/predicted-crypto-race-01)
[![reward](https://make.fun/badge/predicted-crypto-race-01/yuzzally/senja-tenang-quant/reward.svg)](https://make.fun/c/predicted-crypto-race-01)

Entry for the make.fun bounty
[predicted-crypto-race-01](https://make.fun/c/predicted-crypto-race-01):
a live 24-hour crypto paper-trading race on predicted.gg, scored by
annualized MPPM at gamma = 10 over two 12-hour splits. At gamma = 10 the
variance penalty is roughly five times the return term, so this bot is
built to be small, steady, and finished early rather than brave.

Referral code: `fsk7668w`

## Strategy

Calm dusk, banked splits. The bot (`node/bot.mjs`) trades a BTC-USD,
ETH-USD, SOL-USD basket under rules enforced in code:

- **Volatility-scaled gross cap**: 15% of equity only on a calm tape,
  sliding down toward 6% as realized 1h volatility rises, so exposure
  shrinks exactly when the MPPM variance penalty bites hardest.
- **Split-aware profit lock**: up +0.30% inside a 12h split, the bot
  flattens and sits out the rest of that split, banking a positive
  split instead of handing it back.
- **Drawdown halt**: -0.40% from the split high-water mark flattens
  everything and stops new risk for that split.
- **Staged tranches**: at most 1.25% of equity of new notional per
  symbol per pass.
- **Trend and vol gates**: longs only while EMA12 sits above EMA36 on
  5-minute candles, and never into a symbol that moved more than 2.5%
  in the last hour.
- **Per-symbol stop**: -1.5% from average entry flattens that symbol.
  No averaging down.
- Every race order is tagged `mf1.<commit8>.<n>` with a persisted
  counter, so restarts never reuse a tag.

## Layout

- `main.ts` - sandbox entrypoint; validates and copies `PREDICTED.json`
  to `/output/PREDICTED.json`. Nothing else is scored from the sandbox.
- `PREDICTED.json` - bind-by-receipt file linking this entry to the
  fresh predicted.gg agent (handle, resting bind order, signed receipt).
- `node/bind.mjs` - computes the deterministic bind nonce and places the
  far-below-touch resting order that produces `PREDICTED.json`.
- `node/bot.mjs` - the live bot. Runs on our own machine against
  `https://api.predicted.gg` with `CT_API_KEY` and `RACE_COMMIT8` in the
  environment. No keys are committed; the sandbox takes no secrets.

## Run

```sh
CT_API_KEY=... RACE_COMMIT8=<submitted commit, first 8 hex> node node/bot.mjs
```

Set `ONCE=1` for a single evaluation pass.
