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
    <span className={`num-mono tracking-[-0.03em] ${className}`}>
      {prefix}
      {whole}
      {decimals ? <span className="hero-decimal">{decimals}</span> : null}
    </span>
  );
}
