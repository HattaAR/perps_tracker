import { memo, useEffect, useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronRight, ShieldOff, Star } from 'lucide-react';
import {
  computeCoinConsensus,
  computeOverviewKpis,
  walletHasCategory,
  type CoinConsensusResult,
  type OverviewKpis,
  type SpotMetaLookup,
  type WalletCategory,
} from '../../domain';
import type {
  WalletSnapshotRecord,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { DetailTabId } from '../../hooks/useSingleWalletData';
import { formatCompactUsd } from '../../utils/format';
import {
  CoinConsensusDrawer,
  type ConsensusDrawerTarget,
} from '../overview/CoinConsensusDrawer';
import {
  InfoTooltip,
  SearchInput,
  SegmentedControl,
  StatusBadge,
  type SegmentedOption,
} from '../ui/Primitives';

type ConsensusMarketTab = 'perp' | 'spot';
type ConsensusWalletScope = 'ALL' | 'WHALE' | 'PINNED' | string;
type PerpDirectionFilter = 'ALL' | 'LONG' | 'SHORT' | 'HIP3';
type PerpCoinSortKey = 'exposure' | 'bias' | 'wallets';
type SpotTokenSortKey = 'absNet' | 'accumulation' | 'distribution' | 'wallets';

const MARKET_TAB_OPTIONS: readonly SegmentedOption<ConsensusMarketTab>[] = [
  { value: 'perp', label: 'Perp (Long vs Short)' },
  { value: 'spot', label: 'Arus Spot Non-Stablecoin' },
];

const PERP_FILTER_CHIPS: ReadonlyArray<{ id: PerpDirectionFilter; label: string }> = [
  { id: 'ALL', label: 'Semua' },
  { id: 'LONG', label: 'Bias Long' },
  { id: 'SHORT', label: 'Bias Short' },
  { id: 'HIP3', label: 'HIP-3' },
];

export interface ConsensusPageProps {
  wallets: readonly WatchlistWalletRecord[];
  categories?: readonly WalletCategory[];
  snapshots: readonly WalletSnapshotRecord[];
  spotLookup?: SpotMetaLookup | null;
  kpis: OverviewKpis;
  consensus: CoinConsensusResult;
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  whaleThresholdUsd?: number;
  initialCoin?: string | null;
  onClearInitialCoin?: () => void;
  onToggleExcludeMarketMakers: () => void;
  onSelectWallet: (address: string, tab: DetailTabId) => void;
}

/**
 * Dedicated `Konsensus Pasar` Page (Asset-Level Consensus View):
 * - Scope selector (`Semua`, `Whale ≥ $10M`, `Dibintangi`) + always-accessible `Tanpa MM` toggle (`F7`, `T8`)
 * - Compact 3-stat Market Pulse Ribbon (duplicate Top-6 block removed, `T7`)
 * - Tight scannable coin rows, direction/HIP-3 filter chips, conviction-weighted Bias sort, & Spot sort (`T9`, `F8`, `F9`)
 * - Opens zero-API `CoinConsensusDrawer` with Weighted Avg Entry & Liquidation Cluster (`B1`)
 */
export const ConsensusPage = memo(function ConsensusPage({
  wallets,
  categories = [],
  snapshots,
  spotLookup = null,
  kpis,
  consensus,
  excludeMarketMakers,
  hideBalances,
  whaleThresholdUsd = 10_000_000,
  initialCoin,
  onClearInitialCoin,
  onToggleExcludeMarketMakers,
  onSelectWallet,
}: ConsensusPageProps) {
  const [marketTab, setMarketTab] = useState<ConsensusMarketTab>('perp');
  const [walletScope, setWalletScope] = useState<ConsensusWalletScope>('ALL');
  const [perpFilter, setPerpFilter] = useState<PerpDirectionFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [perpSort, setPerpSort] = useState<PerpCoinSortKey>('exposure');
  const [spotSort, setSpotSort] = useState<SpotTokenSortKey>('absNet');
  const [drawerTarget, setDrawerTarget] = useState<ConsensusDrawerTarget | null>(null);

  const resolvedScope: ConsensusWalletScope = useMemo(() => {
    if (walletScope === 'ALL' || walletScope === 'WHALE' || walletScope === 'PINNED') {
      return walletScope;
    }
    return categories.some((c) => c.id === walletScope) ? walletScope : 'ALL';
  }, [walletScope, categories]);

  const snapshotByAddr = useMemo(() => {
    const map = new Map<string, WalletSnapshotRecord>();
    for (const s of snapshots) {
      map.set(s.address.trim().toLowerCase(), s);
    }
    return map;
  }, [snapshots]);

  const scopeCounts = useMemo(() => {
    let whale = 0;
    let pinned = 0;
    const byCategory = new Map<string, number>();
    for (const w of wallets) {
      if (w.pinned) pinned++;
      const snap = snapshotByAddr.get(w.address.trim().toLowerCase());
      if (
        snap &&
        Number.isFinite(snap.accountValueUsd) &&
        snap.accountValueUsd >= whaleThresholdUsd
      ) {
        whale++;
      }
      for (const catId of w.categoryIds ?? []) {
        byCategory.set(catId, (byCategory.get(catId) ?? 0) + 1);
      }
    }
    return { all: wallets.length, whale, pinned, byCategory };
  }, [wallets, snapshotByAddr, whaleThresholdUsd]);

  const scopedWallets = useMemo(() => {
    if (resolvedScope === 'ALL') return wallets;
    if (resolvedScope === 'PINNED') {
      return wallets.filter((w) => w.pinned);
    }
    if (resolvedScope === 'WHALE') {
      return wallets.filter((w) => {
        const snap = snapshotByAddr.get(w.address.trim().toLowerCase());
        return Boolean(
          snap &&
            Number.isFinite(snap.accountValueUsd) &&
            snap.accountValueUsd >= whaleThresholdUsd,
        );
      });
    }
    return wallets.filter((w) => walletHasCategory(w, resolvedScope));
  }, [wallets, resolvedScope, snapshotByAddr, whaleThresholdUsd]);

  const activeKpis = useMemo(() => {
    if (resolvedScope === 'ALL') return kpis;
    return computeOverviewKpis({
      wallets: scopedWallets,
      snapshots,
      excludeMarketMakers,
      spotLookup,
    });
  }, [resolvedScope, kpis, scopedWallets, snapshots, excludeMarketMakers, spotLookup]);

  const activeConsensus = useMemo(() => {
    if (resolvedScope === 'ALL') return consensus;
    return computeCoinConsensus({
      wallets: scopedWallets,
      snapshots,
      excludeMarketMakers,
    });
  }, [resolvedScope, consensus, scopedWallets, snapshots, excludeMarketMakers]);

  useEffect(() => {
    if (!initialCoin) return;
    const perpMatch = activeConsensus.perpCoins.find(
      (c) => c.coin.toLowerCase() === initialCoin.toLowerCase(),
    );
    if (perpMatch) {
      setMarketTab('perp');
      setDrawerTarget({ kind: 'perp', coin: perpMatch.coin });
    } else {
      const spotMatch = activeConsensus.spotTokens.find(
        (s) => s.symbol.toLowerCase() === initialCoin.toLowerCase(),
      );
      if (spotMatch) {
        setMarketTab('spot');
        setDrawerTarget({ kind: 'spot', symbol: spotMatch.symbol });
      }
    }
    onClearInitialCoin?.();
  }, [initialCoin, activeConsensus.perpCoins, activeConsensus.spotTokens, onClearInitialCoin]);

  const filteredPerp = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = activeConsensus.perpCoins.filter((c) => {
      if (perpFilter === 'LONG' && c.biasDirection !== 'LONG') return false;
      if (perpFilter === 'SHORT' && c.biasDirection !== 'SHORT') return false;
      if (perpFilter === 'HIP3' && !c.isHip3) return false;
      if (q) {
        return (
          c.ticker.toLowerCase().includes(q) ||
          c.coin.toLowerCase().includes(q) ||
          (c.hip3Badge?.toLowerCase().includes(q) ?? false)
        );
      }
      return true;
    });

    if (perpSort === 'bias') {
      // Conviction-weighted bias sort (`F8`): coins with ≥2 whales or ≥$1M exposure rank above tiny 1-wallet outliers
      list.sort((a, b) => {
        const aQualified = a.totalWalletCount >= 2 || a.totalExposureUsd >= 1_000_000 ? 1 : 0;
        const bQualified = b.totalWalletCount >= 2 || b.totalExposureUsd >= 1_000_000 ? 1 : 0;
        if (aQualified !== bQualified) return bQualified - aQualified;
        const diffBias = Math.abs(b.longPct - 50) - Math.abs(a.longPct - 50);
        if (Math.abs(diffBias) > 0.5) return diffBias;
        return b.totalExposureUsd - a.totalExposureUsd;
      });
    } else if (perpSort === 'wallets') {
      list.sort(
        (a, b) =>
          b.totalWalletCount - a.totalWalletCount || b.totalExposureUsd - a.totalExposureUsd,
      );
    } else {
      list.sort((a, b) => b.totalExposureUsd - a.totalExposureUsd);
    }
    return list;
  }, [activeConsensus.perpCoins, searchQuery, perpFilter, perpSort]);

  const filteredSpot = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? activeConsensus.spotTokens.filter((s) => s.symbol.toLowerCase().includes(q))
      : [...activeConsensus.spotTokens];

    if (spotSort === 'accumulation') {
      list.sort((a, b) => b.netFlowUsd - a.netFlowUsd);
    } else if (spotSort === 'distribution') {
      list.sort((a, b) => a.netFlowUsd - b.netFlowUsd);
    } else if (spotSort === 'wallets') {
      list.sort(
        (a, b) =>
          b.totalWalletCount - a.totalWalletCount ||
          Math.abs(b.netFlowUsd) - Math.abs(a.netFlowUsd),
      );
    } else {
      list.sort((a, b) => Math.abs(b.netFlowUsd) - Math.abs(a.netFlowUsd));
    }
    return list;
  }, [activeConsensus.spotTokens, searchQuery, spotSort]);

  const totalPerpExposure = activeKpis.perpLongUsd + activeKpis.perpShortUsd;
  const whaleLabel = formatCompactUsd(whaleThresholdUsd);

  return (
    <div className="space-y-3.5 min-w-0">
      {/* Page Title + Scope Switcher (`F7`) + Mobile-Accessible `Tanpa MM` Switch (`T8`) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2.5">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-text-primary leading-tight">
              Konsensus Pasar
            </h1>
            <p className="text-[12.5px] text-text-muted mt-0.5">
              Arah taruhan mayoritas whale per koin (Perp Long vs Short) &amp; arus Spot harian
              (WIB).
            </p>
          </div>

          <span className="text-[11px] text-text-muted num-mono">
            {activeConsensus.includedWalletCount} wallet dihitung
            {activeConsensus.excludedMarketMakerCount > 0
              ? ` · ${activeConsensus.excludedMarketMakerCount} MM dikecualikan`
              : ''}
          </span>
        </div>

        {/* Scope Pills (Built-in + All User-Created Categories) + Accessible Tanpa MM Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div
            role="group"
            aria-label="Cakupan wallet Konsensus Pasar"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full min-w-0 flex-1 pb-0.5"
          >
            {(
              [
                { id: 'ALL', label: 'Semua', count: scopeCounts.all, isPinned: false },
                { id: 'WHALE', label: `Whale ≥ ${whaleLabel}`, count: scopeCounts.whale, isPinned: false },
                { id: 'PINNED', label: 'Dibintangi', count: scopeCounts.pinned, isPinned: true },
              ] as const
            ).map((opt) => {
              const active = resolvedScope === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setWalletScope(opt.id)}
                  className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                      : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
                  }`}
                >
                  {opt.isPinned ? (
                    <Star
                      className={`w-3 h-3 shrink-0 ${
                        active ? 'text-[#B45309] fill-[#B45309]' : 'text-risk-med fill-risk-med'
                      }`}
                      aria-hidden="true"
                    />
                  ) : null}
                  <span>{opt.label}</span>
                  <span
                    className={`text-[10.5px] num-mono ${
                      active ? 'text-[#0B0B0D]/70 font-semibold' : 'text-text-muted'
                    }`}
                  >
                    {opt.count}
                  </span>
                </button>
              );
            })}

            {categories.map((cat) => {
              const active = resolvedScope === cat.id;
              const count = scopeCounts.byCategory.get(cat.id) ?? 0;
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setWalletScope(cat.id)}
                  className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                      : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
                  }`}
                >
                  <span className="max-w-[140px] truncate">{cat.name}</span>
                  <span
                    className={`text-[10.5px] num-mono ${
                      active ? 'text-[#0B0B0D]/70 font-semibold' : 'text-text-muted'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Always-Accessible Tanpa MM Toggle (especially visible on mobile <640px where TopBar hides it) */}
          <button
            type="button"
            role="switch"
            aria-checked={excludeMarketMakers}
            onClick={onToggleExcludeMarketMakers}
            className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer shrink-0 ${
              excludeMarketMakers
                ? 'bg-accent-brand-dim border-accent-brand-border text-text-primary'
                : 'bg-surface-frame hover:bg-surface-panel border-border-default text-text-muted hover:text-text-primary'
            }`}
          >
            <ShieldOff
              className={`w-3.5 h-3.5 ${
                excludeMarketMakers ? 'text-accent-blue' : 'text-text-muted'
              }`}
              aria-hidden="true"
            />
            <span>{excludeMarketMakers ? 'Tanpa MM' : 'Termasuk MM'}</span>
          </button>
        </div>

        {/* Compact Single-Row Market Pulse Ribbon */}
        <div className="rounded-[14px] bg-surface-panel border border-white/[0.075] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] overflow-hidden">
          <div className="px-4 py-3 space-y-1">
            <div className="inline-flex items-center gap-1 text-[10.5px] font-medium text-text-muted">
              <span>Dominasi Arah Perp</span>
              <InfoTooltip
                label="Penjelasan Dominasi Arah Perp"
                align="left"
                content="Perbandingan total nilai nosional posisi Long dibanding Short lintas wallet pada cakupan aktif."
              />
            </div>
            <div className="flex items-center gap-2 num-mono text-[15px] font-semibold">
              <span className="text-perp-long">Long {activeKpis.longPct.toFixed(1)}%</span>
              <span className="text-text-dim">/</span>
              <span className="text-perp-short">Short {activeKpis.shortPct.toFixed(1)}%</span>
            </div>
          </div>

          <div className="px-4 py-3 space-y-1">
            <div className="text-[10.5px] font-medium text-text-muted">Total Eksposur Perp</div>
            <div className="flex items-baseline gap-2 num-mono">
              <span className="text-[15px] font-semibold text-text-primary">
                {formatCompactUsd(totalPerpExposure, { hideBalances })}
              </span>
              <span className="text-[11px] text-text-muted">
                di {activeConsensus.perpCoins.length} koin aktif
              </span>
            </div>
          </div>

          <div className="px-4 py-3 space-y-1">
            <div className="text-[10.5px] font-medium text-text-muted">Arus Spot Bersih (WIB)</div>
            <div className="flex items-baseline gap-2 num-mono">
              <span
                className={`text-[15px] font-semibold ${
                  activeKpis.netSpotFlowTodayUsd > 1e-6
                    ? 'text-spot-buy'
                    : activeKpis.netSpotFlowTodayUsd < -1e-6
                      ? 'text-spot-sell'
                      : 'text-text-body'
                }`}
              >
                {formatCompactUsd(activeKpis.netSpotFlowTodayUsd, {
                  signed: true,
                  hideBalances,
                })}
              </span>
              <span className="text-[11px] text-text-muted font-sans">
                {activeKpis.spotFlowDirection} · {activeConsensus.spotTokens.length} token
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Full Searchable, Filterable & Sortable Consensus List (No duplicate Top-6 block!) */}
      <section className="rounded-[18px] bg-surface-panel border border-white/[0.075] overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-white/[0.07] bg-surface-frame/70 space-y-2.5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="w-4 h-4 text-accent-blue hidden sm:inline" aria-hidden="true" />
              <SegmentedControl
                options={MARKET_TAB_OPTIONS}
                value={marketTab}
                onChange={setMarketTab}
                ariaLabel="Pilih pasar konsensus"
                mode="tabs"
                size="sm"
                accentActive
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <SearchInput
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder="Cari koin atau token…"
                aria-label="Cari koin konsensus"
                size="sm"
                containerClassName="w-full sm:w-[220px]"
              />

              {marketTab === 'perp' ? (
                <div className="relative inline-flex items-center shrink-0">
                  <select
                    value={perpSort}
                    onChange={(e) => setPerpSort(e.target.value as PerpCoinSortKey)}
                    aria-label="Urutkan daftar koin Perp"
                    className="w-full sm:w-auto appearance-none h-[38px] sm:h-[34px] pl-3.5 sm:pl-3 pr-8 rounded-full bg-surface-input hover:bg-surface-elevated border border-border-default text-[16px] sm:text-[12px] font-medium text-text-body cursor-pointer"
                  >
                    <option value="exposure" className="bg-surface-panel text-text-primary">
                      Urut: Eksposur Terbesar
                    </option>
                    <option value="bias" className="bg-surface-panel text-text-primary">
                      Urut: Bias Terkuat (≥2 whale)
                    </option>
                    <option value="wallets" className="bg-surface-panel text-text-primary">
                      Urut: Whale Terbanyak
                    </option>
                  </select>
                  <ChevronDown
                    className="w-3.5 h-3.5 text-text-muted absolute right-2.5 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
              ) : (
                <div className="relative inline-flex items-center shrink-0">
                  <select
                    value={spotSort}
                    onChange={(e) => setSpotSort(e.target.value as SpotTokenSortKey)}
                    aria-label="Urutkan daftar token Spot"
                    className="w-full sm:w-auto appearance-none h-[38px] sm:h-[34px] pl-3.5 sm:pl-3 pr-8 rounded-full bg-surface-input hover:bg-surface-elevated border border-border-default text-[16px] sm:text-[12px] font-medium text-text-body cursor-pointer"
                  >
                    <option value="absNet" className="bg-surface-panel text-text-primary">
                      Urut: Arus Terbesar
                    </option>
                    <option value="accumulation" className="bg-surface-panel text-text-primary">
                      Urut: Akumulasi Terbesar
                    </option>
                    <option value="distribution" className="bg-surface-panel text-text-primary">
                      Urut: Distribusi Terbesar
                    </option>
                    <option value="wallets" className="bg-surface-panel text-text-primary">
                      Urut: Whale Terbanyak
                    </option>
                  </select>
                  <ChevronDown
                    className="w-3.5 h-3.5 text-text-muted absolute right-2.5 pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Perp Quick Direction / HIP-3 Filter Chips (`T9`) */}
          {marketTab === 'perp' ? (
            <div className="flex items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Filter arah bias atau pasar Perp"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
              >
                {PERP_FILTER_CHIPS.map((chip) => {
                  const active = perpFilter === chip.id;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPerpFilter(chip.id)}
                      className={`h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-full border text-[12px] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        active
                          ? chip.id === 'LONG'
                            ? 'bg-[rgba(52,211,153,0.16)] border-perp-long/40 text-perp-long font-semibold'
                            : chip.id === 'SHORT'
                              ? 'bg-[rgba(248,113,113,0.16)] border-perp-short/40 text-perp-short font-semibold'
                              : chip.id === 'HIP3'
                                ? 'bg-[rgba(155,138,251,0.16)] border-hip3/40 text-hip3 font-semibold'
                                : 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                          : 'bg-surface-input hover:bg-surface-panel border-border-default text-text-secondary hover:text-text-primary font-medium'
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>

              <span className="hidden sm:inline text-[11px] text-text-muted shrink-0">
                Klik baris koin untuk lihat Avg Entry &amp; daftar whale
              </span>
            </div>
          ) : null}
        </div>

        {marketTab === 'perp' ? (
          filteredPerp.length === 0 ? (
            <div className="px-6 py-14 text-center space-y-1.5">
              <p className="text-[13px] font-medium text-text-body">
                Tidak ada koin Perp aktif yang cocok dengan filter saat ini.
              </p>
              <p className="text-[11.5px] text-text-muted">
                Coba ubah cakupan ke &ldquo;Semua&rdquo; atau hapus filter pencarian/arah.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {/* Desktop Scannable Column Header */}
              <div className="hidden md:grid grid-cols-[minmax(150px,1.25fr)_minmax(200px,1.7fr)_minmax(115px,0.85fr)_minmax(160px,1.05fr)_20px] gap-4 px-5 py-2 bg-surface-plot/70 text-[10.5px] font-medium text-text-muted">
                <span>Koin &amp; Bias</span>
                <span>Rasio Long vs Short</span>
                <span className="text-right">Partisipasi Whale</span>
                <span className="text-right">Total Eksposur (L · S)</span>
                <span aria-hidden="true" />
              </div>

              {filteredPerp.map((item) => (
                <button
                  key={item.coin}
                  type="button"
                  onClick={() => setDrawerTarget({ kind: 'perp', coin: item.coin })}
                  className="w-full px-4 sm:px-5 py-3 hover:bg-white/[0.03] transition-colors cursor-pointer group text-left"
                >
                  {/* Desktop Aligned 5-Col Row (`T9` — zero dead center gap!) */}
                  <div className="hidden md:grid grid-cols-[minmax(150px,1.25fr)_minmax(200px,1.7fr)_minmax(115px,0.85fr)_minmax(160px,1.05fr)_20px] gap-4 items-center">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[13.5px] font-semibold text-text-primary group-hover:text-white truncate">
                        {item.ticker}
                      </span>
                      <StatusBadge
                        tone={
                          item.biasDirection === 'LONG'
                            ? 'long'
                            : item.biasDirection === 'SHORT'
                              ? 'short'
                              : 'neutral'
                        }
                        className="text-[9.5px] px-1.5 py-0"
                      >
                        {item.biasDirection}
                      </StatusBadge>
                      {item.hip3Badge ? (
                        <span className="px-1.5 py-0 rounded-[4px] bg-[rgba(155,138,251,0.14)] text-hip3 text-[9.5px] font-semibold shrink-0">
                          {item.hip3Badge}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex-1 h-[6px] rounded-full bg-[#24242D] overflow-hidden flex gap-[2px]">
                        <div
                          className="h-full bg-perp-long rounded-l-full"
                          style={{ width: `${item.longPct}%` }}
                        />
                        <div
                          className="h-full bg-perp-short rounded-r-full"
                          style={{ width: `${item.shortPct}%` }}
                        />
                      </div>
                      <span className="text-[11px] num-mono shrink-0 w-[68px] text-right">
                        <span className="text-perp-long font-semibold">
                          {item.longPct.toFixed(0)}%
                        </span>
                        <span className="text-text-dim mx-0.5">/</span>
                        <span className="text-perp-short font-semibold">
                          {item.shortPct.toFixed(0)}%
                        </span>
                      </span>
                    </div>

                    <div className="text-right text-[11.5px] text-text-muted num-mono">
                      <span className="text-text-body font-medium">{item.longWalletCount}L</span>
                      <span className="text-text-dim mx-1">·</span>
                      <span className="text-text-body font-medium">{item.shortWalletCount}S</span>
                    </div>

                    <div className="text-right num-mono">
                      <div className="text-[13px] font-semibold text-text-primary">
                        {formatCompactUsd(item.totalExposureUsd, { hideBalances })}
                      </div>
                      <div className="text-[10.5px] text-text-muted">
                        <span className="text-perp-long">
                          {formatCompactUsd(item.longUsd, { hideBalances })}
                        </span>
                        <span className="text-text-dim mx-1">·</span>
                        <span className="text-perp-short">
                          {formatCompactUsd(item.shortUsd, { hideBalances })}
                        </span>
                      </div>
                    </div>

                    <ChevronRight className="w-4 h-4 text-text-dim group-hover:text-text-primary justify-self-end" />
                  </div>

                  {/* Mobile Compact Card (< md) */}
                  <div className="md:hidden space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span className="text-[13.5px] font-semibold text-text-primary">
                          {item.ticker}
                        </span>
                        <StatusBadge
                          tone={
                            item.biasDirection === 'LONG'
                              ? 'long'
                              : item.biasDirection === 'SHORT'
                                ? 'short'
                                : 'neutral'
                          }
                          className="text-[9.5px] px-1.5 py-0"
                        >
                          {item.biasDirection}
                        </StatusBadge>
                        {item.hip3Badge ? (
                          <span className="px-1.5 py-0 rounded-[4px] bg-[rgba(155,138,251,0.14)] text-hip3 text-[9.5px] font-semibold">
                            {item.hip3Badge}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 num-mono">
                        <span className="text-[13px] font-semibold text-text-primary">
                          {formatCompactUsd(item.totalExposureUsd, { hideBalances })}
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-text-dim" />
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="flex-1 h-[6px] rounded-full bg-[#24242D] overflow-hidden flex gap-[2px]">
                        <div
                          className="h-full bg-perp-long rounded-l-full"
                          style={{ width: `${item.longPct}%` }}
                        />
                        <div
                          className="h-full bg-perp-short rounded-r-full"
                          style={{ width: `${item.shortPct}%` }}
                        />
                      </div>
                      <span className="text-[10.5px] num-mono shrink-0">
                        <span className="text-perp-long font-semibold">
                          {item.longPct.toFixed(0)}%
                        </span>
                        <span className="text-text-dim mx-0.5">/</span>
                        <span className="text-perp-short font-semibold">
                          {item.shortPct.toFixed(0)}%
                        </span>
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[10.5px] text-text-muted num-mono">
                      <span>
                        {item.longWalletCount}L · {item.shortWalletCount}S whale
                      </span>
                      <span>
                        <span className="text-perp-long">
                          L {formatCompactUsd(item.longUsd, { hideBalances })}
                        </span>
                        <span className="text-text-dim mx-1">·</span>
                        <span className="text-perp-short">
                          S {formatCompactUsd(item.shortUsd, { hideBalances })}
                        </span>
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )
        ) : filteredSpot.length === 0 ? (
          <div className="px-6 py-14 text-center text-[13px] text-text-muted">
            Belum ada arus Spot non-stablecoin yang cocok hari ini (WIB).
          </div>
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {filteredSpot.map((tok) => {
              const isAcc = tok.netFlowUsd > 1e-6;
              const isDist = tok.netFlowUsd < -1e-6;
              return (
                <button
                  key={tok.symbol}
                  type="button"
                  onClick={() => setDrawerTarget({ kind: 'spot', symbol: tok.symbol })}
                  className="w-full px-4 sm:px-5 py-3 hover:bg-white/[0.03] transition-colors cursor-pointer group flex items-center justify-between gap-3 text-left"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13.5px] font-semibold text-text-primary group-hover:text-white">
                        {tok.symbol}
                      </span>
                      <StatusBadge tone={isAcc ? 'spotBuy' : isDist ? 'spotSell' : 'neutral'}>
                        {isAcc ? '+ Akumulasi' : isDist ? '- Distribusi' : 'Netral'}
                      </StatusBadge>
                    </div>
                    <div className="text-[11px] text-text-muted num-mono">
                      {tok.totalWalletCount} wallet ({tok.buyerWalletCount} beli ·{' '}
                      {tok.sellerWalletCount} jual)
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 num-mono text-right">
                    <div>
                      <div
                        className={`text-[13.5px] font-semibold ${
                          isAcc
                            ? 'text-spot-buy'
                            : isDist
                              ? 'text-spot-sell'
                              : 'text-text-secondary'
                        }`}
                      >
                        {formatCompactUsd(tok.netFlowUsd, { signed: true, hideBalances })}
                      </div>
                      <div className="text-[10.5px] text-text-muted">
                        Beli {formatCompactUsd(tok.buyUsd, { hideBalances })} · Jual{' '}
                        {formatCompactUsd(tok.sellUsd, { hideBalances })}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-text-dim group-hover:text-text-primary shrink-0" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <CoinConsensusDrawer
        target={drawerTarget}
        wallets={scopedWallets}
        snapshots={snapshots}
        excludeMarketMakers={excludeMarketMakers}
        hideBalances={hideBalances}
        onClose={() => setDrawerTarget(null)}
        onSelectWallet={onSelectWallet}
      />
    </div>
  );
});
