import { memo, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Flame,
  ShieldAlert,
} from 'lucide-react';
import {
  selectLiquidationRiskPositions,
  type CoinConsensusResult,
  type OverviewKpis,
  type SpotMetaLookup,
  type UnifiedActivityItem,
} from '../../domain';
import type {
  TrackerDatabase,
  WalletSnapshotRecord,
  WatchlistWalletRecord,
} from '../../db/trackerDb';
import type { DetailTabId } from '../../hooks/useSingleWalletData';
import { formatCompactUsd } from '../../utils/format';
import {
  CoinConsensusDrawer,
  type ConsensusDrawerTarget,
} from '../overview/CoinConsensusDrawer';
import { OverviewLiqRiskTable } from '../overview/OverviewLiqRiskTable';
import { OverviewUnifiedFeed } from '../overview/OverviewUnifiedFeed';
import {
  InfoTooltip,
  SearchInput,
  SegmentedControl,
  StatusBadge,
  type SegmentedOption,
} from '../ui/Primitives';

export type MarketRadarFocus = 'consensus' | 'feed' | 'risk';
type CoinMarketTab = 'perp' | 'spot';
type CoinSortKey = 'exposure' | 'bias' | 'wallets';
type RadarRightTab = 'feed' | 'risk';

const COIN_TAB_OPTIONS: readonly SegmentedOption<CoinMarketTab>[] = [
  { value: 'perp', label: 'Perp Long / Short' },
  { value: 'spot', label: 'Arus Spot' },
];

export interface MarketRadarPageProps {
  wallets: readonly WatchlistWalletRecord[];
  snapshots: readonly WalletSnapshotRecord[];
  spotLookup: SpotMetaLookup | null;
  kpis: OverviewKpis;
  consensus: CoinConsensusResult;
  feedRefreshSignal: number;
  excludeMarketMakers: boolean;
  hideBalances: boolean;
  initialCoin?: string | null;
  initialFocus?: MarketRadarFocus;
  onClearInitialIntent?: () => void;
  onToggleExcludeMarketMakers: () => void;
  onNavigateToWallet: (target: {
    address: string;
    tab?: DetailTabId;
    scrollToTransfers?: boolean;
  }) => void;
  db?: TrackerDatabase;
}

/**
 * Page 3 — `Pasar & Radar` (Asset-Level Market Intelligence Workspace).
 * Distinct visual layout:
 *  - Compact single-row Market Pulse Ribbon on top
 *  - 2-Column Split Command Radar on desktop (`58%` Left Coin Consensus | `42%` Right Activity & Liquidation Radar)
 *  - Clean 3-tab mobile switcher (`< xl`) for zero-friction phone navigation
 */
