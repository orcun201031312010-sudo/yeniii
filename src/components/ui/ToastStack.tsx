import React, { createContext, useCallback, useContext, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'info' | 'error';

interface ToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  detail?: string;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
}

const ToastContext = createContext<ToastContextValue>({
  pushToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 3600);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed top-4 right-4 z-[70] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-sm"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => {
            const Icon =
              t.kind === 'success'
                ? CheckCircle2
                : t.kind === 'error'
                ? AlertCircle
                : Info;
            const accent =
              t.kind === 'success'
                ? 'border-[#34D399]/50 text-[#34D399]'
                : t.kind === 'error'
                ? 'border-[#F43F5E]/50 text-[#F43F5E]'
                : 'border-[#22D3EE]/50 text-[#22D3EE]';

            return (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, y: -16, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -12, scale: 0.92 }}
                transition={{ type: 'spring', stiffness: 420, damping: 24 }}
                className={`pointer-events-auto rounded-2xl bg-[#131B31]/95 backdrop-blur-xl border-2 ${accent} px-4 py-3 shadow-[0_14px_34px_rgba(0,0,0,0.55)] flex items-start gap-3`}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-xs font-bold text-[#FAFAFA]">
                    {t.title}
                  </div>
                  {t.detail && (
                    <div className="text-[11px] text-[#CBD5E1] break-words">
                      {t.detail}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(t.id)}
                  aria-label="Dismiss notification"
                  className="p-1 rounded-lg text-[#94A3B8] hover:text-[#FAFAFA] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
