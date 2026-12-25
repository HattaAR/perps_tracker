import { X } from 'lucide-react';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: 'lime' | 'success' | 'warning' | 'error';
}

interface ToastContainerProps {
  toasts: readonly ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_BAR: Record<ToastItem['tone'], string> = {
  lime: 'bg-[#D4F63D]',
  success: 'bg-[#22C55E]',
  warning: 'bg-[#EAB308]',
  error: 'bg-[#EF4444]',
};

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-[360px] w-full pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto rounded-[12px] bg-[#161B22] border border-white/[0.10] shadow-2xl px-3.5 py-3 flex items-start gap-3"
        >
          <span className={`w-[3px] self-stretch rounded-full shrink-0 ${TONE_BAR[toast.tone]}`} />
          <div className="flex-1 min-w-0 space-y-0.5">
            <div className="text-[12.5px] font-semibold text-[#F5F7FA]">{toast.title}</div>
            {toast.description ? (
              <div className="text-[11px] text-[#8B94A3] leading-[1.45] truncate">
                {toast.description}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Tutup notifikasi"
            className="text-[#6E7785] hover:text-[#F5F7FA] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
