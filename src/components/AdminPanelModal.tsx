import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Cookie,
  Copy,
  CreditCard,
  Crown,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Loader2,
  Lock,
  Mail,
  Megaphone,
  MessageSquare,
  Package,
  PauseCircle,
  Pin,
  PinOff,
  PlayCircle,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Ticket,
  Trash2,
  TrendingUp,
  User,
  Users,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  AdminAuditFeedItem,
  AdminLedgerItem,
  AdminOverview,
  AdminPayoutReviewItem,
  AdminSystemHealthResponse,
  AdminTelemetrySummary,
  CookieHealthCheckResult,
  FeaturedCampaignItem,
  MaintenanceConfig,
  MaintenanceMode,
  PlanTier,
  PromoCode,
  PublicUser,
  RadarCampaign,
  SupportThread,
  SupportTicket,
  TelemetryEventName,
} from '../../shared/types';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';

type AdminTab =
  | 'overview'
  | 'analytics'
  | 'users'
  | 'bots'
  | 'integrations'
  | 'campaigns'
  | 'showcase'
  | 'support'
  | 'maintenance'
  | 'logs';

interface AdminPanelModalProps {
  open: boolean;
  currentUser: PublicUser;
  onClose: () => void;
  onCurrentUserUpdated: (user: PublicUser) => void;
  onCampaignsMutated?: () => void;
  onMaintenanceUpdated?: (config: MaintenanceConfig) => void;
}

function formatNumber(n: number | undefined): string {
  return new Intl.NumberFormat('en-US').format(Math.round(n || 0));
}

function formatDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

