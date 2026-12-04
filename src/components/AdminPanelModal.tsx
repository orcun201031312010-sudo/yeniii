import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Ban,
  Bot,
  CheckCircle2,
  Coins,
  Cookie,
  Database,
  Download,
  Flame,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Megaphone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  AdminOverview,
  CookieHealthCheckResult,
  FeaturedCampaignItem,
  PublicUser,
  RadarCampaign,
} from '../../shared/types';
import { api } from '../lib/api';
import { useToast } from './ui/ToastStack';

type AdminTab =
  | 'overview'
  | 'users'
  | 'bots'
  | 'integrations'
  | 'campaigns'
  | 'logs';

interface AdminPanelModalProps {
  open: boolean;
  currentUser: PublicUser;
  onClose: () => void;
  onCurrentUserUpdated: (user: PublicUser) => void;
  onCampaignsMutated?: () => void;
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

export function AdminPanelModal({
  open,
  currentUser,
  onClose,
  onCurrentUserUpdated,
  onCampaignsMutated,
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

  // Logs state
  const [logView, setLogView] = useState<'activities' | 'ledger'>('activities');
  const [logSearch, setLogSearch] = useState('');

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

  const isFullAdmin = Boolean(currentUser.is_admin);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminOverview();
      setOverview(data);
      setApifyActorInput(data.systemStatus.apifyMp4ActorId || 'apify~social-media-video-downloader');
      setCooldownInput(String(data.systemStatus.researchCooldownSeconds ?? 15));
      setAnnouncementDraft(data.announcement?.message || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      loadOverview();
    }
  }, [open, loadOverview]);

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

