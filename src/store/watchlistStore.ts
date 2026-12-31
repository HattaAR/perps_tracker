import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { SEED_WALLET_ADDRESSES } from '../constants/seedWallets';
import {
  normalizeWalletAddress,
  trackerDb,
  type TrackerDatabase,
  type WatchlistWalletRecord,
} from '../db/trackerDb';
import {
  createWalletCategoryId,
  DEFAULT_WALLET_CATEGORY_COLOR,
  isWalletCategoryColor,
  normalizeCategoryIds,
  type WalletCategory,
  type WalletCategoryColor,
} from '../domain/categories';
import type {
  ActivityFeedSortMode,
  LiquidationRiskSortMode,
} from '../domain/overview';
import {
  importWatchlistJsonToDb,
  serializeWatchlistExportJson,
  type WatchlistImportMode,
  type WatchlistImportOptions,
  type WatchlistImportResult,
} from '../services/watchlistBackup';
import type {
  WatchlistPnlBasis,
  WatchlistPnlFilter,
} from '../domain/watchlistAggregation';
import type { SweepIntervalMode } from '../services/sweepEngine';

export type WatchlistSidebarFilter = 'ALL' | 'PINNED' | 'PERP' | 'SPOT';
export type WatchlistSortKey = 'accountValue' | 'uPnl' | 'marginUsed' | 'lastActive' | 'addedAt';
export type WatchlistSortDirection = 'desc' | 'asc';
export type WatchlistMarketFilter = 'ALL' | 'PERP' | 'SPOT';
export type WatchlistPortfolioPeriod = 'day' | 'week' | 'month' | 'allTime';

/** Built-in section IDs (`ALL`, `PINNED`) or any user-created custom category ID. */
export type WalletSectionId = 'ALL' | 'PINNED' | string;

export interface SectionSortConfig {
  sortBy: WatchlistSortKey;
  sortDirection: WatchlistSortDirection;
  pnlBasis: WatchlistPnlBasis;
}

export interface WatchlistUiPrefs {
  hideBalances: boolean;
  sidebarCollapsed: boolean;
  minNotionalUsd: number;
  marketFilter: WatchlistMarketFilter;
  sidebarFilter: WatchlistSidebarFilter;
  watchlistMinEquityUsd: number;
  watchlistPnlFilter: WatchlistPnlFilter;
  watchlistPnlBasis: WatchlistPnlBasis;
  sortBy: WatchlistSortKey;
  watchlistSortDirection: WatchlistSortDirection;
  portfolioPeriod: WatchlistPortfolioPeriod;
  sweepIntervalMode: SweepIntervalMode;
  soundEnabled: boolean;
  /** Persisted Market Maker exclusion preference (defaults to true for existing storage). */
  excludeMarketMakers?: boolean;
  /** Persisted default Mega Whale equity threshold in USD (defaults to $10M). */
  whaleThresholdUsd?: number;
  /** Persisted default Activity Feed minimum notional in USD (defaults to $10K). */
  feedMinNotionalUsd?: number;
  /** Active section in `Daftar Wallet` (`ALL`, `PINNED`, or custom category ID). */
  activeDirectorySection?: WalletSectionId;
  /** Independent sort state stored per section ID (`ALL`, `PINNED`, and each custom category ID). */
  sectionSorts?: Record<string, SectionSortConfig>;
  /** Selected category filter on `Aktivitas & Risiko` (`ALL`, `PINNED`, or custom category ID). */
  activityCategoryFilter?: WalletSectionId;
  /** Sort order for `Feed Aktivitas` (`newest` | `largestUsd`). */
  activityFeedSort?: ActivityFeedSortMode;
  /** Sort order for `Radar Likuidasi` (`closestLiq` | `largestSize`). */
  liqRiskSort?: LiquidationRiskSortMode;
}

export function getSectionSortConfig(
  uiPrefs: WatchlistUiPrefs,
  sectionId: WalletSectionId,
): SectionSortConfig {
  const saved = uiPrefs.sectionSorts?.[sectionId];
  if (saved) {
    return {
      sortBy: saved.sortBy ?? 'accountValue',
      sortDirection: saved.sortDirection ?? 'desc',
      pnlBasis: saved.pnlBasis ?? 'activeUPnl',
    };
  }
  if (sectionId === 'ALL') {
    return {
      sortBy: uiPrefs.sortBy ?? 'accountValue',
      sortDirection: uiPrefs.watchlistSortDirection ?? 'desc',
      pnlBasis: uiPrefs.watchlistPnlBasis ?? 'activeUPnl',
    };
  }
  return {
    sortBy: 'accountValue',
    sortDirection: 'desc',
    pnlBasis: 'activeUPnl',
  };
}

