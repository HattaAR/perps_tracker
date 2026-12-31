import { memo, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Plus, ShieldCheck, X } from 'lucide-react';
import {
  parseSmartPasteInput,
  type SmartPasteSource,
} from '../../utils/smartPaste';
import { shortenAddress } from '../../utils/format';
import { Button } from '../ui/Primitives';

interface ExistingWalletHint {
  address: string;
  label: string;
}

interface AddWalletSmartPasteModalProps {
  open: boolean;
  existingAddresses: readonly string[];
  existingWallets?: readonly ExistingWalletHint[];
  onClose: () => void;
  onAddWallets: (
    entries: ReadonlyArray<{ address: string; label?: string }>,
  ) => Promise<void>;
}

const SOURCE_LABELS: Record<SmartPasteSource, string> = {
  raw: 'Alamat 0x mentah',
  hyperdash: 'Diekstrak dari Hyperdash',
  hyperbot: 'Diekstrak dari Hyperbot',
  hypurrscan: 'Diekstrak dari Hypurrscan',
  arkham: 'Diekstrak dari Arkham',
  hyperliquid: 'Diekstrak dari Explorer',
  url: 'Diekstrak dari URL',
};

export const AddWalletSmartPasteModal = memo(function AddWalletSmartPasteModal({
  open,
  existingAddresses,
  existingWallets,
  onClose,
  onAddWallets,
}: AddWalletSmartPasteModalProps) {
  const [rawText, setRawText] = useState('');
  const [labelOverrides, setLabelOverrides] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const normalizedExistingSet = useMemo(() => {
    const set = new Set<string>();
    for (const addr of existingAddresses) {
      set.add(addr.trim().toLowerCase());
    }
    if (existingWallets) {
      for (const w of existingWallets) {
        set.add(w.address.trim().toLowerCase());
      }
    }
    return set;
  }, [existingAddresses, existingWallets]);

  const existingLabelByAddress = useMemo(() => {
    const map = new Map<string, string>();
    if (existingWallets) {
      for (const w of existingWallets) {
        map.set(w.address.trim().toLowerCase(), w.label);
      }
    }
    return map;
  }, [existingWallets]);

  const parsed = useMemo(
    () =>
      open
        ? parseSmartPasteInput(rawText, normalizedExistingSet)
        : parseSmartPasteInput('', []),
    [open, rawText, normalizedExistingSet],
  );

  if (!open) return null;

  const duplicateInWatchlist = parsed.duplicates.filter(
    (d) => d.reason === 'already_in_watchlist',
  );
  const duplicateInPaste = parsed.duplicates.filter(
    (d) => d.reason === 'duplicate_in_input',
  );
  const allDuplicatesOnly =
    parsed.validNew.length === 0 &&
    parsed.duplicates.length > 0 &&
    parsed.invalidLines.length === 0 &&
    parsed.entityLinks.length === 0;

  const handleSave = async () => {
    if (parsed.validNew.length === 0 || isSaving) return;

    // Defensive case-insensitive anti-duplicate guard before submission
    const seen = new Set<string>();
    const uniqueToSubmit: Array<{ address: string; label?: string }> = [];
    for (const item of parsed.validNew) {
      const normalized = item.address.trim().toLowerCase();
      if (normalizedExistingSet.has(normalized) || seen.has(normalized)) {
        continue;
      }
      seen.add(normalized);
      uniqueToSubmit.push({
        address: normalized,
        label: labelOverrides[item.address]?.trim() || undefined,
      });
    }

    if (uniqueToSubmit.length === 0) return;

    setIsSaving(true);
    try {
      await onAddWallets(uniqueToSubmit);
      setRawText('');
      setLabelOverrides({});
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tambah Wallet (Smart Paste)"
      data-testid="add-wallet-modal"
      className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-[640px] rounded-t-[16px] sm:rounded-[14px] bg-surface-panel border-t sm:border border-white/[0.1] overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-rail shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-white/[0.18]" />
        </div>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-rail border-b border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1 min-w-0">
            <h2 className="text-[15px] font-semibold text-text-primary flex items-center gap-2">
              <Plus className="w-4 h-4 text-accent-brand shrink-0" aria-hidden="true" />
              <span>Tambah Wallet (Smart Paste)</span>
            </h2>
            <p className="text-[12px] text-text-secondary">
              Tempel satu atau banyak alamat 0x... atau tautan Hyperdash, Hypurrscan, Arkham, &amp;
              Explorer. Duplikat dicegah otomatis tanpa membedakan huruf besar/kecil.
            </p>
          </div>
          <Button
            variant="secondary"
            size="icon"
            onClick={onClose}
            aria-label="Tutup modal"
            className="shrink-0"
          >
            <X className="w-4 h-4 text-text-secondary" />
          </Button>
        </div>

        <div className="px-4 sm:px-5 py-4 space-y-4 overflow-y-auto overscroll-contain">
          <div className="space-y-1.5">
            <label
              htmlFor="smart-paste-textarea"
              className="block text-[11px] font-semibold text-text-secondary"
            >
              Alamat Wallet / Tautan Explorer (Multi-Baris)
            </label>
            <textarea
              id="smart-paste-textarea"
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`https://hyperdash.com/address/0x7e1ad5e2bbe30d6d202e7c41036ea0a07c560be9\nhttps://hypurrscan.io/address/0x380b7a85ca1db98b6b11008db09454987ecd5b84\n0xf17ee7727b73d356efcca6156f96e0be27de1332`}
              className="w-full rounded-[7px] bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border p-3 text-[16px] sm:text-[12px] leading-[1.55] text-text-primary placeholder:text-text-dim num-mono resize-y transition-colors"
            />
          </div>

          {parsed.totalLinesProcessed > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <div className="flex flex-wrap items-center gap-2 num-mono">
                <span className="inline-flex items-center gap-1.5 text-perp-long font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{parsed.validNew.length} alamat valid</span>
                </span>
                {parsed.duplicates.length > 0 ? (
                  <span className="text-risk-med font-medium">
                    · {parsed.duplicates.length} duplikat dilewati
                  </span>
                ) : null}
                {parsed.invalidLines.length > 0 ? (
                  <span className="text-perp-short">
                    · {parsed.invalidLines.length} baris tidak valid
                  </span>
                ) : null}
              </div>

              {parsed.entityLinks.length > 0 ? (
                <span className="text-risk-med font-medium num-mono">
                  {parsed.entityLinks.length} link entitas butuh salin manual
                </span>
              ) : null}
            </div>
          ) : null}

          {parsed.validNew.length > 0 ? (
            <div className="divide-y divide-white/[0.06] border-y border-white/[0.06] max-h-[210px] overflow-y-auto">
              {parsed.validNew.map((entry, idx) => (
                <div
                  key={entry.address}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[12px] font-semibold text-text-primary num-mono shrink-0">
                      {shortenAddress(entry.address, 8, 6)}
                    </span>
                    <span className="text-[11px] text-text-muted truncate">
                      {SOURCE_LABELS[entry.source]}
                    </span>
                  </div>
                  <input
                    type="text"
                    maxLength={80}
                    value={labelOverrides[entry.address] ?? ''}
                    onChange={(e) =>
                      setLabelOverrides((prev) => ({
                        ...prev,
                        [entry.address]: e.target.value,
                      }))
                    }
                    placeholder={`Label opsional (Whale #${normalizedExistingSet.size + idx + 1})`}
                    className="w-full sm:w-[215px] h-[40px] sm:h-[30px] rounded-[6px] bg-surface-input border border-border-default focus:border-accent-brand-border px-2.5 text-[16px] sm:text-[11.5px] text-text-primary placeholder:text-text-muted sm:text-right sm:focus:text-left transition-colors"
                  />
                </div>
              ))}
            </div>
          ) : null}

          {/* Anti-Duplicate Notice Panel */}
          {parsed.duplicates.length > 0 ? (
            <div
              role="status"
              data-testid="add-wallet-duplicate-notice"
              className="rounded-[7px] bg-[#17130C] border border-[#E5A93B]/30 px-3.5 py-3 flex items-start gap-2.5"
            >
              <ShieldCheck
                className="w-4 h-4 text-risk-med shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="text-[12px] font-semibold text-[#FDE68A]">
                  {allDuplicatesOnly
                    ? 'Semua alamat sudah terdaftar — penambahan duplikat dicegah'
                    : `${parsed.duplicates.length} alamat duplikat dilewati otomatis`}
                </div>
                <p className="text-[11.5px] leading-[1.45] text-[#C7B27C]">
                  {duplicateInWatchlist.length > 0
                    ? `${duplicateInWatchlist.length} sudah ada di Watchlist`
                    : ''}
                  {duplicateInWatchlist.length > 0 && duplicateInPaste.length > 0 ? ' · ' : ''}
                  {duplicateInPaste.length > 0
                    ? `${duplicateInPaste.length} ganda di teks input`
                    : ''}
                  . Pengecekan bersifat case-insensitive.
                </p>
                <ul className="space-y-0.5 text-[11px] text-[#E8D5A3] num-mono">
                  {parsed.duplicates.slice(0, 4).map((dup, i) => {
                    const existingLabel = existingLabelByAddress.get(dup.address);
                    return (
                      <li key={`${dup.address}:${dup.lineNumber}:${i}`} className="truncate">
                        • {shortenAddress(dup.address, 8, 6)}{' '}
                        <span className="font-sans text-[#C7B27C]">
                          {dup.reason === 'already_in_watchlist'
                            ? existingLabel
                              ? `— sudah ada (${existingLabel})`
                              : '— sudah ada di Watchlist'
                            : '— ganda pada input'}
                        </span>
                      </li>
                    );
                  })}
                  {parsed.duplicates.length > 4 ? (
                    <li className="font-sans text-[#C7B27C]">
                      ...dan {parsed.duplicates.length - 4} duplikat lainnya
                    </li>
                  ) : null}
                </ul>
              </div>
            </div>
          ) : null}

          {parsed.entityLinks.length > 0 ? (
            <div
              role="status"
              className="rounded-[7px] bg-[#17130C] border border-[#E5A93B]/30 px-3.5 py-3 flex items-start gap-2.5"
            >
              <AlertTriangle
                className="w-4 h-4 text-risk-med shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1 min-w-0">
                <div className="text-[12px] font-semibold text-[#FDE68A]">
                  Link entitas Arkham (
                  {parsed.entityLinks.map((e) => e.entitySlug ?? 'entity').join(', ')}) tidak bisa
                  dipantau langsung
                </div>
                <p className="text-[11.5px] leading-[1.5] text-[#C7B27C]">
                  {parsed.entityLinks[0]!.guidance}
                </p>
              </div>
            </div>
          ) : null}

          {parsed.invalidLines.length > 0 ? (
            <div
              role="alert"
              className="rounded-[7px] bg-[#191012] border border-[#E55353]/30 px-3.5 py-2.5 flex items-start gap-2.5 text-[11.5px] text-[#FCA5A5]"
            >
              <AlertTriangle
                className="w-4 h-4 text-perp-short shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1 min-w-0">
                <div className="font-semibold text-[#FECACA]">
                  Baris tidak dikenali ({parsed.invalidLines.length}):
                </div>
                {parsed.invalidLines.slice(0, 4).map((bad) => (
                  <div key={`${bad.lineNumber}:${bad.rawLine}`} className="truncate text-[11px]">
                    Baris {bad.lineNumber}: <span className="num-mono">{bad.rawLine}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="px-4 sm:px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-3.5 bg-rail border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <span className="text-[11px] text-text-muted">
            Tersimpan ke Dexie IndexedDB · Read-only
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Batal
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleSave()}
              disabled={parsed.validNew.length === 0 || isSaving}
            >
              {isSaving
                ? 'Menyimpan...'
                : parsed.validNew.length > 0
                  ? `Tambahkan ${parsed.validNew.length} Wallet`
                  : 'Tambahkan Wallet'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
});
