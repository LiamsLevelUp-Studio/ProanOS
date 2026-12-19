import { useMemo, useState } from 'react';
import { identifyHash, md5Text, sha1Text, sha256Text } from '../os/crypto';
import { detectMagic, extractStrings, formatHexDump } from '../os/binaryParser';
import { vfsReadBytes } from '../os/vfs';

type LabTab = 'scanner' | 'packets' | 'hashes' | 'encoders' | 'hex' | 'regex' | 'password' | 'ctf';

const SAMPLE_HOSTS = [
  { ip: '10.0.0.5', name: 'lab-gateway.local', os: 'Linux 6.6', ports: [{ p: 22, svc: 'ssh', state: 'open', banner: 'OpenSSH 9.6' }, { p: 53, svc: 'dns', state: 'open', banner: 'dnsmasq 2.90' }, { p: 80, svc: 'http', state: 'open', banner: 'nginx 1.26' }] },
  { ip: '10.0.0.12', name: 'web-sandbox.local', os: 'Ubuntu 24.04', ports: [{ p: 80, svc: 'http', state: 'open', banner: 'Apache 2.4.58' }, { p: 443, svc: 'https', state: 'open', banner: 'OpenSSL 3.0' }, { p: 8080, svc: 'http-alt', state: 'open', banner: 'Express 4.21' }] },
  { ip: '10.0.0.21', name: 'db-practice.local', os: 'Debian 12', ports: [{ p: 22, svc: 'ssh', state: 'open', banner: 'OpenSSH 9.2' }, { p: 5432, svc: 'postgresql', state: 'open', banner: 'PostgreSQL 16' }, { p: 6379, svc: 'redis', state: 'filtered', banner: 'Protected' }] },
];

const SAMPLE_PACKETS = [
  { id: 1, time: '0.0012', src: '10.0.0.99', dst: '10.0.0.12', proto: 'TCP', len: 74, info: '54122 -> 80 [SYN] Seq=0 Win=64240', payload: '45 00 00 3c 1c 46 40 00 40 06 b1 e6 0a 00 00 63 0a 00 00 0c' },
  { id: 2, time: '0.0028', src: '10.0.0.12', dst: '10.0.0.99', proto: 'TCP', len: 74, info: '80 -> 54122 [SYN, ACK] Seq=0 Ack=1', payload: '45 00 00 3c 00 00 40 00 40 06 cd 2c 0a 00 00 0c 0a 00 00 63' },
  { id: 3, time: '0.0041', src: '10.0.0.99', dst: '10.0.0.5', proto: 'DNS', len: 68, info: 'Standard query A web-sandbox.local', payload: 'aa bb 01 00 00 01 00 00 00 00 00 00 0b 77 65 62 2d 73 61 6e 64 62 6f 78' },
  { id: 4, time: '0.0085', src: '10.0.0.99', dst: '10.0.0.12', proto: 'HTTP', len: 186, info: 'GET /robots.txt HTTP/1.1', payload: '47 45 54 20 2f 72 6f 62 6f 74 73 2e 74 78 74 20 48 54 54 50 2f 31 2e 31' },
  { id: 5, time: '0.0114', src: '10.0.0.12', dst: '10.0.0.99', proto: 'HTTP', len: 242, info: 'HTTP/1.1 200 OK (text/plain)', payload: '55 73 65 72 2d 61 67 65 6e 74 3a 20 2a 0a 44 69 73 61 6c 6c 6f 77 3a 20 2f 73 65 63 72 65 74' },
];

const WORDLIST = ['password', 'admin', 'proanos', '123456', 'qwerty', 'letmein', 'security', 'cyber', 'linux', 'shadow', 'welcome', 'dragon', 'root', 'hunter2', 'sandbox'];

