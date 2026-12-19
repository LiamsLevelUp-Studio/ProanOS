import { hasBackendApi } from './runtimeEnv';

const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks stay well under cloud proxy response limits
const MAX_DOWNLOAD_BYTES = 250 * 1024 * 1024;

export interface ChunkedDownloadResult {
  bytes: Uint8Array;
  fileName: string;
  contentType: string;
}

async function readStreamWithProgress(
  res: Response,
  fileName: string,
  onProgress?: (info: { received: number; totalSize?: number; fileName: string }) => void,
): Promise<Uint8Array> {
  const contentLen = Number(res.headers.get('content-length') || 0);
  const totalSize = Number.isFinite(contentLen) && contentLen > 0 ? contentLen : undefined;
  if (totalSize && totalSize > MAX_DOWNLOAD_BYTES) {
    throw new Error(`File (${(totalSize / (1024 * 1024)).toFixed(1)} MB) exceeds the 250 MB download limit.`);
  }

  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastTick = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      if (received > MAX_DOWNLOAD_BYTES) {
        throw new Error('File exceeds the 250 MB download limit.');
      }
      const now = Date.now();
      if (now - lastTick > 150) {
        lastTick = now;
        onProgress?.({ received, totalSize, fileName });
      }
    }
    const bytes = new Uint8Array(received);
    let pos = 0;
    for (const ch of chunks) {
      bytes.set(ch, pos);
      pos += ch.byteLength;
    }
    return bytes;
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function downloadFileChunked(
  rawUrl: string,
  preferredName?: string,
  onProgress?: (info: { received: number; totalSize?: number; fileName: string }) => void,
): Promise<ChunkedDownloadResult> {
  const targetUrl = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;

  const backendOnline = await hasBackendApi();
  if (!backendOnline) {
    const fallbackName = (
      preferredName?.trim() ||
      (() => {
        try {
          return new URL(targetUrl).pathname.split('/').filter(Boolean).pop() || 'download';
        } catch {
          return 'download';
        }
      })()
    )
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .slice(0, 120) || 'download';

    let res: Response;
    try {
      res = await fetch(targetUrl);
    } catch {
      throw new Error(
        'Direct download was blocked by this remote server (CORS) because ProanOS is running on static hosting without a proxy backend.',
      );
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const bytes = await readStreamWithProgress(res, fallbackName, onProgress);
    return {
      bytes,
      fileName: fallbackName,
      contentType: res.headers.get('content-type') || 'application/octet-stream',
    };
  }

  // Step 1: Probe metadata & byte-range support
  const metaRes = await fetch('./api/download-meta', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: targetUrl }),
  });

  if (metaRes.ok) {
    const meta = (await metaRes.json()) as {
      finalUrl: string;
      fileName: string;
      contentType: string;
      totalSize: number | null;
      supportsRange: boolean;
    };
    const fileName = (preferredName?.trim() || meta.fileName || 'download')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .slice(0, 120) || 'download';

    if (meta.totalSize && meta.totalSize > MAX_DOWNLOAD_BYTES) {
      throw new Error(`File (${(meta.totalSize / (1024 * 1024)).toFixed(1)} MB) exceeds the 250 MB download limit.`);
    }

    // Use 4 MB ranged chunks for large Range-capable files (fixes Cloud Run ~32 MB HTTP 500)
    if (meta.supportsRange && meta.totalSize && meta.totalSize > CHUNK_SIZE) {
      const total = meta.totalSize;
      const result = new Uint8Array(total);
      let offset = 0;
      const fetchUrl = meta.finalUrl || targetUrl;

      while (offset < total) {
        const end = Math.min(total - 1, offset + CHUNK_SIZE - 1);
        let chunkBuf: Uint8Array | null = null;
        let lastErr: Error | null = null;

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const cRes = await fetch('./api/download-chunk', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: fetchUrl, start: offset, end }),
            });
            if (!cRes.ok) {
              let msg = `HTTP ${cRes.status}`;
              try {
                const j = await cRes.json();
                if (j?.error) msg = j.error;
              } catch {
                // ignore
              }
              throw new Error(msg);
            }
            chunkBuf = new Uint8Array(await cRes.arrayBuffer());
            break;
          } catch (err) {
            lastErr = err instanceof Error ? err : new Error('Chunk download failed');
          }
        }

        if (!chunkBuf) throw lastErr || new Error('Chunk download failed');
        result.set(chunkBuf.subarray(0, Math.min(chunkBuf.byteLength, total - offset)), offset);
        offset += chunkBuf.byteLength;
        onProgress?.({ received: Math.min(offset, total), totalSize: total, fileName });
        if (chunkBuf.byteLength === 0) break;
      }

      return {
        bytes: result,
        fileName,
        contentType: meta.contentType || 'application/octet-stream',
      };
    }
  } else if (metaRes.status === 413 || metaRes.status === 404 || metaRes.status === 403) {
    let msg = `HTTP ${metaRes.status}`;
    try {
      const j = await metaRes.json();
      if (j?.error) msg = j.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  // Fallback: single streamed response for small files or servers without Range support
  const res = await fetch('./api/download-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: targetUrl }),
  });
  if (!res.ok) {
    let errText = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      if (j?.error) errText = j.error;
    } catch {
      // ignore
    }
    throw new Error(errText);
  }
  const contentType = res.headers.get('content-type') || 'application/octet-stream';
  const headerName = res.headers.get('x-proan-filename');
  const fileName = (
    preferredName?.trim() ||
    (headerName ? decodeURIComponent(headerName) : 'download')
  ).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || 'download';
  const contentLen = Number(res.headers.get('content-length') || 0);
  const totalSize = Number.isFinite(contentLen) && contentLen > 0 ? contentLen : undefined;

  let bytes: Uint8Array;
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    let lastTick = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      const now = Date.now();
      if (now - lastTick > 150) {
        lastTick = now;
        onProgress?.({ received, totalSize, fileName });
      }
    }
    bytes = new Uint8Array(received);
    let pos = 0;
    for (const ch of chunks) {
      bytes.set(ch, pos);
      pos += ch.byteLength;
    }
  } else {
    bytes = new Uint8Array(await res.arrayBuffer());
  }

  return { bytes, fileName, contentType };
}
