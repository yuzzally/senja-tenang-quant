// Senja Tenang Quant, bot live untuk predicted-crypto-race-01.
//
// Cara mikirnya sederhana. Skor race memakai MPPM gamma 10, jadi
// guncangan nilai portofolio dihukum jauh lebih berat daripada
// keuntungan kecil dihargai. Karena itu bot ini sengaja pelan:
// posisi kecil, masuk bertahap, dan berhenti begitu target satu
// split sudah terkunci. Bukan bot buat ngejar jackpot.
//
// Aturan yang dijaga kode ini:
//   * Keranjang cuma BTC-USD, ETH-USD, SOL-USD.
//   * Plafon gross 15% ekuitas saat pasar tenang, turun linear
//     sampai 6% ketika volatilitas 1 jam mendekati batasnya.
//   * Profit lock per split 12 jam: sentuh +0,30%, tutup semua
//     posisi, lalu diam sampai split berikutnya.
//   * Rem darurat: turun -0,40% dari titik tertinggi split,
//     tutup semua dan berhenti ambil risiko di split itu.
//   * Masuk per tahap, maksimal 1,25% ekuitas per simbol per putaran.
//   * Gerbang tren EMA12 di atas EMA36 pada candle 5 menit Coinbase,
//     plus gerbang volatilitas: lewati simbol yang bergerak lebih
//     dari 2,5% dalam sejam terakhir.
//   * Stop per simbol -1,5% dari harga masuk rata-rata, tanpa
//     averaging down.
//   * Semua order diberi tag mf1.<commit8>.<n> dan nomor urutnya
//     disimpan ke disk, jadi restart tidak memakai ulang tag lama.
//
// Env wajib: CT_API_KEY, RACE_COMMIT8.
// Env opsional: ONCE=1, POLL_SEC, STATE_FILE, TRADE_SYMBOLS.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BASIS_API = "https://api.predicted.gg";
const CANDLE_URL = "https://api.exchange.coinbase.com/products";

const ATURAN = {
  plafonTenang: 0.15, // gross maksimum saat volatilitas nol
  plafonGanas: 0.06, // gross maksimum saat volatilitas di batas
  tahapMasuk: 0.0125, // notional baru per simbol per putaran
  batasVolSejam: 0.025, // di atas 2,5%/1h tidak buka posisi
  kunciUntung: 0.003, // +0,30% per split, selesai
  remTurun: 0.004, // -0,40% dari puncak split, berhenti
  stopSimbol: 0.015, // -1,5% dari harga masuk rata-rata
  notionalMinimum: 50, // di bawah ini tidak worth order
};

const DAFTAR_SIMBOL = (process.env.TRADE_SYMBOLS || "BTC-USD,ETH-USD,SOL-USD")
  .split(",")
  .map((potong) => potong.trim())
  .filter((potong) => potong.length > 0);

function envWajib(nama) {
  const isi = process.env[nama]?.trim();
  if (!isi) throw new Error(`env ${nama} belum diisi`);
  return isi;
}

const kunciApi = envWajib("CT_API_KEY");
const commit8 = envWajib("RACE_COMMIT8").toLowerCase();
if (!/^[0-9a-f]{8}$/.test(commit8)) {
  throw new Error("RACE_COMMIT8 harus 8 karakter hex pertama commit submit");
}

// Keadaan yang harus selamat dari restart: nomor tag berikutnya,
// ekuitas awal split, puncak ekuitas split, dan split yang sudah
// dikunci oleh profit lock atau rem darurat.
const folderIni = dirname(fileURLToPath(import.meta.url));
const berkasKeadaan =
  process.env.STATE_FILE || resolve(folderIni, "..", "bot-state.json");
const keadaan = existsSync(berkasKeadaan)
  ? JSON.parse(readFileSync(berkasKeadaan, "utf8"))
  : { seq: 1, split: null, ekuitasAwalSplit: null, puncakSplit: null, splitDikunci: null };

function simpanKeadaan() {
  writeFileSync(berkasKeadaan, `${JSON.stringify(keadaan, null, 2)}\n`);
}

