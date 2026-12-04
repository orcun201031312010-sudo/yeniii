import React from 'react';
import { ShieldCheck, X } from 'lucide-react';

interface LegalModalProps {
  type: 'terms' | 'privacy' | 'refund' | null;
  isOpen: boolean;
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  type,
  isOpen,
  onClose,
}) => {
  if (!isOpen || !type) return null;

  const titles = {
    terms: 'Terms of Service',
    privacy: 'Privacy Policy',
    refund: 'Refund & Subscription Policy',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-xl border border-white/[0.08] bg-[#111113] p-6 text-zinc-100 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_24px_80px_rgba(0,0,0,0.85)] animate-studio-modal"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close legal modal"
          className="absolute right-4 top-4 w-8 h-8 flex items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800/80 hover:text-zinc-100 cursor-pointer"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-900 border border-white/[0.08] text-indigo-400 shrink-0">
            <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-zinc-100">{titles[type]}</h2>
            <p className="text-xs text-zinc-500">
              Last updated: December 2026 · Clipfy Platform Legal
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-4 text-sm text-zinc-400 leading-relaxed">
          {type === 'terms' && (
            <>
              <p>
                Welcome to Clipfy. By accessing or using our platform, website,
                and clipping tools, you agree to be bound by these Terms of
                Service.
              </p>
              <h3 className="text-zinc-100 font-medium text-sm mt-4">
                1. Permitted Use &amp; Campaigns
              </h3>
              <p>
                Clipfy provides campaign analysis, top-performing video
                benchmarks, and clipping utility tools for Content Rewards
                creators. You agree to use Clipfy strictly in accordance with
                Content Rewards platform guidelines and applicable copyright laws.
              </p>
              <h3 className="text-zinc-100 font-medium text-sm mt-4">
                2. Accounts &amp; Security
              </h3>
              <p>
                You are responsible for maintaining the confidentiality of your
                account credentials and password. Clipfy reserves the right to
                suspend accounts exhibiting abusive automation, rate-limit
                circumvention, or fraudulent activity.
              </p>
            </>
          )}

          {type === 'privacy' && (
            <>
              <p>
                Clipfy respects your privacy and is committed to protecting your
                personal data.
              </p>
              <h3 className="text-zinc-100 font-medium text-sm mt-4">
                1. Information We Collect
              </h3>
              <p>
                We collect your account registration details (email, encrypted
                password hash), channel kits, saved clips, and workspace
                preferences stored securely via Supabase and backend local JSON
                fallback.
              </p>
              <h3 className="text-zinc-100 font-medium text-sm mt-4">
                2. Data Usage &amp; Security
              </h3>
              <p>
                Your data is never sold or shared with third parties. We use
                industry-standard encryption for all session tokens and
                credentials.
              </p>
            </>
          )}

          {type === 'refund' && (
            <>
              <p>
                Clipfy Pro is billed on a monthly or annual subscription basis
                with instant access to premium AI analysis, automated rules, and
                unlimited workspace kits.
              </p>
              <h3 className="text-zinc-100 font-medium text-sm mt-4">
                1. Refund Eligibility
              </h3>
              <p>
                If you are unsatisfied with Clipfy Pro within 7 days of your
                initial subscription charge, you may request a full refund by
                contacting support.
              </p>
              <h3 className="text-zinc-100 font-medium text-sm mt-4">
                2. Subscription Cancellation
              </h3>
              <p>
                You may cancel your Pro subscription at any time from your
                account settings or billing portal. Cancellation takes effect at
                the end of the current billing cycle.
              </p>
            </>
          )}
        </div>

        <div className="mt-7 flex justify-end border-t border-zinc-800/80 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg bg-zinc-100 hover:bg-white px-5 text-xs font-medium text-zinc-950 shadow-sm transition-colors cursor-pointer"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
