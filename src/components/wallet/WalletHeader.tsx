import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Pencil,
  RefreshCw,
  Star,
} from 'lucide-react';
import { getExplorerLinks } from '../../constants/explorers';
import type { UserAbstractionMode } from '../../schemas/hyperliquidApi';
import type { WsConnectionStatus } from '../../services/wsManager';
import { shortenAddress } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';

interface WalletHeaderProps {
  address: string;
  label: string;
  note?: string;
  pinned: boolean;
  mode: UserAbstractionMode | null;
  activeHip3Dexs: readonly string[];
  subAccountCount: number | null;
  positionCount: number;
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  isLoading: boolean;
  isRefreshing: boolean;
  isFromCache: boolean;
  hasError: boolean;
  lastUpdatedAt: number | null;
  hideBalances: boolean;
  onToggleHideBalances: () => void;
  onTogglePin: () => void;
  onOpenEdit: () => void;
  onRefresh: () => void;
}

function getLiveStatusPresentation(params: {
  isLeader: boolean;
  wsStatus: WsConnectionStatus;
  hasError: boolean;
}): { dotClass: string; textClass: string; label: string } {
  if (!params.isLeader) {
    return {
      dotClass: 'bg-[#94A3B8]',
      textClass: 'text-[#94A3B8]',
      label: 'Mode Pasif',
    };
  }
  if (params.hasError) {
    return {
      dotClass: 'bg-[#EF4444]',
      textClass: 'text-[#EF4444]',
      label: 'Error',
    };
  }
  if (params.wsStatus === 'live') {
    return {
      dotClass: 'bg-[#22C55E]',
      textClass: 'text-[#22C55E]',
      label: 'Live',
    };
  }
  if (params.wsStatus === 'reconnecting' || params.wsStatus === 'connecting') {
    return {
      dotClass: 'bg-[#EAB308] animate-pulse',
      textClass: 'text-[#EAB308]',
      label: 'Reconnecting...',
    };
  }
  return {
    dotClass: 'bg-[#6E7785]',
    textClass: 'text-[#8B94A3]',
    label: 'Offline',
  };
}

