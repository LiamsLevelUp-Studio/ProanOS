import { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileSearch,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  PackageCheck,
  Play,
  RotateCw,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatBytes } from '../os/constants';
import { CustomAppIcon } from '../os/AppIcon';
import { sha256Bytes } from '../os/crypto';
import { unpackInstallerBytesChunked, type UnpackedInstallerPayload } from '../os/installerClient';
import { dataUrlToBytes, extractPackageMetadata, type PackageMetadata } from '../os/peParser';
import { hasBackendApi } from '../os/runtimeEnv';
import { useOs } from '../os/OsContext';
import type { CustomInstalledApp, PosAppManifest, VfsNode } from '../os/types';
import {
  baseName,
  normalizePath,
  onVfsChange,
  toWindowsPath,
  vfsDelete,
  vfsList,
  vfsMkdir,
  vfsReadBytes,
  vfsReadText,
  vfsStat,
  vfsWriteFile,
} from '../os/vfs';

const ICON_COLORS = [
  '#dc2626',
  '#e11d48',
  '#b91c1c',
  '#ea580c',
  '#2563eb',
  '#7c3aed',
  '#059669',
  '#0f766e',
];

function cleanAppName(fileName: string): string {
  const withoutExt = fileName.replace(/\.(exe|msi|dmg|deb|rpm|appimage|apk)$/i, '');
  const stripped = withoutExt
    .replace(/[-_.\s]*(setup|installer|install|win64|win32|x64|x86|amd64|arm64|portable|full|release|v?\d+(\.\d+)*)+$/gi, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return withoutExt.replace(/[-_]+/g, ' ').trim() || 'App';
  return stripped
    .split(' ')
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

function toSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `app-${Date.now()}`
  );
}

function extractVersion(fileName: string): string {
  const match = fileName.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
  return match ? match[1] : '1.0.0';
}

function normalizeHttpUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.startsWith('proanos://')) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return '';
}

function pickColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return ICON_COLORS[h % ICON_COLORS.length];
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildManifestHtml(app: CustomInstalledApp): string {
  const safeName = escapeHtml(app.name);
  const safeFile = escapeHtml(app.sourceFileName);
  const safePub = escapeHtml(app.publisher);
  const safeVer = escapeHtml(app.version);
  const iconTag = app.iconDataUrl
    ? `<img src="${app.iconDataUrl}" alt="${safeName}" style="width:56px;height:56px;object-fit:contain;margin-bottom:12px;" />`
    : `<div class="badge">${escapeHtml(app.name.slice(0, 1).toUpperCase())}</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${safeName}</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #09090b; color: #f4f4f5; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; box-sizing: border-box; }
  .card { max-width: 460px; width: 100%; background: #18181b; border: 1px solid #27272a; border-radius: 16px; padding: 24px; }
  .badge { width: 52px; height: 52px; border-radius: 14px; display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 700; color: #fff; background: ${app.iconColor}; margin-bottom: 14px; }
  h1 { margin: 0 0 4px; font-size: 20px; }
  p { margin: 0 0 16px; font-size: 13px; color: #a1a1aa; line-height: 1.5; }
  .row { display: flex; justify-content: space-between; font-size: 12px; padding: 6px 0; border-top: 1px solid #27272a; gap: 12px; }
  .row span:first-child { color: #71717a; }
  .mono { font-family: ui-monospace, monospace; word-break: break-all; text-align: right; }
</style>
</head>
<body>
  <div class="card">
    ${iconTag}
    <h1>${safeName}</h1>
    <p>${safePub} · v${safeVer} — Extracted from <strong>${safeFile}</strong>.</p>
    <div class="row"><span>Platform</span><span>${escapeHtml(app.platform)} (${escapeHtml(app.arch || 'Unknown')})</span></div>
    <div class="row"><span>Format</span><span>${escapeHtml(app.formatLabel)}</span></div>
    <div class="row"><span>Install Folder</span><span class="mono">${escapeHtml(app.installDir || '/home/user/Program Files')}</span></div>
    <div class="row"><span>Size</span><span class="mono">${formatBytes(app.size)}</span></div>
  </div>
</body>
</html>`;
}

