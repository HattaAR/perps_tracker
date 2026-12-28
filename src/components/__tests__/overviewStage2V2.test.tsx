// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TrackerDatabase,
  upsertFillsToday,
  type StoredFillRecord,
  type WalletSnapshotRecord,
  type WatchlistWalletRecord,
} from '../../db/trackerDb';
import { liveMidsStore } from '../../store/liveMidsStore';
import { getStartOfTodayWibMs, getWibDayKey } from '../../utils/timeWib';
import { AddWalletSmartPasteModal } from '../modals/AddWalletSmartPasteModal';
import { BackupJsonModal } from '../modals/BackupJsonModal';
import { EditWalletModal } from '../modals/EditWalletModal';
import { CoinConsensusDrawer } from '../overview/CoinConsensusDrawer';
import { OverviewUnifiedFeed } from '../overview/OverviewUnifiedFeed';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const createdDbs: TrackerDatabase[] = [];

function createTestDb(suffix: string): TrackerDatabase {
  const db = new TrackerDatabase(`hl-stage2-v2-${suffix}-${Date.now()}-${Math.random()}`);
  createdDbs.push(db);
  return db;
}

async function flushUi(ticks = 5): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  }
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  liveMidsStore.clear();
  document.body.style.overflow = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.body.style.overflow = '';
  liveMidsStore.clear();
  while (createdDbs.length > 0) {
    const db = createdDbs.pop()!;
    db.close();
    await db.delete();
  }
});

const START_WIB = getStartOfTodayWibMs();

const SAMPLE_WALLET: WatchlistWalletRecord = {
  address: '0x1111111111111111111111111111111111111111',
  label: 'Alpha Swing',
  note: 'Directional BTC',
  tags: ['Swing'],
  pinned: true,
  addedAt: 1,
  sortOrder: 0,
};

const SAMPLE_SNAPSHOT: WalletSnapshotRecord = {
  address: SAMPLE_WALLET.address,
  updatedAt: START_WIB + 60_000,
  mode: 'unifiedAccount',
  modeFetchedAt: START_WIB + 60_000,
  activeHip3Dexs: [],
  lastFullHip3ScanAt: START_WIB + 60_000,
  borrowLendState: null,
  borrowLendFetchedAt: START_WIB + 60_000,
  equityCompleteness: 'complete',
  balanceStatus: 'lengkap',
  accountValueUsd: 2_500_000,
  perpLongUsd: 1_000_000,
  perpShortUsd: 0,
  perpUPnlUsd: 40_000,
  spotTotalUsd: 500_000,
  spotStableUsd: 200_000,
  spotNonStableUsd: 300_000,
  netBorrowLendUsd: 0,
  positions: [
    {
      coin: 'BTC',
      ticker: 'BTC',
      dex: '',
      isHip3: false,
      hip3Badge: null,
      direction: 'LONG',
      szi: 10,
      absSize: 10,
      entryPx: 96_000,
      snapshotMarkPx: 100_000,
      markPx: 100_000,
      positionValueUsd: 1_000_000,
      unrealizedPnlUsd: 40_000,
      roePct: 20,
      marginUsedUsd: 200_000,
      leverageType: 'cross',
      leverageValue: 5,
      isEstimated: false,
      liquidation: {
        liquidationPx: 82_000,
        liquidationPxDisplay: '82000',
        distancePct: 18,
        distanceDisplay: '18.0%',
        risk: 'LOW',
        riskLabel: 'Low',
      },
    },
  ],
  spotBalances: [],
  statusBadge: 'LONG',
  lastActiveTime: START_WIB + 60_000,
  lastFillSyncedAt: START_WIB + 60_000,
  lastLedgerSyncedAt: START_WIB + 60_000,
  dayKeyWib: getWibDayKey(START_WIB),
  todaySummaryDateWib: START_WIB,
  netSpotFlowTodayUsd: 50_000,
  spotBuyTodayUsd: 50_000,
  spotSellTodayUsd: 0,
  realizedPnlTodayAllUsd: 12_000,
  realizedPnlTodayPerpUsd: 12_000,
  spotFlowByTokenToday: [
    {
      symbol: 'HYPE',
      buyUsd: 50_000,
      sellUsd: 0,
      netFlowUsd: 50_000,
      direction: 'Akumulasi',
      fillCount: 2,
    },
  ],
};