export interface WatchlistStoreState {
  wallets: WatchlistWalletRecord[];
  /** User-created dynamic categories (100% UI-driven, zero hardcoded defaults). */
  categories: WalletCategory[];
  selectedAddress: string | null;
  uiPrefs: WatchlistUiPrefs;
  initializedFromSeed: boolean;

  selectAddress: (address: string | null) => void;
  addWallets: (
    entries: ReadonlyArray<{
      address: string;
      label?: string;
      note?: string;
      tags?: string[];
      categoryIds?: string[];
      pinned?: boolean;
    }>,
    db?: TrackerDatabase,
  ) => Promise<{ added: WatchlistWalletRecord[]; skipped: string[] }>;
  updateWallet: (
    address: string,
    patch: Partial<
      Pick<WatchlistWalletRecord, 'label' | 'note' | 'tags' | 'categoryIds' | 'pinned'>
    >,
    db?: TrackerDatabase,
  ) => Promise<void>;
  removeWallet: (address: string, db?: TrackerDatabase) => Promise<void>;
  togglePin: (address: string, db?: TrackerDatabase) => Promise<void>;
  createCategory: (
    input: {
      name: string;
      color?: WalletCategoryColor;
      walletAddresses?: readonly string[];
    },
    db?: TrackerDatabase,
  ) => Promise<WalletCategory | null>;
  updateCategory: (
    categoryId: string,
    patch: {
      name?: string;
      color?: WalletCategoryColor;
      walletAddresses?: readonly string[];
    },
    db?: TrackerDatabase,
  ) => Promise<void>;
  deleteCategory: (categoryId: string, db?: TrackerDatabase) => Promise<void>;
  setWalletCategories: (
    address: string,
    categoryIds: readonly string[],
    db?: TrackerDatabase,
  ) => Promise<void>;
  toggleWalletCategory: (
    address: string,
    categoryId: string,
    db?: TrackerDatabase,
  ) => Promise<void>;
  setSectionSort: (sectionId: WalletSectionId, patch: Partial<SectionSortConfig>) => void;
  setUiPrefs: (patch: Partial<WatchlistUiPrefs>) => void;
  exportJson: () => string;
  importJson: (
    rawJson: string,
    mode: WatchlistImportMode,
    db?: TrackerDatabase,
    options?: Pick<WatchlistImportOptions, 'updateExistingMetadata'>,
  ) => Promise<WatchlistImportResult>;
  hydrateFromDb: (db?: TrackerDatabase) => Promise<WatchlistWalletRecord[]>;
  syncWalletsToDb: (db?: TrackerDatabase) => Promise<void>;
  /** Synchronizes external Dexie/cross-tab watchlist changes into Zustand without writing back to Dexie. */
  syncWalletsFromExternal: (incoming: readonly WatchlistWalletRecord[]) => void;
  /** Synchronizes external cross-tab category changes into Zustand. */
  syncCategoriesFromExternal: (incoming: readonly WalletCategory[]) => void;
}

const DEFAULT_PINNED_META: Readonly<
  Record<string, { label: string; note: string; tags: string[]; pinned: boolean }>
> = {
  '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00': {
    label: 'MM Institutional',
    note: 'disabled · Main Perp + HIP-3 xyz + 43 Spot + 22 Sub-Accounts',
    tags: ['HIP-3', 'MM'],
    pinned: false,
  },
  '0x5d2822d7cf7f3aeefa3b92826645b5838b75caca': {
    label: 'Whale Alpha',
    note: 'unifiedAccount · Swing BTC + HIP-3 xyz',
    tags: ['Unified', 'Swing BTC'],
    pinned: true,
  },
  '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902': {
    label: 'XYZ100 Whale',
    note: 'unifiedAccount · Borrow/Lend USDC supply',
    tags: ['Unified', 'HIP-3'],
    pinned: true,
  },
  '0x3ff54fd26855db3758d0b5ae7aed47440c47f705': {
    label: 'Standard Perp',
    note: 'default · Akun standar + transfer eksternal',
    tags: ['Default'],
    pinned: true,
  },
  '0x7e1ad5e2bbe30d6d202e7c41036ea0a07c560be9': {
    label: 'Spot Accumulator',
    note: 'Pemegang Spot non-stablecoin (UBTC/USOL)',
    tags: ['Spot'],
    pinned: true,
  },
};

