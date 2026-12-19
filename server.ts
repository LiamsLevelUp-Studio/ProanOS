import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { unpackInstallerFile } from './server/installerUnpack';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));

const PORT = Number(process.env.PORT || 3000);

// Shared Gemini SDK client (server-side only)
const getAiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
};

// ---------------- SSRF & URL Validation Helpers ----------------
function isPrivateIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80:') ||
    normalized.startsWith('::ffff:127.') ||
    normalized.startsWith('::ffff:10.') ||
    normalized.startsWith('::ffff:192.168.') ||
    normalized.startsWith('::ffff:169.254.')
  ) {
    return true;
  }
  // Check IPv4-mapped 172.16.0.0/12
  const v4Mapped = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (net.isIPv4(v4Mapped)) {
    const parts = v4Mapped.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

async function validateExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Access to local or internal hosts is blocked.');
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new Error('Access to private IP addresses is blocked.');
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length) {
    throw new Error('Could not resolve hostname.');
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error('Hostname resolves to a restricted network address.');
    }
  }
  return parsed;
}

async function safeFetchWithRedirects(
  rawUrl: string,
  maxRedirects = 6,
  extraHeaders?: Record<string, string>,
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = rawUrl;
  const cookieJar = new Map<string, string>();

  for (let i = 0; i <= maxRedirects; i++) {
    const valid = await validateExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const cookieHeader = Array.from(cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    let response: globalThis.Response;
    try {
      response = await fetch(valid.toString(), {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
          Accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          ...(extraHeaders || {}),
        },
      });
    } finally {
      clearTimeout(timer);
    }

    const setCookies =
      typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const nv = (sc.split(';')[0] || '').trim();
      const eq = nv.indexOf('=');
      if (eq > 0) {
        cookieJar.set(nv.slice(0, eq).trim(), nv.slice(eq + 1).trim());
      }
    }

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (!loc) {
        return { response, finalUrl: valid.toString() };
      }
      currentUrl = new URL(loc, valid.toString()).toString();
      continue;
    }
    return { response, finalUrl: valid.toString() };
  }
  throw new Error('Too many redirects.');
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function rewriteHtmlForProxy(html: string, finalUrl: string): string {
  // Strip restrictive CSP meta tags and manifest links that trigger CORS noise on opaque origins
  let cleaned = html
    .replace(/<meta[^>]*http-equiv\s*=\s*["']?(?:content-security-policy|x-frame-options)["']?[^>]*>/gi, '')
    .replace(/<link[^>]*rel\s*=\s*["']?manifest["']?[^>]*>/gi, '');

  const baseTag = `<base href="${escapeHtmlAttr(finalUrl)}" />`;
  const bridgeScript = `<script>
(function() {
  var originUrl = ${JSON.stringify(finalUrl)};
  function toAbs(u) {
    try { return new URL(u, originUrl).href; } catch (e) { return null; }
  }
  var DOWNLOAD_RE = /\\.(exe|msi|dmg|pkg|deb|rpm|appimage|apk|zip|tar|gz|tgz|7z|rar|iso|bin|pdf|docx|xlsx|pptx|csv|mp3|wav|ogg|flac|mp4|webm|mov|png|jpg|jpeg|gif|webp|svg|bmp|ico|posapp)$/i;
  function isDownloadUrl(abs) {
    try {
      var u = new URL(abs);
      if (DOWNLOAD_RE.test(u.pathname)) return true;
    } catch (e) {}
    return false;
  }
  function isDownloadLink(el, abs) {
    if (el && el.hasAttribute && el.hasAttribute('download')) return true;
    return isDownloadUrl(abs);
  }

  // ---- Universal Opaque-Origin Shims (fixes modern SPAs inside sandbox="allow-scripts allow-forms") ----
  function makeMemStorage() {
    var m = Object.create(null);
    return {
      getItem: function(k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function(k, v) { m[String(k)] = String(v); },
      removeItem: function(k) { delete m[String(k)]; },
      clear: function() { m = Object.create(null); },
      key: function(i) { return Object.keys(m)[i] || null; },
      get length() { return Object.keys(m).length; }
    };
  }
  var needsStorageShim = false;
  try { window.localStorage.setItem('__pc_t', '1'); window.localStorage.removeItem('__pc_t'); } catch (e) { needsStorageShim = true; }
  if (needsStorageShim) {
    var memLS = makeMemStorage();
    var memSS = makeMemStorage();
    try { Object.defineProperty(window, 'localStorage', { value: memLS, configurable: true, enumerable: true }); } catch (err) {}
    try { Object.defineProperty(window, 'sessionStorage', { value: memSS, configurable: true, enumerable: true }); } catch (err) {}
  }

  var needsCookieShim = false;
  try { var _cTest = document.cookie; void _cTest; } catch (e) { needsCookieShim = true; }
  if (needsCookieShim) {
    var _cookieStore = Object.create(null);
    try {
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get: function() {
          return Object.keys(_cookieStore).map(function(k) { return k + '=' + _cookieStore[k]; }).join('; ');
        },
        set: function(v) {
          var s = String(v);
          var part = s.split(';')[0] || '';
          var eq = part.indexOf('=');
          if (eq > 0) {
            var k = part.slice(0, eq).trim();
            var val = part.slice(eq + 1).trim();
            if (/max-age\\s*=\\s*0/i.test(s) || /expires=thu,\\s*01\\s*jan\\s*1970/i.test(s)) delete _cookieStore[k];
            else _cookieStore[k] = val;
          }
        }
      });
    } catch (err) {}
  }

  // Safe history.pushState / replaceState (throws SecurityError in opaque origins)
  try {
    var _origPush = history.pushState;
    var _origReplace = history.replaceState;
    history.pushState = function() { try { return _origPush.apply(history, arguments); } catch (e) {} };
    history.replaceState = function() { try { return _origReplace.apply(history, arguments); } catch (e) {} };
  } catch (e) {}

  // Safe navigator.locks (Supabase v2, Firebase, Auth0 call this inside getSession!)
  try {
    var lockShim = {
      request: function(name, optOrCb, maybeCb) {
        var cb = typeof optOrCb === 'function' ? optOrCb : maybeCb;
        var mode = (optOrCb && typeof optOrCb === 'object' && optOrCb.mode) || 'exclusive';
        try {
          return Promise.resolve(cb ? cb({ name: String(name), mode: mode }) : undefined);
        } catch (err) {
          return Promise.reject(err);
        }
      },
      query: function() { return Promise.resolve({ held: [], pending: [] }); }
    };
    var useLockShim = false;
    try {
      if (!navigator.locks || typeof navigator.locks.request !== 'function') useLockShim = true;
      else if (window.origin === 'null' || !self.origin || self.origin === 'null') useLockShim = true;
    } catch (e) { useLockShim = true; }
    if (useLockShim) {
      Object.defineProperty(navigator, 'locks', { value: lockShim, configurable: true });
    }
  } catch (e) {}

  // Safe window.caches (PWAs call caches.open / caches.keys)
  try {
    var useCacheShim = false;
    try { if (!window.caches) useCacheShim = true; else if (self.origin === 'null') useCacheShim = true; } catch (e) { useCacheShim = true; }
    if (useCacheShim) {
      var makeEmptyCache = function() {
        return {
          match: function() { return Promise.resolve(undefined); },
          matchAll: function() { return Promise.resolve([]); },
          add: function() { return Promise.resolve(); },
          addAll: function() { return Promise.resolve(); },
          put: function() { return Promise.resolve(); },
          delete: function() { return Promise.resolve(false); },
          keys: function() { return Promise.resolve([]); }
        };
      };
      Object.defineProperty(window, 'caches', {
        configurable: true,
        value: {
          open: function() { return Promise.resolve(makeEmptyCache()); },
          match: function() { return Promise.resolve(undefined); },
          has: function() { return Promise.resolve(false); },
          delete: function() { return Promise.resolve(false); },
          keys: function() { return Promise.resolve([]); }
        }
      });
    }
  } catch (e) {}

  // Safe BroadcastChannel (throws SecurityError in opaque origins)
  try {
    var testBc = new BroadcastChannel('__pc_test__');
    testBc.close();
  } catch (e) {
    try {
      window.BroadcastChannel = function(name) {
        this.name = String(name || '');
        this.onmessage = null;
        this.onmessageerror = null;
      };
      window.BroadcastChannel.prototype.postMessage = function() {};
      window.BroadcastChannel.prototype.close = function() {};
      window.BroadcastChannel.prototype.addEventListener = function() {};
      window.BroadcastChannel.prototype.removeEventListener = function() {};
      window.BroadcastChannel.prototype.dispatchEvent = function() { return true; };
    } catch (err) {}
  }

  // Safe navigator.serviceWorker (throws SecurityError in opaque origins)
  try {
    var swBad = false;
    try { if (navigator.serviceWorker && self.origin === 'null') swBad = true; } catch (e) { swBad = true; }
    if (swBad) {
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          controller: null,
          ready: new Promise(function() {}),
          register: function() { return Promise.reject(new Error('ServiceWorker disabled in proxy')); },
          getRegistration: function() { return Promise.resolve(undefined); },
          getRegistrations: function() { return Promise.resolve([]); },
          addEventListener: function() {},
          removeEventListener: function() {}
        }
      });
    }
  } catch (e) {}

  // Safe window.indexedDB (prevents synchronous SecurityError)
  try {
    var idbBad = false;
    try { void window.indexedDB; if (self.origin === 'null') idbBad = true; } catch (e) { idbBad = true; }
    if (idbBad) {
      Object.defineProperty(window, 'indexedDB', {
        configurable: true,
        value: {
          open: function() {
            var req = { error: new Error('IndexedDB disabled in proxy'), result: undefined, onerror: null, onsuccess: null, onupgradeneeded: null, addEventListener: function() {}, removeEventListener: function() {} };
            setTimeout(function() { if (typeof req.onerror === 'function') req.onerror({ target: req }); }, 0);
            return req;
          },
          deleteDatabase: function() { return { onerror: null, onsuccess: null }; },
          databases: function() { return Promise.resolve([]); }
        }
      });
    }
  } catch (e) {}

  // Report uncaught runtime errors to parent console for diagnostics
  window.addEventListener('error', function(ev) {
    try { window.parent.postMessage({ type: 'proan-browser-error', message: String(ev.message || 'Unknown error') }, '*'); } catch (e) {}
  });
  window.addEventListener('unhandledrejection', function(ev) {
    try { window.parent.postMessage({ type: 'proan-browser-error', message: String((ev.reason && ev.reason.message) || ev.reason || 'Unhandled rejection') }, '*'); } catch (e) {}
  });

  function forwardDataOrBlob(url, filename) {
    if (url.indexOf('data:') === 0) {
      window.parent.postMessage({ type: 'proan-browser-download', dataUrl: url, filename: filename || 'download' }, '*');
      return;
    }
    fetch(url).then(function(r) { return r.blob(); }).then(function(blob) {
      if (blob.size > 250 * 1024 * 1024) return;
      var fr = new FileReader();
      fr.onload = function() {
        window.parent.postMessage({ type: 'proan-browser-download', dataUrl: fr.result, filename: filename || 'download' }, '*');
      };
      fr.readAsDataURL(blob);
    }).catch(function() {});
  }

  function handleAnchorAction(el) {
    if (!el || !el.getAttribute) return false;
    var rawHref = el.getAttribute('href') || '';
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) return false;
    if (rawHref.indexOf('blob:') === 0 || rawHref.indexOf('data:') === 0) {
      forwardDataOrBlob(rawHref, el.getAttribute('download') || 'download');
      return true;
    }
    var abs = toAbs(rawHref);
    if (!abs || (!abs.startsWith('http://') && !abs.startsWith('https://'))) return false;
    if (isDownloadLink(el, abs)) {
      window.parent.postMessage({ type: 'proan-browser-download', url: abs, filename: el.getAttribute('download') || '' }, '*');
    } else {
      window.parent.postMessage({ type: 'proan-browser-navigate', url: abs }, '*');
    }
    return true;
  }

  document.addEventListener('click', function(ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (el && handleAnchorAction(el)) {
      ev.preventDefault();
    }
  }, true);

  // Intercept JS-triggered programmatic downloads (a.click())
  var origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function() {
    if (handleAnchorAction(this)) return;
    return origClick.apply(this, arguments);
  };

  // Intercept window.open so downloads & popups stay inside ProanOS
  window.open = function(url) {
    if (typeof url === 'string' && url) {
      if (url.indexOf('blob:') === 0 || url.indexOf('data:') === 0) {
        forwardDataOrBlob(url, 'download');
        return null;
      }
      var abs = toAbs(url);
      if (abs && (abs.startsWith('http://') || abs.startsWith('https://'))) {
        if (isDownloadUrl(abs)) {
          window.parent.postMessage({ type: 'proan-browser-download', url: abs, filename: '' }, '*');
        } else {
          window.parent.postMessage({ type: 'proan-browser-navigate', url: abs }, '*');
        }
      }
    }
    return null;
  };

  document.addEventListener('submit', function(ev) {
    var form = ev.target;
    if (!form || !form.getAttribute) return;
    var method = (form.getAttribute('method') || 'get').toLowerCase();
    if (method === 'get') {
      var action = form.getAttribute('action') || originUrl;
      var abs = toAbs(action);
      if (abs) {
        ev.preventDefault();
        var u = new URL(abs);
        var fd = new FormData(form);
        fd.forEach(function(v, k) { if (typeof v === 'string') u.searchParams.set(k, v); });
        window.parent.postMessage({ type: 'proan-browser-navigate', url: u.href }, '*');
      }
    }
  }, true);
  try {
    var t = document.title || '';
    window.parent.postMessage({ type: 'proan-browser-loaded', url: originUrl, title: t }, '*');
  } catch (e) {}
})();
</script>`;

  if (/<head[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<head[^>]*>/i, (m) => `${m}\n${baseTag}\n${bridgeScript}`);
  } else {
    cleaned = `${baseTag}\n${bridgeScript}\n${cleaned}`;
  }
  return cleaned;
}

// ---------------- Single-Use License Key Registry (Server-Side) ----------------
interface LicenseRecord {
  keyHash: string;
  used: boolean;
  usedByEmail?: string;
  usedAt?: number;
}

const LICENSE_FILE = path.resolve(__dirname, '.proanos-licenses.json');
// Pre-seeded SHA-256 hashes of single-use, non-expiring license keys (never stored in plaintext)
const INITIAL_LICENSES: LicenseRecord[] = [
  { keyHash: '70753a1581d2848a96639c805e588f2342d3cdf528d2f6c4b5dd18f802e63a01', used: false },
  { keyHash: 'e4a97f7308e4fb0d9ae62306f56930bb5645cec609dc564e2425df9d969ff168', used: false },
  { keyHash: '273a535adb451032f54b36dfa71c1f65f126b6bf3d41d7cd2d4b162cb6f0c0da', used: false },
  { keyHash: 'eeb9e7604f32bbc1df6301f102533f82a06f3e3d7fd066e59c40e5ced468c91e', used: false },
  { keyHash: '2ac748f4aee0db29815ff3b741860c347c0fab942b6f1cee29ce2dc923a647ad', used: false },
  { keyHash: '5bccae5180e9121b857ac491250c4235e1af7cd1dde4f92536620372255e2c05', used: false },
  { keyHash: 'd0dde977357666da304c3a9f4eca205279d409cb1cc7d38099e3ce54f5510cdd', used: false },
  { keyHash: '24beab8939b12d3c9002459b3a10c5d8c822d121145ee4b6d1779f7c629f1f3d', used: false },
  { keyHash: '2cc36ebf31cd1ba9fdb10630270d8024ccf087976b786524d64df252cbbda516', used: false },
  { keyHash: 'fcfcb149b5638256ce2ce40bea30c3eb62088c8f1c40f00c41a00e67e655cd15', used: false },
  { keyHash: '6e89afd8623a800f470bec63c1c2b8f7f910ceea56e03786699c6a9f8a3dbbd7', used: false },
];

function loadLicenses(): LicenseRecord[] {
  try {
    if (fs.existsSync(LICENSE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LICENSE_FILE, 'utf-8'));
      if (Array.isArray(parsed)) {
        const existingHashes = new Set(parsed.map((r: LicenseRecord) => r.keyHash));
        const additions = INITIAL_LICENSES.filter((r) => !existingHashes.has(r.keyHash));
        if (additions.length > 0) {
          const merged = [...parsed, ...additions];
          fs.writeFileSync(LICENSE_FILE, JSON.stringify(merged, null, 2));
          return merged;
        }
        return parsed;
      }
    }
  } catch {
    // Re-seed if unreadable
  }
  fs.writeFileSync(LICENSE_FILE, JSON.stringify(INITIAL_LICENSES, null, 2));
  return [...INITIAL_LICENSES];
}

function persistLicenses(records: LicenseRecord[]): void {
  fs.writeFileSync(LICENSE_FILE, JSON.stringify(records, null, 2));
}

// Initialize license store on startup
loadLicenses();

// ---------------- API Routes ----------------

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', os: 'ProanOS', aiConfigured: Boolean(process.env.GEMINI_API_KEY) });
});

app.post('/api/license/redeem', (req: Request, res: Response) => {
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const rawKey = typeof req.body?.licenseKey === 'string' ? req.body.licenseKey.trim().toUpperCase() : '';

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
    return;
  }
  if (rawKey.length < 8) {
    res.status(400).json({ ok: false, error: 'Please enter a valid license key.' });
    return;
  }

  const submittedHash = crypto.createHash('sha256').update(rawKey).digest('hex');
  const submittedBuf = Buffer.from(submittedHash, 'hex');
  const records = loadLicenses();
  const match = records.find((rec) => {
    const targetBuf = Buffer.from(rec.keyHash, 'hex');
    return targetBuf.length === submittedBuf.length && crypto.timingSafeEqual(targetBuf, submittedBuf);
  });

  if (!match) {
    res.status(403).json({ ok: false, error: 'Invalid license key.' });
    return;
  }

  if (match.used) {
    res.status(409).json({
      ok: false,
      error: 'This license key has already been used and cannot be redeemed again.',
    });
    return;
  }

  match.used = true;
  match.usedByEmail = rawEmail;
  match.usedAt = Date.now();
  persistLicenses(records);

  res.json({
    ok: true,
    email: rawEmail,
    activatedAt: match.usedAt,
  });
});

