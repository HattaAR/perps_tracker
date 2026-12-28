import { X } from 'lucide-react';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: 'brand' | 'success' | 'warning' | 'error';
}

interface ToastContainerProps {
  toasts: readonly ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_DOT: Record<ToastItem['tone'], string> = {
  brand: 'bg-accent-brand',
  success: 'bg-perp-long',
  warning: 'bg-risk-med',
  error: 'bg-perp-short',
};

const TONE_BORDER: Record<ToastItem['tone'], string> = {
  brand: 'border-accent-brand-border',
  success: 'border-perp-long/30',
  warning: 'border-risk-med/30',
  error: 'border-perp-short/30',
};

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-[calc(72px+env(safe-area-inset-bottom))] lg:bottom-4 right-3 sm:right-4 z-50 flex flex-col gap-2 max-w-[360px] w-[calc(100vw-1.5rem)] sm:w-full pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto rounded-[8px] bg-surface-elevated border px-3.5 py-3 flex items-start gap-2.5 ${TONE_BORDER[toast.tone]}`}
        >
          <span
            className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${TONE_DOT[toast.tone]}`}
            aria-hidden="true"
          />
          <div className="flex-1 min-w-0 space-y-0.5">
            <div className="text-[12.5px] font-semibold text-text-primary leading-snug">
              {toast.title}
            </div>
            {toast.description ? (
              <div className="text-[11.5px] text-text-secondary leading-[1.45] truncate">
                {toast.description}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Tutup notifikasi"
            className="w-6 h-6 -mr-1 -mt-0.5 rounded-[5px] flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
