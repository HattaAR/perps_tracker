// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WalletSnapshotRecord, WatchlistWalletRecord } from '../../db/trackerDb';
import type { SweepIntervalMode } from '../../services/sweepEngine';
import { liveMidsStore } from '../../store/liveMidsStore';
import { SweepProgressStore } from '../../store/sweepProgressStore';
import { AppTopBar, type TopNavSection } from '../layout/AppTopBar';
import { WatchlistRightRail } from '../layout/WatchlistRightRail';
import {
  Button,
  SearchInput,
  SegmentedControl,
  StatusBadge,
} from '../ui/Primitives';
import { HeroNumber } from '../wallet/HeroNumber';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  liveMidsStore.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.body.style.overflow = '';
  liveMidsStore.clear();
});

function makeWallet(index: number): WatchlistWalletRecord {
  const hex = index.toString(16).padStart(40, '0');
  return {
    address: `0x${hex}`,
    label: `Whale Alpha #${index}`,
    note: index === 1 ? 'Directional BTC swing' : '',
    tags: index === 2 ? ['MM'] : ['Swing'],
    pinned: index === 1,
    addedAt: index,
    sortOrder: index,
  };
}

function makeSnapshot(address: string, equity: number): WalletSnapshotRecord {
  return {
    address,
    updatedAt: 1_766_650_000_000,
    mode: 'unifiedAccount',
    modeFetchedAt: 1_766_650_000_000,
    activeHip3Dexs: [],
    lastFullHip3ScanAt: 1_766_650_000_000,
    borrowLendState: null,
    borrowLendFetchedAt: null,
    equityCompleteness: 'complete',
    balanceStatus: 'lengkap',
    accountValueUsd: equity,
    perpLongUsd: equity * 0.5,
    perpShortUsd: 0,
    perpUPnlUsd: equity * 0.04,
    spotTotalUsd: equity * 0.5,
    spotStableUsd: equity * 0.2,
    spotNonStableUsd: equity * 0.3,
    netBorrowLendUsd: 0,
    positions: [],
    spotBalances: [],
    statusBadge: 'LONG',
    lastActiveTime: 1_766_650_000_000,
    lastFillSyncedAt: 1_766_650_000_000,
  };
}

