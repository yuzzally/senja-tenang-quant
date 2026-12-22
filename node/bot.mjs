// Senja Tenang Quant - live crypto bot for predicted-crypto-race-01.
//
// Idea, in one line: gamma=10 punishes variance about five times harder
// than it rewards return, so the winning shape is small, steady, and
// finished early - not a lottery ticket held to the bell.
//
// How this version improves on a plain capped-momentum bot:
//   1. Volatility-scaled gross cap. The 15% ceiling is only used when
//      realized 1h volatility is calm; as vol rises the cap slides down
//      toward 6%, so exposure shrinks exactly when the MPPM variance
//      penalty would bite hardest.
//   2. Split-aware profit lock. Scoring uses two 12h splits. Once equity
//      is up +0.30% inside a split we flatten and sit out the rest of
//      that split, banking a positive split instead of giving it back.
//   3. Hard drawdown halt at -0.40% from the session high-water mark:
//      flatten everything and stop for the split.
//   4. Trend + vol gates per symbol (EMA12 vs EMA36 on 5m candles,
//      1h realized vol ceiling), staged entries of 1.25% of equity,
//      per-symbol stop at -1.5% from average entry.
//   5. Every order tagged mf1.<commit8>.<n> with a persisted counter,
//      so restarts never reuse a tag.
//
// Env: CT_API_KEY, RACE_COMMIT8. Optional: ONCE=1, POLL_SEC,
//      STATE_FILE, TRADE_SYMBOLS (default BTC-USD,ETH-USD,SOL-USD).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://api.predicted.gg';
const SYMBOLS = (process.env.TRADE_SYMBOLS || 'BTC-USD,ETH-USD,SOL-USD')
  .split(',').map((s) => s.trim()).filter(Boolean);
const GROSS_CEILING = 0.15;      // never above 15% of equity, all symbols
const GROSS_FLOOR = 0.06;        // vol-scaled cap bottoms out here
const TRANCHE = 0.0125;          // 1.25% of equity per staged entry
const VOL_CEILING_1H = 0.025;    // skip entries above 2.5% hourly vol
const PROFIT_LOCK = 0.003;       // +0.30% in a split: bank it
const DRAWDOWN_HALT = 0.004;     // -0.40% from high-water: stop
const SYMBOL_STOP = 0.015;       // -1.5% per symbol from avg entry

const here = dirname(fileURLToPath(import.meta.url));
const stateFile = process.env.STATE_FILE || resolve(here, '..', 'bot-state.json');
const state = existsSync(stateFile)
  ? JSON.parse(readFileSync(stateFile, 'utf8'))
  : { seq: 1, splitStartEquity: null, splitKey: null, highWater: null, haltedSplit: null };
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');

function need(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`missing env ${name}`);
  return value;
}
const apiKey = need('CT_API_KEY');
const commit8 = need('RACE_COMMIT8').toLowerCase();
if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

// Public 5-minute candles from Coinbase Exchange (no key needed).
async function candles(symbol) {
  const url = `https://api.exchange.coinbase.com/products/${symbol}/candles?granularity=300`;
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`candles HTTP ${res.status} for ${symbol}`);
  const rows = await res.json(); // [time, low, high, open, close, volume], newest first
  return rows.slice(0, 48).map((r) => Number(r[4])).reverse();
}

function ema(values, span) {
  const k = 2 / (span + 1);
  let out = values[0];
  for (const v of values.slice(1)) out = v * k + out * (1 - k);
  return out;
}

// Realized volatility over the last hour of 5m closes, as a fraction.
function hourlyVol(closes) {
  const tail = closes.slice(-13);
  let sumSq = 0;
  for (let i = 1; i < tail.length; i++) {
    const r = Math.log(tail[i] / tail[i - 1]);
    sumSq += r * r;
  }
  return Math.sqrt(sumSq);
}

// Calm tape earns the full ceiling; a wild tape is traded at the floor.
function volScaledCap(vol) {
  const t = Math.min(1, Math.max(0, vol / VOL_CEILING_1H));
  return GROSS_CEILING - t * (GROSS_CEILING - GROSS_FLOOR);
}