// Check whether a remote site allows direct iframe embedding (fixes SPA sites like proanchat.com)
app.get('/api/check-embed', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) {
    res.status(400).json({ canEmbed: false, reason: 'Missing url.' });
    return;
  }
  try {
    const valid = await validateExternalUrl(rawUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    let response: globalThis.Response;
    try {
      response = await fetch(valid.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
      });
    } finally {
      clearTimeout(timer);
    }
    // Check redirect destination SSRF safety as well
    if (response.url) {
      await validateExternalUrl(response.url);
    }

    const xfo = (response.headers.get('x-frame-options') || '').toLowerCase();
    const csp = (response.headers.get('content-security-policy') || '').toLowerCase();
    const blockedByXfo = xfo.includes('deny') || xfo.includes('sameorigin');
    const frameAncestorsMatch = csp.match(/frame-ancestors\s+([^;]+)/);
    let blockedByCsp = false;
    if (frameAncestorsMatch) {
      const val = frameAncestorsMatch[1].trim();
      if (val.includes("'none'") || (val.includes("'self'") && !val.includes('*') && !val.includes('https:'))) {
        blockedByCsp = true;
      }
    }
    const canEmbed = !blockedByXfo && !blockedByCsp;
    res.json({
      canEmbed,
      finalUrl: response.url || valid.toString(),
      reason: blockedByXfo ? `X-Frame-Options: ${xfo}` : blockedByCsp ? 'CSP frame-ancestors restriction' : 'Direct embed permitted',
    });
  } catch (err: unknown) {
    res.json({
      canEmbed: false,
      reason: err instanceof Error ? err.message : 'Unable to probe headers',
    });
  }
});