export function createSeedWatchlistRecords(baseTimestamp = Date.now()): WatchlistWalletRecord[] {
  return SEED_WALLET_ADDRESSES.map((addr, idx) => {
    const normalized = normalizeWalletAddress(addr);
    const preset = DEFAULT_PINNED_META[normalized];
    const num = String(idx + 1).padStart(2, '0');
    return {
      address: normalized,
      label: preset?.label ?? `Whale #${num}`,
      note: preset?.note ?? '',
      tags: preset ? [...preset.tags] : [],
      pinned: preset?.pinned ?? false,
      addedAt: baseTimestamp + idx,
      sortOrder: idx,
    };
  });
}

export const DEFAULT_UI_PREFS: WatchlistUiPrefs = {
  hideBalances: false,
  sidebarCollapsed: false,
  minNotionalUsd: 1000,
  marketFilter: 'ALL',
  sidebarFilter: 'ALL',
  watchlistMinEquityUsd: 0,
  watchlistPnlFilter: 'ALL',
  watchlistPnlBasis: 'activeUPnl',
  sortBy: 'accountValue',
  watchlistSortDirection: 'desc',
  portfolioPeriod: 'month',
  sweepIntervalMode: '2m',
  soundEnabled: false,
  excludeMarketMakers: true,
  whaleThresholdUsd: 10_000_000,
  feedMinNotionalUsd: 10_000,
  activeDirectorySection: 'ALL',
  sectionSorts: {},
  activityCategoryFilter: 'ALL',
  activityFeedSort: 'newest',
  liqRiskSort: 'closestLiq',
};

const memoryFallbackMap = new Map<string, string>();
const safeStorage: StateStorage = {
  getItem: (name) => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage.getItem(name);
      }
    } catch {
      // ignore storage errors in restricted environments
    }
    return memoryFallbackMap.get(name) ?? null;
  },
  setItem: (name, value) => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(name, value);
        return;
      }
    } catch {
      // ignore storage errors
    }
    memoryFallbackMap.set(name, value);
  },
  removeItem: (name) => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(name);
        return;
      }
    } catch {
      // ignore storage errors
    }
    memoryFallbackMap.delete(name);
  },
};

const initialSeedWallets = createSeedWatchlistRecords();

function areStringArraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i++) {
    if (listA[i] !== listB[i]) return false;
  }
  return true;
}

