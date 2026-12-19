import { useEffect, useState } from 'react';
import {
  FileCode2,
  FilePlus,
  GitBranch,
  MessageSquareCode,
  Package,
  Play,
  Save,
  Search,
  X,
} from 'lucide-react';
import { sha256Text } from '../os/crypto';
import { useOs } from '../os/OsContext';
import type { GitRepoState, VfsNode } from '../os/types';
import {
  baseName,
  loadGitRepo,
  onVfsChange,
  saveGitRepo,
  vfsAll,
  vfsReadText,
  vfsWriteFile,
} from '../os/vfs';

interface OpenTab {
  path: string;
  content: string;
  dirty: boolean;
}

export function CodeEditorApp({ payload }: { payload?: Record<string, unknown> }) {
  const { currentUser, requestTerminalRun, openApp, setAiContext, notify } = useOs();
  const initialFile = typeof payload?.filePath === 'string' ? payload.filePath : '/home/user/Projects/hello.js';

  const [files, setFiles] = useState<VfsNode[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string>('');
  const [sidebarTab, setSidebarTab] = useState<'explorer' | 'git'>('explorer');
  const [showFind, setShowFind] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [newFileName, setNewFileName] = useState('');
  const [showNewInput, setShowNewInput] = useState(false);

  // Git state
  const [repo, setRepo] = useState<GitRepoState | null>(null);
  const [commitMsg, setCommitMsg] = useState('');

  const loadFiles = async () => {
    const all = await vfsAll();
    const projectFiles = all
      .filter(
        (n) =>
          n.type === 'file' &&
          !n.path.startsWith('/trash') &&
          !n.path.startsWith('/home/user/Samples') &&
          !n.isBinary &&
          (n.path.startsWith('/home/user/Projects') ||
            n.path.startsWith('/home/user/Documents') ||
            n.path.startsWith('/home/user/Apps') ||
            n.path === '/home/user/.bashrc'),
      )
      .sort((a, b) => a.path.localeCompare(b.path));
    setFiles(projectFiles);
  };

  const refreshGit = async () => {
    const r = await loadGitRepo('/home/user/Projects');
    setRepo(r || null);
  };

  useEffect(() => {
    loadFiles();
    refreshGit();
    const unsub = onVfsChange(() => loadFiles());
    return unsub;
  }, []);

  const openFileTab = async (path: string) => {
    const existing = tabs.find((t) => t.path === path);
    if (existing) {
      setActivePath(path);
      return;
    }
    try {
      const content = await vfsReadText(path);
      setTabs((prev) => [...prev, { path, content, dirty: false }]);
      setActivePath(path);
    } catch {
      notify('Open Failed', `Could not read ${path}.`, 'error');
    }
  };

  useEffect(() => {
    if (initialFile) openFileTab(initialFile);
  }, [initialFile]);

  const activeTab = tabs.find((t) => t.path === activePath);

  const updateContent = (val: string) => {
    setTabs((prev) => prev.map((t) => (t.path === activePath ? { ...t, content: val, dirty: true } : t)));
  };

  const saveActive = async () => {
    if (!activeTab) return;
    await vfsWriteFile(activeTab.path, activeTab.content);
    setTabs((prev) => prev.map((t) => (t.path === activeTab.path ? { ...t, dirty: false } : t)));
    notify('Saved', `${baseName(activeTab.path)} written to file system.`, 'success');
  };

  const runActive = async () => {
    if (!activeTab) return;
    if (activeTab.dirty) await saveActive();
    const ext = activeTab.path.split('.').pop()?.toLowerCase() || '';
    if (ext === 'html') {
      const blob = new Blob([activeTab.content], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      openApp('browser', { title: `Preview — ${baseName(activeTab.path)}`, payload: { url } });
      return;
    }
    const lang = ext === 'py' ? 'python' : ext === 'sh' ? 'sh' : 'js';
    requestTerminalRun(activeTab.path, activeTab.content, lang);
  };

  const handleReplaceAll = () => {
    if (!activeTab || !findText) return;
    updateContent(activeTab.content.split(findText).join(replaceText));
  };

  const createProjectFile = async () => {
    const clean = newFileName.trim();
    if (!clean) return;
    const p = `/home/user/Projects/${clean}`;
    await vfsWriteFile(p, '');
    setNewFileName('');
    setShowNewInput(false);
    await loadFiles();
    await openFileTab(p);
  };

  const createSamplePosApp = async () => {
    const name = `custom-app-${Date.now().toString().slice(-4)}.posapp`;
    const manifest = {
      format: 'proanos-app-v1',
      id: `com.user.${Date.now()}`,
      name: 'My ProanApp',
      version: '1.0.0',
      author: currentUser?.displayName || 'User',
      description: 'Custom ProanOS package created in Code Studio.',
      window: { width: 460, height: 340 },
      entryHtml: `<!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#f8fafc;font-family:system-ui"><h2>Hello from my custom .posapp!</h2></body></html>`,
    };
    const path = `/home/user/Apps/${name}`;
    await vfsWriteFile(path, JSON.stringify(manifest, null, 2), 'application/vnd.proanos.app+json');
    await loadFiles();
    await openFileTab(path);
    notify('Package Created', `Saved ${name} in /home/user/Apps.`, 'success');
  };

  const gitInit = async () => {
    const next: GitRepoState = { rootPath: '/home/user/Projects', branch: 'main', staged: {}, commits: [] };
    await saveGitRepo(next);
    setRepo(next);
  };

  const gitStageAll = async () => {
    if (!repo) return;
    const staged: Record<string, string> = {};
    for (const f of files.filter((x) => x.path.startsWith('/home/user/Projects/'))) {
      staged[f.path] = await vfsReadText(f.path);
    }
    const next = { ...repo, staged };
    await saveGitRepo(next);
    setRepo(next);
    notify('Git Staged', `Staged ${Object.keys(staged).length} project files.`, 'info');
  };

  const gitCommit = async () => {
    if (!repo || !commitMsg.trim()) return;
    const id = (await sha256Text(`${Date.now()}${commitMsg}`)).slice(0, 7);
    const next: GitRepoState = {
      ...repo,
      staged: {},
      commits: [
        { id, message: commitMsg.trim(), author: currentUser?.username || 'user', timestamp: Date.now(), snapshot: { ...repo.staged } },
        ...repo.commits,
      ],
    };
    await saveGitRepo(next);
    setRepo(next);
    setCommitMsg('');
    notify('Committed', `[${id}] ${commitMsg.trim()}`, 'success');
  };

  const lineCount = activeTab ? activeTab.content.split('\n').length : 1;

  return (
    <div className="flex h-full bg-[#0f141d] text-slate-200 text-xs">
      {/* Left Activity Sidebar */}
      <aside className="w-56 shrink-0 border-r border-white/10 bg-[#0b0f17] flex flex-col">
        <div className="flex items-center border-b border-white/10 px-2 py-1.5 gap-1">
          <button
            onClick={() => setSidebarTab('explorer')}
            className={`flex-1 py-1 rounded text-[11px] font-medium ${sidebarTab === 'explorer' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'}`}
          >
            Explorer
          </button>
          <button
            onClick={() => {
              setSidebarTab('git');
              refreshGit();
            }}
            className={`flex-1 flex items-center justify-center gap-1 py-1 rounded text-[11px] font-medium ${sidebarTab === 'git' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200'}`}
          >
            <GitBranch size={12} /> Git
          </button>
        </div>

        {sidebarTab === 'explorer' ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex items-center justify-between px-3 py-2 text-[11px] text-slate-400">
              <span>Workspace Files</span>
              <div className="flex items-center gap-1">
                <button onClick={() => setShowNewInput((s) => !s)} title="New file in Projects" className="hover:text-white">
                  <FilePlus size={13} />
                </button>
                <button onClick={createSamplePosApp} title="Create new .posapp package" className="hover:text-white">
                  <Package size={13} />
                </button>
              </div>
            </div>

            {showNewInput && (
              <div className="px-2 pb-2 flex gap-1">
                <input
                  autoFocus
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && createProjectFile()}
                  placeholder="app.js"
                  className="flex-1 min-w-0 px-2 py-1 rounded bg-slate-900 border border-white/15 text-[11px] outline-none allow-select"
                />
                <button onClick={createProjectFile} className="px-2 py-1 rounded bg-red-600 text-white text-[11px]">
                  Add
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto os-scroll px-1.5 space-y-0.5 pb-2">
              {files.map((f) => (
                <button
                  key={f.path}
                  onClick={() => openFileTab(f.path)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-left truncate transition-colors ${
                    f.path === activePath ? 'bg-red-600/25 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                  }`}
                >
                  <FileCode2 size={13} className="shrink-0 opacity-70" />
                  <span className="truncate">{f.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto os-scroll p-3 space-y-3">
            {!repo ? (
              <div className="space-y-2">
                <p className="text-[11px] text-slate-400">Initialize version tracking for /home/user/Projects.</p>
                <button onClick={gitInit} className="w-full py-1.5 rounded bg-red-600 text-white font-medium hover:bg-red-500">
                  Initialize Repository
                </button>
              </div>
            ) : (
              <>
                <div className="text-[11px] text-slate-400">Branch: {repo.branch} · Staged: {Object.keys(repo.staged).length}</div>
                <button onClick={gitStageAll} className="w-full py-1.5 rounded bg-white/10 hover:bg-white/15 text-slate-100">
                  Stage All Project Files
                </button>
                <div className="space-y-1.5">
                  <input
                    value={commitMsg}
                    onChange={(e) => setCommitMsg(e.target.value)}
                    placeholder="Commit message..."
                    className="w-full px-2 py-1.5 rounded bg-slate-900 border border-white/15 text-[11px] outline-none allow-select"
                  />
                  <button
                    onClick={gitCommit}
                    disabled={!commitMsg.trim()}
                    className="w-full py-1.5 rounded bg-red-600 disabled:opacity-40 text-white font-medium"
                  >
                    Commit Snapshot
                  </button>
                </div>
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="text-[11px] font-medium text-slate-300">Commit History</div>
                  {repo.commits.length === 0 ? (
                    <div className="text-[11px] text-slate-500">No commits yet.</div>
                  ) : (
                    repo.commits.map((c) => (
                      <div key={c.id} className="p-2 rounded bg-white/5 border border-white/5">
                        <div className="font-mono text-[10px] text-red-400">{c.id}</div>
                        <div className="text-[11px] text-slate-200 mt-0.5">{c.message}</div>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </aside>

      {/* Main Editor Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Tabs + Toolbar */}
        <div className="flex items-center justify-between border-b border-white/10 bg-[#0b0f17] shrink-0">
          <div className="flex items-center overflow-x-auto min-w-0">
            {tabs.map((tab) => (
              <div
                key={tab.path}
                onClick={() => setActivePath(tab.path)}
                className={`flex items-center gap-2 px-3 py-2 border-r border-white/10 cursor-default whitespace-nowrap ${
                  tab.path === activePath ? 'bg-[#0f141d] text-white' : 'text-slate-400 hover:bg-white/5'
                }`}
              >
                <span className="truncate max-w-[140px]">
                  {baseName(tab.path)}
                  {tab.dirty ? ' •' : ''}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const rest = tabs.filter((t) => t.path !== tab.path);
                    setTabs(rest);
                    if (activePath === tab.path) setActivePath(rest[0]?.path || '');
                  }}
                  className="hover:text-white"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1 px-2 shrink-0">
            <button onClick={() => setShowFind((s) => !s)} title="Find & Replace" className="p-1.5 rounded hover:bg-white/10 text-slate-300">
              <Search size={13} />
            </button>
            <button
              onClick={() => {
                if (activeTab) {
                  setAiContext({ file: activeTab.path, code: activeTab.content });
                  openApp('ai');
                }
              }}
              title="Ask AI about this file"
              className="flex items-center gap-1 px-2 py-1 rounded hover:bg-white/10 text-cyan-300"
            >
              <MessageSquareCode size={13} /> AI
            </button>
            <button onClick={saveActive} disabled={!activeTab} className="flex items-center gap-1 px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 disabled:opacity-40">
              <Save size={12} /> Save
            </button>
            <button onClick={runActive} disabled={!activeTab} className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40">
              <Play size={12} /> Run
            </button>
          </div>
        </div>

        {/* Find / Replace Strip */}
        {showFind && (
          <div className="flex items-center gap-2 px-3 py-1.5 border-b border-white/10 bg-slate-900">
            <input
              value={findText}
              onChange={(e) => setFindText(e.target.value)}
              placeholder="Find..."
              className="px-2 py-1 rounded bg-slate-950 border border-white/15 text-[11px] outline-none allow-select"
            />
            <input
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              placeholder="Replace..."
              className="px-2 py-1 rounded bg-slate-950 border border-white/15 text-[11px] outline-none allow-select"
            />
            <button onClick={handleReplaceAll} className="px-2.5 py-1 rounded bg-red-600 text-white text-[11px]">
              Replace All
            </button>
            <button onClick={() => setShowFind(false)} className="ml-auto text-slate-400 hover:text-white">
              <X size={13} />
            </button>
          </div>
        )}

        {/* Editor Area */}
        {activeTab ? (
          <div className="flex-1 min-h-0 flex overflow-hidden font-mono text-[13px] leading-6">
            <div className="w-12 py-3 pr-3 text-right text-slate-600 bg-[#0b0f17] select-none overflow-hidden tabular-nums shrink-0">
              {Array.from({ length: lineCount }, (_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
            <textarea
              value={activeTab.content}
              onChange={(e) => updateContent(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault();
                  saveActive();
                } else if (e.key === 'Tab') {
                  e.preventDefault();
                  const target = e.currentTarget;
                  const s = target.selectionStart;
                  const en = target.selectionEnd;
                  const next = activeTab.content.slice(0, s) + '  ' + activeTab.content.slice(en);
                  updateContent(next);
                  requestAnimationFrame(() => {
                    target.selectionStart = target.selectionEnd = s + 2;
                  });
                }
              }}
              spellCheck={false}
              className="flex-1 p-3 bg-[#0f141d] text-slate-100 resize-none outline-none overflow-auto os-scroll whitespace-pre allow-select"
            />
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-slate-500">
            Select a file from Explorer or create a new project file.
          </div>
        )}
      </div>
    </div>
  );
}
