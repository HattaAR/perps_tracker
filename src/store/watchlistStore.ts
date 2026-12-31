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
  importWatchlistJsonToDb,
  serializeWatchlistExportJson,
  type WatchlistImportMode,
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
}

export interface WatchlistStoreState {
  wallets: WatchlistWalletRecord[];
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
      pinned?: boolean;
    }>,
    db?: TrackerDatabase,
  ) => Promise<{ added: WatchlistWalletRecord[]; skipped: string[] }>;
  updateWallet: (
    address: string,
    patch: Partial<Pick<WatchlistWalletRecord, 'label' | 'note' | 'tags' | 'pinned'>>,
    db?: TrackerDatabase,
  ) => Promise<void>;
  removeWallet: (address: string, db?: TrackerDatabase) => Promise<void>;
  togglePin: (address: string, db?: TrackerDatabase) => Promise<void>;
  setUiPrefs: (patch: Partial<WatchlistUiPrefs>) => void;
  exportJson: () => string;
  importJson: (
    rawJson: string,
    mode: WatchlistImportMode,
    db?: TrackerDatabase,
  ) => Promise<WatchlistImportResult>;
  hydrateFromDb: (db?: TrackerDatabase) => Promise<WatchlistWalletRecord[]>;
  syncWalletsToDb: (db?: TrackerDatabase) => Promise<void>;
  /** Synchronizes external Dexie/cross-tab watchlist changes into Zustand without writing back to Dexie. */
  syncWalletsFromExternal: (incoming: readonly WatchlistWalletRecord[]) => void;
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

export const useWatchlistStore = create<WatchlistStoreState>()(
  persist(
    (set, get) => ({
      wallets: initialSeedWallets,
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
          added.push({
            address: normalized,
            label: (item.label?.trim() || `Whale #${idxNum}`).slice(0, 80),
            note: (item.note ?? '').trim().slice(0, 300),
            tags: (item.tags ?? []).slice(0, 10).map((t) => t.trim().slice(0, 32)).filter(Boolean),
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

        const updated: WatchlistWalletRecord = {
          ...target,
          label: patch.label !== undefined ? patch.label.trim().slice(0, 80) : target.label,
          note: patch.note !== undefined ? patch.note.trim().slice(0, 300) : target.note,
          tags:
            patch.tags !== undefined
              ? patch.tags.slice(0, 10).map((t) => t.trim().slice(0, 32)).filter(Boolean)
              : target.tags,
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

      setUiPrefs: (patch) => {
        set((state) => ({
          uiPrefs: { ...state.uiPrefs, ...patch },
        }));
      },

      exportJson: () => serializeWatchlistExportJson(get().wallets),

      importJson: async (rawJson, mode, db = trackerDb) => {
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

        const result = await importWatchlistJsonToDb(db, rawJson, mode);
        if (result.ok) {
          set((state) => ({
            wallets: result.wallets,
            selectedAddress:
              state.selectedAddress &&
              result.wallets.some((w) => w.address === state.selectedAddress)
                ? state.selectedAddress
                : (result.wallets[0]?.address ?? null),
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
              c.tags.length === n.tags.length &&
              c.tags.every((t, ti) => t === n.tags[ti])
            );
          });
        if (same) return;

        const nextList = incoming.map((w) => ({ ...w, tags: [...w.tags] }));
        set((state) => ({
          wallets: nextList,
          selectedAddress:
            state.selectedAddress &&
            nextList.some((w) => w.address === state.selectedAddress)
              ? state.selectedAddress
              : (nextList[0]?.address ?? null),
        }));
      },
    }),
    {
      name: 'hl-tracker-watchlist-v1',
      storage: createJSONStorage(() => safeStorage),
      partialize: (state) => ({
        wallets: state.wallets,
        selectedAddress: state.selectedAddress,
        uiPrefs: state.uiPrefs,
        initializedFromSeed: state.initializedFromSeed,
      }),
    },
  ),
);
