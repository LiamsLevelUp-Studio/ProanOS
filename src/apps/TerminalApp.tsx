import React, { useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { APP_CATALOG, formatBytes } from '../os/constants';
import { analyzeBinaryFile } from '../os/binaryParser';
import { md5Text, sha256Text } from '../os/crypto';
import { useOs } from '../os/OsContext';
import { hasBackendApi } from '../os/runtimeEnv';
import type { AppId, GitRepoState } from '../os/types';
import {
  baseName,
  loadGitRepo,
  normalizePath,
  parentPath,
  saveGitRepo,
  vfsAll,
  vfsChmod,
  vfsCopy,
  vfsDelete,
  vfsList,
  vfsMkdir,
  vfsMove,
  vfsReadBytes,
  vfsReadText,
  vfsStat,
  vfsWriteFile,
} from '../os/vfs';

interface TermLine {
  id: number;
  text: string;
  kind: 'prompt' | 'out' | 'err' | 'accent';
}

const KNOWN_COMMANDS = [
  'ls', 'll', 'la', 'cd', 'pwd', 'cat', 'echo', 'mkdir', 'rm', 'rmdir', 'cp', 'mv', 'touch',
  'chmod', 'chown', 'find', 'grep', 'sed', 'awk', 'head', 'tail', 'wc', 'sort', 'uniq',
  'zip', 'unzip', 'tar', 'curl', 'wget', 'ps', 'top', 'kill', 'df', 'du', 'man', 'nano',
  'history', 'clear', 'whoami', 'hostname', 'uname', 'date', 'sudo', 'apt', 'export', 'alias',
  'env', 'node', 'js', 'python', 'python3', 'git', 'file', 'strings', 'md5sum', 'sha256sum',
  'nmap', 'open', 'help', 'dir', 'type', 'copy', 'move', 'del', 'cls', 'Get-ChildItem', 'Get-Content',
];

const SIMULATED_HOSTS: Array<{ ip: string; name: string; ports: Array<{ p: number; svc: string; ver: string }> }> = [
  { ip: '10.0.0.5', name: 'lab-gateway.local', ports: [{ p: 22, svc: 'ssh', ver: 'OpenSSH 9.6' }, { p: 53, svc: 'domain', ver: 'dnsmasq 2.90' }, { p: 80, svc: 'http', ver: 'nginx 1.26' }] },
  { ip: '10.0.0.12', name: 'web-sandbox.local', ports: [{ p: 80, svc: 'http', ver: 'Apache 2.4' }, { p: 443, svc: 'https', ver: 'OpenSSL 3.0' }, { p: 8080, svc: 'http-proxy', ver: 'node/express' }] },
  { ip: '10.0.0.21', name: 'db-practice.local', ports: [{ p: 22, svc: 'ssh', ver: 'OpenSSH 9.2' }, { p: 5432, svc: 'postgresql', ver: 'PostgreSQL 16' }, { p: 6379, svc: 'redis', ver: 'Redis 7.2' }] },
];

function tokenize(cmd: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function splitPipes(line: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === q) q = null;
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      cur += ch;
    } else if (ch === '|') {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

// Lightweight sandboxed Python evaluator for instant offline execution
function runMiniPython(code: string): string {
  const out: string[] = [];
  const vars: Record<string, unknown> = {};
  const evalExpr = (expr: string): unknown => {
    const e = expr.trim();
    if (/^f["'].*["']$/.test(e)) {
      const inner = e.slice(2, -1);
      return inner.replace(/\{([^}]+)\}/g, (_, k) => String(evalExpr(k)));
    }
    if ((e.startsWith('"') && e.endsWith('"')) || (e.startsWith("'") && e.endsWith("'"))) return e.slice(1, -1);
    const listComp = e.match(/^\[(.+)\s+for\s+(\w+)\s+in\s+range\(([^)]+)\)\]$/);
    if (listComp) {
      const [, body, v, rng] = listComp;
      const args = rng.split(',').map((s) => Number(evalExpr(s)));
      const start = args.length === 1 ? 0 : args[0];
      const stop = args.length === 1 ? args[0] : args[1];
      const step = args[2] ?? 1;
      const arr: unknown[] = [];
      for (let i = start; i < stop; i += step) {
        vars[v] = i;
        arr.push(evalExpr(body));
      }
      return '[' + arr.join(', ') + ']';
    }
    const jsExpr = e
      .replace(/\bTrue\b/g, 'true')
      .replace(/\bFalse\b/g, 'false')
      .replace(/\bNone\b/g, 'null')
      .replace(/\*\*/g, '**');
    try {
      const keys = Object.keys(vars);
      const vals = keys.map((k) => vars[k]);
      return new Function(...keys, `return (${jsExpr});`)(...vals);
    } catch {
      return e;
    }
  };

  for (const rawLine of code.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const printMatch = line.match(/^print\((.*)\)$/);
    if (printMatch) {
      const args = printMatch[1].split(/,(?=(?:[^"']|"[^"]*"|'[^']*')*$)/);
      out.push(args.map((a) => String(evalExpr(a))).join(' '));
      continue;
    }
    const assignMatch = line.match(/^([a-zA-Z_]\w*)\s*=\s*(.+)$/);
    if (assignMatch) {
      vars[assignMatch[1]] = evalExpr(assignMatch[2]);
    }
  }
  return out.join('\n');
}

export function TerminalApp() {
  const {
    currentUser,
    windows,
    settings,
    closeWindow,
    installApp,
    uninstallApp,
    openFile,
    terminalRunRequest,
    clearTerminalRunRequest,
  } = useOs();

  const username = currentUser?.username || 'user';
  const [cwd, setCwd] = useState('/home/user');
  const [input, setInput] = useState('');
  const [lines, setLines] = useState<TermLine[]>([
    { id: 1, text: 'ProanOS Terminal v3.1 — Bash + Windows Compatibility + JS/Python Runtimes', kind: 'accent' },
    { id: 2, text: 'Type "help" for commands, "ls" to list files, "apt list" for apps, or "dir" for Windows style.', kind: 'out' },
  ]);
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [env, setEnv] = useState<Record<string, string>>({
    USER: username,
    HOME: '/home/user',
    SHELL: '/bin/proan-bash',
    EDITOR: 'editor',
    LANG: 'en_US.UTF-8',
  });
  const [aliases, setAliases] = useState<Record<string, string>>({
    ll: 'ls -la',
    la: 'ls -a',
    cls: 'clear',
    dir: 'ls -la',
  });

  const lineId = useRef(10);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const pushLines = (text: string, kind: TermLine['kind'] = 'out') => {
    if (!text) return;
    const newEntries = text.split('\n').map((t) => ({ id: lineId.current++, text: t, kind }));
    setLines((prev) => [...prev.slice(-600), ...newEntries]);
  };

  // Load .bashrc aliases & env vars on mount
  useEffect(() => {
    vfsReadText('/home/user/.bashrc')
      .then((rc) => {
        const nextAliases: Record<string, string> = {};
        const nextEnv: Record<string, string> = {};
        for (const raw of rc.split('\n')) {
          const line = raw.trim();
          const a = line.match(/^alias\s+([\w-]+)=["'](.+)["']$/);
          if (a) nextAliases[a[1]] = a[2];
          const e = line.match(/^export\s+([\w-]+)=(.+)$/);
          if (e) nextEnv[e[1]] = e[2].replace(/^["']|["']$/g, '');
        }
        setAliases((p) => ({ ...p, ...nextAliases }));
        setEnv((p) => ({ ...p, ...nextEnv }));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [lines]);

  // Execute Run requests sent from Code Studio
  useEffect(() => {
    if (!terminalRunRequest) return;
    const { path, lang } = terminalRunRequest;
    clearTerminalRunRequest();
    const ext = path.split('.').pop()?.toLowerCase() || '';
    if (lang === 'python' || ext === 'py') runCommand(`python "${path}"`);
    else if (lang === 'sh' || ext === 'sh') runCommand(`cat "${path}"`);
    else runCommand(`node "${path}"`);
  }, [terminalRunRequest]);

  const execSingle = async (rawCmd: string, stdin: string): Promise<{ out: string; err: string }> => {
    let trimmed = rawCmd.trim();
    if (!trimmed) return { out: '', err: '' };

    // Expand env vars
    trimmed = trimmed.replace(/\$([A-Z_][A-Z0-9_]*)/gi, (_, k) => {
      if (k === 'PWD') return cwd;
      return env[k] ?? '';
    });

    // Alias expansion
    const firstWord = trimmed.split(/\s+/)[0];
    if (aliases[firstWord]) {
      trimmed = aliases[firstWord] + trimmed.slice(firstWord.length);
    }

    const tokens = tokenize(trimmed);
    const cmd = tokens[0];
    const args = tokens.slice(1);
    const lowerCmd = cmd.toLowerCase();

    // Strip sudo transparently in sandbox
    if (cmd === 'sudo' && args.length > 0) {
      return execSingle(args.join(' '), stdin);
    }

    // Windows compatibility aliases
    const cmdMap: Record<string, string> = {
      type: 'cat',
      copy: 'cp',
      move: 'mv',
      del: 'rm',
      erase: 'rm',
      md: 'mkdir',
      rd: 'rm',
      cls: 'clear',
      'get-childitem': 'ls',
      'get-content': 'cat',
      'clear-host': 'clear',
      'write-host': 'echo',
      'remove-item': 'rm',
    };
    const effective = cmdMap[lowerCmd] || cmd;

    try {
      switch (effective) {
        case 'clear':
          setLines([]);
          return { out: '', err: '' };

        case 'help':
          return {
            out: [
              'Core: ls, cd, pwd, cat, echo, mkdir, rm, cp, mv, touch, chmod, find, grep, sed, awk, head, tail, wc, sort, uniq',
              'Archives & Web: zip, unzip, curl, wget',
              'System: ps, top, kill, df, du, whoami, hostname, uname, date, man, history, env, export, alias, apt',
              'Dev & Runtimes: node <file>, python <file>, git (init|status|add|commit|log), nano <file>, open <file>',
              'Inspect & Lab: file, strings, md5sum, sha256sum, nmap <host|subnet>',
              'Windows Aliases: dir, type, copy, move, del, cls, Get-ChildItem, Get-Content',
            ].join('\n'),
            err: '',
          };

        case 'pwd':
          return { out: cwd, err: '' };

        case 'whoami':
          return { out: username, err: '' };

        case 'hostname':
          return { out: 'proanos-workstation', err: '' };

        case 'uname':
          return { out: args.includes('-a') ? 'ProanOS proanos-workstation 1.0.0 WebKernel x86_64 Browser' : 'ProanOS', err: '' };

        case 'date':
          return { out: new Date().toString(), err: '' };

        case 'history':
          return { out: history.map((h, i) => `  ${i + 1}  ${h}`).join('\n'), err: '' };

        case 'env':
          return { out: Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n'), err: '' };

        case 'export': {
          const kv = args.join(' ').split('=');
          if (kv.length >= 2) {
            setEnv((p) => ({ ...p, [kv[0].trim()]: kv.slice(1).join('=').replace(/^["']|["']$/g, '') }));
          }
          return { out: '', err: '' };
        }

        case 'alias': {
          if (args.length === 0) return { out: Object.entries(aliases).map(([k, v]) => `alias ${k}='${v}'`).join('\n'), err: '' };
          const kv = args.join(' ').split('=');
          if (kv.length >= 2) setAliases((p) => ({ ...p, [kv[0].trim()]: kv.slice(1).join('=').replace(/^["']|["']$/g, '') }));
          return { out: '', err: '' };
        }

        case 'echo':
          return { out: args.join(' '), err: '' };

        case 'cd': {
          const target = normalizePath(args[0] || '/home/user', cwd);
          const st = await vfsStat(target);
          if (!st || st.type !== 'dir') return { out: '', err: `cd: ${args[0]}: No such directory` };
          setCwd(target);
          return { out: '', err: '' };
        }

        case 'ls': {
          const flags = args.filter((a) => a.startsWith('-')).join('');
          const targetArg = args.find((a) => !a.startsWith('-'));
          const target = normalizePath(targetArg || cwd, cwd);
          const st = await vfsStat(target);
          if (!st) return { out: '', err: `ls: cannot access '${target}': No such file or directory` };
          if (st.type === 'file') return { out: st.name, err: '' };
          const entries = await vfsList(target);
          const visible = flags.includes('a') ? entries : entries.filter((e) => !e.name.startsWith('.'));
          if (flags.includes('l')) {
            return {
              out: visible
                .map((e) => `${e.permissions}  ${e.owner.padEnd(6)} ${formatBytes(e.size).padStart(7)}  ${new Date(e.updatedAt).toLocaleDateString()}  ${e.type === 'dir' ? e.name + '/' : e.name}`)
                .join('\n'),
              err: '',
            };
          }
          return { out: visible.map((e) => (e.type === 'dir' ? e.name + '/' : e.name)).join('  '), err: '' };
        }

        case 'cat': {
          if (args.length === 0) return { out: stdin, err: '' };
          const out: string[] = [];
          for (const a of args) {
            const p = normalizePath(a, cwd);
            out.push(await vfsReadText(p));
          }
          return { out: out.join('\n'), err: '' };
        }

        case 'touch':
          for (const a of args) {
            const p = normalizePath(a, cwd);
            const ex = await vfsStat(p);
            if (!ex) await vfsWriteFile(p, '');
          }
          return { out: '', err: '' };

        case 'mkdir':
          for (const a of args.filter((x) => !x.startsWith('-'))) {
            await vfsMkdir(normalizePath(a, cwd));
          }
          return { out: '', err: '' };

        case 'rm': {
          const perm = args.includes('-rf') || args.includes('-f');
          const targets = args.filter((a) => !a.startsWith('-'));
          if (targets.length === 0) return { out: '', err: 'rm: missing operand' };
          for (const t of targets) await vfsDelete(normalizePath(t, cwd), perm);
          return { out: '', err: '' };
        }

        case 'cp':
          if (args.length < 2) return { out: '', err: 'cp: missing destination operand' };
          await vfsCopy(normalizePath(args[0], cwd), normalizePath(args[1], cwd));
          return { out: '', err: '' };

        case 'mv':
          if (args.length < 2) return { out: '', err: 'mv: missing destination operand' };
          await vfsMove(normalizePath(args[0], cwd), normalizePath(args[1], cwd));
          return { out: '', err: '' };

        case 'chmod':
          if (args.length < 2) return { out: '', err: 'chmod: usage chmod <mode> <file>' };
          await vfsChmod(normalizePath(args[1], cwd), args[0]);
          return { out: '', err: '' };

        case 'find': {
          const root = normalizePath(args[0] && !args[0].startsWith('-') ? args[0] : cwd, cwd);
          const nameIdx = args.indexOf('-name');
          const pat = nameIdx !== -1 ? args[nameIdx + 1]?.replace(/\*/g, '').toLowerCase() : '';
          const all = await vfsAll();
          const res = all
            .filter((n) => (root === '/' || n.path.startsWith(root)) && (!pat || n.name.toLowerCase().includes(pat)))
            .map((n) => n.path);
          return { out: res.join('\n'), err: '' };
        }

        case 'grep': {
          const ignoreCase = args.includes('-i');
          const clean = args.filter((a) => !a.startsWith('-'));
          const pat = clean[0];
          if (!pat) return { out: '', err: 'grep: missing pattern' };
          const re = new RegExp(pat, ignoreCase ? 'i' : '');
          const text = clean[1] ? await vfsReadText(normalizePath(clean[1], cwd)) : stdin;
          return { out: text.split('\n').filter((l) => re.test(l)).join('\n'), err: '' };
        }

        case 'head': {
          const nIdx = args.indexOf('-n');
          const count = nIdx !== -1 ? Number(args[nIdx + 1]) || 10 : 10;
          const fileArg = args.find((a) => !a.startsWith('-') && a !== String(count));
          const text = fileArg ? await vfsReadText(normalizePath(fileArg, cwd)) : stdin;
          return { out: text.split('\n').slice(0, count).join('\n'), err: '' };
        }

        case 'tail': {
          const nIdx = args.indexOf('-n');
          const count = nIdx !== -1 ? Number(args[nIdx + 1]) || 10 : 10;
          const fileArg = args.find((a) => !a.startsWith('-') && a !== String(count));
          const text = fileArg ? await vfsReadText(normalizePath(fileArg, cwd)) : stdin;
          return { out: text.split('\n').slice(-count).join('\n'), err: '' };
        }

        case 'wc': {
          const fileArg = args.find((a) => !a.startsWith('-'));
          const text = fileArg ? await vfsReadText(normalizePath(fileArg, cwd)) : stdin;
          const l = text ? text.split('\n').length : 0;
          const w = text.trim() ? text.trim().split(/\s+/).length : 0;
          return { out: `  ${l}  ${w}  ${text.length}`, err: '' };
        }

        case 'sort': {
          const text = args[0] ? await vfsReadText(normalizePath(args[0], cwd)) : stdin;
          const sorted = text.split('\n').sort();
          if (args.includes('-r')) sorted.reverse();
          return { out: sorted.join('\n'), err: '' };
        }

        case 'uniq': {
          const text = args[0] ? await vfsReadText(normalizePath(args[0], cwd)) : stdin;
          const out: string[] = [];
          for (const line of text.split('\n')) {
            if (out[out.length - 1] !== line) out.push(line);
          }
          return { out: out.join('\n'), err: '' };
        }

        case 'sed': {
          const expr = args[0] || '';
          const m = expr.match(/^s\/(.+?)\/(.*?)\/(g?)$/);
          if (!m) return { out: stdin, err: 'sed: expected s/old/new/g' };
          const text = args[1] ? await vfsReadText(normalizePath(args[1], cwd)) : stdin;
          return { out: text.replace(new RegExp(m[1], m[3] || ''), m[2]), err: '' };
        }

        case 'awk': {
          const fieldMatch = (args[0] || '').match(/\$(\d+)/);
          const idx = fieldMatch ? Number(fieldMatch[1]) - 1 : 0;
          const text = args[1] ? await vfsReadText(normalizePath(args[1], cwd)) : stdin;
          return {
            out: text
              .split('\n')
              .map((l) => l.trim().split(/\s+/)[idx] ?? '')
              .join('\n'),
            err: '',
          };
        }

        case 'zip': {
          if (args.length < 2) return { out: '', err: 'usage: zip <out.zip> <file1> ...' };
          const zip = new JSZip();
          for (const f of args.slice(1)) {
            const p = normalizePath(f, cwd);
            zip.file(baseName(p), await vfsReadBytes(p));
          }
          const bytes = await zip.generateAsync({ type: 'uint8array' });
          await vfsWriteFile(normalizePath(args[0], cwd), bytes, 'application/zip');
          return { out: `Created archive ${args[0]} (${formatBytes(bytes.byteLength)})`, err: '' };
        }

        case 'unzip': {
          if (!args[0]) return { out: '', err: 'usage: unzip <archive.zip>' };
          const p = normalizePath(args[0], cwd);
          const bytes = await vfsReadBytes(p);
          const zip = await JSZip.loadAsync(bytes);
          const outDir = `${parentPath(p)}/${baseName(p).replace(/\.zip$/i, '')}`;
          await vfsMkdir(outDir);
          const keys = Object.keys(zip.files);
          for (const k of keys) {
            const entry = zip.files[k];
            if (entry.dir) await vfsMkdir(normalizePath(`${outDir}/${k}`));
            else await vfsWriteFile(normalizePath(`${outDir}/${k}`), await entry.async('uint8array'));
          }
          return { out: `Extracted ${keys.length} entries to ${outDir}`, err: '' };
        }

        case 'curl':
        case 'wget': {
          const url = args.find((a) => /^https?:\/\//i.test(a));
          if (!url) return { out: '', err: `${effective}: missing http(s) URL` };
          if (await hasBackendApi()) {
            const res = await fetch('./api/fetch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url }),
            });
            const data = await res.json();
            if (!res.ok) return { out: '', err: data.error || 'Fetch failed' };
            if (effective === 'wget') {
              const fname = url.split('/').filter(Boolean).pop() || 'index.html';
              await vfsWriteFile(`${cwd}/${fname}`, data.body);
              return { out: `Saved ${data.bytes} bytes to ${fname} (HTTP ${data.status})`, err: '' };
            }
            return { out: `HTTP ${data.status} ${data.statusText}\n${data.body.slice(0, 4000)}`, err: '' };
          }
          try {
            const directRes = await fetch(url);
            const text = await directRes.text();
            if (!directRes.ok) return { out: '', err: `HTTP ${directRes.status} ${directRes.statusText}` };
            if (effective === 'wget') {
              const fname = url.split('/').filter(Boolean).pop() || 'index.html';
              await vfsWriteFile(`${cwd}/${fname}`, text);
              return { out: `Saved ${text.length} bytes to ${fname} (HTTP ${directRes.status})`, err: '' };
            }
            return { out: `HTTP ${directRes.status} ${directRes.statusText}\n${text.slice(0, 4000)}`, err: '' };
          } catch {
            return { out: '', err: `${effective}: blocked by CORS on static host (no backend proxy available).` };
          }
        }

        case 'ps':
        case 'top': {
          const rows = windows.map((w, i) => `${String(100 + i * 7).padEnd(6)} ${username.padEnd(8)} ${(1.2 + (i % 4) * 1.4).toFixed(1)}%  ${(48 + (i % 5) * 32)}MB  ${w.title}`);
          return { out: `PID    USER     CPU   MEM    COMMAND\n${rows.join('\n') || '(no active user windows)'}`, err: '' };
        }

        case 'kill': {
          const idx = Math.floor((Number(args[0]) - 100) / 7);
          if (windows[idx]) {
            closeWindow(windows[idx].id);
            return { out: `Terminated PID ${args[0]} (${windows[idx].title})`, err: '' };
          }
          return { out: '', err: `kill: (${args[0]}) - No such process` };
        }

        case 'df': {
          const all = await vfsAll();
          const used = all.reduce((s, n) => s + n.size, 0);
          return { out: `Filesystem     Size   Used   Avail  Use% Mounted on\nindexeddb-vfs  256M   ${formatBytes(used).padEnd(6)} ${formatBytes(Math.max(0, 256 * 1024 * 1024 - used)).padEnd(6)} ${Math.max(1, Math.round((used / (256 * 1024 * 1024)) * 100))}%  /`, err: '' };
        }

        case 'du': {
          const all = await vfsAll();
          const target = normalizePath(args[0] || cwd, cwd);
          const total = all.filter((n) => n.path.startsWith(target)).reduce((s, n) => s + n.size, 0);
          return { out: `${formatBytes(total)}\t${target}`, err: '' };
        }

        case 'apt': {
          const sub = args[0] || 'list';
          if (sub === 'list') {
            return {
              out: APP_CATALOG.map((a) => `${a.id.padEnd(14)} ${settings.installedApps.includes(a.id) ? '[installed]' : '[available]'}  ${a.description}`).join('\n'),
              err: '',
            };
          }
          if (sub === 'install' && args[1]) {
            const match = APP_CATALOG.find((a) => a.id === args[1]);
            if (!match) return { out: '', err: `E: Unable to locate package ${args[1]}` };
            installApp(match.id as AppId);
            return { out: `Setting up ${match.name} (${match.version}) ... done.`, err: '' };
          }
          if (sub === 'remove' && args[1]) {
            uninstallApp(args[1] as AppId);
            return { out: `Removed ${args[1]}.`, err: '' };
          }
          return { out: 'usage: apt list | apt install <app> | apt remove <app>', err: '' };
        }

        case 'node':
        case 'js': {
          let code = '';
          if (args[0] === '-e') code = args.slice(1).join(' ');
          else if (args[0]) code = await vfsReadText(normalizePath(args[0], cwd));
          else return { out: '', err: 'usage: node <script.js> | node -e "code"' };

          const logs: string[] = [];
          const fakeConsole = {
            log: (...a: unknown[]) => logs.push(a.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(' ')),
            error: (...a: unknown[]) => logs.push('ERR: ' + a.map(String).join(' ')),
            warn: (...a: unknown[]) => logs.push('WARN: ' + a.map(String).join(' ')),
          };
          const fn = new Function('console', `"use strict";\n${code}`);
          const res = fn(fakeConsole);
          if (res !== undefined) logs.push(String(res));
          return { out: logs.join('\n'), err: '' };
        }

        case 'python':
        case 'python3': {
          let code = '';
          if (args[0] === '-c') code = args.slice(1).join(' ');
          else if (args[0]) code = await vfsReadText(normalizePath(args[0], cwd));
          else return { out: '', err: 'usage: python <script.py> | python -c "print(1+2)"' };
          return { out: runMiniPython(code) || '(finished with no output)', err: '' };
        }

        case 'file': {
          if (!args[0]) return { out: '', err: 'usage: file <path>' };
          const p = normalizePath(args[0], cwd);
          const bytes = await vfsReadBytes(p);
          const analysis = await analyzeBinaryFile(baseName(p), bytes);
          return { out: `${p}: ${analysis.formatLabel} (${analysis.platform}, magic ${analysis.magicHex})`, err: '' };
        }

        case 'strings': {
          if (!args[0]) return { out: '', err: 'usage: strings <path>' };
          const bytes = await vfsReadBytes(normalizePath(args[0], cwd));
          const analysis = await analyzeBinaryFile(baseName(args[0]), bytes);
          return { out: analysis.strings.slice(0, 60).join('\n'), err: '' };
        }

        case 'md5sum': {
          const text = args[0] ? await vfsReadText(normalizePath(args[0], cwd)) : stdin;
          return { out: `${md5Text(text)}  ${args[0] || '-'}`, err: '' };
        }

        case 'sha256sum': {
          const text = args[0] ? await vfsReadText(normalizePath(args[0], cwd)) : stdin;
          return { out: `${await sha256Text(text)}  ${args[0] || '-'}`, err: '' };
        }

        case 'nmap': {
          const target = args[0] || '10.0.0.0/24';
          const matches = target.includes('/')
            ? SIMULATED_HOSTS
            : SIMULATED_HOSTS.filter((h) => h.ip === target || h.name.includes(target));
          if (!matches.length) return { out: `[SANDBOX] Host ${target} appears down (try 10.0.0.0/24 or 10.0.0.12).`, err: '' };
          return {
            out: [
              `[SANDBOX SIMULATION — Local Learning Lab Only]`,
              ...matches.map(
                (h) =>
                  `\nNmap scan report for ${h.name} (${h.ip})\nPORT     STATE  SERVICE     VERSION\n${h.ports
                    .map((p) => `${`${p.p}/tcp`.padEnd(8)} open   ${p.svc.padEnd(11)} ${p.ver}`)
                    .join('\n')}`,
              ),
            ].join('\n'),
            err: '',
          };
        }

        case 'git': {
          const sub = args[0];
          const existing = await loadGitRepo(cwd);
          if (sub === 'init') {
            const repo: GitRepoState = { rootPath: cwd, branch: 'main', staged: {}, commits: [] };
            await saveGitRepo(repo);
            return { out: `Initialized empty ProanOS Git repository in ${cwd}/.git/`, err: '' };
          }
          if (!existing) return { out: '', err: 'fatal: not a git repository (run "git init")' };
          if (sub === 'add') {
            const target = args[1] === '.' ? cwd : normalizePath(args[1] || '', cwd);
            const all = await vfsAll();
            const staged = { ...existing.staged };
            let count = 0;
            for (const n of all) {
              if (n.type === 'file' && (n.path === target || n.path.startsWith(target + '/'))) {
                if (typeof n.content === 'string') {
                  staged[n.path] = n.content;
                  count++;
                }
              }
            }
            await saveGitRepo({ ...existing, staged });
            return { out: `Staged ${count} file(s).`, err: '' };
          }
          if (sub === 'commit') {
            const mIdx = args.indexOf('-m');
            const msg = mIdx !== -1 ? args.slice(mIdx + 1).join(' ') : 'Update';
            const id = (await sha256Text(`${Date.now()}${msg}`)).slice(0, 7);
            const commit = { id, message: msg, author: username, timestamp: Date.now(), snapshot: { ...existing.staged } };
            await saveGitRepo({ ...existing, staged: {}, commits: [commit, ...existing.commits] });
            return { out: `[${existing.branch} ${id}] ${msg} (${Object.keys(commit.snapshot).length} file(s))`, err: '' };
          }
          if (sub === 'log') {
            if (!existing.commits.length) return { out: 'No commits yet.', err: '' };
            return {
              out: existing.commits
                .map((c) => `commit ${c.id}\nAuthor: ${c.author}\nDate:   ${new Date(c.timestamp).toLocaleString()}\n    ${c.message}\n`)
                .join('\n'),
              err: '',
            };
          }
          if (sub === 'status') {
            return { out: `On branch ${existing.branch}\nStaged files: ${Object.keys(existing.staged).length}\nCommits: ${existing.commits.length}`, err: '' };
          }
          return { out: 'usage: git init | status | add <.|file> | commit -m "msg" | log', err: '' };
        }

        case 'nano':
        case 'vim':
        case 'open':
          if (!args[0]) return { out: '', err: `usage: ${effective} <file>` };
          await openFile(normalizePath(args[0], cwd), effective === 'open' ? undefined : 'editor');
          return { out: `Opened ${args[0]}`, err: '' };

        case 'man':
          return { out: args[0] ? `Manual entry for '${args[0]}': Run 'help' for full ProanOS command summary.` : 'What manual page do you want?', err: '' };

        default:
          return { out: '', err: `proan-bash: ${cmd}: command not found (type 'help')` };
      }
    } catch (err) {
      return { out: '', err: err instanceof Error ? err.message : 'Command error' };
    }
  };

  const runCommand = async (rawLine: string) => {
    const trimmed = rawLine.trim();
    pushLines(`${username}@proanos:${cwd}$ ${rawLine}`, 'prompt');
    if (!trimmed) return;

    setHistory((h) => [...h, trimmed]);
    setHistIdx(-1);

    // Handle output redirection (> or >>)
    let cmdPart = trimmed;
    let redirectFile: string | null = null;
    let appendMode = false;
    const redirMatch = trimmed.match(/^(.*?)\s*(>>|>)\s*("[^"]+"|'[^']+'|\S+)\s*$/);
    if (redirMatch) {
      cmdPart = redirMatch[1].trim();
      appendMode = redirMatch[2] === '>>';
      redirectFile = redirMatch[3].replace(/^["']|["']$/g, '');
    }

    // Handle pipelines
    const stages = splitPipes(cmdPart);
    let pipeBuffer = '';
    let lastErr = '';
    for (const stage of stages) {
      const res = await execSingle(stage, pipeBuffer);
      pipeBuffer = res.out;
      if (res.err) {
        lastErr = res.err;
        break;
      }
    }

    if (lastErr) {
      pushLines(lastErr, 'err');
      return;
    }

    if (redirectFile) {
      const target = normalizePath(redirectFile, cwd);
      const prev = appendMode ? await vfsReadText(target).catch(() => '') : '';
      await vfsWriteFile(target, appendMode && prev ? `${prev}\n${pipeBuffer}` : pipeBuffer);
    } else if (pipeBuffer) {
      pushLines(pipeBuffer, 'out');
    }
  };

  const handleKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const cmd = input;
      setInput('');
      await runCommand(cmd);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const next = histIdx === -1 ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(next);
      setInput(history[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx === -1) return;
      const next = histIdx + 1;
      if (next >= history.length) {
        setHistIdx(-1);
        setInput('');
      } else {
        setHistIdx(next);
        setInput(history[next]);
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const parts = input.split(/\s+/);
      const last = parts[parts.length - 1] || '';
      if (parts.length === 1) {
        const hit = KNOWN_COMMANDS.find((c) => c.startsWith(last));
        if (hit) setInput(hit + ' ');
      } else {
        const entries = await vfsList(cwd);
        const hit = entries.find((en) => en.name.startsWith(last));
        if (hit) {
          parts[parts.length - 1] = hit.type === 'dir' ? hit.name + '/' : hit.name;
          setInput(parts.join(' '));
        }
      }
    }
  };

  return (
    <div
      onClick={() => inputRef.current?.focus()}
      className="flex flex-col h-full bg-[#090d14] text-slate-200 font-mono text-xs p-3 cursor-text allow-select"
    >
      <div ref={scrollRef} className="flex-1 overflow-y-auto os-scroll space-y-0.5 pb-2">
        {lines.map((l) => (
          <div
            key={l.id}
            className={`whitespace-pre-wrap break-words leading-relaxed ${
              l.kind === 'prompt'
                ? 'text-emerald-400 font-medium mt-1'
                : l.kind === 'err'
                  ? 'text-rose-400'
                  : l.kind === 'accent'
                    ? 'text-sky-400 font-medium'
                    : 'text-slate-200'
            }`}
          >
            {l.text}
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 pt-2 border-t border-white/10 shrink-0">
        <span className="text-emerald-400 font-medium whitespace-nowrap">
          {username}@proanos:{cwd === '/home/user' ? '~' : cwd}$
        </span>
        <input
          ref={inputRef}
          autoFocus
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          className="flex-1 bg-transparent border-0 outline-none text-slate-100 font-mono text-xs"
        />
      </div>
    </div>
  );
}
