import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  Copy,
  Download,
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FilePlus,
  FileText,
  Folder,
  FolderPlus,
  Grid,
  HardDrive,
  Home,
  ImagePlus,
  Info,
  Link2,
  List,
  Loader2,
  Music,
  Package,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import JSZip from 'jszip';
import { triggerRealDownload } from '../os/audio';
import { downloadFileChunked } from '../os/chunkedDownload';
import { APP_CATALOG, formatBytes, getExtension, INSTALLER_EXTS } from '../os/constants';
import { parsePeExecutable } from '../os/peParser';
import { useOs } from '../os/OsContext';
import type { AppId, VfsNode } from '../os/types';
import {
  baseName,
  normalizePath,
  onVfsChange,
  parentPath,
  toWindowsPath,
  vfsAll,
  vfsCopy,
  vfsDelete,
  vfsList,
  vfsMkdir,
  vfsMove,
  vfsReadBytes,
  vfsRestore,
  vfsSearch,
  vfsWriteFile,
} from '../os/vfs';

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'];

function isImageFile(node: VfsNode): boolean {
  return node.type === 'file' && IMAGE_EXTS.includes(getExtension(node.name));
}

function getFileIcon(node: VfsNode) {
  if (node.type === 'dir') return <Folder size={18} className="text-red-500 fill-red-500/15 shrink-0" />;
  const ext = getExtension(node.name);
  if (IMAGE_EXTS.includes(ext)) return <FileImage size={18} className="text-emerald-500 shrink-0" />;
  if (['mp3', 'wav', 'ogg', 'mp4', 'webm'].includes(ext)) return <Music size={18} className="text-rose-500 shrink-0" />;
  if (['zip', 'tar', 'gz', 'tgz'].includes(ext)) return <FileArchive size={18} className="text-amber-500 shrink-0" />;
  if (['posapp'].includes(ext)) return <Package size={18} className="text-violet-500 shrink-0" />;
  if (['exe', 'msi', 'apk', 'dmg', 'app', 'deb', 'rpm', 'appimage', 'iso', 'bin', 'elf'].includes(ext))
    return <Package size={18} className="text-orange-500 shrink-0" />;
  if (['js', 'ts', 'tsx', 'jsx', 'py', 'c', 'cpp', 'java', 'rs', 'go', 'sh', 'bat', 'ps1', 'html', 'css', 'json', 'xml', 'yaml', 'yml'].includes(ext))
    return <FileCode2 size={18} className="text-red-400 shrink-0" />;
  if (['txt', 'md', 'pdf', 'csv', 'docx', 'xlsx'].includes(ext))
    return <FileText size={18} className="text-slate-500 dark:text-slate-400 shrink-0" />;
  return <File size={18} className="text-slate-400 shrink-0" />;
}

