export interface HeroCurrencyParts {
  prefix: string;
  whole: string;
  decimals: string;
}

/**
 * Splits a USD figure into prefix (`$` / `+$` / `-$`), integer part with commas,
 * and `.XX` decimals so trailing decimals can be rendered dimmed (`opacity: 0.55`).
 */
export function splitHeroUsd(
  value: number,
  options: { signed?: boolean; hideBalances?: boolean } = {},
): HeroCurrencyParts {
  if (options.hideBalances) {
    return { prefix: '', whole: '••••••', decimals: '' };
  }
  const safe = Number.isFinite(value) ? value : 0;
  const isNeg = safe < -1e-9;
  const isPos = safe > 1e-9;
  const abs = Math.abs(safe);

  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const dotIdx = formatted.lastIndexOf('.');
  const whole = dotIdx >= 0 ? formatted.slice(0, dotIdx) : formatted;
  const decimals = dotIdx >= 0 ? formatted.slice(dotIdx) : '.00';

  let prefix = '$';
  if (isNeg) {
    prefix = '-$';
  } else if (options.signed && isPos) {
    prefix = '+$';
  }

  return { prefix, whole, decimals };
}

export function formatUsd(
  value: number,
  options: { signed?: boolean; hideBalances?: boolean; decimals?: number } = {},
): string {
  if (options.hideBalances) return '••••••';
  const safe = Number.isFinite(value) ? value : 0;
  const decimals = options.decimals ?? 2;
  const isNeg = safe < -1e-9;
  const isPos = safe > 1e-9;
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (isNeg) return `-$${formatted}`;
  if (options.signed && isPos) return `+$${formatted}`;
  return `$${formatted}`;
}

export function formatCompactUsd(
  value: number,
  options: { signed?: boolean; hideBalances?: boolean } = {},
): string {
  if (options.hideBalances) return '••••';
  const safe = Number.isFinite(value) ? value : 0;
  const isNeg = safe < -1e-9;
  const isPos = safe > 1e-9;
  const abs = Math.abs(safe);

  let body: string;
  if (abs >= 1_000_000_000) {
    body = `${(abs / 1_000_000_000).toFixed(2)}B`;
  } else if (abs >= 1_000_000) {
    body = `${(abs / 1_000_000).toFixed(2)}M`;
  } else if (abs >= 10_000) {
    body = `${(abs / 1_000).toFixed(1)}K`;
  } else if (abs >= 1_000) {
    body = `${(abs / 1_000).toFixed(2)}K`;
  } else {
    body = abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  if (isNeg) return `-$${body}`;
  if (options.signed && isPos) return `+$${body}`;
  return `$${body}`;
}

export function formatPrice(px: number): string {
  if (!Number.isFinite(px) || px <= 0) return '—';
  let maxDecimals = 2;
  let minDecimals = 2;
  if (px < 0.01) {
    minDecimals = 5;
    maxDecimals = 6;
  } else if (px < 1) {
    minDecimals = 4;
    maxDecimals = 4;
  } else if (px < 100) {
    minDecimals = 2;
    maxDecimals = 4;
  }
  return `$${px.toLocaleString('en-US', {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: maxDecimals,
  })}`;
}

export function formatSize(sz: number, maxDecimals = 4): string {
  if (!Number.isFinite(sz)) return '0';
  const abs = Math.abs(sz);
  let decimals = maxDecimals;
  if (abs >= 1000) decimals = 2;
  else if (abs >= 10) decimals = 2;
  else if (abs >= 1) decimals = 4;
  else decimals = Math.max(maxDecimals, 4);

  return sz.toLocaleString('en-US', {
    minimumFractionDigits: abs >= 1000 ? 0 : 2,
    maximumFractionDigits: decimals,
  });
}

export function formatPct(pct: number, signed = true): string {
  if (!Number.isFinite(pct)) return '—';
  const prefix = signed && pct > 0 ? '+' : '';
  return `${prefix}${pct.toFixed(1)}%`;
}

export function shortenAddress(address: string, head = 6, tail = 4): string {
  const trimmed = address.trim();
  if (trimmed.length <= head + tail + 3) return trimmed;
  return `${trimmed.slice(0, head)}...${trimmed.slice(-tail)}`;
}