const CTF_CHALLENGES = [
  {
    id: 'b64',
    title: '01. Encoded Dispatch',
    prompt: 'Decode this Base64 string to recover the flag: UHJvYW5PU3tiYXNlNjRfZGVjb2RlZH0=',
    hint: 'Use the Encoders tab -> Base64 Decode.',
    flag: 'ProanOS{base64_decoded}',
  },
  {
    id: 'rot13',
    title: '02. Caesar Shift',
    prompt: 'Rotate this ROT13 message back to plaintext: CebnaBF{ebg13_pvcure_fbyirq}',
    hint: 'ROT13 is symmetric — run it twice to reveal the text.',
    flag: 'ProanOS{rot13_cipher_solved}',
  },
  {
    id: 'hash',
    title: '03. Weak MD5 Digest',
    prompt: 'Crack this practice MD5 hash using the Hash Lab wordlist: ' + md5Text('proanos'),
    hint: 'Submit the plaintext word inside the format ProanOS{word}.',
    flag: 'ProanOS{proanos}',
  },
  {
    id: 'magic',
    title: '04. Binary Magic',
    prompt: 'What 4-byte ASCII magic signature starts every Linux ELF binary (e.g. 7f 45 4c 46)?',
    hint: 'Flag format: ProanOS{XYZ} with the 3 letters after 0x7F.',
    flag: 'ProanOS{ELF}',
  },
];

