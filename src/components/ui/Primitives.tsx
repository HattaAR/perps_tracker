import {
  forwardRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { Search, X } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'warning' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary:
    'bg-accent-cta hover:bg-accent-cta-hover active:bg-accent-cta-active text-accent-cta-ink border border-transparent font-semibold',
  secondary:
    'bg-surface-elevated hover:bg-surface-hover text-text-primary border border-border-default hover:border-border-strong font-medium',
  ghost:
    'bg-transparent hover:bg-white/[0.06] text-text-secondary hover:text-text-primary border border-transparent font-medium',
  warning:
    'bg-[#221A0E] hover:bg-[#2E2313] text-[#FDE68A] border border-[#E5A93B]/35 font-medium',
  danger:
    'bg-[#241214] hover:bg-[#31171A] text-[#FECACA] border border-[#E55353]/35 font-medium',
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  xs: 'h-[34px] sm:h-[28px] px-3 sm:px-2.5 rounded-[6px] text-[11.5px] sm:text-[11px] gap-1.5',
  sm: 'h-[38px] sm:h-[32px] px-3.5 sm:px-3 rounded-[7px] text-[12.5px] sm:text-[12px] gap-1.5',
  md: 'h-[42px] sm:h-[38px] px-4 sm:px-3.5 rounded-[7px] text-[13px] sm:text-[12.5px] gap-2',
  icon: 'h-[36px] w-[36px] sm:h-[32px] sm:w-[32px] rounded-[7px] p-0 justify-center',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'sm', className = '', type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex items-center justify-center whitespace-nowrap transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${BUTTON_VARIANT[variant]} ${BUTTON_SIZE[size]} ${className}`}
      {...rest}
    />
  );
});

export interface SearchInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  value: string;
  onValueChange: (nextValue: string) => void;
  shortcutHint?: string;
  size?: 'xs' | 'sm' | 'md';
  containerClassName?: string;
}

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  function SearchInput(
    {
      value,
      onValueChange,
      shortcutHint,
      size = 'sm',
      containerClassName = '',
      className = '',
      placeholder = 'Cari...',
      ...rest
    },
    ref,
  ) {
    const heightClass =
      size === 'md'
        ? 'h-[42px] sm:h-[36px]'
        : size === 'xs'
          ? 'h-[38px] sm:h-[28px]'
          : 'h-[40px] sm:h-[32px]';
    const rightPadding = value ? 'pr-9 sm:pr-7' : shortcutHint ? 'pr-12' : 'pr-3';

    return (
      <div className={`relative flex items-center ${containerClassName}`}>
        <Search
          className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-text-muted absolute left-3 sm:left-2.5 pointer-events-none"
          aria-hidden="true"
        />
        <input
          ref={ref}
          type="text"
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          placeholder={placeholder}
          className={`w-full ${heightClass} rounded-[7px] bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border pl-9 sm:pl-8 ${rightPadding} text-[16px] sm:text-[12px] text-text-primary placeholder:text-text-muted transition-colors ${className}`}
          {...rest}
        />
        {value ? (
          <button
            type="button"
            onClick={() => onValueChange('')}
            aria-label="Hapus pencarian"
            className="absolute right-1.5 w-7 h-7 sm:w-5 sm:h-5 rounded-[5px] flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
          </button>
        ) : shortcutHint ? (
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-2 px-1.5 py-0.5 rounded-[4px] bg-surface-elevated border border-border-default text-[10px] font-medium text-text-muted num-mono leading-none"
          >
            {shortcutHint}
          </kbd>
        ) : null}
      </div>
    );
  },
);

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  title?: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  mode?: 'group' | 'tabs';
  size?: 'xs' | 'sm';
  accentActive?: boolean;
  className?: string;
  title?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  mode = 'group',
  size = 'sm',
  accentActive = false,
  className = '',
  title,
}: SegmentedControlProps<T>) {
  const trackHeight = size === 'xs' ? 'h-[34px] sm:h-[26px]' : 'h-[38px] sm:h-[30px]';
  const itemClass =
    size === 'xs'
      ? 'px-2.5 sm:px-2 text-[11.5px] sm:text-[10.5px] rounded-[4px]'
      : 'px-3 sm:px-2.5 text-[12px] sm:text-[11px] rounded-[5px]';

  const isTabs = mode === 'tabs';

  return (
    <div
      role={isTabs ? 'tablist' : 'group'}
      aria-label={ariaLabel}
      title={title}
      className={`${trackHeight} rounded-[6px] bg-surface-input border border-border-default p-0.5 inline-flex items-center gap-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role={isTabs ? 'tab' : undefined}
            aria-selected={isTabs ? active : undefined}
            aria-pressed={isTabs ? undefined : active}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={`h-full ${itemClass} ui-tabular transition-colors duration-150 cursor-pointer whitespace-nowrap ${active
              ? accentActive
                ? 'bg-surface-elevated text-accent-brand font-semibold border border-accent-brand-border/60'
                : 'bg-surface-elevated text-text-primary font-semibold border border-border-default'
              : 'text-text-muted hover:text-text-primary border border-transparent'
              }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export type StatusBadgeTone =
  | 'live'
  | 'reconnecting'
  | 'passive'
  | 'offline'
  | 'long'
  | 'short'
  | 'spotBuy'
  | 'spotSell'
  | 'provisional'
  | 'brand'
  | 'neutral';

const BADGE_TONE: Record<StatusBadgeTone, string> = {
  live: 'bg-[rgba(46,184,114,0.12)] text-perp-long border-perp-long/25',
  reconnecting: 'bg-[rgba(229,169,59,0.12)] text-risk-med border-risk-med/25',
  passive: 'bg-white/[0.06] text-text-secondary border-border-default',
  offline: 'bg-white/[0.05] text-text-muted border-border-subtle',
  long: 'bg-[rgba(46,184,114,0.12)] text-perp-long border-transparent',
  short: 'bg-[rgba(229,83,83,0.12)] text-perp-short border-transparent',
  spotBuy: 'bg-[rgba(56,189,248,0.12)] text-spot-buy border-transparent',
  spotSell: 'bg-[rgba(229,169,59,0.12)] text-spot-sell border-transparent',
  provisional: 'bg-[rgba(229,169,59,0.12)] text-risk-med border-transparent',
  brand: 'bg-accent-brand-dim text-accent-brand border-accent-brand-border/50',
  neutral: 'bg-white/[0.05] text-text-muted border-transparent',
};

const DOT_TONE: Record<StatusBadgeTone, string> = {
  live: 'bg-perp-long',
  reconnecting: 'bg-risk-med',
  passive: 'bg-text-secondary',
  offline: 'bg-text-muted',
  long: 'bg-perp-long',
  short: 'bg-perp-short',
  spotBuy: 'bg-spot-buy',
  spotSell: 'bg-spot-sell',
  provisional: 'bg-risk-med',
  brand: 'bg-accent-brand',
  neutral: 'bg-text-muted',
};

export interface StatusBadgeProps {
  tone: StatusBadgeTone;
  dot?: boolean;
  pulse?: boolean;
  title?: string;
  className?: string;
  children: ReactNode;
}

export function StatusBadge({
  tone,
  dot = false,
  pulse = false,
  title,
  className = '',
  children,
}: StatusBadgeProps) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] border text-[10.5px] font-semibold leading-tight whitespace-nowrap ${BADGE_TONE[tone]} ${className}`}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_TONE[tone]} ${pulse ? 'animate-pulse' : ''
            }`}
        />
      ) : null}
      {children}
    </span>
  );
}

export interface SkeletonBlockProps {
  className?: string;
}

export function SkeletonBlock({ className = 'h-4 w-24 rounded-[5px]' }: SkeletonBlockProps) {
  return <div aria-hidden="true" className={`skeleton-shimmer ${className}`} />;
}
