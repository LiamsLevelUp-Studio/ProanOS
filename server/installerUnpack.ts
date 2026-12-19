import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { path7z } from '7zip-bin-full';

const execFileAsync = promisify(execFile);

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

export interface EmbeddedTextFile {
  relPath: string;
  content: string;
  mime: string;
}

export interface EmbeddedIconFile {
  relPath: string;
  dataUrl: string;
}

export interface UnpackedInstallerResult {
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
  localWebFiles?: EmbeddedTextFile[];
  extractedIcons: EmbeddedIconFile[];
  metadataFiles: EmbeddedTextFile[];
  notes: string[];
}

interface AsarHeaderNode {
  files?: Record<string, AsarHeaderNode>;
  size?: number;
  offset?: string;
  unpacked?: boolean;
}

function safeRelPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function isUrlSafeAppLaunch(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0') return false;
    // Skip obvious non-app URLs (docs, trackers, github issues, schemas, electron, w3)
    if (
      /\.(png|jpg|jpeg|svg|gif|ico|json|xml|exe|msi|zip|7z|dmg|yml|yaml|txt|md)$/i.test(u.pathname) ||
      /(w3\.org|schemas\.|github\.com|googleapis\.com|gstatic\.com|electronjs\.org|npmjs\.|mozilla\.org|microsoft\.com|sentry\.io|cloudflare\.com)/i.test(
        h,
      )
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function parseAsar(asarFilePath: string): {
  header: AsarHeaderNode | null;
  baseOffset: number;
  fd: number;
} | null {
  try {
    const fd = fs.openSync(asarFilePath, 'r');
    const pre = Buffer.alloc(16);
    const read = fs.readSync(fd, pre, 0, 16, 0);
    if (read < 16) {
      fs.closeSync(fd);
      return null;
    }
    // Chromium Pickle framing for ASAR:
    // [0..3] = 4 (size pickle payload len)
    // [4..7] = headerPickleSize (total size of second pickle)
    // [8..11] = headerPicklePayloadSize
    // [12..15] = jsonStringLen
    const headerPickleSize = pre.readUInt32LE(4);
    const jsonLen = pre.readUInt32LE(12);
    if (jsonLen === 0 || jsonLen > 32 * 1024 * 1024 || headerPickleSize < jsonLen + 8) {
      fs.closeSync(fd);
      return null;
    }
    const jsonBuf = Buffer.alloc(jsonLen);
    fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
    const header = JSON.parse(jsonBuf.toString('utf-8')) as AsarHeaderNode;
    const baseOffset = 8 + headerPickleSize;
    return { header, baseOffset, fd };
  } catch {
    return null;
  }
}

function listAsarFiles(
  node: AsarHeaderNode,
  prefix = '',
  out: Array<{ path: string; size: number; offset: number; unpacked?: boolean }> = [],
) {
  if (!node.files) return out;
  for (const [name, child] of Object.entries(node.files)) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (child.files) {
      listAsarFiles(child, rel, out);
    } else if (typeof child.size === 'number') {
      const off = child.offset ? Number(child.offset) : -1;
      out.push({ path: rel, size: child.size, offset: off, unpacked: child.unpacked });
    }
  }
  return out;
}

function readAsarFile(
  fd: number,
  baseOffset: number,
  entry: { size: number; offset: number; unpacked?: boolean },
  maxBytes = 2 * 1024 * 1024,
): Buffer | null {
  if (entry.unpacked || entry.offset < 0 || entry.size < 0 || entry.size > maxBytes) return null;
  try {
    const buf = Buffer.alloc(entry.size);
    fs.readSync(fd, buf, 0, entry.size, baseOffset + entry.offset);
    return buf;
  } catch {
    return null;
  }
}

function extractLoadUrlsFromJs(code: string): string[] {
  const candidates: string[] = [];
  // Direct loadURL("https://...") / loadURL(`https://...`) / loadURL(CONST)
  const patterns = [
    /\.loadURL\s*\(\s*['"`](https?:\/\/[^'"`\s${)]+)['"`]/g,
    /(?:const|let|var)\s+(?:APP_URL|WEB_URL|TARGET_URL|SITE_URL|BASE_URL|START_URL|MAIN_URL|HOME_URL|HOST_URL|URL|prodUrl|appUrl|webUrl|siteUrl|targetUrl|startUrl|mainUrl)\s*=\s*['"`](https?:\/\/[^'"`\s${)]+)['"`]/gi,
    /['"`](https?:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^'"`\s${)]*)?)['"`]/gi,
  ];

  // Prioritize explicit loadURL matches first
  let m: RegExpExecArray | null;
  const loadRe = patterns[0];
  while ((m = loadRe.exec(code)) !== null) {
    if (isUrlSafeAppLaunch(m[1])) candidates.push(m[1]);
  }
  if (candidates.length > 0) return Array.from(new Set(candidates));

  const constRe = patterns[1];
  while ((m = constRe.exec(code)) !== null) {
    if (isUrlSafeAppLaunch(m[1])) candidates.push(m[1]);
  }
  if (candidates.length > 0) return Array.from(new Set(candidates));

  // Last resort: check URLs near "loadURL" context
  const idx = code.indexOf('loadURL');
  if (idx >= 0) {
    const windowText = code.slice(Math.max(0, idx - 600), idx + 400);
    const anyRe = patterns[2];
    while ((m = anyRe.exec(windowText)) !== null) {
      if (isUrlSafeAppLaunch(m[1])) candidates.push(m[1]);
    }
  }

  return Array.from(new Set(candidates));
}

function walkDiskTree(
  rootDir: string,
  rel = '',
  out: {
    entries: UnpackedEntry[];
    totalFiles: number;
    totalDirs: number;
    totalBytes: number;
    absFiles: Array<{ rel: string; abs: string; size: number }>;
  } = { entries: [], totalFiles: 0, totalDirs: 0, totalBytes: 0, absFiles: [] },
) {
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const d of dirents) {
    const abs = path.join(rootDir, d.name);
    const nextRel = rel ? `${rel}/${d.name}` : d.name;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(abs);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;

    if (stat.isDirectory()) {
      out.totalDirs++;
      if (out.entries.length < 600) {
        out.entries.push({ path: safeRelPath(nextRel), size: 0, dir: true });
      }
      walkDiskTree(abs, nextRel, out);
    } else if (stat.isFile()) {
      out.totalFiles++;
      out.totalBytes += stat.size;
      if (out.entries.length < 600) {
        out.entries.push({ path: safeRelPath(nextRel), size: stat.size, dir: false });
      }
      out.absFiles.push({ rel: safeRelPath(nextRel), abs, size: stat.size });
    }
  }
  return out;
}

async function run7zExtract(archivePath: string, outDir: string): Promise<boolean> {
  try {
    fs.mkdirSync(outDir, { recursive: true });
    await execFileAsync(path7z, ['x', '-y', `-o${outDir}`, archivePath], {
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return true;
  } catch {
    // 7zz exits non-zero on minor warnings sometimes; still inspect outDir
    try {
      return fs.readdirSync(outDir).length > 0;
    } catch {
      return false;
    }
  }
}

export async function unpackInstallerFile(installerPath: string): Promise<UnpackedInstallerResult> {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'proanos-unpack-'));
  const stage1 = path.join(tmpBase, 'stage1');
  const stage2 = path.join(tmpBase, 'stage2');
  const notes: string[] = [];

  try {
    const ok1 = await run7zExtract(installerPath, stage1);
    if (!ok1) {
      return {
        ok: false,
        extractorUsed: '7-Zip 26.06',
        totalFiles: 0,
        totalDirs: 0,
        totalUnpackedBytes: 0,
        framework: 'Unknown',
        entries: [],
        truncatedEntries: false,
        asarFound: false,
        extractedIcons: [],
        metadataFiles: [],
        notes: ['Archive extractor could not unpack this installer format.'],
      };
    }

    const walk1 = walkDiskTree(stage1);
    let activeRoot = stage1;
    let activeWalk = walk1;

    // Look for nested Electron/NSIS/Squirrel payload archive (e.g. $PLUGINSDIR/app-64.7z, app-32.7z, *-full.nupkg, or large .7z/.zip)
    const nestedArchive = walk1.absFiles
      .filter((f) => {
        const isApp7z = /(?:^|\/)app[-_a-z0-9]*\.7z$/i.test(f.rel);
        const isNupkg = /-full\.nupkg$/i.test(f.rel) || /\.nupkg$/i.test(f.rel);
        if (isApp7z && f.size > 128) return true;
        if (isNupkg && f.size > 1024) return true;
        return /\.(7z|zip|tar\.gz|tgz)$/i.test(f.rel) && f.size > 256 * 1024;
      })
      .sort((a, b) => {
        const aScore = /(?:^|\/)app[-_a-z0-9]*\.7z$/i.test(a.rel) ? 3 : /-full\.nupkg$/i.test(a.rel) ? 2 : /\.nupkg$/i.test(a.rel) ? 1 : 0;
        const bScore = /(?:^|\/)app[-_a-z0-9]*\.7z$/i.test(b.rel) ? 3 : /-full\.nupkg$/i.test(b.rel) ? 2 : /\.nupkg$/i.test(b.rel) ? 1 : 0;
        if (aScore !== bScore) return bScore - aScore;
        return b.size - a.size;
      })[0];

    if (nestedArchive) {
      notes.push(`Unpacked nested payload archive: ${nestedArchive.rel}`);
      const ok2 = await run7zExtract(nestedArchive.abs, stage2);
      if (ok2) {
        const walk2 = walkDiskTree(stage2);
        if (walk2.totalFiles > 0) {
          activeRoot = stage2;
          activeWalk = walk2;
        }
      }
    }

    // Detect framework from real extracted files
    const namesLower = activeWalk.absFiles.map((f) => f.rel.toLowerCase());
    const hasAsar = namesLower.some((n) => n.endsWith('resources/app.asar') || n === 'app.asar');
    const hasElectron =
      hasAsar ||
      namesLower.some(
        (n) =>
          n.endsWith('electron.exe') ||
          n.endsWith('chrome_100_percent.pak') ||
          n.endsWith('libegl.dll') ||
          n.endsWith('resources.pak'),
      );
    const hasNwjs = namesLower.some((n) => n.endsWith('nw.dll') || n.endsWith('nw.exe'));
    const hasDotnet = namesLower.some((n) => n.endsWith('.runtimeconfig.json') || n.endsWith('mscorlib.dll'));
    const hasUnpackedAppDir = namesLower.some((n) => n.includes('resources/app/package.json'));

    let framework = 'Native Windows Application';
    if (hasElectron) framework = 'Electron (Chromium + Node.js)';
    else if (hasNwjs) framework = 'NW.js (Chromium + Node.js)';
    else if (hasDotnet) framework = '.NET Desktop Application';

    const metadataFiles: EmbeddedTextFile[] = [];
    const extractedIcons: EmbeddedIconFile[] = [];
    let asarFound = false;
    let asarPath: string | undefined;
    let asarPackage: AsarPackageInfo | undefined;
    let detectedLaunchUrl: string | undefined;
    let detectedLocalEntry: string | undefined;
    const localWebFiles: EmbeddedTextFile[] = [];

    // Inspect real Electron app.asar if present!
    const asarFile = activeWalk.absFiles.find((f) =>
      /(?:^|\/)resources\/app\.asar$|^app\.asar$/i.test(f.rel),
    );
    if (asarFile) {
      asarFound = true;
      asarPath = asarFile.rel;
      const parsed = parseAsar(asarFile.abs);
      if (parsed?.header) {
        try {
          const allAsar = listAsarFiles(parsed.header);
          notes.push(`Parsed Electron app.asar (${allAsar.length} files inside)`);

          // Read package.json
          const pkgEntry = allAsar.find((e) => e.path === 'package.json');
          if (pkgEntry) {
            const buf = readAsarFile(parsed.fd, parsed.baseOffset, pkgEntry, 512 * 1024);
            if (buf) {
              const raw = buf.toString('utf-8');
              metadataFiles.push({
                relPath: 'resources/app/package.json',
                content: raw.slice(0, 64 * 1024),
                mime: 'application/json',
              });
              try {
                const json = JSON.parse(raw) as Record<string, unknown>;
                asarPackage = {
                  name: typeof json.name === 'string' ? json.name : undefined,
                  productName: typeof json.productName === 'string' ? json.productName : undefined,
                  version: typeof json.version === 'string' ? json.version : undefined,
                  description: typeof json.description === 'string' ? json.description : undefined,
                  main: typeof json.main === 'string' ? json.main : undefined,
                  author:
                    typeof json.author === 'string'
                      ? json.author
                      : typeof (json.author as { name?: string })?.name === 'string'
                        ? (json.author as { name: string }).name
                        : undefined,
                  homepage: typeof json.homepage === 'string' ? json.homepage : undefined,
                };
              } catch {
                // malformed JSON
              }
            }
          }

          // Inspect main entry & JS files inside app.asar to locate real loadURL / loadFile
          const mainHint = (asarPackage?.main || '').replace(/^\.\//, '');
          const jsCandidates = allAsar
            .filter(
              (e) =>
                /\.(m?js|cjs)$/i.test(e.path) &&
                !e.path.startsWith('node_modules/') &&
                e.size > 0 &&
                e.size <= 2 * 1024 * 1024,
            )
            .sort((a, b) => {
              const aMain = a.path === mainHint || /(^|\/)(main|index|background)\.(m?js|cjs)$/i.test(a.path) ? 1 : 0;
              const bMain = b.path === mainHint || /(^|\/)(main|index|background)\.(m?js|cjs)$/i.test(b.path) ? 1 : 0;
              return bMain - aMain;
            })
            .slice(0, 20);

          for (const je of jsCandidates) {
            const buf = readAsarFile(parsed.fd, parsed.baseOffset, je, 2 * 1024 * 1024);
            if (!buf) continue;
            const code = buf.toString('utf-8');
            const urls = extractLoadUrlsFromJs(code);
            if (urls.length > 0 && !detectedLaunchUrl) {
              detectedLaunchUrl = urls[0];
              notes.push(`Found app entry URL inside app.asar (${je.path}): ${detectedLaunchUrl}`);
            }
            const fileMatch = code.match(/\.loadFile\s*\([^)]*?['"`]([^'"`]+\.html)['"`]/i);
            if (fileMatch && !detectedLocalEntry) {
              detectedLocalEntry = fileMatch[1].replace(/^\.\//, '');
            }
          }

          // Fallback to homepage if package.json explicitly defines a real web app homepage and no loadURL was found
          if (!detectedLaunchUrl && asarPackage?.homepage && isUrlSafeAppLaunch(asarPackage.homepage)) {
            detectedLaunchUrl = asarPackage.homepage;
          }

          // Check for bundled HTML/CSS/JS inside app.asar
          const htmlEntry = allAsar.find(
            (e) =>
              (detectedLocalEntry && e.path.endsWith(detectedLocalEntry)) ||
              /^(dist\/|build\/|out\/|renderer\/|src\/|public\/)?index\.html$/i.test(e.path),
          );
          if (htmlEntry) {
            detectedLocalEntry = htmlEntry.path;
            const baseDir = htmlEntry.path.includes('/')
              ? htmlEntry.path.slice(0, htmlEntry.path.lastIndexOf('/'))
              : '';
            let totalLocalBytes = 0;
            const webEntries = allAsar
              .filter(
                (e) =>
                  (!baseDir || e.path.startsWith(`${baseDir}/`)) &&
                  !e.path.startsWith('node_modules/') &&
                  /\.(html|htm|css|js|mjs|json|svg)$/i.test(e.path) &&
                  e.size <= 1.5 * 1024 * 1024,
              )
              .slice(0, 20);
            for (const we of webEntries) {
              if (totalLocalBytes + we.size > 3 * 1024 * 1024) break;
              const buf = readAsarFile(parsed.fd, parsed.baseOffset, we, 1.5 * 1024 * 1024);
              if (!buf) continue;
              totalLocalBytes += buf.length;
              const ext = path.extname(we.path).toLowerCase();
              const mime =
                ext === '.html' || ext === '.htm'
                  ? 'text/html'
                  : ext === '.css'
                    ? 'text/css'
                    : ext === '.json'
                      ? 'application/json'
                      : ext === '.svg'
                        ? 'image/svg+xml'
                        : 'application/javascript';
              localWebFiles.push({
                relPath: we.path,
                content: buf.toString('utf-8'),
                mime,
              });
            }
          }

          // Also pull real PNG/ICO icons from inside app.asar!
          const asarIcons = allAsar
            .filter(
              (e) =>
                !e.path.startsWith('node_modules/') &&
                /(icon|logo|app).*\.(png|ico|svg)$/i.test(e.path) &&
                e.size > 0 &&
                e.size <= 512 * 1024,
            )
            .sort((a, b) => b.size - a.size)
            .slice(0, 4);
          for (const ic of asarIcons) {
            const buf = readAsarFile(parsed.fd, parsed.baseOffset, ic, 512 * 1024);
            if (!buf) continue;
            const ext = path.extname(ic.path).toLowerCase();
            const mime =
              ext === '.png' ? 'image/png' : ext === '.svg' ? 'image/svg+xml' : 'image/x-icon';
            extractedIcons.push({
              relPath: `app.asar/${ic.path}`,
              dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
            });
          }

          // Append top app.asar entries to preview list
          for (const ae of allAsar.slice(0, 120)) {
            if (activeWalk.entries.length < 600) {
              activeWalk.entries.push({
                path: `resources/app.asar/${ae.path}`,
                size: ae.size,
                dir: false,
              });
            }
          }
        } finally {
          fs.closeSync(parsed.fd);
        }
      }
    } else if (hasUnpackedAppDir) {
      const pkgDisk = activeWalk.absFiles.find((f) => f.rel.toLowerCase().endsWith('resources/app/package.json'));
      if (pkgDisk && pkgDisk.size < 512 * 1024) {
        try {
          const raw = fs.readFileSync(pkgDisk.abs, 'utf-8');
          metadataFiles.push({ relPath: pkgDisk.rel, content: raw, mime: 'application/json' });
          asarPackage = JSON.parse(raw) as AsarPackageInfo;
        } catch {
          // ignore
        }
      }
      const jsDisk = activeWalk.absFiles
        .filter(
          (f) =>
            /resources\/app\/(?!node_modules\/).*\.(m?js|cjs)$/i.test(f.rel) &&
            f.size > 0 &&
            f.size <= 2 * 1024 * 1024,
        )
        .slice(0, 16);
      for (const jd of jsDisk) {
        try {
          const code = fs.readFileSync(jd.abs, 'utf-8');
          const urls = extractLoadUrlsFromJs(code);
          if (urls.length > 0 && !detectedLaunchUrl) {
            detectedLaunchUrl = urls[0];
            notes.push(`Found app entry URL inside ${jd.rel}: ${detectedLaunchUrl}`);
          }
        } catch {
          // ignore
        }
      }
      if (!detectedLaunchUrl && asarPackage?.homepage && isUrlSafeAppLaunch(asarPackage.homepage)) {
        detectedLaunchUrl = asarPackage.homepage;
      }
    }

    // Also pull any loose icon/image files from the unpacked folder root/resources
    const looseIcons = activeWalk.absFiles
      .filter(
        (f) =>
          /(icon|logo|app).*\.(png|ico)$/i.test(f.rel) &&
          !f.rel.toLowerCase().includes('locales/') &&
          f.size > 0 &&
          f.size <= 512 * 1024,
      )
      .slice(0, 4);
    for (const ic of looseIcons) {
      try {
        const buf = fs.readFileSync(ic.abs);
        const ext = path.extname(ic.rel).toLowerCase();
        extractedIcons.push({
          relPath: ic.rel,
          dataUrl: `data:${ext === '.png' ? 'image/png' : 'image/x-icon'};base64,${buf.toString('base64')}`,
        });
      } catch {
        // skip
      }
    }

    // Include small LICENSE/README/info text files
    const textInfos = activeWalk.absFiles
      .filter(
        (f) =>
          /(^|\/)(license(\.txt)?|readme(\.md|\.txt)?|version|package\.json)$/i.test(f.rel) &&
          f.size > 0 &&
          f.size <= 64 * 1024,
      )
      .slice(0, 4);
    for (const tf of textInfos) {
      try {
        metadataFiles.push({
          relPath: tf.rel,
          content: fs.readFileSync(tf.abs, 'utf-8'),
          mime: tf.rel.endsWith('.json') ? 'application/json' : 'text/plain',
        });
      } catch {
        // skip
      }
    }

    // Suppress unused variable warning for activeRoot
    void activeRoot;

    return {
      ok: true,
      extractorUsed: '7-Zip 26.06 (NSIS/7z/PE/MSI)',
      totalFiles: activeWalk.totalFiles,
      totalDirs: activeWalk.totalDirs,
      totalUnpackedBytes: activeWalk.totalBytes,
      framework,
      entries: activeWalk.entries,
      truncatedEntries: activeWalk.totalFiles + activeWalk.totalDirs > activeWalk.entries.length,
      asarFound,
      asarPath,
      asarPackage,
      detectedLaunchUrl,
      detectedLocalEntry,
      localWebFiles: localWebFiles.length > 0 ? localWebFiles : undefined,
      extractedIcons,
      metadataFiles,
      notes,
    };
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}
