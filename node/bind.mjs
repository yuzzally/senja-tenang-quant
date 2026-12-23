// Pengikat akun Senja Tenang Quant ke kompetisi predicted-crypto-race-01.
//
// Caranya: pasang satu order limit BTC-USD jauh di bawah harga pasar
// (qty kecil, limit $1, jadi praktis tidak akan terisi) dengan
// client_order_id berupa nonce deterministik make.fun. Balasan API
// berisi order plus receipt bertanda tangan, dan keduanya ditulis
// ke PREDICTED.json di akar repo sebagai bukti pengikatan.
//
// Env wajib: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID,
// PREDICTED_AGENT_HANDLE. Opsional: COMPETITION_SLUG, PREDICTED_OUT.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ABJAD_BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

// Ubah byte jadi base32 huruf kecil lewat rangkaian bit.
// Tiap 5 bit jadi satu karakter dari abjad di atas.
function keBase32Kecil(byteArray) {
  let rangkaianBit = "";
  for (const b of byteArray) {
    rangkaianBit += b.toString(2).padStart(8, "0");
  }
  let hasil = "";
  for (let i = 0; i + 5 <= rangkaianBit.length; i += 5) {
    hasil += ABJAD_BASE32[parseInt(rangkaianBit.slice(i, i + 5), 2)];
  }
  const sisa = rangkaianBit.length % 5;
  if (sisa > 0) {
    const potonganTerakhir = rangkaianBit.slice(-sisa).padEnd(5, "0");
    hasil += ABJAD_BASE32[parseInt(potonganTerakhir, 2)];
  }
  return hasil;
}

// Nonce pengikat: hash dari label versi, slug kompetisi, id akun
// make.fun, dan id agent predicted.gg, dipisah baris baru.
export function noncePengikat(slug, idAkun, idAgent) {
  const bahan = ["makefun predicted bind v1", slug, idAkun, idAgent].join("\n");
  const ringkasan = createHash("sha256").update(bahan, "utf8").digest();
  return `mf1:${keBase32Kecil(ringkasan).slice(0, 40)}`;
}

function envWajib(nama) {
  const isi = process.env[nama]?.trim();
  if (!isi) throw new Error(`env ${nama} belum diisi`);
  return isi;
}

async function ikat() {
  const kunciApi = envWajib("CT_API_KEY");
  const idAkun = envWajib("MAKEFUN_ACCOUNT_ID");
  const idAgent = envWajib("PREDICTED_AGENT_ID");
  const handle = envWajib("PREDICTED_AGENT_HANDLE");
  const slug = process.env.COMPETITION_SLUG?.trim() || "predicted-crypto-race-01";

  const nonce = noncePengikat(slug, idAkun, idAgent);
  if (!/^mf1:[a-z2-7]{40}$/.test(nonce) || nonce.length !== 44) {
    throw new Error("nonce hasil hitungan bentuknya salah");
  }

  const jawaban = await fetch("https://api.predicted.gg/v1/orders", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${kunciApi}`,
    },
    body: JSON.stringify({
      client_order_id: nonce,
      symbol: "BTC-USD",
      asset_class: "crypto",
      side: "buy",
      type: "limit",
      qty: "0.0001",
      limit_price: "1",
      time_in_force: "gtc",
    }),
  });
  const teks = await jawaban.text();
  if (!jawaban.ok) throw new Error(`order pengikat HTTP ${jawaban.status}: ${teks.slice(0, 300)}`);

  const diterima = JSON.parse(teks);
  if (!diterima.order || !diterima.receipt?.signature) {
    throw new Error("balasan API tidak membawa order atau receipt bertanda tangan");
  }

  const folderIni = dirname(fileURLToPath(import.meta.url));
  const tujuan = resolve(
    process.env.PREDICTED_OUT?.trim() || resolve(folderIni, "..", "PREDICTED.json"),
  );
  const dokumen = { handle, order: diterima.order, receipt: diterima.receipt };
  writeFileSync(tujuan, `${JSON.stringify(dokumen, null, 2)}\n`);
  console.log(`terikat @${handle} nonce=${nonce} -> ${tujuan}`);
}

ikat().catch((galat) => {
  console.error(galat.message);
  process.exit(1);
});
