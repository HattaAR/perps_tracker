#!/usr/bin/env node
/**
 * HL·TRACK — Multi-Source Hyperliquid Mega-Whale Discovery & On-Chain Verifier
 *
 * Cara pakai:
 *   node scripts/find-whales.mjs
 *
 * Persyaratan:
 *   - Node.js 18+ (menggunakan built-in fetch, tanpa dependensi eksternal)
 *   - File `existing-wallets.json` harus berada di root proyek sebagai exclude list
 *
 * Output:
 *   - `new-whales-import.json` di root proyek (100% sesuai skema strict `WatchlistExportSchema` v1)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EXISTING_WALLETS_PATH = path.join(ROOT_DIR, 'existing-wallets.json');
const OUTPUT_JSON_PATH = path.join(ROOT_DIR, 'new-whales-import.json');

const HL_INFO_URL = 'https://api.hyperliquid.xyz/info';
const HL_LEADERBOARD_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';
const HL_VAULTS_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/vaults';

const ADDRESS_REGEX = /^0x[a-f0-9]{40}$/;

// Kriteria seleksi mega-whale aktif
const MIN_EQUITY_USD = 10_000_000;
const MIN_MARGIN_USED_USD = 500_000;
const MIN_NOTIONAL_POS_USD = 2_000_000;
const MAX_LEADERBOARD_STAGE_A = 400; // Periksa seluruh kandidat leaderboard >= $10M yang belum ada di existing-wallets.json
const MAX_FINAL_WALLETS = 28; // Target maksimal 20-30 wallet berkualitas

// Alamat vault protokol & sistem Hyperliquid yang wajib dikecualikan
const KNOWN_PROTOCOL_VAULTS = new Set([
  '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303', // Hyperliquidity Provider (HLP)
  '0x010461c14e146ac35fe42271bdc1134ee31c703a', // HLP Strategy A
  '0x31ca8395cf837de08b24da3f660e77761dfb974b', // HLP Strategy B
  '0x2e3d94f0562703b25c83308a05046ddaf9a8dd14', // HLP Liquidator
  '0x63c621a33714ec48660e32f2374895c8026a3a00', // HLP Child
  '0xb0a55f13d22f66e6d495ac98113841b2326e9540', // Known vault/high-activity check (also in existing)
  '0xfefefefefefefefefefefefefefefefefefefefe', // Assistance Fund
  '0x0000000000000000000000000000000000000000',
  '0x000000000000000000000000000000000000dead',
]);

// Stablecoins Hyperliquid Spot (nilai ~$1)
const STABLECOIN_SYMBOLS = new Set([
  'USDC',
  'USDT',
  'USDT0',
  'USDE',
  'USDS',
  'USDH',
  'USDXL',
  'FEUSD',
  'DAI',
  'PYUSD',
  'FDUSD',
  'USDP',
]);

/**
 * Kandidat eksternal yang dikumpulkan lintas sumber web publik
 * (Lookonchain, Onchain Lens, CoinGlass, Cryexc, Loris Tools, Arkham, Hypurrscan,
 * Hyperdash, Crypto.news, Bloomingbit, BeInCrypto, TradingView, Binance Square, CryptoCity).
 * Semua alamat tetap akan dicek ulang real-time ke API Hyperliquid & disaring terhadap `existing-wallets.json`.
 */