function formatUptime(seconds: number | undefined): string {
  const total = Math.max(0, Math.round(seconds || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function formatRelativeTime(iso: string | undefined): string {
  if (!iso) return 'Just now';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function AdminPanelModal({
  open,
  currentUser,
  onClose,
  onCurrentUserUpdated,
  onCampaignsMutated,
  onMaintenanceUpdated,
}: AdminPanelModalProps) {
  const { pushToast } = useToast();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Users state
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | 'admin' | 'moderator' | 'creator'>('all');
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserCredits, setNewUserCredits] = useState('25');
  const [newUserRole, setNewUserRole] = useState<'creator' | 'moderator' | 'admin'>('creator');
  const [creatingUser, setCreatingUser] = useState(false);
  const [creditDrafts, setCreditDrafts] = useState<Record<string, { delta: string; note: string }>>({});
  const [passwordDraftUserId, setPasswordDraftUserId] = useState<string | null>(null);
  const [passwordDraftValue, setPasswordDraftValue] = useState('');
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // Bots state
  const [botLabel, setBotLabel] = useState('');
  const [botRawCookies, setBotRawCookies] = useState('');
  const [addingBot, setAddingBot] = useState(false);
  const [checkingBots, setCheckingBots] = useState(false);
  const [togglingAutoJoin, setTogglingAutoJoin] = useState(false);

  // Integrations & Cache state
  const [ytKeyInput, setYtKeyInput] = useState('');
  const [apifyTokenInput, setApifyTokenInput] = useState('');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [apifyActorInput, setApifyActorInput] = useState('');
  const [cooldownInput, setCooldownInput] = useState('15');
  const [whopMonthlyUrlInput, setWhopMonthlyUrlInput] = useState('');
  const [whopYearlyUrlInput, setWhopYearlyUrlInput] = useState('');
  const [whopAgencyUrlInput, setWhopAgencyUrlInput] = useState('');
  const [whopWebhookSecretInput, setWhopWebhookSecretInput] = useState('');
  const [copiedWebhookUrl, setCopiedWebhookUrl] = useState(false);
  const [savingIntegrations, setSavingIntegrations] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [confirmPurgeAllCache, setConfirmPurgeAllCache] = useState(false);

  // Campaigns state
  const [campaignSearch, setCampaignSearch] = useState('');
  const [editingCampaign, setEditingCampaign] = useState<RadarCampaign | null>(null);
  const [overrideNote, setOverrideNote] = useState('');
  const [overrideHashtags, setOverrideHashtags] = useState('');
  const [overrideBudgetStatus, setOverrideBudgetStatus] = useState('');
  const [overrideBudget, setOverrideBudget] = useState('');
  const [overrideBudgetPct, setOverrideBudgetPct] = useState('');
  const [overrideCpm, setOverrideCpm] = useState('');
  const [overrideMaxPayout, setOverrideMaxPayout] = useState('');
  const [savingCampaign, setSavingCampaign] = useState(false);
  const [confirmDeleteCampaignId, setConfirmDeleteCampaignId] = useState<string | null>(null);

  // Logs & Audit Ledger state
  const [logView, setLogView] = useState<'activities' | 'ledger' | 'payouts'>('ledger');
  const [logSearch, setLogSearch] = useState('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<
    'all' | 'spend' | 'refund' | 'referral' | 'whop' | 'admin'
  >('all');
  const [ledgerItems, setLedgerItems] = useState<AdminLedgerItem[]>([]);
  const [ledgerCounts, setLedgerCounts] = useState<{
    all: number;
    spend: number;
    refund: number;
    referral: number;
    whop: number;
    admin: number;
  } | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [payoutReviews, setPayoutReviews] = useState<AdminPayoutReviewItem[]>([]);
  const [payoutReviewsLoading, setPayoutReviewsLoading] = useState(false);
  const [busyPayoutClipId, setBusyPayoutClipId] = useState<string | null>(null);
  const [payoutRejectReasonByClip, setPayoutRejectReasonByClip] = useState<Record<string, string>>({});

  // Cookie health, announcement & featured campaigns state
  const [cookieHealth, setCookieHealth] = useState<CookieHealthCheckResult | null>(null);
  const [testingCookieHealth, setTestingCookieHealth] = useState(false);
  const [quickCookieInput, setQuickCookieInput] = useState('');
  const [updatingQuickCookie, setUpdatingQuickCookie] = useState(false);

  const [announcementDraft, setAnnouncementDraft] = useState('');
  const [savingAnnouncement, setSavingAnnouncement] = useState(false);

  const [editingFeaturedId, setEditingFeaturedId] = useState<string | null>(null);
  const [featuredTitle, setFeaturedTitle] = useState('');
  const [featuredUrl, setFeaturedUrl] = useState('');
  const [featuredCpm, setFeaturedCpm] = useState('');
  const [featuredTag, setFeaturedTag] = useState('');
  const [savingFeatured, setSavingFeatured] = useState(false);

  // Live Feed & Showcase state
  const [showcaseUrl, setShowcaseUrl] = useState('');
  const [showcasePinToTop, setShowcasePinToTop] = useState(true);
  const [showcaseForceRefresh, setShowcaseForceRefresh] = useState(false);
  const [publishingShowcase, setPublishingShowcase] = useState(false);
  const [busyFeedId, setBusyFeedId] = useState<string | null>(null);

  // High-Intent Trial & Promo Manager state
  const [grantingTrialId, setGrantingTrialId] = useState<string | null>(null);
  const [promoCodeDraft, setPromoCodeDraft] = useState('');
  const [promoDiscountDraft, setPromoDiscountDraft] = useState('50');
  const [promoMaxUsesDraft, setPromoMaxUsesDraft] = useState('100');
  const [creatingPromo, setCreatingPromo] = useState(false);
  const [busyPromoCode, setBusyPromoCode] = useState<string | null>(null);

  // Live Support Chat Inbox & Support Ticket Queue state
  const [supportSubTab, setSupportSubTab] = useState<'tickets' | 'chat'>('tickets');
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [ticketStatusFilter, setTicketStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [activeActionTicketId, setActiveActionTicketId] = useState<string | null>(null);
  const [ticketReplyDraft, setTicketReplyDraft] = useState('');
  const [ticketCreditDeltaDraft, setTicketCreditDeltaDraft] = useState('');
  const [ticketCreditReasonDraft, setTicketCreditReasonDraft] = useState('');
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);

  const [supportThreads, setSupportThreads] = useState<SupportThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [threadReplyText, setThreadReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [updatingThreadId, setUpdatingThreadId] = useState<string | null>(null);
  const [supportSearch, setSupportSearch] = useState('');
  const [supportStatusFilter, setSupportStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');

  const liveSupportChatEndRef = useRef<HTMLDivElement>(null);

  // Consent-gated User Analytics state
  const [telemetrySummary, setTelemetrySummary] = useState<AdminTelemetrySummary | null>(null);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const [telemetryEventFilter, setTelemetryEventFilter] = useState<'all' | TelemetryEventName>('all');

  // Live System Health state
  const [systemHealth, setSystemHealth] = useState<AdminSystemHealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);

  // Studio Maintenance state
  const [maintenanceHeadlineDraft, setMaintenanceHeadlineDraft] = useState(
    'SLICE is calibrating studio engines'
  );
  const [maintenanceMessageDraft, setMaintenanceMessageDraft] = useState(
    'We are upgrading campaign scrapers and AI audit pipelines. All tracked clips and credits remain safe.'
  );
  const [maintenanceEtaDraft, setMaintenanceEtaDraft] = useState<string | null>(null);
  const [savingMaintenance, setSavingMaintenance] = useState(false);
  const [copiedNotifyEmails, setCopiedNotifyEmails] = useState(false);
  const [confirmClearNotifyEmails, setConfirmClearNotifyEmails] = useState(false);

  const isFullAdmin = Boolean(currentUser.is_admin);

  const fetchSupportThreads = useCallback(async () => {
    try {
      const res = await api.adminGetSupportThreads();
      if (Array.isArray(res?.threads)) {
        setSupportThreads(res.threads);
      }
    } catch {
      // background polling
    }
  }, []);

  const loadSystemHealth = useCallback(async () => {
    if (!isFullAdmin) return;
    setHealthLoading(true);
    setHealthError(null);
    try {
      const data = await api.adminGetHealth();
      setSystemHealth(data);
    } catch (err) {
      setHealthError(
        err instanceof Error ? err.message : 'Unable to check system health.'
      );
    } finally {
      setHealthLoading(false);
    }
  }, [isFullAdmin]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminOverview();
      setOverview(data);
      if (Array.isArray(data.supportThreads)) {
        setSupportThreads(data.supportThreads);
      }
      if (Array.isArray(data.supportTickets)) {
        setSupportTickets(data.supportTickets);
      }
      if (Array.isArray(data.creditLedger)) {
        setLedgerItems(data.creditLedger);
      }
      setApifyActorInput(data.systemStatus.apifyMp4ActorId || 'apify~social-media-video-downloader');
      setCooldownInput(String(data.systemStatus.researchCooldownSeconds ?? 15));
      setWhopMonthlyUrlInput(data.systemStatus.whopMonthlyCheckoutUrl || '');
      setWhopYearlyUrlInput(data.systemStatus.whopYearlyCheckoutUrl || '');
      setWhopAgencyUrlInput(data.systemStatus.whopAgencyCheckoutUrl || '');
      setAnnouncementDraft(data.announcement?.message || '');
      if (data.maintenanceConfig) {
        setMaintenanceHeadlineDraft(data.maintenanceConfig.headline);
        setMaintenanceMessageDraft(data.maintenanceConfig.message);
        setMaintenanceEtaDraft(data.maintenanceConfig.etaIso ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      const res = await api.adminGetLedger({
        type: ledgerTypeFilter,
        q: logSearch,
      });
      if (Array.isArray(res?.ledger)) {
        setLedgerItems(res.ledger);
      }
      if (res?.counts) {
        setLedgerCounts(res.counts);
      }
    } catch {
      // Fallback to overview.creditLedger
    } finally {
      setLedgerLoading(false);
    }
  }, [ledgerTypeFilter, logSearch]);

  const loadPayoutReviews = useCallback(async () => {
    if (!isFullAdmin) return;
    setPayoutReviewsLoading(true);
    try {
      const res = await api.adminGetPayoutReviews();
      if (Array.isArray(res?.reviews)) {
        setPayoutReviews(res.reviews);
      }
    } catch {
      // Ignore transient errors
    } finally {
      setPayoutReviewsLoading(false);
    }
  }, [isFullAdmin]);

  useEffect(() => {
    if (!open || activeTab !== 'logs' || logView !== 'ledger') return;
    void loadLedger();
  }, [open, activeTab, logView, loadLedger]);

  useEffect(() => {
    if (!open || !isFullAdmin) return;
    void loadPayoutReviews();
  }, [open, isFullAdmin, activeTab, logView, loadPayoutReviews]);

  async function handlePayoutReviewDecision(
    clipId: string,
    decision: 'approve' | 'reject'
  ) {
    setBusyPayoutClipId(clipId);
    try {
      const reason = (payoutRejectReasonByClip[clipId] || '').trim() || undefined;
      const res = await api.adminDecidePayoutReview(clipId, { decision, reason });
      setPayoutReviews((prev) => prev.filter((item) => item.clipId !== clipId));
      setPayoutRejectReasonByClip((prev) => {
        const next = { ...prev };
        delete next[clipId];
        return next;
      });
      if (res.user && res.user.id === currentUser.id) {
        onCurrentUserUpdated(res.user);
      }
      await Promise.all([loadOverview(), loadLedger()]);
      pushToast({
        kind: decision === 'approve' ? 'success' : 'info',
        title: decision === 'approve' ? 'Payout Receipt Approved' : 'Payout Receipt Rejected',
        detail:
          decision === 'approve'
            ? 'Verified payout marked Paid and Studio Credits granted to the user wallet.'
            : 'High-value receipt claim declined and logged to audit trail.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Payout Review Failed',
        detail: err instanceof Error ? err.message : 'Unable to process payout review.',
      });
    } finally {
      setBusyPayoutClipId(null);
    }
  }

  const loadTelemetry = useCallback(async () => {
    setTelemetryLoading(true);
    setTelemetryError(null);
    try {
      const data = await api.adminGetTelemetry();
      setTelemetrySummary(data);
    } catch (err) {
      setTelemetryError(
        err instanceof Error ? err.message : 'Failed to load user analytics.'
      );
    } finally {
      setTelemetryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || activeTab !== 'analytics') return;
    void loadTelemetry();
  }, [open, activeTab, loadTelemetry]);

  const filteredTelemetryEvents = useMemo(() => {
    const events = telemetrySummary?.recentEvents || [];
    if (telemetryEventFilter === 'all') return events.slice(0, 30);
    return events.filter((ev) => ev.eventName === telemetryEventFilter).slice(0, 30);
  }, [telemetrySummary, telemetryEventFilter]);

  useEffect(() => {
    if (!open) return;
    void fetchSupportThreads();
    const interval = window.setInterval(fetchSupportThreads, 4000);
    return () => window.clearInterval(interval);
  }, [open, fetchSupportThreads]);

  const unreadThreadsCount = useMemo(() => {
    return supportThreads.filter((t) => t.unreadByAdmin).length;
  }, [supportThreads]);

  const filteredSupportThreads = useMemo(() => {
    return supportThreads.filter((t) => {
      if (supportStatusFilter === 'open' && t.status !== 'open') return false;
      if (supportStatusFilter === 'resolved' && t.status !== 'resolved') return false;
      if (supportSearch.trim()) {
        const q = supportSearch.trim().toLowerCase();
        return (
          t.userEmail.toLowerCase().includes(q) ||
          (t.userName && t.userName.toLowerCase().includes(q)) ||
          t.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [supportThreads, supportStatusFilter, supportSearch]);

  const activeThread = useMemo(() => {
    if (activeThreadId) {
      const found = supportThreads.find((t) => t.id === activeThreadId);
      if (found) return found;
    }
    return filteredSupportThreads[0] || supportThreads[0] || null;
  }, [supportThreads, filteredSupportThreads, activeThreadId]);

  useEffect(() => {
    if (activeTab === 'support' && activeThread?.unreadByAdmin) {
      void api.adminUpdateSupportThreadStatus(activeThread.id, { markRead: true }).then((res) => {
        if (res?.threads) setSupportThreads(res.threads);
      });
    }
    liveSupportChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeTab, activeThread?.id, activeThread?.messages?.length]);

  async function handleAdminReply(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!activeThread || !threadReplyText.trim() || sendingReply) return;
    const clean = threadReplyText.trim();
    setSendingReply(true);
    try {
      const res = await api.adminReplySupportThread(activeThread.id, clean);
      if (res?.threads) setSupportThreads(res.threads);
      setThreadReplyText('');
      pushToast({
        kind: 'success',
        title: 'Reply Sent',
        detail: `Sent reply to ${activeThread.userEmail}`,
      });
      setTimeout(() => {
        liveSupportChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 50);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Reply Failed',
        detail: err instanceof Error ? err.message : 'Unable to send reply.',
      });
    } finally {
      setSendingReply(false);
    }
  }

  async function handleToggleThreadStatus(threadId: string, currentStatus: 'open' | 'resolved') {
    setUpdatingThreadId(threadId);
    try {
      const nextStatus = currentStatus === 'open' ? 'resolved' : 'open';
      const res = await api.adminUpdateSupportThreadStatus(threadId, { status: nextStatus });
      if (res?.threads) setSupportThreads(res.threads);
      pushToast({
        kind: 'info',
        title: nextStatus === 'resolved' ? 'Thread Resolved' : 'Thread Reopened',
        detail: `Status updated for support thread.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to update status.',
      });
    } finally {
      setUpdatingThreadId(null);
    }
  }

  async function handleTicketAction(
    ticketId: string,
    payload: {
      action: 'resolve' | 'reopen' | 'reply_and_adjust';
      replyText?: string;
      creditDelta?: number;
      creditReason?: string;
    }
  ) {
    setBusyTicketId(ticketId);
    try {
      const res = await api.adminActionSupportTicket(ticketId, payload);
      if (Array.isArray(res?.supportTickets)) {
        setSupportTickets(res.supportTickets);
      }
      if (Array.isArray(res?.threads)) {
        setSupportThreads(res.threads);
      }
      if (payload.action === 'reply_and_adjust') {
        setActiveActionTicketId(null);
        setTicketReplyDraft('');
        setTicketCreditDeltaDraft('');
        setTicketCreditReasonDraft('');
      }
      if (payload.creditDelta && payload.creditDelta !== 0) {
        void loadOverview();
        void loadLedger();
      }
      pushToast({
        kind: 'success',
        title:
          payload.action === 'resolve'
            ? 'Ticket Marked Resolved'
            : payload.action === 'reopen'
            ? 'Ticket Reopened'
            : 'Ticket Reply Applied',
        detail:
          payload.creditDelta && payload.creditDelta !== 0
            ? `Updated ticket and applied ${payload.creditDelta > 0 ? `+${payload.creditDelta}` : payload.creditDelta} Cr adjustment.`
            : 'Support ticket updated.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Ticket Action Failed',
        detail: err instanceof Error ? err.message : 'Unable to update support ticket.',
      });
    } finally {
      setBusyTicketId(null);
    }
  }

  async function handleDeleteThread(threadId: string) {
    if (!confirm('Are you sure you want to permanently delete this support thread?')) return;
    setUpdatingThreadId(threadId);
    try {
      const res = await api.adminDeleteSupportThread(threadId);
      if (res?.threads) {
        setSupportThreads(res.threads);
        if (activeThreadId === threadId) {
          setActiveThreadId(res.threads[0]?.id || null);
        }
      }
      pushToast({
        kind: 'info',
        title: 'Thread Deleted',
        detail: 'Support thread removed.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Delete Failed',
        detail: err instanceof Error ? err.message : 'Unable to delete thread.',
      });
    } finally {
      setUpdatingThreadId(null);
    }
  }

  useEffect(() => {
    if (open) {
      loadOverview();
      void loadSystemHealth();
    }
  }, [open, loadOverview, loadSystemHealth]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const filteredUsers = useMemo(() => {
    const list = overview?.users || [];
    const q = userSearch.trim().toLowerCase();
    return list.filter((u) => {
      if (userRoleFilter === 'admin' && !u.is_admin) return false;
      if (userRoleFilter === 'moderator' && (u.is_admin || !u.isModerator)) return false;
      if (userRoleFilter === 'creator' && (u.is_admin || u.isModerator)) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q)
      );
    });
  }, [overview?.users, userSearch, userRoleFilter]);

  const filteredCampaigns = useMemo(() => {
    const list = overview?.cachedCampaigns || [];
    const q = campaignSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.crCampaignId.toLowerCase().includes(q) ||
        c.mandatoryHashtags.some((t) => t.toLowerCase().includes(q))
    );
  }, [overview?.cachedCampaigns, campaignSearch]);

  const filteredActivities = useMemo(() => {
    const list = overview?.activities || [];
    const q = logSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.detail.toLowerCase().includes(q) ||
        a.type.toLowerCase().includes(q) ||
        (a.userEmail || '').toLowerCase().includes(q)
    );
  }, [overview?.activities, logSearch]);

  const openTicketsCount = useMemo(() => {
    return supportTickets.filter((t) => t.status === 'open').length;
  }, [supportTickets]);

  const filteredSupportTickets = useMemo(() => {
    const q = supportSearch.trim().toLowerCase();
    return supportTickets.filter((t) => {
      if (ticketStatusFilter === 'open' && t.status !== 'open') return false;
      if (ticketStatusFilter === 'resolved' && t.status !== 'resolved') return false;
      if (!q) return true;
      return (
        String(t.email || '').toLowerCase().includes(q) ||
        String(t.subject || '').toLowerCase().includes(q) ||
        String(t.category || '').toLowerCase().includes(q) ||
        String(t.campaignUrl || '').toLowerCase().includes(q) ||
        String(t.message || '').toLowerCase().includes(q)
      );
    });
  }, [supportTickets, ticketStatusFilter, supportSearch]);

  const filteredLedger = useMemo(() => {
    const baseList =
      ledgerItems.length > 0 ? ledgerItems : overview?.creditLedger || [];
    const q = logSearch.trim().toLowerCase();
    return baseList.filter((l) => {
      const typeStr = String(l.type || '');
      const reasonUpper = String(l.reason || '').toUpperCase();
      if (ledgerTypeFilter !== 'all') {
        if (
          ledgerTypeFilter === 'refund' &&
          typeStr !== 'CREDIT_REFUND' &&
          !reasonUpper.includes('CREDIT_REFUND')
        ) {
          return false;
        }
        if (
          ledgerTypeFilter === 'whop' &&
          typeStr !== 'WHOP_PRO_ACTIVATED' &&
          !reasonUpper.includes('WHOP')
        ) {
          return false;
        }
        if (
          ledgerTypeFilter === 'referral' &&
          typeStr !== 'REFERRAL_BONUS' &&
          !reasonUpper.includes('REFERRAL') &&
          !reasonUpper.includes('PARTNER')
        ) {
          return false;
        }
        if (
          ledgerTypeFilter === 'spend' &&
          typeStr !== 'CREDIT_DEDUCTION' &&
          !(l.delta < 0 && typeStr !== 'ADMIN_ADJUSTMENT')
        ) {
          return false;
        }
        if (
          ledgerTypeFilter === 'admin' &&
          (typeStr === 'CREDIT_REFUND' ||
            typeStr === 'WHOP_PRO_ACTIVATED' ||
            typeStr === 'REFERRAL_BONUS' ||
            typeStr === 'CREDIT_DEDUCTION' ||
            reasonUpper.includes('CREDIT_REFUND') ||
            reasonUpper.includes('WHOP') ||
            reasonUpper.includes('REFERRAL'))
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        l.reason.toLowerCase().includes(q) ||
        typeStr.toLowerCase().includes(q) ||
        (l.userEmail || '').toLowerCase().includes(q) ||
        (l.userName || '').toLowerCase().includes(q)
      );
    });
  }, [ledgerItems, overview?.creditLedger, logSearch, ledgerTypeFilter]);

  if (!open) return null;

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    try {
      const credits = Number(newUserCredits);
      await api.adminCreateUser({
        name: newUserName,
        email: newUserEmail,
        password: newUserPassword,
        credits: Number.isFinite(credits) ? credits : 10,
        role: newUserRole,
      });
      pushToast({
        kind: 'success',
        title: 'User Created',
        detail: `${newUserEmail} added with ${credits} credits.`,
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      setNewUserCredits('25');
      setNewUserRole('creator');
      setShowCreateUser(false);
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Create User Failed',
        detail: err instanceof Error ? err.message : 'Unable to create user.',
      });
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleAdjustCredits(userId: string, explicitDelta?: number) {
    const draft = creditDrafts[userId] || { delta: '25', note: '' };
    const delta = explicitDelta ?? Number(draft.delta);
    if (!Number.isInteger(delta) || delta === 0) {
      pushToast({
        kind: 'error',
        title: 'Invalid Credit Amount',
        detail: 'Enter a non-zero integer adjustment.',
      });
      return;
    }
    setBusyUserId(userId);
    try {
      const res = await api.adminAdjustCredits(userId, delta, draft.note || undefined);
      if (res.user.id === currentUser.id) {
        onCurrentUserUpdated(res.user);
      }
      pushToast({
        kind: 'success',
        title: 'Credits Updated',
        detail: `${res.user.email} balance: ${res.user.credits} credits.`,
      });
      setCreditDrafts((prev) => ({ ...prev, [userId]: { delta: '25', note: '' } }));
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Credit Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to adjust credits.',
      });
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleRoleChange(userId: string, role: 'admin' | 'moderator' | 'creator') {
    setBusyUserId(userId);
    try {
      const res = await api.adminUpdateRole(userId, {
        is_admin: role === 'admin',
        isModerator: role === 'moderator',
      });
      if (res.user.id === currentUser.id) {
        onCurrentUserUpdated(res.user);
      }
      pushToast({
        kind: 'success',
        title: 'Role Updated',
        detail: `${res.user.email} set to ${role}.`,
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Role Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to change role.',
      });
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleResetPassword(userId: string) {
    if (passwordDraftValue.length < 6) {
      pushToast({
        kind: 'error',
        title: 'Password Too Short',
        detail: 'Password must be at least 6 characters.',
      });
      return;
    }
    setBusyUserId(userId);
    try {
      await api.adminResetUserPassword(userId, passwordDraftValue);
      pushToast({
        kind: 'success',
        title: 'Password Reset',
        detail: 'Account password updated securely.',
      });
      setPasswordDraftUserId(null);
      setPasswordDraftValue('');
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Password Reset Failed',
        detail: err instanceof Error ? err.message : 'Unable to reset password.',
      });
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleDeleteUser(userId: string) {
    setBusyUserId(userId);
    try {
      await api.adminDeleteUser(userId);
      setConfirmDeleteUserId(null);
      pushToast({
        kind: 'info',
        title: 'User Deleted',
        detail: 'User and workspace records removed.',
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Delete Failed',
        detail: err instanceof Error ? err.message : 'Unable to delete user.',
      });
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleAddBot(e: React.FormEvent) {
    e.preventDefault();
    if (!botRawCookies.trim()) return;
    setAddingBot(true);
    try {
      const res = await api.adminAddBot(botLabel.trim(), botRawCookies);
      pushToast({
        kind: 'success',
        title: 'Bot Session Saved',
        detail: res.message,
      });
      setBotLabel('');
      setBotRawCookies('');
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Bot Cookie Error',
        detail: err instanceof Error ? err.message : 'Failed to verify bot cookie.',
      });
    } finally {
      setAddingBot(false);
    }
  }

  async function handleHealthCheckBots() {
    setCheckingBots(true);
    try {
      const res = await api.adminHealthCheckBots();
      pushToast({
        kind: 'success',
        title: 'Bot Health Check Complete',
        detail: `Verified ${res.checkedCount} bot session(s).`,
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Health Check Failed',
        detail: err instanceof Error ? err.message : 'Failed to verify bots.',
      });
    } finally {
      setCheckingBots(false);
    }
  }

  async function handleDeleteBot(id: string) {
    try {
      await api.adminDeleteBot(id);
      pushToast({ kind: 'info', title: 'Bot Removed', detail: 'Session removed from pool.' });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Remove Bot Failed',
        detail: err instanceof Error ? err.message : 'Unable to remove bot.',
      });
    }
  }

  async function handleToggleAutoJoin() {
    if (!overview) return;
    setTogglingAutoJoin(true);
    try {
      const res = await api.adminToggleAutoJoin(!overview.systemStatus.auto_join_enabled);
      pushToast({
        kind: 'info',
        title: 'Auto-Join Updated',
        detail: res.auto_join_enabled ? 'Background auto-join enabled.' : 'Auto-join paused.',
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Toggle Failed',
        detail: err instanceof Error ? err.message : 'Unable to update auto-join.',
      });
    } finally {
      setTogglingAutoJoin(false);
    }
  }

  async function handleSaveIntegrations(e: React.FormEvent) {
    e.preventDefault();
    setSavingIntegrations(true);
    try {
      const cooldown = Number(cooldownInput);
      await api.adminSaveIntegrations({
        youtubeApiKey: ytKeyInput.trim() || undefined,
        apifyApiToken: apifyTokenInput.trim() || undefined,
        geminiApiKey: geminiKeyInput.trim() || undefined,
        apifyMp4ActorId: apifyActorInput.trim() || undefined,
        researchCooldownSeconds: Number.isFinite(cooldown) ? cooldown : undefined,
        whopMonthlyCheckoutUrl: whopMonthlyUrlInput.trim(),
        whopYearlyCheckoutUrl: whopYearlyUrlInput.trim(),
        whopAgencyCheckoutUrl: whopAgencyUrlInput.trim(),
        whopWebhookSecret: whopWebhookSecretInput.trim() || undefined,
      });
      setYtKeyInput('');
      setApifyTokenInput('');
      setGeminiKeyInput('');
      setWhopWebhookSecretInput('');
      pushToast({
        kind: 'success',
        title: 'System Config Saved',
        detail: 'Encrypted integration keys, Whop billing URLs, and cooldown updated.',
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Save Failed',
        detail: err instanceof Error ? err.message : 'Unable to update system config.',
      });
    } finally {
      setSavingIntegrations(false);
    }
  }

  async function handleClearIntegrationKey(provider: 'youtube' | 'apify' | 'gemini' | 'whop') {
    try {
      await api.adminClearIntegrationKey(provider);
      pushToast({
        kind: 'info',
        title: 'Key Cleared',
        detail: `Removed stored ${provider.toUpperCase()} vault key.`,
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Clear Failed',
        detail: err instanceof Error ? err.message : 'Unable to clear key.',
      });
    }
  }

  async function handleClearCache(scope: 'videos_only' | 'all') {
    setClearingCache(true);
    try {
      const res = await api.adminClearCache(scope);
      setConfirmPurgeAllCache(false);
      pushToast({
        kind: 'success',
        title: scope === 'all' ? 'All Cache Purged' : 'Video Cache Expired',
        detail: `Cleared ${res.clearedVideoBuckets} video buckets (${res.clearedCampaigns} campaigns).`,
      });
      await loadOverview();
      onCampaignsMutated?.();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Cache Clear Failed',
        detail: err instanceof Error ? err.message : 'Unable to clear cache.',
      });
    } finally {
      setClearingCache(false);
    }
  }

  function startEditCampaign(c: RadarCampaign) {
    setEditingCampaign(c);
    setOverrideNote(c.adminPinnedNote || '');
    setOverrideHashtags((c.adminOverrideHashtags || c.mandatoryHashtags || []).join(', '));
    setOverrideBudgetStatus(c.adminBudgetStatus || '');
    setOverrideBudget(String(c.budgetRemaining ?? ''));
    setOverrideBudgetPct(String(c.budgetRemainingPercent ?? ''));
    setOverrideCpm(String(c.cpmRate ?? ''));
    setOverrideMaxPayout(String(c.maxPayoutPerClip ?? ''));
  }

  async function handleSaveCampaignOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!editingCampaign) return;
    setSavingCampaign(true);
    try {
      await api.adminOverrideCampaign(editingCampaign.id, {
        adminPinnedNote: overrideNote,
        adminOverrideHashtags: overrideHashtags,
        adminBudgetStatus: overrideBudgetStatus,
        budgetRemaining: overrideBudget ? Number(overrideBudget) : undefined,
        budgetRemainingPercent: overrideBudgetPct ? Number(overrideBudgetPct) : undefined,
        cpmRate: overrideCpm ? Number(overrideCpm) : undefined,
        maxPayoutPerClip: overrideMaxPayout ? Number(overrideMaxPayout) : undefined,
      });
      pushToast({
        kind: 'success',
        title: 'Campaign Override Saved',
        detail: `Updated rules & payout metadata for ${editingCampaign.title}.`,
      });
      setEditingCampaign(null);
      await loadOverview();
      onCampaignsMutated?.();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Override Failed',
        detail: err instanceof Error ? err.message : 'Unable to update campaign.',
      });
    } finally {
      setSavingCampaign(false);
    }
  }

  async function handleDeleteCampaign(campaignId: string) {
    try {
      const res = await api.adminDeleteCampaign(campaignId);
      setConfirmDeleteCampaignId(null);
      if (editingCampaign?.id === campaignId) setEditingCampaign(null);
      pushToast({
        kind: 'info',
        title: 'Campaign Purged',
        detail: `Removed ${res.deletedCount} cached record(s).`,
      });
      await loadOverview();
      onCampaignsMutated?.();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Purge Failed',
        detail: err instanceof Error ? err.message : 'Unable to purge campaign.',
      });
    }
  }

  function handleExportAuditJson() {
    if (!overview) return;
    const blob = new Blob([JSON.stringify(overview, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clipfy-admin-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleManageUser(
    userId: string,
    payload: { planTier?: PlanTier; suspended?: boolean; resetUsage?: boolean }
  ) {
    setBusyUserId(userId);
    try {
      const res = await api.adminManageUser(userId, payload);
      if (res.user.id === currentUser.id) {
        onCurrentUserUpdated(res.user);
      }
      const tierLabel =
        res.user.planTier === 'agency'
          ? 'Agency (5 Seats)'
          : res.user.planTier === 'pro'
          ? 'Pro'
          : 'Free';
      pushToast({
        kind: 'success',
        title: 'Account Updated',
        detail: `${res.user.email} updated (${tierLabel}${res.user.suspended ? ', Suspended' : ''}).`,
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'User Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to update user account.',
      });
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleTestCookieHealth() {
    setTestingCookieHealth(true);
    try {
      const res = await api.adminTestCookieHealth();
      setCookieHealth(res.cookieHealth);
      pushToast({
        kind: res.cookieHealth.status === 'healthy' ? 'success' : 'info',
        title: 'Session Diagnostic Complete',
        detail: res.cookieHealth.message,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Diagnostic Failed',
        detail: err instanceof Error ? err.message : 'Unable to test ContentRewards cookie.',
      });
    } finally {
      setTestingCookieHealth(false);
    }
  }

  async function handleUpdateQuickCookie(e: React.FormEvent) {
    e.preventDefault();
    if (!quickCookieInput.trim()) return;
    setUpdatingQuickCookie(true);
    try {
      const res = await api.adminUpdateCookieHealth(quickCookieInput.trim());
      setCookieHealth(res.cookieHealth);
      setQuickCookieInput('');
      pushToast({
        kind: res.cookieHealth.status === 'healthy' ? 'success' : 'info',
        title: 'Session Cookie Updated',
        detail: res.message,
      });
      await loadOverview();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Cookie Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to save session cookie.',
      });
    } finally {
      setUpdatingQuickCookie(false);
    }
  }

  async function handleSaveAnnouncement(messageText: string) {
    setSavingAnnouncement(true);
    try {
      await api.adminSaveAnnouncement(messageText);
      setAnnouncementDraft(messageText);
      pushToast({
        kind: 'success',
        title: messageText.trim() ? 'Announcement Published' : 'Announcement Cleared',
        detail: messageText.trim()
          ? 'Live banner is now visible to all clippers.'
          : 'Global announcement banner removed.',
      });
      await loadOverview();
      onCampaignsMutated?.();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Announcement Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to update announcement banner.',
      });
    } finally {
      setSavingAnnouncement(false);
    }
  }

  function startEditFeatured(item: FeaturedCampaignItem) {
    setEditingFeaturedId(item.id);
    setFeaturedTitle(item.title);
    setFeaturedUrl(item.url);
    setFeaturedCpm(item.cpmBadge || '');
    setFeaturedTag(item.tag || '');
  }

  function resetFeaturedForm() {
    setEditingFeaturedId(null);
    setFeaturedTitle('');
    setFeaturedUrl('');
    setFeaturedCpm('');
    setFeaturedTag('');
  }

  async function handleSaveFeaturedCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!featuredTitle.trim() || !featuredUrl.trim()) return;
    setSavingFeatured(true);
    try {
      if (editingFeaturedId) {
        await api.adminUpdateFeaturedCampaign(editingFeaturedId, {
          title: featuredTitle.trim(),
          url: featuredUrl.trim(),
          cpmBadge: featuredCpm.trim(),
          tag: featuredTag.trim(),
        });
      } else {
        await api.adminCreateFeaturedCampaign({
          title: featuredTitle.trim(),
          url: featuredUrl.trim(),
          cpmBadge: featuredCpm.trim(),
          tag: featuredTag.trim(),
        });
      }
      resetFeaturedForm();
      pushToast({
        kind: 'success',
        title: editingFeaturedId ? 'Featured Campaign Updated' : 'Featured Campaign Added',
        detail: 'Workspace Hot Campaigns strip updated.',
      });
      await loadOverview();
      onCampaignsMutated?.();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Save Featured Failed',
        detail: err instanceof Error ? err.message : 'Unable to save featured campaign.',
      });
    } finally {
      setSavingFeatured(false);
    }
  }

  async function handleDeleteFeatured(id: string) {
    try {
      await api.adminDeleteFeaturedCampaign(id);
      if (editingFeaturedId === id) resetFeaturedForm();
      pushToast({
        kind: 'info',
        title: 'Featured Campaign Removed',
        detail: 'Removed from workspace Hot Campaigns strip.',
      });
      await loadOverview();
      onCampaignsMutated?.();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Remove Failed',
        detail: err instanceof Error ? err.message : 'Unable to remove featured campaign.',
      });
    }
  }

  async function handlePublishShowcase(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = showcaseUrl.trim();
    if (!trimmed) return;
    setPublishingShowcase(true);
    try {
      const res = await api.adminShowcaseAnalyze({
        url: trimmed,
        pinToTop: showcasePinToTop,
        forceRefresh: showcaseForceRefresh,
      });
      setShowcaseUrl('');
      setOverview((prev) =>
        prev ? { ...prev, publicAuditFeed: res.feed } : prev
      );
      pushToast({
        kind: 'success',
        title: 'Published to Landing Feed',
        detail: `${res.campaign.title} (${res.cached ? '6h cache hit' : 'live audit'}) is live.`,
      });
      await loadOverview();
      onCampaignsMutated?.();
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Showcase Publish Failed',
        detail: err instanceof Error ? err.message : 'Unable to analyze showcase campaign.',
      });
    } finally {
      setPublishingShowcase(false);
    }
  }

  async function handleToggleFeedItem(
    item: AdminAuditFeedItem,
    patch: { hidden?: boolean; isFeatured?: boolean }
  ) {
    setBusyFeedId(item.id);
    try {
      const res = await api.adminUpdateAuditFeedItem(item.id, patch);
      setOverview((prev) =>
        prev ? { ...prev, publicAuditFeed: res.feed } : prev
      );
      pushToast({
        kind: 'info',
        title: 'Live Feed Updated',
        detail: `${item.campaignTitle} updated.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to update feed item.',
      });
    } finally {
      setBusyFeedId(null);
    }
  }

  async function handleDeleteFeedItem(item: AdminAuditFeedItem) {
    setBusyFeedId(item.id);
    try {
      const res = await api.adminDeleteAuditFeedItem(item.id);
      setOverview((prev) =>
        prev ? { ...prev, publicAuditFeed: res.feed } : prev
      );
      pushToast({
        kind: 'info',
        title: 'Removed From Live Feed',
        detail: `${item.campaignTitle} removed from landing feed.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Delete Failed',
        detail: err instanceof Error ? err.message : 'Unable to delete feed item.',
      });
    } finally {
      setBusyFeedId(null);
    }
  }

  async function handleGrantTrial(userId: string, email: string) {
    setGrantingTrialId(userId);
    try {
      const res = await api.adminGrantTrial(userId);
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              highIntentFreeUsers: res.highIntentFreeUsers,
              users: prev.users.map((u) =>
                u.id === userId ? { ...u, ...res.user } : u
              ),
            }
          : prev
      );
      pushToast({
        kind: 'success',
        title: '7-Day Pro Trial Granted',
        detail: `${email} now has 7-day Pro access and was notified.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Trial Grant Failed',
        detail: err instanceof Error ? err.message : 'Unable to grant Pro trial.',
      });
    } finally {
      setGrantingTrialId(null);
    }
  }

  async function handleCreatePromo(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = promoCodeDraft.trim().toUpperCase();
    if (!cleaned) return;
    setCreatingPromo(true);
    try {
      const res = await api.adminCreatePromo({
        code: cleaned,
        discountPercent: Math.max(1, Math.min(100, Math.round(Number(promoDiscountDraft) || 50))),
        maxUses: Math.max(1, Math.round(Number(promoMaxUsesDraft) || 100)),
      });
      setPromoCodeDraft('');
      setOverview((prev) =>
        prev ? { ...prev, promoCodes: res.promoCodes } : prev
      );
      pushToast({
        kind: 'success',
        title: `Created Promo ${res.promoCode.code}`,
        detail: `${res.promoCode.discountPercent}% off · ${res.promoCode.maxUses} max uses.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Create Promo Failed',
        detail: err instanceof Error ? err.message : 'Unable to create promo code.',
      });
    } finally {
      setCreatingPromo(false);
    }
  }

  async function handleTogglePromo(promo: PromoCode) {
    setBusyPromoCode(promo.code);
    try {
      const res = await api.adminTogglePromo(promo.code, { active: !promo.active });
      setOverview((prev) =>
        prev ? { ...prev, promoCodes: res.promoCodes } : prev
      );
      pushToast({
        kind: 'info',
        title: `${res.promoCode.code} ${res.promoCode.active ? 'Activated' : 'Paused'}`,
        detail: `${res.promoCode.usedCount}/${res.promoCode.maxUses} redemptions used.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Update Failed',
        detail: err instanceof Error ? err.message : 'Unable to update promo code.',
      });
    } finally {
      setBusyPromoCode(null);
    }
  }

  async function handleDeletePromo(code: string) {
    setBusyPromoCode(code);
    try {
      const res = await api.adminDeletePromo(code);
      setOverview((prev) =>
        prev ? { ...prev, promoCodes: res.promoCodes } : prev
      );
      pushToast({
        kind: 'info',
        title: `Deleted Promo ${code}`,
        detail: 'Promo code removed from checkout validation.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Delete Failed',
        detail: err instanceof Error ? err.message : 'Unable to delete promo code.',
      });
    } finally {
      setBusyPromoCode(null);
    }
  }

  async function handleSaveMaintenance(payload: {
    mode?: MaintenanceMode;
    headline?: string;
    message?: string;
    etaIso?: string | null;
    clearNotifyEmails?: boolean;
  }) {
    if (!isFullAdmin) return;
    setSavingMaintenance(true);
    try {
      const res = await api.adminUpdateMaintenance(payload);
      const nextConfig = res.maintenanceConfig;
      setOverview((prev) =>
        prev ? { ...prev, maintenanceConfig: nextConfig } : prev
      );
      setMaintenanceHeadlineDraft(nextConfig.headline);
      setMaintenanceMessageDraft(nextConfig.message);
      setMaintenanceEtaDraft(nextConfig.etaIso ?? null);
      setConfirmClearNotifyEmails(false);
      onMaintenanceUpdated?.(nextConfig);

      const modeLabel =
        nextConfig.mode === 'full'
          ? 'Full Studio Lock'
          : nextConfig.mode === 'banner'
          ? 'Soft Banner'
          : 'Live (Off)';

      pushToast({
        kind: nextConfig.mode === 'full' ? 'info' : 'success',
        title: payload.clearNotifyEmails
          ? 'Waitlist Cleared'
          : `Studio Mode: ${modeLabel}`,
        detail: payload.clearNotifyEmails
          ? 'Notification email queue cleared.'
          : nextConfig.etaIso
          ? `ETA set to ${formatDateTime(nextConfig.etaIso)}.`
          : 'Maintenance settings persisted.',
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Maintenance Update Failed',
        detail:
          err instanceof Error
            ? err.message
            : 'Unable to update studio maintenance state.',
      });
    } finally {
      setSavingMaintenance(false);
    }
  }

  async function handleCopyNotifyEmails() {
    const entries = overview?.maintenanceConfig?.notifyEmails || [];
    if (entries.length === 0) return;
    const text = entries.map((e) => e.email).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNotifyEmails(true);
      window.setTimeout(() => setCopiedNotifyEmails(false), 2000);
      pushToast({
        kind: 'success',
        title: 'Emails Copied',
        detail: `${entries.length} visitor email${entries.length === 1 ? '' : 's'} copied to clipboard.`,
      });
    } catch {
      pushToast({
        kind: 'error',
        title: 'Copy Failed',
        detail: 'Clipboard permission was denied.',
      });
    }
  }

  const navItems: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'analytics', label: 'User Analytics', icon: BarChart3 },
    { id: 'users', label: 'Users & Credits', icon: Users },
    { id: 'bots', label: 'Bot Pool & Cookies', icon: Bot },
    { id: 'integrations', label: 'API Keys & Cache', icon: KeyRound },
    { id: 'campaigns', label: 'Campaigns', icon: SlidersHorizontal },
    { id: 'showcase', label: 'Live Feed & Showcase', icon: Radio },
    { id: 'support', label: 'Live Support', icon: LifeBuoy },
    ...(isFullAdmin
      ? [{ id: 'maintenance' as const, label: 'Maintenance', icon: Wrench }]
      : []),
    { id: 'logs', label: 'Audit & Ledger', icon: Activity },
  ];

  const currentMaintenanceMode: MaintenanceMode =
    overview?.maintenanceConfig?.mode || 'off';

  const activeBotsCount = (overview?.botPool || []).filter((b) => b.status === 'active').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-console-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full sm:h-[90vh] sm:max-w-7xl bg-[#09090B] border border-white/[0.08] sm:rounded-xl flex flex-col overflow-hidden shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_28px_90px_rgba(0,0,0,0.92)] animate-studio-modal"
      >
        {/* Top Bar */}
        <header className="h-14 px-4 sm:px-6 border-b border-zinc-800/80 bg-[#111113] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-zinc-900 border border-white/[0.08] flex items-center justify-center text-indigo-400 shrink-0">
              <Shield className="w-4 h-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <h2
                id="admin-console-title"
                className="text-sm sm:text-base font-semibold tracking-tight text-zinc-100 truncate"
              >
                Clipfy Admin Console
              </h2>
              <p className="text-[11px] text-zinc-500 truncate">
                {currentUser.email} · {isFullAdmin ? 'Full Admin' : 'Moderator'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportAuditJson}
              disabled={!overview}
              className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 disabled:opacity-40 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
              Export Audit
            </button>
            <button
              type="button"
              onClick={() => {
                void loadOverview();
                void loadSystemHealth();
                if (activeTab === 'analytics') void loadTelemetry();
              }}
              disabled={loading || telemetryLoading || healthLoading}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 disabled:opacity-40 cursor-pointer transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-emerald-400 ${loading || telemetryLoading || healthLoading ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Panel"
              className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Navigation Sidebar / Mobile Bar */}
          <nav
            aria-label="Admin Console Sections"
            className="w-full md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-zinc-800/80 bg-[#111113] p-2.5 md:p-3 flex md:flex-col gap-1 overflow-x-auto"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 h-9 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-zinc-800/90 text-zinc-100 border border-white/[0.08] shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 border border-transparent'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-400' : 'text-zinc-500'}`}
                  />
                  <span>{item.label}</span>
                  {item.id === 'support' && (unreadThreadsCount > 0 || openTicketsCount > 0) && (
                    <span className="ml-auto px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-mono-num font-semibold">
                      {unreadThreadsCount + openTicketsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Main Tab Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            {isFullAdmin && (
              <section
                aria-label="Live System Health Check"
                className="rounded-xl bg-[#111113] border border-zinc-800 p-3.5 sm:p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Server className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={1.75} />
                    <span className="text-xs font-semibold text-zinc-100 tracking-tight">
                      System Health
                    </span>
                    {systemHealth && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                          systemHealth.allConnected
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                            : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                        }`}
                      >
                        {systemHealth.allConnected ? 'All Systems Connected' : 'Action Needed'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                    {overview?.maintenanceConfig && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('maintenance')}
                        className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          currentMaintenanceMode === 'full'
                            ? 'bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20'
                            : currentMaintenanceMode === 'banner'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                            : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        <Wrench className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                        <span>
                          {currentMaintenanceMode === 'full'
                            ? 'Full Studio Lock'
                            : currentMaintenanceMode === 'banner'
                            ? 'Soft Banner Active'
                            : 'Studio Live'}
                        </span>
                      </button>
                    )}
                    {systemHealth && (
                      <span className="font-mono-num">
                        {formatNumber(systemHealth.cacheHitsSaved)} cache hits saved
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void loadSystemHealth()}
                      disabled={healthLoading}
                      className="h-7 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3 h-3 text-emerald-400 ${healthLoading ? 'animate-spin' : ''}`}
                        strokeWidth={1.75}
                      />
                      <span>Re-check</span>
                    </button>
                  </div>
                </div>

                {healthError ? (
                  <div className="text-xs text-rose-400">{healthError}</div>
                ) : !systemHealth && healthLoading ? (
                  <div className="flex items-center gap-2 text-xs text-zinc-400 py-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" strokeWidth={1.75} />
                    <span>Verifying Supabase, Gemini, YouTube, Apify, and Whop endpoints...</span>
                  </div>
                ) : systemHealth ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    {systemHealth.checks.map((item) => {
                      const isOk = item.status === 'connected';
                      return (
                        <div
                          key={item.id}
                          className="rounded-lg bg-[#09090B] border border-zinc-800/90 px-3 py-2.5 space-y-1 min-w-0"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-medium text-zinc-200 truncate">
                              {item.label}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 border ${
                                isOk
                                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                                  : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                              }`}
                            >
                              {isOk ? (
                                <CheckCircle2 className="w-2.5 h-2.5" strokeWidth={2} />
                              ) : (
                                <AlertTriangle className="w-2.5 h-2.5" strokeWidth={2} />
                              )}
                              <span>{isOk ? 'Connected' : 'Missing'}</span>
                            </span>
                          </div>
                          <div className="text-[10px] text-zinc-500 truncate" title={item.detail}>
                            {item.detail}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            )}

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-400 flex items-center justify-between gap-3"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={loadOverview}
                  className="underline font-medium cursor-pointer hover:text-rose-300"
                >
                  Retry
                </button>
              </div>
            )}

            {loading && !overview ? (
              <div className="py-20 flex items-center justify-center gap-2 text-sm text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" strokeWidth={1.75} />
                <span>Loading system telemetry...</span>
              </div>
            ) : overview ? (
              <>
                {/* OVERVIEW TAB */}
                {activeTab === 'overview' && (
                  <div className="space-y-5 animate-studio-enter">
                    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                      <div className="p-4 rounded-xl studio-card space-y-1.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                          Registered Users
                        </div>
                        <div className="text-2xl font-semibold tracking-tight font-mono-num text-zinc-100">
                          {formatNumber(overview.users.length)}
                        </div>
                        <div className="text-xs text-zinc-500 font-mono-num">
                          {overview.users.filter((u) => u.is_admin).length} admins
                        </div>
                      </div>

                      <div className="p-4 rounded-xl studio-card space-y-1.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                          <Crown className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                          Paid Subscribers
                        </div>
                        <div className="text-2xl font-semibold tracking-tight font-mono-num text-emerald-400">
                          {formatNumber(
                            overview.users.filter(
                              (u) =>
                                (u.ownPlanTier || u.planTier) === 'pro' ||
                                (u.ownPlanTier || u.planTier) === 'agency'
                            ).length
                          )}
                        </div>
                        <div className="text-xs text-emerald-400/90 font-mono-num">
                          Est. MRR: $
                          {overview.users.reduce((sum, u) => {
                            const own = u.ownPlanTier || u.planTier;
                            return sum + (own === 'agency' ? 29 : own === 'pro' ? 9 : 0);
                          }, 0)}
                          /mo
                        </div>
                      </div>

                      <div className="p-4 rounded-xl studio-card space-y-1.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                          <Package className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                          Cached Campaigns
                        </div>
                        <div className="text-2xl font-semibold tracking-tight font-mono-num text-zinc-100">
                          {formatNumber(overview.cachedCampaigns.length)}
                        </div>
                        <div className="text-xs text-zinc-500 font-mono-num">
                          {formatNumber(overview.systemStatus.topVideoCacheBuckets)} video buckets
                        </div>
                      </div>

                      <div className="p-4 rounded-xl studio-card space-y-1.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                          <Bot className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                          Bot Pool Health
                        </div>
                        <div className="text-2xl font-semibold tracking-tight font-mono-num text-zinc-100">
                          {activeBotsCount}/{overview.botPool.length}
                        </div>
                        <div
                          className={`text-xs font-medium inline-flex items-center gap-1.5 ${
                            overview.systemStatus.botStatus === 'active' ||
                            overview.systemStatus.hasEnvContentRewardsCookie
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }`}
                        >
                          <span
                            className={`inline-block w-1.5 h-1.5 rounded-full ${
                              overview.systemStatus.botStatus === 'active' ||
                              overview.systemStatus.hasEnvContentRewardsCookie
                                ? 'bg-emerald-400'
                                : 'bg-amber-400'
                            }`}
                          />
                          {overview.systemStatus.hasEnvContentRewardsCookie
                            ? 'Env Cookie + Pool Active'
                            : overview.systemStatus.botStatus === 'active'
                            ? 'Pool Ready'
                            : 'Needs Cookie'}
                        </div>
                      </div>

                      <div className="p-4 rounded-xl studio-card space-y-1.5">
                        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                          API Calls Saved (6h)
                        </div>
                        <div className="text-2xl font-semibold tracking-tight font-mono-num text-indigo-400">
                          {formatNumber(
                            overview.systemStatus.cacheHitsSaved ??
                              overview.systemStatus.telemetry.cacheHits
                          )}
                        </div>
                        <div className="text-xs text-zinc-500 font-mono-num">
                          {formatNumber(overview.systemStatus.telemetry.geminiCalls)} Gemini ·{' '}
                          {formatNumber(overview.totalRemixJobs)} jobs
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {/* System Health & Storage */}
                      <section className="rounded-xl studio-card p-5 space-y-4">
                        <div className="flex items-center justify-between">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                            <Database className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                            Infrastructure &amp; Keys
                          </h3>
                          <span className="px-2 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono-num text-zinc-400">
                            Uptime {formatUptime(overview.systemStatus.uptimeSeconds)}
                          </span>
                        </div>

                        <dl className="divide-y divide-zinc-800/70 text-xs">
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-zinc-400">Database Engine</dt>
                            <dd className="font-code text-[11px] font-medium text-zinc-100">
                              {overview.systemStatus.storageMode === 'supabase'
                                ? 'Supabase Postgres (clipfy_state)'
                                : 'Local JSON (/data/clipfy-db.json)'}
                            </dd>
                          </div>
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-zinc-400">YouTube Data API</dt>
                            <dd
                              className={`font-code text-[11px] font-medium ${
                                overview.systemStatus.hasYoutubeKey
                                  ? 'text-emerald-400'
                                  : 'text-zinc-500'
                              }`}
                            >
                              {overview.systemStatus.hasYoutubeKey
                                ? overview.systemStatus.youtubeKeyMasked || 'Configured'
                                : 'Not Set'}
                            </dd>
                          </div>
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-zinc-400">Apify Token (TikTok/Reels)</dt>
                            <dd
                              className={`font-code text-[11px] font-medium ${
                                overview.systemStatus.hasApifyToken
                                  ? 'text-emerald-400'
                                  : 'text-zinc-500'
                              }`}
                            >
                              {overview.systemStatus.hasApifyToken
                                ? overview.systemStatus.apifyTokenMasked || 'Configured'
                                : 'Web Fallback Only'}
                            </dd>
                          </div>
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-zinc-400">Gemini AI (gemini-3.5-flash-lite)</dt>
                            <dd
                              className={`font-code text-[11px] font-medium ${
                                overview.systemStatus.hasGeminiKey
                                  ? 'text-emerald-400'
                                  : 'text-zinc-500'
                              }`}
                            >
                              {overview.systemStatus.hasGeminiKey
                                ? overview.systemStatus.geminiKeyMasked || 'Configured'
                                : 'Not Set'}
                            </dd>
                          </div>
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-zinc-400">Research Cooldown</dt>
                            <dd className="font-mono-num font-medium text-zinc-100">
                              {overview.systemStatus.researchCooldownSeconds}s
                            </dd>
                          </div>
                        </dl>
                      </section>

                      {/* Quick Maintenance Actions */}
                      <section className="rounded-xl studio-card p-5 space-y-4">
                        <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                          <Zap className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                          Quick Operations
                        </h3>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Run session verification, refresh cached discovery buckets, or jump directly to user and campaign moderation.
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={handleHealthCheckBots}
                            disabled={checkingBots || !isFullAdmin}
                            className="h-10 px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer transition-colors"
                          >
                            {checkingBots ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <Bot className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                            )}
                            Verify All Bot Cookies
                          </button>

                          <button
                            type="button"
                            onClick={() => handleClearCache('videos_only')}
                            disabled={clearingCache || !isFullAdmin}
                            className="h-10 px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer transition-colors"
                          >
                            {clearingCache ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.75} />
                            )}
                            Expire Video Cache
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('users');
                              setShowCreateUser(true);
                            }}
                            disabled={!isFullAdmin}
                            className="h-10 px-3.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-medium shadow-sm flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                            Create User Account
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveTab('campaigns')}
                            className="h-10 px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 flex items-center justify-center gap-2 cursor-pointer transition-colors"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                            Inspect Campaigns ({overview.cachedCampaigns.length})
                          </button>
                        </div>

                        {overview.systemStatus.trackedClipsSummary && (
                          <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between text-xs text-zinc-400">
                            <span>Tracked Clips Across Creators</span>
                            <span className="font-mono-num font-medium text-zinc-100">
                              {overview.systemStatus.trackedClipsSummary.totalClips} clips ·{' '}
                              {formatNumber(overview.systemStatus.trackedClipsSummary.totalViews)} views
                            </span>
                          </div>
                        )}
                      </section>
                    </div>

                    {/* Live Cookie Health Diagnostics & Global Announcement */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {/* Live ContentRewards Session Diagnostics */}
                      <section className="rounded-xl studio-card p-5 space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                            <Cookie className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                            Live ContentRewards Cookie Health
                          </h3>
                          {cookieHealth && (
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 ${
                                cookieHealth.status === 'healthy'
                                  ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                                  : cookieHealth.status === 'expiring_blocked'
                                  ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                                  : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
                              }`}
                            >
                              <span
                                className={`inline-block w-1.5 h-1.5 rounded-full ${
                                  cookieHealth.status === 'healthy'
                                    ? 'bg-emerald-400'
                                    : cookieHealth.status === 'expiring_blocked'
                                    ? 'bg-amber-400'
                                    : 'bg-rose-400'
                                }`}
                              />
                              {cookieHealth.status === 'healthy'
                                ? 'Healthy'
                                : cookieHealth.status === 'expiring_blocked'
                                ? 'Expiring / Blocked'
                                : 'Missing'}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-3">
                          <p className="text-xs text-zinc-400 leading-relaxed">
                            {cookieHealth
                              ? `${cookieHealth.message} (source: ${cookieHealth.source})`
                              : 'Test live reachability of contentrewards.com with active session cookies.'}
                          </p>
                          <button
                            type="button"
                            onClick={handleTestCookieHealth}
                            disabled={testingCookieHealth || !isFullAdmin}
                            className="h-9 px-3.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-medium shadow-sm flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-40 whitespace-nowrap transition-colors"
                          >
                            {testingCookieHealth ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
                            )}
                            <span>Test Cookie Health</span>
                          </button>
                        </div>

                        {isFullAdmin && (
                          <form onSubmit={handleUpdateQuickCookie} className="flex gap-2 pt-1">
                            <input
                              type="text"
                              value={quickCookieInput}
                              onChange={(e) => setQuickCookieInput(e.target.value)}
                              placeholder="Quick override: paste Cookie header or JSON..."
                              aria-label="Quick update ContentRewards cookie"
                              className="flex-1 h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600 transition-colors"
                            />
                            <button
                              type="submit"
                              disabled={updatingQuickCookie || !quickCookieInput.trim()}
                              className="h-9 px-3.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white disabled:opacity-40 text-xs font-medium shrink-0 cursor-pointer whitespace-nowrap transition-colors"
                            >
                              {updatingQuickCookie ? 'Saving...' : 'Update Cookie'}
                            </button>
                          </form>
                        )}
                      </section>

                      {/* Global Announcement Banner Control */}
                      <section className="rounded-xl studio-card p-5 space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                            <Megaphone className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                            Global Announcement Banner
                          </h3>
                          {overview.announcement?.message && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1.5">
                              <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              Live
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Broadcast a dismissible notice across every clipper&apos;s workspace (e.g., new high-CPM drop or maintenance alert).
                        </p>

                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            disabled={!isFullAdmin}
                            value={announcementDraft}
                            onChange={(e) => setAnnouncementDraft(e.target.value)}
                            placeholder="e.g. New $2.00 CPM campaign added in Hot Campaigns!"
                            aria-label="Global announcement message"
                            className="flex-1 h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 transition-colors"
                          />
                          {isFullAdmin && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={savingAnnouncement || !announcementDraft.trim()}
                                onClick={() => handleSaveAnnouncement(announcementDraft.trim())}
                                className="h-9 px-3.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                              >
                                <Megaphone className="w-3.5 h-3.5" strokeWidth={1.75} />
                                {savingAnnouncement ? 'Saving...' : 'Broadcast Banner'}
                              </button>
                              {overview.announcement?.message && (
                                <button
                                  type="button"
                                  disabled={savingAnnouncement}
                                  onClick={() => handleSaveAnnouncement('')}
                                  className="h-9 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-rose-400 cursor-pointer whitespace-nowrap transition-colors"
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </section>
                    </div>

                    {/* Revenue Operations: High-Intent Free Users & Promo Code Manager */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {/* High-Intent Free Users (Conversion Radar) */}
                      <section className="rounded-xl studio-card p-5 space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                            <Flame className="w-4 h-4 text-amber-400" strokeWidth={1.75} />
                            High-Intent Free Users
                          </h3>
                          <span className="px-2 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono-num text-zinc-400">
                            {(overview.highIntentFreeUsers || []).length} leads
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Free-tier accounts with 2+ analyzed campaigns or daily quota reached. Grant a 7-day Pro trial to convert active clippers.
                        </p>

                        {(overview.highIntentFreeUsers || []).length === 0 ? (
                          <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-5 text-center text-xs text-zinc-500">
                            No high-intent Free leads queued right now. Accounts appear here after analyzing 2+ campaigns.
                          </div>
                        ) : (
                          <div className="divide-y divide-zinc-800/70 rounded-lg bg-[#09090B] border border-zinc-800/80 overflow-hidden max-h-72 overflow-y-auto">
                            {(overview.highIntentFreeUsers || []).map((lead) => {
                              const trialActive =
                                Boolean(lead.proTrialExpiresAt) &&
                                Date.parse(lead.proTrialExpiresAt!) > Date.now();
                              const isGranting = grantingTrialId === lead.id;
                              return (
                                <div
                                  key={lead.id}
                                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                                >
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-medium text-zinc-100 truncate">
                                        {lead.email}
                                      </span>
                                      {lead.hitDailyQuota && (
                                        <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-[10px] font-medium text-amber-400 shrink-0">
                                          Active Funnel
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] font-mono-num text-zinc-500 flex flex-wrap items-center gap-2">
                                      <span>{lead.campaignsAnalyzedCount} campaigns</span>
                                      <span>&middot;</span>
                                      <span className="inline-flex items-center gap-1">
                                        <Clock className="w-3 h-3" strokeWidth={1.75} />
                                        {formatRelativeTime(lead.lastActiveAt)}
                                      </span>
                                    </div>
                                  </div>

                                  {trialActive ? (
                                    <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-medium text-emerald-400 shrink-0 self-start sm:self-auto">
                                      Trial Active ({lead.proTrialExpiresAt!.slice(0, 10)})
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={!isFullAdmin || isGranting}
                                      onClick={() => void handleGrantTrial(lead.id, lead.email)}
                                      className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                                    >
                                      {isGranting ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                                      ) : (
                                        <Crown className="w-3.5 h-3.5" strokeWidth={1.75} />
                                      )}
                                      <span>Grant 7-Day Pro Trial</span>
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>

                      {/* Promo Code Manager */}
                      <section className="rounded-xl studio-card p-5 space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                            <Tag className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                            Promo Code Manager
                          </h3>
                          <span className="px-2 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono-num text-zinc-400">
                            {(overview.promoCodes || []).length} codes
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Create, pause, or delete checkout discount codes with automatic redemption limits.
                        </p>

                        {isFullAdmin && (
                          <form
                            onSubmit={handleCreatePromo}
                            className="grid grid-cols-12 gap-2 items-end"
                          >
                            <div className="col-span-5 space-y-1">
                              <label htmlFor="promo-new-code" className="block text-[10px] font-medium text-zinc-500">
                                Code
                              </label>
                              <input
                                id="promo-new-code"
                                type="text"
                                required
                                value={promoCodeDraft}
                                onChange={(e) => setPromoCodeDraft(e.target.value.toUpperCase())}
                                placeholder="CLIPPER25"
                                className="w-full h-9 px-2.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 uppercase"
                              />
                            </div>
                            <div className="col-span-2 space-y-1">
                              <label htmlFor="promo-new-pct" className="block text-[10px] font-medium text-zinc-500">
                                % Off
                              </label>
                              <input
                                id="promo-new-pct"
                                type="number"
                                min={1}
                                max={100}
                                required
                                value={promoDiscountDraft}
                                onChange={(e) => setPromoDiscountDraft(e.target.value)}
                                className="w-full h-9 px-2 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                              />
                            </div>
                            <div className="col-span-2 space-y-1">
                              <label htmlFor="promo-new-max" className="block text-[10px] font-medium text-zinc-500">
                                Max
                              </label>
                              <input
                                id="promo-new-max"
                                type="number"
                                min={1}
                                required
                                value={promoMaxUsesDraft}
                                onChange={(e) => setPromoMaxUsesDraft(e.target.value)}
                                className="w-full h-9 px-2 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                              />
                            </div>
                            <div className="col-span-3">
                              <button
                                type="submit"
                                disabled={creatingPromo || !promoCodeDraft.trim()}
                                className="w-full h-9 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-40 text-xs font-medium shadow-sm inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                              >
                                <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                                <span>{creatingPromo ? 'Adding...' : 'Create'}</span>
                              </button>
                            </div>
                          </form>
                        )}

                        <div className="divide-y divide-zinc-800/70 rounded-lg bg-[#09090B] border border-zinc-800/80 overflow-hidden max-h-60 overflow-y-auto">
                          {(overview.promoCodes || []).length === 0 ? (
                            <div className="p-5 text-center text-xs text-zinc-500">
                              No promo codes configured.
                            </div>
                          ) : (
                            (overview.promoCodes || []).map((promo) => {
                              const isBusy = busyPromoCode === promo.code;
                              return (
                                <div
                                  key={promo.code}
                                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-2">
                                      <span className="font-code font-semibold text-zinc-100">
                                        {promo.code}
                                      </span>
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 font-mono-num text-[10px] text-emerald-400">
                                        {promo.discountPercent}% OFF
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                          promo.active
                                            ? 'bg-indigo-500/10 text-indigo-300 border border-indigo-500/20'
                                            : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                                        }`}
                                      >
                                        {promo.active ? 'Active' : 'Paused'}
                                      </span>
                                    </div>
                                    <div className="text-[11px] font-mono-num text-zinc-500">
                                      Used {promo.usedCount} / {promo.maxUses}
                                    </div>
                                  </div>

                                  {isFullAdmin && (
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleTogglePromo(promo)}
                                        className="h-7 px-2.5 rounded-md bg-[#111113] border border-zinc-800 hover:border-zinc-700 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                                      >
                                        {promo.active ? (
                                          <>
                                            <PauseCircle className="w-3 h-3 text-amber-400" strokeWidth={1.75} />
                                            <span>Pause</span>
                                          </>
                                        ) : (
                                          <>
                                            <PlayCircle className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
                                            <span>Resume</span>
                                          </>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleDeletePromo(promo.code)}
                                        aria-label={`Delete promo code ${promo.code}`}
                                        className="h-7 px-2 rounded-md bg-[#111113] border border-zinc-800 hover:border-rose-500/30 hover:bg-rose-500/10 text-zinc-400 hover:text-rose-400 cursor-pointer transition-colors"
                                      >
                                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </section>
                    </div>
                  </div>
                )}

                {/* USERS & CREDITS TAB */}
                {activeTab === 'users' && (
                  <div className="space-y-4 animate-studio-enter">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex flex-1 items-center gap-2">
                        <div className="relative flex-1 max-w-sm">
                          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.75} />
                          <input
                            type="text"
                            value={userSearch}
                            onChange={(e) => setUserSearch(e.target.value)}
                            placeholder="Search name or email..."
                            aria-label="Search users"
                            className="w-full h-9 pl-8.5 pr-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 transition-colors"
                          />
                        </div>
                        <select
                          value={userRoleFilter}
                          onChange={(e) =>
                            setUserRoleFilter(
                              e.target.value as 'all' | 'admin' | 'moderator' | 'creator'
                            )
                          }
                          aria-label="Filter users by role"
                          className="h-9 px-3 rounded-lg bg-[#111113] border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-zinc-500"
                        >
                          <option value="all">All Roles</option>
                          <option value="admin">Admins</option>
                          <option value="moderator">Moderators</option>
                          <option value="creator">Creators</option>
                        </select>
                      </div>

                      {isFullAdmin && (
                        <button
                          type="button"
                          onClick={() => setShowCreateUser((v) => !v)}
                          className="h-9 px-3.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-medium shadow-sm flex items-center gap-1.5 cursor-pointer self-start sm:self-auto transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                          {showCreateUser ? 'Close Form' : 'New User'}
                        </button>
                      )}
                    </div>

                    {showCreateUser && isFullAdmin && (
                      <form
                        onSubmit={handleCreateUser}
                        className="rounded-xl studio-card border-indigo-500/30 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end animate-studio-enter"
                      >
                        <div className="space-y-1">
                          <label htmlFor="new-user-name" className="block text-[11px] font-medium text-zinc-400">
                            Full Name
                          </label>
                          <input
                            id="new-user-name"
                            type="text"
                            required
                            value={newUserName}
                            onChange={(e) => setNewUserName(e.target.value)}
                            placeholder="Alex Creator"
                            className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-email" className="block text-[11px] font-medium text-zinc-400">
                            Email
                          </label>
                          <input
                            id="new-user-email"
                            type="email"
                            required
                            value={newUserEmail}
                            onChange={(e) => setNewUserEmail(e.target.value)}
                            placeholder="creator@domain.com"
                            className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-pw" className="block text-[11px] font-medium text-zinc-400">
                            Initial Password
                          </label>
                          <input
                            id="new-user-pw"
                            type="password"
                            required
                            minLength={6}
                            value={newUserPassword}
                            onChange={(e) => setNewUserPassword(e.target.value)}
                            placeholder="Min 6 chars"
                            className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-credits" className="block text-[11px] font-medium text-zinc-400">
                            Credits
                          </label>
                          <input
                            id="new-user-credits"
                            type="number"
                            value={newUserCredits}
                            onChange={(e) => setNewUserCredits(e.target.value)}
                            className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-role" className="block text-[11px] font-medium text-zinc-400">
                            Role
                          </label>
                          <select
                            id="new-user-role"
                            value={newUserRole}
                            onChange={(e) =>
                              setNewUserRole(
                                e.target.value as 'creator' | 'moderator' | 'admin'
                              )
                            }
                            className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
                          >
                            <option value="creator">Creator</option>
                            <option value="moderator">Moderator</option>
                            <option value="admin">Admin</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          disabled={creatingUser}
                          className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm cursor-pointer transition-colors"
                        >
                          {creatingUser ? 'Creating...' : 'Create Account'}
                        </button>
                      </form>
                    )}

                    <div className="rounded-xl studio-card overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-zinc-800/80 text-[11px] uppercase tracking-wider text-zinc-500 bg-[#09090B]">
                              <th className="py-2.5 px-4 font-medium">Account</th>
                              <th className="py-2.5 px-4 font-medium">Role &amp; Plan</th>
                              <th className="py-2.5 px-4 font-medium">Credits &amp; Usage</th>
                              <th className="py-2.5 px-4 font-medium">Status &amp; Session</th>
                              <th className="py-2.5 px-4 font-medium">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-800/70">
                            {filteredUsers.map((u) => {
                              const roleValue = u.is_admin
                                ? 'admin'
                                : u.isModerator
                                ? 'moderator'
                                : 'creator';
                              const draft = creditDrafts[u.id] || { delta: '25', note: '' };
                              const isSelf = u.id === currentUser.id;
                              const isBusy = busyUserId === u.id;
                              const ownTier: PlanTier =
                                u.ownPlanTier === 'agency' || u.planTier === 'agency'
                                  ? 'agency'
                                  : u.ownPlanTier === 'pro' || u.planTier === 'pro'
                                  ? 'pro'
                                  : 'free';

                              return (
                                <tr key={u.id} className="hover:bg-zinc-900/40 transition-colors">
                                  <td className="py-3 px-4 align-top">
                                    <div className="font-medium text-zinc-100">{u.name}</div>
                                    <div className="text-zinc-400 text-[11px]">{u.email}</div>
                                    <div className="text-[11px] text-zinc-500 font-mono-num mt-0.5">
                                      Joined {formatDateTime(u.createdAt)} · Spent{' '}
                                      {formatNumber(u.totalSpentCredits)}
                                    </div>
                                    {u.agencyOwnerEmail && (
                                      <div className="text-[10px] font-medium text-indigo-400 mt-0.5">
                                        Team Seat via {u.agencyOwnerEmail}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 align-top space-y-1.5">
                                    {isFullAdmin ? (
                                      <div className="space-y-1">
                                        <select
                                          value={roleValue}
                                          disabled={isBusy}
                                          aria-label={`Role for ${u.email}`}
                                          onChange={(e) =>
                                            handleRoleChange(
                                              u.id,
                                              e.target.value as 'admin' | 'moderator' | 'creator'
                                            )
                                          }
                                          className="px-2 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-xs text-zinc-200 focus:border-zinc-500 focus:outline-none"
                                        >
                                          <option value="creator">Creator</option>
                                          <option value="moderator">Moderator</option>
                                          <option value="admin">Admin</option>
                                        </select>
                                        <div>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              handleRoleChange(
                                                u.id,
                                                u.is_admin ? 'creator' : 'admin'
                                              )
                                            }
                                            className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                                              u.is_admin
                                                ? 'border-red-500/30 text-red-400 hover:bg-red-500/10'
                                                : 'border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10'
                                            }`}
                                          >
                                            {u.is_admin ? 'Revoke Admin' : 'Grant Admin'}
                                          </button>
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="capitalize text-zinc-200">{roleValue}</span>
                                    )}

                                    <div>
                                      {isFullAdmin ? (
                                        <select
                                          value={ownTier}
                                          disabled={isBusy}
                                          aria-label={`Plan tier for ${u.email}`}
                                          onChange={(e) =>
                                            handleManageUser(u.id, {
                                              planTier: e.target.value as PlanTier,
                                            })
                                          }
                                          className={`px-2 py-1 rounded-md border text-[11px] font-medium uppercase cursor-pointer bg-[#09090B] ${
                                            ownTier === 'agency'
                                              ? 'border-indigo-500/40 text-indigo-400'
                                              : ownTier === 'pro'
                                              ? 'border-emerald-500/30 text-emerald-400'
                                              : 'border-zinc-800 text-zinc-400'
                                          }`}
                                        >
                                          <option value="free">Plan: Free</option>
                                          <option value="pro">Plan: Pro ($9)</option>
                                          <option value="agency">Plan: Agency (5 Seats)</option>
                                        </select>
                                      ) : (
                                        <span className="text-[11px] uppercase text-zinc-400">
                                          {ownTier}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 align-top space-y-1.5">
                                    <div className="font-mono-num font-semibold text-sm text-zinc-100 flex items-center gap-1.5">
                                      <Coins className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                                      {formatNumber(u.credits)}
                                    </div>
                                    <div className="text-[11px] font-mono-num text-zinc-500">
                                      {u.campaignsAnalyzedCount ?? 0} analyzed · {u.savedClipsCount ?? 0} clips
                                    </div>
                                    {isFullAdmin && (
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <input
                                          type="number"
                                          value={draft.delta}
                                          onChange={(e) =>
                                            setCreditDrafts((prev) => ({
                                              ...prev,
                                              [u.id]: { ...draft, delta: e.target.value },
                                            }))
                                          }
                                          aria-label={`Credit delta for ${u.email}`}
                                          className="w-16 px-2 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-xs font-mono-num text-zinc-100"
                                        />
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => handleAdjustCredits(u.id)}
                                          className="px-2 py-1 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/25 text-indigo-300 font-medium cursor-pointer transition-colors"
                                        >
                                          Apply
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => handleAdjustCredits(u.id, 50)}
                                          className="px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 font-mono-num cursor-pointer transition-colors"
                                        >
                                          +50
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3 px-4 align-top space-y-1.5">
                                    <div>
                                      <span
                                        className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                                          u.suspended
                                            ? 'bg-rose-500/10 border-rose-500/20 text-rose-400'
                                            : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                                        }`}
                                      >
                                        {u.suspended ? 'Suspended' : 'Active'}
                                      </span>
                                    </div>
                                    <div
                                      className={`text-[11px] ${
                                        u.personalCrStatus === 'connected'
                                          ? 'text-emerald-400'
                                          : u.personalCrStatus === 'expired'
                                          ? 'text-amber-400'
                                          : 'text-zinc-500'
                                      }`}
                                    >
                                      CR:{' '}
                                      {u.personalCrStatus === 'connected'
                                        ? 'Connected'
                                        : u.personalCrStatus === 'expired'
                                        ? 'Expired'
                                        : 'Not Connected'}
                                    </div>
                                  </td>
                                  <td className="py-3 px-4 align-top space-y-1.5">
                                    {isFullAdmin ? (
                                      <div className="flex flex-col gap-1.5 items-start">
                                        {!isSelf && (
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              handleManageUser(u.id, {
                                                suspended: !u.suspended,
                                              })
                                            }
                                            className={`inline-flex items-center gap-1 hover:underline cursor-pointer ${
                                              u.suspended ? 'text-emerald-400' : 'text-amber-400'
                                            }`}
                                          >
                                            <Ban className="w-3 h-3" strokeWidth={1.75} />
                                            <span>{u.suspended ? 'Activate' : 'Suspend'}</span>
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() =>
                                            handleManageUser(u.id, { resetUsage: true })
                                          }
                                          className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100 hover:underline cursor-pointer"
                                        >
                                          <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                                          <span>Reset Usage</span>
                                        </button>

                                        {passwordDraftUserId === u.id ? (
                                          <div className="flex items-center gap-1.5">
                                            <input
                                              type="password"
                                              value={passwordDraftValue}
                                              onChange={(e) => setPasswordDraftValue(e.target.value)}
                                              placeholder="New password"
                                              className="w-28 px-2 py-1 rounded-md bg-[#09090B] border border-zinc-800 text-xs text-zinc-100"
                                            />
                                            <button
                                              type="button"
                                              disabled={isBusy}
                                              onClick={() => handleResetPassword(u.id)}
                                              className="px-2 py-1 rounded-md bg-zinc-100 text-zinc-950 font-medium cursor-pointer"
                                            >
                                              Save
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setPasswordDraftUserId(null);
                                                setPasswordDraftValue('');
                                              }}
                                              className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setPasswordDraftUserId(u.id);
                                              setPasswordDraftValue('');
                                            }}
                                            className="text-zinc-400 hover:text-zinc-100 underline cursor-pointer"
                                          >
                                            Reset Password
                                          </button>
                                        )}

                                        {!isSelf &&
                                          (confirmDeleteUserId === u.id ? (
                                            <div className="flex items-center gap-2">
                                              <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() => handleDeleteUser(u.id)}
                                                className="text-rose-400 font-medium underline cursor-pointer"
                                              >
                                                Confirm Delete
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setConfirmDeleteUserId(null)}
                                                className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                                              >
                                                Cancel
                                              </button>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteUserId(u.id)}
                                              className="text-rose-400 hover:underline flex items-center gap-1 cursor-pointer"
                                            >
                                              <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                                              Delete
                                            </button>
                                          ))}
                                      </div>
                                    ) : (
                                      <span className="text-zinc-500">Read-only</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {filteredUsers.length === 0 && (
                        <div className="p-8 text-center text-xs text-zinc-500">
                          No users match the current filter.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* BOT POOL & SESSIONS TAB */}
                {activeTab === 'bots' && (
                  <div className="space-y-5 animate-studio-enter">
                    <div className="rounded-xl studio-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                          <Bot className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                          Content Rewards Auto-Join &amp; Bot Pool
                        </h3>
                        <p className="text-xs text-zinc-400">
                          Shared bot cookies bypass &ldquo;Join Campaign&rdquo; gates cleanly across all workspace searches.
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <button
                          type="button"
                          onClick={handleToggleAutoJoin}
                          disabled={togglingAutoJoin || !isFullAdmin}
                          className={`h-9 px-3.5 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-40 transition-colors ${
                            overview.systemStatus.auto_join_enabled
                              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                              : 'bg-[#09090B] border-zinc-800 text-zinc-400'
                          }`}
                        >
                          Auto-Join:{' '}
                          {overview.systemStatus.auto_join_enabled ? 'Enabled' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={handleHealthCheckBots}
                          disabled={checkingBots || !isFullAdmin}
                          className="h-9 px-3.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          {checkingBots && <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />}
                          Run Health Check
                        </button>
                      </div>
                    </div>

                    {isFullAdmin && (
                      <form
                        onSubmit={handleAddBot}
                        className="rounded-xl studio-card p-5 space-y-3"
                      >
                        <h4 className="text-xs font-medium uppercase tracking-wider text-zinc-400">
                          Add Shared Bot Session
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <input
                            type="text"
                            value={botLabel}
                            onChange={(e) => setBotLabel(e.target.value)}
                            placeholder="Label (e.g. Primary Scraper #2)"
                            aria-label="Bot label"
                            className="h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                          />
                          <div className="sm:col-span-2 flex gap-2">
                            <input
                              type="text"
                              required
                              value={botRawCookies}
                              onChange={(e) => setBotRawCookies(e.target.value)}
                              placeholder="Paste Cookie-Editor JSON export or raw Cookie header..."
                              aria-label="Bot raw cookies"
                              className="flex-1 h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                            />
                            <button
                              type="submit"
                              disabled={addingBot || !botRawCookies.trim()}
                              className="h-10 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm shrink-0 cursor-pointer transition-colors"
                            >
                              {addingBot ? 'Verifying...' : 'Verify & Add'}
                            </button>
                          </div>
                        </div>
                      </form>
                    )}

                    <div className="rounded-xl studio-card divide-y divide-zinc-800/70 overflow-hidden">
                      {overview.botPool.length === 0 ? (
                        <div className="p-8 text-center text-xs text-zinc-500">
                          No shared bots saved in pool yet. Environment cookie (<span className="font-code">CONTENTREWARDS_COOKIE</span>) status:{' '}
                          {overview.systemStatus.hasEnvContentRewardsCookie ? 'Configured' : 'Not Set'}.
                        </div>
                      ) : (
                        overview.botPool.map((bot) => (
                          <div
                            key={bot.id}
                            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-900/40 transition-colors"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2.5">
                                <span className="text-sm font-medium text-zinc-100">
                                  {bot.label}
                                </span>
                                <span
                                  className={`text-xs font-medium inline-flex items-center gap-1.5 ${
                                    bot.status === 'active'
                                      ? 'text-emerald-400'
                                      : bot.status === 'rate_limited'
                                      ? 'text-amber-400'
                                      : 'text-rose-400'
                                  }`}
                                >
                                  <span
                                    className={`inline-block w-1.5 h-1.5 rounded-full ${
                                      bot.status === 'active'
                                        ? 'bg-emerald-400'
                                        : bot.status === 'rate_limited'
                                        ? 'bg-amber-400'
                                        : 'bg-rose-400'
                                    }`}
                                  />
                                  {bot.status === 'active'
                                    ? 'Active'
                                    : bot.status === 'rate_limited'
                                    ? 'Rate Limited'
                                    : 'Expired'}
                                </span>
                              </div>
                              <div className="text-xs text-zinc-400 font-mono-num truncate">
                                <span className="font-code text-[11px]">{bot.cookieSummary}</span> · {formatNumber(bot.successCount)} joins · Checked{' '}
                                {formatDateTime(bot.lastCheckedAt)}
                              </div>
                              {bot.lastError && (
                                <div className="text-xs text-rose-400">{bot.lastError}</div>
                              )}
                            </div>

                            {isFullAdmin && (
                              <button
                                type="button"
                                onClick={() => handleDeleteBot(bot.id)}
                                className="h-8 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-xs font-medium text-rose-400 flex items-center gap-1.5 self-start sm:self-auto cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                Remove
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* API KEYS & CACHE TAB */}
                {activeTab === 'integrations' && (
                  <div className="space-y-5 animate-studio-enter">
                    <form
                      onSubmit={handleSaveIntegrations}
                      className="rounded-xl studio-card p-5 space-y-5"
                    >
                      <div>
                        <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                          <KeyRound className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                          Encrypted Vault API Keys &amp; Runtime Limits
                        </h3>
                        <p className="text-xs text-zinc-400 mt-1">
                          Keys are encrypted at rest with AES-256-GCM (<span className="font-code">CLIPFY_VAULT_SECRET</span>). Leave blank to preserve current key.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="admin-yt-key" className="text-zinc-300 font-medium">
                              YouTube Data API Key
                            </label>
                            <div className="flex items-center gap-2 font-code text-[11px]">
                              <span
                                className={
                                  overview.systemStatus.hasYoutubeKey
                                    ? 'text-emerald-400'
                                    : 'text-zinc-500'
                                }
                              >
                                {overview.systemStatus.youtubeKeyMasked || 'Not Set'}
                              </span>
                              {isFullAdmin &&
                                overview.systemStatus.youtubeKeyMasked &&
                                overview.systemStatus.youtubeKeyMasked !== 'env-configured' && (
                                  <button
                                    type="button"
                                    onClick={() => handleClearIntegrationKey('youtube')}
                                    className="text-rose-400 hover:underline cursor-pointer"
                                  >
                                    Clear
                                  </button>
                                )}
                            </div>
                          </div>
                          <input
                            id="admin-yt-key"
                            type="password"
                            disabled={!isFullAdmin}
                            value={ytKeyInput}
                            onChange={(e) => setYtKeyInput(e.target.value)}
                            placeholder="AIza..."
                            className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="admin-apify-key" className="text-zinc-300 font-medium">
                              Apify API Token
                            </label>
                            <div className="flex items-center gap-2 font-code text-[11px]">
                              <span
                                className={
                                  overview.systemStatus.hasApifyToken
                                    ? 'text-emerald-400'
                                    : 'text-zinc-500'
                                }
                              >
                                {overview.systemStatus.apifyTokenMasked || 'Not Set'}
                              </span>
                              {isFullAdmin &&
                                overview.systemStatus.apifyTokenMasked &&
                                overview.systemStatus.apifyTokenMasked !== 'env-configured' && (
                                  <button
                                    type="button"
                                    onClick={() => handleClearIntegrationKey('apify')}
                                    className="text-rose-400 hover:underline cursor-pointer"
                                  >
                                    Clear
                                  </button>
                                )}
                            </div>
                          </div>
                          <input
                            id="admin-apify-key"
                            type="password"
                            disabled={!isFullAdmin}
                            value={apifyTokenInput}
                            onChange={(e) => setApifyTokenInput(e.target.value)}
                            placeholder="apify_api_..."
                            className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="admin-gemini-key" className="text-zinc-300 font-medium">
                              Gemini API Key
                            </label>
                            <div className="flex items-center gap-2 font-code text-[11px]">
                              <span
                                className={
                                  overview.systemStatus.hasGeminiKey
                                    ? 'text-emerald-400'
                                    : 'text-zinc-500'
                                }
                              >
                                {overview.systemStatus.geminiKeyMasked || 'Not Set'}
                              </span>
                              {isFullAdmin &&
                                overview.systemStatus.geminiKeyMasked &&
                                overview.systemStatus.geminiKeyMasked !== 'env-configured' && (
                                  <button
                                    type="button"
                                    onClick={() => handleClearIntegrationKey('gemini')}
                                    className="text-rose-400 hover:underline cursor-pointer"
                                  >
                                    Clear
                                  </button>
                                )}
                            </div>
                          </div>
                          <input
                            id="admin-gemini-key"
                            type="password"
                            disabled={!isFullAdmin}
                            value={geminiKeyInput}
                            onChange={(e) => setGeminiKeyInput(e.target.value)}
                            placeholder="AIza..."
                            className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1.5">
                            <label htmlFor="admin-actor-id" className="block text-xs text-zinc-300 font-medium">
                              Apify MP4 Actor ID
                            </label>
                            <input
                              id="admin-actor-id"
                              type="text"
                              disabled={!isFullAdmin}
                              value={apifyActorInput}
                              onChange={(e) => setApifyActorInput(e.target.value)}
                              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label htmlFor="admin-cooldown" className="block text-xs text-zinc-300 font-medium">
                              Cooldown (0-300s)
                            </label>
                            <input
                              id="admin-cooldown"
                              type="number"
                              min={0}
                              max={300}
                              disabled={!isFullAdmin}
                              value={cooldownInput}
                              onChange={(e) => setCooldownInput(e.target.value)}
                              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Whop Checkout & Webhook Automation */}
                      <div className="pt-4 border-t border-zinc-800/80 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                                <CreditCard className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                                <span>Whop Checkout URLs &amp; Webhook Secret</span>
                              </h4>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                                  overview.systemStatus.whopConnected ||
                                  overview.systemStatus.hasWhopWebhookSecret
                                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                                    : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                                }`}
                              >
                                Whop Billing &amp; Webhook:{' '}
                                {overview.systemStatus.whopConnected ||
                                overview.systemStatus.hasWhopWebhookSecret
                                  ? 'Connected'
                                  : 'Missing'}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-400 mt-0.5">
                              Configure hosted Whop checkout links and verify incoming membership lifecycle webhooks (<span className="font-code">POST /api/webhooks/whop</span>).
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const webhookEndpoint = `${window.location.origin}/api/webhooks/whop`;
                              navigator.clipboard?.writeText(webhookEndpoint).catch(() => {});
                              setCopiedWebhookUrl(true);
                              window.setTimeout(() => setCopiedWebhookUrl(false), 1800);
                            }}
                            className="h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer self-start shrink-0 transition-colors"
                          >
                            {copiedWebhookUrl ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                                <span className="text-emerald-400">Copied Webhook URL</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                                <span>Copy Webhook URL</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="space-y-1.5">
                            <label htmlFor="whop-monthly-url" className="block text-xs text-zinc-300 font-medium">
                              Whop Pro Monthly URL ($9/mo)
                            </label>
                            <input
                              id="whop-monthly-url"
                              type="url"
                              disabled={!isFullAdmin}
                              value={whopMonthlyUrlInput}
                              onChange={(e) => setWhopMonthlyUrlInput(e.target.value)}
                              placeholder="https://whop.com/checkout/plan_..."
                              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label htmlFor="whop-yearly-url" className="block text-xs text-zinc-300 font-medium">
                              Whop Pro Yearly URL ($72/yr)
                            </label>
                            <input
                              id="whop-yearly-url"
                              type="url"
                              disabled={!isFullAdmin}
                              value={whopYearlyUrlInput}
                              onChange={(e) => setWhopYearlyUrlInput(e.target.value)}
                              placeholder="https://whop.com/checkout/plan_..."
                              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label htmlFor="whop-agency-url" className="block text-xs text-zinc-300 font-medium">
                              Whop Agency URL ($29/mo — 5 Seats)
                            </label>
                            <input
                              id="whop-agency-url"
                              type="url"
                              disabled={!isFullAdmin}
                              value={whopAgencyUrlInput}
                              onChange={(e) => setWhopAgencyUrlInput(e.target.value)}
                              placeholder="https://whop.com/checkout/plan_..."
                              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <label htmlFor="whop-webhook-secret" className="text-zinc-300 font-medium">
                                Whop Webhook Secret
                              </label>
                              <div className="flex items-center gap-2 font-code text-[11px]">
                                <span
                                  className={
                                    overview.systemStatus.hasWhopWebhookSecret
                                      ? 'text-emerald-400'
                                      : 'text-zinc-500'
                                  }
                                >
                                  {overview.systemStatus.whopWebhookSecretMasked || 'Not Set'}
                                </span>
                                {isFullAdmin &&
                                  overview.systemStatus.whopWebhookSecretMasked &&
                                  overview.systemStatus.whopWebhookSecretMasked !== 'env-configured' && (
                                    <button
                                      type="button"
                                      onClick={() => handleClearIntegrationKey('whop')}
                                      className="text-rose-400 hover:underline cursor-pointer"
                                    >
                                      Clear
                                    </button>
                                  )}
                              </div>
                            </div>
                            <input
                              id="whop-webhook-secret"
                              type="password"
                              disabled={!isFullAdmin}
                              value={whopWebhookSecretInput}
                              onChange={(e) => setWhopWebhookSecretInput(e.target.value)}
                              placeholder="ws_..."
                              className="w-full h-10 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                            />
                          </div>
                        </div>
                      </div>

                      {isFullAdmin && (
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={savingIntegrations}
                            className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm cursor-pointer flex items-center gap-1.5 transition-colors"
                          >
                            {savingIntegrations && <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />}
                            Save Integrations &amp; Limits
                          </button>
                        </div>
                      )}
                    </form>

                    {/* Recent Whop Webhook Logs (Last 15) */}
                    <section className="rounded-xl studio-card p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                          <Activity className="w-4 h-4 text-indigo-400" strokeWidth={1.75} />
                          Whop Webhook Activity (Last 15 Events)
                        </h3>
                        <span className="px-2 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono-num text-zinc-400">
                          {(overview.systemStatus.whopWebhookLogs || []).length} events
                        </span>
                      </div>
                      {(overview.systemStatus.whopWebhookLogs || []).length === 0 ? (
                        <p className="text-xs text-zinc-500">
                          No Whop webhook deliveries recorded yet. Events appear here when Whop calls <span className="font-code">/api/webhooks/whop</span>.
                        </p>
                      ) : (
                        <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-[#09090B]">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-zinc-800 text-[10px] uppercase tracking-wider text-zinc-500">
                                <th className="py-2.5 px-3 font-medium">Event</th>
                                <th className="py-2.5 px-3 font-medium">Buyer Email</th>
                                <th className="py-2.5 px-3 font-medium">Status</th>
                                <th className="py-2.5 px-3 font-medium">Timestamp</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-800/70">
                              {(overview.systemStatus.whopWebhookLogs || []).map((log) => (
                                <tr key={log.id} className="hover:bg-zinc-900/40 transition-colors">
                                  <td className="py-2 px-3 font-code text-[11px] font-medium text-zinc-100">
                                    {log.event}
                                  </td>
                                  <td className="py-2 px-3 text-zinc-300">
                                    {log.email || '—'}
                                  </td>
                                  <td className="py-2 px-3">
                                    <span
                                      className={`px-2 py-0.5 rounded-md text-[10px] font-medium uppercase ${
                                        log.status === 'processed'
                                          ? 'bg-emerald-500/10 text-emerald-400'
                                          : log.status === 'rejected'
                                          ? 'bg-rose-500/10 text-rose-400'
                                          : 'bg-amber-500/10 text-amber-400'
                                      }`}
                                    >
                                      {log.status}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 font-mono-num text-[11px] text-zinc-500">
                                    {formatDateTime(log.timestamp)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>

                    {/* Global Cache Control */}
                    <section className="rounded-xl studio-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100">
                            6-Hour Shared Campaign, Hook &amp; Video Cache Control
                          </h3>
                          <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/20 text-[11px] font-mono-num font-medium text-indigo-300 inline-flex items-center gap-1">
                            <Zap className="w-3 h-3" strokeWidth={1.75} />
                            {formatNumber(overview.systemStatus.cacheHitsSaved ?? overview.systemStatus.telemetry.cacheHits)} API calls saved
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400">
                          Expire video/AI caches to force fresh live scrapes, or purge all stored campaign briefs.
                        </p>
                      </div>
                      {isFullAdmin && (
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <button
                            type="button"
                            disabled={clearingCache}
                            onClick={() => handleClearCache('videos_only')}
                            className="h-9 px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 cursor-pointer transition-colors"
                          >
                            Expire Video &amp; AI Caches
                          </button>
                          {confirmPurgeAllCache ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={clearingCache}
                                onClick={() => handleClearCache('all')}
                                className="h-9 px-3.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-medium cursor-pointer transition-colors"
                              >
                                Confirm Purge All
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmPurgeAllCache(false)}
                                className="text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmPurgeAllCache(true)}
                              className="h-9 px-3.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-xs font-medium text-rose-400 cursor-pointer transition-colors"
                            >
                              Purge All Cached Campaigns
                            </button>
                          )}
                        </div>
                      )}
                    </section>
                  </div>
                )}

                {/* CAMPAIGNS & OVERRIDES TAB */}
                {activeTab === 'campaigns' && (
                  <div className="space-y-5 animate-studio-enter">
                    {/* Featured Campaigns Manager ("Hot Campaigns") */}
                    <section className="rounded-xl studio-card p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                            <Flame className="w-4 h-4 text-amber-400" strokeWidth={1.75} />
                            Featured Campaigns (&ldquo;Hot Campaigns&rdquo; Strip)
                          </h3>
                          <p className="text-xs text-zinc-400">
                            Pin high-CPM campaigns so clippers can analyze them in 1 tap from their workspace.
                          </p>
                        </div>
                        {editingFeaturedId && (
                          <button
                            type="button"
                            onClick={resetFeaturedForm}
                            className="text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
                          >
                            Cancel Edit
                          </button>
                        )}
                      </div>

                      {isFullAdmin && (
                        <form
                          onSubmit={handleSaveFeaturedCampaign}
                          className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end"
                        >
                          <div className="md:col-span-3 space-y-1">
                            <label htmlFor="feat-title" className="block text-[11px] font-medium text-zinc-400">
                              Campaign Name
                            </label>
                            <input
                              id="feat-title"
                              type="text"
                              required
                              value={featuredTitle}
                              onChange={(e) => setFeaturedTitle(e.target.value)}
                              placeholder="ForgeGUI Showcase"
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
                            />
                          </div>
                          <div className="md:col-span-4 space-y-1">
                            <label htmlFor="feat-url" className="block text-[11px] font-medium text-zinc-400">
                              Content Rewards URL
                            </label>
                            <input
                              id="feat-url"
                              type="url"
                              required
                              value={featuredUrl}
                              onChange={(e) => setFeaturedUrl(e.target.value)}
                              placeholder="https://contentrewards.com/c/campaigns/..."
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100"
                            />
                          </div>
                          <div className="md:col-span-2 space-y-1">
                            <label htmlFor="feat-cpm" className="block text-[11px] font-medium text-zinc-400">
                              CPM Badge
                            </label>
                            <input
                              id="feat-cpm"
                              type="text"
                              value={featuredCpm}
                              onChange={(e) => setFeaturedCpm(e.target.value)}
                              placeholder="$1.50 CPM"
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                            />
                          </div>
                          <div className="md:col-span-2 space-y-1">
                            <label htmlFor="feat-tag" className="block text-[11px] font-medium text-zinc-400">
                              Tag
                            </label>
                            <input
                              id="feat-tag"
                              type="text"
                              value={featuredTag}
                              onChange={(e) => setFeaturedTag(e.target.value)}
                              placeholder="Hot"
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
                            />
                          </div>
                          <div className="md:col-span-1">
                            <button
                              type="submit"
                              disabled={savingFeatured}
                              className="w-full h-9 px-3 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm cursor-pointer whitespace-nowrap transition-colors"
                            >
                              {savingFeatured ? '...' : editingFeaturedId ? 'Save' : 'Add'}
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="divide-y divide-zinc-800/70 rounded-lg border border-zinc-800 bg-[#09090B]">
                        {(overview.featuredCampaigns || []).length === 0 ? (
                          <div className="p-4 text-xs text-zinc-500">
                            No featured campaigns pinned yet.
                          </div>
                        ) : (
                          (overview.featuredCampaigns || []).map((item) => (
                            <div
                              key={item.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-zinc-900/40 transition-colors"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-zinc-100">{item.title}</span>
                                  {item.cpmBadge && (
                                    <span className="font-mono-num font-medium text-emerald-400">{item.cpmBadge}</span>
                                  )}
                                  {item.tag && (
                                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/20 text-[10px] font-medium text-indigo-300">
                                      {item.tag}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] font-code text-zinc-500 truncate">
                                  {item.url}
                                </div>
                              </div>
                              {isFullAdmin && (
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => startEditFeatured(item)}
                                    className="px-2.5 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 cursor-pointer transition-colors"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteFeatured(item.id)}
                                    className="px-2.5 py-1 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-xs font-medium text-rose-400 cursor-pointer transition-colors"
                                  >
                                    Remove
                                  </button>
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    </section>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="relative flex-1 max-w-md">
                        <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.75} />
                        <input
                          type="text"
                          value={campaignSearch}
                          onChange={(e) => setCampaignSearch(e.target.value)}
                          placeholder="Filter cached campaigns by title, slug, or hashtag..."
                          aria-label="Search cached campaigns"
                          className="w-full h-9 pl-8.5 pr-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                        />
                      </div>
                      <div className="text-xs font-mono-num text-zinc-400">
                        {filteredCampaigns.length} unique campaign(s) · {overview.totalCampaigns} workspace copies
                      </div>
                    </div>

                    {editingCampaign && (
                      <form
                        onSubmit={handleSaveCampaignOverride}
                        className="rounded-xl studio-card border-indigo-500/30 p-5 space-y-4 animate-studio-enter"
                      >
                        <div className="flex items-center justify-between">
                          <h4 className="text-sm font-semibold tracking-tight text-zinc-100">
                            Override Brief: {editingCampaign.title}
                          </h4>
                          <button
                            type="button"
                            onClick={() => setEditingCampaign(null)}
                            className="text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="ov-tags" className="block text-[11px] font-medium text-zinc-400">
                              Mandatory Hashtags (comma separated)
                            </label>
                            <input
                              id="ov-tags"
                              type="text"
                              value={overrideHashtags}
                              onChange={(e) => setOverrideHashtags(e.target.value)}
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="ov-status" className="block text-[11px] font-medium text-zinc-400">
                              Admin Budget Status Label
                            </label>
                            <input
                              id="ov-status"
                              type="text"
                              value={overrideBudgetStatus}
                              onChange={(e) => setOverrideBudgetStatus(e.target.value)}
                              placeholder="Active / High Budget"
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="ov-note" className="block text-[11px] font-medium text-zinc-400">
                              Admin Pinned Note
                            </label>
                            <input
                              id="ov-note"
                              type="text"
                              value={overrideNote}
                              onChange={(e) => setOverrideNote(e.target.value)}
                              placeholder="Pinned verification guidance..."
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="ov-budget" className="block text-[11px] font-medium text-zinc-400">
                              Budget Remaining ($)
                            </label>
                            <input
                              id="ov-budget"
                              type="number"
                              value={overrideBudget}
                              onChange={(e) => setOverrideBudget(e.target.value)}
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="ov-pct" className="block text-[11px] font-medium text-zinc-400">
                              Budget Remaining (%)
                            </label>
                            <input
                              id="ov-pct"
                              type="number"
                              value={overrideBudgetPct}
                              onChange={(e) => setOverrideBudgetPct(e.target.value)}
                              className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <label htmlFor="ov-cpm" className="block text-[11px] font-medium text-zinc-400">
                                CPM ($)
                              </label>
                              <input
                                id="ov-cpm"
                                type="number"
                                step="0.05"
                                value={overrideCpm}
                                onChange={(e) => setOverrideCpm(e.target.value)}
                                className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor="ov-max" className="block text-[11px] font-medium text-zinc-400">
                                Max/Clip ($)
                              </label>
                              <input
                                id="ov-max"
                                type="number"
                                value={overrideMaxPayout}
                                onChange={(e) => setOverrideMaxPayout(e.target.value)}
                                className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-mono-num text-zinc-100"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={savingCampaign}
                            className="h-9 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-40 text-xs font-medium shadow-sm cursor-pointer transition-colors"
                          >
                            {savingCampaign ? 'Saving...' : 'Save Campaign Override'}
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="rounded-xl studio-card divide-y divide-zinc-800/70 overflow-hidden">
                      {filteredCampaigns.length === 0 ? (
                        <div className="p-8 text-center text-xs text-zinc-500">
                          No cached campaigns match your search.
                        </div>
                      ) : (
                        filteredCampaigns.map((c) => (
                          <div
                            key={c.id}
                            className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-zinc-900/40 transition-colors"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                <span className="text-sm font-medium text-zinc-100">
                                  {c.title}
                                </span>
                                <span className="text-xs font-mono-num font-medium text-indigo-400">
                                  Score {c.opportunityScore}/100
                                </span>
                                <span
                                  className={`text-xs font-medium ${
                                    c.aiBanned ? 'text-rose-400' : 'text-emerald-400'
                                  }`}
                                >
                                  {c.aiBanned ? 'Original Footage Only' : 'AI Allowed'}
                                </span>
                              </div>
                              <div className="text-xs text-zinc-400 font-mono-num">
                                <span className="font-code text-[11px]">/{c.crCampaignId}</span> · CPM ${c.cpmRate} · Budget ${formatNumber(c.budgetRemaining)} (
                                {c.budgetRemainingPercent ?? 0}%) · Top-5 threshold{' '}
                                {formatNumber(c.viewsToBeatTop5)} views
                              </div>
                              {c.mandatoryHashtags.length > 0 && (
                                <div className="text-xs text-zinc-500 font-code">
                                  {c.mandatoryHashtags.join(' ')}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditCampaign(c)}
                                className="h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 cursor-pointer transition-colors"
                              >
                                Edit Brief
                              </button>
                              {confirmDeleteCampaignId === c.id ? (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCampaign(c.id)}
                                    className="h-8 px-3 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-xs font-medium cursor-pointer transition-colors"
                                  >
                                    Confirm Purge
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteCampaignId(null)}
                                    className="text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCampaignId(c.id)}
                                  className="h-8 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-xs font-medium text-rose-400 cursor-pointer transition-colors"
                                >
                                  Purge
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* LIVE FEED & SHOWCASE TAB */}
                {activeTab === 'showcase' && (
                  <div className="space-y-5 animate-studio-enter">
                    {/* Quick Showcase Analyzer Card */}
                    <section className="rounded-xl bg-[#111113] border border-zinc-800 p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100 flex items-center gap-2">
                            <Radio className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                            <span>Quick Showcase Analyzer</span>
                          </h3>
                          <p className="text-xs text-zinc-400">
                            Run the full brief &amp; 6-hour cache pipeline on any Content Rewards URL and publish sanitized results directly to the Landing Page live stream.
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1.5">
                          <Sparkles className="w-3 h-3" strokeWidth={1.75} />
                          <span>Public Privacy Safe</span>
                        </span>
                      </div>

                      {isFullAdmin ? (
                        <form onSubmit={handlePublishShowcase} className="space-y-3">
                          <div className="flex flex-col sm:flex-row gap-2.5">
                            <input
                              type="url"
                              required
                              value={showcaseUrl}
                              onChange={(e) => setShowcaseUrl(e.target.value)}
                              placeholder="https://contentrewards.com/c/campaigns/..."
                              aria-label="Showcase campaign URL"
                              className="flex-1 h-10 px-3.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs font-code text-zinc-100 placeholder:text-zinc-600"
                            />
                            <button
                              type="submit"
                              disabled={publishingShowcase}
                              className="h-10 px-4 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white disabled:opacity-40 text-xs font-medium inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer whitespace-nowrap transition-colors shrink-0"
                            >
                              {publishingShowcase ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                                  <span>Analyzing &amp; Publishing...</span>
                                </>
                              ) : (
                                <>
                                  <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  <span>Analyze &amp; Publish to Landing</span>
                                </>
                              )}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-5 text-xs text-zinc-400">
                            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={showcasePinToTop}
                                onChange={(e) => setShowcasePinToTop(e.target.checked)}
                                className="rounded border-zinc-700 bg-[#09090B] accent-zinc-100"
                              />
                              <span>Pin as Featured Showcase at top of feed</span>
                            </label>
                            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={showcaseForceRefresh}
                                onChange={(e) => setShowcaseForceRefresh(e.target.checked)}
                                className="rounded border-zinc-700 bg-[#09090B] accent-zinc-100"
                              />
                              <span>Bypass 6-hour shared cache</span>
                            </label>
                          </div>
                        </form>
                      ) : (
                        <p className="text-xs text-zinc-500">
                          Full Admin access is required to publish or moderate showcase feed entries.
                        </p>
                      )}
                    </section>

                    {/* Live Feed Moderation Table */}
                    <section className="rounded-xl bg-[#111113] border border-zinc-800 overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <h3 className="text-sm font-semibold tracking-tight text-zinc-100">
                            Live Feed Moderation Table
                          </h3>
                          <p className="text-[11px] text-zinc-500">
                            Capped at latest 30 entries. Only sanitized campaign titles, URLs, CPM, rules count, and timestamps are exposed on Landing.
                          </p>
                        </div>
                        <span className="px-2.5 py-0.5 rounded-md bg-[#09090B] border border-zinc-800 text-[11px] font-mono-num text-zinc-300">
                          {(overview.publicAuditFeed || []).length} / 30 entries
                        </span>
                      </div>

                      {(overview.publicAuditFeed || []).length === 0 ? (
                        <div className="p-8 text-center text-xs text-zinc-500">
                          No live audited campaigns published yet. Analyze a campaign above or run a workspace audit to populate the feed.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-zinc-800 bg-[#09090B] text-[11px] uppercase tracking-wider text-zinc-500">
                                <th className="py-2.5 px-4 font-medium">Campaign</th>
                                <th className="py-2.5 px-3 font-medium">CPM</th>
                                <th className="py-2.5 px-3 font-medium">Timestamp</th>
                                <th className="py-2.5 px-3 font-medium">Source</th>
                                <th className="py-2.5 px-3 font-medium">Visibility</th>
                                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-800/70">
                              {(overview.publicAuditFeed || []).map((item) => {
                                const isBusy = busyFeedId === item.id;
                                return (
                                  <tr key={item.id} className="hover:bg-zinc-900/40 transition-colors">
                                    <td className="py-3 px-4 max-w-xs">
                                      <div className="flex items-center gap-2">
                                        {item.isFeatured && (
                                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/25 text-[10px] font-medium text-indigo-300 shrink-0">
                                            <Pin className="w-2.5 h-2.5" strokeWidth={1.75} />
                                            <span>Pinned</span>
                                          </span>
                                        )}
                                        <span className="font-medium text-zinc-100 truncate">
                                          {item.campaignTitle}
                                        </span>
                                      </div>
                                      <div className="text-[11px] font-code text-zinc-500 truncate mt-0.5">
                                        {item.rulesCount} rules &middot; /{item.campaignSlug}
                                      </div>
                                    </td>
                                    <td className="py-3 px-3 whitespace-nowrap">
                                      <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 font-mono-num text-[11px] font-medium text-emerald-400">
                                        ${item.cpmRate.toFixed(2)} / 1K
                                      </span>
                                    </td>
                                    <td
                                      className="py-3 px-3 font-mono-num text-zinc-400 whitespace-nowrap"
                                      title={formatDateTime(item.analyzedAt)}
                                    >
                                      {formatRelativeTime(item.analyzedAt)}
                                    </td>
                                    <td className="py-3 px-3 whitespace-nowrap">
                                      <span
                                        className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                                          item.source === 'admin_showcase'
                                            ? 'bg-zinc-100/10 border-zinc-600 text-zinc-200'
                                            : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                                        }`}
                                      >
                                        {item.source === 'admin_showcase' ? 'Admin Showcase' : 'User Audit'}
                                      </span>
                                    </td>
                                    <td className="py-3 px-3 whitespace-nowrap">
                                      <span
                                        className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                                          item.hidden ? 'text-zinc-500' : 'text-emerald-400'
                                        }`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full ${
                                            item.hidden ? 'bg-zinc-600' : 'bg-emerald-400'
                                          }`}
                                        />
                                        <span>{item.hidden ? 'Hidden' : 'Live'}</span>
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 whitespace-nowrap text-right">
                                      {isFullAdmin ? (
                                        <div className="inline-flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              handleToggleFeedItem(item, {
                                                isFeatured: !item.isFeatured,
                                              })
                                            }
                                            title={item.isFeatured ? 'Unpin from top' : 'Pin to top'}
                                            className="h-7 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer transition-colors"
                                          >
                                            {item.isFeatured ? (
                                              <>
                                                <PinOff className="w-3 h-3 text-zinc-400" strokeWidth={1.75} />
                                                <span>Unpin</span>
                                              </>
                                            ) : (
                                              <>
                                                <Pin className="w-3 h-3 text-indigo-400" strokeWidth={1.75} />
                                                <span>Pin</span>
                                              </>
                                            )}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              handleToggleFeedItem(item, { hidden: !item.hidden })
                                            }
                                            title={item.hidden ? 'Show on Landing' : 'Hide from Landing'}
                                            className="h-7 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-200 inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer transition-colors"
                                          >
                                            {item.hidden ? (
                                              <>
                                                <Eye className="w-3 h-3 text-emerald-400" strokeWidth={1.75} />
                                                <span>Show</span>
                                              </>
                                            ) : (
                                              <>
                                                <EyeOff className="w-3 h-3 text-amber-400" strokeWidth={1.75} />
                                                <span>Hide</span>
                                              </>
                                            )}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => handleDeleteFeedItem(item)}
                                            aria-label={`Delete ${item.campaignTitle} from live feed`}
                                            className="h-7 w-7 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-400 inline-flex items-center justify-center disabled:opacity-40 cursor-pointer transition-colors"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                          </button>
                                        </div>
                                      ) : (
                                        <span className="text-[11px] text-zinc-600">View only</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>
                  </div>
                )}

                {/* LIVE SUPPORT TAB */}
                {activeTab === 'support' && (
                  <div className="space-y-4 animate-studio-enter">
                    {/* Header bar */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-base font-semibold text-zinc-100 tracking-tight">
                            Live Support Queue
                          </h2>
                          {openTicketsCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-300 text-xs font-mono-num font-medium">
                              {openTicketsCount} open tickets
                            </span>
                          )}
                          {unreadThreadsCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-mono-num font-medium">
                              {unreadThreadsCount} unread chats
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Resolve incoming creator support tickets, issue credit adjustments, and reply in live chat.
                        </p>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="inline-flex p-0.5 rounded-lg bg-[#111113] border border-zinc-800">
                          <button
                            type="button"
                            onClick={() => setSupportSubTab('tickets')}
                            className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                              supportSubTab === 'tickets'
                                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            <Ticket className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                            <span>Support Tickets ({supportTickets.length})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setSupportSubTab('chat')}
                            className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                              supportSubTab === 'chat'
                                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                                : 'text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                            <span>Live Chat ({supportThreads.length})</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            void fetchSupportThreads();
                            void loadOverview();
                          }}
                          className="h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>Refresh</span>
                        </button>
                      </div>
                    </div>

                    {supportSubTab === 'tickets' ? (
                      <div className="space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="inline-flex p-0.5 rounded-lg bg-[#111113] border border-zinc-800 self-start">
                            {(['all', 'open', 'resolved'] as const).map((status) => (
                              <button
                                key={status}
                                type="button"
                                onClick={() => setTicketStatusFilter(status)}
                                className={`px-3 py-1 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors ${
                                  ticketStatusFilter === status
                                    ? 'bg-zinc-800 text-zinc-100'
                                    : 'text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                {status} (
                                {status === 'all'
                                  ? supportTickets.length
                                  : supportTickets.filter((t) => t.status === status).length}
                                )
                              </button>
                            ))}
                          </div>

                          <div className="relative flex-1 max-w-sm">
                            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.75} />
                            <input
                              type="text"
                              value={supportSearch}
                              onChange={(e) => setSupportSearch(e.target.value)}
                              placeholder="Search ticket subject, email, or URL..."
                              className="w-full h-8 pl-8.5 pr-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-600 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-500"
                            />
                          </div>
                        </div>

                        {filteredSupportTickets.length === 0 ? (
                          <div className="rounded-xl studio-card p-10 text-center space-y-2">
                            <Ticket className="w-7 h-7 text-zinc-600 mx-auto" strokeWidth={1.5} />
                            <div className="text-xs font-medium text-zinc-300">
                              No support tickets in this view
                            </div>
                            <p className="text-[11px] text-zinc-500">
                              Tickets submitted from the workspace Support panel appear here immediately.
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {filteredSupportTickets.map((ticket) => {
                              const isExpanded = activeActionTicketId === ticket.id;
                              const isBusy = busyTicketId === ticket.id;
                              return (
                                <div
                                  key={ticket.id}
                                  className="rounded-xl studio-card p-4 space-y-3"
                                >
                                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                                    <div className="space-y-1 min-w-0">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-xs font-semibold text-zinc-100">
                                          {ticket.subject || ticket.category}
                                        </span>
                                        <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] font-mono uppercase text-zinc-400">
                                          {ticket.category}
                                        </span>
                                        <span
                                          className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                                            ticket.status === 'resolved'
                                              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                                              : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                                          }`}
                                        >
                                          {ticket.status === 'resolved' ? 'Resolved' : 'Open'}
                                        </span>
                                        {typeof ticket.creditAdjustmentDelta === 'number' &&
                                          ticket.creditAdjustmentDelta !== 0 && (
                                            <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono-num font-semibold text-emerald-300">
                                              Credit Adj:{' '}
                                              {ticket.creditAdjustmentDelta > 0
                                                ? `+${ticket.creditAdjustmentDelta}`
                                                : ticket.creditAdjustmentDelta}{' '}
                                              Cr
                                            </span>
                                          )}
                                      </div>

                                      <div className="text-[11px] text-zinc-400 font-code">
                                        {ticket.email} · {formatDateTime(ticket.updatedAt || ticket.createdAt)}
                                      </div>

                                      {ticket.campaignUrl && (
                                        <div className="text-[11px] font-code text-indigo-300 truncate">
                                          Campaign URL: {ticket.campaignUrl}
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          void handleTicketAction(ticket.id, {
                                            action: ticket.status === 'open' ? 'resolve' : 'reopen',
                                          })
                                        }
                                        className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
                                          ticket.status === 'open'
                                            ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30'
                                            : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800'
                                        }`}
                                      >
                                        {ticket.status === 'open' ? (
                                          <>
                                            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                            <span>Mark Resolved</span>
                                          </>
                                        ) : (
                                          <>
                                            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                                            <span>Reopen Ticket</span>
                                          </>
                                        )}
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (isExpanded) {
                                            setActiveActionTicketId(null);
                                          } else {
                                            setActiveActionTicketId(ticket.id);
                                            setTicketReplyDraft(ticket.adminReply || '');
                                            setTicketCreditDeltaDraft('');
                                            setTicketCreditReasonDraft('');
                                          }
                                        }}
                                        className="h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                      >
                                        <Coins className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                                        <span>Reply / Grant Credit Adjustment</span>
                                      </button>
                                    </div>
                                  </div>

                                  <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-3 text-xs text-zinc-200 whitespace-pre-wrap">
                                    {ticket.message}
                                  </div>

                                  {ticket.adminReply && (
                                    <div className="rounded-lg bg-indigo-500/5 border border-indigo-500/20 p-3 space-y-1 text-xs">
                                      <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                                        Latest Admin Response
                                      </div>
                                      <p className="text-zinc-200 whitespace-pre-wrap">
                                        {ticket.adminReply}
                                      </p>
                                    </div>
                                  )}

                                  {isExpanded && (
                                    <div className="rounded-lg bg-[#09090B] border border-zinc-700 p-3.5 space-y-3">
                                      <div className="space-y-1">
                                        <label className="block text-[11px] font-medium text-zinc-300">
                                          Admin Reply Message
                                        </label>
                                        <textarea
                                          rows={2}
                                          value={ticketReplyDraft}
                                          onChange={(e) => setTicketReplyDraft(e.target.value)}
                                          placeholder="Write your reply to the creator..."
                                          className="w-full p-2.5 rounded-lg bg-[#111113] border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600 resize-none"
                                        />
                                      </div>

                                      {isFullAdmin && (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                          <div className="space-y-1">
                                            <label className="block text-[11px] font-medium text-zinc-300">
                                              Credit Adjustment (+/- Credits, optional)
                                            </label>
                                            <input
                                              type="number"
                                              value={ticketCreditDeltaDraft}
                                              onChange={(e) => setTicketCreditDeltaDraft(e.target.value)}
                                              placeholder="e.g. 25"
                                              className="w-full h-8 px-2.5 rounded-lg bg-[#111113] border border-zinc-800 text-xs font-mono-num text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                                            />
                                          </div>
                                          <div className="space-y-1">
                                            <label className="block text-[11px] font-medium text-zinc-300">
                                              Ledger Reason (optional)
                                            </label>
                                            <input
                                              type="text"
                                              value={ticketCreditReasonDraft}
                                              onChange={(e) => setTicketCreditReasonDraft(e.target.value)}
                                              placeholder="Support goodwill refund"
                                              className="w-full h-8 px-2.5 rounded-lg bg-[#111113] border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                                            />
                                          </div>
                                        </div>
                                      )}

                                      <div className="flex items-center justify-end gap-2">
                                        <button
                                          type="button"
                                          onClick={() => setActiveActionTicketId(null)}
                                          className="h-8 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="button"
                                          disabled={
                                            isBusy ||
                                            (!ticketReplyDraft.trim() &&
                                              (!ticketCreditDeltaDraft.trim() ||
                                                Number(ticketCreditDeltaDraft) === 0))
                                          }
                                          onClick={() => {
                                            const delta = ticketCreditDeltaDraft.trim()
                                              ? Math.round(Number(ticketCreditDeltaDraft))
                                              : 0;
                                            void handleTicketAction(ticket.id, {
                                              action: 'reply_and_adjust',
                                              replyText: ticketReplyDraft.trim() || undefined,
                                              creditDelta: Number.isFinite(delta) ? delta : 0,
                                              creditReason: ticketCreditReasonDraft.trim() || undefined,
                                            });
                                          }}
                                          className="h-8 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                                        >
                                          {isBusy ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                                          ) : (
                                            <Send className="w-3.5 h-3.5" strokeWidth={2} />
                                          )}
                                          <span>Send &amp; Apply</span>
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ) : (
                    /* Split View Container */
                    <div className="grid grid-cols-1 lg:grid-cols-12 rounded-xl border border-zinc-800 bg-[#111113] overflow-hidden h-[640px]">
                      {/* Left: Thread List (4 cols) */}
                      <div className="lg:col-span-4 xl:col-span-4 border-b lg:border-b-0 lg:border-r border-zinc-800 flex flex-col bg-[#111113] min-h-0">
                        {/* Search and Filter */}
                        <div className="p-3 border-b border-zinc-800/80 space-y-2 shrink-0">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={supportSearch}
                              onChange={(e) => setSupportSearch(e.target.value)}
                              placeholder="Search creator or topic..."
                              className="w-full h-8 pl-8 pr-3 bg-zinc-900/90 border border-zinc-800 rounded-lg text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-600 transition-colors"
                            />
                          </div>

                          <div className="flex items-center gap-1">
                            {(['all', 'open', 'resolved'] as const).map((filter) => {
                              const isActive = supportStatusFilter === filter;
                              const count =
                                filter === 'all'
                                  ? supportThreads.length
                                  : filter === 'open'
                                  ? supportThreads.filter((t) => t.status === 'open').length
                                  : supportThreads.filter((t) => t.status === 'resolved').length;
                              return (
                                <button
                                  key={filter}
                                  type="button"
                                  onClick={() => setSupportStatusFilter(filter)}
                                  className={`flex-1 h-7 rounded-md text-[11px] font-medium capitalize cursor-pointer transition-colors flex items-center justify-center gap-1 ${
                                    isActive
                                      ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
                                  }`}
                                >
                                  <span>{filter}</span>
                                  <span className="text-[10px] opacity-70 font-mono-num">({count})</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Thread items list */}
                        <div className="flex-1 overflow-y-auto divide-y divide-zinc-800/60 p-1.5 space-y-1">
                          {filteredSupportThreads.length === 0 ? (
                            <div className="py-12 px-4 text-center">
                              <MessageSquare className="w-6 h-6 text-zinc-600 mx-auto mb-2" strokeWidth={1.5} />
                              <p className="text-xs text-zinc-400 font-medium">No threads found</p>
                              <p className="text-[11px] text-zinc-500 mt-0.5">
                                {supportSearch || supportStatusFilter !== 'all'
                                  ? 'Try adjusting search or status filters.'
                                  : 'New support requests from creators will appear here in real-time.'}
                              </p>
                            </div>
                          ) : (
                            filteredSupportThreads.map((thread) => {
                              const isSelected = activeThread?.id === thread.id;
                              const lastMsg = thread.messages[thread.messages.length - 1];
                              const isUnread = thread.unreadByAdmin;

                              return (
                                <div
                                  key={thread.id}
                                  onClick={() => setActiveThreadId(thread.id)}
                                  className={`p-3 rounded-lg cursor-pointer transition-all border ${
                                    isSelected
                                      ? 'bg-zinc-800/80 border-zinc-700 text-zinc-100 shadow-sm'
                                      : 'bg-[#111113] hover:bg-zinc-900/80 border-zinc-800/70 text-zinc-300'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2 mb-1.5">
                                    <div className="flex items-center gap-2 min-w-0">
                                      {isUnread && (
                                        <span
                                          className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                                          title="Unread user message"
                                        />
                                      )}
                                      <span className="text-xs font-semibold text-zinc-100 truncate">
                                        {thread.userName || thread.userEmail.split('@')[0]}
                                      </span>
                                    </div>
                                    <span className="text-[10px] text-zinc-500 font-mono shrink-0">
                                      {formatRelativeTime(thread.updatedAt)}
                                    </span>
                                  </div>

                                  <div className="text-[11px] text-zinc-400 truncate mb-1">
                                    {thread.userEmail}
                                  </div>

                                  <p className="text-xs text-zinc-400 line-clamp-1 mb-2 font-normal">
                                    {lastMsg ? lastMsg.text : 'No messages'}
                                  </p>

                                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.04]">
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400 uppercase font-mono tracking-wider">
                                      {thread.category}
                                    </span>
                                    <span
                                      className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                        thread.status === 'open'
                                          ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                          : 'bg-zinc-800 text-zinc-400 border border-zinc-700/50'
                                      }`}
                                    >
                                      {thread.status === 'open' ? 'Open' : 'Resolved'}
                                    </span>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>

                      {/* Right: Active Conversation + Reply (8 cols) */}
                      <div className="lg:col-span-8 xl:col-span-8 flex flex-col bg-[#09090B] min-h-0">
                        {activeThread ? (
                          <>
                            {/* Thread header */}
                            <div className="p-3.5 px-4 border-b border-zinc-800/80 bg-[#111113] flex flex-wrap items-center justify-between gap-3 shrink-0">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h3 className="text-sm font-semibold text-zinc-100 truncate">
                                    {activeThread.userName
                                      ? `${activeThread.userName} (${activeThread.userEmail})`
                                      : activeThread.userEmail}
                                  </h3>
                                  <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                                    {activeThread.category}
                                  </span>
                                  <span
                                    className={`text-[10px] font-medium px-2 py-0.5 rounded ${
                                      activeThread.status === 'open'
                                        ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                        : 'bg-zinc-800 text-zinc-400 border border-zinc-700/50'
                                    }`}
                                  >
                                    {activeThread.status === 'open' ? 'Open' : 'Resolved'}
                                  </span>
                                </div>
                                <p className="text-[11px] text-zinc-500 mt-0.5">
                                  Last active {formatDateTime(activeThread.updatedAt)} · {activeThread.messages.length} messages
                                </p>
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={updatingThreadId === activeThread.id}
                                  onClick={() => handleToggleThreadStatus(activeThread.id, activeThread.status)}
                                  className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${
                                    activeThread.status === 'open'
                                      ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20'
                                      : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700'
                                  }`}
                                >
                                  {activeThread.status === 'open' ? (
                                    <>
                                      <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                      <span>Mark Resolved</span>
                                    </>
                                  ) : (
                                    <>
                                      <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                                      <span>Reopen Thread</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  disabled={updatingThreadId === activeThread.id}
                                  onClick={() => handleDeleteThread(activeThread.id)}
                                  aria-label="Delete support thread"
                                  className="h-8 w-8 rounded-lg bg-zinc-900 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-400 border border-zinc-800 inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                                >
                                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                </button>
                              </div>
                            </div>

                            {/* Chat Messages Timeline */}
                            <div className="flex-1 overflow-y-auto p-4 space-y-3">
                              <div className="text-center my-2">
                                <span className="inline-block px-3 py-1 rounded-full bg-zinc-900 border border-zinc-800/80 text-[10px] text-zinc-500 font-mono">
                                  Thread started · {formatDateTime(activeThread.messages[0]?.createdAt || activeThread.updatedAt)}
                                </span>
                              </div>

                              {activeThread.messages.map((msg) => {
                                const isAdmin = msg.sender === 'admin';
                                return (
                                  <div
                                    key={msg.id}
                                    className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}
                                  >
                                    <div className="flex items-center gap-1.5 mb-1 px-1">
                                      <span className="text-[10px] font-medium text-zinc-400">
                                        {isAdmin ? 'Clipfy Support (You)' : (activeThread.userName || activeThread.userEmail)}
                                      </span>
                                      <span className="text-[10px] text-zinc-600 font-mono">
                                        {formatDateTime(msg.createdAt)}
                                      </span>
                                    </div>
                                    <div
                                      className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                                        isAdmin
                                          ? 'bg-zinc-800/90 text-zinc-100 border-zinc-700/80 rounded-tr-sm shadow-sm'
                                          : 'bg-[#111113] text-zinc-200 border-zinc-800 rounded-tl-sm'
                                      }`}
                                    >
                                      <p className="whitespace-pre-wrap select-text">{msg.text}</p>
                                    </div>
                                  </div>
                                );
                              })}
                              <div ref={liveSupportChatEndRef} />
                            </div>

                            {/* Bottom Reply Bar */}
                            <form
                              onSubmit={handleAdminReply}
                              className="p-3 border-t border-zinc-800/80 bg-[#111113] shrink-0"
                            >
                              <div className="flex gap-2">
                                <textarea
                                  rows={2}
                                  value={threadReplyText}
                                  onChange={(e) => setThreadReplyText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                      e.preventDefault();
                                      void handleAdminReply();
                                    }
                                  }}
                                  placeholder={`Reply to ${activeThread.userEmail}... (Enter to send, Shift + Enter for new line)`}
                                  className="flex-1 bg-zinc-900/90 border border-zinc-800 rounded-lg p-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-600 resize-none transition-colors"
                                />
                                <button
                                  type="submit"
                                  disabled={!threadReplyText.trim() || sendingReply}
                                  className="px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer transition-colors shadow-sm self-end h-10 shrink-0"
                                >
                                  {sendingReply ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Send className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  )}
                                  <span>Send</span>
                                </button>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-zinc-500 mt-2 px-0.5">
                                <span>Responses appear live in the creator&apos;s support widget.</span>
                                <span className="font-mono text-[10px]">Markdown / multiline supported</span>
                              </div>
                            </form>
                          </>
                        ) : (
                          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                            <LifeBuoy className="w-10 h-10 text-zinc-600 mb-3" strokeWidth={1.5} />
                            <h4 className="text-sm font-semibold text-zinc-200">No Conversation Selected</h4>
                            <p className="text-xs text-zinc-400 max-w-sm mt-1">
                              Select a support thread on the left to review creator tickets, reply in real-time, or resolve inquiries.
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                    )}
                  </div>
                )}

                {/* USER ANALYTICS TAB (CONSENT-GATED TELEMETRY) */}
                {activeTab === 'analytics' && (
                  <div className="space-y-5 animate-studio-enter">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                          <BarChart3 className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                          <span>Consent-Gated User Analytics</span>
                        </h3>
                        <p className="text-xs text-zinc-400">
                          Tracks funnel conversion, feature usage, and top audited URLs strictly for visitors who selected Accept All in Cookie Preferences.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void loadTelemetry()}
                        disabled={telemetryLoading}
                        className="h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 self-start sm:self-auto shrink-0 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-emerald-400 ${telemetryLoading ? 'animate-spin' : ''}`}
                          strokeWidth={1.75}
                        />
                        <span>Refresh Analytics</span>
                      </button>
                    </div>

                    {telemetryError && (
                      <div
                        role="alert"
                        className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-400"
                      >
                        {telemetryError}
                      </div>
                    )}

                    {telemetryLoading && !telemetrySummary ? (
                      <div className="py-16 flex items-center justify-center gap-2 text-xs text-zinc-400">
                        <Loader2 className="w-4 h-4 animate-spin text-emerald-400" strokeWidth={1.75} />
                        <span>Loading funnel analytics...</span>
                      </div>
                    ) : telemetrySummary ? (
                      <>
                        {/* 4 KPI Cards */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div className="p-4 rounded-xl studio-card space-y-1.5">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                              <span>Consent Acceptance</span>
                            </div>
                            <div className="text-2xl font-semibold tracking-tight font-mono-num text-emerald-400">
                              {telemetrySummary.consentStats.acceptanceRatePercent.toLocaleString('en-US')}%
                            </div>
                            <div className="text-xs text-zinc-500 font-mono-num">
                              {formatNumber(telemetrySummary.consentStats.acceptedAll)} accept all &middot;{' '}
                              {formatNumber(telemetrySummary.consentStats.essentialOnly)} essential
                            </div>
                          </div>

                          <div className="p-4 rounded-xl studio-card space-y-1.5">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400" strokeWidth={1.75} />
                              <span>Onboarding Completions</span>
                            </div>
                            <div className="text-2xl font-semibold tracking-tight font-mono-num text-zinc-100">
                              {formatNumber(telemetrySummary.kpis.onboardingCompletions)}
                            </div>
                            <div className="text-xs text-zinc-500 font-mono-num">
                              {formatNumber(telemetrySummary.kpis.uniqueSessions)} consented sessions
                            </div>
                          </div>

                          <div className="p-4 rounded-xl studio-card space-y-1.5">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                              <TrendingUp className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                              <span>Campaigns Audited</span>
                            </div>
                            <div className="text-2xl font-semibold tracking-tight font-mono-num text-zinc-100">
                              {formatNumber(telemetrySummary.kpis.campaignsAudited)}
                            </div>
                            <div className="text-xs text-zinc-500 font-mono-num">
                              {formatNumber(telemetrySummary.kpis.totalEvents)} tracked events
                            </div>
                          </div>

                          <div className="p-4 rounded-xl studio-card space-y-1.5">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                              <CreditCard className="w-3.5 h-3.5 text-amber-400" strokeWidth={1.75} />
                              <span>Pro Checkout Clicks</span>
                            </div>
                            <div className="text-2xl font-semibold tracking-tight font-mono-num text-zinc-100">
                              {formatNumber(telemetrySummary.kpis.proCheckoutClicks)}
                            </div>
                            <div className="text-xs text-zinc-500 font-mono-num">
                              Pro &amp; Agency upgrade intent
                            </div>
                          </div>
                        </div>

                        {/* Funnel Bars + Top Features & Top URLs */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                          <div className="lg:col-span-7 p-4 sm:p-5 rounded-xl studio-card space-y-4">
                            <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
                              <div>
                                <h4 className="text-xs font-semibold text-zinc-100">
                                  9-Step Creator Funnel Conversion
                                </h4>
                                <p className="text-[11px] text-zinc-500">
                                  Share of consented sessions reaching each milestone relative to landing views.
                                </p>
                              </div>
                              <span className="text-[11px] font-mono-num text-zinc-500">
                                {formatNumber(telemetrySummary.kpis.uniqueSessions)} sessions
                              </span>
                            </div>

                            <div className="space-y-2.5">
                              {telemetrySummary.funnel.map((step, idx) => (
                                <div key={step.eventName} className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="font-mono-num text-[11px] text-zinc-500 w-5 shrink-0">
                                        {idx + 1}.
                                      </span>
                                      <span className="font-medium text-zinc-200 truncate">
                                        {step.label}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0 font-mono-num text-[11px]">
                                      <span className="text-zinc-400">
                                        {formatNumber(step.count)} events
                                      </span>
                                      <span className="text-zinc-500">
                                        ({formatNumber(step.uniqueSessions)} sess)
                                      </span>
                                      <span className="text-emerald-400 font-semibold w-10 text-right">
                                        {step.conversionFromTopPercent}%
                                      </span>
                                    </div>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-zinc-900 overflow-hidden">
                                    <div
                                      style={{
                                        width: `${
                                          step.count > 0
                                            ? Math.max(4, Math.min(100, step.conversionFromTopPercent))
                                            : 0
                                        }%`,
                                      }}
                                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-300"
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="lg:col-span-5 space-y-4">
                            {/* Top Used Features */}
                            <div className="p-4 sm:p-5 rounded-xl studio-card space-y-3">
                              <h4 className="text-xs font-semibold text-zinc-100 border-b border-zinc-800/80 pb-2.5">
                                Top Used Features
                              </h4>
                              {telemetrySummary.topFeatures.length === 0 ? (
                                <p className="text-xs text-zinc-500 py-2">
                                  No feature events recorded yet.
                                </p>
                              ) : (
                                <div className="space-y-2.5">
                                  {(() => {
                                    const maxFeatureCount = Math.max(
                                      1,
                                      ...telemetrySummary.topFeatures.map((f) => f.count)
                                    );
                                    return telemetrySummary.topFeatures.map((item) => {
                                      const pct = Math.round((item.count / maxFeatureCount) * 100);
                                      return (
                                        <div key={item.eventName} className="space-y-1">
                                          <div className="flex items-center justify-between gap-2 text-xs">
                                            <span className="text-zinc-200 font-medium truncate">
                                              {item.feature}
                                            </span>
                                            <span className="font-mono-num text-[11px] text-zinc-300 shrink-0">
                                              {formatNumber(item.count)}
                                            </span>
                                          </div>
                                          <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                                            <div
                                              style={{
                                                width: `${item.count > 0 ? Math.max(6, pct) : 0}%`,
                                              }}
                                              className="h-full rounded-full bg-indigo-400"
                                            />
                                          </div>
                                        </div>
                                      );
                                    });
                                  })()}
                                </div>
                              )}
                            </div>

                            {/* Most Analyzed Campaign URLs */}
                            <div className="p-4 sm:p-5 rounded-xl studio-card space-y-3">
                              <h4 className="text-xs font-semibold text-zinc-100 border-b border-zinc-800/80 pb-2.5">
                                Most Analyzed Campaign URLs
                              </h4>
                              {telemetrySummary.topCampaignUrls.length === 0 ? (
                                <p className="text-xs text-zinc-500 py-2">
                                  No consented campaign_analyzed events recorded yet.
                                </p>
                              ) : (
                                <div className="divide-y divide-zinc-800/70">
                                  {telemetrySummary.topCampaignUrls.map((row) => (
                                    <div
                                      key={row.url}
                                      className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs"
                                    >
                                      <div className="min-w-0 space-y-0.5">
                                        <div className="font-medium text-zinc-200 truncate">
                                          {row.title || row.url}
                                        </div>
                                        <a
                                          href={row.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="text-[11px] font-code text-zinc-500 hover:text-zinc-300 inline-flex items-center gap-1 max-w-full truncate"
                                        >
                                          <span className="truncate">{row.url}</span>
                                          <ExternalLink className="w-2.5 h-2.5 shrink-0" strokeWidth={1.75} />
                                        </a>
                                      </div>
                                      <div className="text-right shrink-0">
                                        <div className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 font-mono-num text-[11px] font-semibold text-emerald-400">
                                          {formatNumber(row.count)}x
                                        </div>
                                        <div className="text-[10px] font-mono-num text-zinc-500 mt-0.5">
                                          {formatRelativeTime(row.lastAnalyzedAt)}
                                        </div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Filterable Live 30-Event User Stream */}
                        <div className="rounded-xl studio-card overflow-hidden">
                          <div className="p-4 border-b border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                              <h4 className="text-xs font-semibold text-zinc-100">
                                Live User Stream (Latest 30 Events)
                              </h4>
                              <p className="text-[11px] text-zinc-500">
                                Filter consented session telemetry by funnel milestone.
                              </p>
                            </div>
                            <select
                              aria-label="Filter live telemetry events"
                              value={telemetryEventFilter}
                              onChange={(e) =>
                                setTelemetryEventFilter(
                                  e.target.value as 'all' | TelemetryEventName
                                )
                              }
                              className="h-8 px-2.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-200"
                            >
                              <option value="all">All Event Types</option>
                              <option value="landing_view">landing_view</option>
                              <option value="quick_try_clicked">quick_try_clicked</option>
                              <option value="onboarding_step_viewed">onboarding_step_viewed</option>
                              <option value="onboarding_completed">onboarding_completed</option>
                              <option value="campaign_analyzed">campaign_analyzed</option>
                              <option value="hook_studio_generated">hook_studio_generated</option>
                              <option value="rejection_shield_run">rejection_shield_run</option>
                              <option value="slice_chat_sent">slice_chat_sent</option>
                              <option value="pro_checkout_clicked">pro_checkout_clicked</option>
                            </select>
                          </div>

                          {filteredTelemetryEvents.length === 0 ? (
                            <div className="p-8 text-center text-xs text-zinc-500">
                              No consented telemetry events match this filter yet.
                            </div>
                          ) : (
                            <div className="divide-y divide-zinc-800/70">
                              {filteredTelemetryEvents.map((ev) => {
                                const metaEntries = ev.metadata
                                  ? Object.entries(ev.metadata).slice(0, 4)
                                  : [];
                                return (
                                  <div
                                    key={ev.id}
                                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-zinc-900/40 transition-colors"
                                  >
                                    <div className="space-y-1 min-w-0">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 font-code text-[11px] font-medium text-emerald-300">
                                          {ev.eventName}
                                        </span>
                                        <span className="font-code text-[11px] text-zinc-400">
                                          {ev.page}
                                        </span>
                                        <span className="text-[11px] text-zinc-500">
                                          {ev.userEmail || `Session ${ev.sessionId.slice(0, 8)}`}
                                        </span>
                                      </div>
                                      {metaEntries.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-code text-zinc-500">
                                          {metaEntries.map(([k, v]) => (
                                            <span key={k} className="truncate max-w-[240px]">
                                              {k}={String(v)}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                    <div className="text-right shrink-0 font-mono-num text-[11px] text-zinc-500">
                                      <div>{formatDateTime(ev.timestamp)}</div>
                                      <div>{formatRelativeTime(ev.timestamp)}</div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </>
                    ) : null}
                  </div>
                )}

                {/* MAINTENANCE CONTROL TAB */}
                {activeTab === 'maintenance' && isFullAdmin && (
                  <div className="space-y-5 animate-studio-enter">
                    {/* 1-Click Mode Switcher */}
                    <section className="rounded-xl studio-card p-5 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <Wrench className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                            <h3 className="text-sm font-semibold text-zinc-100">
                              Studio Maintenance Control
                            </h3>
                          </div>
                          <p className="mt-1 text-xs text-zinc-400">
                            Switch studio availability in 1 click without redeploying. Authenticated Admin sessions always bypass Full Studio Lock.
                          </p>
                        </div>
                        {overview.maintenanceConfig?.updatedAt && (
                          <div className="text-[11px] font-mono-num text-zinc-500 text-right">
                            <div>Updated {formatDateTime(overview.maintenanceConfig.updatedAt)}</div>
                            {overview.maintenanceConfig.updatedBy && (
                              <div>by {overview.maintenanceConfig.updatedBy}</div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <button
                          type="button"
                          disabled={savingMaintenance}
                          onClick={() => void handleSaveMaintenance({ mode: 'off' })}
                          className={`p-4 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            currentMaintenanceMode === 'off'
                              ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                              : 'bg-[#09090B] border-zinc-800 hover:border-zinc-700 text-zinc-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                              <CheckCircle2
                                className={`w-3.5 h-3.5 ${
                                  currentMaintenanceMode === 'off'
                                    ? 'text-emerald-400'
                                    : 'text-zinc-500'
                                }`}
                                strokeWidth={1.75}
                              />
                              <span>Live (Off)</span>
                            </span>
                            {currentMaintenanceMode === 'off' && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-medium">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">
                            All landing pages, brief scrapers, and workspace tools operate normally.
                          </p>
                        </button>

                        <button
                          type="button"
                          disabled={savingMaintenance}
                          onClick={() => void handleSaveMaintenance({ mode: 'banner' })}
                          className={`p-4 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            currentMaintenanceMode === 'banner'
                              ? 'bg-emerald-500/10 border-emerald-500/40 text-zinc-100'
                              : 'bg-[#09090B] border-zinc-800 hover:border-zinc-700 text-zinc-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                              <Megaphone
                                className={`w-3.5 h-3.5 ${
                                  currentMaintenanceMode === 'banner'
                                    ? 'text-emerald-400'
                                    : 'text-zinc-500'
                                }`}
                                strokeWidth={1.75}
                              />
                              <span>Soft Banner</span>
                            </span>
                            {currentMaintenanceMode === 'banner' && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-medium">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">
                            Shows a sleek non-blocking notice &amp; ETA strip across Landing and Workspace.
                          </p>
                        </button>

                        <button
                          type="button"
                          disabled={savingMaintenance}
                          onClick={() => void handleSaveMaintenance({ mode: 'full' })}
                          className={`p-4 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                            currentMaintenanceMode === 'full'
                              ? 'bg-amber-500/10 border-amber-500/40 text-zinc-100'
                              : 'bg-[#09090B] border-zinc-800 hover:border-zinc-700 text-zinc-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                              <Lock
                                className={`w-3.5 h-3.5 ${
                                  currentMaintenanceMode === 'full'
                                    ? 'text-amber-300'
                                    : 'text-zinc-500'
                                }`}
                                strokeWidth={1.75}
                              />
                              <span>Full Studio Lock</span>
                            </span>
                            {currentMaintenanceMode === 'full' && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-medium">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">
                            Locks non-admin traffic to the 3D calibration screen while keeping auth, admin, and webhooks online.
                          </p>
                        </button>
                      </div>
                    </section>

                    {/* Copy & ETA Presets */}
                    <section className="rounded-xl studio-card p-5 space-y-4">
                      <div>
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                          Calibration Messaging &amp; Live ETA
                        </h4>
                        <p className="mt-1 text-xs text-zinc-500">
                          Customize the headline, visitor message, and live countdown displayed during Soft Banner or Full Studio Lock.
                        </p>
                      </div>

                      <div className="space-y-3">
                        <div>
                          <label
                            htmlFor="maintenance-headline-input"
                            className="block text-xs font-medium text-zinc-300 mb-1.5"
                          >
                            Headline (shown on Full Studio Lock)
                          </label>
                          <input
                            id="maintenance-headline-input"
                            type="text"
                            maxLength={140}
                            value={maintenanceHeadlineDraft}
                            onChange={(e) => setMaintenanceHeadlineDraft(e.target.value)}
                            placeholder="SLICE is calibrating studio engines"
                            className="w-full h-9 px-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-emerald-500/60 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="maintenance-message-input"
                            className="block text-xs font-medium text-zinc-300 mb-1.5"
                          >
                            Visitor &amp; Banner Message
                          </label>
                          <textarea
                            id="maintenance-message-input"
                            rows={3}
                            maxLength={500}
                            value={maintenanceMessageDraft}
                            onChange={(e) => setMaintenanceMessageDraft(e.target.value)}
                            placeholder="We are upgrading campaign scrapers and AI audit pipelines. All tracked clips and credits remain safe."
                            className="w-full p-3 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-emerald-500/60 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600 resize-y"
                          />
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 mr-1">
                              <Clock className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                              <span>Quick ETA:</span>
                            </span>
                            {[
                              { label: '+15m', minutes: 15 },
                              { label: '+30m', minutes: 30 },
                              { label: '+1h', minutes: 60 },
                            ].map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                disabled={savingMaintenance}
                                onClick={() => {
                                  const nextIso = new Date(
                                    Date.now() + preset.minutes * 60 * 1000
                                  ).toISOString();
                                  setMaintenanceEtaDraft(nextIso);
                                  void handleSaveMaintenance({
                                    headline: maintenanceHeadlineDraft,
                                    message: maintenanceMessageDraft,
                                    etaIso: nextIso,
                                  });
                                }}
                                className="h-8 px-2.5 rounded-lg bg-[#09090B] hover:bg-zinc-900 border border-zinc-800 hover:border-emerald-500/40 text-xs font-mono-num text-zinc-200 cursor-pointer disabled:opacity-50 transition-colors"
                              >
                                {preset.label}
                              </button>
                            ))}
                            <button
                              type="button"
                              disabled={savingMaintenance || !maintenanceEtaDraft}
                              onClick={() => {
                                setMaintenanceEtaDraft(null);
                                void handleSaveMaintenance({
                                  headline: maintenanceHeadlineDraft,
                                  message: maintenanceMessageDraft,
                                  etaIso: null,
                                });
                              }}
                              className="h-8 px-2.5 rounded-lg bg-[#09090B] hover:bg-zinc-900 border border-zinc-800 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer disabled:opacity-40 transition-colors"
                            >
                              Clear ETA
                            </button>
                          </div>

                          <div className="flex items-center gap-3">
                            <span className="text-[11px] font-mono-num text-zinc-500">
                              {maintenanceEtaDraft
                                ? `Active ETA: ${formatDateTime(maintenanceEtaDraft)}`
                                : 'No ETA active'}
                            </span>
                            <button
                              type="button"
                              disabled={savingMaintenance}
                              onClick={() =>
                                void handleSaveMaintenance({
                                  headline: maintenanceHeadlineDraft,
                                  message: maintenanceMessageDraft,
                                  etaIso: maintenanceEtaDraft,
                                })
                              }
                              className="h-8 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#09090B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                            >
                              {savingMaintenance ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                              ) : (
                                <Check className="w-3.5 h-3.5" strokeWidth={2} />
                              )}
                              <span>Save Copy</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </section>

                    {/* Collected Reopen Notification Emails */}
                    <section className="rounded-xl studio-card p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Mail className="w-4 h-4 text-emerald-400" strokeWidth={1.75} />
                          <div>
                            <h4 className="text-xs font-semibold text-zinc-100">
                              Reopen Notification Waitlist (
                              {(overview.maintenanceConfig?.notifyEmails || []).length})
                            </h4>
                            <p className="text-[11px] text-zinc-500">
                              Visitor emails captured from the maintenance lock screen.
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleCopyNotifyEmails()}
                            disabled={
                              (overview.maintenanceConfig?.notifyEmails || []).length === 0
                            }
                            className="h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
                          >
                            {copiedNotifyEmails ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.75} />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-zinc-400" strokeWidth={1.75} />
                            )}
                            <span>{copiedNotifyEmails ? 'Copied' : 'Copy All'}</span>
                          </button>

                          {(overview.maintenanceConfig?.notifyEmails || []).length > 0 && (
                            confirmClearNotifyEmails ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingMaintenance}
                                  onClick={() =>
                                    void handleSaveMaintenance({ clearNotifyEmails: true })
                                  }
                                  className="h-8 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-xs font-medium text-rose-300 cursor-pointer disabled:opacity-50"
                                >
                                  Confirm Clear
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmClearNotifyEmails(false)}
                                  className="h-8 px-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmClearNotifyEmails(true)}
                                className="h-8 px-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-400 hover:text-rose-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                <span>Clear</span>
                              </button>
                            )
                          )}
                        </div>
                      </div>

                      {(overview.maintenanceConfig?.notifyEmails || []).length === 0 ? (
                        <div className="rounded-lg bg-[#09090B] border border-zinc-800/80 p-6 text-center text-xs text-zinc-500">
                          No visitor notification requests recorded yet.
                        </div>
                      ) : (
                        <div className="rounded-lg bg-[#09090B] border border-zinc-800 divide-y divide-zinc-800/70 max-h-64 overflow-y-auto">
                          {(overview.maintenanceConfig?.notifyEmails || []).map((entry) => (
                            <div
                              key={entry.email}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                            >
                              <span className="font-code text-zinc-200 truncate">
                                {entry.email}
                              </span>
                              <span className="font-mono-num text-[11px] text-zinc-500 shrink-0">
                                {formatDateTime(entry.createdAt)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                )}

                {/* AUDIT & LEDGER TAB */}
                {activeTab === 'logs' && (
                  <div className="space-y-4 animate-studio-enter">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="inline-flex p-1 rounded-lg bg-[#111113] border border-zinc-800 self-start">
                        <button
                          type="button"
                          onClick={() => setLogView('ledger')}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                            logView === 'ledger'
                              ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                              : 'text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          Credit Ledger ({ledgerCounts?.all ?? (overview.creditLedger || []).length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setLogView('activities')}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                            logView === 'activities'
                              ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                              : 'text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          System Audit Logs ({(overview.activities || []).length})
                        </button>
                        {isFullAdmin && (
                          <button
                            type="button"
                            onClick={() => setLogView('payouts')}
                            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                              logView === 'payouts'
                                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                                : payoutReviews.length > 0
                                ? 'text-amber-300 hover:text-amber-200'
                                : 'text-zinc-400 hover:text-zinc-100'
                            }`}
                          >
                            Payout Reviews ({payoutReviews.length})
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-1 sm:justify-end">
                        <div className="relative flex-1 max-w-sm">
                          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.75} />
                          <input
                            type="text"
                            value={logSearch}
                            onChange={(e) => setLogSearch(e.target.value)}
                            placeholder="Filter logs by email, type, or reason..."
                            aria-label="Filter audit logs"
                            className="w-full h-9 pl-8.5 pr-3 rounded-lg bg-[#111113] border border-zinc-800 focus:border-zinc-500 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                          />
                        </div>
                        {logView === 'ledger' && (
                          <button
                            type="button"
                            onClick={() => void loadLedger()}
                            disabled={ledgerLoading}
                            className="h-9 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 text-emerald-400 ${ledgerLoading ? 'animate-spin' : ''}`}
                              strokeWidth={1.75}
                            />
                            <span>Sync</span>
                          </button>
                        )}
                        {logView === 'payouts' && isFullAdmin && (
                          <button
                            type="button"
                            onClick={() => void loadPayoutReviews()}
                            disabled={payoutReviewsLoading}
                            className="h-9 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 text-emerald-400 ${payoutReviewsLoading ? 'animate-spin' : ''}`}
                              strokeWidth={1.75}
                            />
                            <span>Refresh Queue</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {logView === 'ledger' && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {(
                          [
                            { id: 'all', label: 'All Events' },
                            { id: 'spend', label: 'Spend' },
                            { id: 'refund', label: 'Refund' },
                            { id: 'referral', label: 'Referral Payout' },
                            { id: 'whop', label: 'Whop Billing' },
                            { id: 'admin', label: 'Admin / Grant' },
                          ] as const
                        ).map((opt) => {
                          const active = ledgerTypeFilter === opt.id;
                          const count = ledgerCounts?.[opt.id];
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setLedgerTypeFilter(opt.id)}
                              className={`h-7 px-2.5 rounded-md text-[11px] font-medium border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                                active
                                  ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                                  : 'bg-[#111113] border-zinc-800 text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              <span>{opt.label}</span>
                              {typeof count === 'number' && (
                                <span className="font-mono-num text-[10px] opacity-75">
                                  ({count})
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {logView === 'payouts' ? (
                      <div className="rounded-xl studio-card divide-y divide-zinc-800/70 overflow-hidden">
                        {payoutReviewsLoading ? (
                          <div className="p-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Loading pending payout reviews...</span>
                          </div>
                        ) : payoutReviews.length === 0 ? (
                          <div className="p-8 text-center text-xs text-zinc-500">
                            No high-value payout receipts pending manual review.
                          </div>
                        ) : (
                          payoutReviews
                            .filter((item) => {
                              const q = logSearch.trim().toLowerCase();
                              if (!q) return true;
                              return (
                                item.userEmail.toLowerCase().includes(q) ||
                                (item.userHandle || '').toLowerCase().includes(q) ||
                                item.campaignTitle.toLowerCase().includes(q)
                              );
                            })
                            .map((item) => {
                              const busy = busyPayoutClipId === item.clipId;
                              return (
                                <div
                                  key={item.clipId}
                                  className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs hover:bg-zinc-900/40 transition-colors"
                                >
                                  <div className="space-y-1.5 min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 font-mono-num font-semibold text-amber-300">
                                        Pending $
                                        {Number(item.pendingVerifiedAmount || 0).toLocaleString(
                                          'en-US',
                                          { minimumFractionDigits: 2, maximumFractionDigits: 2 }
                                        )}
                                      </span>
                                      <span className="font-semibold text-zinc-100">
                                        {item.campaignTitle}
                                      </span>
                                      <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[11px] font-code text-zinc-400">
                                        {item.platform}
                                      </span>
                                    </div>
                                    <div className="text-zinc-300 font-code">
                                      {item.userEmail}
                                      {item.userHandle ? ` (${item.userHandle})` : ''} &middot;{' '}
                                      {Number(item.views || 0).toLocaleString('en-US')} views @ $
                                      {Number(item.cpmRate || 0).toFixed(2)} CPM
                                      {item.receiptDate ? ` · Receipt Date: ${item.receiptDate}` : ''}
                                      {typeof item.receiptConfidence === 'number'
                                        ? ` · Confidence: ${Math.round(item.receiptConfidence * 100)}%`
                                        : ''}
                                    </div>
                                    <a
                                      href={item.videoUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[11px] font-code text-indigo-400 hover:text-indigo-300 break-all"
                                    >
                                      <span>{item.videoUrl}</span>
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                    </a>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <input
                                      type="text"
                                      value={payoutRejectReasonByClip[item.clipId] || ''}
                                      onChange={(e) =>
                                        setPayoutRejectReasonByClip((prev) => ({
                                          ...prev,
                                          [item.clipId]: e.target.value,
                                        }))
                                      }
                                      placeholder="Optional rejection reason..."
                                      aria-label={`Review note for clip ${item.clipId}`}
                                      className="w-48 h-8 px-2.5 rounded-lg bg-[#09090B] border border-zinc-800 focus:border-zinc-600 focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-600"
                                    />
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        void handlePayoutReviewDecision(item.clipId, 'approve')
                                      }
                                      className="h-8 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                    >
                                      {busy ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5" />
                                      )}
                                      <span>Approve</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        void handlePayoutReviewDecision(item.clipId, 'reject')
                                      }
                                      className="h-8 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 disabled:opacity-50 text-rose-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                    >
                                      <Ban className="w-3.5 h-3.5" />
                                      <span>Reject</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })
                        )}
                      </div>
                    ) : logView === 'activities' ? (
                      <div className="rounded-xl studio-card divide-y divide-zinc-800/70 overflow-hidden">
                        {filteredActivities.length === 0 ? (
                          <div className="p-8 text-center text-xs text-zinc-500">
                            No system audit events match your filter.
                          </div>
                        ) : (
                          filteredActivities.map((item) => (
                            <div
                              key={item.id}
                              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-zinc-900/40 transition-colors"
                            >
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" strokeWidth={1.75} />
                                  <span className="font-medium text-zinc-100">
                                    {item.title}
                                  </span>
                                  <span className="text-[11px] font-code text-zinc-500">
                                    [{item.type}]
                                  </span>
                                </div>
                                <div className="text-zinc-400">{item.detail}</div>
                              </div>
                              <div className="text-right shrink-0 font-mono-num text-[11px] text-zinc-500">
                                <div>{item.userEmail || item.userId}</div>
                                <div>{formatDateTime(item.createdAt)}</div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    ) : (
                      <div className="rounded-xl studio-card overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500 bg-[#09090B]">
                                <th className="py-2.5 px-4 font-medium">User</th>
                                <th className="py-2.5 px-4 font-medium">Type</th>
                                <th className="py-2.5 px-4 font-medium">Delta</th>
                                <th className="py-2.5 px-4 font-medium">Reason</th>
                                <th className="py-2.5 px-4 font-medium">Timestamp</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-800/70">
                              {filteredLedger.map((entry) => {
                                const eventType =
                                  entry.type ||
                                  (entry.delta < 0 ? 'CREDIT_DEDUCTION' : 'CREDIT_GRANT');
                                const badgeClass =
                                  eventType === 'CREDIT_REFUND'
                                    ? 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                                    : eventType === 'WHOP_PRO_ACTIVATED'
                                    ? 'bg-indigo-500/10 border-indigo-500/25 text-indigo-300'
                                    : eventType === 'REFERRAL_BONUS'
                                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                                    : eventType === 'CREDIT_DEDUCTION'
                                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                                    : 'bg-zinc-900 border-zinc-700 text-zinc-300';
                                return (
                                  <tr key={entry.id} className="hover:bg-zinc-900/40 transition-colors">
                                    <td className="py-2.5 px-4 text-zinc-200 font-code">
                                      {entry.userEmail || entry.userId}
                                    </td>
                                    <td className="py-2.5 px-4">
                                      <span
                                        className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-mono ${badgeClass}`}
                                      >
                                        {eventType}
                                      </span>
                                    </td>
                                    <td
                                      className={`py-2.5 px-4 font-mono-num font-semibold ${
                                        entry.delta >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                      }`}
                                    >
                                      {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                                    </td>
                                    <td className="py-2.5 px-4 text-zinc-400">{entry.reason}</td>
                                    <td className="py-2.5 px-4 font-mono-num text-zinc-500">
                                      {formatDateTime(entry.createdAt)}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        {filteredLedger.length === 0 && (
                          <div className="p-8 text-center text-xs text-zinc-500">
                            No credit ledger entries match your filter.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