function rot13(str: string): string {
  return str.replace(/[a-zA-Z]/g, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function xorText(str: string, key: string): string {
  if (!key) return str;
  return Array.from(str)
    .map((ch, i) => (ch.charCodeAt(0) ^ key.charCodeAt(i % key.length)).toString(16).padStart(2, '0'))
    .join(' ');
}

export function SecurityLabApp() {
  const [tab, setTab] = useState<LabTab>('scanner');

  // Scanner
  const [scanTarget, setScanTarget] = useState('10.0.0.0/24');
  const [scanResults, setScanResults] = useState<typeof SAMPLE_HOSTS>([]);

  // Packets
  const [pktFilter, setPktFilter] = useState('');
  const [selectedPkt, setSelectedPkt] = useState(SAMPLE_PACKETS[0]);

  // Hash Lab
  const [hashInput, setHashInput] = useState('proanos');
  const [computed, setComputed] = useState<{ md5: string; sha1: string; sha256: string } | null>(null);
  const [lookupHash, setLookupHash] = useState(md5Text('proanos'));
  const [crackOut, setCrackOut] = useState('');

  // Encoders
  const [encInput, setEncInput] = useState('UHJvYW5PU3tiYXNlNjRfZGVjb2RlZH0=');
  const [xorKey, setXorKey] = useState('key');
  const [encOutput, setEncOutput] = useState('');

  // Hex & Magic
  const [hexPath, setHexPath] = useState('/home/user/Samples/sample-linux.AppImage');
  const [hexDump, setHexDump] = useState('');
  const [magicInfo, setMagicInfo] = useState('');
  const [stringsList, setStringsList] = useState<string[]>([]);

  // Regex
  const [regexPat, setRegexPat] = useState('\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b');
  const [regexText, setRegexText] = useState('Traffic logged from 10.0.0.5 to 10.0.0.12 and gateway 192.168.1.1');

  // Password
  const [pwTest, setPwTest] = useState('');

  // CTF
  const [ctfInputs, setCtfInputs] = useState<Record<string, string>>({});
  const [solved, setSolved] = useState<Record<string, boolean>>({});
  const [hintsShown, setHintsShown] = useState<Record<string, boolean>>({});

  const runScan = () => {
    const matches = scanTarget.includes('/')
      ? SAMPLE_HOSTS
      : SAMPLE_HOSTS.filter((h) => h.ip.includes(scanTarget.trim()) || h.name.includes(scanTarget.trim()));
    setScanResults(matches);
  };

  const generateHashes = async () => {
    setComputed({
      md5: md5Text(hashInput),
      sha1: await sha1Text(hashInput),
      sha256: await sha256Text(hashInput),
    });
  };

  const runWordlistCrack = async () => {
    const target = lookupHash.trim().toLowerCase();
    for (const word of WORDLIST) {
      if (md5Text(word) === target || (await sha1Text(word)) === target || (await sha256Text(word)) === target) {
        setCrackOut(`Match found in practice wordlist: "${word}"`);
        return;
      }
    }
    setCrackOut('No match in the 15-word practice dictionary.');
  };

  const inspectVfsHex = async () => {
    try {
      const bytes = await vfsReadBytes(hexPath);
      const magic = detectMagic(bytes);
      setMagicInfo(`${magic.match} (${magic.hex}) · ${magic.platform}`);
      setHexDump(formatHexDump(bytes, 1024));
      setStringsList(extractStrings(bytes, 4, 40));
    } catch (err) {
      setMagicInfo(err instanceof Error ? err.message : 'Unable to read file.');
      setHexDump('');
      setStringsList([]);
    }
  };

  const regexMatches = useMemo(() => {
    try {
      const re = new RegExp(regexPat, 'g');
      return Array.from(regexText.matchAll(re), (m) => m[0]);
    } catch {
      return ['Invalid regex pattern'];
    }
  }, [regexPat, regexText]);

  const pwAnalysis = useMemo(() => {
    let pool = 0;
    if (/[a-z]/.test(pwTest)) pool += 26;
    if (/[A-Z]/.test(pwTest)) pool += 26;
    if (/[0-9]/.test(pwTest)) pool += 10;
    if (/[^a-zA-Z0-9]/.test(pwTest)) pool += 32;
    const entropy = pwTest.length && pool ? Math.round(pwTest.length * Math.log2(pool)) : 0;
    const label = entropy < 35 ? 'Weak' : entropy < 60 ? 'Moderate' : entropy < 80 ? 'Strong' : 'Very Strong';
    return { entropy, label };
  }, [pwTest]);

  const hashTypes = identifyHash(lookupHash);

  const tabs: Array<{ id: LabTab; label: string }> = [
    { id: 'scanner', label: 'Network Lab' },
    { id: 'packets', label: 'Packets' },
    { id: 'hashes', label: 'Hash Lab' },
    { id: 'encoders', label: 'Encoders' },
    { id: 'hex', label: 'Hex & Magic' },
    { id: 'regex', label: 'Regex' },
    { id: 'password', label: 'Password' },
    { id: 'ctf', label: 'CTF Practice' },
  ];

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs">
      <div className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-between shrink-0">
        <span>Educational Sandbox — All scans, packets, and targets operate strictly on local simulated data.</span>
        <span className="tabular-nums font-medium">{Object.values(solved).filter(Boolean).length}/{CTF_CHALLENGES.length} CTF solved</span>
      </div>

      <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-200 dark:border-white/10 overflow-x-auto shrink-0">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors ${
              tab === t.id
                ? 'bg-red-600 text-white font-medium'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto os-scroll p-4 allow-select">
        {tab === 'scanner' && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <input
                value={scanTarget}
                onChange={(e) => setScanTarget(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono"
              />
              <button onClick={runScan} className="px-4 py-2 rounded-lg bg-red-600 text-white font-medium hover:bg-red-500">
                Scan Lab Subnet
              </button>
            </div>
            <div className="space-y-3">
              {scanResults.map((h) => (
                <div key={h.ip} className="p-4 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/60 dark:bg-slate-950/40">
                  <div className="font-semibold">{h.name} <span className="font-mono text-slate-500 ml-2">{h.ip} · {h.os}</span></div>
                  <table className="w-full mt-2 font-mono text-[11px]">
                    <tbody>
                      {h.ports.map((p) => (
                        <tr key={p.p} className="border-t border-slate-200/60 dark:border-white/5">
                          <td className="py-1 w-20">{p.p}/tcp</td>
                          <td className="py-1 w-20 text-emerald-600 dark:text-emerald-400">{p.state}</td>
                          <td className="py-1 w-28">{p.svc}</td>
                          <td className="py-1 text-slate-500">{p.banner}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
              {scanResults.length === 0 && <div className="text-slate-500">Try scanning 10.0.0.0/24 or 10.0.0.12.</div>}
            </div>
          </div>
        )}

        {tab === 'packets' && (
          <div className="space-y-3">
            <input
              value={pktFilter}
              onChange={(e) => setPktFilter(e.target.value)}
              placeholder="Filter by protocol or IP (e.g. HTTP, DNS, 10.0.0.12)"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10"
            />
            <table className="w-full font-mono text-[11px] border-collapse">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                  <th className="py-1.5 px-2">No.</th>
                  <th className="py-1.5 px-2">Time</th>
                  <th className="py-1.5 px-2">Source</th>
                  <th className="py-1.5 px-2">Destination</th>
                  <th className="py-1.5 px-2">Proto</th>
                  <th className="py-1.5 px-2">Info</th>
                </tr>
              </thead>
              <tbody>
                {SAMPLE_PACKETS.filter((p) => JSON.stringify(p).toLowerCase().includes(pktFilter.toLowerCase())).map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => setSelectedPkt(p)}
                    className={`cursor-pointer border-b border-slate-100 dark:border-white/5 ${selectedPkt.id === p.id ? 'bg-red-600/15' : 'hover:bg-slate-100 dark:hover:bg-white/5'}`}
                  >
                    <td className="py-1.5 px-2 tabular-nums">{p.id}</td>
                    <td className="py-1.5 px-2 tabular-nums">{p.time}</td>
                    <td className="py-1.5 px-2">{p.src}</td>
                    <td className="py-1.5 px-2">{p.dst}</td>
                    <td className="py-1.5 px-2 font-semibold">{p.proto}</td>
                    <td className="py-1.5 px-2">{p.info}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px]">
              <div className="text-slate-400 mb-1">Frame #{selectedPkt.id} Bytes ({selectedPkt.len} bytes)</div>
              {selectedPkt.payload}
            </div>
          </div>
        )}

        {tab === 'hashes' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <h4 className="font-semibold">Generate Hashes</h4>
              <input value={hashInput} onChange={(e) => setHashInput(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
              <button onClick={generateHashes} className="px-4 py-1.5 rounded-lg bg-red-600 text-white font-medium">Compute</button>
              {computed && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono text-[11px] space-y-1 break-all">
                  <div><span className="text-slate-500">MD5: </span>{computed.md5}</div>
                  <div><span className="text-slate-500">SHA-1: </span>{computed.sha1}</div>
                  <div><span className="text-slate-500">SHA-256: </span>{computed.sha256}</div>
                </div>
              )}
            </div>
            <div className="space-y-2">
              <h4 className="font-semibold">Identify & Practice Wordlist</h4>
              <input value={lookupHash} onChange={(e) => setLookupHash(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
              <div className="text-[11px] text-slate-500">
                Detected: {hashTypes.map((h) => `${h.type} (${h.confidence})`).join(' · ')}
              </div>
              <button onClick={runWordlistCrack} className="px-4 py-1.5 rounded-lg bg-slate-800 dark:bg-white/10 text-white font-medium">
                Test Practice Wordlist
              </button>
              {crackOut && <div className="p-2.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 font-mono text-[11px]">{crackOut}</div>}
            </div>
          </div>
        )}

        {tab === 'encoders' && (
          <div className="space-y-3">
            <textarea value={encInput} onChange={(e) => setEncInput(e.target.value)} rows={3} className="w-full p-3 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setEncOutput(btoa(encInput))} className="px-3 py-1.5 rounded bg-white/10 border border-slate-200 dark:border-white/10">Base64 Encode</button>
              <button onClick={() => { try { setEncOutput(atob(encInput.trim())); } catch { setEncOutput('Invalid Base64'); } }} className="px-3 py-1.5 rounded bg-white/10 border border-slate-200 dark:border-white/10">Base64 Decode</button>
              <button onClick={() => setEncOutput(encodeURIComponent(encInput))} className="px-3 py-1.5 rounded bg-white/10 border border-slate-200 dark:border-white/10">URL Encode</button>
              <button onClick={() => setEncOutput(decodeURIComponent(encInput))} className="px-3 py-1.5 rounded bg-white/10 border border-slate-200 dark:border-white/10">URL Decode</button>
              <button onClick={() => setEncOutput(rot13(encInput))} className="px-3 py-1.5 rounded bg-white/10 border border-slate-200 dark:border-white/10">ROT13</button>
              <input value={xorKey} onChange={(e) => setXorKey(e.target.value)} placeholder="XOR key" className="w-20 px-2 py-1 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
              <button onClick={() => setEncOutput(xorText(encInput, xorKey))} className="px-3 py-1.5 rounded bg-red-600 text-white">XOR Hex</button>
            </div>
            <pre className="p-3 rounded-lg bg-slate-950 text-emerald-300 font-mono text-[11px] min-h-[70px] whitespace-pre-wrap break-all">{encOutput}</pre>
          </div>
        )}

        {tab === 'hex' && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <input value={hexPath} onChange={(e) => setHexPath(e.target.value)} className="flex-1 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
              <button onClick={inspectVfsHex} className="px-4 py-1.5 rounded-lg bg-red-600 text-white font-medium">Analyze</button>
            </div>
            {magicInfo && <div className="font-mono text-[11px] text-sky-500">{magicInfo}</div>}
            {hexDump && <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto">{hexDump}</pre>}
            {stringsList.length > 0 && (
              <div>
                <div className="font-semibold mb-1">Extracted Strings</div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono text-[11px] max-h-40 overflow-y-auto os-scroll">
                  {stringsList.join('\n')}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'regex' && (
          <div className="space-y-3">
            <input value={regexPat} onChange={(e) => setRegexPat(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
            <textarea value={regexText} onChange={(e) => setRegexText(e.target.value)} rows={4} className="w-full p-3 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
            <div className="text-slate-500">Matches ({regexMatches.length}):</div>
            <div className="p-3 rounded-lg bg-slate-950 text-emerald-300 font-mono text-[11px]">{regexMatches.join(', ') || '(none)'}</div>
          </div>
        )}

        {tab === 'password' && (
          <div className="space-y-3 max-w-md">
            <input type="text" value={pwTest} onChange={(e) => setPwTest(e.target.value)} placeholder="Enter a sample password to analyze locally..." className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
            <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                style={{ width: `${Math.min(100, (pwAnalysis.entropy / 100) * 100)}%` }}
                className={`h-full transition-all ${pwAnalysis.entropy < 35 ? 'bg-rose-500' : pwAnalysis.entropy < 60 ? 'bg-amber-500' : 'bg-emerald-500'}`}
              />
            </div>
            <div className="tabular-nums">Strength: <strong>{pwAnalysis.label}</strong> · Estimated entropy: {pwAnalysis.entropy} bits</div>
          </div>
        )}

        {tab === 'ctf' && (
          <div className="space-y-3">
            {CTF_CHALLENGES.map((c) => (
              <div key={c.id} className="p-4 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold">{c.title}</h4>
                  <span className={solved[c.id] ? 'text-emerald-500 font-medium' : 'text-slate-500'}>{solved[c.id] ? 'Solved' : 'Unsolved'}</span>
                </div>
                <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all">{c.prompt}</p>
                <div className="flex gap-2">
                  <input
                    value={ctfInputs[c.id] || ''}
                    onChange={(e) => setCtfInputs((p) => ({ ...p, [c.id]: e.target.value }))}
                    placeholder="ProanOS{...}"
                    className="flex-1 px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 font-mono"
                  />
                  <button
                    onClick={() => {
                      const ok = (ctfInputs[c.id] || '').trim() === c.flag;
                      setSolved((p) => ({ ...p, [c.id]: ok }));
                    }}
                    className="px-3 py-1.5 rounded bg-red-600 text-white font-medium"
                  >
                    Verify
                  </button>
                  <button onClick={() => setHintsShown((p) => ({ ...p, [c.id]: !p[c.id] }))} className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/10">
                    Hint
                  </button>
                </div>
                {hintsShown[c.id] && <div className="text-[11px] text-amber-500">{c.hint}</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
