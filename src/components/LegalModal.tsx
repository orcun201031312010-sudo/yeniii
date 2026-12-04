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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md animate-fade-in">
      <div className="relative w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl border border-white/15 bg-[#0B1020] p-6 text-white shadow-2xl">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-full bg-white/5 p-2 text-white/70 transition hover:bg-white/10 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600 shadow-lg shadow-cyan-500/20">
            <ShieldCheck className="h-6 w-6 text-slate-950" />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight">{titles[type]}</h2>
            <p className="text-xs text-slate-400">
              Last updated: December 2026 · Clipfy Platform Legal
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-4 text-sm text-slate-300 leading-relaxed">
          {type === 'terms' && (
            <>
              <p>
                Welcome to Clipfy. By accessing or using our platform, website,
                and clipping tools, you agree to be bound by these Terms of
                Service.
              </p>
              <h3 className="text-white font-semibold text-base mt-4">
                1. Permitted Use & Campaigns
              </h3>
              <p>
                Clipfy provides campaign analysis, top-performing video
                benchmarks, and clipping utility tools for Content Rewards
                creators. You agree to use Clipfy strictly in accordance with
                Content Rewards platform guidelines and applicable copyright laws.
              </p>
              <h3 className="text-white font-semibold text-base mt-4">
                2. Accounts & Security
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
              <h3 className="text-white font-semibold text-base mt-4">
                1. Information We Collect
              </h3>
              <p>
                We collect your account registration details (email, encrypted
                password hash), channel kits, saved clips, and workspace
                preferences stored securely via Supabase and backend local JSON
                fallback.
              </p>
              <h3 className="text-white font-semibold text-base mt-4">
                2. Data Usage & Security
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
              <h3 className="text-white font-semibold text-base mt-4">
                1. Refund Eligibility
              </h3>
              <p>
                If you are unsatisfied with Clipfy Pro within 7 days of your
                initial subscription charge, you may request a full refund by
                contacting support.
              </p>
              <h3 className="text-white font-semibold text-base mt-4">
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

        <div className="mt-8 flex justify-end">
          <button
            onClick={onClose}
            className="rounded-xl bg-cyan-500 px-6 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