// Real World Wide Web proxy for ProanWeb browser
app.get('/api/proxy', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) {
    res.status(400).send('Missing url parameter.');
    return;
  }

  try {
    const { response, finalUrl } = await safeFetchWithRedirects(rawUrl);
    const contentType = response.headers.get('content-type') || 'text/plain; charset=utf-8';
    const lowerType = contentType.toLowerCase();

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Proan-Final-Url', finalUrl);
    res.setHeader('Referrer-Policy', 'no-referrer');

    const disposition = (response.headers.get('content-disposition') || '').toLowerCase();
    const isAttachment = disposition.includes('attachment');
    const isBinaryDownload =
      isAttachment ||
      lowerType.includes('application/octet-stream') ||
      lowerType.includes('application/x-msdownload') ||
      lowerType.includes('application/vnd.microsoft.portable-executable') ||
      lowerType.includes('application/zip') ||
      lowerType.includes('application/x-zip') ||
      lowerType.includes('application/gzip') ||
      lowerType.includes('application/x-tar') ||
      lowerType.includes('application/pdf') ||
      lowerType.includes('application/vnd.android.package-archive') ||
      lowerType.includes('application/x-apple-diskimage') ||
      lowerType.includes('application/vnd.debian.binary-package') ||
      lowerType.includes('application/x-rpm') ||
      lowerType.includes('application/x-iso9660-image');

    if (isBinaryDownload) {
      let dlName = '';
      const dispMatch = (response.headers.get('content-disposition') || '').match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
      if (dispMatch && dispMatch[1]) {
        try {
          dlName = decodeURIComponent(dispMatch[1]);
        } catch {
          dlName = dispMatch[1];
        }
      }
      const safeName = escapeHtmlAttr(dlName || 'file');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(200).send(`<!doctype html>
<html>
<head><meta charset="utf-8"><style>
body { font-family: system-ui, sans-serif; background: #09090b; color: #f4f4f5; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; padding:24px; box-sizing:border-box; }
.card { max-width:440px; background:#18181b; border:1px solid rgba(220,38,38,0.35); border-radius:14px; padding:24px; text-align:center; }
h1 { font-size:16px; margin:0 0 8px; }
p { font-size:12px; color:#a1a1aa; line-height:1.5; margin:0; }
code { display:block; margin-top:10px; padding:8px 10px; background:#09090b; border-radius:8px; color:#f87171; font-size:11px; word-break:break-all; }
</style></head>
<body>
<div class="card">
<h1>Sending download to ProanOS…</h1>
<p>This file is being saved directly to <strong>/home/user/Downloads</strong> inside ProanOS instead of your real computer.</p>
<code>${safeName}</code>
</div>
<script>
try {
  window.parent.postMessage({ type: 'proan-browser-download', url: ${JSON.stringify(finalUrl)}, filename: ${JSON.stringify(dlName)} }, '*');
} catch (e) {}
</script>
</body></html>`);
      return;
    }

    if (lowerType.includes('text/html') || lowerType.includes('application/xhtml+xml')) {
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.length > 5 * 1024 * 1024) {
        res.status(413).send('Page exceeds 5 MB proxy limit.');
        return;
      }
      const html = rewriteHtmlForProxy(buf.toString('utf-8'), finalUrl);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(response.status).send(html);
      return;
    }

    const allowedBinary =
      lowerType.startsWith('image/') ||
      lowerType.startsWith('text/') ||
      lowerType.includes('application/json') ||
      lowerType.includes('application/xml') ||
      lowerType.includes('application/javascript');

    if (!allowedBinary) {
      res.status(415).send(`Unsupported proxied content type: ${contentType}`);
      return;
    }

    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024) {
      res.status(413).send('Resource exceeds 5 MB proxy limit.');
      return;
    }
    res.setHeader('Content-Type', contentType);
    res.status(response.status).send(buf);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unable to fetch remote URL.';
    const safeMsg = escapeHtmlAttr(message);
    res.status(502).setHeader('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html>
<html>
<head><meta charset="utf-8"><style>
body { font-family: system-ui, sans-serif; background: #0f172a; color: #e2e8f0; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; padding:24px; box-sizing:border-box; }
.card { max-width:520px; background:#1e293b; border:1px solid #334155; border-radius:14px; padding:28px; }
h1 { font-size:18px; margin:0 0 8px; }
p { font-size:14px; color:#94a3b8; line-height:1.5; margin:0; }
code { display:block; margin-top:12px; padding:10px 12px; background:#0f172a; border-radius:8px; color:#f87171; font-size:12px; word-break:break-word; }
</style></head>
<body><div class="card">
<h1>Could not load web page</h1>
<p>ProanWeb proxy encountered an error reaching the requested address. Some sites block automated proxies or require direct browsing.</p>
<code>${safeMsg}</code>
</div></body></html>`);
  }
});

function extractSuggestedFilename(response: globalThis.Response, finalUrl: string): string {
  let suggestedName = 'download';
  try {
    const disp = response.headers.get('content-disposition') || '';
    const dispMatch = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
    if (dispMatch && dispMatch[1]) {
      suggestedName = decodeURIComponent(dispMatch[1]);
    } else {
      const u = new URL(finalUrl);
      const seg = u.pathname.split('/').filter(Boolean).pop();
      if (seg) suggestedName = decodeURIComponent(seg);
    }
  } catch {
    // Fallback
  }
  return suggestedName.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120) || 'download';
}

// Probe remote file size, filename, and Range support for chunked large downloads
app.post('/api/download-meta', async (req: Request, res: Response) => {
  const rawUrl = String(req.body?.url || '').trim();
  if (!rawUrl) {
    res.status(400).json({ error: 'Missing url.' });
    return;
  }
  const maxBytes = 250 * 1024 * 1024;
  try {
    const { response, finalUrl } = await safeFetchWithRedirects(rawUrl, 5, { Range: 'bytes=0-0' });
    if (response.body) {
      await response.body.cancel().catch(() => {});
    }
    if (!response.ok && response.status !== 206) {
      res.status(response.status).json({ error: `Remote server returned HTTP ${response.status} ${response.statusText}` });
      return;
    }
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const contentRange = response.headers.get('content-range') || '';
    const acceptRanges = (response.headers.get('accept-ranges') || '').toLowerCase();
    const contentLen = response.headers.get('content-length');

    let totalSize: number | null = null;
    let supportsRange = false;
    const rangeMatch = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
    if (response.status === 206 && rangeMatch) {
      totalSize = Number(rangeMatch[1]);
      supportsRange = true;
    } else if (contentLen) {
      const parsed = Number(contentLen);
      if (Number.isFinite(parsed) && parsed > 0) totalSize = parsed;
      supportsRange = acceptRanges.includes('bytes');
    }

    if (totalSize && totalSize > maxBytes) {
      res.status(413).json({ error: `File (${(totalSize / (1024 * 1024)).toFixed(1)} MB) exceeds the 250 MB download limit.` });
      return;
    }

    res.json({
      finalUrl,
      fileName: extractSuggestedFilename(response, finalUrl),
      contentType,
      totalSize,
      supportsRange,
    });
  } catch (err: unknown) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to probe file.' });
  }
});

// Fetch a single byte range chunk (keeps each response well under Cloud Run's ~32 MB proxy limit)
app.post('/api/download-chunk', async (req: Request, res: Response) => {
  const rawUrl = String(req.body?.url || '').trim();
  const start = Number(req.body?.start);
  const end = Number(req.body?.end);
  if (!rawUrl || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
    res.status(400).json({ error: 'Invalid chunk request.' });
    return;
  }
  const chunkLen = end - start + 1;
  if (chunkLen > 8 * 1024 * 1024) {
    res.status(400).json({ error: 'Chunk size exceeds 8 MB.' });
    return;
  }
  try {
    const { response } = await safeFetchWithRedirects(rawUrl, 5, { Range: `bytes=${start}-${end}` });
    if (response.status !== 206 && response.status !== 200) {
      res.status(response.status).json({ error: `Chunk fetch failed with HTTP ${response.status}` });
      return;
    }
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024 + 1024) {
      res.status(413).json({ error: 'Upstream server ignored Range header.' });
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Proan-Range', response.headers.get('content-range') || '');
    res.status(200).send(buf);
  } catch (err: unknown) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Chunk download failed.' });
  }
});

// Binary-safe remote download endpoint for ProanOS File Explorer
app.post('/api/download-file', async (req: Request, res: Response) => {
  const rawUrl = String(req.body?.url || '').trim();
  if (!rawUrl) {
    res.status(400).json({ error: 'Missing url.' });
    return;
  }
  try {
    const { response, finalUrl } = await safeFetchWithRedirects(rawUrl);
    if (!response.ok) {
      res.status(response.status).json({ error: `Remote server returned HTTP ${response.status} ${response.statusText}` });
      return;
    }
    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const contentLengthHeader = response.headers.get('content-length');
    const maxBytes = 250 * 1024 * 1024;
    if (contentLengthHeader) {
      const expected = Number(contentLengthHeader);
      if (Number.isFinite(expected) && expected > maxBytes) {
        res.status(413).json({ error: `File (${(expected / (1024 * 1024)).toFixed(1)} MB) exceeds the 250 MB download limit.` });
        return;
      }
    }

    let suggestedName = 'download';
    try {
      const disp = response.headers.get('content-disposition') || '';
      const dispMatch = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
      if (dispMatch && dispMatch[1]) {
        suggestedName = decodeURIComponent(dispMatch[1]);
      } else {
        const u = new URL(finalUrl);
        const seg = u.pathname.split('/').filter(Boolean).pop();
        if (seg) suggestedName = decodeURIComponent(seg);
      }
    } catch {
      // Fallback to default name
    }
    suggestedName = suggestedName.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120) || 'download';

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Proan-Final-Url', finalUrl);
    res.setHeader('X-Proan-Filename', encodeURIComponent(suggestedName));
    if (contentLengthHeader) {
      res.setHeader('Content-Length', contentLengthHeader);
    }

    if (!response.body) {
      res.status(200).end();
      return;
    }

    const reader = response.body.getReader();
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (res.destroyed) {
          await reader.cancel();
          return;
        }
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          if (!res.headersSent) {
            res.status(413).json({ error: 'File exceeds the 250 MB download limit.' });
          } else {
            res.destroy(new Error('File exceeds the 250 MB download limit.'));
          }
          return;
        }
        const ok = res.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        if (!ok) {
          await new Promise<void>((resolve) => res.once('drain', resolve));
        }
      }
      res.end();
    } catch (streamErr) {
      if (!res.headersSent) {
        res.status(502).json({ error: streamErr instanceof Error ? streamErr.message : 'Stream interrupted.' });
      } else {
        res.end();
      }
    }
  } catch (err: unknown) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Download failed.' });
  }
});

// ---------------- Safe Installer Unpacking (7zz + ASAR, never executes binaries) ----------------
interface UploadSession {
  filePath: string;
  size: number;
  createdAt: number;
}
const uploadSessions = new Map<string, UploadSession>();

function cleanupStaleUploadSessions() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [id, sess] of uploadSessions.entries()) {
    if (sess.createdAt < cutoff) {
      uploadSessions.delete(id);
      fs.rmSync(path.dirname(sess.filePath), { recursive: true, force: true });
    }
  }
}

app.post('/api/installer/unpack-url', async (req: Request, res: Response) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ ok: false, error: 'Missing installer URL.' });
    return;
  }
  const maxBytes = 250 * 1024 * 1024;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proanos-dl-'));
  const tmpFile = path.join(tmpDir, 'installer.bin');
  try {
    const { response } = await safeFetchWithRedirects(rawUrl);
    if (!response.ok || !response.body) {
      res.status(response.status || 502).json({ ok: false, error: `Could not fetch installer (HTTP ${response.status}).` });
      return;
    }
    const lenHeader = response.headers.get('content-length');
    if (lenHeader && Number(lenHeader) > maxBytes) {
      res.status(413).json({ ok: false, error: 'Installer exceeds 250 MB limit.' });
      return;
    }
    const ws = fs.createWriteStream(tmpFile);
    const reader = response.body.getReader();
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          ws.destroy();
          res.status(413).json({ ok: false, error: 'Installer exceeds 250 MB limit.' });
          return;
        }
        const ok = ws.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        if (!ok) await new Promise<void>((resolve) => ws.once('drain', resolve));
      }
      await new Promise<void>((resolve, reject) => {
        ws.end(() => resolve());
        ws.on('error', reject);
      });
    } catch (err) {
      ws.destroy();
      throw err;
    }

    const result = await unpackInstallerFile(tmpFile);
    res.json(result);
  } catch (err: unknown) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to unpack installer.' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

app.post('/api/installer/upload-init', (_req: Request, res: Response) => {
  cleanupStaleUploadSessions();
  const sessionId = crypto.randomBytes(16).toString('hex');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proanos-up-'));
  const filePath = path.join(tmpDir, 'installer.bin');
  fs.writeFileSync(filePath, Buffer.alloc(0));
  uploadSessions.set(sessionId, { filePath, size: 0, createdAt: Date.now() });
  res.json({ ok: true, sessionId });
});

app.post(
  '/api/installer/upload-chunk',
  express.raw({ type: 'application/octet-stream', limit: '8mb' }),
  (req: Request, res: Response) => {
    const sessionId = String(req.query.sessionId || '');
    const sess = uploadSessions.get(sessionId);
    if (!sess) {
      res.status(404).json({ ok: false, error: 'Upload session not found or expired.' });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length === 0) {
      res.status(400).json({ ok: false, error: 'Empty chunk.' });
      return;
    }
    if (sess.size + buf.length > 250 * 1024 * 1024) {
      uploadSessions.delete(sessionId);
      fs.rmSync(path.dirname(sess.filePath), { recursive: true, force: true });
      res.status(413).json({ ok: false, error: 'Installer exceeds 250 MB limit.' });
      return;
    }
    fs.appendFileSync(sess.filePath, buf);
    sess.size += buf.length;
    res.json({ ok: true, received: sess.size });
  },
);

app.post('/api/installer/upload-finish', async (req: Request, res: Response) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
  const sess = uploadSessions.get(sessionId);
  if (!sess) {
    res.status(404).json({ ok: false, error: 'Upload session not found or expired.' });
    return;
  }
  uploadSessions.delete(sessionId);
  try {
    const result = await unpackInstallerFile(sess.filePath);
    res.json(result);
  } catch (err: unknown) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to unpack installer.' });
  } finally {
    fs.rmSync(path.dirname(sess.filePath), { recursive: true, force: true });
  }
});

// Lightweight fetch endpoint for terminal curl / wget
app.post('/api/fetch', async (req: Request, res: Response) => {
  const rawUrl = String(req.body?.url || '').trim();
  if (!rawUrl) {
    res.status(400).json({ error: 'Missing url.' });
    return;
  }
  try {
    const { response, finalUrl } = await safeFetchWithRedirects(rawUrl);
    const contentType = response.headers.get('content-type') || 'text/plain';
    const rawBuf = Buffer.from(await response.arrayBuffer());
    const truncated = rawBuf.length > 512 * 1024;
    const body = rawBuf.subarray(0, 512 * 1024).toString('utf-8');
    res.json({
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      finalUrl,
      contentType,
      bytes: rawBuf.length,
      truncated,
      body,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Request failed.';
    res.status(502).json({ error: message });
  }
});

// Gemini AI Assistant endpoint (Interactions API, stateless)
app.post('/api/ai', async (req: Request, res: Response) => {
  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error: 'AI Assistant is not configured. Add GEMINI_API_KEY in Settings > Secrets to enable responses.',
    });
    return;
  }

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  const contextFile = typeof req.body?.contextFile === 'string' ? req.body.contextFile : '';
  const contextCode = typeof req.body?.contextCode === 'string' ? req.body.contextCode.slice(0, 12000) : '';

  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }

  const systemInstruction = `You are the built-in ProanOS AI coding and shell assistant. Help users write, debug, and explain code, shell commands (Linux bash and Windows PowerShell/cmd), and ProanOS .posapp packages. Keep explanations clear, concise, and practical. Format code blocks with proper language tags.`;

  try {
    const inputBlocks: Array<{ type: string; content: Array<{ type: string; text: string }> }> = [];
    for (const msg of history.slice(-10)) {
      if (msg && typeof msg.text === 'string' && (msg.role === 'user' || msg.role === 'model')) {
        inputBlocks.push({
          type: msg.role === 'user' ? 'user_input' : 'model_output',
          content: [{ type: 'text', text: msg.text.slice(0, 8000) }],
        });
      }
    }

    const fullPrompt = contextCode
      ? `Active file: ${contextFile || 'untitled'}\n\`\`\`\n${contextCode}\n\`\`\`\n\nUser request: ${prompt}`
      : prompt;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input:
        inputBlocks.length > 0
          ? [...inputBlocks, { type: 'user_input', content: [{ type: 'text', text: fullPrompt }] }]
          : fullPrompt,
      system_instruction: systemInstruction,
      store: false,
    });

    const text = interaction.output_text ?? 'No response text generated.';
    res.json({ text });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gemini request failed.';
    res.status(502).json({ error: message });
  }
});

// ---------------- Static / Vite Middleware ----------------
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ProanOS server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ProanOS server:', err);
  process.exit(1);
});