describe('Redesign v2 Stage 2 — OverviewUnifiedFeed Quick Search & SegmentedControl tabs', () => {
  it('filters loaded feed rows client-side via SearchInput while preserving role="tab" controls', async () => {
    const db = createTestDb('feed-search');
    const fills: StoredFillRecord[] = [
      {
        address: SAMPLE_WALLET.address,
        coin: 'BTC',
        tid: 11,
        oid: 1001,
        hash: '0xaa',
        px: '100000',
        sz: '0.5',
        side: 'B',
        time: START_WIB + 10_000,
        startPosition: '0',
        dir: 'Open Long',
        closedPnl: '0',
        fee: '12',
        feeToken: 'USDC',
        feeUsd: 12,
        quotePriceUsd: 1,
        notionalUsd: 50_000,
        market: 'PERP',
        baseSymbol: 'BTC',
      },
      {
        address: SAMPLE_WALLET.address,
        coin: 'SOL',
        tid: 12,
        oid: 1002,
        hash: '0xbb',
        px: '200',
        sz: '150',
        side: 'A',
        time: START_WIB + 20_000,
        startPosition: '0',
        dir: 'Open Short',
        closedPnl: '0',
        fee: '8',
        feeToken: 'USDC',
        feeUsd: 8,
        quotePriceUsd: 1,
        notionalUsd: 30_000,
        market: 'PERP',
        baseSymbol: 'SOL',
      },
    ];
    await upsertFillsToday(db, fills, { yieldFn: async () => {} });

    act(() => {
      root.render(
        <OverviewUnifiedFeed
          wallets={[SAMPLE_WALLET]}
          spotLookup={null}
          refreshSignal={1}
          excludeMarketMakers={true}
          onToggleExcludeMarketMakers={() => {}}
          hideBalances={false}
          onSelectActivity={() => {}}
          db={db}
        />,
      );
    });
    await flushUi();

    expect(container.querySelectorAll('button[role="tab"]')).toHaveLength(4);
    expect(container.textContent).toContain('BTC');
    expect(container.textContent).toContain('SOL');

    const searchInput = container.querySelector(
      'input[aria-label="Filter aktivitas harian"]',
    ) as HTMLInputElement;
    act(() => {
      setInputValue(searchInput, 'SOL');
    });

    expect(container.textContent).toContain('SOL');
    expect(container.textContent).not.toContain('OPEN LONG');

    const clearBtn = container.querySelector(
      'button[aria-label="Hapus pencarian"]',
    ) as HTMLButtonElement;
    act(() => {
      clearBtn.click();
    });
    expect(container.textContent).toContain('BTC');
    expect(container.textContent).toContain('SOL');
  });
});