export function InstallerWizardApp({
  payload,
  windowId,
}: {
  payload?: Record<string, unknown>;
  windowId?: string;
}) {
  const { settings, updateSettings, openApp, closeWindow, notify } = useOs();
  const filePath = typeof payload?.filePath === 'string' ? payload.filePath : '';
  const passedSourceUrl = typeof payload?.sourceUrl === 'string' ? payload.sourceUrl : '';

  const [step, setStep] = useState<'loading' | 'welcome' | 'installing' | 'done' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [fileBytes, setFileBytes] = useState<Uint8Array | null>(null);
  const [sha256, setSha256] = useState('');
  const [hashSampled, setHashSampled] = useState(false);
  const [pkg, setPkg] = useState<PackageMetadata | null>(null);

  const [appName, setAppName] = useState('');
  const [desktopShortcut, setDesktopShortcut] = useState(true);
  const [pinToDock, setPinToDock] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState('');
  const [installedApp, setInstalledApp] = useState<CustomInstalledApp | null>(null);
  const [launchAfterFinish, setLaunchAfterFinish] = useState(true);

  const detectedSourceUrl = useMemo(() => {
    const fromPassed = normalizeHttpUrl(passedSourceUrl);
    if (fromPassed) return fromPassed;
    return filePath ? normalizeHttpUrl(settings.downloadSources?.[filePath]) : '';
  }, [passedSourceUrl, filePath, settings.downloadSources]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!filePath) {
        setErrorMsg('No installer package selected. Double-click any .exe, .msi, .dmg, .deb, or .apk file in Files.');
        setStep('error');
        return;
      }
      setStep('loading');
      try {
        const stat = await vfsStat(filePath);
        if (!stat) throw new Error(`File not found: ${filePath}`);
        const bytes = await vfsReadBytes(filePath);
        const parsed = await extractPackageMetadata(stat.name, bytes);

        const SAMPLE_LIMIT = 4 * 1024 * 1024;
        const sampled = bytes.byteLength > SAMPLE_LIMIT;
        const hash = await sha256Bytes(sampled ? bytes.subarray(0, SAMPLE_LIMIT) : bytes);

        if (!active) return;
        setFileName(stat.name);
        setFileSize(bytes.byteLength);
        setFileBytes(bytes);
        setPkg(parsed);
        setSha256(hash);
        setHashSampled(sampled);
        setAppName(parsed.productName?.trim() || cleanAppName(stat.name));
        setStep('welcome');
      } catch (err) {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to read installer file.');
        setStep('error');
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [filePath]);

  const iconColor = useMemo(() => pickColor(appName || fileName || 'app'), [appName, fileName]);
  const installDir = useMemo(() => `/home/user/Program Files/${(appName || 'App').trim()}`, [appName]);

  const handleInstall = async () => {
    if (!pkg || !appName.trim()) return;
    const finalName = appName.trim();
    const slug = toSlug(finalName);
    const targetDir = normalizePath(`/home/user/Program Files/${finalName}`);
    const posappPath = normalizePath(`/home/user/Apps/${slug}.posapp`);
    const publisher = pkg.publisher || `${pkg.platform} Application`;
    const version = pkg.version || extractVersion(fileName);

    setStep('installing');
    setProgress(10);
    setStatusLabel(`Reading ${fileName} resources…`);

    try {
      await vfsMkdir('/home/user/Apps');
      await vfsMkdir('/home/user/Program Files');
      await vfsMkdir(targetDir);

      await new Promise((r) => setTimeout(r, 220));
      setProgress(30);
      setStatusLabel(`Extracting icons & metadata to ${targetDir}…`);

      // Extract real embedded icons into Program Files/<App>/
      if (pkg.iconDataUrl) {
        const primary = dataUrlToBytes(pkg.iconDataUrl);
        if (primary) {
          const ext = primary.mime.includes('png') ? 'png' : 'ico';
          await vfsWriteFile(normalizePath(`${targetDir}/app.${ext}`), primary.bytes, primary.mime);
        }
      }
      if (pkg.icons.length > 0) {
        const iconsDir = normalizePath(`${targetDir}/icons`);
        await vfsMkdir(iconsDir);
        for (let i = 0; i < pkg.icons.length; i++) {
          const ic = pkg.icons[i];
          const decoded = dataUrlToBytes(ic.dataUrl);
          if (!decoded) continue;
          const ext = ic.format === 'png' ? 'png' : 'ico';
          await vfsWriteFile(
            normalizePath(`${iconsDir}/icon-${ic.width}x${ic.height}-${ic.bitCount}bit-${i + 1}.${ext}`),
            decoded.bytes,
            decoded.mime,
          );
        }
      }

      // If installer contains a real embedded ZIP overlay, extract its files!
      if (fileBytes && pkg.pe?.embeddedZipOffset !== undefined) {
        setProgress(52);
        setStatusLabel('Extracting embedded archive payload…');
        try {
          const zipSlice = fileBytes.subarray(pkg.pe.embeddedZipOffset);
          const zip = await JSZip.loadAsync(zipSlice);
          const payloadDir = normalizePath(`${targetDir}/files`);
          await vfsMkdir(payloadDir);
          const keys = Object.keys(zip.files).slice(0, 200);
          for (const rel of keys) {
            const entry = zip.files[rel];
            const dest = normalizePath(`${payloadDir}/${rel}`);
            if (entry.dir) await vfsMkdir(dest);
            else {
              await vfsWriteFile(dest, await entry.async('uint8array'));
            }
          }
        } catch {
          // Non-standard ZIP overlay; skip safely
        }
      }

      // Safely unpack real installer archive (NSIS / 7z / MSI / ZIP / Electron app.asar)
      let unpacked: UnpackedInstallerPayload | null = null;
      if (fileBytes && fileBytes.byteLength > 0) {
        try {
          unpacked = await unpackInstallerBytesChunked(fileBytes, (pct, label) => {
            setProgress(Math.min(82, pct));
            setStatusLabel(label);
          });
        } catch (err) {
          console.warn('[Setup Unpack]', err);
        }
      }

      setProgress(86);
      setStatusLabel(`Writing extracted files to ${targetDir}…`);

      // Write real unpacked metadata files (package.json, LICENSE, README, etc.)
      if (unpacked?.metadataFiles?.length) {
        for (const mf of unpacked.metadataFiles) {
          const dest = normalizePath(`${targetDir}/${mf.relPath}`);
          const parent = dest.slice(0, dest.lastIndexOf('/'));
          if (parent && parent !== targetDir) {
            await vfsMkdir(parent);
          }
          await vfsWriteFile(dest, mf.content, mf.mime);
        }
      }

      // Write real bundled HTML/JS/CSS web app files extracted from Electron app.asar
      let localWebEntryPath: string | undefined;
      if (unpacked?.localWebFiles?.length && unpacked.detectedLocalEntry) {
        const appWebRoot = normalizePath(`${targetDir}/app`);
        await vfsMkdir(appWebRoot);
        for (const wf of unpacked.localWebFiles) {
          const dest = normalizePath(`${appWebRoot}/${wf.relPath}`);
          const parent = dest.slice(0, dest.lastIndexOf('/'));
          if (parent) await vfsMkdir(parent);
          await vfsWriteFile(dest, wf.content, wf.mime);
        }
        localWebEntryPath = normalizePath(`${appWebRoot}/${unpacked.detectedLocalEntry}`);
      }

      // Save full real unpacked directory listing inside Program Files
      if (unpacked?.ok && unpacked.entries.length > 0) {
        await vfsWriteFile(
          normalizePath(`${targetDir}/unpacked-files.json`),
          JSON.stringify(
            {
              extractor: unpacked.extractorUsed,
              framework: unpacked.framework,
              totalFiles: unpacked.totalFiles,
              totalDirs: unpacked.totalDirs,
              totalUnpackedBytes: unpacked.totalUnpackedBytes,
              asarFound: unpacked.asarFound,
              asarPath: unpacked.asarPath,
              asarPackage: unpacked.asarPackage,
              detectedLaunchUrl: unpacked.detectedLaunchUrl,
              notes: unpacked.notes,
              entries: unpacked.entries,
            },
            null,
            2,
          ),
          'application/json',
        );
      }

      // Pick best real icon (PE .rsrc icon first, else icon from app.asar / unpacked files)
      const bestIconDataUrl = pkg.iconDataUrl || unpacked?.extractedIcons?.[0]?.dataUrl;

      const resolvedPublisher =
        unpacked?.asarPackage?.author || pkg.publisher || `${pkg.platform} Application`;
      const resolvedVersion =
        unpacked?.asarPackage?.version || pkg.version || extractVersion(fileName);
      const resolvedDesc =
        unpacked?.asarPackage?.description || pkg.description;

      const record: CustomInstalledApp = {
        id: `custom-${slug}`,
        name: finalName,
        slug,
        sourcePath: filePath,
        sourceFileName: fileName,
        installDir: targetDir,
        launchUrl: unpacked?.detectedLaunchUrl || detectedSourceUrl || undefined,
        iconDataUrl: bestIconDataUrl,
        iconCount: pkg.icons.length + (unpacked?.extractedIcons?.length || 0),
        iconColor,
        version: resolvedVersion,
        publisher: resolvedPublisher,
        description: resolvedDesc,
        copyright: pkg.copyright,
        platform: pkg.platform,
        formatLabel: pkg.formatLabel,
        arch: pkg.arch,
        subsystem: pkg.pe?.subsystem,
        installerKind: pkg.installerKind,
        compileTimestamp: pkg.pe?.compileTimestamp,
        overlaySize: pkg.pe?.overlaySize,
        importedDlls: pkg.pe?.importedDlls || [],
        sections: pkg.pe?.sections?.map((s) => ({
          name: s.name,
          rawSize: s.rawSize,
          virtualSize: s.virtualSize,
        })),
        framework: unpacked?.framework,
        unpackedFileCount: unpacked?.totalFiles,
        unpackedTotalBytes: unpacked?.totalUnpackedBytes,
        unpackedEntries: unpacked?.entries,
        asarFound: unpacked?.asarFound,
        asarEntryUrl: unpacked?.detectedLaunchUrl,
        localWebEntryPath,
        unpackNotes: unpacked?.notes,
        size: fileSize,
        sha256,
        installedAt: Date.now(),
        desktopShortcut,
        pinToDock,
        posappPath,
      };

      const infoJson = {
        name: record.name,
        publisher: record.publisher,
        version: record.version,
        description: record.description,
        copyright: record.copyright,
        installer: record.sourceFileName,
        installerKind: record.installerKind,
        framework: record.framework,
        platform: record.platform,
        arch: record.arch,
        subsystem: record.subsystem,
        compileDate: record.compileTimestamp ? new Date(record.compileTimestamp).toISOString() : undefined,
        iconCount: record.iconCount,
        unpackedFileCount: record.unpackedFileCount,
        unpackedTotalBytes: record.unpackedTotalBytes,
        asarFound: record.asarFound,
        asarEntryUrl: record.asarEntryUrl,
        importedDlls: record.importedDlls,
        sections: record.sections,
        sizeBytes: record.size,
        overlayBytes: record.overlaySize,
        sha256: record.sha256,
      };
      await vfsWriteFile(
        normalizePath(`${targetDir}/package-info.json`),
        JSON.stringify(infoJson, null, 2),
        'application/json',
      );

      if (pkg.pe?.manifestXml) {
        await vfsWriteFile(
          normalizePath(`${targetDir}/app.manifest.xml`),
          pkg.pe.manifestXml,
          'application/xml',
        );
      }

      const manifest: PosAppManifest = {
        format: 'proanos-app-v1',
        id: record.id,
        name: record.name,
        version: record.version,
        author: record.publisher,
        description: record.description || `Installed from ${record.sourceFileName}`,
        window: { width: 920, height: 600 },
        entryHtml: buildManifestHtml(record),
      };
      await vfsWriteFile(posappPath, JSON.stringify(manifest, null, 2), 'application/json');

      await new Promise((r) => setTimeout(r, 200));
      setProgress(92);
      setStatusLabel('Registering Desktop and Start Menu shortcuts…');

      const existing = (settings.customApps || []).filter((a) => a.slug !== slug);
      updateSettings({ customApps: [...existing, record] });

      await new Promise((r) => setTimeout(r, 200));
      setProgress(100);
      setStatusLabel('Installation complete.');
      setInstalledApp(record);
      setStep('done');
      notify(
        'App Installed',
        `${record.name} installed to ${targetDir}${pkg.icons.length > 0 ? ` (${pkg.icons.length} icons extracted)` : ''}.`,
        'success',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Installation failed.');
      setStep('error');
    }
  };

  const launchInstalled = (app: CustomInstalledApp) => {
    openApp('webapp', {
      title: app.name,
      width: 1160,
      height: 720,
      payload: { app },
    });
  };

  if (step === 'loading') {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-xs">
        <Loader2 size={22} className="animate-spin text-red-500" />
        <span>Extracting real icons, version info, and PE headers…</span>
      </div>
    );
  }

  if (step === 'error') {
    return (
      <div className="flex flex-col items-center justify-center h-full p-8 text-center bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-500 flex items-center justify-center mb-3">
          <AlertTriangle size={22} />
        </div>
        <h3 className="text-base font-semibold">Setup Could Not Start</h3>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-sm">{errorMsg}</p>
        <button
          onClick={() => openApp('files', { payload: { path: '/home/user/Downloads' } })}
          className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-500"
        >
          <FolderOpen size={13} /> Open Downloads
        </button>
      </div>
    );
  }

  const displayInstallPath = settings.driveView === 'windows' ? toWindowsPath(installDir) : installDir;

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs">
      {/* Classic Windows-style Setup Header with REAL extracted icon */}
      <div className="flex items-center justify-between gap-4 px-5 py-4 bg-gradient-to-r from-red-700 via-red-600 to-rose-600 text-white shrink-0">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-black/20 border border-white/25 p-1 flex items-center justify-center shrink-0 shadow-lg">
            <CustomAppIcon
              name={appName || fileName}
              iconColor={iconColor}
              iconDataUrl={pkg?.iconDataUrl}
              size="md"
            />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight truncate">
              {appName || 'ProanOS'} Setup
            </h2>
            <p className="text-[11px] text-white/85 truncate">
              {pkg?.publisher ? `${pkg.publisher} · ` : ''}
              v{pkg?.version || extractVersion(fileName)} · {formatBytes(fileSize)}
            </p>
          </div>
        </div>
        <PackageCheck size={24} className="text-white/80 shrink-0" />
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto os-scroll p-5 space-y-4">
        {step === 'welcome' && pkg && (
          <>
            {/* Extracted Real Metadata Card */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-950/60 border border-slate-200 dark:border-white/10">
                <div className="text-slate-500 text-[10px]">Platform</div>
                <div className="font-semibold truncate">{pkg.platform}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-950/60 border border-slate-200 dark:border-white/10">
                <div className="text-slate-500 text-[10px]">Architecture</div>
                <div className="font-semibold truncate">{pkg.arch}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-950/60 border border-slate-200 dark:border-white/10">
                <div className="text-slate-500 text-[10px]">Icons Found</div>
                <div className="font-semibold">{pkg.icons.length} embedded</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-950/60 border border-slate-200 dark:border-white/10">
                <div className="text-slate-500 text-[10px]">Installer Type</div>
                <div className="font-semibold truncate">{pkg.installerKind ? pkg.installerKind.split(' ')[0] : 'PE Binary'}</div>
              </div>
            </div>

            {pkg.description && (
              <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {pkg.description}
              </div>
            )}

            {/* Real Extracted Icon Strip */}
            {pkg.icons.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  Extracted Icons from {fileName}
                </div>
                <div className="flex items-center gap-2.5 flex-wrap p-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-950/60 border border-slate-200 dark:border-white/10">
                  {pkg.icons.slice(0, 8).map((ic, idx) => (
                    <div key={idx} className="flex flex-col items-center gap-1 px-1.5">
                      <img
                        src={ic.dataUrl}
                        alt={`${ic.width}x${ic.height}`}
                        className="w-8 h-8 object-contain"
                      />
                      <span className="text-[9px] font-mono text-slate-500">
                        {ic.width}px
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Application Name
                </label>
                <input
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Destination Folder
                </label>
                <div className="px-3 py-2 rounded-lg bg-slate-100/70 dark:bg-slate-950/60 border border-slate-200 dark:border-white/10 font-mono text-[11px] text-slate-500 truncate">
                  {displayInstallPath}
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-white/10">
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={desktopShortcut}
                  onChange={(e) => setDesktopShortcut(e.target.checked)}
                  className="w-4 h-4 accent-red-600"
                />
                <span>Create a Desktop shortcut</span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={pinToDock}
                  onChange={(e) => setPinToDock(e.target.checked)}
                  className="w-4 h-4 accent-red-600"
                />
                <span>Pin app icon to the Dock</span>
              </label>
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => setShowDetails((v) => !v)}
                  className="text-[11px] text-red-500 hover:underline"
                >
                  {showDetails ? 'Hide PE details' : 'Show PE headers & DLL imports'}
                </button>
                <button
                  type="button"
                  onClick={() => openApp('viewer', { title: `Universal Viewer — ${fileName}`, payload: { filePath } })}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-red-500"
                >
                  <FileSearch size={12} /> Hex / Strings Viewer
                </button>
              </div>
            </div>

            {showDetails && (
              <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-950/70 border border-slate-200 dark:border-white/10 font-mono text-[11px] space-y-1.5 allow-select">
                <div className="flex justify-between gap-2"><span className="text-slate-500">Format</span><span className="text-right">{pkg.formatLabel}</span></div>
                {pkg.installerKind && <div className="flex justify-between gap-2"><span className="text-slate-500">Framework</span><span className="text-right">{pkg.installerKind}</span></div>}
                {pkg.pe?.subsystem && <div className="flex justify-between gap-2"><span className="text-slate-500">Subsystem</span><span>{pkg.pe.subsystem}</span></div>}
                {pkg.pe?.compileTimestamp && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Built</span>
                    <span>{new Date(pkg.pe.compileTimestamp).toLocaleDateString()}</span>
                  </div>
                )}
                {pkg.pe && pkg.pe.overlaySize > 0 && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Payload Overlay</span>
                    <span>{formatBytes(pkg.pe.overlaySize)}</span>
                  </div>
                )}
                {pkg.pe && pkg.pe.importedDlls.length > 0 && (
                  <div className="pt-1.5 border-t border-slate-200 dark:border-white/10">
                    <span className="text-slate-500 block mb-1">Imported DLLs ({pkg.pe.importedDlls.length})</span>
                    <div className="text-[10px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      {pkg.pe.importedDlls.join(', ')}
                    </div>
                  </div>
                )}
                <div className="flex justify-between gap-2 pt-1 border-t border-slate-200 dark:border-white/10">
                  <span className="text-slate-500 shrink-0">SHA-256{hashSampled ? ' (4MB)' : ''}</span>
                  <span className="truncate">{sha256}</span>
                </div>
              </div>
            )}

            <p className="text-[10px] text-slate-500 leading-relaxed">
              Note: ProanOS extracts real icons, version resources, DLL imports, and supported archive payloads into <span className="font-mono">/home/user/Program Files</span>. Native x86/x64 Windows machine code cannot execute directly inside a web browser.
            </p>
          </>
        )}

        {step === 'installing' && (
          <div className="h-full flex flex-col justify-center space-y-5 py-8">
            <div className="flex items-center gap-3">
              <Loader2 size={20} className="animate-spin text-red-500 shrink-0" />
              <div>
                <div className="font-semibold text-sm">Installing {appName}…</div>
                <div className="text-[11px] text-slate-500">{statusLabel}</div>
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="h-3 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-red-600 to-rose-500 transition-[width] duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                <span className="truncate">{displayInstallPath}</span>
                <span>{progress}%</span>
              </div>
            </div>
          </div>
        )}

        {step === 'done' && installedApp && (
          <div className="h-full flex flex-col items-center justify-center text-center py-6 space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 p-2 flex items-center justify-center shadow-lg">
              <CustomAppIcon
                name={installedApp.name}
                iconColor={installedApp.iconColor}
                iconDataUrl={installedApp.iconDataUrl}
                size="xl"
              />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 text-emerald-500 text-xs font-medium mb-1">
                <CheckCircle2 size={14} /> Setup Complete
              </div>
              <h3 className="text-base font-semibold">{installedApp.name} is installed</h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                Installed real icons{installedApp.iconCount ? ` (${installedApp.iconCount})` : ''} and package resources to <span className="font-mono">{installedApp.installDir}</span>, with shortcuts on your Start Menu{installedApp.desktopShortcut ? ' and Desktop' : ''}.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={launchAfterFinish}
                onChange={(e) => setLaunchAfterFinish(e.target.checked)}
                className="w-4 h-4 accent-red-600"
              />
              <span>Open {installedApp.name}</span>
            </label>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between px-5 py-3 border-t border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-950/50 shrink-0">
        {step === 'welcome' && (
          <>
            <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <HardDrive size={12} /> {pkg?.icons.length ? `${pkg.icons.length} real icons extracted` : 'Ready to install'}
            </span>
            <button
              onClick={handleInstall}
              disabled={!appName.trim()}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-red-600 text-white font-medium hover:bg-red-500 disabled:opacity-50"
            >
              <Sparkles size={13} /> Install
            </button>
          </>
        )}
        {step === 'installing' && (
          <span className="text-[11px] text-slate-500">Unpacking resources into Program Files…</span>
        )}
        {step === 'done' && installedApp && (
          <>
            <button
              onClick={() => openApp('files', { payload: { path: installedApp.installDir || '/home/user/Program Files' } })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:bg-slate-200/60 dark:hover:bg-white/10"
            >
              <FolderOpen size={13} /> Open Install Folder
            </button>
            <button
              onClick={() => {
                if (launchAfterFinish) launchInstalled(installedApp);
                if (windowId) closeWindow(windowId);
              }}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-red-600 text-white font-medium hover:bg-red-500"
            >
              <Play size={13} /> {launchAfterFinish ? 'Finish & Launch' : 'Finish'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function WebAppWindow({
  payload,
  windowId,
}: {
  payload?: Record<string, unknown>;
  windowId?: string;
}) {
  const { settings, updateSettings, openApp, openFile, closeWindow, notify } = useOs();
  const payloadApp = payload?.app as CustomInstalledApp | undefined;
  const app =
    (payloadApp && (settings.customApps || []).find((a) => a.id === payloadApp.id)) || payloadApp;

  const hasRunnableTarget = Boolean(app?.localWebEntryPath || app?.asarEntryUrl || app?.launchUrl);
  const effectiveLaunchUrl = app?.asarEntryUrl || app?.launchUrl;

  const initialTabPayload = payload?.initialTab as 'app' | 'overview' | 'files' | 'pe' | undefined;
  const [tab, setTab] = useState<'app' | 'overview' | 'files' | 'pe'>(
    initialTabPayload || (hasRunnableTarget ? 'app' : 'overview'),
  );
  const [installedFiles, setInstalledFiles] = useState<VfsNode[]>([]);
  const [extractedIcons, setExtractedIcons] = useState<Array<{ name: string; url: string }>>([]);
  const [localHtml, setLocalHtml] = useState<string>('');
  const [webMode, setWebMode] = useState<'checking' | 'direct' | 'proxy'>('checking');
  const [refreshKey, setRefreshKey] = useState(0);
  const [fileFilter, setFileFilter] = useState('');

  // Toggle between clean full-bleed app view and App Info/Files/PE tabs from title-bar Info button
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ windowId?: string }>).detail;
      if (!windowId || detail?.windowId !== windowId) return;
      if (!hasRunnableTarget) return;
      setTab((prev) => (prev === 'app' ? 'overview' : 'app'));
    };
    window.addEventListener('proanos-webapp-toggle-info', handler);
    return () => window.removeEventListener('proanos-webapp-toggle-info', handler);
  }, [windowId, hasRunnableTarget]);

  // Load real local HTML entry extracted from app.asar (offline Electron renderer!)
  useEffect(() => {
    if (!app?.localWebEntryPath) {
      setLocalHtml('');
      return;
    }
    let active = true;
    vfsReadText(app.localWebEntryPath)
      .then((html) => {
        if (active) setLocalHtml(html);
      })
      .catch(() => {
        if (active) setLocalHtml('');
      });
    return () => {
      active = false;
    };
  }, [app?.localWebEntryPath, refreshKey]);

  // Auto-upgrade apps installed before PE icon extraction existed
  useEffect(() => {
    if (!app || !app.sourcePath || (app.iconDataUrl && app.arch && app.importedDlls)) return;
    let active = true;
    vfsReadBytes(app.sourcePath)
      .then((bytes) => extractPackageMetadata(app.sourceFileName, bytes))
      .then((parsed) => {
        if (!active || (!parsed.iconDataUrl && !parsed.pe?.validPe)) return;
        const upgraded: CustomInstalledApp = {
          ...app,
          iconDataUrl: parsed.iconDataUrl || app.iconDataUrl,
          iconCount: parsed.icons.length || app.iconCount,
          publisher: parsed.publisher || app.publisher,
          version: parsed.version || app.version,
          description: parsed.description || app.description,
          copyright: parsed.copyright || app.copyright,
          arch: parsed.arch || app.arch,
          subsystem: parsed.pe?.subsystem || app.subsystem,
          installerKind: parsed.installerKind || app.installerKind,
          compileTimestamp: parsed.pe?.compileTimestamp || app.compileTimestamp,
          overlaySize: parsed.pe?.overlaySize ?? app.overlaySize,
          importedDlls: parsed.pe?.importedDlls || app.importedDlls,
          sections:
            parsed.pe?.sections?.map((s) => ({
              name: s.name,
              rawSize: s.rawSize,
              virtualSize: s.virtualSize,
            })) || app.sections,
        };
        updateSettings({
          customApps: (settings.customApps || []).map((a) => (a.id === app.id ? upgraded : a)),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [app?.id, app?.sourcePath]);

  // Load real installed folder contents & extracted icons from VFS
  useEffect(() => {
    const dir = app?.installDir;
    if (!dir) return;
    const loadDir = async () => {
      try {
        const list = await vfsList(dir);
        setInstalledFiles(list);
      } catch {
        setInstalledFiles([]);
      }
    };
    loadDir();
    const unsub = onVfsChange(() => loadDir());
    return unsub;
  }, [app?.installDir]);

  useEffect(() => {
    const dir = app?.installDir;
    if (!dir) return;
    let active = true;
    const urls: string[] = [];
    const loadIcons = async () => {
      try {
        const icons = await vfsList(`${dir}/icons`);
        const loaded: Array<{ name: string; url: string }> = [];
        for (const ic of icons.slice(0, 12)) {
          if (ic.type !== 'file') continue;
          const bytes = await vfsReadBytes(ic.path);
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const url = URL.createObjectURL(new Blob([copy.buffer], { type: ic.mime || 'image/x-icon' }));
          urls.push(url);
          loaded.push({ name: ic.name, url });
        }
        if (active) setExtractedIcons(loaded);
      } catch {
        if (active) setExtractedIcons([]);
      }
    };
    loadIcons();
    return () => {
      active = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [app?.installDir]);

  // Auto-check embed mode when viewing the live app tab
  useEffect(() => {
    if (tab !== 'app' || !effectiveLaunchUrl) return;
    let active = true;
    setWebMode('checking');
    hasBackendApi()
      .then((online) => {
        if (!online) {
          if (active) setWebMode('direct');
          return null;
        }
        return fetch(`./api/check-embed?url=${encodeURIComponent(effectiveLaunchUrl)}`)
          .then((r) => r.json())
          .then((d) => {
            if (active) setWebMode(d?.canEmbed ? 'direct' : 'proxy');
          });
      })
      .catch(() => {
        if (active) setWebMode('direct');
      });
    return () => {
      active = false;
    };
  }, [tab, effectiveLaunchUrl]);

  if (!app) {
    return (
      <div className="flex items-center justify-center h-full text-xs text-slate-500 bg-white dark:bg-slate-900">
        Installed app metadata not found.
      </div>
    );
  }

  const handleUninstall = async () => {
    try {
      await vfsDelete(app.posappPath, true);
    } catch {
      // ignore
    }
    if (app.installDir) {
      try {
        await vfsDelete(app.installDir, true);
      } catch {
        // ignore
      }
    }
    updateSettings({ customApps: (settings.customApps || []).filter((a) => a.id !== app.id) });
    if (windowId) closeWindow(windowId);
    notify('Uninstalled', `${app.name} was removed from ProanOS.`, 'info');
  };

  const displayDir = app.installDir
    ? settings.driveView === 'windows'
      ? toWindowsPath(app.installDir)
      : app.installDir
    : '—';

  const showInspectorChrome = tab !== 'app' || !hasRunnableTarget;

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs">
      {/* Inspector Header + Tabs (hidden while running the live app so nothing squishes it) */}
      {showInspectorChrome && (
        <>
          <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-950/50 shrink-0">
            <div className="flex items-center gap-3.5 min-w-0">
              <CustomAppIcon
                name={app.name}
                iconColor={app.iconColor}
                iconDataUrl={app.iconDataUrl}
                size="lg"
              />
              <div className="min-w-0">
                <h2 className="text-base font-semibold truncate">{app.name}</h2>
                <p className="text-[11px] text-slate-500 truncate">
                  {app.publisher} · v{app.version} · {app.platform} {app.arch ? `(${app.arch})` : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {effectiveLaunchUrl && (
                <button
                  onClick={() => {
                    setWebMode((m) => (m === 'proxy' ? 'direct' : 'proxy'));
                    setTab('app');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:bg-slate-200/60 dark:hover:bg-white/10"
                  title="Switch between Direct and Proxy connection mode"
                >
                  <Shield size={13} /> {webMode === 'proxy' ? 'Mode: Proxy' : 'Mode: Direct'}
                </button>
              )}
              {app.sourcePath && (
                <button
                  onClick={() =>
                    openApp('installer', {
                      title: `${app.name} Setup`,
                      width: 640,
                      height: 540,
                      payload: { path: app.sourcePath },
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-500/30 bg-red-600/10 text-red-600 dark:text-red-400 hover:bg-red-600/20"
                >
                  <RotateCw size={13} /> {app.unpackedFileCount ? 'Reinstall' : 'Unpack App'}
                </button>
              )}
              {app.installDir && (
                <button
                  onClick={() => openApp('files', { payload: { path: app.installDir } })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:bg-slate-200/60 dark:hover:bg-white/10"
                >
                  <FolderOpen size={13} /> Folder
                </button>
              )}
              <button
                onClick={handleUninstall}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-rose-500 border border-rose-500/25 hover:bg-rose-500/10"
              >
                <Trash2 size={13} /> Uninstall
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1 px-4 py-2 border-b border-slate-200 dark:border-white/10 shrink-0 overflow-x-auto">
            {[
              ...(hasRunnableTarget ? [{ id: 'app', label: app.name, icon: <Play size={13} /> }] : []),
              { id: 'overview', label: 'Overview', icon: <PackageCheck size={13} /> },
              {
                id: 'files',
                label: `Files (${app.unpackedFileCount ?? installedFiles.length})`,
                icon: <FolderOpen size={13} />,
              },
              { id: 'pe', label: 'DLLs & PE Info', icon: <Cpu size={13} /> },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id as typeof tab)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === item.id
                    ? 'bg-red-600/15 text-red-600 dark:text-red-400'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {/* Content */}
      {tab === 'app' && !effectiveLaunchUrl && app.localWebEntryPath && localHtml ? (
        <iframe
          key={`${app.id}-local-${refreshKey}`}
          title={app.name}
          srcDoc={localHtml}
          sandbox="allow-scripts allow-forms"
          className="flex-1 min-h-0 w-full h-full border-0 bg-white"
        />
      ) : tab === 'app' && effectiveLaunchUrl ? (
        <div className="flex-1 min-h-0 w-full h-full bg-white">
          {webMode === 'checking' ? (
            <div className="flex items-center justify-center h-full bg-slate-950 text-slate-400 gap-2">
              <Loader2 size={15} className="animate-spin text-red-500" />
              <span>Starting {app.name}…</span>
            </div>
          ) : (
            <iframe
              key={`${app.id}-${webMode}-${refreshKey}`}
              title={app.name}
              src={
                webMode === 'proxy'
                  ? `./api/proxy?url=${encodeURIComponent(effectiveLaunchUrl)}&r=${refreshKey}`
                  : effectiveLaunchUrl
              }
              referrerPolicy="no-referrer-when-downgrade"
              sandbox={
                webMode === 'direct'
                  ? 'allow-scripts allow-forms allow-same-origin allow-modals'
                  : 'allow-scripts allow-forms'
              }
              className="w-full h-full border-0 bg-white"
            />
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto os-scroll p-5 space-y-5">
          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40">
                  <div className="text-[10px] text-slate-500">Installer Size</div>
                  <div className="text-sm font-semibold mt-0.5 tabular-nums">{formatBytes(app.size)}</div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40">
                  <div className="text-[10px] text-slate-500">Icons Extracted</div>
                  <div className="text-sm font-semibold mt-0.5">{app.iconCount ?? 0}</div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40">
                  <div className="text-[10px] text-slate-500">DLL Imports</div>
                  <div className="text-sm font-semibold mt-0.5">{app.importedDlls?.length ?? 0}</div>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40">
                  <div className="text-[10px] text-slate-500">Framework</div>
                  <div className="text-sm font-semibold mt-0.5 truncate">
                    {app.framework ? app.framework.split(' ')[0] : app.installerKind ? app.installerKind.split(' ')[0] : 'PE32/64'}
                  </div>
                </div>
              </div>

              {app.description && (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40 text-slate-600 dark:text-slate-300 leading-relaxed">
                  {app.description}
                </div>
              )}

              {extractedIcons.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold">Extracted Icon Resources</div>
                  <div className="flex flex-wrap gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40">
                    {extractedIcons.map((ic) => (
                      <div
                        key={ic.name}
                        className="flex flex-col items-center gap-1.5 p-2 rounded-lg bg-white/50 dark:bg-white/5 border border-slate-200 dark:border-white/10"
                      >
                        <img src={ic.url} alt={ic.name} className="w-10 h-10 object-contain" />
                        <span className="text-[10px] font-mono text-slate-500 max-w-[90px] truncate">{ic.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <dl className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-2 font-mono text-[11px] allow-select">
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Install Path</dt><dd className="truncate">{displayDir}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Source Installer</dt><dd className="truncate">{app.sourcePath}</dd></div>
                {app.subsystem && <div className="flex justify-between gap-3"><dt className="text-slate-500">Subsystem</dt><dd>{app.subsystem}</dd></div>}
                {app.installerKind && <div className="flex justify-between gap-3"><dt className="text-slate-500">Installer Type</dt><dd className="text-right">{app.installerKind}</dd></div>}
                {app.overlaySize ? (
                  <div className="flex justify-between gap-3"><dt className="text-slate-500">Payload Overlay</dt><dd>{formatBytes(app.overlaySize)}</dd></div>
                ) : null}
                {app.compileTimestamp && (
                  <div className="flex justify-between gap-3"><dt className="text-slate-500">Compile Date</dt><dd>{new Date(app.compileTimestamp).toLocaleString()}</dd></div>
                )}
                {app.copyright && (
                  <div className="flex justify-between gap-3"><dt className="text-slate-500">Copyright</dt><dd className="text-right">{app.copyright}</dd></div>
                )}
              </dl>

              <div className="flex items-center justify-between gap-3 pt-1 flex-wrap">
                <span className="text-[11px] text-slate-500">
                  Native Windows x86/x64 machine code cannot execute in a browser sandbox; real icons, version metadata, and resources were extracted locally.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => openApp('viewer', { title: `Universal Viewer — ${baseName(app.sourcePath)}`, payload: { filePath: app.sourcePath } })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/10"
                  >
                    <FileSearch size={13} /> Inspect Binary
                  </button>
                  <button
                    onClick={() => openApp('installer', { title: `Setup — ${app.sourceFileName}`, payload: { filePath: app.sourcePath } })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-500"
                  >
                    <PackageCheck size={13} /> Reinstall
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'files' && (
            <div className="space-y-4">
              {app.unpackedEntries && app.unpackedEntries.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold">
                      Unpacked Installer Contents ({app.unpackedFileCount ?? app.unpackedEntries.length} files
                      {app.unpackedTotalBytes ? ` · ${formatBytes(app.unpackedTotalBytes)}` : ''})
                    </div>
                    <input
                      value={fileFilter}
                      onChange={(e) => setFileFilter(e.target.value)}
                      placeholder="Filter files..."
                      className="px-2.5 py-1 text-[11px] rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 allow-select"
                    />
                  </div>
                  <div className="max-h-72 overflow-y-auto os-scroll rounded-xl border border-slate-200 dark:border-white/10">
                    <table className="w-full font-mono text-[11px] border-collapse">
                      <tbody>
                        {app.unpackedEntries
                          .filter((e) => !fileFilter.trim() || e.path.toLowerCase().includes(fileFilter.toLowerCase()))
                          .slice(0, 300)
                          .map((entry, idx) => (
                            <tr key={idx} className="border-b border-slate-100 dark:border-white/5 hover:bg-slate-50 dark:hover:bg-white/5">
                              <td className="py-1.5 px-3 truncate max-w-[380px]">{entry.path}</td>
                              <td className="py-1.5 px-3 text-right tabular-nums text-slate-500 whitespace-nowrap">
                                {entry.dir ? 'DIR' : formatBytes(entry.size)}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="font-semibold">Saved in {displayDir}</div>
                {installedFiles.length === 0 ? (
                  <div className="text-center text-slate-500 py-6">No extracted files found in {displayDir}.</div>
                ) : (
                  installedFiles.map((node) => (
                    <button
                      key={node.path}
                      onClick={() =>
                        node.type === 'dir'
                          ? openApp('files', { payload: { path: node.path } })
                          : openFile(node.path)
                      }
                      className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/5 text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FolderOpen size={15} className={node.type === 'dir' ? 'text-red-500' : 'text-slate-400'} />
                        <span className="font-medium truncate">{node.name}</span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">
                        {node.type === 'dir' ? 'Folder' : formatBytes(node.size)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'pe' && (
            <div className="space-y-5 allow-select">
              {app.importedDlls && app.importedDlls.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Layers size={14} className="text-red-500" /> Imported Windows DLLs ({app.importedDlls.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {app.importedDlls.map((dll) => (
                      <span
                        key={dll}
                        className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono text-[11px]"
                      >
                        {dll}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {app.sections && app.sections.length > 0 && (
                <div className="space-y-2">
                  <div className="font-semibold">PE Sections</div>
                  <table className="w-full font-mono text-[11px] border-collapse">
                    <thead>
                      <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                        <th className="py-1.5 px-2">Section</th>
                        <th className="py-1.5 px-2 text-right">Raw Size</th>
                        <th className="py-1.5 px-2 text-right">Virtual Size</th>
                      </tr>
                    </thead>
                    <tbody>
                      {app.sections.map((s) => (
                        <tr key={s.name} className="border-b border-slate-100 dark:border-white/5">
                          <td className="py-1.5 px-2 font-medium">{s.name || '(unnamed)'}</td>
                          <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">{formatBytes(s.rawSize)}</td>
                          <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">{formatBytes(s.virtualSize)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {app.sha256 && (
                <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono text-[11px] break-all">
                  <span className="text-slate-500 block mb-0.5">SHA-256</span>
                  {app.sha256}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