export const MarketRadarPage = memo(function MarketRadarPage({
  wallets,
  snapshots,
  spotLookup,
  kpis,
  consensus,
  feedRefreshSignal,
  excludeMarketMakers,
  hideBalances,
  initialCoin,
  initialFocus = 'consensus',
  onClearInitialIntent,
  onToggleExcludeMarketMakers,
  onNavigateToWallet,
  db,
}: MarketRadarPageProps) {
  const [coinTab, setCoinTab] = useState<CoinMarketTab>('perp');
  const [coinSearch, setCoinSearch] = useState('');
  const [coinSort, setCoinSort] = useState<CoinSortKey>('exposure');
  const [radarTab, setRadarTab] = useState<RadarRightTab>(
    initialFocus === 'risk' ? 'risk' : 'feed',
  );
  const [mobileSection, setMobileSection] = useState<MarketRadarFocus>(initialFocus);
  const [drawerTarget, setDrawerTarget] = useState<ConsensusDrawerTarget | null>(null);

  // Sync deep-link intents from Ringkasan or Ctrl+K Quick Jump
  useEffect(() => {
    if (initialFocus === 'risk') {
      setRadarTab('risk');
      setMobileSection('risk');
    } else if (initialFocus === 'feed') {
      setRadarTab('feed');
      setMobileSection('feed');
    } else if (initialFocus === 'consensus') {
      setMobileSection('consensus');
    }

    if (initialCoin) {
      const perpMatch = consensus.perpCoins.find(
        (c) => c.coin.toLowerCase() === initialCoin.toLowerCase(),
      );
      if (perpMatch) {
        setCoinTab('perp');
        setMobileSection('consensus');
        setDrawerTarget({ kind: 'perp', coin: perpMatch.coin });
      } else {
        const spotMatch = consensus.spotTokens.find(
          (s) => s.symbol.toLowerCase() === initialCoin.toLowerCase(),
        );
        if (spotMatch) {
          setCoinTab('spot');
          setMobileSection('consensus');
          setDrawerTarget({ kind: 'spot', symbol: spotMatch.symbol });
        }
      }
      onClearInitialIntent?.();
    }
  }, [
    initialCoin,
    initialFocus,
    consensus.perpCoins,
    consensus.spotTokens,
    onClearInitialIntent,
  ]);

  const riskCounts = useMemo(() => {
    const allRisk = selectLiquidationRiskPositions({
      wallets,
      snapshots,
      includeMediumRisk: true,
      excludeMarketMakers,
    });
    let high = 0;
    let med = 0;
    for (const r of allRisk) {
      if (r.risk === 'HIGH') high++;
      else if (r.risk === 'MED') med++;
    }
    return { high, med, total: allRisk.length };
  }, [wallets, snapshots, excludeMarketMakers]);

  const filteredPerpCoins = useMemo(() => {
    const q = coinSearch.trim().toLowerCase();
    const list = q
      ? consensus.perpCoins.filter(
          (c) =>
            c.ticker.toLowerCase().includes(q) ||
            c.coin.toLowerCase().includes(q) ||
            (c.hip3Badge?.toLowerCase().includes(q) ?? false),
        )
      : [...consensus.perpCoins];

    if (coinSort === 'bias') {
      list.sort((a, b) => Math.abs(b.longPct - 50) - Math.abs(a.longPct - 50));
    } else if (coinSort === 'wallets') {
      list.sort((a, b) => b.totalWalletCount - a.totalWalletCount);
    } else {
      list.sort((a, b) => b.totalExposureUsd - a.totalExposureUsd);
    }
    return list;
  }, [consensus.perpCoins, coinSearch, coinSort]);

  const filteredSpotTokens = useMemo(() => {
    const q = coinSearch.trim().toLowerCase();
    if (!q) return consensus.spotTokens;
    return consensus.spotTokens.filter((s) => s.symbol.toLowerCase().includes(q));
  }, [consensus.spotTokens, coinSearch]);

  const top6Perp = useMemo(() => consensus.perpCoins.slice(0, 6), [consensus.perpCoins]);
  const maxTop6Exposure = top6Perp[0]?.totalExposureUsd ?? 0;

  const handleSelectActivity = (item: UnifiedActivityItem) => {
    if (item.kind === 'TRANSFER') {
      onNavigateToWallet({
        address: item.walletAddress,
        tab: 'perp',
        scrollToTransfers: true,
      });
      return;
    }
    if (item.kind === 'SPOT') {
      onNavigateToWallet({ address: item.walletAddress, tab: 'spot' });
      return;
    }
    onNavigateToWallet({ address: item.walletAddress, tab: 'perp' });
  };

  const totalPerpExposure = kpis.perpLongUsd + kpis.perpShortUsd;

  return (
    <div className="space-y-4 min-w-0">
      {/* Page Title + Compact Market Pulse Ribbon (Single Strip, NOT 3 Heavy Cards!) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-text-primary leading-tight">
              Pasar &amp; Radar
            </h1>
            <p className="text-[12.5px] text-text-muted mt-0.5">
              Perspektif aset lintas whale — arah taruhan per koin, transaksi besar WIB, dan posisi
              dekat likuidasi.
            </p>
          </div>
          <span className="text-[11px] text-text-muted num-mono">
            {consensus.includedWalletCount} wallet dihitung
            {consensus.excludedMarketMakerCount > 0
              ? ` · ${consensus.excludedMarketMakerCount} MM dikecualikan`
              : ''}
          </span>
        </div>

        {/* Single Horizontal Pulse Ribbon */}
        <div className="rounded-[14px] bg-surface-panel border border-white/[0.075] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-white/[0.06] overflow-hidden">
          <div className="px-4 py-3 space-y-1 min-w-0">
            <div className="text-[10.5px] font-medium text-text-muted">Dominasi Pasar Perp</div>
            <div className="flex items-center gap-2 num-mono">
              <span className="text-[14px] font-semibold text-perp-long">
                L {kpis.longPct.toFixed(0)}%
              </span>
              <span className="text-text-dim">/</span>
              <span className="text-[14px] font-semibold text-perp-short">
                S {kpis.shortPct.toFixed(0)}%
              </span>
            </div>
          </div>

          <div className="px-4 py-3 space-y-1 min-w-0">
            <div className="text-[10.5px] font-medium text-text-muted">Total Eksposur Perp</div>
            <div className="flex items-baseline gap-2 num-mono">
              <span className="text-[14px] font-semibold text-text-primary truncate">
                {formatCompactUsd(totalPerpExposure, { hideBalances })}
              </span>
              <span className="text-[11px] text-text-muted shrink-0">
                {consensus.perpCoins.length} koin
              </span>
            </div>
          </div>

          <div className="px-4 py-3 space-y-1 min-w-0">
            <div className="text-[10.5px] font-medium text-text-muted">Arus Spot Bersih (WIB)</div>
            <div className="flex items-baseline gap-2 num-mono">
              <span
                className={`text-[14px] font-semibold truncate ${
                  kpis.netSpotFlowTodayUsd > 1e-6
                    ? 'text-spot-buy'
                    : kpis.netSpotFlowTodayUsd < -1e-6
                      ? 'text-spot-sell'
                      : 'text-text-body'
                }`}
              >
                {formatCompactUsd(kpis.netSpotFlowTodayUsd, { signed: true, hideBalances })}
              </span>
              <span className="text-[11px] text-text-muted font-sans truncate">
                {kpis.spotFlowDirection}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setRadarTab('risk');
              setMobileSection('risk');
            }}
            className="px-4 py-3 space-y-1 min-w-0 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
          >
            <div className="inline-flex items-center gap-1 text-[10.5px] font-medium text-text-muted">
              <span>Radar Likuidasi</span>
              <InfoTooltip
                label="Penjelasan level risiko likuidasi"
                align="right"
                content="Tinggi (<5%) berarti harga pasar sangat dekat dengan harga likuidasi posisi whale. Sedang (5%–10%) perlu diwaspadai saat volatilitas tinggi."
              />
            </div>
            <div className="flex items-center gap-2 num-mono text-[13.5px] font-semibold">
              <span className={riskCounts.high > 0 ? 'text-perp-short' : 'text-perp-long'}>
                {riskCounts.high} Tinggi
              </span>
              <span className="text-text-dim">·</span>
              <span className={riskCounts.med > 0 ? 'text-risk-med' : 'text-text-muted'}>
                {riskCounts.med} Sedang
              </span>
            </div>
          </button>
        </div>
      </div>

      {/* Mobile / Tablet Section Switcher (< xl) */}
      <div className="xl:hidden grid grid-cols-3 gap-1 rounded-[12px] bg-surface-frame border border-border-default p-1">
        {(
          [
            { id: 'consensus', label: 'Konsensus Koin' },
            { id: 'feed', label: 'Feed Besar' },
            { id: 'risk', label: `Likuidasi (${riskCounts.high})` },
          ] as const
        ).map((tab) => {
          const active = mobileSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMobileSection(tab.id);
                if (tab.id === 'feed' || tab.id === 'risk') {
                  setRadarTab(tab.id);
                }
              }}
              className={`h-[34px] rounded-[9px] text-[12px] transition-colors cursor-pointer truncate px-2 ${
                active
                  ? 'bg-surface-elevated text-text-primary font-semibold border border-white/[0.1]'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* =========================================================================
          MAIN 2-COLUMN SPLIT COMMAND RADAR (58% Coin Consensus | 42% Live Radar)
         ========================================================================= */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,58fr)_minmax(0,42fr)] gap-5 items-start">
        {/* LEFT COLUMN (58%): ASSET CONSENSUS (Perp Long vs Short + Spot Flow) */}
        <section
          aria-label="Konsensus Aset Lintas Whale"
          className={`${
            mobileSection !== 'consensus' ? 'hidden xl:flex' : 'flex'
          } flex-col rounded-[18px] bg-surface-panel border border-white/[0.075] overflow-hidden min-w-0`}
        >
          {/* Header & Controls */}
          <div className="p-4 border-b border-white/[0.07] bg-surface-frame/70 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-accent-blue" aria-hidden="true" />
                <h2 className="text-[14.5px] font-semibold text-text-primary">
                  Konsensus per Koin
                </h2>
              </div>
              <SegmentedControl
                options={COIN_TAB_OPTIONS}
                value={coinTab}
                onChange={setCoinTab}
                ariaLabel="Pilih pasar konsensus"
                mode="tabs"
                size="xs"
                accentActive
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <SearchInput
                value={coinSearch}
                onValueChange={setCoinSearch}
                placeholder="Cari ticker koin (BTC, ETH, HYPE)..."
                aria-label="Cari koin konsensus"
                size="xs"
                containerClassName="flex-1"
              />

              {coinTab === 'perp' ? (
                <div className="relative inline-flex items-center shrink-0">
                  <select
                    value={coinSort}
                    onChange={(e) => setCoinSort(e.target.value as CoinSortKey)}
                    aria-label="Urutkan koin"
                    className="w-full sm:w-auto appearance-none h-[34px] sm:h-[30px] pl-3 pr-7 rounded-full bg-surface-input border border-border-default text-[16px] sm:text-[11.5px] font-medium text-text-body cursor-pointer"
                  >
                    <option value="exposure" className="bg-surface-panel text-text-primary">
                      Urut: Eksposur Terbesar
                    </option>
                    <option value="bias" className="bg-surface-panel text-text-primary">
                      Urut: Bias Terkuat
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
              ) : null}
            </div>
          </div>

          {/* Visual Top-6 Exposure Bar Map (Only on Perp view without search) */}
          {coinTab === 'perp' && !coinSearch.trim() && top6Perp.length > 0 ? (
            <div className="px-4 sm:px-5 py-4 border-b border-white/[0.06] bg-surface-plot/55 space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-text-secondary">
                  <Flame className="w-3.5 h-3.5 text-accent-orange" aria-hidden="true" />
                  <span>6 Koin Eksposur Terbesar (klik untuk lihat daftar whale)</span>
                </span>
                <span className="text-text-muted hidden sm:inline">Hijau = Long · Merah = Short</span>
              </div>

              <div className="space-y-2">
                {top6Perp.map((c) => {
                  const widthPct =
                    maxTop6Exposure > 1e-6
                      ? Math.max(12, (c.totalExposureUsd / maxTop6Exposure) * 100)
                      : 0;
                  return (
                    <button
                      key={`bar:${c.coin}`}
                      type="button"
                      onClick={() => setDrawerTarget({ kind: 'perp', coin: c.coin })}
                      className="w-full flex items-center gap-3 group cursor-pointer text-left"
                    >
                      <span className="w-[54px] text-[12px] font-semibold text-text-body group-hover:text-white truncate shrink-0">
                        {c.ticker}
                      </span>
                      <div className="flex-1 h-[9px] rounded-full bg-[#1E1E26] overflow-hidden">
                        <div
                          className="h-full flex rounded-full overflow-hidden"
                          style={{ width: `${widthPct}%` }}
                        >
                          <div
                            className="h-full bg-perp-long"
                            style={{ width: `${c.longPct}%` }}
                          />
                          <div
                            className="h-full bg-perp-short"
                            style={{ width: `${c.shortPct}%` }}
                          />
                        </div>
                      </div>
                      <span className="w-[66px] text-right text-[11.5px] font-medium text-text-primary num-mono shrink-0">
                        {formatCompactUsd(c.totalExposureUsd, { hideBalances })}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Full Coin / Spot Token List */}
          {coinTab === 'perp' ? (
            filteredPerpCoins.length === 0 ? (
              <div className="px-6 py-14 text-center text-[13px] text-text-muted">
                Tidak ada koin Perp aktif yang cocok dengan pencarian Anda.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05] max-h-[600px] overflow-y-auto">
                {filteredPerpCoins.map((item) => (
                  <button
                    key={item.coin}
                    type="button"
                    onClick={() => setDrawerTarget({ kind: 'perp', coin: item.coin })}
                    className="w-full px-4 sm:px-5 py-3 hover:bg-white/[0.03] transition-colors cursor-pointer group flex items-center justify-between gap-3 text-left"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13.5px] font-semibold text-text-primary group-hover:text-white">
                          {item.ticker}
                        </span>
                        {item.hip3Badge ? (
                          <span className="px-1.5 py-0 rounded-[4px] bg-[rgba(155,138,251,0.14)] text-hip3 text-[9.5px] font-semibold">
                            {item.hip3Badge}
                          </span>
                        ) : null}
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
                        <span className="text-[11px] text-text-muted num-mono">
                          {item.longWalletCount}L · {item.shortWalletCount}S
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5 max-w-[300px]">
                        <div className="flex-1 h-[5px] rounded-full bg-[#24242D] overflow-hidden flex gap-[2px]">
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
                          <span className="text-perp-long">{item.longPct.toFixed(0)}%</span>
                          <span className="text-text-dim mx-1">/</span>
                          <span className="text-perp-short">{item.shortPct.toFixed(0)}%</span>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 num-mono text-right">
                      <div>
                        <div className="text-[13px] font-semibold text-text-primary">
                          {formatCompactUsd(item.totalExposureUsd, { hideBalances })}
                        </div>
                        <div className="text-[10.5px] text-text-muted">
                          <span className="text-perp-long">
                            L {formatCompactUsd(item.longUsd, { hideBalances })}
                          </span>{' '}
                          ·{' '}
                          <span className="text-perp-short">
                            S {formatCompactUsd(item.shortUsd, { hideBalances })}
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-text-dim group-hover:text-text-primary shrink-0" />
                    </div>
                  </button>
                ))}
              </div>
            )
          ) : filteredSpotTokens.length === 0 ? (
            <div className="px-6 py-14 text-center text-[13px] text-text-muted">
              Belum ada arus Spot non-stablecoin hari ini (WIB).
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05] max-h-[600px] overflow-y-auto">
              {filteredSpotTokens.map((tok) => {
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
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-semibold text-text-primary group-hover:text-white">
                          {tok.symbol}
                        </span>
                        <StatusBadge
                          tone={isAcc ? 'spotBuy' : isDist ? 'spotSell' : 'neutral'}
                          className="text-[9.5px] px-1.5 py-0"
                        >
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
                          className={`text-[13px] font-semibold ${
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
                          B {formatCompactUsd(tok.buyUsd, { hideBalances })} · J{' '}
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

        {/* RIGHT COLUMN (42%): LIVE WHALE ACTIVITY FEED & LIQUIDATION RADAR */}
        <section
          aria-label="Feed Aktivitas Besar dan Radar Likuidasi"
          className={`${
            mobileSection === 'consensus' ? 'hidden xl:flex' : 'flex'
          } flex-col rounded-[18px] bg-surface-panel border border-white/[0.075] overflow-hidden min-w-0`}
        >
          <div className="p-3.5 sm:p-4 border-b border-white/[0.07] bg-surface-frame/70 flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Pilih mode radar"
              className="inline-flex items-center gap-1 rounded-full bg-surface-input border border-border-default p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={radarTab === 'feed'}
                onClick={() => {
                  setRadarTab('feed');
                  setMobileSection('feed');
                }}
                className={`h-[28px] px-3 rounded-full text-[11.5px] inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  radarTab === 'feed'
                    ? 'bg-surface-elevated text-text-primary font-semibold'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                <Activity className="w-3.5 h-3.5 text-accent-blue" aria-hidden="true" />
                <span>Feed Aktivitas</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={radarTab === 'risk'}
                onClick={() => {
                  setRadarTab('risk');
                  setMobileSection('risk');
                }}
                className={`h-[28px] px-3 rounded-full text-[11.5px] inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  radarTab === 'risk'
                    ? 'bg-surface-elevated text-text-primary font-semibold'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5 text-perp-short" aria-hidden="true" />
                <span>Likuidasi</span>
                {riskCounts.high > 0 ? (
                  <span className="px-1.5 rounded-full bg-perp-short text-white text-[9.5px] font-bold num-mono leading-[15px]">
                    {riskCounts.high}
                  </span>
                ) : null}
              </button>
            </div>

            <span className="text-[11px] text-text-muted">WIB · Klik baris ke Detail</span>
          </div>

          <div className="max-h-[760px] overflow-y-auto">
            {radarTab === 'feed' ? (
              <OverviewUnifiedFeed
                wallets={wallets}
                spotLookup={spotLookup}
                refreshSignal={feedRefreshSignal}
                excludeMarketMakers={excludeMarketMakers}
                onToggleExcludeMarketMakers={onToggleExcludeMarketMakers}
                hideBalances={hideBalances}
                onSelectActivity={handleSelectActivity}
                db={db}
              />
            ) : (
              <OverviewLiqRiskTable
                wallets={wallets}
                snapshots={snapshots}
                excludeMarketMakers={excludeMarketMakers}
                hideBalances={hideBalances}
                onSelectWalletPerp={(address) =>
                  onNavigateToWallet({ address, tab: 'perp' })
                }
              />
            )}
          </div>
        </section>
      </div>

      {/* Zero-API Coin Detail Slide-Over Drawer */}
      <CoinConsensusDrawer
        target={drawerTarget}
        wallets={wallets}
        snapshots={snapshots}
        excludeMarketMakers={excludeMarketMakers}
        hideBalances={hideBalances}
        onClose={() => setDrawerTarget(null)}
        onSelectWallet={(address, tab) => onNavigateToWallet({ address, tab })}
      />
    </div>
  );
});