function ImageThumbnail({ node }: { node: VfsNode }) {
  const [src, setSrc] = useState<string>('');

  useEffect(() => {
    let active = true;
    let objUrl = '';
    vfsReadBytes(node.path)
      .then((bytes) => {
        if (!active || bytes.byteLength === 0) return;
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], { type: node.mime || 'image/png' });
        objUrl = URL.createObjectURL(blob);
        setSrc(objUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [node.path, node.updatedAt, node.mime]);

  if (!src) {
    return (
      <div className="w-12 h-12 rounded-lg bg-slate-200/70 dark:bg-slate-800/70 flex items-center justify-center">
        <FileImage size={20} className="text-emerald-500" />
      </div>
    );
  }

  return (
    <div className="w-14 h-12 rounded-lg overflow-hidden border border-slate-200 dark:border-white/10 bg-slate-900/20 flex items-center justify-center">
      <img src={src} alt={node.name} className="w-full h-full object-cover" />
    </div>
  );
}

const exeIconCache = new Map<string, string | null>();

function ExeIconThumbnail({ node }: { node: VfsNode }) {
  const cacheKey = `${node.path}:${node.updatedAt}`;
  const [iconUrl, setIconUrl] = useState<string | null>(() => exeIconCache.get(cacheKey) ?? null);

  useEffect(() => {
    if (exeIconCache.has(cacheKey)) {
      setIconUrl(exeIconCache.get(cacheKey) ?? null);
      return;
    }
    let active = true;
    vfsReadBytes(node.path)
      .then((bytes) => {
        if (!active) return;
        const pe = parsePeExecutable(bytes);
        const found = pe.primaryIconDataUrl || null;
        exeIconCache.set(cacheKey, found);
        setIconUrl(found);
      })
      .catch(() => {
        exeIconCache.set(cacheKey, null);
      });
    return () => {
      active = false;
    };
  }, [cacheKey, node.path]);

  if (!iconUrl) {
    return <div className="scale-125 py-2">{getFileIcon(node)}</div>;
  }

  return (
    <div className="w-12 h-12 flex items-center justify-center">
      <img src={iconUrl} alt={node.name} className="w-10 h-10 object-contain drop-shadow-md" draggable={false} />
    </div>
  );
}

interface FileManagerProps {
  payload?: Record<string, unknown>;
}

export function FileManagerApp({ payload }: FileManagerProps) {
  const { settings, updateSettings, openApp, openFile, notify } = useOs();
  const initialPath = typeof payload?.path === 'string' ? payload.path : '/home/user';

  const [cwd, setCwd] = useState(initialPath);
  const [history, setHistory] = useState<string[]>([initialPath]);
  const [items, setItems] = useState<VfsNode[]>([]);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<VfsNode[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<{ path: string; op: 'copy' | 'cut' } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; node: VfsNode } | null>(null);
  const [showOpenWith, setShowOpenWith] = useState(false);
  const [propsNode, setPropsNode] = useState<VfsNode | null>(null);
  const [creating, setCreating] = useState<'file' | 'dir' | null>(null);
  const [newName, setNewName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [draggingOver, setDraggingOver] = useState(false);
  const [showUrlBar, setShowUrlBar] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState('');
  const [downloadingUrl, setDownloadingUrl] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const refresh = async (dir = cwd) => {
    try {
      const list = await vfsList(dir);
      setItems(list);
    } catch (err) {
      notify('File Error', err instanceof Error ? err.message : 'Unable to read folder.', 'error');
    }
  };

  useEffect(() => {
    refresh(cwd);
    const unsub = onVfsChange(() => refresh(cwd));
    return unsub;
  }, [cwd]);

  useEffect(() => {
    const close = () => {
      setContextMenu(null);
      setShowOpenWith(false);
    };
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const navigate = (target: string) => {
    const norm = normalizePath(target, cwd);
    setCwd(norm);
    setSearchResults(null);
    setSearchQuery('');
    setSelected(null);
    setHistory((h) => [...h.slice(-15), norm]);
  };

  const goBack = () => {
    if (history.length <= 1) return;
    const prev = history[history.length - 2];
    setHistory((h) => h.slice(0, -1));
    setCwd(prev);
    setSearchResults(null);
  };

  const handleSearch = async (val: string) => {
    setSearchQuery(val);
    if (!val.trim()) {
      setSearchResults(null);
      return;
    }
    const found = await vfsSearch(val, '/');
    setSearchResults(found);
  };

  const displayedItems = searchResults !== null ? searchResults : items;
  const selectedNode = useMemo(
    () => displayedItems.find((n) => n.path === selected) || null,
    [displayedItems, selected],
  );
  const inTrash = cwd === '/trash' || cwd.startsWith('/trash/');

  const sidebarPlaces = useMemo(
    () => [
      { label: 'Home', path: '/home/user', icon: <Home size={15} /> },
      { label: 'Desktop', path: '/home/user/Desktop', icon: <Folder size={15} /> },
      { label: 'Documents', path: '/home/user/Documents', icon: <FileText size={15} /> },
      { label: 'Projects', path: '/home/user/Projects', icon: <FileCode2 size={15} /> },
      { label: 'Samples', path: '/home/user/Samples', icon: <Package size={15} /> },
      { label: 'Program Files', path: '/home/user/Program Files', icon: <PackageCheck size={15} /> },
      { label: 'Apps (.posapp)', path: '/home/user/Apps', icon: <Package size={15} /> },
      { label: 'Downloads', path: '/home/user/Downloads', icon: <Download size={15} /> },
      { label: 'Pictures', path: '/home/user/Pictures', icon: <FileImage size={15} /> },
      { label: 'Music', path: '/home/user/Music', icon: <Music size={15} /> },
      { label: 'Trash', path: '/trash', icon: <Trash2 size={15} /> },
    ],
    [],
  );

  const systemRoots = [
    { label: settings.driveView === 'windows' ? 'C:\\' : '/', path: '/' },
    { label: settings.driveView === 'windows' ? 'C:\\Windows' : '/etc', path: '/etc' },
    { label: settings.driveView === 'windows' ? 'C:\\Program Files' : '/usr', path: '/usr' },
    { label: settings.driveView === 'windows' ? 'C:\\Temp' : '/tmp', path: '/tmp' },
    { label: '/bin', path: '/bin' },
    { label: '/dev', path: '/dev' },
  ];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean || !creating) return;
    const target = normalizePath(`${cwd}/${clean}`);
    try {
      if (creating === 'dir') await vfsMkdir(target);
      else await vfsWriteFile(target, '');
      setCreating(null);
      setNewName('');
      await refresh();
    } catch (err) {
      notify('Create Failed', err instanceof Error ? err.message : 'Error creating item.', 'error');
    }
  };

  const handleRenameSubmit = async (node: VfsNode) => {
    const clean = renameVal.trim();
    setRenamingPath(null);
    if (!clean || clean === node.name) return;
    try {
      await vfsMove(node.path, `${node.parent}/${clean}`);
      await refresh();
    } catch (err) {
      notify('Rename Failed', err instanceof Error ? err.message : 'Error renaming.', 'error');
    }
  };

  const handlePaste = async () => {
    if (!clipboard) return;
    const name = baseName(clipboard.path);
    const dest = normalizePath(`${cwd}/${name}`);
    try {
      if (clipboard.op === 'copy') {
        await vfsCopy(clipboard.path, dest);
      } else {
        await vfsMove(clipboard.path, dest);
        setClipboard(null);
      }
      await refresh();
    } catch (err) {
      notify('Paste Failed', err instanceof Error ? err.message : 'Error pasting.', 'error');
    }
  };

  const handleUploadFiles = async (fileList: FileList | null, targetDir = cwd) => {
    if (!fileList || fileList.length === 0) return;
    let count = 0;
    try {
      for (const file of Array.from(fileList)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        await vfsWriteFile(`${targetDir}/${file.name}`, buf, file.type || undefined);
        count++;
      }
      notify('Uploaded', `Added ${count} file${count === 1 ? '' : 's'} to ${targetDir}.`, 'success');
      await refresh(cwd);
    } catch (err) {
      notify('Upload Failed', err instanceof Error ? err.message : 'Unable to save uploaded file.', 'error');
    }
  };

  const handleDownloadNode = async (node: VfsNode) => {
    try {
      if (node.type === 'file') {
        const bytes = await vfsReadBytes(node.path);
        triggerRealDownload(bytes, node.name, node.mime || 'application/octet-stream');
        notify('Downloaded', `Saved "${node.name}" to your computer.`, 'success');
        return;
      }

      // Download entire folder as a ZIP archive
      const all = await vfsAll();
      const prefix = node.path === '/' ? '/' : `${node.path}/`;
      const descendants = all.filter((n) => (node.path === '/' ? n.path !== '/' : n.path.startsWith(prefix)));
      const zip = new JSZip();
      for (const child of descendants) {
        const rel = node.path === '/' ? child.path.slice(1) : child.path.slice(prefix.length);
        if (!rel) continue;
        if (child.type === 'dir') {
          zip.folder(rel);
        } else {
          const bytes = await vfsReadBytes(child.path);
          zip.file(rel, bytes);
        }
      }
      const zipped = await zip.generateAsync({ type: 'uint8array' });
      const zipName = `${node.path === '/' ? 'proanos-root' : node.name}.zip`;
      triggerRealDownload(zipped, zipName, 'application/zip');
      notify('Downloaded ZIP', `Exported "${zipName}" (${descendants.length} entries).`, 'success');
    } catch (err) {
      notify('Download Failed', err instanceof Error ? err.message : 'Error exporting item.', 'error');
    }
  };

  const handleDownloadCurrent = async () => {
    if (selectedNode) {
      await handleDownloadNode(selectedNode);
      return;
    }
    const syntheticFolder: VfsNode = {
      path: cwd,
      name: baseName(cwd) === '/' ? 'proanos-root' : baseName(cwd),
      parent: parentPath(cwd),
      type: 'dir',
      size: 0,
      mime: 'inode/directory',
      permissions: 'drwxr-xr-x',
      owner: 'user',
      group: 'user',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await handleDownloadNode(syntheticFolder);
  };

  const handleDownloadFromUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = remoteUrl.trim();
    if (!url || downloadingUrl) return;
    setDownloadingUrl(true);
    try {
      const result = await downloadFileChunked(url);
      const dest = normalizePath(`${cwd}/${result.fileName}`);
      await vfsWriteFile(dest, result.bytes, result.contentType);
      setRemoteUrl('');
      setShowUrlBar(false);
      await refresh(cwd);
      notify('Downloaded to ProanOS', `Saved "${result.fileName}" (${formatBytes(result.bytes.byteLength)}) to ${cwd}.`, 'success');
    } catch (err) {
      notify('URL Download Failed', err instanceof Error ? err.message : 'Unable to fetch file.', 'error');
    } finally {
      setDownloadingUrl(false);
    }
  };

  const handleExtractZip = async (node: VfsNode) => {
    try {
      const bytes = await vfsReadBytes(node.path);
      const zip = await JSZip.loadAsync(bytes);
      const outDir = `${node.parent}/${node.name.replace(/\.zip$/i, '')}_extracted`;
      await vfsMkdir(outDir);
      const entries = Object.keys(zip.files);
      for (const rel of entries) {
        const entry = zip.files[rel];
        const dest = normalizePath(`${outDir}/${rel}`);
        if (entry.dir) await vfsMkdir(dest);
        else {
          const data = await entry.async('uint8array');
          await vfsWriteFile(dest, data);
        }
      }
      notify('Archive Extracted', `Extracted ${entries.length} entries into ${baseName(outDir)}.`, 'success');
      await refresh();
    } catch (err) {
      notify('Extract Failed', err instanceof Error ? err.message : 'Invalid ZIP archive.', 'error');
    }
  };

  const displayPath = settings.driveView === 'windows' ? toWindowsPath(cwd) : cwd;

  return (
    <div
      className={`relative flex h-full text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900 ${
        draggingOver ? 'ring-2 ring-inset ring-red-500' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDraggingOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingOver(false);
        const internalPath = e.dataTransfer.getData('application/x-proanos-path');
        if (internalPath) {
          vfsMove(internalPath, `${cwd}/${baseName(internalPath)}`).then(() => refresh());
        } else if (e.dataTransfer.files?.length) {
          handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Drag-and-drop overlay */}
      {draggingOver && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-red-600/10 backdrop-blur-[2px] pointer-events-none">
          <div className="px-6 py-4 rounded-2xl bg-slate-950/90 border border-red-500/60 text-white text-sm font-medium shadow-2xl flex items-center gap-2.5">
            <Upload size={18} className="text-red-400" />
            <span>Drop images or files to upload to {displayPath}</span>
          </div>
        </div>
      )}

      {/* Left Sidebar */}
      <aside className="w-48 shrink-0 border-r border-slate-200/80 dark:border-white/10 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 flex flex-col gap-4 overflow-y-auto os-scroll">
        <div>
          <div className="px-2 pb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">Places</div>
          <div className="space-y-0.5">
            {sidebarPlaces.map((p) => (
              <button
                key={p.path}
                onClick={() => navigate(p.path)}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors whitespace-nowrap ${
                  cwd === p.path
                    ? 'bg-red-600/15 text-red-600 dark:text-red-400 font-medium'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/5'
                }`}
              >
                {p.icon}
                <span className="truncate">{p.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between px-2 pb-1.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">System</span>
            <button
              onClick={() => updateSettings({ driveView: settings.driveView === 'posix' ? 'windows' : 'posix' })}
              className="text-[10px] text-red-500 hover:underline whitespace-nowrap"
              title="Switch Linux / Windows path style"
            >
              {settings.driveView === 'posix' ? 'C:\\ view' : '/ view'}
            </button>
          </div>
          <div className="space-y-0.5">
            {systemRoots.map((r) => (
              <button
                key={r.path}
                onClick={() => navigate(r.path)}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-mono transition-colors whitespace-nowrap ${
                  cwd === r.path
                    ? 'bg-red-600/15 text-red-600 dark:text-red-400 font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-white/5'
                }`}
              >
                <HardDrive size={13} className="shrink-0 opacity-70" />
                <span className="truncate">{r.label}</span>
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Toolbar */}
        <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-white/10 bg-slate-50/50 dark:bg-slate-900/60 shrink-0">
          <button
            onClick={goBack}
            disabled={history.length <= 1}
            className="p-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-white/10 disabled:opacity-30 transition-colors"
            title="Back"
          >
            <ArrowLeft size={14} />
          </button>
          <button
            onClick={() => navigate(parentPath(cwd))}
            disabled={cwd === '/'}
            className="p-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-white/10 disabled:opacity-30 transition-colors"
            title="Up"
          >
            <ArrowUp size={14} />
          </button>
          <button
            onClick={() => refresh()}
            className="p-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
            title="Refresh"
          >
            <RefreshCw size={14} />
          </button>

          {/* Path Bar */}
          <div className="flex-1 min-w-0 flex items-center px-2.5 py-1 rounded-lg bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-white/10 text-xs font-mono text-slate-700 dark:text-slate-300 truncate allow-select">
            {displayPath}
          </div>

          {/* Search */}
          <div className="relative w-40 shrink-0">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={searchQuery}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Search..."
              className="w-full pl-7 pr-2 py-1 text-xs rounded-lg bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-1 focus:ring-red-500 allow-select"
            />
          </div>

          <div className="flex items-center border border-slate-200 dark:border-white/10 rounded-lg overflow-hidden shrink-0">
            <button
              onClick={() => setViewMode('grid')}
              className={`p-1.5 ${viewMode === 'grid' ? 'bg-red-600/15 text-red-600 dark:text-red-400' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'}`}
              title="Grid view"
            >
              <Grid size={13} />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`p-1.5 ${viewMode === 'list' ? 'bg-red-600/15 text-red-600 dark:text-red-400' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'}`}
              title="List view"
            >
              <List size={13} />
            </button>
          </div>
        </div>

        {/* Action Strip */}
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200/60 dark:border-white/5 text-xs shrink-0">
          <div className="flex items-center gap-1 flex-wrap">
            {!inTrash ? (
              <>
                <button
                  onClick={() => {
                    setCreating('file');
                    setNewName('untitled.txt');
                    setShowUrlBar(false);
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-white/10 whitespace-nowrap"
                >
                  <FilePlus size={13} /> New File
                </button>
                <button
                  onClick={() => {
                    setCreating('dir');
                    setNewName('New Folder');
                    setShowUrlBar(false);
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-white/10 whitespace-nowrap"
                >
                  <FolderPlus size={13} /> New Folder
                </button>
                <div className="w-px h-4 bg-slate-300 dark:bg-white/15 mx-0.5" />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-white/10 whitespace-nowrap"
                  title="Upload any files from your computer"
                >
                  <Upload size={13} /> Upload
                </button>
                <button
                  onClick={() => imageInputRef.current?.click()}
                  className="flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-white/10 whitespace-nowrap text-emerald-600 dark:text-emerald-400"
                  title="Upload images (PNG, JPG, GIF, WebP, SVG)"
                >
                  <ImagePlus size={13} /> Images
                </button>
                <button
                  onClick={() => {
                    setShowUrlBar((v) => !v);
                    setCreating(null);
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md whitespace-nowrap ${
                    showUrlBar ? 'bg-red-600/15 text-red-500' : 'hover:bg-slate-200/70 dark:hover:bg-white/10'
                  }`}
                  title="Download a file or image from a web URL into this folder"
                >
                  <Link2 size={13} /> From URL
                </button>
                <button
                  onClick={handleDownloadCurrent}
                  className="flex items-center gap-1 px-2 py-1 rounded-md bg-red-600/10 text-red-600 dark:text-red-400 hover:bg-red-600/20 font-medium whitespace-nowrap"
                  title={selectedNode ? `Export "${selectedNode.name}" to your real computer` : 'Export this folder as ZIP to your real computer'}
                >
                  <Download size={13} />
                  {selectedNode
                    ? selectedNode.type === 'dir'
                      ? 'Export ZIP'
                      : 'Export to PC'
                    : 'Export Folder'}
                </button>
                {selectedNode && selectedNode.type === 'file' && INSTALLER_EXTS.includes(getExtension(selectedNode.name)) && (
                  <button
                    onClick={() =>
                      openApp('installer', {
                        title: `Setup — ${selectedNode.name}`,
                        payload: { filePath: selectedNode.path },
                      })
                    }
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 text-white hover:bg-red-500 font-medium whitespace-nowrap"
                    title={`Install ${selectedNode.name} as a ProanOS app`}
                  >
                    <PackageCheck size={13} /> Install App
                  </button>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />

                {clipboard && (
                  <button
                    onClick={handlePaste}
                    className="flex items-center gap-1 px-2 py-1 rounded-md bg-red-600/15 text-red-600 dark:text-red-400 hover:bg-red-600/25 whitespace-nowrap"
                  >
                    Paste {baseName(clipboard.path)}
                  </button>
                )}
              </>
            ) : (
              <button
                onClick={async () => {
                  for (const it of items) await vfsDelete(it.path, true);
                  notify('Trash Emptied', 'All trashed items were permanently deleted.', 'info');
                  refresh();
                }}
                disabled={items.length === 0}
                className="flex items-center gap-1 px-2 py-1 rounded-md text-rose-500 hover:bg-rose-500/10 disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 size={13} /> Empty Trash
              </button>
            )}
          </div>
          <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
            {displayedItems.length} item{displayedItems.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Inline Create Bar */}
        {creating && (
          <form onSubmit={handleCreate} className="flex items-center gap-2 px-3 py-2 bg-red-500/10 border-b border-red-500/20">
            <span className="text-xs font-medium">{creating === 'dir' ? 'Folder name:' : 'File name:'}</span>
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="px-2 py-1 text-xs rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-white/15 focus:outline-none focus:ring-1 focus:ring-red-500 allow-select"
            />
            <button type="submit" className="px-2.5 py-1 text-xs font-medium rounded bg-red-600 text-white hover:bg-red-500">
              Create
            </button>
            <button type="button" onClick={() => setCreating(null)} className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white">
              <X size={14} />
            </button>
          </form>
        )}

        {/* Download From URL Bar */}
        {showUrlBar && (
          <form onSubmit={handleDownloadFromUrl} className="flex items-center gap-2 px-3 py-2 bg-red-500/10 border-b border-red-500/20">
            <Link2 size={13} className="text-red-500 shrink-0" />
            <input
              autoFocus
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
              placeholder="https://example.com/photo.png (saves to current folder, max 250 MB)"
              className="flex-1 px-2.5 py-1 text-xs rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-white/15 focus:outline-none focus:ring-1 focus:ring-red-500 allow-select"
            />
            <button
              type="submit"
              disabled={downloadingUrl || !remoteUrl.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded bg-red-600 text-white hover:bg-red-500 disabled:opacity-50"
            >
              {downloadingUrl && <Loader2 size={12} className="animate-spin" />}
              {downloadingUrl ? 'Saving...' : 'Download'}
            </button>
            <button type="button" onClick={() => setShowUrlBar(false)} className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-white">
              <X size={14} />
            </button>
          </form>
        )}

        {/* File Listing Viewport */}
        <div className="flex-1 overflow-y-auto os-scroll p-3" onClick={() => setSelected(null)}>
          {displayedItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-400 text-xs gap-2">
              <Folder size={32} className="opacity-30" />
              <span>{searchResults ? 'No matching files found.' : 'This folder is empty. Drop files or images here to upload.'}</span>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(116px,1fr))] gap-2">
              {displayedItems.map((node) => {
                const isSel = selected === node.path;
                return (
                  <div
                    key={node.path}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('application/x-proanos-path', node.path)}
                    onDragOver={(e) => {
                      if (node.type === 'dir') e.preventDefault();
                    }}
                    onDrop={(e) => {
                      if (node.type !== 'dir') return;
                      e.preventDefault();
                      e.stopPropagation();
                      setDraggingOver(false);
                      const src = e.dataTransfer.getData('application/x-proanos-path');
                      if (src && src !== node.path) {
                        vfsMove(src, `${node.path}/${baseName(src)}`).then(() => refresh());
                      } else if (e.dataTransfer.files?.length) {
                        handleUploadFiles(e.dataTransfer.files, node.path);
                      }
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelected(node.path);
                    }}
                    onDoubleClick={() => (node.type === 'dir' ? navigate(node.path) : openFile(node.path))}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelected(node.path);
                      setContextMenu({ x: e.clientX, y: e.clientY, node });
                    }}
                    className={`group flex flex-col items-center gap-2 p-2.5 rounded-xl cursor-default transition-colors ${
                      isSel
                        ? 'bg-red-600/15 ring-1 ring-red-500/40'
                        : 'hover:bg-slate-100 dark:hover:bg-white/5'
                    }`}
                  >
                    {isImageFile(node) ? (
                      <ImageThumbnail node={node} />
                    ) : node.type === 'file' && getExtension(node.name) === 'exe' ? (
                      <ExeIconThumbnail node={node} />
                    ) : (
                      <div className="scale-125 py-2">{getFileIcon(node)}</div>
                    )}
                    {renamingPath === node.path ? (
                      <input
                        autoFocus
                        value={renameVal}
                        onChange={(e) => setRenameVal(e.target.value)}
                        onBlur={() => handleRenameSubmit(node)}
                        onKeyDown={(e) => e.key === 'Enter' && handleRenameSubmit(node)}
                        className="w-full text-[11px] text-center bg-white dark:bg-slate-950 border border-red-500 rounded px-1"
                      />
                    ) : (
                      <span className="text-[11px] text-center leading-tight line-clamp-2 break-all text-slate-800 dark:text-slate-200">
                        {node.name}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="text-left text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-white/10">
                  <th className="py-1.5 px-2 font-medium">Name</th>
                  <th className="py-1.5 px-2 font-medium text-right w-24">Size</th>
                  <th className="py-1.5 px-2 font-medium w-28">Mode</th>
                  <th className="py-1.5 px-2 font-medium text-right w-36">Modified</th>
                  <th className="py-1.5 px-2 w-10" />
                </tr>
              </thead>
              <tbody>
                {displayedItems.map((node) => (
                  <tr
                    key={node.path}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('application/x-proanos-path', node.path)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelected(node.path);
                    }}
                    onDoubleClick={() => (node.type === 'dir' ? navigate(node.path) : openFile(node.path))}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelected(node.path);
                      setContextMenu({ x: e.clientX, y: e.clientY, node });
                    }}
                    className={`cursor-default border-b border-slate-100 dark:border-white/5 ${
                      selected === node.path
                        ? 'bg-red-600/15'
                        : 'hover:bg-slate-100/80 dark:hover:bg-white/5'
                    }`}
                  >
                    <td className="py-1.5 px-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {getFileIcon(node)}
                        <span className="truncate">{node.name}</span>
                      </div>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-500">
                      {node.type === 'dir' ? '—' : formatBytes(node.size)}
                    </td>
                    <td className="py-1.5 px-2 font-mono text-[11px] text-slate-500">{node.permissions}</td>
                    <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">
                      {new Date(node.updatedAt).toLocaleDateString()}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownloadNode(node);
                        }}
                        title={node.type === 'dir' ? 'Download folder as ZIP' : 'Download to PC'}
                        className="p-1 rounded hover:bg-red-600/20 text-slate-400 hover:text-red-500"
                      >
                        <Download size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Right-click Context Menu */}
      {contextMenu && (
        <div
          style={{
            left: Math.min(contextMenu.x, window.innerWidth - 210),
            top: Math.min(contextMenu.y, window.innerHeight - 300),
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[9500] w-52 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-white/15 shadow-2xl py-1.5 text-xs text-slate-800 dark:text-slate-100"
        >
          <button
            onClick={() => {
              const n = contextMenu.node;
              setContextMenu(null);
              if (n.type === 'dir') navigate(n.path);
              else openFile(n.path);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
          >
            Open
          </button>

          {contextMenu.node.type === 'file' && INSTALLER_EXTS.includes(getExtension(contextMenu.node.name)) && (
            <button
              onClick={() => {
                const n = contextMenu.node;
                setContextMenu(null);
                openApp('installer', {
                  title: `Setup — ${n.name}`,
                  payload: { filePath: n.path },
                });
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 font-medium text-red-500 hover:bg-red-600 hover:text-white text-left"
            >
              <PackageCheck size={13} /> Install App...
            </button>
          )}

          {contextMenu.node.type === 'file' && (
            <div className="relative">
              <button
                onClick={() => setShowOpenWith((s) => !s)}
                className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
              >
                <span>Open with...</span>
                <ChevronRight size={13} />
              </button>
              {showOpenWith && (
                <div className="absolute left-full top-0 ml-1 w-44 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-white/15 shadow-2xl py-1">
                  {APP_CATALOG.filter((a) => ['installer', 'viewer', 'editor', 'notepad', 'media', 'posapp_runner'].includes(a.id)).map((a) => (
                    <button
                      key={a.id}
                      onClick={() => {
                        openFile(contextMenu.node.path, a.id as AppId);
                        setContextMenu(null);
                        setShowOpenWith(false);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white"
                    >
                      {a.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {contextMenu.node.type === 'file' && getExtension(contextMenu.node.name) === 'zip' && (
            <button
              onClick={() => {
                handleExtractZip(contextMenu.node);
                setContextMenu(null);
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
            >
              <FileArchive size={13} /> Extract Here
            </button>
          )}

          <div className="my-1 border-t border-slate-200 dark:border-white/10" />

          {!inTrash ? (
            <>
              <button
                onClick={() => {
                  setClipboard({ path: contextMenu.node.path, op: 'copy' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
              >
                <Copy size={13} /> Copy
              </button>
              <button
                onClick={() => {
                  setClipboard({ path: contextMenu.node.path, op: 'cut' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
              >
                <Scissors size={13} /> Cut
              </button>
              <button
                onClick={() => {
                  setRenamingPath(contextMenu.node.path);
                  setRenameVal(contextMenu.node.name);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
              >
                Rename
              </button>
            </>
          ) : (
            <button
              onClick={async () => {
                await vfsRestore(contextMenu.node.path);
                setContextMenu(null);
                refresh();
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
            >
              <RotateCcw size={13} /> Restore
            </button>
          )}

          <button
            onClick={() => {
              handleDownloadNode(contextMenu.node);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
          >
            <Download size={13} /> {contextMenu.node.type === 'dir' ? 'Download Folder (.zip)' : 'Download to PC'}
          </button>

          <button
            onClick={() => {
              setPropsNode(contextMenu.node);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-red-600 hover:text-white text-left"
          >
            <Info size={13} /> Properties
          </button>

          <div className="my-1 border-t border-slate-200 dark:border-white/10" />
          <button
            onClick={async () => {
              await vfsDelete(contextMenu.node.path, inTrash);
              setContextMenu(null);
              refresh();
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-rose-500 hover:bg-rose-600 hover:text-white text-left"
          >
            <Trash2 size={13} /> {inTrash ? 'Delete Permanently' : 'Move to Trash'}
          </button>
        </div>
      )}

      {/* Properties Modal */}
      {propsNode && (
        <div
          className="fixed inset-0 z-[9600] flex items-center justify-center bg-black/40 backdrop-blur-sm"
          onClick={() => setPropsNode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-80 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/15 p-5 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-semibold text-sm">Properties</h4>
              <button onClick={() => setPropsNode(null)} className="text-slate-400 hover:text-slate-200">
                <X size={15} />
              </button>
            </div>
            <dl className="space-y-2 allow-select">
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Name</dt><dd className="font-medium truncate">{propsNode.name}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">POSIX Path</dt><dd className="font-mono text-[11px] truncate">{propsNode.path}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Windows Path</dt><dd className="font-mono text-[11px] truncate">{toWindowsPath(propsNode.path)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Type</dt><dd>{propsNode.type === 'dir' ? 'Directory' : propsNode.mime}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Size</dt><dd className="tabular-nums">{propsNode.size.toLocaleString()} bytes ({formatBytes(propsNode.size)})</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Permissions</dt><dd className="font-mono">{propsNode.permissions}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Owner</dt><dd>{propsNode.owner}:{propsNode.group}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Modified</dt><dd>{new Date(propsNode.updatedAt).toLocaleString()}</dd></div>
            </dl>
            <div className="mt-4 pt-3 border-t border-slate-200 dark:border-white/10 flex justify-end">
              <button
                onClick={() => handleDownloadNode(propsNode)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-500"
              >
                <Download size={12} />
                {propsNode.type === 'dir' ? 'Download ZIP' : 'Download to PC'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
