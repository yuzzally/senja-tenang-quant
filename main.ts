// Senja Tenang Quant, entrypoint sandbox.
// Trading live jalan di luar sandbox. Tugas file ini cuma satu:
// pastikan berkas pengikat akun (PREDICTED.json) bentuknya benar,
// lalu salin ke folder output supaya bisa dibaca penilai.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const sumberDir = process.env.MAKEFUN_BOT_DIR ?? "/bot";
const tujuanDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const berkasSumber = join(sumberDir, "PREDICTED.json");

type DokumenPengikat = {
  handle?: unknown;
  order?: { client_order_id?: unknown };
  receipt?: { signature?: unknown };
};

function gagal(pesan: string): never {
  throw new Error(`PREDICTED.json tidak lolos cek: ${pesan}`);
}

const dokumen = JSON.parse(
  readFileSync(berkasSumber, "utf8"),
) as DokumenPengikat;

if (typeof dokumen.handle !== "string" || dokumen.handle.trim() === "") {
  gagal("handle kosong");
}

const nonce = dokumen.order?.client_order_id;
if (typeof nonce !== "string" || !/^mf1:[a-z2-7]{40}$/.test(nonce)) {
  gagal("nonce pengikat harus mf1: diikuti 40 karakter base32 kecil");
}

const tandaTangan = dokumen.receipt?.signature;
if (typeof tandaTangan !== "string" || tandaTangan.trim() === "") {
  gagal("receipt belum bertanda tangan");
}

mkdirSync(tujuanDir, { recursive: true });
copyFileSync(berkasSumber, join(tujuanDir, "PREDICTED.json"));
console.log(`pengikat terbit untuk @${dokumen.handle}, nonce ${nonce.slice(0, 12)}...`);
