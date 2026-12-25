import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { SEED_WALLET_ADDRESSES } from '../../constants/seedWallets';
import { TrackerDatabase, type WatchlistWalletRecord } from '../../db/trackerDb';
import { parseWatchlistExportJson } from '../../schemas/watchlistExport';
import { useWatchlistStore } from '../../store/watchlistStore';
import {
  exportWatchlistFromDb,
  importWatchlistJsonToDb,
  serializeWatchlistExportJson,
} from '../watchlistBackup';

const createdDbs: TrackerDatabase[] = [];

function createTestDb(suffix: string): TrackerDatabase {
  const db = new TrackerDatabase(`hl-backup-${suffix}-${Date.now()}-${Math.random()}`);
  createdDbs.push(db);
  return db;
}

afterEach(async () => {
  while (createdDbs.length > 0) {
    const db = createdDbs.pop()!;
    db.close();
    await db.delete();
  }
});

const W1: WatchlistWalletRecord = {
  address: '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902',
  label: 'XYZ100 Whale',
  note: 'Original private research note',
  tags: ['Unified', 'HIP-3'],
  pinned: true,
  addedAt: 1_766_600_000_000,
  sortOrder: 0,
};

const W2: WatchlistWalletRecord = {
  address: '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00',
  label: 'MM Institutional',
  note: '22 Sub-Accounts',
  tags: ['MM'],
  pinned: false,
  addedAt: 1_766_600_001_000,
  sortOrder: 1,
};

const W3: WatchlistWalletRecord = {
  address: '0x5d2822d7cf7f3aeefa3b92826645b5838b75caca',
  label: 'Whale Alpha',
  note: 'Swing BTC',
  tags: ['Swing'],
  pinned: true,
  addedAt: 1_766_600_002_000,
  sortOrder: 2,
};

describe('Watchlist Export / Import JSON (Zod .strict()) & Dexie transactions', () => {
  it('rejects unknown fields or broken addresses via Zod .strict() without modifying existing Dexie data', async () => {
    const db = createTestDb('strict-reject');
    await db.wallets.bulkPut([W1]);

    // 1. Unknown extra key on wallet object (`apiSecret`)
    const withForeignWalletKey = JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-12-25T10:00:00.000Z',
      wallets: [
        {
          address: W2.address,
          label: W2.label,
          note: '',
          tags: [],
          pinned: false,
          addedAt: 1_766_600_001_000,
          apiSecret: 'should-be-rejected',
        },
      ],
    });

    const resForeign = await importWatchlistJsonToDb(db, withForeignWalletKey, 'replace');
    expect(resForeign.ok).toBe(false);
    expect(resForeign.issues.length).toBeGreaterThan(0);
    expect(resForeign.issues[0]?.path).toContain('wallets[0]');
    expect(resForeign.error).toContain('apiSecret');

    // 2. Broken address format + unknown root key
    const withBadAddress = JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-12-25T10:00:00.000Z',
      unexpectedRoot: 123,
      wallets: [
        {
          address: '0xNOT_VALID_HEX',
          label: 'Bad',
          note: '',
          tags: [],
          pinned: false,
          addedAt: 1_766_600_001_000,
        },
      ],
    });

    const resBad = await importWatchlistJsonToDb(db, withBadAddress, 'replace');
    expect(resBad.ok).toBe(false);
    expect(resBad.issues.some((i) => i.path === 'wallets[0].address')).toBe(true);

    // Existing Dexie watchlist MUST remain 100% untouched!
    const storedAfter = await db.wallets.toArray();
    expect(storedAfter).toHaveLength(1);
    expect(storedAfter[0]?.address).toBe(W1.address);
    expect(storedAfter[0]?.note).toBe('Original private research note');
  });

  it('supports Merge mode (adds new addresses while preserving existing notes/tags/pins)', async () => {
    const db = createTestDb('merge');
    await db.wallets.bulkPut([W1]);

    const backupJson = serializeWatchlistExportJson([
      {
        ...W1,
        label: 'Overwritten Label Attempt',
        note: 'Should NOT overwrite existing note',
        pinned: false,
      },
      W2,
    ]);

    const res = await importWatchlistJsonToDb(db, backupJson, 'merge');
    expect(res.ok).toBe(true);
    expect(res.addedCount).toBe(1);
    expect(res.skippedCount).toBe(1);
    expect(res.totalCount).toBe(2);

    const w1Stored = await db.wallets.get(W1.address);
    expect(w1Stored?.label).toBe('XYZ100 Whale');
    expect(w1Stored?.note).toBe('Original private research note');
    expect(w1Stored?.pinned).toBe(true);

    const w2Stored = await db.wallets.get(W2.address);
    expect(w2Stored?.label).toBe('MM Institutional');
  });

  it('supports Replace mode atomically inside a Dexie transaction and round-trips export cleanly', async () => {
    const db = createTestDb('replace');
    await db.wallets.bulkPut([W1, W2]);

    const replaceJson = serializeWatchlistExportJson([W3]);
    const res = await importWatchlistJsonToDb(db, replaceJson, 'replace');
    expect(res.ok).toBe(true);
    expect(res.replacedCount).toBe(1);
    expect(res.totalCount).toBe(1);

    const allInDb = await db.wallets.orderBy('sortOrder').toArray();
    expect(allInDb.map((w) => w.address)).toEqual([W3.address]);

    const exported = await exportWatchlistFromDb(db);
    const parsed = parseWatchlistExportJson(exported);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.wallets).toHaveLength(1);
      expect(parsed.data.wallets[0]?.address).toBe(W3.address);
    }
  });

  it('initializes Zustand store with 22 unique seed wallets and syncs CRUD + import/export with Dexie', async () => {
    const db = createTestDb('store');
    const state = useWatchlistStore.getState();
    expect(state.wallets).toHaveLength(SEED_WALLET_ADDRESSES.length);
    expect(new Set(state.wallets.map((w) => w.address)).size).toBe(22);

    await state.hydrateFromDb(db);
    expect(await db.wallets.count()).toBe(22);

    // Export from store -> replace in isolated DB -> verify strict validity
    const exported = state.exportJson();
    expect(parseWatchlistExportJson(exported).success).toBe(true);

    await state.updateWallet(W1.address, { note: 'Updated note', pinned: false }, db);
    expect((await db.wallets.get(W1.address))?.note).toBe('Updated note');
    expect((await db.wallets.get(W1.address))?.pinned).toBe(false);

    // Import replace via store
    const replaceRes = await state.importJson(serializeWatchlistExportJson([W2, W3]), 'replace', db);
    expect(replaceRes.ok).toBe(true);
    expect(useWatchlistStore.getState().wallets.map((w) => w.address)).toEqual([
      W2.address,
      W3.address,
    ]);
    expect(await db.wallets.count()).toBe(2);
  });
});