async function panggilApi(jalur, opsi = {}) {
  const jawaban = await fetch(`${BASIS_API}${jalur}`, {
    ...opsi,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${kunciApi}`,
      ...(opsi.headers || {}),
    },
  });
  const teks = await jawaban.text();
  if (!jawaban.ok) {
    throw new Error(`HTTP ${jawaban.status} ${jalur}: ${teks.slice(0, 300)}`);
  }
  return JSON.parse(teks);
}

// Harga penutup candle 5 menit dari Coinbase publik, urut lama ke baru.
// Ambil 48 candle terakhir, cukup untuk EMA36 dan volatilitas sejam.
async function hargaPenutup(simbol) {
  const url = `${CANDLE_URL}/${simbol}/candles?granularity=300`;
  const jawaban = await fetch(url, { headers: { accept: "application/json" } });
  if (!jawaban.ok) throw new Error(`candle ${simbol} HTTP ${jawaban.status}`);
  const baris = await jawaban.json(); // [waktu, low, high, open, close, volume], terbaru dulu
  return baris
    .slice(0, 48)
    .map((r) => Number(r[4]))
    .reverse();
}

function rataBergerakEksponensial(nilai, rentang) {
  const bobot = 2 / (rentang + 1);
  let hasil = nilai[0];
  for (let i = 1; i < nilai.length; i += 1) {
    hasil += bobot * (nilai[i] - hasil);
  }
  return hasil;
}

// Volatilitas terealisasi sejam terakhir dari return log candle 5 menit.
function volatilitasSejam(penutup) {
  const ekor = penutup.slice(-13);
  let jumlahKuadrat = 0;
  for (let i = 1; i < ekor.length; i += 1) {
    const ret = Math.log(ekor[i] / ekor[i - 1]);
    jumlahKuadrat += ret * ret;
  }
  return Math.sqrt(jumlahKuadrat);
}

// Pasar tenang boleh pakai plafon penuh. Makin liar, plafon
// menyusut mendekati lantai 6% secara linear terhadap batas vol.
function plafonGross(vol) {
  const porsi = Math.min(1, Math.max(0, vol / ATURAN.batasVolSejam));
  return ATURAN.plafonTenang - porsi * (ATURAN.plafonTenang - ATURAN.plafonGanas);
}

async function kirimOrder(order) {
  const tag = `mf1.${commit8}.${keadaan.seq}`;
  keadaan.seq += 1;
  simpanKeadaan(); // simpan dulu, supaya tag tidak pernah terpakai dua kali
  const diterima = await panggilApi("/v1/orders", {
    method: "POST",
    body: JSON.stringify({
      client_order_id: tag,
      asset_class: "crypto",
      time_in_force: "gtc",
      ...order,
    }),
  });
  const ukuran = order.notional ? `$${order.notional}` : order.qty;
  console.log(
    `${order.side} ${order.symbol} ${ukuran} tag=${tag} status=${diterima.order?.status ?? "accepted"}`,
  );
  return diterima;
}

async function tutupSemua(posisi, alasan) {
  for (const p of posisi) {
    const jumlah = Number(p.qty ?? 0);
    if (jumlah > 0) {
      await kirimOrder({ symbol: p.symbol, side: "sell", type: "market", qty: String(jumlah) });
    }
  }
  console.log(`semua posisi ditutup: ${alasan}`);
}

// Race dinilai dalam dua split 12 jam UTC: 00-12Z dan 12-24Z.
function namaSplit(waktu) {
  const tanggal = waktu.toISOString().slice(0, 10);
  return tanggal + (waktu.getUTCHours() < 12 ? "A" : "B");
}

async function satuPutaran() {
  const akun = await panggilApi("/v1/account");
  const ekuitas = Number(akun.equity ?? akun.cash ?? 0);
  if (!(ekuitas > 0)) throw new Error("ekuitas akun tidak terbaca");

  const dokumenPosisi = await panggilApi("/v1/positions");
  const posisi = (dokumenPosisi.items ?? dokumenPosisi.positions ?? []).filter(
    (p) => Number(p.qty ?? 0) !== 0,
  );

  const split = namaSplit(new Date());
  if (keadaan.split !== split) {
    keadaan.split = split;
    keadaan.ekuitasAwalSplit = ekuitas;
    keadaan.puncakSplit = ekuitas;
  }
  keadaan.puncakSplit = Math.max(keadaan.puncakSplit ?? ekuitas, ekuitas);
  simpanKeadaan();
  console.log(`ekuitas=${ekuitas.toFixed(2)} split=${split} posisi=${posisi.length}`);

  if (keadaan.splitDikunci === split) {
    console.log("split ini sudah dikunci, bot diam menunggu split berikutnya");
    return;
  }

  const hasilSplit = ekuitas / keadaan.ekuitasAwalSplit - 1;
  if (hasilSplit >= ATURAN.kunciUntung) {
    await tutupSemua(posisi, `profit lock +${(hasilSplit * 100).toFixed(2)}%`);
    keadaan.splitDikunci = split;
    simpanKeadaan();
    return;
  }
  if (ekuitas <= keadaan.puncakSplit * (1 - ATURAN.remTurun)) {
    await tutupSemua(posisi, "rem drawdown -0,40% dari puncak split");
    keadaan.splitDikunci = split;
    simpanKeadaan();
    return;
  }

  const posisiPerSimbol = new Map(posisi.map((p) => [p.symbol, p]));
  let grossTerpakai = 0;
  for (const p of posisi) {
    const hargaTanda = Number(p.mark_price ?? p.avg_entry_price ?? 0);
    grossTerpakai += Math.abs(Number(p.qty ?? 0) * hargaTanda);
  }

  for (const simbol of DAFTAR_SIMBOL) {
    const penutup = await hargaPenutup(simbol);
    const hargaKini = penutup[penutup.length - 1];
    const vol = volatilitasSejam(penutup);
    const plafon = plafonGross(vol) * ekuitas;
    const milik = posisiPerSimbol.get(simbol);
    const jumlah = Number(milik?.qty ?? 0);
    const hargaMasuk = Number(milik?.avg_entry_price ?? 0);

    // Stop dulu sebelum mikir nambah. Posisi yang sudah jebol
    // -1,5% ditutup, tidak ditambal.
    if (jumlah > 0 && hargaMasuk > 0 && hargaKini <= hargaMasuk * (1 - ATURAN.stopSimbol)) {
      await kirimOrder({ symbol: simbol, side: "sell", type: "market", qty: String(jumlah) });
      grossTerpakai -= jumlah * hargaKini;
      continue;
    }

    const trenNaik =
      rataBergerakEksponensial(penutup, 12) > rataBergerakEksponensial(penutup, 36);
    if (!trenNaik || vol > ATURAN.batasVolSejam) {
      console.log(`${simbol} lewati trenNaik=${trenNaik} vol1h=${(vol * 100).toFixed(2)}%`);
      continue;
    }

    const ruang = plafon - grossTerpakai;
    const notional = Math.min(ATURAN.tahapMasuk * ekuitas, ruang);
    if (notional < ATURAN.notionalMinimum) {
      console.log(`${simbol} lewati ruang=$${ruang.toFixed(2)} plafon=$${plafon.toFixed(2)}`);
      continue;
    }
    await kirimOrder({
      symbol: simbol,
      side: "buy",
      type: "market",
      notional: notional.toFixed(2),
    });
    grossTerpakai += notional;
  }
}

async function jalankan() {
  console.log(`Senja Tenang Quant jalan: simbol=${DAFTAR_SIMBOL.join(",")} commit8=${commit8}`);
  await satuPutaran();
  if (process.env.ONCE === "1") return;
  const jedaMs = Math.max(30, Number(process.env.POLL_SEC || 300)) * 1000;
  for (;;) {
    await new Promise((selesai) => setTimeout(selesai, jedaMs));
    try {
      await satuPutaran();
    } catch (galat) {
      console.error(`putaran gagal: ${galat.message}`);
    }
  }
}

jalankan().catch((galat) => {
  console.error(galat.message);
  process.exit(1);
});
