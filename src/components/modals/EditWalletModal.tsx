import { memo, useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Check, FolderPlus, Plus, Trash2, X } from 'lucide-react';
import type { WatchlistWalletRecord } from '../../db/trackerDb';
import {
  normalizeCategoryIds,
  type WalletCategory,
} from '../../domain/categories';
import { MAX_WS_USER_FILLS_SUBSCRIPTIONS } from '../../services/wsManager';
import { shortenAddress } from '../../utils/format';
import { Button } from '../ui/Primitives';

interface EditWalletModalProps {
  wallet: WatchlistWalletRecord | null;
  categories?: readonly WalletCategory[];
  totalPinnedCount?: number;
  onClose: () => void;
  onCreateCategory?: (input: { name: string }) => Promise<WalletCategory | null>;
  onSave: (
    address: string,
    patch: {
      label: string;
      note: string;
      tags: string[];
      categoryIds: string[];
      pinned: boolean;
    },
  ) => Promise<void>;
  onDelete: (address: string) => Promise<void>;
}

const MAX_PINNED_LIVE_WS = MAX_WS_USER_FILLS_SUBSCRIPTIONS - 1;

export const EditWalletModal = memo(function EditWalletModal({
  wallet,
  categories = [],
  totalPinnedCount = 0,
  onClose,
  onCreateCategory,
  onSave,
  onDelete,
}: EditWalletModalProps) {
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [pinned, setPinned] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Inline quick category creator inside Edit Wallet (name only — zero color clutter)
  const [showQuickCreate, setShowQuickCreate] = useState(false);
  const [quickCatName, setQuickCatName] = useState('');
  const [quickCatError, setQuickCatError] = useState<string | null>(null);
  const [isCreatingCat, setIsCreatingCat] = useState(false);

  useEffect(() => {
    if (!wallet) return;
    setLabel(wallet.label);
    setNote(wallet.note);
    setTags([...wallet.tags]);
    setTagDraft('');
    setCategoryIds(normalizeCategoryIds(wallet.categoryIds));
    setPinned(wallet.pinned);
    setConfirmDelete(false);
    setShowQuickCreate(false);
    setQuickCatName('');
    setQuickCatError(null);
  }, [wallet]);

  useEffect(() => {
    if (!wallet) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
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

  const handleToggleCategory = (catId: string) => {
    setCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId],
    );
  };

  const handleQuickCreateCategory = async () => {
    if (!onCreateCategory || isCreatingCat) return;
    const clean = quickCatName.trim();
    if (!clean) {
      setQuickCatError('Masukkan nama kategori.');
      return;
    }
    if (categories.some((c) => c.name.trim().toLowerCase() === clean.toLowerCase())) {
      setQuickCatError('Nama kategori sudah ada.');
      return;
    }
    setQuickCatError(null);
    setIsCreatingCat(true);
    try {
      const created = await onCreateCategory({ name: clean });
      if (created) {
        setCategoryIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
        setQuickCatName('');
        setShowQuickCreate(false);
      }
    } finally {
      setIsCreatingCat(false);
    }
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
        categoryIds,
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

  const projectedPinned =
    totalPinnedCount + (pinned && !wallet.pinned ? 1 : !pinned && wallet.pinned ? -1 : 0);
  const nearOrOverLimit = projectedPinned >= MAX_PINNED_LIVE_WS - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit Wallet"
      data-testid="edit-wallet-modal"
      className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-[640px] rounded-t-[16px] sm:rounded-[14px] bg-surface-panel border-t sm:border border-white/[0.1] overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh] shadow-2xl"
      >
        <div
          className="sm:hidden pt-2 pb-0.5 flex justify-center bg-rail shrink-0"
          aria-hidden="true"
        >
          <span className="w-10 h-1 rounded-full bg-white/[0.18]" />
        </div>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-rail border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-baseline gap-2 min-w-0">
            <h2 className="text-[15px] font-semibold text-text-primary">Edit Wallet</h2>
            <span className="text-[12px] text-text-muted num-mono truncate">
              · {shortenAddress(wallet.address, 8, 6)}
            </span>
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
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="edit-wallet-label"
                className="block text-[11px] font-semibold text-text-secondary"
              >
                Label Wallet
              </label>
              <input
                id="edit-wallet-label"
                name="walletLabel"
                autoComplete="off"
                type="text"
                maxLength={80}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="w-full h-[42px] sm:h-[36px] rounded-[7px] bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border px-3 text-[16px] sm:text-[12.5px] font-medium text-text-primary transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="edit-wallet-note"
                className="block text-[11px] font-semibold text-text-secondary"
              >
                Catatan Pribadi
              </label>
              <input
                id="edit-wallet-note"
                name="walletNote"
                autoComplete="off"
                type="text"
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Strategi, pola hedging, atau catatan riset…"
                className="w-full h-[42px] sm:h-[36px] rounded-[7px] bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border px-3 text-[16px] sm:text-[12.5px] text-text-body placeholder:text-text-muted transition-colors"
              />
            </div>
          </div>

          {/* Dynamic User Categories Multi-Select (Unified Neutral Matte Style) */}
          <div className="space-y-2 rounded-[10px] bg-surface-plot/80 border border-white/[0.06] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-text-secondary">
                Kategori Wallet ({categoryIds.length} dipilih)
              </span>
              {onCreateCategory ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowQuickCreate((prev) => !prev);
                    setQuickCatError(null);
                  }}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-text-body hover:text-text-primary cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-text-muted" aria-hidden="true" />
                  <span>{showQuickCreate ? 'Tutup' : '+ Kategori Baru'}</span>
                </button>
              ) : null}
            </div>

            {categories.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => {
                  const selected = categoryIds.includes(cat.id);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleToggleCategory(cat.id)}
                      className={`h-[36px] sm:h-[32px] px-3 rounded-full border text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#F4F4F6] text-[#0B0B0D] border-transparent font-semibold'
                          : 'bg-surface-input border-border-default text-text-secondary hover:text-text-primary hover:border-border-strong font-medium'
                      }`}
                    >
                      <span className="truncate max-w-[160px]">{cat.name}</span>
                      {selected ? (
                        <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : !showQuickCreate ? (
              <p className="text-[11.5px] text-text-muted">
                Belum ada kategori. Klik &ldquo;+ Kategori Baru&rdquo; untuk membuat kategori
                sendiri.
              </p>
            ) : null}

            {showQuickCreate && onCreateCategory ? (
              <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    autoComplete="off"
                    maxLength={40}
                    value={quickCatName}
                    onChange={(e) => {
                      setQuickCatName(e.target.value);
                      if (quickCatError) setQuickCatError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleQuickCreateCategory();
                      }
                    }}
                    placeholder="Nama kategori baru…"
                    aria-label="Nama kategori baru"
                    className="flex-1 min-w-0 h-[38px] sm:h-[32px] rounded-[8px] bg-surface-input border border-border-default focus:border-accent-brand-border px-3 text-[16px] sm:text-[12px] text-text-primary placeholder:text-text-dim"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isCreatingCat || !quickCatName.trim()}
                    onClick={() => void handleQuickCreateCategory()}
                    className="h-[38px] sm:h-[32px] shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Tambah</span>
                  </Button>
                </div>

                {quickCatError ? (
                  <p role="alert" className="text-[11px] text-perp-short">
                    {quickCatError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-text-secondary mr-1">Tag:</span>
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[11px] text-text-body"
                >
                  <span>{tag}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Hapus tag ${tag}`}
                    className="text-text-muted hover:text-text-primary cursor-pointer"
                  >
                    <X className="w-3 h-3" />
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
                  className="w-[104px] sm:w-[86px] h-[36px] sm:h-[28px] rounded-[6px] bg-surface-input border border-border-default focus:border-accent-brand-border px-2.5 sm:px-2 text-[16px] sm:text-[11.5px] text-text-primary placeholder:text-text-muted transition-colors"
                />
              ) : null}
            </div>

            <label className="inline-flex items-center gap-2.5 py-1 cursor-pointer select-none">
              <span className="text-[12px] sm:text-[11.5px] text-text-secondary">
                Dibintangi (Live WS userFills)
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={pinned}
                onClick={() => setPinned((p) => !p)}
                className={`w-10 h-6 sm:w-9 sm:h-5 rounded-full border transition-colors p-0.5 cursor-pointer ${
                  pinned
                    ? 'bg-accent-brand border-accent-brand'
                    : 'bg-surface-input border-border-default'
                }`}
              >
                <span
                  className={`block w-4 h-4 sm:w-3.5 sm:h-3.5 rounded-full transition-transform ${
                    pinned ? 'translate-x-4 bg-white' : 'translate-x-0 bg-text-secondary'
                  }`}
                />
              </button>
            </label>
          </div>

          <div
            className={`text-[11px] flex flex-wrap items-center justify-between gap-2 ${
              projectedPinned > MAX_PINNED_LIVE_WS
                ? 'text-risk-med'
                : nearOrOverLimit
                  ? 'text-[#C7B27C]'
                  : 'text-text-muted'
            }`}
          >
            <span>
              Prioritas WebSocket live: maks. {MAX_WS_USER_FILLS_SUBSCRIPTIONS} user unik (1
              wallet aktif + {MAX_PINNED_LIVE_WS} Dibintangi teratas).
            </span>
            <span className="num-mono shrink-0 font-medium">
              {projectedPinned}/{MAX_PINNED_LIVE_WS} Dibintangi
            </span>
          </div>
        </div>

        <div className="px-4 sm:px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-3.5 bg-rail border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-[#FCA5A5]">Yakin hapus wallet ini?</span>
              <Button
                variant="danger"
                size="xs"
                onClick={() => void handleConfirmDelete()}
                disabled={isSaving}
              >
                Ya, Hapus
              </Button>
              <Button variant="ghost" size="xs" onClick={() => setConfirmDelete(false)}>
                Batal
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-perp-short hover:text-[#FCA5A5] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hapus dari Watchlist</span>
            </button>
          )}

          <div className="flex items-center gap-2 ml-auto">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={isSaving}>
              {isSaving ? 'Menyimpan…' : 'Simpan Perubahan'}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
});
