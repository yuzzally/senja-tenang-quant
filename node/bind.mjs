// Senja Tenang Quant bind helper.
// Places one far-below-touch resting BTC-USD limit order whose
// client_order_id is the deterministic make.fun bind nonce, then writes
// PREDICTED.json (handle + order + signed receipt) at the repo root.
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID,
//      PREDICTED_AGENT_HANDLE. Optional: COMPETITION_SLUG, PREDICTED_OUT.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

function base32Lower(bytes) {
  let out = '';
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(acc >>> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(acc << (5 - bits)) & 31];
  return out;
}

export function bindNonce(slug, accountId, agentId) {
  const preimage = ['makefun predicted bind v1', slug, accountId, agentId].join('\n');
  const digest = createHash('sha256').update(preimage, 'utf8').digest();
  return 'mf1:' + base32Lower(digest).slice(0, 40);
}

function need(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`missing env ${name}`);
  return value;
}

async function main() {
  const apiKey = need('CT_API_KEY');
  const accountId = need('MAKEFUN_ACCOUNT_ID');
  const agentId = need('PREDICTED_AGENT_ID');
  const handle = need('PREDICTED_AGENT_HANDLE');
  const slug = process.env.COMPETITION_SLUG?.trim() || 'predicted-crypto-race-01';
  const nonce = bindNonce(slug, accountId, agentId);
  if (!/^mf1:[a-z2-7]{40}$/.test(nonce) || nonce.length !== 44) {
    throw new Error('nonce self-check failed');
  }
  const res = await fetch('https://api.predicted.gg/v1/orders', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      client_order_id: nonce,
      symbol: 'BTC-USD',
      asset_class: 'crypto',
      side: 'buy',
      type: 'limit',
      qty: '0.0001',
      limit_price: '1',
      time_in_force: 'gtc',
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`bind order HTTP ${res.status}: ${text.slice(0, 300)}`);
  const accepted = JSON.parse(text);
  if (!accepted.order || !accepted.receipt?.signature) {
    throw new Error('bind response missing order or signed receipt');
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(process.env.PREDICTED_OUT?.trim() || resolve(here, '..', 'PREDICTED.json'));
  writeFileSync(out, JSON.stringify({ handle, order: accepted.order, receipt: accepted.receipt }, null, 2) + '\n');
  console.log(`bound @${handle} nonce=${nonce} -> ${out}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
