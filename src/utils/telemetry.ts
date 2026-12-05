import type { TelemetryEventName } from '../../shared/types';
import { getAuthToken } from '../lib/api';

const COOKIE_CONSENT_KEY = 'clipfy_cookie_consent';
const TELEMETRY_SESSION_KEY = 'clipfy_telemetry_session_id';

export function hasAnalyticsConsent(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(COOKIE_CONSENT_KEY) === 'all';
  } catch {
    return false;
  }
}

export function getTelemetrySessionId(): string {
  if (typeof window === 'undefined') return 'ssr_session';
  try {
    const existing = window.sessionStorage.getItem(TELEMETRY_SESSION_KEY);
    if (existing && existing.trim()) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(TELEMETRY_SESSION_KEY, generated);
    return generated;
  } catch {
    return `sess_${Date.now()}`;
  }
}

function postTelemetryPayload(payload: Record<string, unknown>): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    void fetch('/api/telemetry', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Non-blocking fail-silent telemetry
  }
}

export function trackConsentChoice(consent: 'all' | 'essential'): void {
  postTelemetryPayload({
    type: 'consent',
    consent,
    sessionId: getTelemetrySessionId(),
    timestamp: new Date().toISOString(),
  });
}

export function trackEvent(
  eventName: TelemetryEventName,
  options?: {
    page?: string;
    metadata?: Record<string, string | number | boolean>;
  }
): void {
  if (!hasAnalyticsConsent()) return;

  const page =
    options?.page ||
    (typeof window !== 'undefined' ? window.location.pathname || '/' : '/');

  postTelemetryPayload({
    eventName,
    page,
    sessionId: getTelemetrySessionId(),
    metadata: options?.metadata,
    timestamp: new Date().toISOString(),
  });
}
