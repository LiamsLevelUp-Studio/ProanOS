import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Home,
  Loader2,
  Plus,
  RotateCw,
  Shield,
  X,
} from 'lucide-react';
import { downloadFileChunked } from '../os/chunkedDownload';
import { formatBytes, getExtension, INSTALLER_EXTS } from '../os/constants';
import { useOs } from '../os/OsContext';
import { hasBackendApi } from '../os/runtimeEnv';
import { normalizePath, vfsWriteFile } from '../os/vfs';

interface BrowserTab {
  id: string;
  title: string;
  url: string;
  mode: 'home' | 'proxy' | 'direct';
  history: string[];
  historyIdx: number;
}

interface DownloadEntry {
  id: string;
  fileName: string;
  vfsPath: string;
  size: number;
  received?: number;
  totalSize?: number;
  status: 'downloading' | 'done' | 'error';
  error?: string;
  sourceUrl?: string;
}

const BOOKMARKS = [
  { label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Operating_system' },
  { label: 'Hacker News', url: 'https://news.ycombinator.com' },
  { label: 'Example.com', url: 'https://example.com' },
  { label: 'RFC Editor', url: 'https://www.rfc-editor.org' },
];

function makeTab(url = 'proanos://newtab'): BrowserTab {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: url === 'proanos://newtab' ? 'New Tab' : url,
    url,
    mode: url === 'proanos://newtab' ? 'home' : 'proxy',
    history: [url],
    historyIdx: 0,
  };
}

function normalizeUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'proanos://newtab') return 'proanos://newtab';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(trimmed) && !trimmed.includes(' ')) {
    return `https://${trimmed}`;
  }
  return `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(trimmed)}`;
}

function decodeDataUrl(dataUrl: string): { bytes: Uint8Array; mime: string } | null {
  const match = dataUrl.match(/^data:([^;,]*)(;base64)?,([\s\S]*)$/);
  if (!match) return null;
  const mime = match[1] || 'application/octet-stream';
  const isBase64 = Boolean(match[2]);
  const payload = match[3] || '';
  if (isBase64) {
    const bin = atob(payload);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, mime };
  }
  return { bytes: new TextEncoder().encode(decodeURIComponent(payload)), mime };
}

