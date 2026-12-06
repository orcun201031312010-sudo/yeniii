import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  LifeBuoy,
  X,
  Send,
  MessageSquare,
  ChevronDown,
  ChevronUp,
  Loader2,
  Shield,
  HelpCircle,
  Ticket,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { api } from '../lib/api';
import type { SupportThread, SupportTicket } from '../../shared/types';

const FAQ_ITEMS = [
  {
    question: 'Why is a campaign Google Doc or Dropbox folder marked Private?',
    answer:
      'Content Rewards creators frequently restrict document or folder sharing. In your browser, open the Google Doc or folder sharing settings, update access to "Anyone with the link can view", and re-scan the campaign in Clipfy.',
  },
  {
    question: 'How does Whop Pro activation and instant trial work?',
    answer:
      'When you subscribe via Whop or apply a valid founder promo code (such as FOUNDING50), your workspace plan upgrades instantly and syncs via webhook. Admins can also grant 7-day Pro trials directly from the High-Intent Free User radar.',
  },
  {
    question: 'How do 3 referrals automatically unlock Clipfy Pro?',
    answer:
      'Every registered clipper receives a unique referral link in Account Settings. When 3 invited creators verify their account with a campaign audit or clip log, both users unlock +15 Credits and 3 referrals unlock 30 days of Clipfy Pro.',
  },
  {
    question: 'Can I export CapCut subtitles and automated SRT files?',
    answer:
      'Yes. In the AI Hook Studio tab co-piloting any campaign, click the Download .SRT button to export a standards-compliant subtitle file with exact timestamp cues ready to import directly into CapCut or Premiere Pro.',
  },
  {
    question: 'What is included in the 5-Seat Agency Plan ($29/mo)?',
    answer:
      'The Agency plan includes 5 team seats (1 owner + 4 team member emails), shared campaign watchlists, team CSV payout exports, and priority AI processing across all clipper tools.',
  },
];