async function placeOrder(order) {
  const tag = `mf1.${commit8}.${state.seq}`;
  state.seq += 1;
  save();
  const accepted = await api('/v1/orders', {
    method: 'POST',
    body: JSON.stringify({ client_order_id: tag, asset_class: 'crypto', time_in_force: 'gtc', ...order }),
  });
  console.log(`${order.side} ${order.symbol} ${order.notional ? '$' + order.notional : order.qty} tag=${tag} status=${accepted.order?.status ?? 'accepted'}`);
  return accepted;
}

async function flatten(positions, why) {
  for (const p of positions) {
    const qty = Number(p.qty ?? 0);
    if (qty > 0) {
      await placeOrder({ symbol: p.symbol, side: 'sell', type: 'market', qty: String(qty) });
    }
  }
  console.log(`flattened: ${why}`);
}

function splitKey(now) {
  // Two 12h UTC splits per race day: 00-12Z and 12-24Z.
  return now.toISOString().slice(0, 10) + (now.getUTCHours() < 12 ? 'A' : 'B');
}

async function tick() {
  const account = await api('/v1/account');
  const equity = Number(account.equity ?? account.cash ?? 0);
  if (!(equity > 0)) throw new Error('equity unavailable');
  const posDoc = await api('/v1/positions');
  const positions = (posDoc.items ?? posDoc.positions ?? []).filter((p) => Number(p.qty ?? 0) !== 0);
  const key = splitKey(new Date());
  if (state.splitKey !== key) {
    state.splitKey = key;
    state.splitStartEquity = equity;
    state.highWater = equity;
    save();
  }
  state.highWater = Math.max(state.highWater ?? equity, equity);
  save();
  console.log(`equity=${equity.toFixed(2)} split=${key} positions=${positions.length}`);

  if (state.haltedSplit === key) {
    console.log('halted for this split (profit lock or drawdown); standing aside');
    return;
  }
  const splitReturn = equity / state.splitStartEquity - 1;
  if (splitReturn >= PROFIT_LOCK) {
    await flatten(positions, `profit lock +${(splitReturn * 100).toFixed(2)}%`);
    state.haltedSplit = key;
    save();
    return;
  }
  if (equity <= state.highWater * (1 - DRAWDOWN_HALT)) {
    await flatten(positions, 'drawdown halt');
    state.haltedSplit = key;
    save();
    return;
  }

  const held = new Map(positions.map((p) => [p.symbol, p]));
  let gross = 0;
  for (const p of positions) {
    gross += Math.abs(Number(p.qty ?? 0) * Number(p.mark_price ?? p.avg_entry_price ?? 0));
  }

  for (const symbol of SYMBOLS) {
    const closes = await candles(symbol);
    const price = closes[closes.length - 1];
    const vol = hourlyVol(closes);
    const cap = volScaledCap(vol) * equity;
    const pos = held.get(symbol);
    const qty = Number(pos?.qty ?? 0);
    const avgEntry = Number(pos?.avg_entry_price ?? 0);

    if (qty > 0 && avgEntry > 0 && price <= avgEntry * (1 - SYMBOL_STOP)) {
      await placeOrder({ symbol, side: 'sell', type: 'market', qty: String(qty) });
      gross -= qty * price;
      continue;
    }
    const trending = ema(closes, 12) > ema(closes, 36);
    if (!trending || vol > VOL_CEILING_1H) {
      console.log(`${symbol} skip trend=${trending} vol1h=${(vol * 100).toFixed(2)}%`);
      continue;
    }
    const room = cap - gross;
    const notional = Math.min(TRANCHE * equity, room);
    if (notional < 50) {
      console.log(`${symbol} skip room=$${room.toFixed(2)} cap=$${cap.toFixed(2)}`);
      continue;
    }
    await placeOrder({ symbol, side: 'buy', type: 'market', notional: notional.toFixed(2) });
    gross += notional;
  }
}

async function main() {
  console.log(`Senja Tenang Quant live: symbols=${SYMBOLS.join(',')} commit8=${commit8}`);
  await tick();
  if (process.env.ONCE === '1') return;
  const pollMs = Math.max(30, Number(process.env.POLL_SEC || 300)) * 1000;
  for (;;) {
    await new Promise((r) => setTimeout(r, pollMs));
    try {
      await tick();
    } catch (err) {
      console.error(`tick error: ${err.message}`);
    }
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
