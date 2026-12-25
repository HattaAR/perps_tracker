import {
  getArkhamAddressUrl,
  getHyperdashAddressUrl,
  getHyperliquidExplorerUrl,
} from '../constants/explorers';
import type { RawLedgerUpdate } from '../schemas/hyperliquidApi';

export type LedgerDirection = 'IN' | 'OUT' | 'INTERNAL';

export interface ParsedLedgerTransfer {
  time: number;
  hash: string;
  deltaType: string;
  badge: string;
  direction: LedgerDirection;
  token: string;
  amount: number;
  usdcValue: number;
  fee: number;
  feeToken: string | null;
  nonce: number | null;
  isSelfTransfer: boolean;
  hasDestination: boolean;
  counterparty: string | null;
  /** True ONLY when an external counterparty address exists (NEVER true on `withdraw` or self `send`). */
  canMonitorCounterparty: boolean;
  canCheckCounterpartyArkham: boolean;
  counterpartyArkhamUrl: string | null;
  counterpartyHyperdashUrl: string | null;
  /** Optional link to inspect the tracked wallet itself on Arkham (used for `withdraw`). */
  selfArkhamUrl: string | null;
  vaultAddress: string | null;
  vaultArkhamUrl: string | null;
  vaultExplorerUrl: string | null;
  routeLabel: string | null;
  note: string | null;
}

const EVM_ADDRESS_EXACT_REGEX = /^0x[a-fA-F0-9]{40}$/;

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function asOptionalNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatDexLabel(dex: string | null): string {
  if (!dex || dex === '' || dex.toLowerCase() === 'main') return 'Main Perp';
  if (dex.toLowerCase() === 'spot') return 'Spot';
  return `HIP-3 (${dex})`;
}

function makeBaseEntry(
  raw: RawLedgerUpdate,
  overrides: Partial<ParsedLedgerTransfer>,
): ParsedLedgerTransfer {
  return {
    time: raw.time,
    hash: raw.hash,
    deltaType: raw.delta.type,
    badge: raw.delta.type,
    direction: 'INTERNAL',
    token: 'USDC',
    amount: 0,
    usdcValue: 0,
    fee: 0,
    feeToken: null,
    nonce: null,
    isSelfTransfer: false,
    hasDestination: false,
    counterparty: null,
    canMonitorCounterparty: false,
    canCheckCounterpartyArkham: false,
    counterpartyArkhamUrl: null,
    counterpartyHyperdashUrl: null,
    selfArkhamUrl: null,
    vaultAddress: null,
    vaultArkhamUrl: null,
    vaultExplorerUrl: null,
    routeLabel: null,
    note: null,
    ...overrides,
  };
}

function resolveExternalTransfer(params: {
  raw: RawLedgerUpdate;
  walletLower: string;
  userAddr: string | null;
  destAddr: string | null;
  outBadge: string;
  inBadge: string;
  selfBadge: string;
  token: string;
  amount: number;
  usdcValue: number;
  fee: number;
  feeToken: string | null;
  routeLabel: string | null;
}): ParsedLedgerTransfer {
  const {
    raw,
    walletLower,
    userAddr,
    destAddr,
    outBadge,
    inBadge,
    selfBadge,
    token,
    amount,
    usdcValue,
    fee,
    feeToken,
    routeLabel,
  } = params;

  const userLower = userAddr?.toLowerCase() ?? null;
  const destLower = destAddr?.toLowerCase() ?? null;

  // Self-transfer check (e.g. `send` with `user === destination` across DEXes -> INTERNAL DEX)
  if (userLower && destLower && userLower === destLower) {
    return makeBaseEntry(raw, {
      badge: selfBadge,
      direction: 'INTERNAL',
      token,
      amount,
      usdcValue,
      fee,
      feeToken,
      isSelfTransfer: true,
      hasDestination: false,
      counterparty: null,
      canMonitorCounterparty: false,
      canCheckCounterpartyArkham: false,
      routeLabel,
    });
  }

  const isOutgoing = userLower === walletLower;
  const counterparty = isOutgoing ? destLower : userLower;
  const hasCounterparty = Boolean(counterparty && counterparty !== walletLower);

  return makeBaseEntry(raw, {
    badge: isOutgoing ? outBadge : inBadge,
    direction: isOutgoing ? 'OUT' : 'IN',
    token,
    amount,
    usdcValue,
    fee,
    feeToken,
    isSelfTransfer: false,
    hasDestination: hasCounterparty,
    counterparty: hasCounterparty ? counterparty : null,
    canMonitorCounterparty: hasCounterparty,
    canCheckCounterpartyArkham: hasCounterparty,
    counterpartyArkhamUrl:
      hasCounterparty && counterparty ? getArkhamAddressUrl(counterparty) : null,
    counterpartyHyperdashUrl:
      hasCounterparty && counterparty ? getHyperdashAddressUrl(counterparty) : null,
    routeLabel,
  });
}