const EXTERNAL_WEB_CANDIDATES = [
  {
    address: '0x082e843a431aef031264dc232693dd710aedca88',
    alias: 'smartestmoney.hl',
    source: 'Onchain Lens / CoinGlass / Crypto.news',
    mmHint: false,
  },
  {
    address: '0xb83de012dba672c76a7dbbbf3e459cb59d7d6e36',
    alias: 'Abraxas Capital #1',
    source: 'Lookonchain / Arkham / Bloomingbit',
    mmHint: false,
  },
  {
    address: '0x5b5d51203a0f9079f8aeb098a6523a13f298c060',
    alias: 'Abraxas Capital #2',
    source: 'Lookonchain / CoinGlass',
    mmHint: false,
  },
  {
    address: '0x5078c2fbea2b2ad61bc840bc023e35fce56bedb6',
    alias: 'James Wynn',
    source: 'Lookonchain / CoinGlass / Cryexc',
    mmHint: false,
  },
  {
    address: '0x2ea18c23f72a4b6172c55b411823cdc5335923f4',
    alias: 'Bitcoin OG #1',
    source: 'Lookonchain / Binance Square',
    mmHint: false,
  },
  {
    address: '0xb317d2bc2d3d2df5fa441b5bae0ab9d8b07283ae',
    alias: 'Bitcoin OG #2',
    source: 'Lookonchain / CryptoCity',
    mmHint: false,
  },
  {
    address: '0xf3f496c9486be5924a93d67e98298733bb47057c',
    alias: 'Qwatio',
    source: 'Lookonchain / TradingView',
    mmHint: false,
  },
  {
    address: '0x9018960618eff55f5852e345b7cb5661fd2928e1',
    alias: 'Qwatio Cluster',
    source: 'BeInCrypto / Public Directory',
    mmHint: false,
  },
  {
    address: '0x20c2d95a3dfdca9e9ad12794d5fa6fad99da44f5',
    alias: 'ETH Mega Bear',
    source: 'Lookonchain / Binance Square',
    mmHint: false,
  },
  {
    address: '0x020ca66c30bec2c4fe3861a94e4db4a498a35872',
    alias: 'Machi Big Brother',
    source: 'Hypurrscan / Hyperdash',
    mmHint: false,
  },
  {
    address: '0x8def9f50456c6c4e37fa5d3d57f108ed23992dae',
    alias: 'Loracle',
    source: 'Loris Tools / Hypurrscan',
    mmHint: false,
  },
  {
    address: '0x49e96e255ba418d08e66c35b588e2f2f3766e1d0',
    alias: 'CBB (Cbb0fe)',
    source: 'Binance Square / BeInCrypto',
    mmHint: false,
  },
  {
    address: '0x62bc1fe6009388219dd84f9dca37930f6fb6fa22',
    alias: 'Galaxy Digital #1',
    source: 'Cryexc Directory',
    mmHint: true,
  },
  {
    address: '0xcac19662ec88d23fa1c81ac0e8570b0cf2ff26b3',
    alias: 'Galaxy Digital #2',
    source: 'Cryexc Directory',
    mmHint: true,
  },
  {
    address: '0xffbd3e51ae0e2c4407434e157965c064f2a11628',
    alias: 'Galaxy Digital #3',
    source: 'Cryexc Directory',
    mmHint: true,
  },
  {
    address: '0x16f6d15381bee4a25b25f0d1c4161b78f7f21fde',
    alias: 'Galaxy Digital #4',
    source: 'Cryexc Directory',
    mmHint: true,
  },
  {
    address: '0xc3b27ceb4c7fb1bcd98a58d25e1153642eb4d01e',
    alias: 'Jump Trading',
    source: 'Cryexc / Loris Tools',
    mmHint: true,
  },
  {
    address: '0xda223307bc8b0f530f66d55c413172b16349c9b3',
    alias: 'TechnoRevenant #8',
    source: 'Loris Tools / Binance Square',
    mmHint: false,
  },
  {
    address: '0x72774e2fe1992d5da8c6e9cef73fd2ab980c0b98',
    alias: 'Smart Money Tematik #1',
    source: 'Binance Square',
    mmHint: false,
  },
  {
    address: '0x0c4a3a7ac74d43732f9b5ea507f01ab72a381b19',
    alias: 'Smart Money Tematik #2',
    source: 'Binance Square',
    mmHint: false,
  },
  {
    address: '0x4e23288cee4960f9f962195c22948e4bc7ae20c3',
    alias: 'Smart Money Tematik #3',
    source: 'Binance Square',
    mmHint: false,
  },
  // Alamat terkenal yang ditemukan dari web (otomatis terfilter jika sudah ada di existing-wallets.json)
  {
    address: '0x1f250df59a777d61cb8bd043c12970f3afe4f925',
    alias: 'AguilaTrades',
    source: 'Lookonchain / Cryexc',
    mmHint: false,
  },
  {
    address: '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
    alias: 'pension-usdt.eth',
    source: 'Lookonchain / Arkham / Ai Auntie',
    mmHint: false,
  },
  {
    address: '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00',
    alias: 'Wintermute',
    source: 'Hypurrscan / Loris Tools',
    mmHint: true,
  },
  {
    address: '0x7fdafde5cfb5465924316eced2d3715494c517d1',
    alias: 'Fasanara Digital / BobbyBigSize',
    source: 'Lookonchain / Cryexc / Cointelegraph',
    mmHint: false,
  },
  {
    address: '0xdf954bbe619273a56e0cfa90dad8382195dc7d72',
    alias: 'Hyperdash Top Whale',
    source: 'Hyperdash / Dwellir',
    mmHint: false,
  },
  // Entitas publik terverifikasi lintas tracker (Etherscan/CoinGlass/HyperStats/Hyperdash/Hypurrscan/SatoshiNote)
  {
    address: '0x77375a8c9d13bf79afb2a87f1b0ac1dfd5f5bf66',
    alias: 'onelifeitsworthanattempt.eth',
    source: 'Etherscan / CoinGlass',
    mmHint: false,
  },
  {
    address: '0xaf0fdd39e5d92499b0ed9f68693da99c0ec1e92e',
    alias: 'KoolKrypto',
    source: 'HyperStats / AlphaYou',
    mmHint: false,
  },
  {
    address: '0xca4903c207a0df58bf37d4bc8bbc5210726f53c8',
    alias: 'Marbled Ketch',
    source: 'HyperStats / CoinLobster',
    mmHint: false,
  },
  {
    address: '0xe867fbdad3291530e41530301ecb77693850c78e',
    alias: 'Whale BTC Directional (0xe867)',
    source: 'Hypurrscan / HyperStats / Binance Square',
    mmHint: false,
  },
  {
    address: '0x015354106478dda69c4aae3c0cf801290b738052',
    alias: 'Whale BTC Long (0x0153)',
    source: 'Hyperdash',
    mmHint: false,
  },
  {
    address: '0xec85bc052ec5b6d6cb2b40f5caa45e39b61a77fe',
    alias: 'Silken Rotunda',
    source: 'SatoshiNote / Hypertide',
    mmHint: false,
  },
  {
    address: '0xc179e03922afe8fa9533d3f896338b9fb87ce0c8',
    alias: 'High-Winrate Trader (Binance Sq)',
    source: 'Binance Square',
    mmHint: false,
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeAddress(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  return ADDRESS_REGEX.test(clean) ? clean : null;
}

function toFinite(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function shortenAddress(addr) {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function formatCompactUsd(value, signed = false) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : signed && value > 0 ? '+' : '';
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

/**
 * Polite weight-aware rate limiter for Hyperliquid Info API (limit 1,200 w/min -> budget 950 w/min).
 */
class RateLimiter {
  constructor(maxWeightPerMin = 920) {
    this.maxWeightPerMin = maxWeightPerMin;
    this.events = [];
  }

  async consume(weight) {
    while (true) {
      const now = Date.now();
      const cutoff = now - 60_000;
      while (this.events.length > 0 && this.events[0].ts < cutoff) {
        this.events.shift();
      }
      const used = this.events.reduce((sum, e) => sum + e.weight, 0);
      if (used + weight <= this.maxWeightPerMin) {
        this.events.push({ ts: now, weight });
        return;
      }
      const oldest = this.events[0]?.ts ?? now;
      const waitMs = Math.max(120, Math.min(2500, oldest + 60_000 - now + 80));
      await sleep(waitMs);
    }
  }
}

const limiter = new RateLimiter(920);

async function postHyperliquidInfo(body, weight = 2, retries = 4) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    await limiter.consume(weight);
    try {
      const res = await fetch(HL_INFO_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (res.status === 429 || res.status >= 500) {
        const delayMs = Math.min(12_000, 1200 * Math.pow(2, attempt));
        if (attempt < retries) {
          await sleep(delayMs);
          continue;
        }
        throw new Error(`HTTP ${res.status} pada ${body.type}`);
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} pada ${body.type}`);
      }

      return await res.json();
    } catch (err) {
      if (attempt < retries) {
        await sleep(900 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Gagal memanggil ${body.type}`);
}

function loadExistingExcludeSet() {
  if (!fs.existsSync(EXISTING_WALLETS_PATH)) {
    console.error(
      `[ERROR] File ${EXISTING_WALLETS_PATH} tidak ditemukan. Letakkan file export watchlist terlebih dahulu.`,
    );
    process.exit(1);
  }

  const raw = fs.readFileSync(EXISTING_WALLETS_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.wallets)
      ? parsed.wallets
      : [];

  const excludeSet = new Set();
  for (const item of list) {
    const rawAddr = typeof item === 'string' ? item : item?.address;
    const norm = normalizeAddress(rawAddr);
    if (norm) excludeSet.add(norm);
  }
  return excludeSet;
}

async function fetchProtocolAndUserVaults() {
  const vaultSet = new Set(KNOWN_PROTOCOL_VAULTS);
  try {
    const res = await fetch(HL_VAULTS_URL);
    if (!res.ok) {
      console.warn(`[WARN] Gagal memuat daftar vault (${res.status}), lanjut memakai userRole API.`);
      return vaultSet;
    }
    const vaults = await res.json();
    if (Array.isArray(vaults)) {
      for (const v of vaults) {
        const addr = normalizeAddress(v?.summary?.vaultAddress ?? v?.vaultAddress);
        if (addr) vaultSet.add(addr);
        const childList = v?.summary?.relationship?.data?.childAddresses;
        if (Array.isArray(childList)) {
          for (const child of childList) {
            const cNorm = normalizeAddress(child);
            if (cNorm) vaultSet.add(cNorm);
          }
        }
      }
    }
    console.log(`[Vaults] ${vaultSet.size} alamat vault/pool dimuat untuk pengecualian.`);
  } catch (err) {
    console.warn(`[WARN] Daftar vault tidak terjangkau (${err.message}); pengecekan userRole tetap aktif.`);
  }
  return vaultSet;
}

function extractLeaderboardWindow(row, periodName) {
  if (!Array.isArray(row?.windowPerformances)) return { pnl: null, vlm: 0, roi: null };
  const hit = row.windowPerformances.find((entry) => Array.isArray(entry) && entry[0] === periodName);
  if (!hit || !hit[1]) return { pnl: null, vlm: 0, roi: null };
  return {
    pnl: toFinite(hit[1].pnl, null),
    vlm: toFinite(hit[1].vlm, 0),
    roi: toFinite(hit[1].roi, null),
  };
}

async function fetchLeaderboardCandidates() {
  console.log(`[Leaderboard] Mengunduh & menyaring ${HL_LEADERBOARD_URL} (accountValue >= $10M)...`);
  const res = await fetch(HL_LEADERBOARD_URL);
  if (!res.ok) {
    throw new Error(`Gagal mengunduh leaderboard Hyperliquid: HTTP ${res.status}`);
  }
  const json = await res.json();
  const rows = Array.isArray(json?.leaderboardRows) ? json.leaderboardRows : [];
  console.log(`[Leaderboard] Total entri leaderboard: ${rows.length.toLocaleString('en-US')}`);

  const prefiltered = [];
  for (const row of rows) {
    const addr = normalizeAddress(row?.ethAddress);
    if (!addr) continue;
    const eq = toFinite(row?.accountValue, 0);
    if (eq < MIN_EQUITY_USD) continue;

    const month = extractLeaderboardWindow(row, 'month');
    const allTime = extractLeaderboardWindow(row, 'allTime');
    prefiltered.push({
      address: addr,
      displayName: typeof row?.displayName === 'string' && row.displayName.trim() ? row.displayName.trim() : null,
      lbAccountValue: eq,
      lbMonthPnl: month.pnl,
      lbAllTimePnl: allTime.pnl,
      lbMonthVlm: month.vlm,
      lbAllTimeVlm: allTime.vlm,
    });
  }

  // Prioritaskan kandidat leaderboard yang sudah terlihat profit positif (All-Time > 0 & 30D > 0) lalu ekuitas terbesar
  prefiltered.sort((a, b) => {
    const aBoth = (a.lbAllTimePnl ?? -1) > 0 && (a.lbMonthPnl ?? -1) > 0 ? 2 : (a.lbAllTimePnl ?? -1) > 0 ? 1 : 0;
    const bBoth = (b.lbAllTimePnl ?? -1) > 0 && (b.lbMonthPnl ?? -1) > 0 ? 2 : (b.lbAllTimePnl ?? -1) > 0 ? 1 : 0;
    if (bBoth !== aBoth) return bBoth - aBoth;
    return (b.lbAllTimePnl ?? 0) - (a.lbAllTimePnl ?? 0) || b.lbAccountValue - a.lbAccountValue;
  });

  console.log(`[Leaderboard] Lolos pra-filter accountValue >= $10M: ${prefiltered.length} alamat.`);
  return prefiltered;
}

function buildSpotPriceLookup(spotMeta, allMids) {
  const tokenByIndex = new Map();
  const tokenBySymbol = new Map();
  if (Array.isArray(spotMeta?.tokens)) {
    for (const tok of spotMeta.tokens) {
      tokenByIndex.set(tok.index, tok);
      if (typeof tok.name === 'string') {
        tokenBySymbol.set(tok.name.trim().toUpperCase(), tok);
      }
    }
  }

  const pairMidByTokenIndex = new Map();
  if (Array.isArray(spotMeta?.universe)) {
    for (const pair of spotMeta.universe) {
      if (!Array.isArray(pair.tokens) || pair.tokens.length < 2) continue;
      const [baseIdx, quoteIdx] = pair.tokens;
      const quoteTok = tokenByIndex.get(quoteIdx);
      const quoteName = quoteTok?.name?.trim().toUpperCase() ?? '';
      if (quoteIdx === 0 || STABLECOIN_SYMBOLS.has(quoteName)) {
        const rawMid = allMids[pair.name] ?? allMids[`@${pair.index}`];
        const mid = toFinite(rawMid, 0);
        if (mid > 0 && !pairMidByTokenIndex.has(baseIdx)) {
          pairMidByTokenIndex.set(baseIdx, mid);
        }
      }
    }
  }

  return function priceSpotBalances(spotState) {
    const balances = Array.isArray(spotState?.balances) ? spotState.balances : [];
    let spotTotalUsd = 0;
    let spotStableUsd = 0;
    let spotNonStableUsd = 0;
    const topTokens = [];

    for (const b of balances) {
      const total = toFinite(b?.total, 0);
      if (total <= 1e-8) continue;
      const tokIdx = typeof b?.token === 'number' ? b.token : tokenBySymbol.get(String(b?.coin ?? '').toUpperCase())?.index ?? -1;
      const symbol = tokenByIndex.get(tokIdx)?.name ?? String(b?.coin ?? '');
      const upper = symbol.trim().toUpperCase();
      const isStable = tokIdx === 0 || STABLECOIN_SYMBOLS.has(upper);

      let px = 0;
      if (isStable) {
        px = 1;
      } else if (pairMidByTokenIndex.has(tokIdx)) {
        px = pairMidByTokenIndex.get(tokIdx);
      } else if (allMids[upper]) {
        px = toFinite(allMids[upper], 0);
      } else if (upper.startsWith('U') && allMids[upper.slice(1)]) {
        px = toFinite(allMids[upper.slice(1)], 0);
      }

      const valueUsd = total * px;
      spotTotalUsd += valueUsd;
      if (isStable) spotStableUsd += valueUsd;
      else {
        spotNonStableUsd += valueUsd;
        if (valueUsd >= 250_000) {
          topTokens.push({ symbol, valueUsd });
        }
      }
    }

    topTokens.sort((a, b) => b.valueUsd - a.valueUsd);
    return { spotTotalUsd, spotStableUsd, spotNonStableUsd, topTokens };
  };
}

function extractPortfolioSeriesLatest(portfolio, periodKeys) {
  if (!Array.isArray(portfolio)) return { pnl: null, accountValue: null, vlm: 0 };
  for (const key of periodKeys) {
    const entry = portfolio.find((row) => Array.isArray(row) && row[0] === key);
    if (!entry || !entry[1]) continue;
    const data = entry[1];
    const vlm = toFinite(data.vlm, 0);

    let latestPnl = null;
    if (Array.isArray(data.pnlHistory) && data.pnlHistory.length > 0) {
      let bestTs = -Infinity;
      for (const pt of data.pnlHistory) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const ts = toFinite(pt[0], -Infinity);
        const val = toFinite(pt[1], null);
        if (val !== null && ts >= bestTs) {
          bestTs = ts;
          latestPnl = val;
        }
      }
    }

    let latestEq = null;
    if (Array.isArray(data.accountValueHistory) && data.accountValueHistory.length > 0) {
      let bestTs = -Infinity;
      for (const pt of data.accountValueHistory) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const ts = toFinite(pt[0], -Infinity);
        const val = toFinite(pt[1], null);
        if (val !== null && ts >= bestTs) {
          bestTs = ts;
          latestEq = val;
        }
      }
    }

    if (latestPnl !== null || latestEq !== null) {
      return { pnl: latestPnl, accountValue: latestEq, vlm };
    }
  }
  return { pnl: null, accountValue: null, vlm: 0 };
}

function analyzePositions(clearinghouse) {
  const assetPositions = Array.isArray(clearinghouse?.assetPositions)
    ? clearinghouse.assetPositions
    : [];

  let longUsd = 0;
  let shortUsd = 0;
  let totalUPnl = 0;
  const activePositions = [];

  for (const item of assetPositions) {
    const pos = item?.position;
    if (!pos) continue;
    const szi = toFinite(pos.szi, 0);
    if (Math.abs(szi) <= 1e-12) continue;
    const valUsd = Math.abs(toFinite(pos.positionValue, 0));
    const uPnl = toFinite(pos.unrealizedPnl, 0);
    const marginUsed = toFinite(pos.marginUsed, 0);
    const direction = szi > 0 ? 'LONG' : 'SHORT';

    if (direction === 'LONG') longUsd += valUsd;
    else shortUsd += valUsd;
    totalUPnl += uPnl;

    activePositions.push({
      coin: String(pos.coin ?? ''),
      direction,
      valUsd,
      uPnl,
      marginUsed,
      leverage: toFinite(pos?.leverage?.value, 1),
    });
  }

  activePositions.sort((a, b) => b.valUsd - a.valUsd);

  const marginSummary = clearinghouse?.marginSummary ?? {};
  const perpAccountValue = toFinite(marginSummary.accountValue, 0);
  const totalMarginUsed = toFinite(marginSummary.totalMarginUsed, 0);
  const totalNtlPos = toFinite(marginSummary.totalNtlPos, longUsd + shortUsd);

  return {
    perpAccountValue,
    totalMarginUsed,
    totalNtlPos,
    longUsd,
    shortUsd,
    totalUPnl,
    positionCount: activePositions.length,
    topPosition: activePositions[0] ?? null,
    activePositions,
  };
}

function detectMarketMaker({ candidate, posStats, totalEquityUsd, monthVlm, allTimeVlm }) {
  const reasons = [];

  if (candidate.mmHint) {
    reasons.push('entitas institusional/MM');
  }

  const totalPerpExp = posStats.longUsd + posStats.shortUsd;
  const netRatio = totalPerpExp > 1 ? Math.abs(posStats.longUsd - posStats.shortUsd) / totalPerpExp : 1;

  // Posisi dua arah netral di sangat banyak koin sekaligus -> ciri khas hedging MM/HFT
  if (posStats.positionCount >= 15 && netRatio <= 0.16) {
    reasons.push(`book netral dua arah (${posStats.positionCount} koin, bias ${(netRatio * 100).toFixed(0)}%)`);
  }

  // Rasio turnover volume 30D ekstrem dibanding ekuitas -> ciri khas HFT / MM bot
  const monthTurnover = totalEquityUsd > 1 ? monthVlm / totalEquityUsd : 0;
  const allTimeTurnover = totalEquityUsd > 1 ? allTimeVlm / totalEquityUsd : 0;

  if (monthTurnover >= 180) {
    reasons.push(`turnover 30D ekstrem (${Math.round(monthTurnover)}x ekuitas)`);
  } else if (allTimeTurnover >= 1000 && posStats.positionCount >= 5 && netRatio <= 0.55) {
    reasons.push(
      `volume all-time HFT (${Math.round(allTimeTurnover)}x ekuitas, ${posStats.positionCount} posisi dua arah)`,
    );
  }

  return {
    isMM: reasons.length > 0,
    reasons,
  };
}

function buildIndonesianLabelAndNote(item, rankIdx) {
  const topPos = item.posStats.topPosition;
  const biasText =
    item.posStats.longUsd + item.posStats.shortUsd < 1
      ? 'Spot'
      : item.posStats.longUsd > item.posStats.shortUsd * 1.35
        ? 'Long'
        : item.posStats.shortUsd > item.posStats.longUsd * 1.35
          ? 'Short'
          : 'Dua Arah';

  let label = '';
  if (item.alias) {
    label = item.mm.isMM ? `${item.alias} (MM)` : `${item.alias}`;
  } else if (item.displayName && item.displayName.length <= 36) {
    label = item.mm.isMM ? `${item.displayName} (MM)` : `Whale ${item.displayName}`;
  } else if (item.mm.isMM) {
    label = `Indikasi MM #${rankIdx} (${shortenAddress(item.address)})`;
  } else if (topPos) {
    label = `Mega Whale ${topPos.coin} ${topPos.direction === 'LONG' ? 'Long' : 'Short'} #${rankIdx}`;
  } else {
    label = `Mega Whale ${biasText} #${rankIdx}`;
  }
  label = label.slice(0, 80);

  const posSummary = topPos
    ? `Utama ${topPos.coin} ${topPos.direction} ${formatCompactUsd(topPos.valUsd)}`
    : 'Aktif';
  const noteParts = [
    `Sumber: ${item.sourcesLabel}`,
    `Ekuitas ${formatCompactUsd(item.totalEquityUsd)}`,
    `Margin ${formatCompactUsd(item.posStats.totalMarginUsed)}`,
    `30D ${formatCompactUsd(item.monthPnl, true)}`,
    `All-Time ${formatCompactUsd(item.allTimePnl, true)}`,
    posSummary,
  ];
  if (item.mm.isMM) {
    noteParts.push(`Indikasi MM: ${item.mm.reasons[0]}`);
  }
  const note = noteParts.join(' · ').slice(0, 300);

  const tags = [];
  if (item.mm.isMM) {
    tags.push('MM');
  } else {
    tags.push('Mega Whale');
    if (topPos?.coin && topPos.coin.length <= 16) {
      tags.push(`${topPos.coin} ${topPos.direction === 'LONG' ? 'Long' : 'Short'}`);
    }
  }
  if (item.hasExternalSource) {
    tags.push('Web Intel');
  }
  if (item.monthPnl > 0 && item.allTimePnl > 0) {
    tags.push('Profit 30D+All');
  }

  return {
    label,
    note,
    tags: tags.slice(0, 10).map((t) => t.slice(0, 32)),
  };
}

async function main() {
  console.log('=== HL·TRACK Multi-Source Mega-Whale Finder & On-Chain Verifier ===\n');

  // 1. Load & normalize existing-wallets.json exclude list
  const excludeSet = loadExistingExcludeSet();
  console.log(`[Exclude] ${excludeSet.size} alamat dimuat dari existing-wallets.json.`);

  // 2. Fetch vaults + spotMeta + allMids + leaderboard
  const [vaultSet, allMids, spotMeta, leaderboardRows] = await Promise.all([
    fetchProtocolAndUserVaults(),
    postHyperliquidInfo({ type: 'allMids' }, 2),
    postHyperliquidInfo({ type: 'spotMeta' }, 20),
    fetchLeaderboardCandidates(),
  ]);

  const priceSpotBalances = buildSpotPriceLookup(spotMeta, allMids);

  // 3. Merge multi-source candidates (External Web + Official Leaderboard)
  const candidateMap = new Map();
  let externalTotalValid = 0;
  let externalSkippedExisting = 0;
  let externalSkippedVault = 0;
  let lbSkippedExisting = 0;
  let lbSkippedVault = 0;

  for (const ext of EXTERNAL_WEB_CANDIDATES) {
    const addr = normalizeAddress(ext.address);
    if (!addr) continue;
    externalTotalValid++;
    if (excludeSet.has(addr)) {
      externalSkippedExisting++;
      continue;
    }
    if (vaultSet.has(addr)) {
      externalSkippedVault++;
      continue;
    }
    candidateMap.set(addr, {
      address: addr,
      alias: ext.alias,
      displayName: null,
      sources: new Set([ext.source]),
      hasExternalSource: true,
      mmHint: Boolean(ext.mmHint),
      lbAccountValue: 0,
      lbMonthPnl: null,
      lbAllTimePnl: null,
    });
  }

  let lbAddedUnique = 0;
  let lbMergedWithExternal = 0;

  for (const row of leaderboardRows) {
    if (excludeSet.has(row.address)) {
      lbSkippedExisting++;
      continue;
    }
    if (vaultSet.has(row.address)) {
      lbSkippedVault++;
      continue;
    }

    const existing = candidateMap.get(row.address);
    if (existing) {
      existing.sources.add('Leaderboard HL');
      existing.displayName = existing.displayName ?? row.displayName;
      existing.lbAccountValue = row.lbAccountValue;
      existing.lbMonthPnl = row.lbMonthPnl;
      existing.lbAllTimePnl = row.lbAllTimePnl;
      lbMergedWithExternal++;
    } else if (lbAddedUnique < MAX_LEADERBOARD_STAGE_A) {
      candidateMap.set(row.address, {
        address: row.address,
        alias: null,
        displayName: row.displayName,
        sources: new Set(['Leaderboard HL']),
        hasExternalSource: false,
        mmHint: false,
        lbAccountValue: row.lbAccountValue,
        lbMonthPnl: row.lbMonthPnl,
        lbAllTimePnl: row.lbAllTimePnl,
      });
      lbAddedUnique++;
    }
  }

  const allCandidates = Array.from(candidateMap.values());
  console.log(`\n[Merge] Kandidat siap verifikasi on-chain: ${allCandidates.length}`);
  console.log(
    `  - Web Eksternal valid: ${externalTotalValid} (dilewati duplikat existing: ${externalSkippedExisting}, vault: ${externalSkippedVault}, unik baru: ${externalTotalValid - externalSkippedExisting - externalSkippedVault})`,
  );
  console.log(
    `  - Leaderboard HL >=$10M: ${leaderboardRows.length} (dilewati duplikat existing: ${lbSkippedExisting}, vault: ${lbSkippedVault}, overlap web: ${lbMergedWithExternal}, baru diambil Stage A: ${lbAddedUnique})\n`,
  );

  // 4. Stage A — Cek ringan `clearinghouseState` (weight 2) untuk menyaring trader perp aktif lebih dulu
  console.log('[Stage A] Memeriksa posisi & margin perp aktif (clearinghouseState, weight=2)...');
  const stageAPassed = [];
  let stageAInactive = 0;
  let stageAErrors = 0;
  const externalStatusLog = [];

  for (let i = 0; i < allCandidates.length; i++) {
    const cand = allCandidates[i];
    if ((i + 1) % 40 === 0 || i + 1 === allCandidates.length) {
      console.log(
        `  Stage A progress: ${i + 1}/${allCandidates.length} (aktif lolos: ${stageAPassed.length}, tidak aktif: ${stageAInactive})`,
      );
    }
    try {
      const ch = await postHyperliquidInfo({ type: 'clearinghouseState', user: cand.address }, 2);
      const posStats = analyzePositions(ch);
      const hasActiveExposure =
        posStats.totalMarginUsed >= MIN_MARGIN_USED_USD ||
        posStats.totalNtlPos >= MIN_NOTIONAL_POS_USD;

      if (hasActiveExposure) {
        stageAPassed.push({
          ...cand,
          posStats,
        });
        if (cand.hasExternalSource) {
          externalStatusLog.push(
            `  [EXT PASS A] ${cand.alias ?? shortenAddress(cand.address)} (${shortenAddress(cand.address)}): margin=${formatCompactUsd(posStats.totalMarginUsed)}, ntl=${formatCompactUsd(posStats.totalNtlPos)}, perpEq=${formatCompactUsd(posStats.perpAccountValue)}`,
          );
        }
      } else {
        stageAInactive++;
        if (cand.hasExternalSource) {
          externalStatusLog.push(
            `  [EXT SKIP A] ${cand.alias ?? shortenAddress(cand.address)} (${shortenAddress(cand.address)}): margin=${formatCompactUsd(posStats.totalMarginUsed)}, ntl=${formatCompactUsd(posStats.totalNtlPos)}, perpEq=${formatCompactUsd(posStats.perpAccountValue)}`,
          );
        }
      }
    } catch (err) {
      stageAErrors++;
      console.warn(`  [WARN] Gagal Stage A ${shortenAddress(cand.address)}: ${err.message}`);
    }
  }

  console.log(
    `\n[Stage A Selesai] Trader perp aktif lolos: ${stageAPassed.length}/${allCandidates.length} (tidak aktif/eksposur kecil: ${stageAInactive}, error: ${stageAErrors}).`,
  );
  if (externalStatusLog.length > 0) {
    console.log('\n[Detail Kandidat Web Eksternal - Stage A]');
    for (const line of externalStatusLog) console.log(line);
  }

  // 5. Stage B — Verifikasi penuh untuk trader aktif saja: spotClearinghouseState (2), portfolio (20), userAbstraction (20), userRole (60)
  console.log(
    '\n[Stage B] Memverifikasi ekuitas total (Perp+Spot), peran akun (anti-vault), & PnL 30D/All-Time...',
  );
  const verified = [];
  const tier3MonthOnly = [];
  let roleVaultFiltered = 0;
  let equityBelowThreshold = 0;
  let pnlNegativeFiltered = 0;
  let stageBErrors = 0;

  for (let i = 0; i < stageAPassed.length; i++) {
    const item = stageAPassed[i];
    if ((i + 1) % 10 === 0 || i + 1 === stageAPassed.length) {
      console.log(`  Stage B progress: ${i + 1}/${stageAPassed.length} (lolos: ${verified.length})`);
    }
    try {
      const [spotState, portfolio, abstractionRes] = await Promise.all([
        postHyperliquidInfo({ type: 'spotClearinghouseState', user: item.address }, 2),
        postHyperliquidInfo({ type: 'portfolio', user: item.address }, 20),
        postHyperliquidInfo({ type: 'userAbstraction', user: item.address }, 2),
      ]);

      const spotStats = priceSpotBalances(spotState);
      const mode = typeof abstractionRes === 'string' ? abstractionRes : 'default';
      const daySeries = extractPortfolioSeriesLatest(portfolio, ['day']);
      const monthSeries = extractPortfolioSeriesLatest(portfolio, ['month', 'perpMonth']);
      const allTimeSeries = extractPortfolioSeriesLatest(portfolio, ['allTime', 'perpAllTime']);

      // Total Ekuitas akurat (menghindari double-count pada unifiedAccount / portfolioMargin)
      let totalEquityUsd = 0;
      if (mode === 'unifiedAccount' || mode === 'portfolioMargin') {
        totalEquityUsd =
          daySeries.accountValue !== null && daySeries.accountValue > 0
            ? daySeries.accountValue
            : Math.max(spotStats.spotTotalUsd, item.posStats.perpAccountValue);
      } else {
        totalEquityUsd = item.posStats.perpAccountValue + spotStats.spotTotalUsd;
      }

      if (totalEquityUsd < MIN_EQUITY_USD) {
        equityBelowThreshold++;
        continue;
      }

      const monthPnl = monthSeries.pnl ?? item.lbMonthPnl ?? 0;
      const allTimePnl = allTimeSeries.pnl ?? item.lbAllTimePnl ?? 0;

      if (allTimePnl <= 0 && monthPnl <= 0) {
        pnlNegativeFiltered++;
        continue;
      }

      // Cek role terakhir (bobot resmi userRole = 60) hanya bagi kandidat yang sudah lolos ekuitas & PnL
      const roleRes = await postHyperliquidInfo({ type: 'userRole', user: item.address }, 60);
      const role = typeof roleRes?.role === 'string' ? roleRes.role : 'user';
      if (role === 'vault' || role === 'agent' || role === 'missing') {
        roleVaultFiltered++;
        continue;
      }

      const mm = detectMarketMaker({
        candidate: item,
        posStats: item.posStats,
        totalEquityUsd,
        monthVlm: monthSeries.vlm,
        allTimeVlm: allTimeSeries.vlm,
      });

      const sourcesLabel = Array.from(item.sources).join(' + ');

      // Skor kualitas: utamakan directional mega-whale (non-MM), profit 30D > 0 & All-Time > 0, margin & ekuitas besar
      const dualPositiveBonus = monthPnl > 0 && allTimePnl > 0 ? 1_000_000_000 : 0;
      const allTimePositiveBonus = allTimePnl > 0 ? 400_000_000 : 0;
      const directionalBonus = mm.isMM ? 0 : 500_000_000;
      const externalIntelBonus = item.hasExternalSource ? 120_000_000 : 0;
      const qualityScore =
        dualPositiveBonus +
        allTimePositiveBonus +
        directionalBonus +
        externalIntelBonus +
        Math.max(0, Math.min(allTimePnl, 150_000_000)) * 1.4 +
        Math.max(0, Math.min(monthPnl, 60_000_000)) * 2.0 +
        Math.min(totalEquityUsd, 200_000_000) * 0.4 +
        Math.min(item.posStats.totalMarginUsed, 80_000_000) * 1.2;

      const record = {
        ...item,
        role,
        spotStats,
        mode,
        totalEquityUsd,
        monthPnl,
        allTimePnl,
        monthVlm: monthSeries.vlm,
        allTimeVlm: allTimeSeries.vlm,
        mm,
        sourcesLabel,
        qualityScore,
      };

      if (allTimePnl > 0) {
        verified.push(record);
      } else {
        tier3MonthOnly.push(record);
      }
    } catch (err) {
      stageBErrors++;
      console.warn(`  [WARN] Gagal Stage B ${shortenAddress(item.address)}: ${err.message}`);
    }
  }

  const dualPositiveCount = verified.filter((v) => v.monthPnl > 0 && v.allTimePnl > 0).length;
  console.log(
    `\n[Stage B Selesai] All-Time > 0: ${verified.length} (30D+All-Time positif: ${dualPositiveCount}), 30D-only positif: ${tier3MonthOnly.length}, vault/agent dibuang: ${roleVaultFiltered}, ekuitas <$10M: ${equityBelowThreshold}, PnL negatif: ${pnlNegativeFiltered}, error: ${stageBErrors}.`,
  );

  // Urutkan berdasarkan kualitas tertinggi; jika All-Time > 0 kurang dari 20, lengkapi dengan kandidat 30D > 0 terbaik hingga 20-28
  verified.sort((a, b) => b.qualityScore - a.qualityScore);
  tier3MonthOnly.sort((a, b) => b.qualityScore - a.qualityScore);
  const combined =
    verified.length >= 20
      ? verified
      : [...verified, ...tier3MonthOnly].slice(0, MAX_FINAL_WALLETS);
  const selected = combined.slice(0, MAX_FINAL_WALLETS);

  // Verifikasi akhir 0 duplikat terhadap existing-wallets.json & internal
  const seenOut = new Set();
  const nowMs = Date.now();
  const exportWallets = [];
  const tableRows = [];

  for (let i = 0; i < selected.length; i++) {
    const item = selected[i];
    if (excludeSet.has(item.address) || seenOut.has(item.address)) continue;
    seenOut.add(item.address);

    const meta = buildIndonesianLabelAndNote(item, exportWallets.length + 1);
    exportWallets.push({
      address: item.address,
      label: meta.label,
      note: meta.note,
      tags: meta.tags,
      pinned: false,
      addedAt: nowMs + exportWallets.length,
    });

    tableRows.push({
      label: meta.label,
      shortAddr: shortenAddress(item.address),
      address: item.address,
      source: item.sourcesLabel,
      equity: formatCompactUsd(item.totalEquityUsd),
      margin: formatCompactUsd(item.posStats.totalMarginUsed),
      pnl30d: formatCompactUsd(item.monthPnl, true),
      pnlAllTime: formatCompactUsd(item.allTimePnl, true),
      status: item.mm.isMM ? 'Indikasi MM' : 'Whale',
    });
  }

  const outputPayload = {
    schemaVersion: 1,
    exportedAt: new Date(nowMs).toISOString(),
    wallets: exportWallets,
  };

  fs.writeFileSync(OUTPUT_JSON_PATH, `${JSON.stringify(outputPayload, null, 2)}\n`, 'utf8');

  console.log(`\n[Selesai] Tersimpan ${exportWallets.length} wallet baru ke: ${OUTPUT_JSON_PATH}`);
  console.log('[Validasi] Duplikat terhadap existing-wallets.json: 0\n');

  console.log('=== RINGKASAN TABEL WALLET TERPILIH ===');
  console.log(
    '| No | Label Usulan | Alamat | Sumber Temuan | Total USD | Margin Terpakai | PnL 30D | PnL All-Time | Status |',
  );
  console.log('|---:|---|---|---|---:|---:|---:|---:|---|');
  tableRows.forEach((r, idx) => {
    console.log(
      `| ${idx + 1} | ${r.label} | \`${r.shortAddr}\` | ${r.source} | ${r.equity} | ${r.margin} | ${r.pnl30d} | ${r.pnlAllTime} | ${r.status} |`,
    );
  });
}

main().catch((err) => {
  console.error('[FATAL]', err);
  process.exit(1);
});
