import {
  memo,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  FolderPlus,
  Pencil,
  Plus,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  isMarketMakerWallet,
  walletHasCategory,
  type WalletCategory,
} from '../../domain';
import type { WatchlistWalletRecord } from '../../db/trackerDb';
import { shortenAddress } from '../../utils/format';
import { Button, SearchInput } from '../ui/Primitives';

export type CategoryManagerModalMode =
  | { view: 'manage' }
  | { view: 'create' }
  | { view: 'edit'; categoryId: string };

interface CategoryManagerModalProps {
  mode: CategoryManagerModalMode | null;
  categories: readonly WalletCategory[];
  wallets: readonly WatchlistWalletRecord[];
  onClose: () => void;
  onCreateCategory: (input: {
    name: string;
    walletAddresses: string[];
  }) => Promise<WalletCategory | null>;
  onUpdateCategory: (
    categoryId: string,
    patch: {
      name: string;
      walletAddresses: string[];
    },
  ) => Promise<void>;
  onDeleteCategory: (categoryId: string) => Promise<void>;
}

/**
 * Dynamic Wallet Category Manager Modal (100% UI-driven, zero hardcoded defaults):
 * - Create / rename categories (clean name + multi-select wallet checklist, zero color clutter)
 * - Safe delete (NEVER removes wallets — only detaches the category link)
 * - Fast multi-select wallet checklist with live search for assigning dozens of wallets in one pass
 */
