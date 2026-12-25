import { memo, useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import type { WatchlistWalletRecord } from '../../db/trackerDb';
import { shortenAddress } from '../../utils/format';

import { MAX_WS_USER_FILLS_SUBSCRIPTIONS } from '../../services/wsManager';

interface EditWalletModalProps {
  wallet: WatchlistWalletRecord | null;
  totalPinnedCount?: number;
  onClose: () => void;
  onSave: (
    address: string,
    patch: { label: string; note: string; tags: string[]; pinned: boolean },
  ) => Promise<void>;
  onDelete: (address: string) => Promise<void>;
}

const MAX_PINNED_LIVE_WS = MAX_WS_USER_FILLS_SUBSCRIPTIONS - 1; // 7 pinned + 1 active = 8 unique users

export const EditWalletModal = memo(function EditWalletModal({
  wallet,
  totalPinnedCount = 0,
  onClose,
  onSave,
  onDelete,
}: EditWalletModalProps) {
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [pinned, setPinned] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!wallet) return;
    setLabel(wallet.label);
    setNote(wallet.note);
    setTags([...wallet.tags]);
    setTagDraft('');
    setPinned(wallet.pinned);
    setConfirmDelete(false);
  }, [wallet]);

  useEffect(() => {
    if (!wallet) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [wallet, onClose]);

  if (!wallet) return null;

  const handleAddTag = () => {
    const clean = tagDraft.trim().slice(0, 32);
    if (!clean || tags.length >= 10) return;
    if (!tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTags((prev) => [...prev, clean]);
    }
    setTagDraft('');
  };

  const handleTagKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      handleAddTag();
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags((prev) => prev.filter((t) => t !== tagToRemove));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    try {
      const finalTags = tagDraft.trim()
        ? Array.from(new Set([...tags, tagDraft.trim().slice(0, 32)])).slice(0, 10)
        : tags;
      await onSave(wallet.address, {
        label: label.trim() || shortenAddress(wallet.address),
        note: note.trim(),
        tags: finalTags,
        pinned,
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      await onDelete(wallet.address);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit Wallet"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[680px] rounded-[16px] bg-[#0E1116] border border-white/[0.09] shadow-2xl overflow-hidden"
      >
        {/* Header (Frame 3 Blok 2A) */}
        <div className="px-6 py-4 border-b border-white/[0.04] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-[15px] font-semibold text-[#F5F7FA]">Edit Wallet</h2>
            <span className="text-[12px] text-[#6E7785] tabular-nums-strict truncate">
              · {shortenAddress(wallet.address, 8, 6)}
            </span>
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
        <div className="px-6 py-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="edit-wallet-label"
                className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-[#6E7785]"
              >
                LABEL WALLET
              </label>
              <input
                id="edit-wallet-label"
                type="text"
                maxLength={80}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="w-full h-[36px] rounded-[8px] bg-[#11141A] border border-white/[0.07] px-3 text-[12.5px] font-medium text-[#F5F7FA] focus:outline-none focus:border-white/[0.18]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="edit-wallet-note"
                className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-[#6E7785]"
              >
                CATATAN PRIBADI
              </label>
              <input
                id="edit-wallet-note"
                type="text"
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Strategi, pola hedging, atau catatan riset..."
                className="w-full h-[36px] rounded-[8px] bg-[#11141A] border border-white/[0.07] px-3 text-[12.5px] text-[#E5E7EB] placeholder:text-[#5A6372] focus:outline-none focus:border-white/[0.18]"
              />
            </div>
          </div>

          {/* Tags & Pin Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#6E7785] mr-1">
                TAG:
              </span>
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-[#161B22] border border-white/[0.07] text-[11px] text-[#E5E7EB]"
                >
                  <span>{tag}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Hapus tag ${tag}`}
                    className="text-[#6E7785] hover:text-[#F5F7FA] cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
              {tags.length < 10 ? (
                <input
                  type="text"
                  maxLength={32}
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={handleTagKeyDown}
                  onBlur={handleAddTag}
                  placeholder="+ Tag"
                  aria-label="Tambah tag"
                  className="w-[82px] h-[24px] rounded-[5px] bg-transparent focus:bg-[#11141A] border border-transparent focus:border-white/[0.12] px-2 text-[11px] text-[#E5E7EB] placeholder:text-[#5A6372] focus:outline-none"
                />
              ) : null}
            </div>

            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <span className="text-[11.5px] text-[#8B94A3]">Pin (Live WS userFills)</span>
              <button
                type="button"
                role="switch"
                aria-checked={pinned}
                onClick={() => setPinned((p) => !p)}
                className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer ${
                  pinned ? 'bg-[#D4F63D]' : 'bg-[#1D2430]'
                }`}
              >
                <span
                  className={`block w-4 h-4 rounded-full transition-transform ${
                    pinned
                      ? 'translate-x-4 bg-[#0A0C0F]'
                      : 'translate-x-0 bg-[#8B94A3]'
                  }`}
                />
              </button>
            </label>
          </div>

          {/* Subtle WS <= 8 unique user priority note */}
          {(() => {
            const projectedPinned =
              totalPinnedCount + (pinned && !wallet.pinned ? 1 : !pinned && wallet.pinned ? -1 : 0);
            const nearOrOverLimit = projectedPinned >= MAX_PINNED_LIVE_WS - 1;
            return (
              <div
                className={`text-[11px] flex items-center justify-between gap-2 ${
                  projectedPinned > MAX_PINNED_LIVE_WS
                    ? 'text-[#FBBF24]'
                    : nearOrOverLimit
                      ? 'text-[#C9AC74]'
                      : 'text-[#5A6372]'
                }`}
              >
                <span>
                  Prioritas WebSocket live: maks. {MAX_WS_USER_FILLS_SUBSCRIPTIONS} user unik (1
                  wallet aktif + {MAX_PINNED_LIVE_WS} Pinned teratas).
                </span>
                <span className="tabular-nums-strict shrink-0 font-medium">
                  {projectedPinned}/{MAX_PINNED_LIVE_WS} Pinned
                </span>
              </div>
            );
          })()}
        </div>

        {/* Footer with 2-Step Safe Delete Confirmation */}
        <div className="px-6 py-3.5 border-t border-white/[0.04] flex flex-wrap items-center justify-between gap-3">
          {confirmDelete ? (
            <div className="flex items-center gap-2.5 text-[12px]">
              <span className="text-[#FCA5A5]">Yakin hapus wallet ini?</span>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isSaving}
                className="px-2.5 py-1 rounded-[6px] bg-[rgba(239,68,68,0.18)] hover:bg-[rgba(239,68,68,0.28)] text-[#FCA5A5] font-semibold transition-colors cursor-pointer"
              >
                Ya, Hapus
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="text-[#8B94A3] hover:text-[#F5F7FA] cursor-pointer"
              >
                Batal
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="text-[12px] font-semibold text-[#EF4444] hover:text-[#FCA5A5] transition-colors cursor-pointer"
            >
              Hapus dari Watchlist
            </button>
          )}

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="text-[12px] font-semibold text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="h-[32px] px-4 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.11] text-[12px] font-semibold text-[#F5F7FA] transition-colors cursor-pointer"
            >
              {isSaving ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
});