export function WalletHeader({
  address,
  label,
  note,
  pinned,
  mode,
  activeHip3Dexs,
  subAccountCount,
  positionCount,
  isLeader,
  wsStatus,
  isLoading,
  isRefreshing,
  isFromCache,
  hasError,
  lastUpdatedAt,
  hideBalances,
  onToggleHideBalances,
  onTogglePin,
  onOpenEdit,
  onRefresh,
}: WalletHeaderProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const links = getExplorerLinks(address);
  const liveStatus = getLiveStatusPresentation({ isLeader, wsStatus, hasError });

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
      // Clipboard API may be blocked in non-HTTPS contexts
    }
  };

  return (
    <header className="flex flex-wrap items-center justify-between gap-4 px-0.5 pt-1">
      {/* Left: Identity, Signal Pills (HIP-3 only), Dot-Separated Metadata, Pin & Edit */}
      <div className="space-y-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[20px] leading-[26px] font-semibold tracking-[-0.015em] text-[#F5F7FA]">
            {label}
          </h1>

          {activeHip3Dexs.map((dex) => (
            <span
              key={dex}
              className="px-2 py-0.5 rounded-[5px] bg-[rgba(167,139,250,0.13)] text-[#C4B5FD] text-[10.5px] font-semibold tracking-[0.02em]"
            >
              HIP-3 · {dex}
            </span>
          ))}

          <button
            type="button"
            onClick={handleCopy}
            title={`Salin alamat lengkap: ${address}`}
            className="inline-flex items-center gap-1.5 text-[12.5px] text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer tabular-nums-strict"
          >
            <span>{shortenAddress(address)}</span>
            {copied ? (
              <Check className="w-3.5 h-3.5 text-[#22C55E]" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-[#5A6372]" />
            )}
          </button>

          {mode ? (
            <span className="text-[12px] text-[#6E7785]">· {mode}</span>
          ) : null}

          {subAccountCount !== null ? (
            <span className="text-[12px] text-[#6E7785]">
              · {subAccountCount} sub-account
            </span>
          ) : (
            <span className="text-[12px] text-[#6E7785]">
              · {positionCount} posisi aktif
            </span>
          )}

          <button
            type="button"
            onClick={onTogglePin}
            title={pinned ? 'Lepas Pin wallet' : 'Pin wallet (prioritas WebSocket userFills)'}
            aria-label={pinned ? 'Lepas Pin wallet' : 'Pin wallet'}
            className="p-1 rounded-md hover:bg-white/[0.05] transition-colors cursor-pointer"
          >
            <Star
              className={`w-3.5 h-3.5 ${
                pinned
                  ? 'text-[#EAB308] fill-[#EAB308]'
                  : 'text-[#5A6372] hover:text-[#E5E7EB]'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={onOpenEdit}
            title="Edit label, catatan & tag wallet"
            aria-label="Edit wallet"
            className="p-1 rounded-md text-[#5A6372] hover:text-[#F5F7FA] hover:bg-white/[0.05] transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#5A6372]">
          <span className="truncate max-w-[540px]">
            {note && note.trim().length > 0 ? note : address}
          </span>
          {lastUpdatedAt ? (
            <span className="tabular-nums-strict text-[11px] text-[#5A6372]">
              ·{' '}
              {!isLeader
                ? `Cache Dexie · ${formatWibTime(lastUpdatedAt)}`
                : isFromCache && isRefreshing
                  ? 'Cache · menyegarkan...'
                  : `Update ${formatWibTime(lastUpdatedAt)}`}
            </span>
          ) : null}
        </div>
      </div>

      {/* Right: Live WS / Passive Status, Manual Refresh Ghost, External Explorer Ghost Links, Eye Toggle */}
      <div className="flex flex-wrap items-center gap-3 text-[12px]">
        <button
          type="button"
          onClick={onRefresh}
          disabled={!isLeader || isLoading || isRefreshing}
          title={
            isLeader
              ? 'Muat ulang data wallet ini'
              : 'Mode Pasif: klik Ambil Alih untuk menyegarkan dari tab ini'
          }
          className="inline-flex items-center gap-1.5 text-[#8B94A3] hover:text-[#F5F7FA] disabled:opacity-65 disabled:cursor-default transition-colors cursor-pointer"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${liveStatus.dotClass}`} />
          <span className={`font-medium ${liveStatus.textClass}`}>{liveStatus.label}</span>
          {isLeader ? (
            <RefreshCw
              className={`w-3 h-3 text-[#6E7785] ${
                isLoading || isRefreshing ? 'animate-spin text-[#D4F63D]' : ''
              }`}
            />
          ) : null}
        </button>

        <span className="w-px h-3.5 bg-white/[0.08]" />

        <nav aria-label="Tautan explorer eksternal" className="flex items-center gap-2.5 text-[#8B94A3]">
          <a
            href={links.arkham}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-[#F5F7FA] transition-colors"
          >
            <span>Arkham</span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
          <span className="text-[#38404D]">·</span>
          <a
            href={links.hypurrscan}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-[#F5F7FA] transition-colors"
          >
            <span>Hypurrscan</span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
          <span className="text-[#38404D]">·</span>
          <a
            href={links.hyperdash}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-[#F5F7FA] transition-colors"
          >
            <span>Hyperdash</span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
          <span className="text-[#38404D]">·</span>
          <a
            href={links.hyperliquid}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-[#F5F7FA] transition-colors"
          >
            <span>HL</span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>
        </nav>

        <span className="w-px h-3.5 bg-white/[0.08]" />

        <button
          type="button"
          onClick={onToggleHideBalances}
          title={hideBalances ? 'Tampilkan angka saldo' : 'Sembunyikan angka saldo'}
          aria-label={hideBalances ? 'Tampilkan angka saldo' : 'Sembunyikan angka saldo'}
          className="p-1.5 rounded-md text-[#8B94A3] hover:text-[#F5F7FA] hover:bg-white/[0.05] transition-colors cursor-pointer"
        >
          {hideBalances ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
}