export const CategoryManagerModal = memo(function CategoryManagerModal({
  mode,
  categories,
  wallets,
  onClose,
  onCreateCategory,
  onUpdateCategory,
  onDeleteCategory,
}: CategoryManagerModalProps) {
  const [internalView, setInternalView] = useState<'manage' | 'create' | 'edit'>('manage');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [selectedAddresses, setSelectedAddresses] = useState<Set<string>>(() => new Set());
  const [walletSearch, setWalletSearch] = useState('');
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const open = mode !== null;

  useEffect(() => {
    if (!mode) return;
    setErrorText(null);
    setConfirmDeleteId(null);
    setWalletSearch('');
    setShowSelectedOnly(false);

    if (mode.view === 'create') {
      setInternalView('create');
      setEditingId(null);
      setName('');
      setSelectedAddresses(new Set());
      return;
    }

    if (mode.view === 'edit') {
      const target = categories.find((c) => c.id === mode.categoryId);
      if (target) {
        setInternalView('edit');
        setEditingId(target.id);
        setName(target.name);
        const members = new Set<string>();
        for (const w of wallets) {
          if (walletHasCategory(w, target.id)) {
            members.add(w.address.toLowerCase());
          }
        }
        setSelectedAddresses(members);
        return;
      }
    }

    setInternalView('manage');
    setEditingId(null);
    setName('');
    setSelectedAddresses(new Set());
  }, [mode, categories, wallets]);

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

  const categoryMemberCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of wallets) {
      for (const id of w.categoryIds ?? []) {
        map.set(id, (map.get(id) ?? 0) + 1);
      }
    }
    return map;
  }, [wallets]);

  const filteredWallets = useMemo(() => {
    const q = walletSearch.trim().toLowerCase();
    return wallets.filter((w) => {
      const addrLower = w.address.toLowerCase();
      if (showSelectedOnly && !selectedAddresses.has(addrLower)) return false;
      if (!q) return true;
      return (
        w.label.toLowerCase().includes(q) ||
        addrLower.includes(q) ||
        w.note.toLowerCase().includes(q) ||
        w.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [wallets, walletSearch, showSelectedOnly, selectedAddresses]);

  if (!open) return null;

  const startCreate = () => {
    setInternalView('create');
    setEditingId(null);
    setName('');
    setSelectedAddresses(new Set());
    setWalletSearch('');
    setShowSelectedOnly(false);
    setErrorText(null);
    setConfirmDeleteId(null);
  };

  const startEdit = (cat: WalletCategory) => {
    setInternalView('edit');
    setEditingId(cat.id);
    setName(cat.name);
    const members = new Set<string>();
    for (const w of wallets) {
      if (walletHasCategory(w, cat.id)) {
        members.add(w.address.toLowerCase());
      }
    }
    setSelectedAddresses(members);
    setWalletSearch('');
    setShowSelectedOnly(false);
    setErrorText(null);
    setConfirmDeleteId(null);
  };

  const toggleWalletSelection = (address: string) => {
    const norm = address.toLowerCase();
    setSelectedAddresses((prev) => {
      const next = new Set(prev);
      if (next.has(norm)) next.delete(norm);
      else next.add(norm);
      return next;
    });
  };

  const handleSelectVisible = () => {
    setSelectedAddresses((prev) => {
      const next = new Set(prev);
      for (const w of filteredWallets) {
        next.add(w.address.toLowerCase());
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedAddresses(new Set());
  };

  const handleSaveForm = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const cleanName = name.trim();
    if (!cleanName) {
      setErrorText('Masukkan nama kategori terlebih dahulu.');
      return;
    }

    const duplicate = categories.some(
      (c) =>
        c.id !== editingId &&
        c.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );
    if (duplicate) {
      setErrorText('Nama kategori tersebut sudah digunakan. Pilih nama lain.');
      return;
    }

    setErrorText(null);
    setIsSaving(true);
    try {
      const addresses = Array.from(selectedAddresses);
      if (internalView === 'edit' && editingId) {
        await onUpdateCategory(editingId, {
          name: cleanName,
          walletAddresses: addresses,
        });
      } else {
        await onCreateCategory({
          name: cleanName,
          walletAddresses: addresses,
        });
      }
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async (categoryId: string) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      await onDeleteCategory(categoryId);
      setConfirmDeleteId(null);
      if (internalView === 'edit') {
        onClose();
      }
    } finally {
      setIsSaving(false);
    }
  };

  const canReturnToManage = mode.view === 'manage' && internalView !== 'manage';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kelola Kategori Wallet"
      data-testid="category-manager-modal"
      className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-[600px] rounded-t-[16px] sm:rounded-[14px] bg-surface-panel border-t sm:border border-white/[0.1] overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88vh] shadow-2xl"
      >
        <div
          className="sm:hidden pt-2.5 pb-1 flex justify-center bg-rail shrink-0"
          aria-hidden="true"
        >
          <span className="w-10 h-1 rounded-full bg-white/[0.18]" />
        </div>

        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-rail border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {canReturnToManage ? (
              <button
                type="button"
                onClick={() => {
                  setInternalView('manage');
                  setErrorText(null);
                  setConfirmDeleteId(null);
                }}
                aria-label="Kembali ke daftar kategori"
                className="w-8 h-8 -ml-1 rounded-full hover:bg-surface-elevated flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : (
              <FolderPlus className="w-4 h-4 text-text-secondary shrink-0" aria-hidden="true" />
            )}
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-text-primary truncate">
                {internalView === 'create'
                  ? 'Buat Kategori Wallet'
                  : internalView === 'edit'
                    ? 'Edit Kategori Wallet'
                    : 'Kelola Kategori Wallet'}
              </h2>
              <p className="text-[11.5px] text-text-muted truncate">
                {internalView === 'manage'
                  ? `${categories.length} kategori buatan Anda · Menghapus kategori tidak menghapus wallet`
                  : 'Ketik nama kategori dan centang wallet yang ingin dimasukkan'}
              </p>
            </div>
          </div>

          <Button
            variant="secondary"
            size="icon"
            onClick={onClose}
            aria-label="Tutup modal kategori"
            className="shrink-0"
          >
            <X className="w-4 h-4 text-text-secondary" />
          </Button>
        </div>

        {/* Body: Manage List View */}
        {internalView === 'manage' ? (
          <>
            <div className="px-4 sm:px-5 py-4 space-y-3 overflow-y-auto overscroll-contain">
              {categories.length === 0 ? (
                <div className="rounded-[12px] bg-surface-plot border border-white/[0.06] px-5 py-10 text-center space-y-3">
                  <div className="w-10 h-10 rounded-[10px] bg-surface-elevated border border-border-default mx-auto flex items-center justify-center text-text-muted">
                    <Tag className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-[13.5px] font-semibold text-text-primary">
                      Belum Ada Kategori Buatan Sendiri
                    </p>
                    <p className="text-[12px] text-text-muted max-w-[360px] mx-auto leading-[1.5]">
                      Buat kategori sesuai gaya pemantauan Anda sendiri dan masukkan puluhan wallet
                      sekaligus lewat daftar centang cepat.
                    </p>
                  </div>
                  <div className="pt-1">
                    <Button variant="primary" size="sm" onClick={startCreate}>
                      <Plus className="w-3.5 h-3.5" />
                      <span>Buat Kategori Pertama</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {categories.map((cat) => {
                    const count = categoryMemberCounts.get(cat.id) ?? 0;
                    const confirming = confirmDeleteId === cat.id;

                    return (
                      <div
                        key={cat.id}
                        className="rounded-[11px] bg-surface-plot border border-white/[0.07] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <Tag
                            className="w-3.5 h-3.5 text-text-muted shrink-0"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-text-primary truncate">
                              {cat.name}
                            </div>
                            <div className="text-[11px] text-text-muted num-mono">
                              {count} wallet terhubung
                            </div>
                          </div>
                        </div>

                        {confirming ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                            <span className="text-[#FCA5A5]">Lepas dari {count} wallet?</span>
                            <Button
                              variant="danger"
                              size="xs"
                              disabled={isSaving}
                              onClick={() => void handleConfirmDelete(cat.id)}
                            >
                              Ya, Hapus
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Batal
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => startEdit(cat)}
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Edit &amp; Isi Wallet</span>
                            </Button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(cat.id)}
                              aria-label={`Hapus kategori ${cat.name}`}
                              title={`Hapus kategori ${cat.name}`}
                              className="w-8 h-8 rounded-full text-text-muted hover:text-perp-short hover:bg-[#241315] flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="px-4 sm:px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-3.5 bg-rail border-t border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
              <Button variant="ghost" size="sm" onClick={onClose}>
                Tutup
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={startCreate}
                disabled={categories.length >= 50}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Kategori Baru</span>
              </Button>
            </div>
          </>
        ) : (
          /* Body: Create / Edit Category Form + Bulk Wallet Checklist */
          <form onSubmit={handleSaveForm} className="flex flex-col min-h-0 flex-1">
            <div className="px-4 sm:px-5 py-4 space-y-4 overflow-y-auto overscroll-contain flex-1">
              {/* Name Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="category-name-input"
                    className="text-[11.5px] font-semibold text-text-secondary"
                  >
                    Nama Kategori
                  </label>
                  {name.trim() ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-surface-elevated border border-border-default text-[11px] font-medium text-text-body max-w-[180px] truncate">
                      <Tag className="w-3 h-3 text-text-muted shrink-0" aria-hidden="true" />
                      <span className="truncate">{name.trim()}</span>
                    </span>
                  ) : null}
                </div>

                <input
                  id="category-name-input"
                  name="categoryName"
                  type="text"
                  autoComplete="off"
                  maxLength={40}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (errorText) setErrorText(null);
                  }}
                  placeholder="Ketik nama kategori bebas…"
                  className="w-full h-[42px] sm:h-[36px] rounded-[8px] bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border px-3 text-[16px] sm:text-[13px] font-medium text-text-primary placeholder:text-text-dim transition-colors"
                />

                {errorText ? (
                  <p role="alert" className="text-[11.5px] text-perp-short">
                    {errorText}
                  </p>
                ) : null}
              </div>

              {/* Bulk Multi-Select Wallet Checklist */}
              <div className="space-y-2 pt-1 border-t border-white/[0.07]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-text-secondary">
                    Pilih Wallet ({selectedAddresses.size}/{wallets.length} dipilih)
                  </span>

                  <div className="flex items-center gap-2 text-[11.5px]">
                    {selectedAddresses.size > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowSelectedOnly((prev) => !prev)}
                        className={`px-2.5 py-0.5 rounded-full border transition-colors cursor-pointer ${
                          showSelectedOnly
                            ? 'bg-surface-elevated border-white/[0.2] text-text-primary font-semibold'
                            : 'bg-surface-input border-border-default text-text-muted hover:text-text-primary'
                        }`}
                      >
                        Terpilih ({selectedAddresses.size})
                      </button>
                    ) : null}
                    {filteredWallets.length > 0 ? (
                      <button
                        type="button"
                        onClick={handleSelectVisible}
                        className="text-text-primary hover:underline font-medium cursor-pointer"
                      >
                        Pilih tampil
                      </button>
                    ) : null}
                    {selectedAddresses.size > 0 ? (
                      <button
                        type="button"
                        onClick={handleClearSelection}
                        className="text-text-muted hover:text-text-primary cursor-pointer"
                      >
                        Kosongkan
                      </button>
                    ) : null}
                  </div>
                </div>

                <SearchInput
                  value={walletSearch}
                  onValueChange={setWalletSearch}
                  placeholder="Cari nama wallet, 0x…, tag…"
                  aria-label="Cari wallet untuk dimasukkan ke kategori"
                  size="sm"
                />

                {wallets.length === 0 ? (
                  <div className="rounded-[10px] bg-surface-plot border border-white/[0.06] px-4 py-6 text-center text-[12px] text-text-muted">
                    Belum ada wallet di watchlist. Anda tetap bisa menyimpan kategori kosong terlebih
                    dahulu.
                  </div>
                ) : filteredWallets.length === 0 ? (
                  <div className="rounded-[10px] bg-surface-plot border border-white/[0.06] px-4 py-6 text-center text-[12px] text-text-muted">
                    Tidak ada wallet cocok dengan pencarian &ldquo;{walletSearch}&rdquo;.
                  </div>
                ) : (
                  <div className="rounded-[10px] bg-surface-plot border border-white/[0.07] max-h-[260px] overflow-y-auto overscroll-contain divide-y divide-white/[0.05]">
                    {filteredWallets.map((w) => {
                      const addrLower = w.address.toLowerCase();
                      const checked = selectedAddresses.has(addrLower);
                      const isMM = isMarketMakerWallet(w);
                      return (
                        <label
                          key={w.address}
                          className={`px-3 py-2.5 flex items-center gap-3 cursor-pointer select-none transition-colors ${
                            checked ? 'bg-white/[0.04]' : 'hover:bg-white/[0.025]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleWalletSelection(w.address)}
                            className="w-4 h-4 rounded accent-[#F4F4F6] cursor-pointer shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[12.5px] font-medium text-text-primary truncate">
                                {w.label}
                              </span>
                              {w.pinned ? (
                                <Star
                                  className="w-3 h-3 text-risk-med fill-risk-med shrink-0"
                                  aria-hidden="true"
                                />
                              ) : null}
                              {isMM ? (
                                <span className="px-1.5 py-0 rounded-[4px] bg-[rgba(245,158,11,0.14)] text-risk-med text-[9.5px] font-semibold shrink-0">
                                  MM
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[10.5px] text-text-muted num-mono truncate">
                              {shortenAddress(w.address, 6, 5)}
                              {w.note ? (
                                <span className="font-sans text-text-dim"> · {w.note}</span>
                              ) : null}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Form Footer */}
            <div className="px-4 sm:px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-3.5 bg-rail border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              {internalView === 'edit' && editingId ? (
                confirmDeleteId === editingId ? (
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                    <span className="text-[#FCA5A5]">
                      Hapus kategori? Wallet tetap aman.
                    </span>
                    <Button
                      variant="danger"
                      size="xs"
                      disabled={isSaving}
                      onClick={() => void handleConfirmDelete(editingId)}
                    >
                      Ya, Hapus
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Batal
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(editingId)}
                    className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-perp-short hover:text-[#FCA5A5] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Hapus Kategori</span>
                  </button>
                )
              ) : (
                <span className="text-[11px] text-text-muted">
                  Tersimpan lokal di perangkat Anda
                </span>
              )}

              <div className="flex items-center gap-2 ml-auto">
                <Button variant="ghost" size="sm" onClick={onClose}>
                  Batal
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={isSaving || !name.trim()}
                >
                  {isSaving
                    ? 'Menyimpan…'
                    : internalView === 'edit'
                      ? 'Simpan Kategori'
                      : 'Buat Kategori'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
});
