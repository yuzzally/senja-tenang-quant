// Senja Tenang Quant - sandbox entrypoint (Node 22, stdlib only).
// The live bot runs outside the sandbox; here we only publish the
// bind-by-receipt file so the house can read the signed window snapshot.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const botDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const src = join(botDir, 'PREDICTED.json');

// Validate before copying: a malformed bind file scores zero, so fail loud.
const doc = JSON.parse(readFileSync(src, 'utf8')) as {
  handle?: unknown;
  order?: { client_order_id?: unknown };
  receipt?: { signature?: unknown };
};
const nonce = doc.order?.client_order_id;
if (typeof doc.handle !== 'string' || doc.handle.length === 0) {
  throw new Error('PREDICTED.json: missing handle');
}
if (typeof nonce !== 'string' || !/^mf1:[a-z2-7]{40}$/.test(nonce)) {
  throw new Error('PREDICTED.json: bind nonce shape invalid');
}
if (typeof doc.receipt?.signature !== 'string' || doc.receipt.signature.length === 0) {
  throw new Error('PREDICTED.json: missing receipt signature');
}

mkdirSync(outDir, { recursive: true });
copyFileSync(src, join(outDir, 'PREDICTED.json'));
console.log(`bind published for @${doc.handle}`);