/**
 * Parses a single Hyperliquid `userNonFundingLedgerUpdates` entry per tech-spec.md section 4.7:
 * - `withdraw` has NO destination address (never sets `counterparty` or `canMonitorCounterparty`).
 * - `send` with `user === destination` is labeled `INTERNAL DEX` with no monitor button.
 * - Unknown future delta types are handled gracefully without throwing.
 */
export function parseLedgerUpdate(
  raw: RawLedgerUpdate,
  walletAddress: string,
): ParsedLedgerTransfer {
  const walletLower = walletAddress.trim().toLowerCase();
  const delta = raw.delta as Record<string, unknown> & { type: string };

  switch (delta.type) {
    case 'deposit': {
      const usdc = asNumber(delta.usdc);
      return makeBaseEntry(raw, {
        badge: 'DEPOSIT',
        direction: 'IN',
        token: 'USDC',
        amount: usdc,
        usdcValue: usdc,
      });
    }

    case 'withdraw': {
      const usdc = asNumber(delta.usdc);
      const fee = asNumber(delta.fee);
      const nonce = asOptionalNumber(delta.nonce);
      return makeBaseEntry(raw, {
        badge: 'WITHDRAW',
        direction: 'OUT',
        token: 'USDC',
        amount: usdc,
        usdcValue: usdc,
        fee,
        feeToken: 'USDC',
        nonce,
        hasDestination: false,
        counterparty: null,
        canMonitorCounterparty: false,
        canCheckCounterpartyArkham: false,
        selfArkhamUrl: getArkhamAddressUrl(walletLower),
        note: 'Alamat tujuan tidak tersedia di API Hyperliquid',
      });
    }

    case 'send': {
      const userAddr = asString(delta.user);
      const destAddr = asString(delta.destination);
      const sourceDex = asString(delta.sourceDex);
      const destinationDex = asString(delta.destinationDex);
      const token = asString(delta.token) ?? 'USDC';
      const amount = asNumber(delta.amount);
      const usdcValue = asNumber(delta.usdcValue ?? delta.amount);
      const fee = asNumber(delta.fee);
      const feeToken = asString(delta.feeToken);
      const hasDexRoute =
        typeof delta.sourceDex === 'string' || typeof delta.destinationDex === 'string';
      const routeLabel = hasDexRoute
        ? `${formatDexLabel(sourceDex)} → ${formatDexLabel(destinationDex)}`
        : null;

      return resolveExternalTransfer({
        raw,
        walletLower,
        userAddr,
        destAddr,
        outBadge: 'SEND OUT',
        inBadge: 'SEND IN',
        selfBadge: 'INTERNAL DEX',
        token,
        amount,
        usdcValue,
        fee,
        feeToken,
        routeLabel,
      });
    }

    case 'spotTransfer': {
      const userAddr = asString(delta.user);
      const destAddr = asString(delta.destination);
      const token = asString(delta.token) ?? 'USDC';
      const amount = asNumber(delta.amount);
      const usdcValue = asNumber(delta.usdcValue ?? delta.amount);
      const fee = asNumber(delta.fee);
      const feeToken = asString(delta.feeToken) ?? token;

      return resolveExternalTransfer({
        raw,
        walletLower,
        userAddr,
        destAddr,
        outBadge: 'SPOT OUT',
        inBadge: 'SPOT IN',
        selfBadge: 'INTERNAL',
        token,
        amount,
        usdcValue,
        fee,
        feeToken,
        routeLabel: null,
      });
    }

    case 'internalTransfer': {
      const userAddr = asString(delta.user);
      const destAddr = asString(delta.destination);
      const usdc = asNumber(delta.usdc);
      const fee = asNumber(delta.fee);

      return resolveExternalTransfer({
        raw,
        walletLower,
        userAddr,
        destAddr,
        outBadge: 'TRANSFER OUT',
        inBadge: 'TRANSFER IN',
        selfBadge: 'INTERNAL',
        token: 'USDC',
        amount: usdc,
        usdcValue: usdc,
        fee,
        feeToken: 'USDC',
        routeLabel: null,
      });
    }

    case 'subAccountTransfer': {
      const userAddr = asString(delta.user);
      const destAddr = asString(delta.destination);
      const usdc = asNumber(delta.usdc);

      return resolveExternalTransfer({
        raw,
        walletLower,
        userAddr,
        destAddr,
        outBadge: 'SUB-ACCOUNT',
        inBadge: 'SUB-ACCOUNT',
        selfBadge: 'INTERNAL',
        token: 'USDC',
        amount: usdc,
        usdcValue: usdc,
        fee: 0,
        feeToken: null,
        routeLabel: null,
      });
    }

    case 'accountClassTransfer': {
      const usdc = asNumber(delta.usdc);
      const toPerp = Boolean(delta.toPerp);
      return makeBaseEntry(raw, {
        badge: 'SPOT ↔ PERP',
        direction: 'INTERNAL',
        token: 'USDC',
        amount: usdc,
        usdcValue: usdc,
        isSelfTransfer: true,
        routeLabel: toPerp ? 'Spot → Perp' : 'Perp → Spot',
      });
    }

    case 'vaultCreate':
    case 'vaultDeposit':
    case 'vaultWithdraw':
    case 'vaultDistribution': {
      const vaultAddress = asString(delta.vault)?.toLowerCase() ?? null;
      const amountUsd = asNumber(delta.netWithdrawnUsd ?? delta.usdc);
      const isInflow = delta.type === 'vaultWithdraw' || delta.type === 'vaultDistribution';
      return makeBaseEntry(raw, {
        badge: 'VAULT',
        direction: isInflow ? 'IN' : 'OUT',
        token: 'USDC',
        amount: amountUsd,
        usdcValue: amountUsd,
        vaultAddress,
        vaultArkhamUrl: vaultAddress ? getArkhamAddressUrl(vaultAddress) : null,
        vaultExplorerUrl: vaultAddress ? getHyperliquidExplorerUrl(vaultAddress) : null,
      });
    }

    case 'cStakingTransfer': {
      const token = asString(delta.token) ?? 'HYPE';
      const amount = asNumber(delta.amount);
      const isDeposit = Boolean(delta.isDeposit);
      return makeBaseEntry(raw, {
        badge: 'STAKING',
        direction: isDeposit ? 'OUT' : 'IN',
        token,
        amount,
        usdcValue: 0,
        note: isDeposit ? `Stake ${token}` : `Unstake ${token}`,
      });
    }

    case 'borrowLend': {
      const token = asString(delta.token) ?? 'USDC';
      const operation = asString(delta.operation) ?? 'update';
      const amount = asNumber(delta.amount);
      const isInflow = operation === 'borrow' || operation === 'withdraw';
      return makeBaseEntry(raw, {
        badge: 'BORROW/LEND',
        direction: isInflow ? 'IN' : 'OUT',
        token,
        amount,
        usdcValue: token.toUpperCase() === 'USDC' ? amount : 0,
        note: operation,
      });
    }

    case 'rewardsClaim': {
      const token = asString(delta.token) ?? 'USDC';
      const amount = asNumber(delta.amount);
      return makeBaseEntry(raw, {
        badge: 'REWARD',
        direction: 'IN',
        token,
        amount,
        usdcValue: token.toUpperCase() === 'USDC' ? amount : 0,
      });
    }

    default: {
      // Passthrough fallback: extract any external EVM address if present without crashing
      let counterparty: string | null = null;
      for (const value of Object.values(delta)) {
        if (typeof value === 'string' && EVM_ADDRESS_EXACT_REGEX.test(value.trim())) {
          const candidate = value.trim().toLowerCase();
          if (candidate !== walletLower) {
            counterparty = candidate;
            break;
          }
        }
      }
      const hasCounterparty = Boolean(counterparty);
      const amount = asNumber(delta.usdc ?? delta.usdcValue ?? delta.amount);
      const token = asString(delta.token) ?? 'USDC';

      return makeBaseEntry(raw, {
        badge: delta.type,
        direction: 'INTERNAL',
        token,
        amount,
        usdcValue: asNumber(delta.usdcValue ?? delta.usdc),
        hasDestination: hasCounterparty,
        counterparty,
        canMonitorCounterparty: hasCounterparty,
        canCheckCounterpartyArkham: hasCounterparty,
        counterpartyArkhamUrl: counterparty ? getArkhamAddressUrl(counterparty) : null,
        counterpartyHyperdashUrl: counterparty ? getHyperdashAddressUrl(counterparty) : null,
      });
    }
  }
}

export function parseLedgerUpdates(
  updates: readonly RawLedgerUpdate[],
  walletAddress: string,
  options: { startOfTodayWibMs?: number } = {},
): ParsedLedgerTransfer[] {
  const startFilter = options.startOfTodayWibMs;
  return updates
    .filter((entry) => (startFilter !== undefined ? entry.time >= startFilter : true))
    .map((entry) => parseLedgerUpdate(entry, walletAddress))
    .sort((a, b) => b.time - a.time);
}
