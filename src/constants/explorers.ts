export interface ExplorerLinks {
  arkham: string;
  hyperdash: string;
  hypurrscan: string;
  hyperliquid: string;
}

export const ARKHAM_ENTITY_URL_REGEX = /arkm\.com\/explorer\/entity\//i;

export function getArkhamAddressUrl(address: string): string {
  return `https://arkm.com/explorer/address/${address}`;
}

export function getHyperdashAddressUrl(address: string): string {
  return `https://hyperdash.com/address/${address}`;
}

export function getHypurrscanAddressUrl(address: string): string {
  return `https://hypurrscan.io/address/${address}`;
}

export function getHyperliquidExplorerUrl(address: string): string {
  return `https://app.hyperliquid.xyz/explorer/address/${address}`;
}

export function getExplorerLinks(address: string): ExplorerLinks {
  return {
    arkham: getArkhamAddressUrl(address),
    hyperdash: getHyperdashAddressUrl(address),
    hypurrscan: getHypurrscanAddressUrl(address),
    hyperliquid: getHyperliquidExplorerUrl(address),
  };
}
