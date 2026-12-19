import { hasBackendApi } from './runtimeEnv';

export interface UnpackedEntry {
  path: string;
  size: number;
  dir: boolean;
}

export interface AsarPackageInfo {
  name?: string;
  productName?: string;
  version?: string;
  description?: string;
  main?: string;
  author?: string;
  homepage?: string;
}

export interface UnpackedInstallerPayload {
  ok: boolean;
  extractorUsed: string;
  totalFiles: number;
  totalDirs: number;
  totalUnpackedBytes: number;
  framework: string;
  entries: UnpackedEntry[];
  truncatedEntries: boolean;
  asarFound: boolean;
  asarPath?: string;
  asarPackage?: AsarPackageInfo;
  detectedLaunchUrl?: string;
  detectedLocalEntry?: string;
  localWebFiles?: Array<{ relPath: string; content: string; mime: string }>;
  extractedIcons: Array<{ relPath: string; dataUrl: string }>;
  metadataFiles: Array<{ relPath: string; content: string; mime: string }>;
  notes: string[];
  error?: string;
}

const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB keeps every request well below Cloud Run ~32 MB limits

export async function unpackInstallerBytesChunked(
  bytes: Uint8Array,
  onProgress?: (pct: number, label: string) => void,
): Promise<UnpackedInstallerPayload | null> {
  const backendOnline = await hasBackendApi();
  if (!backendOnline) {
    return null;
  }

  onProgress?.(10, 'Starting safe archive unpacker…');
  const initRes = await fetch('./api/installer/upload-init', { method: 'POST' });
  const initData = await initRes.json();
  if (!initRes.ok || !initData?.ok || !initData?.sessionId) {
    throw new Error(initData?.error || 'Could not start installer extraction session.');
  }
  const sessionId: string = initData.sessionId;
  const total = bytes.byteLength;
  let offset = 0;

  while (offset < total) {
    const end = Math.min(offset + UPLOAD_CHUNK_BYTES, total);
    const chunk = bytes.subarray(offset, end);
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);

    let uploaded = false;
    let lastErr = 'Chunk upload failed.';
    for (let attempt = 0; attempt < 2 && !uploaded; attempt++) {
      try {
        const res = await fetch(`./api/installer/upload-chunk?sessionId=${encodeURIComponent(sessionId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: copy.buffer,
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j?.error || `HTTP ${res.status}`);
        }
        uploaded = true;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
    if (!uploaded) throw new Error(lastErr);

    offset = end;
    const uploadPct = 10 + Math.round((offset / total) * 55);
    onProgress?.(
      uploadPct,
      `Sending installer package (${Math.round(offset / (1024 * 1024))}/${Math.max(1, Math.round(total / (1024 * 1024)))} MB)…`,
    );
  }

  onProgress?.(72, 'Unpacking NSIS / 7-Zip payload & parsing app.asar…');
  const finishRes = await fetch('./api/installer/upload-finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  });
  const data = (await finishRes.json()) as UnpackedInstallerPayload;
  if (!finishRes.ok) {
    throw new Error(data?.error || `Unpacker returned HTTP ${finishRes.status}`);
  }
  return data;
}