export const useWatchlistStore = create<WatchlistStoreState>()(
  persist(
    (set, get) => ({
      wallets: initialSeedWallets,
      categories: [],
      selectedAddress: initialSeedWallets[0]?.address ?? null,
      uiPrefs: { ...DEFAULT_UI_PREFS },
      initializedFromSeed: true,

      selectAddress: (address) => {
        set({
          selectedAddress: address ? normalizeWalletAddress(address) : null,
        });
      },

      addWallets: async (entries, db = trackerDb) => {
        const current = get().wallets;
        const validCatIds = new Set(get().categories.map((c) => c.id));
        const existingSet = new Set(current.map((w) => normalizeWalletAddress(w.address)));
        let nextSortOrder =
          current.length > 0 ? Math.max(...current.map((w) => w.sortOrder)) + 1 : 0;
        const now = Date.now();

        const added: WatchlistWalletRecord[] = [];
        const skipped: string[] = [];

        for (let i = 0; i < entries.length; i++) {
          const item = entries[i]!;
          const normalized = normalizeWalletAddress(item.address);
          if (!/^0x[a-f0-9]{40}$/.test(normalized) || existingSet.has(normalized)) {
            skipped.push(normalized);
            continue;
          }
          existingSet.add(normalized);
          const idxNum = String(current.length + added.length + 1).padStart(2, '0');
          const categoryIds = normalizeCategoryIds(item.categoryIds, validCatIds);
          added.push({
            address: normalized,
            label: (item.label?.trim() || `Whale #${idxNum}`).slice(0, 80),
            note: (item.note ?? '').trim().slice(0, 300),
            tags: (item.tags ?? []).slice(0, 10).map((t) => t.trim().slice(0, 32)).filter(Boolean),
            ...(categoryIds.length > 0 ? { categoryIds } : {}),
            pinned: Boolean(item.pinned),
            addedAt: now + i,
            sortOrder: nextSortOrder++,
          });
        }

        if (added.length > 0) {
          await db.wallets.bulkPut(added);
          set((state) => ({
            wallets: [...state.wallets, ...added],
            selectedAddress: state.selectedAddress ?? added[0]?.address ?? null,
          }));
        }

        return { added, skipped };
      },

      updateWallet: async (address, patch, db = trackerDb) => {
        const normalized = normalizeWalletAddress(address);
        const target = get().wallets.find((w) => w.address === normalized);
        if (!target) return;

        const validCatIds = new Set(get().categories.map((c) => c.id));
        const nextCategoryIds =
          patch.categoryIds !== undefined
            ? normalizeCategoryIds(patch.categoryIds, validCatIds)
            : target.categoryIds;

        const updated: WatchlistWalletRecord = {
          ...target,
          label: patch.label !== undefined ? patch.label.trim().slice(0, 80) : target.label,
          note: patch.note !== undefined ? patch.note.trim().slice(0, 300) : target.note,
          tags:
            patch.tags !== undefined
              ? patch.tags.slice(0, 10).map((t) => t.trim().slice(0, 32)).filter(Boolean)
              : target.tags,
          ...(nextCategoryIds !== undefined ? { categoryIds: nextCategoryIds } : {}),
          pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : target.pinned,
        };

        await db.wallets.put(updated);
        set((state) => ({
          wallets: state.wallets.map((w) => (w.address === normalized ? updated : w)),
        }));
      },

      removeWallet: async (address, db = trackerDb) => {
        const normalized = normalizeWalletAddress(address);
        await db.wallets.delete(normalized);
        set((state) => {
          const remaining = state.wallets.filter((w) => w.address !== normalized);
          const nextSelected =
            state.selectedAddress === normalized
              ? (remaining[0]?.address ?? null)
              : state.selectedAddress;
          return {
            wallets: remaining,
            selectedAddress: nextSelected,
          };
        });
      },

      togglePin: async (address, db = trackerDb) => {
        const normalized = normalizeWalletAddress(address);
        const target = get().wallets.find((w) => w.address === normalized);
        if (!target) return;
        await get().updateWallet(normalized, { pinned: !target.pinned }, db);
      },

      createCategory: async (input, db = trackerDb) => {
        const cleanName = input.name.trim().slice(0, 40);
        if (!cleanName) return null;

        const currentCategories = get().categories;
        if (currentCategories.length >= 50) return null;

        const now = Date.now();
        const nextCategory: WalletCategory = {
          id: createWalletCategoryId(now),
          name: cleanName,
          color: isWalletCategoryColor(input.color)
            ? input.color
            : DEFAULT_WALLET_CATEGORY_COLOR,
          createdAt: now,
        };

        const assignedSet = new Set(
          (input.walletAddresses ?? []).map((a) => normalizeWalletAddress(a)),
        );

        const changedWallets: WatchlistWalletRecord[] = [];
        const nextWallets = get().wallets.map((w) => {
          const addr = normalizeWalletAddress(w.address);
          if (!assignedSet.has(addr)) return w;
          const prevIds = normalizeCategoryIds(w.categoryIds);
          if (prevIds.includes(nextCategory.id)) return w;
          const updated: WatchlistWalletRecord = {
            ...w,
            categoryIds: [...prevIds, nextCategory.id].slice(0, 20),
          };
          changedWallets.push(updated);
          return updated;
        });

        if (changedWallets.length > 0) {
          await db.wallets.bulkPut(changedWallets);
        }

        set((state) => ({
          categories: [...state.categories, nextCategory],
          wallets: changedWallets.length > 0 ? nextWallets : state.wallets,
        }));

        return nextCategory;
      },

      updateCategory: async (categoryId, patch, db = trackerDb) => {
        const currentCategories = get().categories;
        const target = currentCategories.find((c) => c.id === categoryId);
        if (!target) return;

        const nextName =
          patch.name !== undefined && patch.name.trim().length > 0
            ? patch.name.trim().slice(0, 40)
            : target.name;
        const nextColor =
          patch.color !== undefined && isWalletCategoryColor(patch.color)
            ? patch.color
            : target.color;

        let nextWallets = get().wallets;
        const changedWallets: WatchlistWalletRecord[] = [];

        if (patch.walletAddresses !== undefined) {
          const assignedSet = new Set(
            patch.walletAddresses.map((a) => normalizeWalletAddress(a)),
          );
          nextWallets = get().wallets.map((w) => {
            const addr = normalizeWalletAddress(w.address);
            const prevIds = normalizeCategoryIds(w.categoryIds);
            const hasIt = prevIds.includes(categoryId);
            const shouldHaveIt = assignedSet.has(addr);
            if (hasIt === shouldHaveIt) return w;

            const updatedIds = shouldHaveIt
              ? [...prevIds, categoryId].slice(0, 20)
              : prevIds.filter((id) => id !== categoryId);
            const updated: WatchlistWalletRecord = {
              ...w,
              categoryIds: updatedIds,
            };
            changedWallets.push(updated);
            return updated;
          });

          if (changedWallets.length > 0) {
            await db.wallets.bulkPut(changedWallets);
          }
        }

        set((state) => ({
          categories: state.categories.map((c) =>
            c.id === categoryId ? { ...c, name: nextName, color: nextColor } : c,
          ),
          wallets: changedWallets.length > 0 ? nextWallets : state.wallets,
        }));
      },

      deleteCategory: async (categoryId, db = trackerDb) => {
        const currentCategories = get().categories;
        if (!currentCategories.some((c) => c.id === categoryId)) return;

        // SAFETY INVARIANT: Deleting a category NEVER deletes wallets — only detaches `categoryId`
        const changedWallets: WatchlistWalletRecord[] = [];
        const nextWallets = get().wallets.map((w) => {
          if (!Array.isArray(w.categoryIds) || !w.categoryIds.includes(categoryId)) {
            return w;
          }
          const updated: WatchlistWalletRecord = {
            ...w,
            categoryIds: w.categoryIds.filter((id) => id !== categoryId),
          };
          changedWallets.push(updated);
          return updated;
        });

        if (changedWallets.length > 0) {
          await db.wallets.bulkPut(changedWallets);
        }

        set((state) => {
          const nextSectionSorts = { ...(state.uiPrefs.sectionSorts ?? {}) };
          delete nextSectionSorts[categoryId];
          return {
            categories: state.categories.filter((c) => c.id !== categoryId),
            wallets: changedWallets.length > 0 ? nextWallets : state.wallets,
            uiPrefs: {
              ...state.uiPrefs,
              sectionSorts: nextSectionSorts,
              activeDirectorySection:
                state.uiPrefs.activeDirectorySection === categoryId
                  ? 'ALL'
                  : state.uiPrefs.activeDirectorySection,
              activityCategoryFilter:
                state.uiPrefs.activityCategoryFilter === categoryId
                  ? 'ALL'
                  : state.uiPrefs.activityCategoryFilter,
            },
          };
        });
      },

      setWalletCategories: async (address, categoryIds, db = trackerDb) => {
        await get().updateWallet(address, { categoryIds: [...categoryIds] }, db);
      },

      toggleWalletCategory: async (address, categoryId, db = trackerDb) => {
        const normalized = normalizeWalletAddress(address);
        const target = get().wallets.find((w) => w.address === normalized);
        if (!target) return;
        const currentIds = normalizeCategoryIds(target.categoryIds);
        const nextIds = currentIds.includes(categoryId)
          ? currentIds.filter((id) => id !== categoryId)
          : [...currentIds, categoryId];
        await get().updateWallet(normalized, { categoryIds: nextIds }, db);
      },

      setSectionSort: (sectionId, patch) => {
        set((state) => {
          const current = getSectionSortConfig(state.uiPrefs, sectionId);
          const nextConfig: SectionSortConfig = {
            sortBy: patch.sortBy ?? current.sortBy,
            sortDirection: patch.sortDirection ?? current.sortDirection,
            pnlBasis: patch.pnlBasis ?? current.pnlBasis,
          };
          return {
            uiPrefs: {
              ...state.uiPrefs,
              sectionSorts: {
                ...(state.uiPrefs.sectionSorts ?? {}),
                [sectionId]: nextConfig,
              },
            },
          };
        });
      },

      setUiPrefs: (patch) => {
        set((state) => ({
          uiPrefs: { ...state.uiPrefs, ...patch },
        }));
      },

      exportJson: () =>
        serializeWatchlistExportJson(get().wallets, new Date(), get().categories),

      importJson: async (rawJson, mode, db = trackerDb, options = {}) => {
        // Ensure Dexie reflects current wallets (normalized lowercase) before merging
        if (mode === 'merge') {
          const dbCount = await db.wallets.count();
          if (dbCount === 0 && get().wallets.length > 0) {
            await db.wallets.bulkPut(
              get().wallets.map((w) => ({
                ...w,
                address: normalizeWalletAddress(w.address),
              })),
            );
          }
        }

        const result = await importWatchlistJsonToDb(db, rawJson, mode, {
          existingCategories: get().categories,
          updateExistingMetadata: options.updateExistingMetadata,
        });
        if (result.ok) {
          const nextCategories = result.categories ?? get().categories;
          const validCatIds = new Set(nextCategories.map((c) => c.id));
          set((state) => ({
            wallets: result.wallets,
            categories: nextCategories,
            selectedAddress:
              state.selectedAddress &&
              result.wallets.some((w) => w.address === state.selectedAddress)
                ? state.selectedAddress
                : (result.wallets[0]?.address ?? null),
            uiPrefs: {
              ...state.uiPrefs,
              activeDirectorySection:
                state.uiPrefs.activeDirectorySection &&
                state.uiPrefs.activeDirectorySection !== 'ALL' &&
                state.uiPrefs.activeDirectorySection !== 'PINNED' &&
                !validCatIds.has(state.uiPrefs.activeDirectorySection)
                  ? 'ALL'
                  : state.uiPrefs.activeDirectorySection,
              activityCategoryFilter:
                state.uiPrefs.activityCategoryFilter &&
                state.uiPrefs.activityCategoryFilter !== 'ALL' &&
                state.uiPrefs.activityCategoryFilter !== 'PINNED' &&
                !validCatIds.has(state.uiPrefs.activityCategoryFilter)
                  ? 'ALL'
                  : state.uiPrefs.activityCategoryFilter,
            },
          }));
        }
        return result;
      },

      hydrateFromDb: async (db = trackerDb) => {
        const existingInDb = await db.wallets.orderBy('sortOrder').toArray();
        if (existingInDb.length > 0) {
          set((state) => ({
            wallets: existingInDb,
            selectedAddress:
              state.selectedAddress &&
              existingInDb.some((w) => w.address === state.selectedAddress)
                ? state.selectedAddress
                : (existingInDb[0]?.address ?? null),
          }));
          return existingInDb;
        }

        // First boot: seed Dexie from store wallets
        const current = get().wallets;
        if (current.length > 0) {
          await db.wallets.bulkPut(current);
        }
        return current;
      },

      syncWalletsToDb: async (db = trackerDb) => {
        const current = get().wallets;
        await db.transaction('rw', db.wallets, async () => {
          await db.wallets.clear();
          if (current.length > 0) {
            await db.wallets.bulkPut(current);
          }
        });
      },

      syncWalletsFromExternal: (incoming) => {
        const current = get().wallets;
        const same =
          current.length === incoming.length &&
          current.every((c, i) => {
            const n = incoming[i]!;
            return (
              c.address === n.address &&
              c.label === n.label &&
              c.note === n.note &&
              c.pinned === n.pinned &&
              c.sortOrder === n.sortOrder &&
              c.addedAt === n.addedAt &&
              areStringArraysEqual(c.tags, n.tags) &&
              areStringArraysEqual(c.categoryIds, n.categoryIds)
            );
          });
        if (same) return;

        const nextList = incoming.map((w) => ({
          ...w,
          tags: [...w.tags],
          ...(Array.isArray(w.categoryIds) ? { categoryIds: [...w.categoryIds] } : {}),
        }));
        set((state) => ({
          wallets: nextList,
          selectedAddress:
            state.selectedAddress &&
            nextList.some((w) => w.address === state.selectedAddress)
              ? state.selectedAddress
              : (nextList[0]?.address ?? null),
        }));
      },

      syncCategoriesFromExternal: (incoming) => {
        const current = get().categories;
        const same =
          current.length === incoming.length &&
          current.every((c, i) => {
            const n = incoming[i]!;
            return (
              c.id === n.id &&
              c.name === n.name &&
              c.color === n.color &&
              c.createdAt === n.createdAt
            );
          });
        if (same) return;
        set({ categories: incoming.map((c) => ({ ...c })) });
      },
    }),
    {
      name: 'hl-tracker-watchlist-v1',
      storage: createJSONStorage(() => safeStorage),
      partialize: (state) => ({
        wallets: state.wallets,
        categories: state.categories,
        selectedAddress: state.selectedAddress,
        uiPrefs: state.uiPrefs,
        initializedFromSeed: state.initializedFromSeed,
      }),
    },
  ),
);