  const filteredLedger = useMemo(() => {
    const list = overview?.creditLedger || [];
    const q = logSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (l) =>
        l.reason.toLowerCase().includes(q) ||
        (l.userEmail || '').toLowerCase().includes(q) ||
        (l.userName || '').toLowerCase().includes(q)
    );
  }, [overview?.creditLedger, logSearch]);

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
      });
      setYtKeyInput('');
      setApifyTokenInput('');
      setGeminiKeyInput('');
      pushToast({
        kind: 'success',
        title: 'System Config Saved',
        detail: 'Encrypted integration keys and cooldown updated.',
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

  async function handleClearIntegrationKey(provider: 'youtube' | 'apify' | 'gemini') {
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
    payload: { planTier?: 'free' | 'pro'; suspended?: boolean; resetUsage?: boolean }
  ) {
    setBusyUserId(userId);
    try {
      const res = await api.adminManageUser(userId, payload);
      if (res.user.id === currentUser.id) {
        onCurrentUserUpdated(res.user);
      }
      pushToast({
        kind: 'success',
        title: 'Account Updated',
        detail: `${res.user.email} updated (${res.user.planTier === 'pro' ? 'Pro' : 'Free'}${res.user.suspended ? ', Suspended' : ''}).`,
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

  const navItems: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'users', label: 'Users & Credits', icon: Users },
    { id: 'bots', label: 'Bot Pool & Cookies', icon: Bot },
    { id: 'integrations', label: 'API Keys & Cache', icon: KeyRound },
    { id: 'campaigns', label: 'Campaigns', icon: SlidersHorizontal },
    { id: 'logs', label: 'Audit & Ledger', icon: Activity },
  ];

  const activeBotsCount = (overview?.botPool || []).filter((b) => b.status === 'active').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1020]/85 backdrop-blur-md flex items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-console-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full sm:h-[90vh] sm:max-w-7xl bg-[#0B1020] border-2 border-white/15 sm:rounded-3xl flex flex-col overflow-hidden shadow-[0_28px_90px_rgba(0,0,0,0.9)] animate-pop"
      >
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-6 border-b border-white/10 bg-[#131B31] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#22D3EE]/15 border-2 border-[#22D3EE]/35 flex items-center justify-center text-[#22D3EE] shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="admin-console-title"
                className="font-display text-sm sm:text-base font-extrabold text-[#FAFAFA] truncate"
              >
                Clipfy Admin Console 🛡️
              </h2>
              <p className="text-[11px] text-[#A1A1AA] truncate font-mono-num">
                {currentUser.email} · {isFullAdmin ? 'Full Admin' : 'Moderator'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleExportAuditJson}
              disabled={!overview}
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#22D3EE]" />
              Export Audit
            </button>
            <button
              type="button"
              onClick={loadOverview}
              disabled={loading}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#34D399] ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Panel"
              className="w-9 h-9 rounded-xl text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Navigation Sidebar / Mobile Bar */}
          <nav
            aria-label="Admin Console Sections"
            className="w-full md:w-60 shrink-0 border-b md:border-b-0 md:border-r border-white/10 bg-[#131B31]/65 p-2.5 md:p-3.5 flex md:flex-col gap-1.5 overflow-x-auto"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 min-h-[42px] px-3.5 py-2 rounded-2xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    active
                      ? 'bg-[#22D3EE]/15 text-[#22D3EE] border-2 border-[#22D3EE]/40 shadow-[0_6px_18px_rgba(34,211,238,0.12)]'
                      : 'text-[#A1A1AA] hover:text-[#FAFAFA] hover:bg-white/[0.05] border-2 border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Main Tab Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/30 text-xs text-[#F43F5E] flex items-center justify-between gap-3"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={loadOverview}
                  className="underline font-semibold cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {loading && !overview ? (
              <div className="py-20 flex items-center justify-center gap-2 text-sm text-[#A1A1AA]">
                <Loader2 className="w-4 h-4 animate-spin text-[#06B6D4]" />
                <span>Loading system telemetry...</span>
              </div>
            ) : overview ? (
              <>
                {/* OVERVIEW TAB */}
                {activeTab === 'overview' && (
                  <div className="space-y-6">
                    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
                      <div className="p-4 sm:p-5 rounded-3xl bg-[#131B31] border-2 border-white/15 space-y-1">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
                          👥 Registered Users
                        </div>
                        <div className="text-2xl font-extrabold font-mono-num text-[#FAFAFA]">
                          {formatNumber(overview.users.length)}
                        </div>
                        <div className="text-xs text-[#A1A1AA] font-mono-num">
                          {overview.users.filter((u) => u.is_admin).length} admins
                        </div>
                      </div>

                      <div className="p-4 sm:p-5 rounded-3xl bg-[#131B31] border-2 border-white/15 space-y-1">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
                          👑 Pro Subscribers
                        </div>
                        <div className="text-2xl font-extrabold font-mono-num text-[#34D399]">
                          {formatNumber(overview.users.filter((u) => u.planTier === 'pro').length)}
                        </div>
                        <div className="text-xs text-[#34D399] font-mono-num">
                          Est. MRR: ${overview.users.filter((u) => u.planTier === 'pro').length * 9}/mo
                        </div>
                      </div>

                      <div className="p-4 sm:p-5 rounded-3xl bg-[#131B31] border-2 border-white/15 space-y-1">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
                          📦 Cached Campaigns
                        </div>
                        <div className="text-2xl font-extrabold font-mono-num text-[#FAFAFA]">
                          {formatNumber(overview.cachedCampaigns.length)}
                        </div>
                        <div className="text-xs text-[#A1A1AA] font-mono-num">
                          {formatNumber(overview.systemStatus.topVideoCacheBuckets)} video buckets
                        </div>
                      </div>

                      <div className="p-4 sm:p-5 rounded-3xl bg-[#131B31] border-2 border-white/15 space-y-1">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
                          🤖 Bot Pool Health
                        </div>
                        <div className="text-2xl font-extrabold font-mono-num text-[#FAFAFA]">
                          {activeBotsCount}/{overview.botPool.length}
                        </div>
                        <div
                          className={`text-xs font-bold inline-flex items-center gap-1.5 ${
                            overview.systemStatus.botStatus === 'active' ||
                            overview.systemStatus.hasEnvContentRewardsCookie
                              ? 'text-[#34D399]'
                              : 'text-[#FBBF24]'
                          }`}
                        >
                          <span
                            className={`inline-block w-2 h-2 rounded-full ${
                              overview.systemStatus.botStatus === 'active' ||
                              overview.systemStatus.hasEnvContentRewardsCookie
                                ? 'bg-[#34D399]'
                                : 'bg-[#FBBF24]'
                            }`}
                          />
                          {overview.systemStatus.hasEnvContentRewardsCookie
                            ? 'Env Cookie + Pool Active'
                            : overview.systemStatus.botStatus === 'active'
                            ? 'Pool Ready'
                            : 'Needs Cookie'}
                        </div>
                      </div>

                      <div className="p-4 sm:p-5 rounded-3xl bg-[#131B31] border-2 border-white/15 space-y-1">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA]">
                          ⚡ Cache Hits &amp; AI Calls
                        </div>
                        <div className="text-2xl font-extrabold font-mono-num text-[#22D3EE]">
                          {formatNumber(overview.systemStatus.telemetry.cacheHits)}
                        </div>
                        <div className="text-xs text-[#A1A1AA] font-mono-num">
                          {formatNumber(overview.systemStatus.telemetry.geminiCalls)} Gemini ·{' '}
                          {formatNumber(overview.totalRemixJobs)} jobs
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {/* System Health & Storage */}
                      <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 space-y-4">
                        <div className="flex items-center justify-between">
                          <h3 className="font-display text-sm font-extrabold text-[#FAFAFA] flex items-center gap-2">
                            <Database className="w-4 h-4 text-[#22D3EE]" />
                            Infrastructure &amp; Keys
                          </h3>
                          <span className="px-2.5 py-0.5 rounded-xl bg-[#080D1A] border border-white/10 text-xs font-mono-num text-[#CBD5E1]">
                            Uptime {formatUptime(overview.systemStatus.uptimeSeconds)}
                          </span>
                        </div>

                        <dl className="divide-y divide-white/10 text-xs">
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-[#A1A1AA]">Database Engine</dt>
                            <dd className="font-mono-num font-semibold text-[#FAFAFA]">
                              {overview.systemStatus.storageMode === 'supabase'
                                ? 'Supabase Postgres (clipfy_state)'
                                : 'Local JSON (/data/clipfy-db.json)'}
                            </dd>
                          </div>
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-[#A1A1AA]">YouTube Data API</dt>
                            <dd
                              className={`font-mono-num font-semibold ${
                                overview.systemStatus.hasYoutubeKey
                                  ? 'text-[#34D399]'
                                  : 'text-[#71717A]'
                              }`}
                            >
                              {overview.systemStatus.hasYoutubeKey
                                ? overview.systemStatus.youtubeKeyMasked || 'Configured'
                                : 'Not Set'}
                            </dd>
                          </div>
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-[#A1A1AA]">Apify Token (TikTok/Reels)</dt>
                            <dd
                              className={`font-mono-num font-semibold ${
                                overview.systemStatus.hasApifyToken
                                  ? 'text-[#34D399]'
                                  : 'text-[#71717A]'
                              }`}
                            >
                              {overview.systemStatus.hasApifyToken
                                ? overview.systemStatus.apifyTokenMasked || 'Configured'
                                : 'Web Fallback Only'}
                            </dd>
                          </div>
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-[#A1A1AA]">Gemini AI (gemini-3.5-flash-lite)</dt>
                            <dd
                              className={`font-mono-num font-semibold ${
                                overview.systemStatus.hasGeminiKey
                                  ? 'text-[#34D399]'
                                  : 'text-[#71717A]'
                              }`}
                            >
                              {overview.systemStatus.hasGeminiKey
                                ? overview.systemStatus.geminiKeyMasked || 'Configured'
                                : 'Not Set'}
                            </dd>
                          </div>
                          <div className="py-2.5 flex items-center justify-between gap-4">
                            <dt className="text-[#A1A1AA]">Research Cooldown</dt>
                            <dd className="font-mono-num font-semibold text-[#FAFAFA]">
                              {overview.systemStatus.researchCooldownSeconds}s
                            </dd>
                          </div>
                        </dl>
                      </section>

                      {/* Quick Maintenance Actions */}
                      <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 space-y-4">
                        <h3 className="font-display text-sm font-extrabold text-[#FAFAFA]">
                          Quick Operations ⚡
                        </h3>
                        <p className="text-xs text-[#A1A1AA]">
                          Run session verification, refresh cached discovery buckets, or jump directly to user and campaign moderation.
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={handleHealthCheckBots}
                            disabled={checkingBots || !isFullAdmin}
                            className="min-h-[44px] px-3.5 py-2.5 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                          >
                            {checkingBots ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Bot className="w-3.5 h-3.5 text-[#22D3EE]" />
                            )}
                            Verify All Bot Cookies
                          </button>

                          <button
                            type="button"
                            onClick={() => handleClearCache('videos_only')}
                            disabled={clearingCache || !isFullAdmin}
                            className="min-h-[44px] px-3.5 py-2.5 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                          >
                            {clearingCache ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5 text-[#FBBF24]" />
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
                            className="min-h-[44px] px-3.5 py-2.5 rounded-2xl btn-3d-cyan text-xs font-extrabold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Create User Account
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveTab('campaigns')}
                            className="min-h-[44px] px-3.5 py-2.5 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5 text-[#A78BFA]" />
                            Inspect Campaigns ({overview.cachedCampaigns.length})
                          </button>
                        </div>

                        {overview.systemStatus.trackedClipsSummary && (
                          <div className="pt-2.5 border-t border-white/10 flex items-center justify-between text-xs text-[#A1A1AA]">
                            <span>Tracked Clips Across Creators</span>
                            <span className="font-mono-num font-bold text-[#FAFAFA]">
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
                      <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-display text-sm font-extrabold text-[#FAFAFA] flex items-center gap-2">
                            <Cookie className="w-4 h-4 text-[#22D3EE]" />
                            Live ContentRewards Cookie Health
                          </h3>
                          {cookieHealth && (
                            <span
                              className={`px-2.5 py-0.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1.5 ${
                                cookieHealth.status === 'healthy'
                                  ? 'bg-[#34D399]/15 border-[#34D399]/40 text-[#34D399]'
                                  : cookieHealth.status === 'expiring_blocked'
                                  ? 'bg-[#FBBF24]/15 border-[#FBBF24]/40 text-[#FBBF24]'
                                  : 'bg-[#F43F5E]/15 border-[#F43F5E]/40 text-[#F43F5E]'
                              }`}
                            >
                              <span
                                className={`inline-block w-2 h-2 rounded-full ${
                                  cookieHealth.status === 'healthy'
                                    ? 'bg-[#34D399]'
                                    : cookieHealth.status === 'expiring_blocked'
                                    ? 'bg-[#FBBF24]'
                                    : 'bg-[#F43F5E]'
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
                          <p className="text-xs text-[#A1A1AA]">
                            {cookieHealth
                              ? `${cookieHealth.message} (source: ${cookieHealth.source})`
                              : 'Test live reachability of contentrewards.com with active session cookies.'}
                          </p>
                          <button
                            type="button"
                            onClick={handleTestCookieHealth}
                            disabled={testingCookieHealth || !isFullAdmin}
                            className="min-h-[40px] px-3.5 py-2 rounded-2xl btn-3d-cyan text-xs font-extrabold flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {testingCookieHealth && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            )}
                            <span>Test Cookie Health 🔍</span>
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
                              className="flex-1 min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs font-mono-num text-[#FAFAFA]"
                            />
                            <button
                              type="submit"
                              disabled={updatingQuickCookie || !quickCookieInput.trim()}
                              className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-emerald disabled:opacity-50 text-xs font-extrabold shrink-0 cursor-pointer whitespace-nowrap"
                            >
                              {updatingQuickCookie ? 'Saving...' : 'Update Cookie'}
                            </button>
                          </form>
                        )}
                      </section>

                      {/* Global Announcement Banner Control */}
                      <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display text-sm font-extrabold text-[#FAFAFA] flex items-center gap-2">
                            <Megaphone className="w-4 h-4 text-[#22D3EE]" />
                            Global Announcement Banner
                          </h3>
                          {overview.announcement?.message && (
                            <span className="px-2.5 py-0.5 rounded-xl bg-[#34D399]/15 border border-[#34D399]/35 text-[11px] font-mono-num font-bold text-[#34D399] inline-flex items-center gap-1.5">
                              <span className="inline-block w-2 h-2 rounded-full bg-[#34D399]" />
                              Live
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#A1A1AA]">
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
                            className="flex-1 min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA]"
                          />
                          {isFullAdmin && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={savingAnnouncement || !announcementDraft.trim()}
                                onClick={() => handleSaveAnnouncement(announcementDraft.trim())}
                                className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold cursor-pointer whitespace-nowrap"
                              >
                                {savingAnnouncement ? 'Saving...' : 'Broadcast Banner 📢'}
                              </button>
                              {overview.announcement?.message && (
                                <button
                                  type="button"
                                  disabled={savingAnnouncement}
                                  onClick={() => handleSaveAnnouncement('')}
                                  className="min-h-[44px] px-3.5 py-2 rounded-2xl btn-3d-surface text-xs font-bold text-[#F43F5E] cursor-pointer whitespace-nowrap"
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </section>
                    </div>
                  </div>
                )}

                {/* USERS & CREDITS TAB */}
                {activeTab === 'users' && (
                  <div className="space-y-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex flex-1 items-center gap-2">
                        <div className="relative flex-1 max-w-sm">
                          <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={userSearch}
                            onChange={(e) => setUserSearch(e.target.value)}
                            placeholder="Search name or email..."
                            aria-label="Search users"
                            className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-2xl bg-[#131B31] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA]"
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
                          className="min-h-[42px] px-3 py-2 rounded-2xl bg-[#131B31] border-2 border-white/15 text-xs text-[#FAFAFA] focus:outline-none focus:border-[#22D3EE]"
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
                          className="min-h-[42px] px-4 py-2 rounded-2xl btn-3d-cyan text-xs font-extrabold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {showCreateUser ? 'Close Form' : 'New User'}
                        </button>
                      )}
                    </div>

                    {showCreateUser && isFullAdmin && (
                      <form
                        onSubmit={handleCreateUser}
                        className="rounded-3xl bg-[#131B31] border-2 border-[#22D3EE]/35 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end animate-pop"
                      >
                        <div className="space-y-1">
                          <label htmlFor="new-user-name" className="block text-[11px] font-bold text-[#A1A1AA]">
                            Full Name
                          </label>
                          <input
                            id="new-user-name"
                            type="text"
                            required
                            value={newUserName}
                            onChange={(e) => setNewUserName(e.target.value)}
                            placeholder="Alex Creator"
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/10 text-xs text-[#FAFAFA]"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-email" className="block text-[11px] font-bold text-[#A1A1AA]">
                            Email
                          </label>
                          <input
                            id="new-user-email"
                            type="email"
                            required
                            value={newUserEmail}
                            onChange={(e) => setNewUserEmail(e.target.value)}
                            placeholder="creator@domain.com"
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/10 text-xs text-[#FAFAFA]"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-pw" className="block text-[11px] font-bold text-[#A1A1AA]">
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
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/10 text-xs text-[#FAFAFA]"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-credits" className="block text-[11px] font-bold text-[#A1A1AA]">
                            Credits
                          </label>
                          <input
                            id="new-user-credits"
                            type="number"
                            value={newUserCredits}
                            onChange={(e) => setNewUserCredits(e.target.value)}
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/10 text-xs font-mono-num text-[#FAFAFA]"
                          />
                        </div>
                        <div className="space-y-1">
                          <label htmlFor="new-user-role" className="block text-[11px] font-bold text-[#A1A1AA]">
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
                            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/10 text-xs text-[#FAFAFA]"
                          >
                            <option value="creator">Creator</option>
                            <option value="moderator">Moderator</option>
                            <option value="admin">Admin</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          disabled={creatingUser}
                          className="min-h-[42px] px-4 py-2 rounded-xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold cursor-pointer"
                        >
                          {creatingUser ? 'Creating...' : 'Create Account'}
                        </button>
                      </form>
                    )}

                    <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-[#A1A1AA] bg-[#080D1A]/80">
                              <th className="py-3 px-4 font-bold">Account</th>
                              <th className="py-3 px-4 font-bold">Role &amp; Plan</th>
                              <th className="py-3 px-4 font-bold">Credits &amp; Usage</th>
                              <th className="py-3 px-4 font-bold">Status &amp; Session</th>
                              <th className="py-3 px-4 font-bold">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/10">
                            {filteredUsers.map((u) => {
                              const roleValue = u.is_admin
                                ? 'admin'
                                : u.isModerator
                                ? 'moderator'
                                : 'creator';
                              const draft = creditDrafts[u.id] || { delta: '25', note: '' };
                              const isSelf = u.id === currentUser.id;
                              const isBusy = busyUserId === u.id;
                              const planTier = u.planTier === 'pro' ? 'pro' : 'free';

                              return (
                                <tr key={u.id} className="hover:bg-white/[0.02]">
                                  <td className="py-3.5 px-4 align-top">
                                    <div className="font-semibold text-[#FAFAFA]">{u.name}</div>
                                    <div className="text-[#A1A1AA] font-mono-num">{u.email}</div>
                                    <div className="text-[11px] text-[#71717A] font-mono-num mt-0.5">
                                      Joined {formatDateTime(u.createdAt)} · Spent{' '}
                                      {formatNumber(u.totalSpentCredits)}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-4 align-top space-y-2">
                                    {isFullAdmin ? (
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
                                        className="px-2.5 py-1.5 rounded-lg bg-[#09090B] border border-white/10 text-xs text-[#FAFAFA]"
                                      >
                                        <option value="creator">Creator</option>
                                        <option value="moderator">Moderator</option>
                                        <option value="admin">Admin</option>
                                      </select>
                                    ) : (
                                      <span className="capitalize text-[#FAFAFA]">{roleValue}</span>
                                    )}

                                    <div>
                                      {isFullAdmin ? (
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() =>
                                            handleManageUser(u.id, {
                                              planTier: planTier === 'pro' ? 'free' : 'pro',
                                            })
                                          }
                                          className={`px-2 py-0.5 rounded border text-[11px] font-mono-num uppercase cursor-pointer ${
                                            planTier === 'pro'
                                              ? 'bg-[#06B6D4]/15 border-[#06B6D4]/40 text-[#06B6D4]'
                                              : 'bg-white/[0.04] border-white/10 text-[#A1A1AA]'
                                          }`}
                                          title="Click to toggle Free / Pro tier"
                                        >
                                          Plan: {planTier}
                                        </button>
                                      ) : (
                                        <span className="text-[11px] font-mono-num uppercase text-[#A1A1AA]">
                                          {planTier}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-4 align-top space-y-2">
                                    <div className="font-mono-num font-semibold text-sm text-[#FAFAFA] flex items-center gap-1.5">
                                      <Coins className="w-3.5 h-3.5 text-[#06B6D4]" />
                                      {formatNumber(u.credits)}
                                    </div>
                                    <div className="text-[11px] font-mono-num text-[#A1A1AA]">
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
                                          className="w-16 px-2 py-1 rounded bg-[#09090B] border border-white/10 text-xs font-mono-num text-[#FAFAFA]"
                                        />
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => handleAdjustCredits(u.id)}
                                          className="px-2 py-1 rounded bg-[#06B6D4]/15 hover:bg-[#06B6D4]/25 text-[#06B6D4] font-medium cursor-pointer"
                                        >
                                          Apply
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => handleAdjustCredits(u.id, 50)}
                                          className="px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] text-[#FAFAFA] font-mono-num cursor-pointer"
                                        >
                                          +50
                                        </button>
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-3.5 px-4 align-top space-y-1.5">
                                    <div>
                                      <span
                                        className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                                          u.suspended
                                            ? 'bg-[#F43F5E]/15 border-[#F43F5E]/35 text-[#F43F5E]'
                                            : 'bg-[#10B981]/12 border-[#10B981]/30 text-[#10B981]'
                                        }`}
                                      >
                                        {u.suspended ? 'Suspended' : 'Active'}
                                      </span>
                                    </div>
                                    <div
                                      className={`text-[11px] ${
                                        u.personalCrStatus === 'connected'
                                          ? 'text-[#10B981]'
                                          : u.personalCrStatus === 'expired'
                                          ? 'text-[#F59E0B]'
                                          : 'text-[#71717A]'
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
                                  <td className="py-3.5 px-4 align-top space-y-2">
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
                                              u.suspended ? 'text-[#10B981]' : 'text-[#F59E0B]'
                                            }`}
                                          >
                                            <Ban className="w-3 h-3" />
                                            <span>{u.suspended ? 'Activate' : 'Suspend'}</span>
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() =>
                                            handleManageUser(u.id, { resetUsage: true })
                                          }
                                          className="inline-flex items-center gap-1 text-[#A1A1AA] hover:text-[#FAFAFA] hover:underline cursor-pointer"
                                        >
                                          <RotateCcw className="w-3 h-3" />
                                          <span>Reset Usage</span>
                                        </button>

                                        {passwordDraftUserId === u.id ? (
                                          <div className="flex items-center gap-1.5">
                                            <input
                                              type="password"
                                              value={passwordDraftValue}
                                              onChange={(e) => setPasswordDraftValue(e.target.value)}
                                              placeholder="New password"
                                              className="w-28 px-2 py-1 rounded bg-[#09090B] border border-white/10 text-xs text-[#FAFAFA]"
                                            />
                                            <button
                                              type="button"
                                              disabled={isBusy}
                                              onClick={() => handleResetPassword(u.id)}
                                              className="px-2 py-1 rounded bg-[#06B6D4] text-[#09090B] font-semibold cursor-pointer"
                                            >
                                              Save
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setPasswordDraftUserId(null);
                                                setPasswordDraftValue('');
                                              }}
                                              className="text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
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
                                            className="text-[#A1A1AA] hover:text-[#FAFAFA] underline cursor-pointer"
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
                                                className="text-[#F43F5E] font-semibold underline cursor-pointer"
                                              >
                                                Confirm Delete
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setConfirmDeleteUserId(null)}
                                                className="text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                                              >
                                                Cancel
                                              </button>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteUserId(u.id)}
                                              className="text-[#F43F5E] hover:underline flex items-center gap-1 cursor-pointer"
                                            >
                                              <Trash2 className="w-3 h-3" />
                                              Delete
                                            </button>
                                          ))}
                                      </div>
                                    ) : (
                                      <span className="text-[#71717A]">Read-only</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {filteredUsers.length === 0 && (
                        <div className="p-8 text-center text-xs text-[#71717A]">
                          No users match the current filter.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* BOT POOL & SESSIONS TAB */}
                {activeTab === 'bots' && (
                  <div className="space-y-6">
                    <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h3 className="font-display text-sm font-extrabold text-[#FAFAFA]">
                          Content Rewards Auto-Join &amp; Bot Pool 🤖
                        </h3>
                        <p className="text-xs text-[#A1A1AA]">
                          Shared bot cookies bypass &ldquo;Join Campaign&rdquo; gates cleanly across all workspace searches.
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <button
                          type="button"
                          onClick={handleToggleAutoJoin}
                          disabled={togglingAutoJoin || !isFullAdmin}
                          className={`min-h-[42px] px-4 py-2 rounded-2xl border-2 text-xs font-bold cursor-pointer disabled:opacity-50 ${
                            overview.systemStatus.auto_join_enabled
                              ? 'bg-[#34D399]/15 border-[#34D399]/40 text-[#34D399]'
                              : 'bg-[#080D1A] border-white/15 text-[#A1A1AA]'
                          }`}
                        >
                          Auto-Join:{' '}
                          {overview.systemStatus.auto_join_enabled ? 'Enabled' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={handleHealthCheckBots}
                          disabled={checkingBots || !isFullAdmin}
                          className="min-h-[42px] px-4 py-2 rounded-2xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                        >
                          {checkingBots && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Run Health Check
                        </button>
                      </div>
                    </div>

                    {isFullAdmin && (
                      <form
                        onSubmit={handleAddBot}
                        className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 space-y-3"
                      >
                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#A1A1AA]">
                          Add Shared Bot Session
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <input
                            type="text"
                            value={botLabel}
                            onChange={(e) => setBotLabel(e.target.value)}
                            placeholder="Label (e.g. Primary Scraper #2)"
                            aria-label="Bot label"
                            className="min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA]"
                          />
                          <div className="sm:col-span-2 flex gap-2">
                            <input
                              type="text"
                              required
                              value={botRawCookies}
                              onChange={(e) => setBotRawCookies(e.target.value)}
                              placeholder="Paste Cookie-Editor JSON export or raw Cookie header..."
                              aria-label="Bot raw cookies"
                              className="flex-1 min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs font-mono-num text-[#FAFAFA]"
                            />
                            <button
                              type="submit"
                              disabled={addingBot || !botRawCookies.trim()}
                              className="min-h-[44px] px-4 py-2 rounded-2xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold shrink-0 cursor-pointer"
                            >
                              {addingBot ? 'Verifying...' : 'Verify & Add'}
                            </button>
                          </div>
                        </div>
                      </form>
                    )}

                    <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 divide-y divide-white/10 overflow-hidden">
                      {overview.botPool.length === 0 ? (
                        <div className="p-8 text-center text-xs text-[#71717A]">
                          No shared bots saved in pool yet. Environment cookie (`CONTENTREWARDS_COOKIE`) status:{' '}
                          {overview.systemStatus.hasEnvContentRewardsCookie ? 'Configured' : 'Not Set'}.
                        </div>
                      ) : (
                        overview.botPool.map((bot) => (
                          <div
                            key={bot.id}
                            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2.5">
                                <span className="text-sm font-bold text-[#FAFAFA]">
                                  {bot.label}
                                </span>
                                <span
                                  className={`text-xs font-bold inline-flex items-center gap-1.5 ${
                                    bot.status === 'active'
                                      ? 'text-[#34D399]'
                                      : bot.status === 'rate_limited'
                                      ? 'text-[#FBBF24]'
                                      : 'text-[#F43F5E]'
                                  }`}
                                >
                                  <span
                                    className={`inline-block w-2 h-2 rounded-full ${
                                      bot.status === 'active'
                                        ? 'bg-[#34D399]'
                                        : bot.status === 'rate_limited'
                                        ? 'bg-[#FBBF24]'
                                        : 'bg-[#F43F5E]'
                                    }`}
                                  />
                                  {bot.status === 'active'
                                    ? 'Active'
                                    : bot.status === 'rate_limited'
                                    ? 'Rate Limited'
                                    : 'Expired'}
                                </span>
                              </div>
                              <div className="text-xs text-[#A1A1AA] font-mono-num truncate">
                                {bot.cookieSummary} · {formatNumber(bot.successCount)} joins · Checked{' '}
                                {formatDateTime(bot.lastCheckedAt)}
                              </div>
                              {bot.lastError && (
                                <div className="text-xs text-[#F43F5E]">{bot.lastError}</div>
                              )}
                            </div>

                            {isFullAdmin && (
                              <button
                                type="button"
                                onClick={() => handleDeleteBot(bot.id)}
                                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-[#F43F5E]/20 border border-white/15 hover:border-[#F43F5E]/40 text-xs font-bold text-[#F43F5E] flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
                  <div className="space-y-6">
                    <form
                      onSubmit={handleSaveIntegrations}
                      className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 space-y-4"
                    >
                      <div>
                        <h3 className="font-display text-sm font-extrabold text-[#FAFAFA]">
                          Encrypted Vault API Keys &amp; Runtime Limits 🔐
                        </h3>
                        <p className="text-xs text-[#A1A1AA] mt-0.5">
                          Keys are encrypted at rest with AES-256-GCM (`CLIPFY_VAULT_SECRET`). Leave blank to preserve current key.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="admin-yt-key" className="text-[#A1A1AA] font-bold">
                              YouTube Data API Key
                            </label>
                            <div className="flex items-center gap-2 font-mono-num">
                              <span
                                className={
                                  overview.systemStatus.hasYoutubeKey
                                    ? 'text-[#34D399]'
                                    : 'text-[#71717A]'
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
                                    className="text-[#F43F5E] hover:underline cursor-pointer"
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
                            className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="admin-apify-key" className="text-[#A1A1AA] font-bold">
                              Apify API Token
                            </label>
                            <div className="flex items-center gap-2 font-mono-num">
                              <span
                                className={
                                  overview.systemStatus.hasApifyToken
                                    ? 'text-[#34D399]'
                                    : 'text-[#71717A]'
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
                                    className="text-[#F43F5E] hover:underline cursor-pointer"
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
                            className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <label htmlFor="admin-gemini-key" className="text-[#A1A1AA] font-bold">
                              Gemini API Key
                            </label>
                            <div className="flex items-center gap-2 font-mono-num">
                              <span
                                className={
                                  overview.systemStatus.hasGeminiKey
                                    ? 'text-[#34D399]'
                                    : 'text-[#71717A]'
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
                                    className="text-[#F43F5E] hover:underline cursor-pointer"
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
                            className="w-full min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1.5">
                            <label htmlFor="admin-actor-id" className="block text-xs text-[#A1A1AA] font-bold">
                              Apify MP4 Actor ID
                            </label>
                            <input
                              id="admin-actor-id"
                              type="text"
                              disabled={!isFullAdmin}
                              value={apifyActorInput}
                              onChange={(e) => setApifyActorInput(e.target.value)}
                              className="w-full min-h-[42px] px-3 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <label htmlFor="admin-cooldown" className="block text-xs text-[#A1A1AA] font-bold">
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
                              className="w-full min-h-[42px] px-3 py-2 rounded-2xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                            />
                          </div>
                        </div>
                      </div>

                      {isFullAdmin && (
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={savingIntegrations}
                            className="min-h-[44px] px-5 py-2 rounded-2xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold cursor-pointer flex items-center gap-1.5"
                          >
                            {savingIntegrations && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            Save Integrations &amp; Limits
                          </button>
                        </div>
                      )}
                    </form>

                    {/* Global Cache Control */}
                    <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h3 className="font-display text-sm font-extrabold text-[#FAFAFA]">
                          Campaign &amp; Top 5 Video Cache Control
                        </h3>
                        <p className="text-xs text-[#A1A1AA]">
                          Expire video caches to force fresh live scrapes, or purge all stored campaign briefs.
                        </p>
                      </div>
                      {isFullAdmin && (
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <button
                            type="button"
                            disabled={clearingCache}
                            onClick={() => handleClearCache('videos_only')}
                            className="min-h-[42px] px-4 py-2 rounded-2xl btn-3d-surface text-xs font-bold text-[#FAFAFA] cursor-pointer"
                          >
                            Expire Video Buckets
                          </button>
                          {confirmPurgeAllCache ? (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={clearingCache}
                                onClick={() => handleClearCache('all')}
                                className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#F43F5E] text-white text-xs font-extrabold cursor-pointer"
                              >
                                Confirm Purge All
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmPurgeAllCache(false)}
                                className="text-xs text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmPurgeAllCache(true)}
                              className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#F43F5E]/15 hover:bg-[#F43F5E]/25 border-2 border-[#F43F5E]/35 text-xs font-bold text-[#F43F5E] cursor-pointer"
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
                  <div className="space-y-5">
                    {/* Featured Campaigns Manager ("Hot Campaigns") */}
                    <section className="rounded-3xl bg-[#131B31] border-2 border-white/15 p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <h3 className="font-display text-sm font-extrabold text-[#FAFAFA] flex items-center gap-2">
                            <Flame className="w-4 h-4 text-[#FBBF24]" />
                            Featured Campaigns (&ldquo;Hot Campaigns&rdquo; Strip)
                          </h3>
                          <p className="text-xs text-[#A1A1AA]">
                            Pin high-CPM campaigns so clippers can analyze them in 1 tap from their workspace.
                          </p>
                        </div>
                        {editingFeaturedId && (
                          <button
                            type="button"
                            onClick={resetFeaturedForm}
                            className="text-xs text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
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
                            <label htmlFor="feat-title" className="block text-[11px] font-bold text-[#A1A1AA]">
                              Campaign Name
                            </label>
                            <input
                              id="feat-title"
                              type="text"
                              required
                              value={featuredTitle}
                              onChange={(e) => setFeaturedTitle(e.target.value)}
                              placeholder="ForgeGUI Showcase"
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs text-[#FAFAFA]"
                            />
                          </div>
                          <div className="md:col-span-4 space-y-1">
                            <label htmlFor="feat-url" className="block text-[11px] font-bold text-[#A1A1AA]">
                              Content Rewards URL
                            </label>
                            <input
                              id="feat-url"
                              type="url"
                              required
                              value={featuredUrl}
                              onChange={(e) => setFeaturedUrl(e.target.value)}
                              placeholder="https://contentrewards.com/c/campaigns/..."
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs text-[#FAFAFA]"
                            />
                          </div>
                          <div className="md:col-span-2 space-y-1">
                            <label htmlFor="feat-cpm" className="block text-[11px] font-bold text-[#A1A1AA]">
                              CPM Badge
                            </label>
                            <input
                              id="feat-cpm"
                              type="text"
                              value={featuredCpm}
                              onChange={(e) => setFeaturedCpm(e.target.value)}
                              placeholder="$1.50 CPM"
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                            />
                          </div>
                          <div className="md:col-span-2 space-y-1">
                            <label htmlFor="feat-tag" className="block text-[11px] font-bold text-[#A1A1AA]">
                              Tag
                            </label>
                            <input
                              id="feat-tag"
                              type="text"
                              value={featuredTag}
                              onChange={(e) => setFeaturedTag(e.target.value)}
                              placeholder="Hot"
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs text-[#FAFAFA]"
                            />
                          </div>
                          <div className="md:col-span-1">
                            <button
                              type="submit"
                              disabled={savingFeatured}
                              className="w-full min-h-[42px] px-3 py-2 rounded-xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold cursor-pointer whitespace-nowrap"
                            >
                              {savingFeatured ? '...' : editingFeaturedId ? 'Save' : 'Add'}
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="divide-y divide-white/10 rounded-2xl border-2 border-white/10 bg-[#080D1A]">
                        {(overview.featuredCampaigns || []).length === 0 ? (
                          <div className="p-4 text-xs text-[#71717A]">
                            No featured campaigns pinned yet.
                          </div>
                        ) : (
                          (overview.featuredCampaigns || []).map((item) => (
                            <div
                              key={item.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-bold text-[#FAFAFA]">{item.title}</span>
                                  {item.cpmBadge && (
                                    <span className="font-mono-num font-bold text-[#34D399]">{item.cpmBadge}</span>
                                  )}
                                  {item.tag && (
                                    <span className="px-2 py-0.5 rounded-lg bg-[#22D3EE]/15 text-[10px] font-bold text-[#22D3EE]">
                                      {item.tag}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] font-mono-num text-[#71717A] truncate">
                                  {item.url}
                                </div>
                              </div>
                              {isFullAdmin && (
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => startEditFeatured(item)}
                                    className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-bold text-[#FAFAFA] cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteFeatured(item.id)}
                                    className="px-3 py-1.5 rounded-xl bg-[#F43F5E]/15 hover:bg-[#F43F5E]/25 border border-[#F43F5E]/35 text-xs font-bold text-[#F43F5E] cursor-pointer"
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
                        <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={campaignSearch}
                          onChange={(e) => setCampaignSearch(e.target.value)}
                          placeholder="Filter cached campaigns by title, slug, or hashtag..."
                          aria-label="Search cached campaigns"
                          className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-2xl bg-[#131B31] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA]"
                        />
                      </div>
                      <div className="text-xs font-mono-num text-[#A1A1AA]">
                        {filteredCampaigns.length} unique campaign(s) · {overview.totalCampaigns} workspace copies
                      </div>
                    </div>

                    {editingCampaign && (
                      <form
                        onSubmit={handleSaveCampaignOverride}
                        className="rounded-3xl bg-[#131B31] border-2 border-[#22D3EE]/40 p-5 space-y-4 animate-pop"
                      >
                        <div className="flex items-center justify-between">
                          <h4 className="font-display text-sm font-extrabold text-[#FAFAFA]">
                            Override Brief: {editingCampaign.title}
                          </h4>
                          <button
                            type="button"
                            onClick={() => setEditingCampaign(null)}
                            className="text-xs text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="ov-tags" className="block text-[11px] font-bold text-[#A1A1AA]">
                              Mandatory Hashtags (comma separated)
                            </label>
                            <input
                              id="ov-tags"
                              type="text"
                              value={overrideHashtags}
                              onChange={(e) => setOverrideHashtags(e.target.value)}
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="ov-status" className="block text-[11px] font-bold text-[#A1A1AA]">
                              Admin Budget Status Label
                            </label>
                            <input
                              id="ov-status"
                              type="text"
                              value={overrideBudgetStatus}
                              onChange={(e) => setOverrideBudgetStatus(e.target.value)}
                              placeholder="Active / High Budget"
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs text-[#FAFAFA]"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="ov-note" className="block text-[11px] font-bold text-[#A1A1AA]">
                              Admin Pinned Note
                            </label>
                            <input
                              id="ov-note"
                              type="text"
                              value={overrideNote}
                              onChange={(e) => setOverrideNote(e.target.value)}
                              placeholder="Pinned verification guidance..."
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs text-[#FAFAFA]"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="ov-budget" className="block text-[11px] font-bold text-[#A1A1AA]">
                              Budget Remaining ($)
                            </label>
                            <input
                              id="ov-budget"
                              type="number"
                              value={overrideBudget}
                              onChange={(e) => setOverrideBudget(e.target.value)}
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="ov-pct" className="block text-[11px] font-bold text-[#A1A1AA]">
                              Budget Remaining (%)
                            </label>
                            <input
                              id="ov-pct"
                              type="number"
                              value={overrideBudgetPct}
                              onChange={(e) => setOverrideBudgetPct(e.target.value)}
                              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <label htmlFor="ov-cpm" className="block text-[11px] font-bold text-[#A1A1AA]">
                                CPM ($)
                              </label>
                              <input
                                id="ov-cpm"
                                type="number"
                                step="0.05"
                                value={overrideCpm}
                                onChange={(e) => setOverrideCpm(e.target.value)}
                                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor="ov-max" className="block text-[11px] font-bold text-[#A1A1AA]">
                                Max/Clip ($)
                              </label>
                              <input
                                id="ov-max"
                                type="number"
                                value={overrideMaxPayout}
                                onChange={(e) => setOverrideMaxPayout(e.target.value)}
                                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#080D1A] border-2 border-white/15 text-xs font-mono-num text-[#FAFAFA]"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={savingCampaign}
                            className="min-h-[42px] px-5 py-2 rounded-2xl btn-3d-cyan disabled:opacity-50 text-xs font-extrabold cursor-pointer"
                          >
                            {savingCampaign ? 'Saving...' : 'Save Campaign Override'}
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 divide-y divide-white/10 overflow-hidden">
                      {filteredCampaigns.length === 0 ? (
                        <div className="p-8 text-center text-xs text-[#71717A]">
                          No cached campaigns match your search.
                        </div>
                      ) : (
                        filteredCampaigns.map((c) => (
                          <div
                            key={c.id}
                            className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-white/[0.02]"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                <span className="text-sm font-bold text-[#FAFAFA]">
                                  {c.title}
                                </span>
                                <span className="text-xs font-mono-num font-bold text-[#22D3EE]">
                                  Score {c.opportunityScore}/100
                                </span>
                                <span
                                  className={`text-xs font-bold ${
                                    c.aiBanned ? 'text-[#F43F5E]' : 'text-[#34D399]'
                                  }`}
                                >
                                  {c.aiBanned ? 'Original Footage Only' : 'AI Allowed'}
                                </span>
                              </div>
                              <div className="text-xs text-[#A1A1AA] font-mono-num">
                                /{c.crCampaignId} · CPM ${c.cpmRate} · Budget ${formatNumber(c.budgetRemaining)} (
                                {c.budgetRemainingPercent ?? 0}%) · Top-5 threshold{' '}
                                {formatNumber(c.viewsToBeatTop5)} views
                              </div>
                              {c.mandatoryHashtags.length > 0 && (
                                <div className="text-xs text-[#71717A] font-mono-num">
                                  {c.mandatoryHashtags.join(' ')}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditCampaign(c)}
                                className="min-h-[38px] px-3.5 py-1.5 rounded-xl btn-3d-surface text-xs font-bold text-[#FAFAFA] cursor-pointer"
                              >
                                Edit Brief
                              </button>
                              {confirmDeleteCampaignId === c.id ? (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCampaign(c.id)}
                                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#F43F5E] text-white text-xs font-extrabold cursor-pointer"
                                  >
                                    Confirm Purge
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteCampaignId(null)}
                                    className="text-xs text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCampaignId(c.id)}
                                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#F43F5E]/15 hover:bg-[#F43F5E]/25 border border-[#F43F5E]/35 text-xs font-bold text-[#F43F5E] cursor-pointer"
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

                {/* AUDIT & LEDGER TAB */}
                {activeTab === 'logs' && (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="inline-flex p-1.5 rounded-2xl bg-[#131B31] border-2 border-white/15 self-start">
                        <button
                          type="button"
                          onClick={() => setLogView('activities')}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                            logView === 'activities'
                              ? 'bg-[#22D3EE]/20 text-[#22D3EE]'
                              : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                          }`}
                        >
                          System Audit Logs ({(overview.activities || []).length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setLogView('ledger')}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                            logView === 'ledger'
                              ? 'bg-[#22D3EE]/20 text-[#22D3EE]'
                              : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                          }`}
                        >
                          Credit Ledger ({(overview.creditLedger || []).length})
                        </button>
                      </div>

                      <div className="relative flex-1 max-w-sm">
                        <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={logSearch}
                          onChange={(e) => setLogSearch(e.target.value)}
                          placeholder="Filter logs by email, event, or reason..."
                          aria-label="Filter audit logs"
                          className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-2xl bg-[#131B31] border-2 border-white/15 focus:border-[#22D3EE] focus:outline-none text-xs text-[#FAFAFA]"
                        />
                      </div>
                    </div>

                    {logView === 'activities' ? (
                      <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 divide-y divide-white/10 overflow-hidden">
                        {filteredActivities.length === 0 ? (
                          <div className="p-8 text-center text-xs text-[#71717A]">
                            No system audit events match your filter.
                          </div>
                        ) : (
                          filteredActivities.map((item) => (
                            <div
                              key={item.id}
                              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-white/[0.02]"
                            >
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
                                  <span className="font-bold text-[#FAFAFA]">
                                    {item.title}
                                  </span>
                                  <span className="text-[11px] font-mono-num text-[#71717A]">
                                    [{item.type}]
                                  </span>
                                </div>
                                <div className="text-[#A1A1AA]">{item.detail}</div>
                              </div>
                              <div className="text-right shrink-0 font-mono-num text-[11px] text-[#71717A]">
                                <div>{item.userEmail || item.userId}</div>
                                <div>{formatDateTime(item.createdAt)}</div>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    ) : (
                      <div className="rounded-3xl bg-[#131B31] border-2 border-white/15 overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-[#A1A1AA] bg-[#080D1A]/80">
                                <th className="py-3 px-4 font-bold">User</th>
                                <th className="py-3 px-4 font-bold">Delta</th>
                                <th className="py-3 px-4 font-bold">Reason</th>
                                <th className="py-3 px-4 font-bold">Timestamp</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/10">
                              {filteredLedger.map((entry) => (
                                <tr key={entry.id} className="hover:bg-white/[0.02]">
                                  <td className="py-3 px-4 font-mono-num text-[#FAFAFA]">
                                    {entry.userEmail || entry.userId}
                                  </td>
                                  <td
                                    className={`py-3 px-4 font-mono-num font-extrabold ${
                                      entry.delta >= 0 ? 'text-[#34D399]' : 'text-[#F43F5E]'
                                    }`}
                                  >
                                    {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                                  </td>
                                  <td className="py-3 px-4 text-[#A1A1AA]">{entry.reason}</td>
                                  <td className="py-3 px-4 font-mono-num text-[#71717A]">
                                    {formatDateTime(entry.createdAt)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {filteredLedger.length === 0 && (
                          <div className="p-8 text-center text-xs text-[#71717A]">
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
