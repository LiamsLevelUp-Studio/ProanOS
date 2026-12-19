import { openDB, type IDBPDatabase } from 'idb';
import JSZip from 'jszip';
import type { AppId, GitRepoState, OsSettings, OsUser, VfsNode } from './types';
import { DEFAULT_SETTINGS } from './constants';

const DB_NAME = 'proanos-db-v1';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

export function getOsDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('vfs')) {
          const store = db.createObjectStore('vfs', { keyPath: 'path' });
          store.createIndex('parent', 'parent', { unique: false });
        }
        if (!db.objectStoreNames.contains('users')) {
          db.createObjectStore('users', { keyPath: 'username' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('git')) {
          db.createObjectStore('git', { keyPath: 'rootPath' });
        }
      },
    });
  }
  return dbPromise;
}

// ---------------- Path Utilities (POSIX + Windows Drive Mapping) ----------------
export function normalizePath(input: string, cwd = '/home/user'): string {
  if (!input) return cwd;
  let p = input.trim();

  // Convert Windows drive paths (e.g. C:\Users\user\Desktop -> /home/user/Desktop)
  if (/^[a-zA-Z]:[\\/]/.test(p) || /^[a-zA-Z]:$/.test(p)) {
    p = p.slice(2).replace(/\\/g, '/');
    if (p.toLowerCase().startsWith('/users/user')) {
      p = '/home/user' + p.slice('/users/user'.length);
    } else if (p.toLowerCase().startsWith('/windows')) {
      p = '/etc' + p.slice('/windows'.length);
    } else if (p.toLowerCase().startsWith('/program files')) {
      p = '/usr' + p.slice('/program files'.length);
    } else if (p.toLowerCase().startsWith('/temp')) {
      p = '/tmp' + p.slice('/temp'.length);
    } else if (!p.startsWith('/')) {
      p = '/' + p;
    }
  } else {
    p = p.replace(/\\/g, '/');
  }

  if (p === '~') p = '/home/user';
  else if (p.startsWith('~/')) p = '/home/user/' + p.slice(2);

  if (!p.startsWith('/')) {
    p = (cwd === '/' ? '' : cwd) + '/' + p;
  }

  const parts = p.split('/').filter(Boolean);
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return '/' + stack.join('/');
}

