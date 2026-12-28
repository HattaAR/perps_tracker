import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Pencil,
  RefreshCw,
  Star,
} from 'lucide-react';
import { getExplorerLinks } from '../../constants/explorers';
import type { AccountEquityResult } from '../../domain';
import type { UserAbstractionMode } from '../../schemas/hyperliquidApi';
import type { WsConnectionStatus } from '../../services/wsManager';
import { formatCompactUsd, shortenAddress } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';
import { StatusBadge, type StatusBadgeTone } from '../ui/Primitives';

interface WalletHeaderProps {
  address: string;
  label: string;
  note?: string;
  tags?: readonly string[];
  pinned: boolean;
  mode: UserAbstractionMode | null;
  activeHip3Dexs: readonly string[];
  subAccountCount: number | null;
  positionCount: number;
  equity: AccountEquityResult | null;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  isLoading: boolean;
  isRefreshing: boolean;
  isFromCache: boolean;
  hasError: boolean;
  lastUpdatedAt: number | null;
  hideBalances: boolean;
  onTogglePin: () => void;
  onOpenEdit: () => void;
  onRefresh: () => void;
}

function getLiveStatusMeta(params: {
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  hasError: boolean;
}): { tone: StatusBadgeTone; label: string; pulse: boolean } {
  if (!params.isLeader) {
    return { tone: 'passive', label: 'Mode Pasif', pulse: false };
  }
  if (params.hasError) {
    return { tone: 'short', label: 'Error', pulse: false };
  }
  if (params.wsStatus === 'live') {
    return { tone: 'live', label: 'WS Live', pulse: false };
  }
  if (params.wsStatus === 'reconnecting' || params.wsStatus === 'connecting') {
    return { tone: 'reconnecting', label: 'Reconnecting', pulse: true };
  }
  return { tone: 'offline', label: 'Offline', pulse: false };
}

/**
 * Row 2 Left Panel (`35%`) of Detail Wallet Bento Grid — Identitas & Alokasi Wallet.
 * Displays label, address + copy, ghost explorer links (Arkham/Hypurrscan/Hyperdash/Explorer),
 * WS status, and Perp vs Spot allocation bar.
 */
