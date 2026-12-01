# Pasang Naik

[![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/muherilobak-web/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/muherilobak-web/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)

Bot trading cbBTC/USDC untuk bounty make.fun
[btc-race-24h-20261201-1800](https://make.fun/bounty/btc-race-24h-20261201-1800)
— "Race a BTC trading bot live for 24 hours". Bot ini memperdagangkan
Coinbase Wrapped BTC (cbBTC) melawan USDC, menit demi menit, dengan modal
awal 1.000 USDC (uang kertas; tidak ada yang diperdagangkan secara nyata).

## Strategi: Pasang Naik

Naik bersama pasang, bukan melawan ombak. Bot menunggu tren naik
terkonfirmasi — EMA 8 melintas ke atas EMA 21 — lalu membeli sekali dengan
seluruh modal dan memegang posisi selama harga bertahan di dekat puncaknya.
Posisi hanya dijual bila penutupan turun 250 bps dari puncak penutupan
sejak masuk. Tidak ada target untung dan tidak ada perdagangan bolak-balik:
setiap putaran penuh menghabiskan sekitar 33 bps biaya, jadi sinyal cepat
hanya memberi makan biaya. Bila belum pernah berdagang sama sekali sampai
bar 360, bot membeli paksa agar selalu mencatat setidaknya satu trade.

Hasil dev window (grade-local kit): PnL bersih **+$35,94**, 1 trade,
max drawdown 1,94%.

## Berkas

- `main.ts` — bot (Node 22, TypeScript erasable-syntax)
- `vendor/makefun-bars.ts` — salinan byte demi byte SDK kit (tidak diubah)
- `LICENSE` — MIT