export function BrowserApp({ payload }: { payload?: Record<string, unknown> }) {
  const { openApp, openFile, notify, settings, updateSettings } = useOs();
  const initialUrl = typeof payload?.url === 'string' ? payload.url : 'proanos://newtab';
  const [tabs, setTabs] = useState<BrowserTab[]>([makeTab(initialUrl)]);
  const [activeId, setActiveId] = useState<string>(() => tabs[0].id);
  const [addressInput, setAddressInput] = useState(initialUrl === 'proanos://newtab' ? '' : initialUrl);
  const [refreshKey, setRefreshKey] = useState(0);
  const [detecting, setDetecting] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [downloads, setDownloads] = useState<DownloadEntry[]>([]);
  const [backendAvailable, setBackendAvailable] = useState<boolean>(true);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    hasBackendApi().then((ok) => {
      setBackendAvailable(ok);
      if (!ok) {
        setTabs((prev) =>
          prev.map((t) => (t.mode === 'proxy' ? { ...t, mode: 'direct' } : t)),
        );
      }
    });
  }, []);

  const activeTab = tabs.find((t) => t.id === activeId) || tabs[0];

  useEffect(() => {
    setAddressInput(activeTab.url === 'proanos://newtab' ? '' : activeTab.url);
  }, [activeTab.id, activeTab.url]);

  const saveDataUrlToProanOs = useCallback(
    async (dataUrl: string, preferredName?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const safeName = (preferredName?.trim() || `download-${Date.now()}`).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
      const decoded = decodeDataUrl(dataUrl);
      if (!decoded) return;
      if (decoded.bytes.byteLength > 250 * 1024 * 1024) {
        notify('Download Too Large', 'Files over 250 MB exceed the download limit.', 'error');
        return;
      }
      const destPath = normalizePath(`/home/user/Downloads/${safeName}`);
      await vfsWriteFile(destPath, decoded.bytes, decoded.mime);
      setDownloadsOpen(true);
      setDownloads((prev) => [
        { id, fileName: safeName, vfsPath: destPath, size: decoded.bytes.byteLength, status: 'done' },
        ...prev,
      ]);
      notify('Saved to ProanOS', `Downloaded "${safeName}" (${formatBytes(decoded.bytes.byteLength)}) to /home/user/Downloads.`, 'success');
    },
    [notify],
  );

  const saveUrlToProanOs = useCallback(
    async (rawUrl: string, preferredName?: string) => {
      const cleanUrl = rawUrl.trim();
      if (!cleanUrl) return;
      const targetUrl = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `https://${cleanUrl}`;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      let fallbackName = preferredName?.trim() || 'download';
      if (!preferredName) {
        try {
          const seg = new URL(targetUrl).pathname.split('/').filter(Boolean).pop();
          if (seg) fallbackName = decodeURIComponent(seg);
        } catch {
          // keep default
        }
      }

      const sourceUrl = /^https?:\/\//i.test(activeTab.url) ? activeTab.url : undefined;
      setDownloadsOpen(true);
      setDownloads((prev) => [
        {
          id,
          fileName: fallbackName,
          vfsPath: `/home/user/Downloads/${fallbackName}`,
          size: 0,
          status: 'downloading',
          sourceUrl,
        },
        ...prev,
      ]);

      try {
        const result = await downloadFileChunked(targetUrl, preferredName, ({ received, totalSize, fileName }) => {
          setDownloads((prev) =>
            prev.map((d) =>
              d.id === id ? { ...d, fileName, received, totalSize } : d,
            ),
          );
        });
        const destPath = normalizePath(`/home/user/Downloads/${result.fileName}`);
        await vfsWriteFile(destPath, result.bytes, result.contentType);

        if (sourceUrl) {
          updateSettings({
            downloadSources: { ...(settings.downloadSources || {}), [destPath]: sourceUrl },
          });
        }

        setDownloads((prev) =>
          prev.map((d) =>
            d.id === id
              ? {
                  ...d,
                  fileName: result.fileName,
                  vfsPath: destPath,
                  size: result.bytes.byteLength,
                  received: result.bytes.byteLength,
                  totalSize: result.bytes.byteLength,
                  status: 'done',
                  sourceUrl,
                }
              : d,
          ),
        );
        notify('Saved to ProanOS', `Downloaded "${result.fileName}" (${formatBytes(result.bytes.byteLength)}) to /home/user/Downloads.`, 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to save file into ProanOS.';
        setDownloads((prev) =>
          prev.map((d) => (d.id === id ? { ...d, status: 'error', error: msg } : d)),
        );
        notify('Download Failed', msg, 'error');
      }
    },
    [notify, activeTab.url, settings.downloadSources, updateSettings],
  );

  // Listen to navigation and one-click download postMessages from proxied pages
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (!ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'proan-browser-navigate' && typeof ev.data.url === 'string') {
        navigateTo(ev.data.url);
      } else if (ev.data.type === 'proan-browser-download') {
        const fname = typeof ev.data.filename === 'string' ? ev.data.filename : undefined;
        if (typeof ev.data.dataUrl === 'string') {
          saveDataUrlToProanOs(ev.data.dataUrl, fname);
        } else if (typeof ev.data.url === 'string') {
          saveUrlToProanOs(ev.data.url, fname);
        }
      } else if (ev.data.type === 'proan-browser-loaded' && typeof ev.data.title === 'string' && ev.data.title.trim()) {
        setTabs((prev) =>
          prev.map((t) => (t.id === activeId ? { ...t, title: ev.data.title.slice(0, 32) } : t)),
        );
      } else if (ev.data.type === 'proan-browser-error' && typeof ev.data.message === 'string') {
        console.warn('[ProanWeb Proxy]', ev.data.message);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [activeId, saveUrlToProanOs, saveDataUrlToProanOs]);

  const applyNav = (url: string, nextMode: 'home' | 'proxy' | 'direct') => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== activeId) return t;
        const nextHist = [...t.history.slice(0, t.historyIdx + 1), url];
        let title = 'New Tab';
        if (url !== 'proanos://newtab') {
          try {
            title = new URL(url).hostname;
          } catch {
            title = url;
          }
        }
        return { ...t, url, mode: nextMode, title, history: nextHist, historyIdx: nextHist.length - 1 };
      }),
    );
    setAddressInput(url === 'proanos://newtab' ? '' : url);
  };

  const navigateTo = async (raw: string, forcedMode?: 'proxy' | 'direct') => {
    const url = normalizeUrlInput(raw);
    if (url === 'proanos://newtab') {
      applyNav(url, 'home');
      return;
    }
    const online = await hasBackendApi();
    setBackendAvailable(online);
    if (!online) {
      if (forcedMode === 'proxy') {
        notify(
          'Proxy Unavailable on Static Host',
          'Proxy mode requires the ProanOS Node server. Using Direct mode.',
          'info',
        );
      }
      applyNav(url, 'direct');
      return;
    }
    if (forcedMode) {
      applyNav(url, forcedMode);
      return;
    }
    setDetecting(true);
    try {
      const res = await fetch(`./api/check-embed?url=${encodeURIComponent(url)}`);
      const data = await res.json();
      applyNav(url, data?.canEmbed ? 'direct' : 'proxy');
    } catch {
      applyNav(url, 'proxy');
    } finally {
      setDetecting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateTo(addressInput);
  };

  const goBack = () => {
    if (activeTab.historyIdx <= 0) return;
    const nextIdx = activeTab.historyIdx - 1;
    const url = activeTab.history[nextIdx];
    setTabs((prev) =>
      prev.map((t) => (t.id === activeId ? { ...t, url, mode: url === 'proanos://newtab' ? 'home' : t.mode, historyIdx: nextIdx } : t)),
    );
  };

  const goForward = () => {
    if (activeTab.historyIdx >= activeTab.history.length - 1) return;
    const nextIdx = activeTab.historyIdx + 1;
    const url = activeTab.history[nextIdx];
    setTabs((prev) =>
      prev.map((t) => (t.id === activeId ? { ...t, url, mode: url === 'proanos://newtab' ? 'home' : t.mode, historyIdx: nextIdx } : t)),
    );
  };

  const addTab = () => {
    const t = makeTab();
    setTabs((prev) => [...prev, t]);
    setActiveId(t.id);
  };

  const closeTab = (id: string) => {
    if (tabs.length === 1) {
      navigateTo('proanos://newtab');
      return;
    }
    const next = tabs.filter((t) => t.id !== id);
    setTabs(next);
    if (activeId === id) setActiveId(next[next.length - 1].id);
  };

  const iframeSrc =
    activeTab.mode === 'proxy' && backendAvailable
      ? `./api/proxy?url=${encodeURIComponent(activeTab.url)}&r=${refreshKey}`
      : activeTab.url;

  const activeDownloads = downloads.filter((d) => d.status === 'downloading').length;

  // Permanently block real-PC downloads and popups in both modes
  const iframeSandbox =
    activeTab.mode === 'direct'
      ? 'allow-scripts allow-forms allow-same-origin allow-modals'
      : 'allow-scripts allow-forms';

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
      {/* Tab Strip */}
      <div className="flex items-center gap-1 px-2 pt-1.5 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-white/10 shrink-0 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <div
              key={tab.id}
              onClick={() => setActiveId(tab.id)}
              className={`group flex items-center gap-2 max-w-[190px] min-w-[110px] px-3 py-1.5 rounded-t-lg text-xs cursor-default border-x border-t transition-colors ${
                active
                  ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-white/10 text-slate-900 dark:text-slate-100 font-medium'
                  : 'border-transparent text-slate-500 hover:bg-slate-200/60 dark:hover:bg-white/5'
              }`}
            >
              <Globe size={12} className="shrink-0 opacity-70" />
              <span className="truncate flex-1">{tab.title}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                className="opacity-50 hover:opacity-100 rounded p-0.5 hover:bg-slate-200 dark:hover:bg-white/10"
              >
                <X size={11} />
              </button>
            </div>
          );
        })}
        <button onClick={addTab} className="p-1.5 mb-0.5 rounded-md text-slate-500 hover:bg-slate-200 dark:hover:bg-white/10" title="New Tab">
          <Plus size={14} />
        </button>
      </div>

      {/* Navigation Bar */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shrink-0">
        <button onClick={goBack} disabled={activeTab.historyIdx <= 0} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-30">
          <ArrowLeft size={14} />
        </button>
        <button onClick={goForward} disabled={activeTab.historyIdx >= activeTab.history.length - 1} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-30">
          <ArrowRight size={14} />
        </button>
        <button onClick={() => setRefreshKey((k) => k + 1)} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/10">
          <RotateCw size={13} />
        </button>
        <button onClick={() => navigateTo('proanos://newtab')} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/10">
          <Home size={14} />
        </button>

        <form onSubmit={handleSubmit} className="flex-1 flex items-center gap-2">
          <input
            value={addressInput}
            onChange={(e) => setAddressInput(e.target.value)}
            placeholder="Enter URL (e.g. proanchat.com) or search the web..."
            className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-red-500/60 allow-select"
          />
        </form>

        {/* ProanOS Downloads Button */}
        <button
          onClick={() => setDownloadsOpen((v) => !v)}
          title="ProanOS Downloads (/home/user/Downloads)"
          className={`relative flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap ${
            downloadsOpen
              ? 'bg-red-600 text-white border-red-500'
              : 'border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/5'
          }`}
        >
          {activeDownloads > 0 ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
          {downloads.length > 0 && <span className="tabular-nums">{downloads.length}</span>}
        </button>

        {activeTab.mode !== 'home' && (
          <div className="flex items-center gap-1 shrink-0">
            {backendAvailable && (
              <button
                onClick={() => navigateTo(activeTab.url, activeTab.mode === 'proxy' ? 'direct' : 'proxy')}
                title="Toggle Proxy Mode (1-click downloads to ProanOS) vs Direct Mode"
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/5 whitespace-nowrap"
              >
                <Shield size={12} />
                <span>{activeTab.mode === 'proxy' ? 'Proxy' : 'Direct'}</span>
              </button>
            )}
            <a
              href={activeTab.url}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in host browser tab"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/5"
            >
              <ExternalLink size={13} />
            </a>
          </div>
        )}
      </div>

      {/* Bookmarks Bar */}
      <div className="flex items-center gap-2 px-3 py-1 border-b border-slate-100 dark:border-white/5 text-[11px] text-slate-600 dark:text-slate-400 shrink-0 overflow-x-auto">
        <Bookmark size={11} className="shrink-0 opacity-60" />
        {BOOKMARKS.map((bm) => (
          <button
            key={bm.url}
            onClick={() => navigateTo(bm.url)}
            className="px-2 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
          >
            {bm.label}
          </button>
        ))}
        {detecting && <span className="ml-auto text-[10px] text-red-400">Checking best mode...</span>}
      </div>

      {/* Viewport */}
      <div className="flex-1 min-h-0 relative bg-white">
        {activeTab.mode === 'home' ? (
          <div className="h-full flex flex-col items-center justify-center p-8 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
            <div className="w-12 h-12 rounded-2xl bg-red-600/15 border border-red-500/25 flex items-center justify-center text-red-500 mb-4">
              <Globe size={24} />
            </div>
            <h2 className="text-xl font-semibold tracking-tight">ProanWeb Browser</h2>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-md text-center">
              All downloads are isolated from your real computer. Use Proxy mode for 1-click downloads directly into <span className="font-mono">/home/user/Downloads</span>.
            </p>
            <form onSubmit={handleSubmit} className="mt-6 w-full max-w-lg flex gap-2">
              <input
                value={addressInput}
                onChange={(e) => setAddressInput(e.target.value)}
                placeholder="Search DuckDuckGo or type any URL (e.g. proanchat.com)..."
                className="flex-1 px-4 py-2.5 text-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
              />
              <button type="submit" className="px-5 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium hover:bg-red-500 transition-colors">
                Go
              </button>
            </form>
            <div className="mt-8 grid grid-cols-2 sm:grid-cols-4 gap-3 w-full max-w-lg">
              {BOOKMARKS.map((bm) => (
                <button
                  key={bm.url}
                  onClick={() => navigateTo(bm.url)}
                  className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 hover:border-red-500/40 text-xs font-medium transition-colors"
                >
                  {bm.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <iframe
            ref={iframeRef}
            key={`${activeTab.id}-${activeTab.mode}-${iframeSrc}`}
            title={activeTab.title}
            src={iframeSrc}
            referrerPolicy="no-referrer-when-downgrade"
            sandbox={iframeSandbox}
            className="w-full h-full border-0 bg-white"
          />
        )}

        {/* ProanOS Downloads Drawer */}
        {downloadsOpen && (
          <aside className="absolute top-2 right-2 w-72 max-h-[80%] rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-white/15 shadow-2xl flex flex-col overflow-hidden text-xs text-slate-900 dark:text-slate-100 z-30">
            <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-200 dark:border-white/10">
              <span className="font-semibold">ProanOS Downloads</span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => openApp('files', { payload: { path: '/home/user/Downloads' } })}
                  className="inline-flex items-center gap-1 text-[11px] text-red-500 hover:underline"
                >
                  <FolderOpen size={12} /> Open Folder
                </button>
                <button onClick={() => setDownloadsOpen(false)} className="p-0.5 text-slate-400 hover:text-white">
                  <X size={14} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto os-scroll p-3 space-y-2">
              {activeTab.mode === 'direct' && backendAvailable && (
                <button
                  onClick={() => navigateTo(activeTab.url, 'proxy')}
                  className="w-full py-2 px-3 rounded-xl bg-red-600 text-white text-[11px] font-medium hover:bg-red-500 transition-colors"
                >
                  Switch to Proxy for 1-Click Downloads
                </button>
              )}

              {downloads.length === 0 ? (
                <div className="text-center text-[11px] text-slate-500 py-5">
                  No downloads yet. Files save straight to <span className="font-mono">/home/user/Downloads</span>.
                </div>
              ) : (
                downloads.map((d) => (
                  <div
                    key={d.id}
                    className="p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-950/70 border border-slate-200 dark:border-white/10 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium truncate">{d.fileName}</span>
                      {d.status === 'downloading' && <Loader2 size={12} className="animate-spin text-red-400 shrink-0" />}
                      {d.status === 'done' && <CheckCircle2 size={12} className="text-emerald-500 shrink-0" />}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>
                        {d.status === 'downloading'
                          ? d.received
                            ? `${formatBytes(d.received)}${d.totalSize ? ` / ${formatBytes(d.totalSize)}` : ''}…`
                            : 'Starting download…'
                          : d.status === 'done'
                            ? `${formatBytes(d.size)} · /home/user/Downloads`
                            : d.error || 'Failed'}
                      </span>
                      {d.status === 'done' && (
                        <div className="flex items-center gap-2 shrink-0">
                          {INSTALLER_EXTS.includes(getExtension(d.fileName)) && (
                            <button
                              onClick={() =>
                                openApp('installer', {
                                  title: `Setup — ${d.fileName}`,
                                  payload: { filePath: d.vfsPath, sourceUrl: d.sourceUrl },
                                })
                              }
                              className="px-2 py-0.5 rounded bg-red-600 text-white hover:bg-red-500 font-medium"
                            >
                              Install
                            </button>
                          )}
                          <button
                            onClick={() => openFile(d.vfsPath)}
                            className="text-red-500 hover:underline font-medium"
                          >
                            Open
                          </button>
                        </div>
                      )}
                    </div>
                    {d.status === 'downloading' && d.totalSize && d.received !== undefined && (
                      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden mt-1">
                        <div
                          className="h-full bg-red-500 transition-[width] duration-150"
                          style={{ width: `${Math.min(100, Math.round((d.received / d.totalSize) * 100))}%` }}
                        />
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
