import { ExternalLink } from 'lucide-react';
import type { ParsedLedgerTransfer } from '../../domain';
import { formatUsd, shortenAddress } from '../../utils/format';
import { formatWibTime } from '../../utils/timeWib';

interface TodayTransfersPanelProps {
  transfers: readonly ParsedLedgerTransfer[];
  hideBalances: boolean;
  onMonitorAddress: (address: string) => void;
}

function getTransferColor(transfer: ParsedLedgerTransfer): {
  badgeClass: string;
  amountClass: string;
  sign: '+' | '-' | '';
} {
  if (transfer.direction === 'IN') {
    return {
      badgeClass: 'text-[#22C55E]',
      amountClass: 'text-[#22C55E]',
      sign: '+',
    };
  }
  if (transfer.direction === 'OUT') {
    return {
      badgeClass: 'text-[#F43F5E]',
      amountClass: 'text-[#F43F5E]',
      sign: '-',
    };
  }
  return {
    badgeClass: 'text-[#8B94A3]',
    amountClass: 'text-[#F5F7FA]',
    sign: '',
  };
}

export function TodayTransfersPanel({
  transfers,
  hideBalances,
  onMonitorAddress,
}: TodayTransfersPanelProps) {
  return (
    <section
      aria-label="Transfer Dana Hari Ini (WIB)"
      className="rounded-[16px] bg-[#0E1116] border border-white/[0.07] px-6 pt-[22px] pb-4 flex flex-col"
    >
      {/* Header */}
      <div className="pb-3 border-b border-white/[0.04] flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-[#F5F7FA]">
          Transfer Dana Hari Ini
        </h2>
        <span className="text-[11.5px] text-[#5A6372] tabular-nums-strict">
          {transfers.length} peristiwa · WIB
        </span>
      </div>

      {transfers.length === 0 ? (
        <div className="py-12 text-center space-y-1.5">
          <p className="text-[13px] font-medium text-[#E5E7EB]">
            Belum ada transfer dana hari ini
          </p>
          <p className="text-[11.5px] text-[#5A6372]">
            Deposit, withdraw, send, spot transfer, dan transfer sub-account sejak 00:00 WIB akan
            tampil di sini.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-white/[0.04] max-h-[560px] overflow-y-auto">
          {transfers.map((item, idx) => {
            const tone = getTransferColor(item);
            const displayAmount =
              item.usdcValue > 0
                ? `${tone.sign}${formatUsd(item.usdcValue, { hideBalances })} ${item.token}`
                : `${tone.sign}${item.amount.toLocaleString('en-US', {
                    maximumFractionDigits: 4,
                  })} ${item.token}`;

            return (
              <div
                key={`${item.hash}:${item.time}:${item.deltaType}:${idx}`}
                className="py-4 space-y-1.5"
              >
                {/* Row 1: Badge + WIB Time | Amount */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-[11px] font-semibold uppercase tracking-[0.04em] ${tone.badgeClass}`}
                    >
                      {item.badge}
                    </span>
                    <span className="text-[11px] text-[#5A6372] tabular-nums-strict">
                      · {formatWibTime(item.time).replace(' WIB', '')} WIB
                    </span>
                  </div>
                  <span
                    className={`text-[13px] font-semibold tabular-nums-strict shrink-0 ${tone.amountClass}`}
                  >
                    {displayAmount}
                  </span>
                </div>

                {/* Row 2: Honest Metadata / Route / Counterparty */}
                <div className="text-[11.5px] text-[#6E7785] leading-[1.45]">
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
                    <span className="tabular-nums-strict">
                      {item.direction === 'OUT' ? 'Ke ' : 'Dari '}
                      <span className="text-[#8B94A3]">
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

                {/* Row 3: Ghost Actions (STRICTLY NO Pantau Alamat on withdraw or INTERNAL DEX!) */}
                {item.canMonitorCounterparty && item.counterparty ? (
                  <div className="pt-1 flex flex-wrap items-center gap-3 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => onMonitorAddress(item.counterparty!)}
                      className="inline-flex items-center gap-1 font-medium text-[#F5F7FA] hover:text-[#D4F63D] transition-colors cursor-pointer"
                    >
                      <span className="text-[#D4F63D] font-bold">+</span>
                      <span>Pantau Alamat Ini</span>
                    </button>
                    {item.counterpartyArkhamUrl ? (
                      <>
                        <span className="text-[#38404D]">·</span>
                        <a
                          href={item.counterpartyArkhamUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#8B94A3] hover:text-[#F5F7FA] transition-colors"
                        >
                          <span>Cek di Arkham</span>
                          <ExternalLink className="w-3 h-3 opacity-70" />
                        </a>
                      </>
                    ) : null}
                  </div>
                ) : item.deltaType === 'withdraw' && item.selfArkhamUrl ? (
                  <div className="pt-1 text-[11.5px]">
                    <a
                      href={item.selfArkhamUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#8B94A3] hover:text-[#F5F7FA] transition-colors"
                    >
                      <span>Telusuri wallet ini di Arkham</span>
                      <ExternalLink className="w-3 h-3 opacity-70" />
                    </a>
                  </div>
                ) : item.vaultExplorerUrl ? (
                  <div className="pt-1 flex items-center gap-3 text-[11.5px]">
                    <a
                      href={item.vaultExplorerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#8B94A3] hover:text-[#F5F7FA] transition-colors"
                    >
                      <span>Vault di HL Explorer</span>
                      <ExternalLink className="w-3 h-3 opacity-70" />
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