describe('Redesign v2 Stage 2 — CoinConsensusDrawer Granular Subscription & Scroll Lock', () => {
  it('subscribes ONLY to the opened Perp coin (zero subscribeAll, zero sub on Spot) and restores body overflow on close', () => {
    const subAllSpy = vi.spyOn(liveMidsStore, 'subscribeAll');
    const subCoinSpy = vi.spyOn(liveMidsStore, 'subscribeCoin');
    const onClose = vi.fn();

    // 1. Open Perp drawer for BTC -> subscribes ONLY to BTC, locks body scroll
    act(() => {
      root.render(
        <CoinConsensusDrawer
          target={{ kind: 'perp', coin: 'BTC' }}
          wallets={[SAMPLE_WALLET]}
          snapshots={[SAMPLE_SNAPSHOT]}
          excludeMarketMakers={true}
          hideBalances={false}
          onClose={onClose}
          onSelectWallet={() => {}}
        />,
      );
    });

    expect(subAllSpy).not.toHaveBeenCalled();
    expect(subCoinSpy).toHaveBeenCalledWith('BTC', expect.any(Function));
    expect(document.body.style.overflow).toBe('hidden');

    // Click backdrop closes drawer
    const backdrop = container.querySelector(
      '[data-testid="consensus-drawer-backdrop"]',
    ) as HTMLDivElement;
    act(() => {
      backdrop.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // 2. Open Spot drawer for HYPE -> ZERO additional coin subscriptions
    subCoinSpy.mockClear();
    act(() => {
      root.render(
        <CoinConsensusDrawer
          target={{ kind: 'spot', symbol: 'HYPE' }}
          wallets={[SAMPLE_WALLET]}
          snapshots={[SAMPLE_SNAPSHOT]}
          excludeMarketMakers={true}
          hideBalances={false}
          onClose={onClose}
          onSelectWallet={() => {}}
        />,
      );
    });
    expect(subAllSpy).not.toHaveBeenCalled();
    expect(subCoinSpy).not.toHaveBeenCalled();

    // 3. Close drawer -> restores body scroll
    act(() => {
      root.render(
        <CoinConsensusDrawer
          target={null}
          wallets={[SAMPLE_WALLET]}
          snapshots={[SAMPLE_SNAPSHOT]}
          excludeMarketMakers={true}
          hideBalances={false}
          onClose={onClose}
          onSelectWallet={() => {}}
        />,
      );
    });
    expect(document.body.style.overflow).toBe('');

    subAllSpy.mockRestore();
    subCoinSpy.mockRestore();
  });
});

describe('Redesign v2 Stage 2 — 3 Watchlist Modals (React.memo, Arkham Warning, Zod Strict Error, Backdrop/Escape)', () => {
  it('preserves React.memo on all 3 modals, renders Arkham entity callout, and shows Zod Strict errors cleanly', async () => {
    expect((AddWalletSmartPasteModal as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      Symbol.for('react.memo'),
    );
    expect((EditWalletModal as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      Symbol.for('react.memo'),
    );
    expect((BackupJsonModal as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      Symbol.for('react.memo'),
    );

    // 1. AddWalletSmartPasteModal: Arkham entity link warning + backdrop close
    const onCloseAdd = vi.fn();
    act(() => {
      root.render(
        <AddWalletSmartPasteModal
          open={true}
          existingAddresses={[]}
          onClose={onCloseAdd}
          onAddWallets={async () => {}}
        />,
      );
    });
    expect(document.body.style.overflow).toBe('hidden');

    const pasteArea = container.querySelector('#smart-paste-textarea') as HTMLTextAreaElement;
    act(() => {
      setInputValue(
        pasteArea,
        'https://arkm.com/explorer/entity/wintermute\n0x7e1ad5e2bbe30d6d202e7c41036ea0a07c560be9',
      );
    });
    expect(container.textContent).toContain('Link entitas Arkham (wintermute)');
    expect(container.textContent).toContain('1 alamat valid');
    expect(container.textContent).toContain('Tambahkan 1 Wallet');

    // Click backdrop closes modal
    act(() => {
      (container.querySelector('[data-testid="add-wallet-modal"]') as HTMLDivElement).click();
    });
    expect(onCloseAdd).toHaveBeenCalledTimes(1);

    // 2. BackupJsonModal: Zod Strict error alert + mode toggle
    const onImportMock = vi.fn().mockResolvedValue({
      ok: false,
      mode: 'replace',
      addedCount: 0,
      skippedCount: 0,
      replacedCount: 0,
      totalCount: 1,
      wallets: [SAMPLE_WALLET],
      error: 'Field asing tidak diizinkan',
      issues: [
        {
          path: 'wallets[0]',
          message: 'Unrecognized key(s) in object: "evilField"',
          formatted: 'wallets[0]: Unrecognized key(s) in object: "evilField"',
        },
      ],
    });

    act(() => {
      root.render(
        <BackupJsonModal
          open={true}
          walletCount={1}
          onClose={() => {}}
          onExportJson={() => '{}'}
          onImportJson={onImportMock}
        />,
      );
    });

    const replaceBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Replace'),
    ) as HTMLButtonElement;
    act(() => {
      replaceBtn.click();
    });

    const jsonArea = container.querySelector(
      'textarea[aria-label="Tempel isi file JSON backup"]',
    ) as HTMLTextAreaElement;
    act(() => {
      setInputValue(jsonArea, '{"schemaVersion":1,"wallets":[{"evilField":true}]}');
    });

    const submitImportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Validasi & Impor JSON'),
    ) as HTMLButtonElement;

    await act(async () => {
      submitImportBtn.click();
      await Promise.resolve();
    });

    expect(onImportMock).toHaveBeenCalledWith(
      '{"schemaVersion":1,"wallets":[{"evilField":true}]}',
      'replace',
    );
    const zodAlert = container.querySelector('[data-testid="backup-zod-error"]');
    expect(zodAlert).not.toBeNull();
    expect(zodAlert?.textContent).toContain('Validasi Zod Strict Gagal');
    expect(zodAlert?.textContent).toContain('evilField');
  });
});
