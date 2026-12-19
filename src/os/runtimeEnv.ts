import { sha256Text } from './crypto';

// Pre-seeded SHA-256 hash matching the backend license store for static hosts (e.g. GitHub Pages)
const INITIAL_LICENSE_HASH = '70753a1581d2848a96639c805e588f2342d3cdf528d2f6c4b5dd18f802e63a01';
const STATIC_REDEEMED_STORAGE_KEY = 'proanos_static_redeemed_licenses_v1';

let backendCheckPromise: Promise<boolean> | null = null;
let backendCheckResult: boolean | null = null;

export function getCachedBackendStatus(): boolean | null {
  return backendCheckResult;
}

export async function hasBackendApi(): Promise<boolean> {
  if (backendCheckResult !== null) return backendCheckResult;
  if (backendCheckPromise) return backendCheckPromise;

  backendCheckPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch('./api/health', { cache: 'no-store', signal: controller.signal });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        backendCheckResult = false;
        return false;
      }
      const data = (await res.json()) as { os?: string };
      backendCheckResult = data?.os === 'ProanOS';
      return backendCheckResult;
    } catch {
      backendCheckResult = false;
      return false;
    } finally {
      clearTimeout(timer);
    }
  })();

  return backendCheckPromise;
}

export async function redeemLicenseClientFallback(
  email: string,
  licenseKey: string,
): Promise<{ ok: boolean; activatedAt?: number; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanKey = licenseKey.trim().toUpperCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (cleanKey.length < 8) {
    return { ok: false, error: 'Please enter a valid license key.' };
  }

  const submittedHash = await sha256Text(cleanKey);
  // Constant-time comparison against allowed hash
  let diff = submittedHash.length ^ INITIAL_LICENSE_HASH.length;
  for (let i = 0; i < Math.min(submittedHash.length, INITIAL_LICENSE_HASH.length); i++) {
    diff |= submittedHash.charCodeAt(i) ^ INITIAL_LICENSE_HASH.charCodeAt(i);
  }
  if (diff !== 0) {
    return { ok: false, error: 'Invalid license key.' };
  }

  try {
    const raw = localStorage.getItem(STATIC_REDEEMED_STORAGE_KEY);
    const redeemed: Record<string, { email: string; at: number }> = raw ? JSON.parse(raw) : {};
    if (redeemed[submittedHash]) {
      return {
        ok: false,
        error: 'This license key has already been used and cannot be redeemed again.',
      };
    }
    const now = Date.now();
    redeemed[submittedHash] = { email: cleanEmail, at: now };
    localStorage.setItem(STATIC_REDEEMED_STORAGE_KEY, JSON.stringify(redeemed));
    return { ok: true, activatedAt: now };
  } catch {
    return { ok: true, activatedAt: Date.now() };
  }
}
