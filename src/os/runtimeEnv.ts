import { sha256Text } from './crypto';

// Pre-seeded SHA-256 hashes of single-use, non-expiring license keys for static hosts (e.g. GitHub Pages)
const VALID_STATIC_LICENSE_HASHES: string[] = [
  '70753a1581d2848a96639c805e588f2342d3cdf528d2f6c4b5dd18f802e63a01',
  'e4a97f7308e4fb0d9ae62306f56930bb5645cec609dc564e2425df9d969ff168',
  '273a535adb451032f54b36dfa71c1f65f126b6bf3d41d7cd2d4b162cb6f0c0da',
  'eeb9e7604f32bbc1df6301f102533f82a06f3e3d7fd066e59c40e5ced468c91e',
  '2ac748f4aee0db29815ff3b741860c347c0fab942b6f1cee29ce2dc923a647ad',
  '5bccae5180e9121b857ac491250c4235e1af7cd1dde4f92536620372255e2c05',
  'd0dde977357666da304c3a9f4eca205279d409cb1cc7d38099e3ce54f5510cdd',
  '24beab8939b12d3c9002459b3a10c5d8c822d121145ee4b6d1779f7c629f1f3d',
  '2cc36ebf31cd1ba9fdb10630270d8024ccf087976b786524d64df252cbbda516',
  'fcfcb149b5638256ce2ce40bea30c3eb62088c8f1c40f00c41a00e67e655cd15',
  '6e89afd8623a800f470bec63c1c2b8f7f910ceea56e03786699c6a9f8a3dbbd7',
];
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

function timingSafeHexEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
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
  let matched = false;
  for (const h of VALID_STATIC_LICENSE_HASHES) {
    if (timingSafeHexEqual(submittedHash, h)) {
      matched = true;
    }
  }
  if (!matched) {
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
