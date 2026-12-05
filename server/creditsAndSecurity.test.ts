import test from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeExternalUrl, SsrfValidationError } from './security/ssrf';
import { clearRateLimitBuckets, authRateLimiter } from './middleware/rateLimit';

test('SSRF domain validation correctly whitelist and block URLs', () => {
  // Allowed domains
  assert.doesNotThrow(() => assertSafeExternalUrl('https://contentrewards.com/c/campaigns/123'));
  assert.doesNotThrow(() => assertSafeExternalUrl('https://www.youtube.com/watch?v=xyz'));
  assert.doesNotThrow(() => assertSafeExternalUrl('https://youtu.be/xyz'));
  assert.doesNotThrow(() => assertSafeExternalUrl('https://tiktok.com/@clipfy'));
  assert.doesNotThrow(() => assertSafeExternalUrl('https://www.instagram.com/reel/abc'));
  assert.doesNotThrow(() => assertSafeExternalUrl('https://docs.google.com/document/d/123'));

  // Blocked / invalid URLs
  assert.throws(() => assertSafeExternalUrl('http://127.0.0.1/admin'), SsrfValidationError);
  assert.throws(() => assertSafeExternalUrl('http://localhost:3000/api'), SsrfValidationError);
  assert.throws(() => assertSafeExternalUrl('http://169.254.169.254/latest/meta-data'), SsrfValidationError);
  assert.throws(() => assertSafeExternalUrl('https://evil-phishing-site.com/steal'), SsrfValidationError);
  assert.throws(() => assertSafeExternalUrl('not-a-url'), SsrfValidationError);
});

test('Sliding window rate limiters enforce limits correctly', () => {
  clearRateLimitBuckets();

  const mockReq: any = { ip: '127.0.0.1', headers: {} };
  const mockRes: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) { this.headers[k] = v; },
    set(k: string, v: string) { this.setHeader(k, v); },
    status(code: number) { this.statusCode = code; return this; },
    json(payload: any) { this.body = payload; return this; },
  };

  let nextCalled = 0;
  const next = () => { nextCalled++; };

  // Make requests up to rate limit (authRateLimiter limit is 10 per min)
  for (let i = 0; i < 10; i++) {
    mockRes.statusCode = 200;
    authRateLimiter(mockReq, mockRes, next);
  }
  assert.equal(mockRes.statusCode, 200);
  assert.ok(nextCalled >= 10);

  // 11th request should hit 429 rate limit
  authRateLimiter(mockReq, mockRes, next);
  assert.equal(mockRes.statusCode, 429);
  assert.equal(mockRes.body.ok, false);
});
