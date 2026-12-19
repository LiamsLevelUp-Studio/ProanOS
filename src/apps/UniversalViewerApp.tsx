import { useEffect, useState } from 'react';
import JSZip from 'jszip';
import * as pako from 'pako';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { FileArchive, PackageCheck, Play, ZoomIn, ZoomOut } from 'lucide-react';
import { analyzeBinaryFile, formatHexDump } from '../os/binaryParser';
import { formatBytes, getExtension, INSTALLER_EXTS } from '../os/constants';
import { useOs } from '../os/OsContext';
import type { BinaryAnalysisResult, PosAppManifest } from '../os/types';
import { baseName, normalizePath, parentPath, vfsMkdir, vfsReadBytes, vfsStat, vfsWriteFile } from '../os/vfs';

interface ViewerProps {
  payload?: Record<string, unknown>;
}

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'];
const BINARY_EXTS = ['exe', 'msi', 'apk', 'dmg', 'app', 'deb', 'rpm', 'appimage', 'iso', 'bin', 'elf'];
const ARCHIVE_EXTS = ['zip', 'gz', 'tgz', 'tar'];

export function UniversalViewerApp({ payload }: ViewerProps) {
  const { openApp, notify } = useOs();
  const filePath = typeof payload?.filePath === 'string' ? payload.filePath : '';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'image' | 'pdf' | 'docx' | 'sheet' | 'zip' | 'gz' | 'binary' | 'markdown' | 'text'>('text');
  const [blobUrl, setBlobUrl] = useState('');
  const [zoom, setZoom] = useState(1);
  const [htmlOut, setHtmlOut] = useState('');
  const [sheetData, setSheetData] = useState<{ name: string; rows: string[][] }[]>([]);
  const [activeSheet, setActiveSheet] = useState(0);
  const [zipEntries, setZipEntries] = useState<Array<{ name: string; size: number; dir: boolean }>>([]);
  const [binaryInfo, setBinaryInfo] = useState<BinaryAnalysisResult | null>(null);
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);
  const [binaryTab, setBinaryTab] = useState<'overview' | 'hex' | 'strings' | 'contents'>('overview');
  const [textContent, setTextContent] = useState('');

  useEffect(() => {
    let createdUrl = '';
    const load = async () => {
      if (!filePath) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      try {
        const node = await vfsStat(filePath);
        if (!node) throw new Error('File not found.');
        const bytes = await vfsReadBytes(filePath);
        setRawBytes(bytes);
        const ext = getExtension(node.name);
        const byteCopy = new Uint8Array(bytes.byteLength);
        byteCopy.set(bytes);

        if (IMAGE_EXTS.includes(ext)) {
          setMode('image');
          const mime = ext === 'svg' ? 'image/svg+xml' : node.mime || `image/${ext}`;
          createdUrl = URL.createObjectURL(new Blob([byteCopy.buffer], { type: mime }));
          setBlobUrl(createdUrl);
        } else if (ext === 'pdf') {
          setMode('pdf');
          createdUrl = URL.createObjectURL(new Blob([byteCopy.buffer], { type: 'application/pdf' }));
          setBlobUrl(createdUrl);
        } else if (ext === 'docx') {
          setMode('docx');
          const res = await mammoth.convertToHtml({ arrayBuffer: byteCopy.buffer });
          setHtmlOut(DOMPurify.sanitize(res.value));
        } else if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
          setMode('sheet');
          const wb = XLSX.read(byteCopy.buffer, { type: 'array' });
          const sheets = wb.SheetNames.map((n) => ({
            name: n,
            rows: XLSX.utils.sheet_to_json<string[]>(wb.Sheets[n], { header: 1, raw: false }),
          }));
          setSheetData(sheets);
          setActiveSheet(0);
        } else if (ext === 'zip') {
          setMode('zip');
          const zip = await JSZip.loadAsync(bytes);
          const list: Array<{ name: string; size: number; dir: boolean }> = [];
          zip.forEach((rel, entry) => {
            list.push({
              name: rel,
              size: (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0,
              dir: entry.dir,
            });
          });
          setZipEntries(list);
        } else if (ext === 'gz' || ext === 'tgz') {
          setMode('gz');
          const inflated = pako.inflate(bytes);
          setTextContent(new TextDecoder('utf-8', { fatal: false }).decode(inflated.subarray(0, 64000)));
        } else if (BINARY_EXTS.includes(ext) || ext === 'posapp') {
          setMode('binary');
          const info = await analyzeBinaryFile(node.name, bytes);
          setBinaryInfo(info);
        } else if (ext === 'md') {
          setMode('markdown');
          const txt = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          setHtmlOut(DOMPurify.sanitize(await marked.parse(txt)));
        } else {
          setMode('text');
          setTextContent(new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 200000)));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to preview file.');
      } finally {
        setLoading(false);
      }
    };
    load();
    return () => {
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [filePath]);

  const extractArchive = async () => {
    if (!rawBytes || !filePath) return;
    try {
      const zip = await JSZip.loadAsync(rawBytes);
      const outDir = normalizePath(`${parentPath(filePath)}/${baseName(filePath).replace(/\.zip$/i, '')}_extracted`);
      await vfsMkdir(outDir);
      const keys = Object.keys(zip.files);
      for (const rel of keys) {
        const entry = zip.files[rel];
        if (entry.dir) await vfsMkdir(normalizePath(`${outDir}/${rel}`));
        else await vfsWriteFile(normalizePath(`${outDir}/${rel}`), await entry.async('uint8array'));
      }
      notify('Extracted', `Saved ${keys.length} items to ${outDir}`, 'success');
    } catch (err) {
      notify('Extract Failed', err instanceof Error ? err.message : 'Failed to extract.', 'error');
    }
  };

  const launchPosApp = () => {
    if (!textContent && !rawBytes) return;
    try {
      const raw = new TextDecoder().decode(rawBytes || new Uint8Array());
      const manifest = JSON.parse(raw) as PosAppManifest;
      openApp('posapp_runner', {
        title: manifest.name || baseName(filePath),
        width: manifest.window?.width || 560,
        height: manifest.window?.height || 420,
        payload: { path: filePath, manifest },
      });
    } catch {
      notify('Invalid Package', 'Could not parse .posapp manifest.', 'error');
    }
  };

  if (!filePath) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-slate-500 text-xs p-6 text-center">
        Open any file from Files to preview images, PDFs, Office docs, archives, .posapp packages, or inspect Windows / Android / macOS / Linux binaries.
      </div>
    );
  }

  if (loading) {
    return <div className="flex items-center justify-center h-full text-xs text-slate-400">Analyzing {baseName(filePath)}...</div>;
  }

  if (error) {
    return <div className="p-6 text-xs text-rose-500">{error}</div>;
  }

  if (mode === 'image') {
    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 dark:border-white/10 text-xs">
          <span className="truncate font-medium">{baseName(filePath)}</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-white/10"><ZoomOut size={14} /></button>
            <span className="w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom((z) => Math.min(4, z + 0.25))} className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-white/10"><ZoomIn size={14} /></button>
          </div>
        </div>
        <div className="flex-1 overflow-auto flex items-center justify-center p-6 os-scroll">
          <img src={blobUrl} alt={baseName(filePath)} style={{ transform: `scale(${zoom})`, transformOrigin: 'center' }} className="max-w-full max-h-full object-contain rounded shadow-lg transition-transform" />
        </div>
      </div>
    );
  }

  if (mode === 'pdf') {
    return <iframe title={baseName(filePath)} src={blobUrl} className="w-full h-full border-0 bg-white" />;
  }

  if (mode === 'docx' || mode === 'markdown') {
    return (
      <div
        className="h-full overflow-y-auto os-scroll p-6 text-sm leading-relaxed text-slate-800 dark:text-slate-200 allow-select [&_h1]:text-xl [&_h1]:font-bold [&_h1]:mb-3 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:mt-5 [&_h2]:mb-2 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3 [&_code]:font-mono [&_code]:text-xs [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-slate-100 dark:[&_code]:bg-slate-800"
        dangerouslySetInnerHTML={{ __html: htmlOut }}
      />
    );
  }

  if (mode === 'sheet') {
    const active = sheetData[activeSheet];
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-200 dark:border-white/10 text-xs">
          {sheetData.map((s, idx) => (
            <button
              key={s.name}
              onClick={() => setActiveSheet(idx)}
              className={`px-2.5 py-1 rounded-md ${idx === activeSheet ? 'bg-red-600/15 text-red-600 dark:text-red-400 font-medium' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'}`}
            >
              {s.name}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-auto os-scroll allow-select">
          <table className="w-full text-xs border-collapse font-mono tabular-nums">
            <tbody>
              {(active?.rows || []).map((row, rIdx) => (
                <tr key={rIdx} className={rIdx === 0 ? 'bg-slate-100 dark:bg-slate-800/80 font-semibold' : 'border-b border-slate-100 dark:border-white/5'}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3 py-1.5 border-r border-slate-200/70 dark:border-white/5 whitespace-nowrap">
                      {String(cell ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'zip') {
    return (
      <div className="flex flex-col h-full">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-white/10 text-xs">
          <div className="flex items-center gap-2 font-medium">
            <FileArchive size={15} className="text-amber-500" />
            <span>{baseName(filePath)} · {zipEntries.length} entries</span>
          </div>
          <button onClick={extractArchive} className="px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-500 font-medium">
            Extract All
          </button>
        </div>
        <div className="flex-1 overflow-y-auto os-scroll p-3">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                <th className="py-1.5 px-2 font-medium">Path</th>
                <th className="py-1.5 px-2 font-medium text-right">Size</th>
              </tr>
            </thead>
            <tbody>
              {zipEntries.map((e) => (
                <tr key={e.name} className="border-b border-slate-100 dark:border-white/5 font-mono">
                  <td className="py-1.5 px-2">{e.name}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-slate-500">{e.dir ? 'DIR' : formatBytes(e.size)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'binary' && binaryInfo) {
    return (
      <div className="flex flex-col h-full bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100">
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-950/40">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {binaryInfo.platform} · .{binaryInfo.extension} · {formatBytes(binaryInfo.size)}
            </div>
            <h3 className="mt-0.5 text-base font-semibold truncate">{binaryInfo.fileName}</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{binaryInfo.note}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {INSTALLER_EXTS.includes(binaryInfo.extension) && (
              <button
                onClick={() =>
                  openApp('installer', {
                    title: `Setup — ${binaryInfo.fileName}`,
                    payload: { filePath },
                  })
                }
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-500 shrink-0"
              >
                <PackageCheck size={13} /> Install App
              </button>
            )}
            {binaryInfo.executable && (
              <button
                onClick={launchPosApp}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-500 shrink-0"
              >
                <Play size={13} /> Launch App
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 px-4 py-2 border-b border-slate-200 dark:border-white/10 text-xs">
          {(['overview', 'hex', 'strings', ...(binaryInfo.archiveEntries ? ['contents'] : [])] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setBinaryTab(tab as typeof binaryTab)}
              className={`px-3 py-1 rounded-md capitalize ${binaryTab === tab ? 'bg-red-600/15 text-red-600 dark:text-red-400 font-medium' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'}`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-auto os-scroll p-5 allow-select">
          {binaryTab === 'overview' && (
            <div className="space-y-5 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {binaryInfo.headers.map((h) => (
                  <div key={h.label} className="p-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40">
                    <div className="text-slate-500 dark:text-slate-400">{h.label}</div>
                    <div className="mt-1 font-mono font-medium">{h.value}</div>
                  </div>
                ))}
                <div className="p-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40">
                  <div className="text-slate-500 dark:text-slate-400">Magic Bytes</div>
                  <div className="mt-1 font-mono font-medium">{binaryInfo.magicHex}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{binaryInfo.magicMatch}</div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-semibold">Cryptographic Checksums</div>
                <div className="space-y-1.5 font-mono text-[11px] p-3 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40 break-all">
                  <div><span className="text-slate-500 inline-block w-16">MD5</span>{binaryInfo.md5}</div>
                  <div><span className="text-slate-500 inline-block w-16">SHA-1</span>{binaryInfo.sha1}</div>
                  <div><span className="text-slate-500 inline-block w-16">SHA-256</span>{binaryInfo.sha256}</div>
                </div>
              </div>
            </div>
          )}

          {binaryTab === 'hex' && rawBytes && (
            <pre className="font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre">
              {formatHexDump(rawBytes, 4096)}
            </pre>
          )}

          {binaryTab === 'strings' && (
            <div className="font-mono text-[11px] space-y-1 text-slate-700 dark:text-slate-300">
              {binaryInfo.strings.length === 0 ? (
                <div className="text-slate-500">No printable ASCII strings found.</div>
              ) : (
                binaryInfo.strings.map((s, idx) => (
                  <div key={idx} className="px-2 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-white/5 break-all">
                    {s}
                  </div>
                ))
              )}
            </div>
          )}

          {binaryTab === 'contents' && binaryInfo.archiveEntries && (
            <table className="w-full text-xs font-mono">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                  <th className="py-1.5">Entry</th>
                  <th className="py-1.5 text-right">Size</th>
                </tr>
              </thead>
              <tbody>
                {binaryInfo.archiveEntries.map((e) => (
                  <tr key={e.name} className="border-b border-slate-100 dark:border-white/5">
                    <td className="py-1">{e.name}</td>
                    <td className="py-1 text-right tabular-nums text-slate-500">{e.dir ? 'DIR' : formatBytes(e.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  return (
    <pre className="h-full overflow-auto os-scroll p-4 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words allow-select">
      {textContent}
    </pre>
  );
}
