import { describe, expect, it } from 'vitest';
import {
  getArkhamAddressUrl,
  getExplorerLinks,
  getHyperdashAddressUrl,
} from '../../constants/explorers';
import type { RawLedgerUpdate } from '../../schemas/hyperliquidApi';
import { parseLedgerUpdate, parseLedgerUpdates } from '../ledger';

const WALLET = '0x0ddf9bae2af4b874b96d287a5ad42eb47138a902';
const COUNTERPARTY = '0x87f9a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e2cf';

describe('Locked Explorer URLs', () => {
  it('locks Arkham and Hyperdash address URLs per specification', () => {
    expect(getArkhamAddressUrl(WALLET)).toBe(`https://arkm.com/explorer/address/${WALLET}`);
    expect(getHyperdashAddressUrl(WALLET)).toBe(`https://hyperdash.com/address/${WALLET}`);

    const links = getExplorerLinks(WALLET);
    expect(links.arkham).toBe(`https://arkm.com/explorer/address/${WALLET}`);
    expect(links.hyperdash).toBe(`https://hyperdash.com/address/${WALLET}`);
    expect(links.hypurrscan).toBe(`https://hypurrscan.io/address/${WALLET}`);
    expect(links.hyperliquid).toBe(`https://app.hyperliquid.xyz/explorer/address/${WALLET}`);
  });
});

describe('parseLedgerUpdate', () => {
  it('handles withdraw honestly with NO destination address and NO monitor counterparty action', () => {
    const raw: RawLedgerUpdate = {
      time: 1_766_660_000_000,
      hash: '0xwithdraw1',
      delta: {
        type: 'withdraw',
        usdc: '1499999.0',
        nonce: 1766660000001,
        fee: '1.0',
      },
    };

    const parsed = parseLedgerUpdate(raw, WALLET);
    expect(parsed.badge).toBe('WITHDRAW');
    expect(parsed.direction).toBe('OUT');
    expect(parsed.usdcValue).toBeCloseTo(1_499_999, 6);
    expect(parsed.fee).toBeCloseTo(1, 6);
    expect(parsed.nonce).toBe(1766660000001);
    expect(parsed.hasDestination).toBe(false);
    expect(parsed.counterparty).toBeNull();
    expect(parsed.canMonitorCounterparty).toBe(false);
    expect(parsed.canCheckCounterpartyArkham).toBe(false);
    expect(parsed.counterpartyArkhamUrl).toBeNull();
    // Optional link to inspect the wallet itself on Arkham
    expect(parsed.selfArkhamUrl).toBe(`https://arkm.com/explorer/address/${WALLET}`);
  });

  it('labels self-transfer `send` (user === destination) as INTERNAL DEX without monitor buttons', () => {
    const raw: RawLedgerUpdate = {
      time: 1_766_660_100_000,
      hash: '0xselfsend',
      delta: {
        type: 'send',
        user: WALLET.toUpperCase(),
        destination: WALLET,
        sourceDex: '',
        destinationDex: 'xyz',
        token: 'USDC',
        amount: '75000',
        usdcValue: '75000',
        fee: '0',
        feeToken: 'USDC',
      },
    };

    const parsed = parseLedgerUpdate(raw, WALLET);
    expect(parsed.badge).toBe('INTERNAL DEX');
    expect(parsed.direction).toBe('INTERNAL');
    expect(parsed.isSelfTransfer).toBe(true);
    expect(parsed.hasDestination).toBe(false);
    expect(parsed.counterparty).toBeNull();
    expect(parsed.canMonitorCounterparty).toBe(false);
    expect(parsed.canCheckCounterpartyArkham).toBe(false);
    expect(parsed.routeLabel).toBe('Main Perp → HIP-3 (xyz)');
  });

  it('parses external `send` (OUT & IN) with counterparty monitor + locked Arkham/Hyperdash links', () => {
    const sendOut = parseLedgerUpdate(
      {
        time: 1_766_660_200_000,
        hash: '0xsendout',
        delta: {
          type: 'send',
          user: WALLET,
          destination: COUNTERPARTY,
          sourceDex: '',
          destinationDex: '',
          token: 'USDC',
          amount: '346646',
          usdcValue: '346646',
          fee: '0',
          feeToken: 'USDC',
        },
      },
      WALLET,
    );

    expect(sendOut.badge).toBe('SEND OUT');
    expect(sendOut.direction).toBe('OUT');
    expect(sendOut.isSelfTransfer).toBe(false);
    expect(sendOut.hasDestination).toBe(true);
    expect(sendOut.counterparty).toBe(COUNTERPARTY);
    expect(sendOut.canMonitorCounterparty).toBe(true);
    expect(sendOut.canCheckCounterpartyArkham).toBe(true);
    expect(sendOut.counterpartyArkhamUrl).toBe(`https://arkm.com/explorer/address/${COUNTERPARTY}`);
    expect(sendOut.counterpartyHyperdashUrl).toBe(
      `https://hyperdash.com/address/${COUNTERPARTY}`,
    );
    expect(sendOut.routeLabel).toBe('Main Perp → Main Perp');

    const sendIn = parseLedgerUpdate(
      {
        time: 1_766_660_300_000,
        hash: '0xsendin',
        delta: {
          type: 'spotTransfer',
          user: COUNTERPARTY,
          destination: WALLET,
          token: 'USDC',
          amount: '153975',
          usdcValue: '153975',
          fee: '0',
        },
      },
      WALLET,
    );
    expect(sendIn.badge).toBe('SPOT IN');
    expect(sendIn.direction).toBe('IN');
    expect(sendIn.counterparty).toBe(COUNTERPARTY);
    expect(sendIn.canMonitorCounterparty).toBe(true);
  });

  it('handles deposit, accountClassTransfer, borrowLend, rewardsClaim, and unknown delta types gracefully', () => {
    const items = parseLedgerUpdates(
      [
        { time: 100, hash: '0x1', delta: { type: 'deposit', usdc: '50000' } },
        { time: 200, hash: '0x2', delta: { type: 'accountClassTransfer', usdc: '10000', toPerp: true } },
        { time: 300, hash: '0x3', delta: { type: 'borrowLend', token: 'USDC', operation: 'supply', amount: '10000000' } },
        { time: 400, hash: '0x4', delta: { type: 'rewardsClaim', token: 'HYPE', amount: '12.5' } },
        {
          time: 500,
          hash: '0x5',
          delta: { type: 'futureCustomDelta', usdc: '42', destination: COUNTERPARTY },
        },
      ],
      WALLET,
    );

    expect(items).toHaveLength(5);
    // Sorted descending by time
    expect(items[0]!.badge).toBe('futureCustomDelta');
    expect(items[0]!.counterparty).toBe(COUNTERPARTY);
    expect(items[1]!.badge).toBe('REWARD');
    expect(items[2]!.badge).toBe('BORROW/LEND');
    expect(items[3]!.routeLabel).toBe('Spot → Perp');
    expect(items[4]!.badge).toBe('DEPOSIT');
  });
});
