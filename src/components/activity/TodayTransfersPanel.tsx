import { ExternalLink, Plus } from 'lucide-react';
import type { ParsedLedgerTransfer } from '../../domain';
import { formatUsd, shortenAddress } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';

interface TodayTransfersPanelProps {
  transfers: readonly ParsedLedgerTransfer[];
  hideBalances: boolean;
  onMonitorAddress: (address: string) => void;
}

function getTransferTone(transfer: ParsedLedgerTransfer): {
  badgeClass: string;
  amountClass: string;
  sign: '+' | '-' | '';
} {
  if (transfer.direction === 'IN') {
    return {
      badgeClass: 'text-perp-long',
      amountClass: 'text-perp-long',
      sign: '+',
    };
  }
  if (transfer.direction === 'OUT') {
    return {
      badgeClass: 'text-perp-short',
      amountClass: 'text-perp-short',
      sign: '-',
    };
  }
  return {
    badgeClass: 'text-text-secondary',
    amountClass: 'text-text-primary',
    sign: '',
  };
}

export function TodayTransfersPanel({
  transfers,
  hideBalances,
  onMonitorAddress,
}: TodayTransfersPanelProps) {
  return (
    <section aria-label="Transfer Dana Hari Ini (WIB)" className="flex flex-col min-w-0">
      <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-text-primary">Transfer Dana</h3>
        <span className="text-[11px] text-text-muted num-mono">
          {transfers.length} peristiwa · WIB
        </span>
      </div>

      {transfers.length === 0 ? (
        <div className="px-5 py-12 text-center space-y-1.5">
          <p className="text-[13px] font-medium text-text-body">
            Belum ada transfer dana hari ini
          </p>
          <p className="text-[11.5px] text-text-muted">
            Arus masuk, keluar, send, spot transfer, dan perpindahan sub-account sejak 00:00 WIB
            tampil di sini.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/[0.05] max-h-[515px] overflow-y-auto px-4 sm:px-5">
          {transfers.map((item, idx) => {
            const tone = getTransferTone(item);
            const displayAmount =
              item.usdcValue > 0
                ? `${tone.sign}${formatUsd(item.usdcValue, { hideBalances })} ${item.token}`
                : `${tone.sign}${item.amount.toLocaleString('en-US', {
                    maximumFractionDigits: 4,
                  })} ${item.token}`;

            return (
              <div
                key={`${item.hash}:${item.time}:${item.deltaType}:${idx}`}
                className="py-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-[10.5px] font-semibold uppercase tracking-[0.04em] ${tone.badgeClass}`}
                    >
                      {item.badge}
                    </span>
                    <span className="text-[10.5px] text-text-muted num-mono">
                      · {formatWibTime(item.time).replace(' WIB', '')} WIB
                    </span>
                  </div>
                  <span
                    className={`text-[12.5px] font-semibold num-mono shrink-0 ${tone.amountClass}`}
                  >
                    {displayAmount}
                  </span>
                </div>

                <div className="text-[11.5px] text-text-muted leading-[1.45]">
                  {item.deltaType === 'withdraw' ? (
                    <span>
                      Fee {formatUsd(item.fee, { hideBalances })} ·{' '}
                      {item.note ?? 'Alamat tujuan tidak tersedia di API Hyperliquid'}
                    </span>
                  ) : item.isSelfTransfer ? (
                    <span>
                      Self-transfer (alamat sama)
                      {item.routeLabel ? ` · ${item.routeLabel}` : ''}
                    </span>
                  ) : item.counterparty ? (
                    <span className="num-mono">
                      {item.direction === 'OUT' ? 'Ke ' : 'Dari '}
                      <span className="text-text-secondary">
                        {shortenAddress(item.counterparty, 6, 4)}
                      </span>
                      {item.routeLabel ? ` · ${item.routeLabel}` : ''}
                    </span>
                  ) : item.routeLabel ? (
                    <span>{item.routeLabel}</span>
                  ) : item.note ? (
                    <span>{item.note}</span>
                  ) : (
                    <span>Hyperliquid Ledger · Confirmed</span>
                  )}
                </div>

                {item.canMonitorCounterparty && item.counterparty ? (
                  <div className="pt-1 flex flex-wrap items-center gap-3 text-[11.5px] sm:text-[11px]">
                    <button
                      type="button"
                      onClick={() => onMonitorAddress(item.counterparty!)}
                      className="inline-flex items-center gap-1 py-1 sm:py-0 font-semibold text-accent-brand hover:underline transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
                      <span>Pantau Alamat Ini</span>
                    </button>
                    {item.counterpartyArkhamUrl ? (
                      <>
                        <span className="text-text-dim">·</span>
                        <a
                          href={item.counterpartyArkhamUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 py-1 sm:py-0 text-text-secondary hover:text-text-primary transition-colors"
                        >
                          <span>Cek di Arkham</span>
                          <ExternalLink className="w-3 h-3 sm:w-2.5 sm:h-2.5 opacity-70" />
                        </a>
                      </>
                    ) : null}
                  </div>
                ) : item.deltaType === 'withdraw' && item.selfArkhamUrl ? (
                  <div className="pt-1 text-[11.5px] sm:text-[11px]">
                    <a
                      href={item.selfArkhamUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 py-1 sm:py-0 text-text-secondary hover:text-text-primary transition-colors"
                    >
                      <span>Telusuri wallet ini di Arkham</span>
                      <ExternalLink className="w-3 h-3 sm:w-2.5 sm:h-2.5 opacity-70" />
                    </a>
                  </div>
                ) : item.vaultExplorerUrl ? (
                  <div className="pt-1 flex items-center gap-3 text-[11.5px] sm:text-[11px]">
                    <a
                      href={item.vaultExplorerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 py-1 sm:py-0 text-text-secondary hover:text-text-primary transition-colors"
                    >
                      <span>Vault di Explorer</span>
                      <ExternalLink className="w-3 h-3 sm:w-2.5 sm:h-2.5 opacity-70" />
                    </a>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