function formatTime(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatTicketDate(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export interface SupportWidgetProps {
  user: { email?: string; name?: string } | null;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideFloatingTrigger?: boolean;
  sidebarCollapsed?: boolean;
  onUnreadChange?: (unread: boolean) => void;
}

export function SupportWidget({
  user,
  isOpen: externalIsOpen,
  onOpenChange,
  hideFloatingTrigger = false,
  sidebarCollapsed = false,
  onUnreadChange,
}: SupportWidgetProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const isControlled = typeof externalIsOpen === 'boolean';
  const isOpen = isControlled ? externalIsOpen : internalIsOpen;

  const handleSetOpen = (open: boolean) => {
    if (!isControlled) {
      setInternalIsOpen(open);
    }
    onOpenChange?.(open);
  };

  const [activeTab, setActiveTab] = useState<'chat' | 'tickets' | 'faq'>('chat');
  const [emailInput, setEmailInput] = useState(() => {
    try {
      return (
        user?.email ||
        (typeof window !== 'undefined' ? localStorage.getItem('clipfy_support_email') || '' : '')
      );
    } catch {
      return user?.email || '';
    }
  });

  const effectiveEmail = (user?.email || emailInput || '').trim().toLowerCase();

  const [category, setCategory] = useState<
    'Billing & Whop' | 'Campaign URL Issue' | 'Account Access' | 'Feature Request'
  >('Feature Request');

  const [thread, setThread] = useState<SupportThread | null>(null);
  const [hasUnread, setHasUnread] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [expandedFaq, setExpandedFaq] = useState<number | null>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Structured Ticket Queue state
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<
    'Billing & Whop' | 'Campaign URL Issue' | 'Account Access' | 'Feature Request'
  >('Campaign URL Issue');
  const [ticketCampaignUrl, setTicketCampaignUrl] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [ticketSuccess, setTicketSuccess] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevMsgCountRef = useRef<number>(0);

  const scrollToBottom = useCallback((smooth = true) => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
    }
  }, []);

  const fetchTickets = useCallback(async () => {
    if (!user?.email) return;
    setLoadingTickets(true);
    try {
      const res = await api.getMySupportTickets();
      if (Array.isArray(res?.tickets)) {
        setTickets(res.tickets);
      }
    } catch {
      // Ignore background fetch error when session is unauthenticated
    } finally {
      setLoadingTickets(false);
    }
  }, [user?.email]);

  const fetchThread = useCallback(
    async (peek = false) => {
      if (!effectiveEmail) return;
      try {
        const res = await api.getSupportThread(effectiveEmail, { peek });
        if (res?.thread) {
          const newThread = res.thread;
          setThread(newThread);

          if (newThread.unreadByUser) {
            if (!isOpen || activeTab !== 'chat') {
              setHasUnread(true);
            } else {
              setHasUnread(false);
            }
          } else {
            setHasUnread(false);
          }

          const newCount = newThread.messages?.length || 0;
          if (newCount > prevMsgCountRef.current) {
            prevMsgCountRef.current = newCount;
            if (isOpen && activeTab === 'chat') {
              setTimeout(() => scrollToBottom(true), 50);
            }
          }
        }
      } catch {
        // Ignore background polling network errors
      }
    },
    [effectiveEmail, isOpen, activeTab, scrollToBottom]
  );

  useEffect(() => {
    if (user?.email && user.email !== emailInput) {
      setEmailInput(user.email);
    }
  }, [user?.email, emailInput]);

  useEffect(() => {
    if (isOpen) {
      setHasUnread(false);
      void fetchThread(false);
      void fetchTickets();
    } else {
      void fetchThread(true);
    }
  }, [isOpen, fetchThread, fetchTickets]);

  useEffect(() => {
    const intervalMs = isOpen ? 4000 : 15000;
    const interval = window.setInterval(() => {
      void fetchThread(!isOpen);
      if (isOpen && activeTab === 'tickets' && user?.email) {
        void fetchTickets();
      }
    }, intervalMs);
    return () => window.clearInterval(interval);
  }, [isOpen, activeTab, user?.email, fetchThread, fetchTickets]);

  useEffect(() => {
    if (isOpen && activeTab === 'chat') {
      setHasUnread(false);
      setTimeout(() => scrollToBottom(false), 50);
    }
  }, [isOpen, activeTab, scrollToBottom]);

  useEffect(() => {
    onUnreadChange?.(hasUnread);
  }, [hasUnread, onUnreadChange]);

  async function handleSendMessage(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const cleanText = inputText.trim();
    if (!cleanText || sending) return;

    if (!effectiveEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
      setErrorMsg('Please enter a valid email address to receive replies.');
      return;
    }

    try {
      localStorage.setItem('clipfy_support_email', effectiveEmail);
    } catch {
      // Ignore storage error
    }

    setSending(true);
    setErrorMsg(null);

    try {
      const res = await api.sendSupportMessage({
        email: effectiveEmail,
        category,
        text: cleanText,
        name: user?.name,
      });
      if (res?.thread) {
        setThread(res.thread);
        prevMsgCountRef.current = res.thread.messages.length;
        setInputText('');
        setTimeout(() => scrollToBottom(true), 50);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  }

  async function handleSubmitTicket(e: React.FormEvent) {
    e.preventDefault();
    if (submittingTicket) return;

    if (!effectiveEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
      setTicketError('Enter a valid email address for ticket updates.');
      return;
    }
    if (!ticketMessage.trim()) {
      setTicketError('Describe the issue or request before submitting.');
      return;
    }

    setSubmittingTicket(true);
    setTicketError(null);
    setTicketSuccess(null);

    try {
      const res = await api.submitSupportTicket({
        email: effectiveEmail,
        subject: ticketSubject.trim() || undefined,
        category: ticketCategory,
        campaignUrl: ticketCampaignUrl.trim() || undefined,
        message: ticketMessage.trim(),
      });
      if (res?.ticket) {
        setTickets((prev) => [res.ticket, ...prev.filter((t) => t.id !== res.ticket.id)]);
      }
      if (res?.thread) {
        setThread(res.thread);
      }
      setTicketSubject('');
      setTicketCampaignUrl('');
      setTicketMessage('');
      setTicketSuccess('Support ticket submitted to the Admin queue.');
      if (user?.email) {
        void fetchTickets();
      }
    } catch (err) {
      setTicketError(
        err instanceof Error ? err.message : 'Unable to submit support ticket.'
      );
    } finally {
      setSubmittingTicket(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendMessage();
    }
  }

  const anchoredPositionClass = hideFloatingTrigger
    ? sidebarCollapsed
      ? 'sm:bottom-4 sm:left-[80px] sm:right-auto'
      : 'sm:bottom-4 sm:left-[256px] sm:right-auto'
    : 'sm:bottom-4 sm:right-4';

  return (
    <>
      {!hideFloatingTrigger && !isOpen && (
        <button
          type="button"
          onClick={() => {
            handleSetOpen(true);
            setHasUnread(false);
          }}
          className="fixed bottom-3 right-3 sm:bottom-4 sm:right-4 z-[9999] bg-[#111113] border border-zinc-700 hover:border-zinc-500 text-zinc-100 rounded-lg px-3.5 py-2 shadow-2xl inline-flex items-center gap-2 text-xs font-medium cursor-pointer transition-colors"
          title="Open Clipfy Support & Tickets"
        >
          <LifeBuoy className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
          <span>Support</span>
          {hasUnread && (
            <span className="w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-[#09090B] animate-pulse" />
          )}
        </button>
      )}

      {isOpen && (
        <div
          className={`fixed inset-x-3 bottom-3 sm:inset-auto ${anchoredPositionClass} z-[10001] w-auto sm:w-[400px] rounded-xl bg-[#111113] border border-zinc-800 shadow-2xl overflow-hidden animate-studio-enter flex flex-col h-[78vh] max-h-[82vh] sm:h-[560px] sm:max-h-[86vh]`}
        >
          {/* Popover Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 bg-[#09090B]/90 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-md bg-[#18181B] border border-zinc-700/80 flex items-center justify-center text-indigo-400 shrink-0">
                <LifeBuoy className="w-3.5 h-3.5" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100 truncate">Clipfy Support</div>
                <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span>Live Team Inbox &amp; Tickets</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => handleSetOpen(false)}
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
              title="Close Support"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          {/* Tab Navigation */}
          <div className="grid grid-cols-3 p-1 bg-[#09090B] border-b border-zinc-800 gap-1 text-xs shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                activeTab === 'chat'
                  ? 'bg-[#18181B] text-zinc-100 border border-zinc-800 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
              <span>Live Chat</span>
              {hasUnread && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('tickets');
                void fetchTickets();
              }}
              className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                activeTab === 'tickets'
                  ? 'bg-[#18181B] text-zinc-100 border border-zinc-800 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Ticket className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
              <span>Tickets</span>
              {tickets.length > 0 && (
                <span className="text-[10px] font-mono-num text-zinc-400">
                  ({tickets.length})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('faq')}
              className={`py-1.5 px-2 rounded-lg font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                activeTab === 'faq'
                  ? 'bg-[#18181B] text-zinc-100 border border-zinc-800 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
              <span>FAQ</span>
            </button>
          </div>

          {/* Tab Content */}
          <div className="flex-1 flex flex-col min-h-0 bg-[#111113]">
            {activeTab === 'chat' ? (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-3 py-2 border-b border-zinc-800/80 bg-[#09090B]/60 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-[10px] text-zinc-500 font-mono uppercase tracking-wider">Topic:</span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as any)}
                    className="bg-transparent text-[11px] text-zinc-300 font-medium focus:outline-none cursor-pointer border-0"
                  >
                    <option value="Billing & Whop" className="bg-[#111113] text-zinc-200">
                      Billing &amp; Whop
                    </option>
                    <option value="Campaign URL Issue" className="bg-[#111113] text-zinc-200">
                      Campaign URL Issue
                    </option>
                    <option value="Account Access" className="bg-[#111113] text-zinc-200">
                      Account Access
                    </option>
                    <option value="Feature Request" className="bg-[#111113] text-zinc-200">
                      Feature Request
                    </option>
                  </select>
                </div>

                <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
                  {!user?.email && (
                    <div className="p-2.5 rounded-lg bg-[#09090B] border border-zinc-800 space-y-1.5 mb-2">
                      <div className="text-[11px] font-medium text-zinc-200">Enter your email for live replies</div>
                      <input
                        type="email"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="creator@domain.com"
                        className="w-full h-7 px-2.5 rounded-md bg-[#111113] border border-zinc-700 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500"
                      />
                    </div>
                  )}

                  {(!thread || thread.messages.length === 0) ? (
                    <div className="text-center py-8 px-4 space-y-2">
                      <div className="w-8 h-8 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 flex items-center justify-center mx-auto">
                        <MessageSquare className="w-4 h-4" strokeWidth={1.75} />
                      </div>
                      <div className="text-xs font-medium text-zinc-200">Direct Engineering Chat</div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed max-w-[240px] mx-auto">
                        Ask a question about campaign rules, Whop subscriptions, or open a structured ticket under Tickets.
                      </p>
                    </div>
                  ) : (
                    thread.messages.map((m) => {
                      const isUser = m.sender === 'user';
                      return (
                        <div
                          key={m.id}
                          className={`flex flex-col space-y-1 ${
                            isUser ? 'items-end ml-auto max-w-[85%]' : 'items-start mr-auto max-w-[85%]'
                          }`}
                        >
                          {!isUser && (
                            <div className="flex items-center gap-1 text-[10px] font-semibold text-indigo-400">
                              <Shield className="w-3 h-3" strokeWidth={1.75} />
                              <span>Clipfy Support</span>
                            </div>
                          )}
                          <div
                            className={`rounded-lg px-3 py-2 text-xs leading-relaxed break-words whitespace-pre-wrap ${
                              isUser
                                ? 'bg-zinc-100 text-zinc-950 font-medium'
                                : 'bg-[#18181B] border border-zinc-800 text-zinc-200'
                            }`}
                          >
                            {m.text}
                          </div>
                          <span className="text-[10px] font-mono-num text-zinc-500">
                            {formatTime(m.createdAt)}
                          </span>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                <form
                  onSubmit={handleSendMessage}
                  className="p-2.5 border-t border-zinc-800 bg-[#09090B] flex items-center gap-2 shrink-0"
                >
                  <input
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={effectiveEmail ? 'Type a message... (Enter to send)' : 'Enter email above first...'}
                    disabled={sending}
                    className="flex-1 h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600 disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={sending || !inputText.trim()}
                    className="h-9 w-9 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer transition-colors shadow-sm"
                    title="Send message"
                  >
                    {sending ? (
                      <Loader2 className="w-4 h-4 animate-spin text-zinc-800" strokeWidth={1.75} />
                    ) : (
                      <Send className="w-3.5 h-3.5 text-zinc-950" strokeWidth={1.75} />
                    )}
                  </button>
                </form>
                {errorMsg && (
                  <div className="px-3 pb-2 bg-[#09090B] text-rose-400 text-[10px]">{errorMsg}</div>
                )}
              </div>
            ) : activeTab === 'tickets' ? (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
                <form onSubmit={handleSubmitTicket} className="space-y-2.5 rounded-lg bg-[#09090B] border border-zinc-800 p-3">
                  <div className="text-[11px] font-semibold text-zinc-100">Submit Support Ticket</div>

                  {!user?.email && (
                    <input
                      type="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="Your account email"
                      required
                      className="w-full h-8 px-2.5 rounded-md bg-[#111113] border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                    />
                  )}

                  <input
                    type="text"
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder="Subject (e.g. Rule extraction missed bio link)"
                    maxLength={140}
                    className="w-full h-8 px-2.5 rounded-md bg-[#111113] border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={ticketCategory}
                      onChange={(e) => setTicketCategory(e.target.value as any)}
                      aria-label="Ticket category"
                      className="h-8 px-2 rounded-md bg-[#111113] border border-zinc-800 text-[11px] text-zinc-200 focus:outline-none focus:border-zinc-600"
                    >
                      <option value="Campaign URL Issue">Campaign URL Issue</option>
                      <option value="Billing & Whop">Billing &amp; Whop</option>
                      <option value="Account Access">Account Access</option>
                      <option value="Feature Request">Feature Request</option>
                    </select>

                    <input
                      type="url"
                      value={ticketCampaignUrl}
                      onChange={(e) => setTicketCampaignUrl(e.target.value)}
                      placeholder="Campaign URL (optional)"
                      className="h-8 px-2.5 rounded-md bg-[#111113] border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                    />
                  </div>

                  <textarea
                    rows={3}
                    value={ticketMessage}
                    onChange={(e) => setTicketMessage(e.target.value)}
                    placeholder="Describe the issue, billing question, or missing rule..."
                    maxLength={1500}
                    className="w-full p-2.5 rounded-md bg-[#111113] border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600 resize-none"
                  />

                  {ticketError && (
                    <div className="text-[11px] text-rose-400">{ticketError}</div>
                  )}
                  {ticketSuccess && (
                    <div className="text-[11px] text-emerald-400">{ticketSuccess}</div>
                  )}

                  <button
                    type="submit"
                    disabled={submittingTicket || !ticketMessage.trim()}
                    className="w-full h-8 rounded-md bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    {submittingTicket ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                    ) : (
                      <Send className="w-3.5 h-3.5" strokeWidth={2} />
                    )}
                    <span>{submittingTicket ? 'Submitting...' : 'Submit Ticket'}</span>
                  </button>
                </form>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      My Support Tickets ({tickets.length})
                    </span>
                    {loadingTickets && (
                      <Loader2 className="w-3 h-3 animate-spin text-zinc-500" />
                    )}
                  </div>

                  {!user?.email ? (
                    <div className="rounded-lg border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-500">
                      Sign in to view live status updates and admin replies for your submitted tickets.
                    </div>
                  ) : tickets.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-zinc-800 p-4 text-center text-[11px] text-zinc-500">
                      No tickets submitted yet. Use the form above for billing, campaign bugs, or credit adjustments.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {tickets.map((ticket) => (
                        <div
                          key={ticket.id}
                          className="rounded-lg bg-[#09090B] border border-zinc-800 p-3 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-zinc-100 truncate">
                                {ticket.subject || ticket.category}
                              </div>
                              <div className="text-[10px] text-zinc-500 font-mono">
                                {ticket.category} · {formatTicketDate(ticket.updatedAt || ticket.createdAt)}
                              </div>
                            </div>
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 border ${
                                ticket.status === 'resolved'
                                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                                  : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                              }`}
                            >
                              {ticket.status === 'resolved' ? (
                                <CheckCircle2 className="w-2.5 h-2.5" strokeWidth={2} />
                              ) : (
                                <Clock className="w-2.5 h-2.5" strokeWidth={2} />
                              )}
                              <span>{ticket.status === 'resolved' ? 'Resolved' : 'Open'}</span>
                            </span>
                          </div>

                          {ticket.campaignUrl && (
                            <div className="text-[10px] font-code text-indigo-300 truncate">
                              {ticket.campaignUrl}
                            </div>
                          )}

                          <p className="text-[11px] text-zinc-300 leading-relaxed whitespace-pre-wrap">
                            {ticket.message}
                          </p>

                          {typeof ticket.creditAdjustmentDelta === 'number' &&
                            ticket.creditAdjustmentDelta !== 0 && (
                              <div className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-mono-num font-semibold text-emerald-300">
                                Credit Adjustment:{' '}
                                {ticket.creditAdjustmentDelta > 0
                                  ? `+${ticket.creditAdjustmentDelta}`
                                  : ticket.creditAdjustmentDelta}{' '}
                                Cr
                              </div>
                            )}

                          {ticket.adminReply && (
                            <div className="mt-1.5 rounded-md bg-[#18181B] border border-zinc-800 p-2 space-y-0.5">
                              <div className="text-[10px] font-semibold text-indigo-400">
                                Admin Reply
                              </div>
                              <p className="text-[11px] text-zinc-200 whitespace-pre-wrap">
                                {ticket.adminReply}
                              </p>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-xs text-zinc-300">
                <p className="text-[11px] text-zinc-500 mb-1">
                  Instant resolutions to common clipper questions:
                </p>
                {FAQ_ITEMS.map((item, idx) => {
                  const isExpanded = expandedFaq === idx;
                  return (
                    <div
                      key={item.question}
                      className="rounded-lg bg-[#09090B] border border-zinc-800/80 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedFaq(isExpanded ? null : idx)}
                        className="w-full p-3 text-left font-medium text-zinc-200 hover:text-zinc-100 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="leading-snug">{item.question}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" strokeWidth={1.75} />
                        )}
                      </button>
                      {isExpanded && (
                        <div className="px-3 pb-3 text-zinc-400 text-[11px] leading-relaxed border-t border-zinc-800/50 pt-2">
                          {item.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
