import { memo, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  parseSmartPasteInput,
  type SmartPasteSource,
} from '../../utils/smartPaste';
import { shortenAddress } from '../../utils/format';

interface AddWalletSmartPasteModalProps {
  open: boolean;
  existingAddresses: readonly string[];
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
  hyperliquid: 'Diekstrak dari HL Explorer',
  url: 'Diekstrak dari URL',
};

export const AddWalletSmartPasteModal = memo(function AddWalletSmartPasteModal({
  open,
  existingAddresses,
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
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const parsed = useMemo(
    () => (open ? parseSmartPasteInput(rawText, existingAddresses) : parseSmartPasteInput('', [])),
    [open, rawText, existingAddresses],
  );

  if (!open) return null;

  const handleSave = async () => {
    if (parsed.validNew.length === 0 || isSaving) return;
    setIsSaving(true);
    try {
      await onAddWallets(
        parsed.validNew.map((item) => ({
          address: item.address,
          label: labelOverrides[item.address]?.trim() || undefined,
        })),
      );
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
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[680px] rounded-[16px] bg-[#0E1116] border border-white/[0.09] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 pt-[18px] pb-4 border-b border-white/[0.04] flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-[15px] font-semibold text-[#F5F7FA] flex items-center gap-2">
              <span className="text-[#D4F63D] font-bold text-[17px] leading-none">+</span>
              <span>Tambah Wallet (Smart Paste)</span>
            </h2>
            <p className="text-[12px] text-[#6E7785]">
              Tempel banyak alamat 0x... atau tautan Hyperdash, Hypurrscan, Arkham, &amp; HL Explorer sekaligus
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="p-1 rounded-md text-[#6E7785] hover:text-[#F5F7FA] hover:bg-white/[0.05] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-[18px] space-y-4 overflow-y-auto">
          <div className="space-y-1.5">
            <label
              htmlFor="smart-paste-textarea"
              className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-[#6E7785]"
            >
              INPUT ALAMAT / LINK EXPLORER (MULTI-BARIS)
            </label>
            <textarea
              id="smart-paste-textarea"
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`https://hyperdash.com/address/0x7e1ad5e2bbe30d6d202e7c41036ea0a07c560be9\nhttps://hypurrscan.io/address/0x380b7a85ca1db98b6b11008db09454987ecd5b84\n0xf17ee7727b73d356efcca6156f96e0be27de1332\nhttps://arkm.com/explorer/entity/wintermute`}
              className="w-full rounded-[10px] bg-[#11141A] border border-white/[0.07] p-3 text-[12px] leading-[1.6] text-[#F5F7FA] placeholder:text-[#454D5A] num-mono focus:outline-none focus:border-white/[0.18] resize-y"
            />
          </div>

          {/* Live Detection Summary (Zero Chip Soup) */}
          {parsed.totalLinesProcessed > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-[#22C55E] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />
                  {parsed.validNew.length} alamat valid
                </span>
                {parsed.duplicates.length > 0 ? (
                  <span className="text-[#6E7785]">
                    · {parsed.duplicates.length} duplikat dilewati
                  </span>
                ) : null}
                {parsed.invalidLines.length > 0 ? (
                  <span className="text-[#EF4444]">
                    · {parsed.invalidLines.length} baris tidak valid
                  </span>
                ) : null}
              </div>

              {parsed.entityLinks.length > 0 ? (
                <span className="text-[#F59E0B] font-medium">
                  {parsed.entityLinks.length} link entitas butuh salin manual
                </span>
              ) : null}
            </div>
          ) : null}

          {/* Borderless Preview List of Valid New Addresses */}
          {parsed.validNew.length > 0 ? (
            <div className="divide-y divide-white/[0.04] border-y border-white/[0.04] max-h-[210px] overflow-y-auto">
              {parsed.validNew.map((entry, idx) => (
                <div
                  key={entry.address}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[12px] font-semibold text-[#F5F7FA] tabular-nums-strict">
                      {shortenAddress(entry.address, 8, 6)}
                    </span>
                    <span className="text-[11px] text-[#5A6372] truncate">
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
                    placeholder={`Label opsional (mis. Whale #${existingAddresses.length + idx + 1})`}
                    className="w-[210px] h-[28px] rounded-[6px] bg-transparent hover:bg-white/[0.03] focus:bg-[#11141A] border border-transparent focus:border-white/[0.12] px-2 text-[11.5px] text-[#E5E7EB] placeholder:text-[#5A6372] text-right focus:text-left focus:outline-none transition-colors"
                  />
                </div>
              ))}
            </div>
          ) : null}

          {/* Friendly Amber Callout for Arkham Entity Links (Frame 3 Blok 1) */}
          {parsed.entityLinks.length > 0 ? (
            <div className="rounded-[10px] bg-[#17130C] border border-[#F59E0B]/20 px-3.5 py-3 flex items-start gap-3">
              <span className="w-[3px] self-stretch rounded-full bg-[#F59E0B] shrink-0" />
              <div className="space-y-1">
                <div className="text-[12px] font-semibold text-[#FDE68A]">
                  Link entitas Arkham (
                  {parsed.entityLinks
                    .map((e) => e.entitySlug ?? 'entity')
                    .join(', ')}
                  ) tidak bisa dipantau langsung
                </div>
                <p className="text-[11.5px] leading-[1.5] text-[#C8B27A]">
                  {parsed.entityLinks[0]!.guidance}
                </p>
              </div>
            </div>
          ) : null}

          {/* Invalid Lines Notice */}
          {parsed.invalidLines.length > 0 ? (
            <div className="rounded-[10px] bg-[#181013] border border-[#EF4444]/20 px-3.5 py-2.5 text-[11.5px] text-[#FCA5A5] space-y-1">
              <div className="font-semibold text-[#FECACA]">
                Baris tidak dikenali ({parsed.invalidLines.length}):
              </div>
              {parsed.invalidLines.slice(0, 4).map((bad) => (
                <div key={`${bad.lineNumber}:${bad.rawLine}`} className="truncate text-[11px]">
                  Baris {bad.lineNumber}: <span className="num-mono">{bad.rawLine}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-white/[0.04] flex items-center justify-between gap-4">
          <span className="text-[11px] text-[#5A6372]">
            Tersimpan ke Dexie IndexedDB · Read-only
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-[12px] font-medium text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={parsed.validNew.length === 0 || isSaving}
              className="h-[34px] px-4 rounded-[8px] bg-[#D4F63D] hover:bg-[#c8eb30] disabled:opacity-35 disabled:cursor-not-allowed text-[12px] font-semibold text-[#0A0C0F] transition-colors cursor-pointer"
            >
              {isSaving
                ? 'Menyimpan...'
                : parsed.validNew.length > 0
                  ? `Tambahkan ${parsed.validNew.length} Wallet`
                  : 'Tambahkan Wallet'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