export function toWindowsPath(posixPath: string): string {
  if (posixPath === '/') return 'C:\\';
  if (posixPath === '/home/user') return 'C:\\Users\\user';
  if (posixPath.startsWith('/home/user/')) {
    return 'C:\\Users\\user\\' + posixPath.slice('/home/user/'.length).replace(/\//g, '\\');
  }
  if (posixPath.startsWith('/etc')) return 'C:\\Windows' + posixPath.slice(4).replace(/\//g, '\\');
  if (posixPath.startsWith('/usr')) return 'C:\\Program Files' + posixPath.slice(4).replace(/\//g, '\\');
  if (posixPath.startsWith('/tmp')) return 'C:\\Temp' + posixPath.slice(4).replace(/\//g, '\\');
  return 'C:' + posixPath.replace(/\//g, '\\');
}

export function parentPath(p: string): string {
  const norm = normalizePath(p, '/');
  if (norm === '/') return '/';
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '/' : norm.slice(0, idx);
}

export function baseName(p: string): string {
  const norm = normalizePath(p, '/');
  if (norm === '/') return '/';
  return norm.slice(norm.lastIndexOf('/') + 1);
}

// ---------------- Sample Binary Generators ----------------
function makeSamplePeBytes(): Uint8Array {
  const buf = new Uint8Array(512);
  // MZ header
  buf[0] = 0x4d;
  buf[1] = 0x5a;
  // PE header offset at 0x3C = 0x80
  buf[0x3c] = 0x80;
  // PE\0\0 signature at 0x80
  buf[0x80] = 0x50;
  buf[0x81] = 0x45;
  // Machine AMD64 (0x8664)
  buf[0x84] = 0x64;
  buf[0x85] = 0x86;
  // 3 sections
  buf[0x86] = 0x03;
  const text = new TextEncoder().encode(
    'This program is a sample Windows PE32+ inspection fixture for ProanOS. .text .rdata .data kernel32.dll ExitProcess GetStdHandle Hello from Windows PE!',
  );
  buf.set(text, 0x100);
  return buf;
}

function makeSampleElfBytes(): Uint8Array {
  const buf = new Uint8Array(512);
  // ELF magic
  buf.set([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00], 0);
  // e_type = ET_EXEC (2), e_machine = EM_X86_64 (62)
  buf[16] = 0x02;
  buf[18] = 0x3e;
  const text = new TextEncoder().encode(
    'ProanOS Sample Linux ELF64 Binary\0/lib64/ld-linux-x86-64.so.2\0libc.so.6\0printf\0Hello from Linux AppImage/ELF!\0',
  );
  buf.set(text, 0x80);
  return buf;
}

function makeSampleMachOBytes(): Uint8Array {
  const buf = new Uint8Array(512);
  // Mach-O 64-bit little-endian magic 0xFEEDFACF -> CF FA ED FE
  buf.set([0xcf, 0xfa, 0xed, 0xfe], 0);
  // ARM64 CPU type 0x0100000C
  buf.set([0x0c, 0x00, 0x00, 0x01], 4);
  const text = new TextEncoder().encode(
    '__TEXT\0__text\0__DATA\0/usr/lib/libSystem.B.dylib\0ProanOS macOS Mach-O ARM64 sample bundle\0',
  );
  buf.set(text, 0x40);
  return buf;
}

async function makeSampleApkBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('AndroidManifest.xml', '<?xml version="1.0"?><manifest package="com.proanos.sample" versionName="1.0.0"><application label="Sample App"/></manifest>');
  zip.file('META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\nCreated-By: ProanOS Sample Packager\n');
  zip.file('classes.dex', new Uint8Array([0x64, 0x65, 0x78, 0x0a, 0x30, 0x33, 0x35, 0x00, 0x50, 0x72, 0x6f, 0x61, 0x6e, 0x4f, 0x53]));
  zip.file('res/layout/activity_main.xml', '<LinearLayout><TextView text="Hello Android from ProanOS Inspector!"/></LinearLayout>');
  return zip.generateAsync({ type: 'uint8array' });
}

function makeSampleDebBytes(): Uint8Array {
  const text =
    '!<arch>\ndebian-binary   0           0     0     644     4         `\n2.0\ncontrol.tar.gz  0           0     0     644     48        `\nPackage: proanos-demo\nVersion: 1.0\nArch: amd64\n';
  return new TextEncoder().encode(text);
}

function makeSampleWavBytes(): Uint8Array {
  // Generate a pleasant 2-second C major chord WAV tone in memory
  const sampleRate = 22050;
  const duration = 2;
  const numSamples = sampleRate * duration;
  const buf = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  const freqs = [261.63, 329.63, 392.0];
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t * 8) * Math.exp(-t * 1.4);
    let sample = 0;
    for (const f of freqs) sample += Math.sin(2 * Math.PI * f * t) / freqs.length;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample * env * 0.6)) * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

// ---------------- VFS Operations ----------------
function makeDirNode(path: string, owner = 'user'): VfsNode {
  const now = Date.now();
  return {
    path,
    name: baseName(path),
    parent: parentPath(path),
    type: 'dir',
    size: 0,
    mime: 'inode/directory',
    permissions: 'drwxr-xr-x',
    owner,
    group: owner,
    createdAt: now,
    updatedAt: now,
  };
}

function makeFileNode(
  path: string,
  content: string | Uint8Array,
  mime: string,
  owner = 'user',
  permissions = '-rw-r--r--',
): VfsNode {
  const now = Date.now();
  const isBinary = content instanceof Uint8Array;
  const size = isBinary ? content.byteLength : new TextEncoder().encode(content).byteLength;
  return {
    path,
    name: baseName(path),
    parent: parentPath(path),
    type: 'file',
    size,
    mime,
    content,
    isBinary,
    permissions,
    owner,
    group: owner,
    createdAt: now,
    updatedAt: now,
  };
}

export async function seedDefaultVfs(): Promise<void> {
  const db = await getOsDb();
  const root = await db.get('vfs', '/');
  if (root) return;

  const dirs = [
    '/',
    '/home',
    '/home/user',
    '/home/user/Desktop',
    '/home/user/Documents',
    '/home/user/Projects',
    '/home/user/Downloads',
    '/home/user/Pictures',
    '/home/user/Music',
    '/home/user/Samples',
    '/home/user/Apps',
    '/etc',
    '/bin',
    '/usr',
    '/usr/share',
    '/tmp',
    '/dev',
    '/trash',
  ];

  const sampleApk = await makeSampleApkBytes();
  const demoZip = new JSZip();
  demoZip.file('README.txt', 'This ZIP archive lives inside the ProanOS IndexedDB file system.\nYou can browse and extract it right from Files or Terminal!\n');
  demoZip.file('notes/checklist.md', '- [x] Boot ProanOS\n- [x] Explore Terminal\n- [x] Extract this archive\n');
  const demoZipBytes = await demoZip.generateAsync({ type: 'uint8array' });

  const samplePosApp = JSON.stringify(
    {
      format: 'proanos-app-v1',
      id: 'com.proanos.pomodoro',
      name: 'Focus Timer',
      version: '1.0.0',
      author: 'ProanOS',
      description: 'A native ProanOS .posapp sandboxed focus timer.',
      permissions: ['window'],
      window: { width: 420, height: 340 },
      entryHtml: `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0f172a;color:#f8fafc;font-family:system-ui,sans-serif}
.time{font-size:56px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-0.02em;margin:12px 0 20px}
.row{display:flex;gap:10px}
button{padding:10px 20px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:#1e293b;color:#f8fafc;cursor:pointer;font-weight:600}
button.primary{background:#2563eb;border-color:#3b82f6}
p{margin:0;color:#94a3b8;font-size:13px}
</style></head><body>
<p>Native .posapp Package · Focus Timer</p>
<div class="time" id="t">25:00</div>
<div class="row">
<button class="primary" id="start">Start</button>
<button id="reset">Reset</button>
</div>
<script>
let secs=25*60,timer=null;
const el=document.getElementById('t'),btn=document.getElementById('start');
function render(){const m=String(Math.floor(secs/60)).padStart(2,'0'),s=String(secs%60).padStart(2,'0');el.textContent=m+':'+s;}
btn.onclick=()=>{if(timer){clearInterval(timer);timer=null;btn.textContent='Start';}else{timer=setInterval(()=>{if(secs>0){secs--;render();}},1000);btn.textContent='Pause';}};
document.getElementById('reset').onclick=()=>{clearInterval(timer);timer=null;secs=25*60;btn.textContent='Start';render();};
</script></body></html>`,
    },
    null,
    2,
  );

  const files: VfsNode[] = [
    makeFileNode('/etc/os-release', 'NAME="ProanOS"\nVERSION="1.0 LTS"\nID=proanos\nHOME_URL="https://proanos.local"\n', 'text/plain', 'root'),
    makeFileNode('/etc/hostname', 'proanos-workstation\n', 'text/plain', 'root'),
    makeFileNode('/etc/hosts', '127.0.0.1\tlocalhost\n10.0.0.5\tlab-gateway.local\n10.0.0.12\tweb-sandbox.local\n10.0.0.21\tdb-practice.local\n', 'text/plain', 'root'),
    makeFileNode('/bin/README', 'Built-in shell utilities live inside the ProanOS terminal kernel.\n', 'text/plain', 'root'),
    makeFileNode('/dev/null', '', 'application/octet-stream', 'root', 'crw-rw-rw-'),
    makeFileNode('/dev/random', 'ProanOS entropy device', 'application/octet-stream', 'root', 'crw-rw-rw-'),
    makeFileNode(
      '/home/user/.bashrc',
      '# ProanOS Shell Configuration\nexport EDITOR=editor\nexport LANG=en_US.UTF-8\nalias ll="ls -la"\nalias la="ls -a"\nalias cls="clear"\nalias gs="git status"\n',
      'text/plain',
    ),
    makeFileNode(
      '/home/user/Documents/Welcome.md',
      `# Welcome to ProanOS

ProanOS is a browser-based desktop operating system with persistent storage inside IndexedDB.

## Quick Highlights
- **Terminal**: Supports Linux bash commands, pipes (\`|\`), redirects (\`>\`, \`>>\`), Windows commands (\`dir\`, \`type\`, \`cls\`, \`Get-ChildItem\`), JavaScript execution (\`node script.js\`), and Python (\`python script.py\`).
- **ProanWeb Browser**: Browse real websites on the World Wide Web via the built-in proxy.
- **Native .posapp Format**: Double-click \`/home/user/Apps/focus-timer.posapp\` to run a real sandboxed ProanOS app inside a desktop window.
- **Cross-Platform Inspector**: Open files in \`/home/user/Samples\` to inspect Windows (\`.exe\`), Android (\`.apk\`), macOS (\`.dmg\`), Linux (\`.deb\`, \`.AppImage\`), and archive (\`.zip\`) headers, hashes, strings, and hex dumps.
- **Security Lab**: Practice network scanning, packet inspection, hash identification, encoding, regex, and CTF challenges in a local sandbox.
`,
      'text/markdown',
    ),
    makeFileNode(
      '/home/user/Documents/metrics.csv',
      'Quarter,Revenue,Users,Retention\nQ1 2026,124000,4120,91.2%\nQ2 2026,149500,5380,92.8%\nQ3 2026,182300,6710,94.1%\nQ4 2026,214800,8290,94.6%\n',
      'text/csv',
    ),
    makeFileNode(
      '/home/user/Projects/hello.js',
      `// Run this in Terminal: node /home/user/Projects/hello.js\nconst os = "ProanOS";\nconsole.log("Hello from " + os + " JavaScript runtime!");\nfor (let i = 1; i <= 5; i++) {\n  console.log(\`  fib(\${i}) = \`, [1,1,2,3,5][i-1]);\n}\n`,
      'text/javascript',
    ),
    makeFileNode(
      '/home/user/Projects/greet.py',
      `# Run this in Terminal: python /home/user/Projects/greet.py\nname = "ProanOS"\nprint(f"Hello from {name} Python environment!")\nsquares = [x * x for x in range(1, 6)]\nprint("Squares:", squares)\n`,
      'text/x-python',
    ),
    makeFileNode(
      '/home/user/Projects/index.html',
      `<!doctype html>\n<html>\n  <body style="font-family:sans-serif;padding:24px;background:#0f172a;color:#e2e8f0">\n    <h1>ProanOS Web Demo</h1>\n    <p>Edit this page inside Code Studio or preview it in ProanWeb.</p>\n  </body>\n</html>\n`,
      'text/html',
    ),
    makeFileNode(
      '/home/user/Apps/focus-timer.posapp',
      samplePosApp,
      'application/vnd.proanos.app+json',
    ),
    makeFileNode('/home/user/Pictures/wave-art.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="50%" stop-color="#1d4ed8"/><stop offset="100%" stop-color="#0ea5e9"/></linearGradient></defs><rect width="800" height="500" fill="url(#g)"/><path d="M0 340 Q200 220 400 320 T800 280 L800 500 L0 500 Z" fill="rgba(255,255,255,0.12)"/><path d="M0 390 Q240 290 480 390 T800 350 L800 500 L0 500 Z" fill="rgba(255,255,255,0.08)"/><circle cx="620" cy="140" r="56" fill="rgba(255,255,255,0.18)"/></svg>`, 'image/svg+xml'),
    makeFileNode('/home/user/Music/chime-chord.wav', makeSampleWavBytes(), 'audio/wav'),
    makeFileNode('/home/user/Samples/sample-windows.exe', makeSamplePeBytes(), 'application/vnd.microsoft.portable-executable'),
    makeFileNode('/home/user/Samples/sample-android.apk', sampleApk, 'application/vnd.android.package-archive'),
    makeFileNode('/home/user/Samples/sample-linux.AppImage', makeSampleElfBytes(), 'application/x-executable'),
    makeFileNode('/home/user/Samples/sample-linux.deb', makeSampleDebBytes(), 'application/vnd.debian.binary-package'),
    makeFileNode('/home/user/Samples/sample-macos.dmg', makeSampleMachOBytes(), 'application/x-apple-diskimage'),
    makeFileNode('/home/user/Samples/sample-archive.zip', demoZipBytes, 'application/zip'),
  ];

  const tx = db.transaction('vfs', 'readwrite');
  for (const d of dirs) {
    await tx.store.put(makeDirNode(d, d === '/home/user' || d.startsWith('/home/user/') ? 'user' : 'root'));
  }
  for (const f of files) {
    await tx.store.put(f);
  }
  await tx.done;
}

export async function vfsStat(path: string): Promise<VfsNode | undefined> {
  const db = await getOsDb();
  return db.get('vfs', normalizePath(path));
}

export async function vfsList(dirPath: string): Promise<VfsNode[]> {
  const db = await getOsDb();
  const norm = normalizePath(dirPath);
  const items = (await db.getAllFromIndex('vfs', 'parent', norm)) as VfsNode[];
  return items
    .filter((i) => i.path !== norm)
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

export async function vfsAll(): Promise<VfsNode[]> {
  const db = await getOsDb();
  return (await db.getAll('vfs')) as VfsNode[];
}

export async function vfsMkdir(dirPath: string): Promise<VfsNode> {
  const db = await getOsDb();
  const norm = normalizePath(dirPath);
  const existing = await db.get('vfs', norm);
  if (existing) return existing;
  // Ensure parent exists
  const p = parentPath(norm);
  if (p !== norm) {
    const pNode = await db.get('vfs', p);
    if (!pNode) await vfsMkdir(p);
  }
  const node = makeDirNode(norm);
  await db.put('vfs', node);
  emitVfsChange();
  return node;
}

export async function vfsWriteFile(
  filePath: string,
  content: string | Uint8Array,
  mime?: string,
): Promise<VfsNode> {
  const db = await getOsDb();
  const norm = normalizePath(filePath);
  const p = parentPath(norm);
  if (p !== norm && !(await db.get('vfs', p))) {
    await vfsMkdir(p);
  }
  const existing = (await db.get('vfs', norm)) as VfsNode | undefined;
  const resolvedMime = mime || existing?.mime || guessMime(norm);
  const node = makeFileNode(norm, content, resolvedMime, existing?.owner || 'user', existing?.permissions || '-rw-r--r--');
  if (existing) node.createdAt = existing.createdAt;
  await db.put('vfs', node);
  emitVfsChange();
  return node;
}

export async function vfsReadText(filePath: string): Promise<string> {
  const node = await vfsStat(filePath);
  if (!node || node.type !== 'file') throw new Error(`No such file: ${filePath}`);
  if (typeof node.content === 'string') return node.content;
  if (node.content instanceof Uint8Array) return new TextDecoder('utf-8', { fatal: false }).decode(node.content);
  return '';
}

export async function vfsReadBytes(filePath: string): Promise<Uint8Array> {
  const node = await vfsStat(filePath);
  if (!node || node.type !== 'file') throw new Error(`No such file: ${filePath}`);
  if (node.content instanceof Uint8Array) return node.content;
  if (typeof node.content === 'string') return new TextEncoder().encode(node.content);
  return new Uint8Array(0);
}

export async function vfsDelete(targetPath: string, permanent = false): Promise<void> {
  const db = await getOsDb();
  const norm = normalizePath(targetPath);
  if (norm === '/' || norm === '/home' || norm === '/home/user' || norm === '/trash') {
    throw new Error('Cannot remove protected system directory.');
  }
  const node = (await db.get('vfs', norm)) as VfsNode | undefined;
  if (!node) return;

  if (!permanent && !norm.startsWith('/trash/')) {
    const dest = `/trash/${Date.now()}_${node.name}`;
    await vfsMove(norm, dest, norm);
    return;
  }

  const all = (await db.getAll('vfs')) as VfsNode[];
  const tx = db.transaction('vfs', 'readwrite');
  for (const item of all) {
    if (item.path === norm || item.path.startsWith(norm + '/')) {
      await tx.store.delete(item.path);
    }
  }
  await tx.done;
  emitVfsChange();
}

export async function vfsRestore(trashPath: string): Promise<void> {
  const node = await vfsStat(trashPath);
  if (!node) return;
  const orig = node.trashedFrom || `/home/user/${node.name.replace(/^\d+_/, '')}`;
  await vfsMove(trashPath, orig);
}

export async function vfsMove(srcPath: string, destPath: string, trashedFrom?: string): Promise<void> {
  const db = await getOsDb();
  const src = normalizePath(srcPath);
  const dest = normalizePath(destPath);
  if (src === dest) return;
  if (dest.startsWith(src + '/')) throw new Error('Cannot move a folder into itself.');

  const all = (await db.getAll('vfs')) as VfsNode[];
  const affected = all.filter((i) => i.path === src || i.path.startsWith(src + '/'));
  if (!affected.length) throw new Error(`Source not found: ${src}`);

  const destParent = parentPath(dest);
  if (destParent !== dest && !(await db.get('vfs', destParent))) {
    await vfsMkdir(destParent);
  }

  const tx = db.transaction('vfs', 'readwrite');
  for (const item of affected) {
    const suffix = item.path === src ? '' : item.path.slice(src.length);
    const nextPath = dest + suffix;
    await tx.store.delete(item.path);
    const updated: VfsNode = {
      ...item,
      path: nextPath,
      name: baseName(nextPath),
      parent: parentPath(nextPath),
      updatedAt: Date.now(),
      trashedFrom: item.path === src ? trashedFrom : item.trashedFrom,
    };
    await tx.store.put(updated);
  }
  await tx.done;
  emitVfsChange();
}

export async function vfsCopy(srcPath: string, destPath: string): Promise<void> {
  const db = await getOsDb();
  const src = normalizePath(srcPath);
  const dest = normalizePath(destPath);
  const all = (await db.getAll('vfs')) as VfsNode[];
  const affected = all.filter((i) => i.path === src || i.path.startsWith(src + '/'));
  if (!affected.length) throw new Error(`Source not found: ${src}`);

  const destParent = parentPath(dest);
  if (destParent !== dest && !(await db.get('vfs', destParent))) {
    await vfsMkdir(destParent);
  }

  const tx = db.transaction('vfs', 'readwrite');
  for (const item of affected) {
    const suffix = item.path === src ? '' : item.path.slice(src.length);
    const nextPath = dest + suffix;
    const now = Date.now();
    await tx.store.put({
      ...item,
      path: nextPath,
      name: baseName(nextPath),
      parent: parentPath(nextPath),
      createdAt: now,
      updatedAt: now,
    });
  }
  await tx.done;
  emitVfsChange();
}

export async function vfsChmod(targetPath: string, perms: string): Promise<void> {
  const db = await getOsDb();
  const node = (await db.get('vfs', normalizePath(targetPath))) as VfsNode | undefined;
  if (!node) throw new Error(`Not found: ${targetPath}`);
  node.permissions = perms;
  node.updatedAt = Date.now();
  await db.put('vfs', node);
  emitVfsChange();
}

export async function vfsSearch(query: string, root = '/'): Promise<VfsNode[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const all = await vfsAll();
  const norm = normalizePath(root);
  return all.filter(
    (n) =>
      n.path !== '/' &&
      (norm === '/' || n.path.startsWith(norm)) &&
      !n.path.startsWith('/trash') &&
      (n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q)),
  );
}

export function guessMime(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    txt: 'text/plain',
    md: 'text/markdown',
    json: 'application/json',
    xml: 'application/xml',
    yaml: 'text/yaml',
    yml: 'text/yaml',
    html: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    mjs: 'text/javascript',
    ts: 'text/typescript',
    tsx: 'text/typescript',
    py: 'text/x-python',
    c: 'text/x-c',
    cpp: 'text/x-c++',
    java: 'text/x-java',
    rs: 'text/x-rust',
    go: 'text/x-go',
    sh: 'text/x-shellscript',
    bat: 'text/x-bat',
    ps1: 'text/x-powershell',
    csv: 'text/csv',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    mp4: 'video/mp4',
    webm: 'video/webm',
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    zip: 'application/zip',
    tar: 'application/x-tar',
    gz: 'application/gzip',
    exe: 'application/vnd.microsoft.portable-executable',
    msi: 'application/x-msi',
    apk: 'application/vnd.android.package-archive',
    dmg: 'application/x-apple-diskimage',
    deb: 'application/vnd.debian.binary-package',
    rpm: 'application/x-rpm',
    appimage: 'application/x-executable',
    iso: 'application/x-iso9660-image',
    posapp: 'application/vnd.proanos.app+json',
  };
  return map[ext] || 'application/octet-stream';
}

// Change notification bus so File Manager, Desktop, and Code Studio stay in sync
const listeners = new Set<() => void>();
export function onVfsChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export function emitVfsChange(): void {
  listeners.forEach((cb) => cb());
}

// ---------------- Users, Settings, and Git VCS Persistence ----------------
export async function loadUsers(): Promise<OsUser[]> {
  const db = await getOsDb();
  return (await db.getAll('users')) as OsUser[];
}

export async function saveUser(user: OsUser): Promise<void> {
  const db = await getOsDb();
  await db.put('users', user);
}

export async function deleteUser(username: string): Promise<void> {
  const db = await getOsDb();
  await db.delete('users', username);
}

export async function loadSettings(): Promise<OsSettings> {
  const db = await getOsDb();
  const row = (await db.get('meta', 'settings')) as { key: string; value: OsSettings } | undefined;
  if (!row) return { ...DEFAULT_SETTINGS };
  const prevInstalled = row.value.installedApps || DEFAULT_SETTINGS.installedApps;
  const hadInstaller = prevInstalled.includes('installer');
  const nextInstalled: AppId[] = Array.from(new Set<AppId>([...prevInstalled, 'installer', 'webapp']));
  const nextAssociations = { ...DEFAULT_SETTINGS.fileAssociations, ...(row.value.fileAssociations || {}) };
  if (!hadInstaller) {
    for (const ext of ['exe', 'msi', 'apk', 'dmg', 'deb', 'rpm', 'appimage']) {
      if (nextAssociations[ext] === 'viewer') nextAssociations[ext] = 'installer';
    }
  }
  const merged: OsSettings = {
    ...DEFAULT_SETTINGS,
    ...row.value,
    installedApps: nextInstalled,
    fileAssociations: nextAssociations,
  };
  if (!hadInstaller) {
    await db.put('meta', { key: 'settings', value: merged });
  }
  return merged;
}

export async function saveSettings(settings: OsSettings): Promise<void> {
  const db = await getOsDb();
  await db.put('meta', { key: 'settings', value: settings });
}

export async function loadGitRepo(rootPath: string): Promise<GitRepoState | undefined> {
  const db = await getOsDb();
  return (await db.get('git', normalizePath(rootPath))) as GitRepoState | undefined;
}

export async function saveGitRepo(repo: GitRepoState): Promise<void> {
  const db = await getOsDb();
  await db.put('git', repo);
}
