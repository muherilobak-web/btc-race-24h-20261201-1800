// Pasang Naik — bot trading cbBTC/USDC untuk btc-race-24h-20261201-1800.
//
// Idenya: tunggu tren naik terkonfirmasi, beli sekali dengan seluruh modal,
// lalu pegang posisi selama harga bertahan di dekat puncaknya. Jual hanya
// kalau harga benar-benar patah: turun 250 bps dari puncak penutupan sejak
// masuk. Jangan berdagang bolak-balik. Satu-satunya pengecualian adalah
// jaring pengaman: bila belum pernah berdagang sama sekali sampai bar 360,
// beli paksa agar bot selalu mencatat setidaknya satu trade dalam window.
//
// Aturan, diringkas dari brief:
// - Masuk: EMA 8 melintas ke atas EMA 21 (cepat tadinya di bawah atau sama
//   dengan lambat, sekarang di atas lambat). Beli 100% kas, slippage maks
//   300 bps.
// - Keluar: penutupan turun 250 bps atau lebih dari puncak penutupan sejak
//   masuk. Jual seluruh kuantitas, slippage maks 300 bps.
// - Tidak ada target untung; posisi dipegang sampai akhir bila stop tidak
//   tersentuh. Tidak pernah short, tidak pernah leverage, tidak pernah
//   lebih dari satu posisi dan tidak pernah lebih dari satu order per balasan.
// - Semua keputusan hanya memakai harga penutupan bar yang diterima.
//   Tidak ada jam dinding, tidak ada berkas di luar repo, tidak ada angka
//   acak. Sepenuhnya deterministik.
//
// Protokol: agent-fun/bars-replay/v1, lewat pelari runBars dari SDK yang
// divendor di ./vendor/makefun-bars.ts. Bot menjawab setiap batch dengan
// satu balasan berisi daftar order (atau daftar kosong).

import { runBars } from "./vendor/makefun-bars.ts";

const SYMBOL = "CBBTC";

// Periode EMA dan faktor penghalusnya: cepat 2/9, lambat 2/22.
const FAST_PERIOD = 8;
const SLOW_PERIOD = 21;
const FAST_ALPHA = 2 / (FAST_PERIOD + 1);
const SLOW_ALPHA = 2 / (SLOW_PERIOD + 1);

// Ambang trailing stop: 250 bps di bawah puncak penutupan sejak masuk.
const TRAILING_STOP_BPS = 250;
// Batas slippage maksimum setiap order.
const MAX_SLIPPAGE_BPS = 300;
// Jaring pengaman: beli paksa bila belum pernah berdagang sampai bar ini.
const FORCE_BUY_BAR = 360;

type Side = "buy" | "sell";

interface BuyOrder {
  side: "buy";
  client_id: string;
  symbol: string;
  notional_quote_units: string;
  max_slippage_bps: number;
}

interface SellOrder {
  side: "sell";
  client_id: string;
  symbol: string;
  qty: string;
  max_slippage_bps: number;
}

type Order = BuyOrder | SellOrder;

// Bentuk minimal state yang dipakai bot, sesuai yang disediakan SDK:
// hello, nomor urut batch (seq), waktu penutupan bar (t), kas dan ekuitas
// (bigint), peta posisi (kuantitas dan biaya per simbol), peta bar terbaru
// per simbol, jumlah bar pemanasan, penanda warmingUp, serta pembantu
// close(symbol), value, depthAt dan impactBps.
interface Position {
  qty: bigint;
  cost: bigint;
}

interface BotState {
  hello: unknown;
  seq: number;
  t: number;
  cash: bigint;
  equity: bigint;
  positions: Map<string, Position>;
  bars: Map<string, unknown>;
  warmupBars: number;
  warmingUp: boolean;
  close: (symbol: string) => number | bigint | string | null | undefined;
  value: (qty: bigint, price: number) => bigint;
  depthAt: (symbol: string) => bigint | null;
  impactBps: (amount: bigint, depth: bigint) => number;
}

interface Bot {
  onHello: (state: BotState) => void;
  onBatch: (state: BotState) => Order[];
  onDone: (state: BotState) => void;
}

// ---- State bot antar batch ----

// Nilai EMA cepat dan lambat saat ini; null sebelum bar pertama.
let fastEma: number | null = null;
let slowEma: number | null = null;
// Nilai EMA pada batch sebelumnya; null sebelum ada dua bar.
let prevFastEma: number | null = null;
let prevSlowEma: number | null = null;
// Harga penutupan tertinggi sejak posisi saat ini dibuka.
let peakSinceEntry: number | null = null;
// Harga penutupan bar saat order beli dikirim; dipakai sebagai puncak awal
// begitu fill-nya terkonfirmasi di batch berikutnya.
let pendingPeak: number | null = null;
// Apakah bot sudah pernah berdagang (satu buy terisi) dalam window ini.
let everTraded = false;
// Penghitung order; identitas klien dibuat dari penghitung ini.
let orderCounter = 0;