export function WalletHeader({
  address,
  label,
  note,
  tags = [],
  pinned,
  mode,
  activeHip3Dexs,
  subAccountCount,
  positionCount,
  equity,
  isLeader,
  wsStatus,
  isLoading,
  isRefreshing,
  isFromCache,
  hasError,
  lastUpdatedAt,
  hideBalances,
  onTogglePin,
  onOpenEdit,
  onRefresh,
}: WalletHeaderProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const links = getExplorerLinks(address);
  const liveStatus = getLiveStatusMeta({ isLeader, wsStatus, hasError });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1600);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  // Allocation breakdown (Perp Margin/Equity vs Spot Non-Stable vs Stablecoin/B&L)
  const perpEquityUsd = equity
    ? equity.requiresBorrowLend
      ? Math.max(0, equity.accountValueUsd - equity.spotTotalUsd)
      : Math.max(0, equity.mainPerpAccountValueUsd + equity.hip3PerpAccountValueUsd)
    : 0;
  const spotNonStableUsd = equity ? Math.max(0, equity.spotNonStableUsd) : 0;
  const spotStableUsd = equity ? Math.max(0, equity.spotStableUsd) : 0;
  const allocSum = perpEquityUsd + spotNonStableUsd + spotStableUsd;

  const perpPct = allocSum > 1e-6 ? (perpEquityUsd / allocSum) * 100 : 0;
  const spotNonStablePct = allocSum > 1e-6 ? (spotNonStableUsd / allocSum) * 100 : 0;
  const spotStablePct = allocSum > 1e-6 ? (spotStableUsd / allocSum) * 100 : 0;

  const allocSegments = [
    {
      id: 'perp',
      label: equity?.requiresBorrowLend ? 'Borrow / Lend & Perp' : 'Perp Margin',
      usd: perpEquityUsd,
      pct: perpPct,
      barClass: 'bg-accent-brand',
      dotClass: 'bg-accent-brand',
      pctClass: 'text-accent-brand',
    },
    {
      id: 'spot-nonstable',
      label: 'Spot Non-Stablecoin',
      usd: spotNonStableUsd,
      pct: spotNonStablePct,
      barClass: 'bg-spot-buy',
      dotClass: 'bg-spot-buy',
      pctClass: 'text-spot-buy',
    },
    {
      id: 'spot-stable',
      label: 'Kas Stablecoin',
      usd: spotStableUsd,
      pct: spotStablePct,
      barClass: 'bg-perp-long',
      dotClass: 'bg-perp-long',
      pctClass: 'text-perp-long',
    },
  ];

  return (
    <section
      aria-label="Identitas dan Alokasi Wallet"
      className="p-4 sm:p-5 flex flex-col justify-between gap-4 min-w-0"
    >
      {/* Top: Identity, Address, WS Status & Explorer Ghost Links */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h1 className="text-[16px] leading-[22px] font-bold tracking-[-0.015em] text-text-primary truncate">
                {label}
              </h1>
              <button
                type="button"
                onClick={onTogglePin}
                title={pinned ? 'Lepas Pin wallet' : 'Pin wallet (prioritas live WS)'}
                aria-label={pinned ? 'Lepas Pin wallet' : 'Pin wallet'}
                className="w-8 h-8 sm:w-auto sm:h-auto p-1 rounded-[6px] sm:rounded-[5px] hover:bg-white/[0.06] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Star
                  className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${
                    pinned
                      ? 'text-risk-med fill-risk-med'
                      : 'text-text-dim hover:text-text-body'
                  }`}
                />
              </button>
              <button
                type="button"
                onClick={onOpenEdit}
                title="Edit label, catatan & tag wallet"
                aria-label="Edit wallet"
                className="w-8 h-8 sm:w-auto sm:h-auto p-1 rounded-[6px] sm:rounded-[5px] text-text-dim hover:text-text-primary hover:bg-white/[0.06] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Pencil className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <button
                type="button"
                onClick={handleCopy}
                title={`Salin alamat: ${address}`}
                className="inline-flex items-center gap-1.5 py-1 -my-1 text-text-secondary hover:text-text-primary num-mono transition-colors cursor-pointer"
              >
                <span>{shortenAddress(address, 8, 6)}</span>
                {copied ? (
                  <Check className="w-3 h-3 text-perp-long" />
                ) : (
                  <Copy className="w-3 h-3 text-text-muted" />
                )}
              </button>
              {mode ? (
                <span className="text-text-muted num-mono">· {mode}</span>
              ) : null}
            </div>
          </div>

          {/* WS Live / Passive Status + Refresh */}
          <button
            type="button"
            onClick={onRefresh}
            disabled={!isLeader || isLoading || isRefreshing}
            title={
              isLeader
                ? 'Muat ulang data wallet ini'
                : 'Mode Pasif: klik Ambil Alih untuk menyegarkan'
            }
            className="inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-default"
          >
            <StatusBadge tone={liveStatus.tone} dot pulse={liveStatus.pulse}>
              {liveStatus.label}
            </StatusBadge>
            {isLeader ? (
              <RefreshCw
                className={`w-3 h-3 text-text-muted hover:text-text-primary ${
                  isLoading || isRefreshing ? 'animate-spin text-accent-brand' : ''
                }`}
              />
            ) : null}
          </button>
        </div>

        {/* Tags, HIP-3 Badges & Note */}
        {(tags.length > 0 || activeHip3Dexs.length > 0 || (note && note.trim().length > 0)) ? (
          <div className="space-y-1.5">
            {(tags.length > 0 || activeHip3Dexs.length > 0) ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeHip3Dexs.map((dex) => (
                  <span
                    key={dex}
                    className="px-1.5 py-0.5 rounded-[4px] bg-[rgba(167,139,250,0.13)] text-hip3 text-[10px] font-semibold"
                  >
                    HIP-3 · {dex}
                  </span>
                ))}
                {tags.map((t) => (
                  <span
                    key={t}
                    className="px-1.5 py-0.5 rounded-[4px] bg-surface-elevated border border-border-default text-[10px] font-medium text-text-secondary"
                  >
                    {t}
                  </span>
                ))}
              </div>
            ) : null}

            {note && note.trim().length > 0 ? (
              <p className="text-[11.5px] text-text-muted leading-[1.45] line-clamp-2">
                {note}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* External Explorer Ghost Links */}
        <nav
          aria-label="Tautan explorer eksternal"
          className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] sm:text-[11px] text-text-secondary pt-0.5"
        >
          <a
            href={links.arkham}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 py-1 sm:py-0 hover:text-accent-brand transition-colors"
          >
            <span>Arkham</span>
            <ExternalLink className="w-2.5 h-2.5 opacity-70" />
          </a>
          <span className="text-text-dim">·</span>
          <a
            href={links.hypurrscan}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 py-1 sm:py-0 hover:text-accent-brand transition-colors"
          >
            <span>Hypurrscan</span>
            <ExternalLink className="w-2.5 h-2.5 opacity-70" />
          </a>
          <span className="text-text-dim">·</span>
          <a
            href={links.hyperdash}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 py-1 sm:py-0 hover:text-accent-brand transition-colors"
          >
            <span>Hyperdash</span>
            <ExternalLink className="w-2.5 h-2.5 opacity-70" />
          </a>
          <span className="text-text-dim">·</span>
          <a
            href={links.hyperliquid}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 py-1 sm:py-0 hover:text-accent-brand transition-colors"
          >
            <span>Explorer</span>
            <ExternalLink className="w-2.5 h-2.5 opacity-70" />
          </a>
        </nav>
      </div>

      {/* Bottom: Perp vs Spot Allocation Stepped Horizontal Bar + Breakdown */}
      <div className="pt-3.5 border-t border-white/[0.06] space-y-3">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-text-body">Alokasi Perp vs Spot</span>
          <span className="text-text-muted num-mono">
            {positionCount} posisi
            {subAccountCount !== null ? ` · ${subAccountCount} sub` : ''}
          </span>
        </div>

        {/* Chunky Horizontal Segmented Ratio Bar */}
        <div className="space-y-1.5">
          {allocSum > 1e-6 ? (
            <div className="flex items-end gap-1.5">
              {allocSegments
                .filter((s) => s.pct > 0.5)
                .map((seg) => (
                  <div
                    key={seg.id}
                    style={{ flexBasis: `${Math.max(16, seg.pct)}%` }}
                    className="min-w-0 space-y-1"
                  >
                    <div className={`text-[10px] font-semibold num-mono truncate ${seg.pctClass}`}>
                      {seg.pct.toFixed(0)}%
                    </div>
                    <div className={`h-[18px] w-full rounded-[4px] ${seg.barClass}`} />
                  </div>
                ))}
            </div>
          ) : (
            <div className="h-[18px] w-full rounded-[4px] bg-surface-elevated" />
          )}
        </div>

        {/* Breakdown Rows */}
        <div className="divide-y divide-white/[0.05]">
          {allocSegments.map((seg) => (
            <div
              key={seg.id}
              className="py-1.5 flex items-center justify-between gap-2 text-[11.5px]"
            >
              <span className="inline-flex items-center gap-2 text-text-secondary truncate">
                <span className={`w-2 h-2 rounded-full shrink-0 ${seg.dotClass}`} />
                <span className="truncate">{seg.label}</span>
              </span>
              <span className="num-mono font-semibold text-text-primary shrink-0">
                {formatCompactUsd(seg.usd, { hideBalances })}
              </span>
            </div>
          ))}
        </div>

        {lastUpdatedAt ? (
          <div className="text-[10.5px] text-text-muted num-mono">
            {!isLeader
              ? `Cache Dexie · ${formatWibTime(lastUpdatedAt)}`
              : isFromCache && isRefreshing
                ? 'Cache · menyegarkan...'
                : `Sinkron ${formatWibTime(lastUpdatedAt)}`}
          </div>
        ) : null}
      </div>
    </section>
  );
}
