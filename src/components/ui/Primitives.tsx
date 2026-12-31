import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { HelpCircle, Search, X } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'warning' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary:
    'bg-accent-cta hover:bg-accent-cta-hover active:bg-accent-cta-active text-accent-cta-ink border border-white/15 font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.4)]',
  secondary:
    'bg-surface-elevated hover:bg-surface-hover text-text-primary border border-border-default hover:border-border-strong font-medium',
  ghost:
    'bg-transparent hover:bg-white/[0.06] text-text-secondary hover:text-text-primary border border-transparent font-medium',
  warning:
    'bg-[#221A0E] hover:bg-[#2E2312] text-[#FDE68A] border border-[#F59E0B]/30 font-medium',
  danger:
    'bg-[#241315] hover:bg-[#31181B] text-[#FECACA] border border-[#F87171]/30 font-medium',
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  xs: 'h-[32px] sm:h-[28px] px-3 sm:px-2.5 rounded-full text-[11.5px] sm:text-[11px] gap-1.5',
  sm: 'h-[36px] sm:h-[34px] px-3.5 rounded-full text-[12.5px] sm:text-[12px] gap-1.5',
  md: 'h-[40px] sm:h-[38px] px-4 rounded-full text-[13px] sm:text-[12.5px] gap-2',
  icon: 'h-[36px] w-[36px] sm:h-[34px] sm:w-[34px] rounded-full p-0 justify-center',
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
  rounded?: 'pill' | 'default';
  containerClassName?: string;
}

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  function SearchInput(
    {
      value,
      onValueChange,
      shortcutHint,
      size = 'sm',
      rounded = 'pill',
      containerClassName = '',
      className = '',
      placeholder = 'Cari...',
      ...rest
    },
    ref,
  ) {
    const heightClass =
      size === 'md'
        ? 'h-[42px] sm:h-[38px]'
        : size === 'xs'
          ? 'h-[36px] sm:h-[30px]'
          : 'h-[38px] sm:h-[34px]';
    const radiusClass = rounded === 'pill' ? 'rounded-full' : 'rounded-[10px]';
    const rightPadding = value ? 'pr-9 sm:pr-7' : shortcutHint ? 'pr-12' : 'pr-3.5';

    return (
      <div className={`relative flex items-center ${containerClassName}`}>
        <Search
          className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-text-muted absolute left-3.5 pointer-events-none"
          aria-hidden="true"
        />
        <input
          ref={ref}
          type="text"
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          placeholder={placeholder}
          className={`w-full ${heightClass} ${radiusClass} bg-surface-input border border-border-default hover:border-border-strong focus:border-white/25 pl-10 sm:pl-9 ${rightPadding} text-[16px] sm:text-[12.5px] text-text-primary placeholder:text-text-muted transition-colors ${className}`}
          {...rest}
        />
        {value ? (
          <button
            type="button"
            onClick={() => onValueChange('')}
            aria-label="Hapus pencarian"
            className="absolute right-2 w-7 h-7 sm:w-5 sm:h-5 rounded-full flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
          </button>
        ) : shortcutHint ? (
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5 px-1.5 py-0.5 rounded-[5px] bg-surface-elevated border border-border-default text-[10px] font-medium text-text-muted num-mono leading-none"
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
  const trackHeight = size === 'xs' ? 'h-[32px] sm:h-[28px]' : 'h-[36px] sm:h-[32px]';
  const itemClass =
    size === 'xs'
      ? 'px-2.5 text-[11.5px] sm:text-[11px] rounded-[6px]'
      : 'px-3 text-[12px] sm:text-[11.5px] rounded-[7px]';

  const isTabs = mode === 'tabs';

  return (
    <div
      role={isTabs ? 'tablist' : 'group'}
      aria-label={ariaLabel}
      title={title}
      className={`${trackHeight} rounded-[9px] bg-surface-input border border-border-default p-0.5 inline-flex items-center gap-0.5 ${className}`}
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
            className={`h-full ${itemClass} ui-tabular transition-colors duration-150 cursor-pointer whitespace-nowrap ${
              active
                ? accentActive
                  ? 'bg-surface-elevated text-text-primary font-semibold border border-white/[0.12]'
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
  live: 'bg-[rgba(52,211,153,0.12)] text-perp-long border-perp-long/25',
  reconnecting: 'bg-[rgba(245,158,11,0.12)] text-risk-med border-risk-med/25',
  passive: 'bg-white/[0.06] text-text-secondary border-border-default',
  offline: 'bg-white/[0.05] text-text-muted border-border-subtle',
  long: 'bg-[rgba(52,211,153,0.12)] text-perp-long border-transparent',
  short: 'bg-[rgba(248,113,113,0.12)] text-perp-short border-transparent',
  spotBuy: 'bg-[rgba(75,156,226,0.14)] text-spot-buy border-transparent',
  spotSell: 'bg-[rgba(232,141,72,0.14)] text-spot-sell border-transparent',
  provisional: 'bg-[rgba(245,158,11,0.12)] text-risk-med border-transparent',
  brand: 'bg-accent-brand-dim text-accent-brand border-accent-brand-border/50',
  neutral: 'bg-white/[0.06] text-text-secondary border-transparent',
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
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] border text-[10.5px] font-semibold leading-tight whitespace-nowrap ${BADGE_TONE[tone]} ${className}`}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_TONE[tone]} ${
            pulse ? 'animate-pulse' : ''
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

export interface NestedCardProps {
  /** Uppercase micro-header label rendered in the outer card strip */
  microHeader: string;
  /** Optional small leading icon in the micro-header */
  icon?: ReactNode;
  /** Optional right-side action or badge in the micro-header */
  headerRight?: ReactNode;
  /** Optional test ID on the outer container */
  testId?: string;
  /** Accessible label for the section */
  ariaLabel?: string;
  /** Extra classes on outer frame */
  className?: string;
  /** Extra classes on inner card surface */
  innerClassName?: string;
  children: ReactNode;
}

/**
 * Signature True Matte Nested Card matching the reference architecture:
 * Outer housing (`#141418`, 1px hairline) + quiet uppercase micro-header bar
 * + inset nested inner panel (`#17171B`, 1px hairline).
 */
export function NestedCard({
  microHeader,
  icon,
  headerRight,
  testId,
  ariaLabel,
  className = '',
  innerClassName = 'p-4 sm:p-5',
  children,
}: NestedCardProps) {
  return (
    <section
      aria-label={ariaLabel ?? microHeader}
      data-testid={testId}
      className={`matte-card-outer p-1.5 flex flex-col min-w-0 ${className}`}
    >
      <div className="px-3 pt-1.5 pb-2 flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0 text-[10.5px] font-medium tracking-[0.07em] uppercase text-text-muted">
          {icon ? (
            <span className="text-text-dim shrink-0 inline-flex items-center">{icon}</span>
          ) : null}
          <span className="truncate">{microHeader}</span>
        </div>
        {headerRight ? (
          <div className="shrink-0 flex items-center gap-1.5">{headerRight}</div>
        ) : null}
      </div>

      <div className={`matte-card-inner flex-1 min-w-0 ${innerClassName}`}>{children}</div>
    </section>
  );
}

export interface InfoTooltipProps {
  label: string;
  content: string;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

/**
 * Unobtrusive `?` Indonesian explainer tooltip — opens cleanly on click/focus/hover
 * without adding visible copy clutter to the UI.
 */
export function InfoTooltip({
  label,
  content,
  align = 'center',
  className = '',
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const alignClass =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  return (
    <span
      ref={rootRef}
      className={`relative inline-flex items-center ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-label={label}
        aria-expanded={open}
        className="w-4 h-4 rounded-full inline-flex items-center justify-center text-text-dim hover:text-text-secondary transition-colors cursor-pointer"
      >
        <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {open ? (
        <span
          role="tooltip"
          className={`absolute ${alignClass} bottom-[calc(100%+8px)] w-[236px] max-w-[82vw] rounded-[10px] bg-[#1D1D24] border border-white/[0.14] px-3 py-2 text-[11px] leading-[1.45] text-text-body font-normal normal-case tracking-normal shadow-2xl z-50 pointer-events-none text-left`}
        >
          {content}
        </span>
      ) : null}
    </span>
  );
}
