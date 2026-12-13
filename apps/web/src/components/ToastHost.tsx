import { CheckCircle2, AlertCircle, Info } from 'lucide-react';

export interface ToastItem {
  id: number;
  message: string;
  tone?: 'default' | 'success' | 'error';
}

interface ToastHostProps {
  toast: ToastItem | null;
}

export function ToastHost({ toast }: ToastHostProps) {
  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(74px+env(safe-area-inset-bottom,0px))] lg:bottom-5 left-1/2 -translate-x-1/2 z-[80] pointer-events-none px-4 w-full max-w-md flex justify-center"
    >
      <div
        className="inline-flex items-center gap-2 rounded-[8px] px-3.5 py-2.5 text-[13px] font-medium border"
        style={{
          backgroundColor: 'var(--rail-bg)',
          color: 'var(--rail-text)',
          borderColor: 'var(--rail-border)',
        }}
      >
        {toast.tone === 'success' ? (
          <CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--rail-success)]" />
        ) : toast.tone === 'error' ? (
          <AlertCircle className="w-4 h-4 shrink-0 text-[var(--rail-danger)]" />
        ) : (
          <Info className="w-4 h-4 shrink-0 text-[var(--rail-info)]" />
        )}
        <span>{toast.message}</span>
      </div>
    </div>
  );
}
