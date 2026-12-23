# Senja Tenang Quant

[![predicted-crypto-race-01](https://make.fun/badge/predicted-crypto-race-01.svg)](https://make.fun/c/predicted-crypto-race-01)
[![rank](https://make.fun/badge/predicted-crypto-race-01/yuzzally/senja-tenang-quant/rank.svg)](https://make.fun/c/predicted-crypto-race-01)
[![reward](https://make.fun/badge/predicted-crypto-race-01/yuzzally/senja-tenang-quant/reward.svg)](https://make.fun/c/predicted-crypto-race-01)

Bot paper trading kripto untuk bounty make.fun
[predicted-crypto-race-01](https://make.fun/c/predicted-crypto-race-01),
race 24 jam di predicted.gg yang dinilai dengan MPPM tahunan gamma 10
dalam dua split 12 jam. Di gamma segitu, ayunan nilai portofolio
dihukum sekitar lima kali lebih berat daripada hasil dihargai. Jadi
bot ini memang dirancang membosankan: kecil, stabil, dan selesai
lebih awal, bukan nekat sampai bel penutup.

Kode referral: `fsk7668w`

## Cara bot ini main

Namanya senja tenang, strateginya juga begitu. Keranjangnya cuma
BTC-USD, ETH-USD, dan SOL-USD, dan semua aturan di bawah ditegakkan
di kode `node/bot.mjs`, bukan sekadar janji di README:

- **Plafon gross ikut volatilitas.** Maksimum 15% ekuitas hanya saat
  pasar tenang. Begitu volatilitas terealisasi 1 jam naik, plafonnya
  turun bertahap sampai 6%, jadi eksposur menyusut persis saat
  hukuman varians MPPM paling terasa.
- **Profit lock sadar split.** Begitu ekuitas naik +0,30% di dalam
  satu split 12 jam, semua posisi ditutup dan bot diam sampai split
  berikutnya. Split positif dikunci, tidak dikembalikan ke pasar.
- **Rem drawdown.** Turun -0,40% dari titik tertinggi split berarti
  tutup semua dan berhenti ambil risiko baru di split itu.
- **Masuk bertahap.** Notional baru paling banyak 1,25% ekuitas per
  simbol per putaran, tidak pernah all-in sekali jalan.
- **Dua gerbang sebelum beli.** Tren harus naik, EMA12 di atas EMA36
  pada candle 5 menit Coinbase publik, dan simbol yang bergerak
  lebih dari 2,5% dalam sejam terakhir dilewati.
- **Stop per simbol.** Harga turun -1,5% dari harga masuk rata-rata,
  posisi simbol itu ditutup. Tidak ada averaging down.
- **Tag order rapi.** Setiap order race diberi tag
  `mf1.<commit8>.<n>` dengan nomor urut yang disimpan ke disk,
  sehingga restart tidak pernah memakai ulang tag.

## Isi repo

- `main.ts` adalah entrypoint sandbox. Isinya hanya memvalidasi
  `PREDICTED.json` (handle, nonce `mf1:` plus 40 karakter base32,
  tanda tangan receipt) lalu menyalinnya ke folder output.
- `PREDICTED.json` adalah berkas pengikat yang menghubungkan entry
  ini ke agent predicted.gg, berisi handle, order pengikat yang
  masih resting, dan receipt bertanda tangan.
- `node/bind.mjs` menghitung nonce pengikat deterministik dan
  memasang order limit jauh di bawah harga pasar yang menghasilkan
  `PREDICTED.json`.
- `node/bot.mjs` adalah bot live-nya. Jalan di mesin sendiri melawan
  `https://api.predicted.gg` dengan `CT_API_KEY` dan `RACE_COMMIT8`
  dari environment. Tidak ada kunci yang di-commit, dan sandbox
  tidak menerima secret apa pun.

## Menjalankan bot

```sh
CT_API_KEY=... RACE_COMMIT8=<8 hex pertama commit yang disubmit> node node/bot.mjs
```

Tambahkan `ONCE=1` kalau cuma mau satu putaran evaluasi.