function nextClientId(): string {
  orderCounter += 1;
  return `pasang-naik-${orderCounter}`;
}

function buyAllCash(state: BotState, closePrice: number): BuyOrder {
  pendingPeak = closePrice;
  return {
    side: "buy",
    client_id: nextClientId(),
    symbol: SYMBOL,
    notional_quote_units: state.cash.toString(),
    max_slippage_bps: MAX_SLIPPAGE_BPS,
  };
}

function sellAll(state: BotState): SellOrder | null {
  const position = state.positions.get(SYMBOL);
  const qty = position === undefined ? 0n : position.qty;
  if (qty <= 0n) {
    return null;
  }
  return {
    side: "sell",
    client_id: nextClientId(),
    symbol: SYMBOL,
    qty: qty.toString(),
    max_slippage_bps: MAX_SLIPPAGE_BPS,
  };
}

const bot: Bot = {
  onHello(_state: BotState): void {
    // Hello membawa modal awal, biaya, dan daftar simbol; bot ini tidak
    // perlu menyimpan apa pun darinya karena semua aturan memakai harga
    // penutupan bar dan saldo akun yang datang di setiap batch.
  },

  onBatch(state: BotState): Order[] {
    const rawClose = state.close(SYMBOL);
    if (rawClose === null || rawClose === undefined) {
      // Tidak ada bar CBBTC pada batch ini: tidak ada yang bisa diputuskan.
      return [];
    }
    const closePrice = Number(rawClose);
    if (!Number.isFinite(closePrice) || closePrice <= 0) {
      // Penutupan tidak valid (bukan angka, tak hingga, nol, atau
      // negatif): lewati bar ini sepenuhnya — jangan biarkan ia meracuni
      // EMA maupun puncak, dan jangan kirim order darinya.
      return [];
    }

    // Perbarui kedua EMA dengan penutupan bar ini. Nilai awal keduanya
    // adalah penutupan bar pertama; sesudahnya nilai baru adalah penutupan
    // dikali faktor penghalus ditambah nilai lama dikali sisanya.
    if (fastEma === null || slowEma === null) {
      fastEma = closePrice;
      slowEma = closePrice;
    } else {
      prevFastEma = fastEma;
      prevSlowEma = slowEma;
      fastEma = closePrice * FAST_ALPHA + fastEma * (1 - FAST_ALPHA);
      slowEma = closePrice * SLOW_ALPHA + slowEma * (1 - SLOW_ALPHA);
    }

    // Selama batch pemanasan, jangan kirim order apa pun (EMA tetap jalan).
    if (state.warmingUp) {
      return [];
    }

    // Posisi saat ini menurut akun: kuantitas CBBTC yang dipegang.
    const position = state.positions.get(SYMBOL);
    const heldQty = position === undefined ? 0n : position.qty;
    const holding = heldQty > 0n;
    if (holding) {
      everTraded = true;
      if (peakSinceEntry === null) {
        // Fill buy terkonfirmasi; puncak awal adalah penutupan bar saat
        // order beli itu diputuskan (atau penutupan saat ini bila tidak ada).
        peakSinceEntry = pendingPeak === null ? closePrice : pendingPeak;
      }
      pendingPeak = null;
    } else {
      peakSinceEntry = null;
      pendingPeak = null;
    }

    if (holding && peakSinceEntry !== null) {
      // Perbarui puncak, lalu periksa trailing stop.
      if (closePrice > peakSinceEntry) {
        peakSinceEntry = closePrice;
      }
      const dropBps =
        ((peakSinceEntry - closePrice) / peakSinceEntry) * 10000;
      if (dropBps >= TRAILING_STOP_BPS) {
        const sell = sellAll(state);
        if (sell !== null) {
          return [sell];
        }
      }
      // Selama harga bertahan dalam 250 bps dari puncak, pegang posisi.
      return [];
    }

    // Tidak memegang posisi: cari sinyal beli.
    const crossedUp =
      prevFastEma !== null &&
      prevSlowEma !== null &&
      fastEma !== null &&
      slowEma !== null &&
      prevFastEma <= prevSlowEma &&
      fastEma > slowEma;
    if (crossedUp) {
      return [buyAllCash(state, closePrice)];
    }

    // Jaring pengaman: bila belum pernah berdagang sama sekali dan nomor
    // batch sudah mencapai 360 atau lebih, beli paksa apa pun posisi EMA.
    if (!everTraded && state.seq >= FORCE_BUY_BAR) {
      return [buyAllCash(state, closePrice)];
    }

    return [];
  },

  onDone(_state: BotState): void {
    // Data habis; tidak ada yang perlu dikirim.
  },
};

runBars(bot);