describe('Bento v2 — Shared Primitives & Typography', () => {
  it('renders Button, SearchInput (shortcut hint & clear), SegmentedControl, StatusBadge, and mono HeroNumber', () => {
    const onInterval = vi.fn();

    function PrimitivesHarness() {
      const [query, setQuery] = useState('');
      const [mode, setMode] = useState<SweepIntervalMode>('2m');

      return (
        <div className="bento-frame" data-testid="demo-panel">
          <Button variant="primary">Tambah Wallet</Button>
          <StatusBadge tone="live" dot>
            Live
          </StatusBadge>
          <HeroNumber value={102540} />
          <SearchInput
            value={query}
            onValueChange={setQuery}
            shortcutHint="⌘K"
            aria-label="Cari demo"
          />
          <SegmentedControl
            ariaLabel="Interval demo"
            value={mode}
            onChange={(next) => {
              setMode(next);
              onInterval(next);
            }}
            options={[
              { value: '1m', label: '1m' },
              { value: '2m', label: '2m' },
              { value: '5m', label: '5m' },
              { value: 'manual', label: 'Manual' },
            ]}
          />
        </div>
      );
    }

    act(() => {
      root.render(<PrimitivesHarness />);
    });

    const panel = container.querySelector('[data-testid="demo-panel"]')!;
    expect(panel.textContent).toContain('⌘K');
    expect(panel.querySelector('.num-mono')?.textContent).toContain('$102,540.00');

    const input = container.querySelector('input[aria-label="Cari demo"]') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'BTC');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const clearBtn = container.querySelector(
      'button[aria-label="Hapus pencarian"]',
    ) as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    act(() => {
      clearBtn.click();
    });
    expect(input.value).toBe('');

    const manualBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Manual',
    ) as HTMLButtonElement;
    act(() => {
      manualBtn.click();
    });
    expect(onInterval).toHaveBeenCalledWith('manual');
    expect(manualBtn.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Bento v2 — AppTopBar (⌘K Search, Isolated Sweep Progress, Passive Mode, Zero allMids)', () => {
  it('isolates sweepProgressStore ticks to TopBarSweepControls leaf (ZERO parent re-renders) and ignores allMids ticks', () => {
    const progressStore = new SweepProgressStore({ throttleMs: 0 });
    const wallets = [makeWallet(1), makeWallet(2)];
    const snaps = new Map([
      [wallets[0]!.address, makeSnapshot(wallets[0]!.address, 1_500_000)],
      [wallets[1]!.address, makeSnapshot(wallets[1]!.address, 800_000)],
    ]);

    let parentRenders = 0;

    function TopBarHarness() {
      parentRenders++;
      return (
        <AppTopBar
          activeSection="overview"
          wallets={wallets}
          snapshotsByAddress={snaps}
          selectedAddress={wallets[0]!.address}
          highLiqRiskCount={1}
          totalWallets={22}
          mmWalletCount={1}
          nonMmWalletCount={21}
          positionsSyncedCount={1}
          nonMmFillsSyncedCount={0}
          ledgerSyncedCount={0}
          isLeader={true}
          wsStatus="live"
          sweepIntervalMode="2m"
          hideBalances={false}
          progressStore={progressStore}
          onSelectSection={() => {}}
          onSelectAddress={() => {}}
          onOpenMobileWatchlist={() => {}}
          onOpenAddModal={() => {}}
          onToggleHideBalances={() => {}}
          onChangeSweepIntervalMode={() => {}}
          onRefreshAll={() => {}}
          onCancelSweep={() => {}}
        />
      );
    }

    act(() => {
      root.render(<TopBarHarness />);
    });

    expect(parentRenders).toBe(1);
    expect(container.querySelector('[data-testid="topbar-sweep-progress"]')?.textContent).toContain(
      'Leader',
    );

    act(() => {
      progressStore.setProgress({
        running: true,
        total: 22,
        positionsSynced: 18,
        fillsSynced: 14,
        mmTotal: 1,
        nonMmTotal: 21,
        nonMmFillsSynced: 14,
        ledgerSynced: 9,
        priorityFillsPending: 0,
        lastCycleCompletedAt: null,
      });
    });

    expect(container.querySelector('[data-testid="topbar-sweep-progress"]')?.textContent).toContain(
      '18/22',
    );
    expect(container.querySelector('button[aria-label="Hentikan Sapuan"]')).not.toBeNull();
    expect(parentRenders).toBe(1);

    act(() => {
      liveMidsStore.applyMidsUpdate({ BTC: '105000', ETH: '3600' });
      liveMidsStore.flushNow();
    });
    expect(parentRenders).toBe(1);
  });

  it('opens Quick Search on Ctrl+K, navigates with ArrowDown + Enter, and switches to Mode Pasif cleanly', () => {
    const wallets = [makeWallet(1), makeWallet(2), makeWallet(3)];
    const snaps = new Map(
      wallets.map((w, i) => [w.address, makeSnapshot(w.address, (i + 1) * 500_000)]),
    );
    const onSelectAddress = vi.fn();

    function InteractiveTopBar({ isLeader }: { isLeader: boolean }) {
      const [section, setSection] = useState<TopNavSection>('overview');
      return (
        <AppTopBar
          activeSection={section}
          wallets={wallets}
          snapshotsByAddress={snaps}
          selectedAddress={wallets[0]!.address}
          highLiqRiskCount={0}
          totalWallets={wallets.length}
          mmWalletCount={1}
          nonMmWalletCount={2}
          positionsSyncedCount={3}
          nonMmFillsSyncedCount={2}
          ledgerSyncedCount={3}
          isLeader={isLeader}
          wsStatus={isLeader ? 'live' : 'offline'}
          sweepIntervalMode="2m"
          hideBalances={false}
          onSelectSection={setSection}
          onSelectAddress={(addr) => {
            onSelectAddress(addr);
            setSection('wallet');
          }}
          onOpenMobileWatchlist={() => {}}
          onOpenAddModal={() => {}}
          onToggleHideBalances={() => {}}
          onChangeSweepIntervalMode={() => {}}
          onRefreshAll={() => {}}
          onCancelSweep={() => {}}
          onTakeOverLeadership={() => {}}
        />
      );
    }

    act(() => {
      root.render(<InteractiveTopBar isLeader={true} />);
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    });

    const searchInput = container.querySelector(
      'input[aria-label="Cari wallet"]',
    ) as HTMLInputElement;
    expect(document.activeElement).toBe(searchInput);
    expect(container.querySelector('[role="listbox"]')).not.toBeNull();

    act(() => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    act(() => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectAddress).toHaveBeenCalledWith(wallets[1]!.address);

    act(() => {
      root.render(<InteractiveTopBar isLeader={false} />);
    });
    expect(container.textContent).toContain('Pasif');
    expect(container.querySelector('button[aria-label="Refresh Semua"]')).toBeNull();
  });
});

describe('Bento v2 — WatchlistRightRail (Virtual Scroll + Mobile Drawer + Zero allMids)', () => {
  it('virtualizes large watchlist with @tanstack/react-virtual and handles Mobile Drawer open/Escape/select cleanly', () => {
    const wallets = Array.from({ length: 60 }, (_, idx) => makeWallet(idx + 1));
    const snapshotList = wallets.map((w, idx) =>
      makeSnapshot(w.address, (60 - idx) * 100_000),
    );
    const snaps = new Map(snapshotList.map((s) => [s.address, s]));
    const onCloseMobile = vi.fn();
    const onSelectAddress = vi.fn();

    const heightSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.getAttribute('data-testid') === 'watchlist-virtual-scroll' ? 336 : 54;
      });
    const widthSpy = vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(340);

    let railWrapperRenders = 0;

    function RailHarness({ mobileOpen }: { mobileOpen: boolean }) {
      railWrapperRenders++;
      return (
        <WatchlistRightRail
          activeView="overview"
          wallets={wallets}
          snapshots={snapshotList}
          snapshotsByAddress={snaps}
          selectedAddress={wallets[0]!.address}
          activeWalletRecord={wallets[0]!}
          activeWalletEquityUsd={6_000_000}
          totalEquityUsd={183_000_000}
          positionsSyncedCount={60}
          mmWalletCount={1}
          incompleteBalanceCount={0}
          isPositionsProvisional={false}
          excludeMarketMakers={true}
          isLeader={true}
          hideBalances={false}
          filter="ALL"
          sortBy="accountValue"
          mobileDrawerOpen={mobileOpen}
          onCloseMobileDrawer={onCloseMobile}
          onSelectAddress={onSelectAddress}
          onSelectPriorityPosition={onSelectAddress}
          onChangeFilter={() => {}}
          onChangeSort={() => {}}
          onToggleExcludeMarketMakers={() => {}}
          onOpenAddModal={() => {}}
          onOpenEditModal={() => {}}
          onOpenBackupModal={() => {}}
          onRefreshPrimary={() => {}}
          onLoadSeedWallets={() => {}}
        />
      );
    }

    try {
      act(() => {
        root.render(<RailHarness mobileOpen={false} />);
      });

      const virtualContainer = container.querySelector('[data-testid="watchlist-virtual-scroll"]')!;
      const renderedRows = virtualContainer.querySelectorAll('[data-index]');
      expect(renderedRows.length).toBeGreaterThan(0);
      expect(renderedRows.length).toBeLessThan(25);

      act(() => {
        liveMidsStore.applyMidsUpdate({ BTC: '99999', SOL: '250' });
        liveMidsStore.flushNow();
      });
      expect(railWrapperRenders).toBe(1);

      act(() => {
        root.render(<RailHarness mobileOpen={true} />);
      });
      const drawer = container.querySelector('[data-testid="mobile-watchlist-drawer"]');
      expect(drawer).not.toBeNull();
      expect(document.body.style.overflow).toBe('hidden');

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(onCloseMobile).toHaveBeenCalledTimes(1);

      const firstWalletBtn = Array.from(drawer!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Whale Alpha #1'),
      ) as HTMLButtonElement;
      act(() => {
        firstWalletBtn.click();
      });
      expect(onSelectAddress).toHaveBeenCalledWith(wallets[0]!.address);
      expect(onCloseMobile).toHaveBeenCalledTimes(2);

      act(() => {
        root.render(<RailHarness mobileOpen={false} />);
      });
      expect(document.body.style.overflow).toBe('');
    } finally {
      heightSpy.mockRestore();
      widthSpy.mockRestore();
    }
  });
});
