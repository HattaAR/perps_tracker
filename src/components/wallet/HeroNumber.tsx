import { splitHeroUsd } from '../../utils/format';

interface HeroNumberProps {
  value: number;
  signed?: boolean;
  hideBalances?: boolean;
  className?: string;
}

export function HeroNumber({
  value,
  signed = false,
  hideBalances = false,
  className = '',
}: HeroNumberProps) {
  const { prefix, whole, decimals } = splitHeroUsd(value, { signed, hideBalances });
  return (
    <span className={`tabular-nums-strict tracking-[-0.02em] ${className}`}>
      {prefix}
      {whole}
      {decimals ? <span className="hero-decimal">{decimals}</span> : null}
    </span>
  );
}
