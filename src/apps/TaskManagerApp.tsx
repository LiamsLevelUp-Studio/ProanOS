import { useMemo, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity,
  Cpu,
  HardDrive,
  History,
  ListChecks,
  MemoryStick,
  Monitor,
  Play,
  Plus,
  Power,
  RotateCw,
  Search,
  Server,
  Shield,
  Square,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { APP_CATALOG, formatBytes } from '../os/constants';
import { AppIcon } from '../os/AppIcon';
import { useOs } from '../os/OsContext';
import { useRealSystemStats } from '../os/useRealSystemStats';
import type { AppId } from '../os/types';

type TmTab = 'processes' | 'performance' | 'history' | 'startup' | 'users' | 'details' | 'services';
type PerfMetric = 'cpu' | 'memory' | 'disk' | 'wifi' | 'gpu';

function formatUptime(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface ServiceItem {
  id: string;
  pid: number;
  name: string;
  description: string;
  status: 'Running' | 'Stopped';
  group: string;
}

const INITIAL_SERVICES: ServiceItem[] = [
  { id: 'vfs-indexeddb', pid: 412, name: 'ProanVFS', description: 'IndexedDB persistent file system engine', status: 'Running', group: 'Core' },
  { id: 'proanweb-proxy', pid: 508, name: 'ProanWebProxy', description: 'Server-side web proxy & embed detector', status: 'Running', group: 'Network' },
  { id: 'license-service', pid: 524, name: 'LicenseSvc', description: 'Single-use license validation service', status: 'Running', group: 'Security' },
  { id: 'ai-gateway', pid: 610, name: 'GeminiGateway', description: 'Server-side Gemini coding assistant API', status: 'Running', group: 'AI' },
  { id: 'window-manager', pid: 220, name: 'DesktopWM', description: 'Window compositor, tiling & Alt+Tab', status: 'Running', group: 'UI' },
  { id: 'audio-engine', pid: 344, name: 'AudioSrv', description: 'HTML5 audio/video playback subsystem', status: 'Running', group: 'Media' },
  { id: 'security-sandbox', pid: 702, name: 'SecSandbox', description: 'Isolated iframe & .posapp execution guard', status: 'Running', group: 'Security' },
];

const BACKGROUND_PROCS = [
  { pid: 104, name: 'ProanOS Kernel & Event Loop', desc: 'Core UI scheduler and timer host', cpuMul: 0.25, memShare: 0.28 },
  { pid: 118, name: 'Window Compositor (GPU)', desc: 'Glassmorphism blur & animation layer', cpuMul: 0.18, memShare: 0.16 },
  { pid: 142, name: 'IndexedDB Storage Host', desc: 'Virtual file system persistence worker', cpuMul: 0.08, memShare: 0.12 },
  { pid: 156, name: 'Network Telemetry Agent', desc: 'Connection quality & RTT monitor', cpuMul: 0.05, memShare: 0.05 },
  { pid: 174, name: 'Security & Sandbox Broker', desc: 'Cross-origin isolation & permissions', cpuMul: 0.04, memShare: 0.06 },
];

export function TaskManagerApp() {
  const {
    windows,
    users,
    currentUser,
    settings,
    closeWindow,
    focusWindow,
    openApp,
    updateSettings,
    logout,
    notify,
  } = useOs();
  const specs = useRealSystemStats(1400);

  const [tab, setTab] = useState<TmTab>('processes');
  const [perfMetric, setPerfMetric] = useState<PerfMetric>('cpu');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'cpu' | 'mem'>('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [selectedPid, setSelectedPid] = useState<string | null>(null);
  const [showRunModal, setShowRunModal] = useState(false);
  const [runInput, setRunInput] = useState('terminal');
  const [services, setServices] = useState<ServiceItem[]>(INITIAL_SERVICES);
  const [historyResetTs, setHistoryResetTs] = useState<number>(Date.now());

  const totalHeap = specs.heapUsedMb ?? 124;

  // Map open windows as real Apps rows
  const appProcesses = useMemo(() => {
    const shareCount = Math.max(1, windows.length);
    return windows.map((w, idx) => {
      const cpu = Number(((specs.cpuLoadPct * 0.4) / shareCount + (idx % 3) * 0.4).toFixed(1));
      const mem = Number((((totalHeap * 0.35) / shareCount) + (idx % 4) * 6.4).toFixed(1));
      return {
        id: w.id,
        pid: 1000 + idx * 12,
        name: w.title,
        appId: w.appId,
        status: w.minimized ? 'Suspended (Minimized)' : 'Running',
        cpu,
        mem,
        disk: idx === 0 ? Number((specs.vfsBytes / 1048576).toFixed(2)) : 0,
        net: w.appId === 'browser' && specs.network.online ? Number(((specs.network.downlinkMbps ?? 12) * 0.08).toFixed(2)) : 0,
        gpu: Number((specs.gpuFps > 0 ? (w.minimized ? 0 : 1.2 + (idx % 3) * 0.8) : 0).toFixed(1)),
        power: w.minimized ? 'Very low' : cpu > 4 ? 'Moderate' : 'Low',
      };
    });
  }, [windows, specs.cpuLoadPct, specs.vfsBytes, specs.network.online, specs.network.downlinkMbps, specs.gpuFps, totalHeap]);

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = appProcesses.filter((p) => !q || p.name.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      const cmp = sortBy === 'name' ? a.name.localeCompare(b.name) : sortBy === 'cpu' ? a.cpu - b.cpu : a.mem - b.mem;
      return sortAsc ? cmp : -cmp;
    });
  }, [appProcesses, search, sortBy, sortAsc]);

  const handleSort = (col: 'name' | 'cpu' | 'mem') => {
    if (sortBy === col) setSortAsc((a) => !a);
    else {
      setSortBy(col);
      setSortAsc(col === 'name');
    }
  };

  const handleEndSelected = () => {
    if (!selectedPid) return;
    const match = appProcesses.find((p) => p.id === selectedPid);
    if (match) {
      closeWindow(match.id);
      setSelectedPid(null);
      notify('Task Ended', `Closed "${match.name}".`, 'info');
    }
  };

  const handleRunNewTask = (e: React.FormEvent) => {
    e.preventDefault();
    const q = runInput.trim().toLowerCase();
    const app = APP_CATALOG.find((a) => a.id === q || a.name.toLowerCase().includes(q));
    if (app) {
      openApp(app.id);
      setShowRunModal(false);
    } else {
      notify('Run Task', `Could not find app "${runInput}". Try terminal, files, browser, editor, or settings.`, 'warning');
    }
  };

  const startupApps = settings.startupApps || [];
  const toggleStartup = (appId: AppId) => {
    const exists = startupApps.includes(appId);
    const next = exists ? startupApps.filter((id) => id !== appId) : [...startupApps, appId];
    updateSettings({ startupApps: next });
  };

  const toggleService = (id: string) => {
    setServices((prev) =>
      prev.map((s) => (s.id === id ? { ...s, status: s.status === 'Running' ? 'Stopped' : 'Running' } : s)),
    );
  };

  const navItems: Array<{ id: TmTab; label: string; icon: React.ReactNode }> = [
    { id: 'processes', label: 'Processes', icon: <Activity size={15} /> },
    { id: 'performance', label: 'Performance', icon: <Cpu size={15} /> },
    { id: 'history', label: 'App history', icon: <History size={15} /> },
    { id: 'startup', label: 'Startup apps', icon: <Power size={15} /> },
    { id: 'users', label: 'Users', icon: <Users size={15} /> },
    { id: 'details', label: 'Details', icon: <ListChecks size={15} /> },
    { id: 'services', label: 'Services', icon: <Server size={15} /> },
  ];

  const makeChartData = (arr: number[]) => arr.map((v, i) => ({ t: i, v }));

  const perfMeta: Record<PerfMetric, { title: string; subtitle: string; color: string; value: string; data: number[] }> = {
    cpu: {
      title: 'CPU',
      subtitle: `${specs.cpuCores} Logical Processors`,
      color: '#dc2626',
      value: `${specs.cpuLoadPct}%`,
      data: specs.cpuHistory,
    },
    memory: {
      title: 'Memory',
      subtitle: specs.memoryTotalGb ? `${specs.memoryTotalGb} GB Device RAM` : 'JS Heap Telemetry',
      color: '#e11d48',
      value: `${specs.memoryUsedPct}%`,
      data: specs.memoryHistory,
    },
    disk: {
      title: 'Disk (IndexedDB)',
      subtitle: specs.storageQuotaBytes ? `${formatBytes(specs.storageQuotaBytes)} Quota` : 'Browser Storage',
      color: '#f59e0b',
      value: `${specs.vfsFileCount} files`,
      data: specs.diskHistory,
    },
    wifi: {
      title: 'Wi-Fi',
      subtitle: specs.network.online ? `${specs.network.effectiveType.toUpperCase()} Connected` : 'Offline',
      color: '#10b981',
      value: specs.network.downlinkMbps ? `${specs.network.downlinkMbps} Mbps` : specs.network.online ? 'Online' : 'Off',
      data: specs.networkHistory,
    },
    gpu: {
      title: 'GPU',
      subtitle: specs.gpuRenderer.slice(0, 32),
      color: '#a855f7',
      value: `${specs.gpuFps} FPS`,
      data: specs.gpuHistory,
    },
  };

  const activePerf = perfMeta[perfMetric];

  return (
    <div className="flex h-full bg-white dark:bg-[#0e1015] text-slate-900 dark:text-slate-100 text-xs select-none">
      {/* Windows 11 Left Navigation Rail */}
      <aside className="w-44 shrink-0 border-r border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-[#0a0c10] p-2 flex flex-col gap-0.5">
        {navItems.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-colors whitespace-nowrap ${
                active
                  ? 'bg-red-600/15 text-red-600 dark:text-red-400 font-medium'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-white/5'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Action Bar */}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-white/10 shrink-0">
          <h3 className="text-sm font-semibold capitalize">
            {tab === 'history' ? 'App history' : tab === 'startup' ? 'Startup apps' : tab}
          </h3>

          <div className="flex items-center gap-2">
            {(tab === 'processes' || tab === 'details') && (
              <>
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Type a name or PID..."
                    className="w-44 pl-7 pr-2 py-1 rounded-md bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-[11px] focus:outline-none focus:ring-1 focus:ring-red-500 allow-select"
                  />
                </div>
                <button
                  onClick={() => setShowRunModal(true)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/10 whitespace-nowrap"
                >
                  <Plus size={12} /> Run new task
                </button>
                <button
                  disabled={!selectedPid}
                  onClick={handleEndSelected}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 text-white disabled:opacity-35 hover:bg-red-500 whitespace-nowrap"
                >
                  <Square size={10} /> End task
                </button>
              </>
            )}
            {tab === 'history' && (
              <button
                onClick={() => setHistoryResetTs(Date.now())}
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/10"
              >
                Delete usage history
              </button>
            )}
          </div>
        </div>

        {/* Tab Body */}
        <div className="flex-1 min-h-0 overflow-auto os-scroll">
          {/* PROCESSES */}
          {tab === 'processes' && (
            <table className="w-full border-collapse tabular-nums">
              <thead className="sticky top-0 bg-slate-50 dark:bg-[#13161d] border-b border-slate-200 dark:border-white/10 text-[11px] text-slate-500">
                <tr>
                  <th onClick={() => handleSort('name')} className="py-2 px-4 text-left font-medium cursor-pointer hover:text-slate-200">Name</th>
                  <th className="py-2 px-2 text-left font-medium">Status</th>
                  <th onClick={() => handleSort('cpu')} className="py-2 px-2 text-right font-medium cursor-pointer hover:text-slate-200">
                    CPU ({specs.cpuLoadPct}%)
                  </th>
                  <th onClick={() => handleSort('mem')} className="py-2 px-2 text-right font-medium cursor-pointer hover:text-slate-200">
                    Memory ({specs.memoryUsedPct}%)
                  </th>
                  <th className="py-2 px-2 text-right font-medium">Disk</th>
                  <th className="py-2 px-2 text-right font-medium">Network</th>
                  <th className="py-2 px-2 text-right font-medium">GPU</th>
                  <th className="py-2 px-4 text-right font-medium">Power</th>
                </tr>
              </thead>
              <tbody>
                <tr className="bg-slate-100/70 dark:bg-white/5 text-[11px] font-semibold text-slate-500">
                  <td colSpan={8} className="py-1.5 px-4">Apps ({filteredApps.length})</td>
                </tr>
                {filteredApps.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => setSelectedPid(p.id)}
                    onDoubleClick={() => focusWindow(p.id)}
                    className={`border-b border-slate-100 dark:border-white/5 cursor-default ${
                      selectedPid === p.id ? 'bg-red-600/18' : 'hover:bg-slate-100/70 dark:hover:bg-white/5'
                    }`}
                  >
                    <td className="py-2 px-4 font-medium">
                      <div className="flex items-center gap-2">
                        <AppIcon appId={p.appId} size="sm" bare className="opacity-85" />
                        <span className="truncate max-w-[210px]">{p.name}</span>
                      </div>
                    </td>
                    <td className="py-2 px-2 text-[11px] text-slate-500">{p.status}</td>
                    <td className={`py-2 px-2 text-right font-mono ${p.cpu > 10 ? 'bg-red-500/20' : 'bg-red-500/5'}`}>{p.cpu}%</td>
                    <td className="py-2 px-2 text-right font-mono bg-amber-500/8">{p.mem} MB</td>
                    <td className="py-2 px-2 text-right font-mono">{p.disk} MB</td>
                    <td className="py-2 px-2 text-right font-mono">{p.net} Mbps</td>
                    <td className="py-2 px-2 text-right font-mono">{p.gpu}%</td>
                    <td className="py-2 px-4 text-right text-[11px] text-slate-500">{p.power}</td>
                  </tr>
                ))}

                <tr className="bg-slate-100/70 dark:bg-white/5 text-[11px] font-semibold text-slate-500">
                  <td colSpan={8} className="py-1.5 px-4">Background processes ({BACKGROUND_PROCS.length})</td>
                </tr>
                {BACKGROUND_PROCS.map((bp) => (
                  <tr key={bp.pid} className="border-b border-slate-100 dark:border-white/5 text-slate-600 dark:text-slate-300">
                    <td className="py-1.5 px-4 truncate">{bp.name}</td>
                    <td className="py-1.5 px-2 text-[11px] text-slate-500">Running</td>
                    <td className="py-1.5 px-2 text-right font-mono">{(specs.cpuLoadPct * bp.cpuMul).toFixed(1)}%</td>
                    <td className="py-1.5 px-2 text-right font-mono">{(totalHeap * bp.memShare).toFixed(1)} MB</td>
                    <td className="py-1.5 px-2 text-right font-mono">0 MB</td>
                    <td className="py-1.5 px-2 text-right font-mono">0 Mbps</td>
                    <td className="py-1.5 px-2 text-right font-mono">0%</td>
                    <td className="py-1.5 px-4 text-right text-[11px] text-slate-500">Very low</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {/* PERFORMANCE */}
          {tab === 'performance' && (
            <div className="flex h-full min-h-[380px]">
              <div className="w-52 shrink-0 border-r border-slate-200 dark:border-white/10 p-2 space-y-1.5 overflow-y-auto os-scroll">
                {(['cpu', 'memory', 'disk', 'wifi', 'gpu'] as PerfMetric[]).map((m) => {
                  const meta = perfMeta[m];
                  const active = perfMetric === m;
                  return (
                    <button
                      key={m}
                      onClick={() => setPerfMetric(m)}
                      className={`w-full p-2 rounded-lg text-left border transition-colors ${
                        active
                          ? 'bg-red-600/12 border-red-500/40'
                          : 'border-transparent hover:bg-slate-100 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold flex items-center gap-1.5">
                          {m === 'cpu' && <Cpu size={13} />}
                          {m === 'memory' && <MemoryStick size={13} />}
                          {m === 'disk' && <HardDrive size={13} />}
                          {m === 'wifi' && <Wifi size={13} />}
                          {m === 'gpu' && <Monitor size={13} />}
                          {meta.title}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">{meta.value}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">{meta.subtitle}</div>
                      <div className="h-9 mt-1.5">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={makeChartData(meta.data)}>
                            <Area type="monotone" dataKey="v" stroke={meta.color} fill={meta.color} fillOpacity={0.18} strokeWidth={1.5} isAnimationActive={false} />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex-1 min-w-0 p-5 flex flex-col gap-4 overflow-y-auto os-scroll">
                <div className="flex items-baseline justify-between gap-4">
                  <div>
                    <h4 className="text-lg font-semibold">{activePerf.title}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">{activePerf.subtitle}</p>
                  </div>
                  <div className="text-xs text-slate-500 font-mono">{specs.platform}</div>
                </div>

                <div className="h-48 p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/40 dark:bg-black/20">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={makeChartData(activePerf.data)}>
                      <XAxis dataKey="t" hide />
                      <YAxis domain={[0, 100]} width={32} fontSize={10} />
                      <Tooltip />
                      <Area type="monotone" dataKey="v" stroke={activePerf.color} fill={activePerf.color} fillOpacity={0.22} strokeWidth={2} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-1 tabular-nums">
                  {perfMetric === 'cpu' && (
                    <>
                      <div><div className="text-slate-500">Utilization</div><div className="text-xl font-semibold mt-0.5">{specs.cpuLoadPct}%</div></div>
                      <div><div className="text-slate-500">Logical processors</div><div className="text-xl font-semibold mt-0.5">{specs.cpuCores}</div></div>
                      <div><div className="text-slate-500">Processes</div><div className="text-xl font-semibold mt-0.5">{windows.length + BACKGROUND_PROCS.length}</div></div>
                      <div><div className="text-slate-500">Up time</div><div className="text-base font-mono font-semibold mt-0.5">{formatUptime(specs.uptimeSeconds)}</div></div>
                      <div><div className="text-slate-500">Display Hz / FPS</div><div className="text-base font-mono font-semibold mt-0.5">{specs.gpuFps} FPS</div></div>
                      <div><div className="text-slate-500">Battery</div><div className="text-base font-mono font-semibold mt-0.5">{specs.battery.supported ? `${specs.battery.level}% ${specs.battery.charging ? '(Charging)' : ''}` : 'AC / Unknown'}</div></div>
                    </>
                  )}
                  {perfMetric === 'memory' && (
                    <>
                      <div><div className="text-slate-500">Device RAM</div><div className="text-xl font-semibold mt-0.5">{specs.memoryTotalGb ? `${specs.memoryTotalGb} GB` : 'Hidden by browser'}</div></div>
                      <div><div className="text-slate-500">JS Heap In Use</div><div className="text-xl font-semibold mt-0.5">{specs.heapUsedMb !== null ? `${specs.heapUsedMb} MB` : 'N/A'}</div></div>
                      <div><div className="text-slate-500">Heap Limit</div><div className="text-xl font-semibold mt-0.5">{specs.heapLimitMb !== null ? `${specs.heapLimitMb} MB` : 'N/A'}</div></div>
                      <div><div className="text-slate-500">Allocated Heap</div><div className="text-base font-mono font-semibold mt-0.5">{specs.heapTotalMb !== null ? `${specs.heapTotalMb} MB` : 'N/A'}</div></div>
                      <div><div className="text-slate-500">Heap Usage</div><div className="text-base font-mono font-semibold mt-0.5">{specs.memoryUsedPct}%</div></div>
                    </>
                  )}
                  {perfMetric === 'disk' && (
                    <>
                      <div><div className="text-slate-500">Browser Quota</div><div className="text-xl font-semibold mt-0.5">{specs.storageQuotaBytes ? formatBytes(specs.storageQuotaBytes) : 'Unknown'}</div></div>
                      <div><div className="text-slate-500">Browser Used</div><div className="text-xl font-semibold mt-0.5">{specs.storageUsageBytes !== null ? formatBytes(specs.storageUsageBytes) : 'Unknown'}</div></div>
                      <div><div className="text-slate-500">ProanOS VFS Files</div><div className="text-xl font-semibold mt-0.5">{specs.vfsFileCount}</div></div>
                      <div><div className="text-slate-500">ProanOS VFS Size</div><div className="text-base font-mono font-semibold mt-0.5">{formatBytes(specs.vfsBytes)}</div></div>
                    </>
                  )}
                  {perfMetric === 'wifi' && (
                    <>
                      <div><div className="text-slate-500">Status</div><div className="text-xl font-semibold mt-0.5">{specs.network.online ? 'Connected' : 'Offline'}</div></div>
                      <div><div className="text-slate-500">Connection Type</div><div className="text-base font-semibold mt-0.5 capitalize">{specs.network.type}</div></div>
                      <div><div className="text-slate-500">Effective Tier</div><div className="text-base font-mono font-semibold mt-0.5 uppercase">{specs.network.effectiveType}</div></div>
                      <div><div className="text-slate-500">Downlink Speed</div><div className="text-base font-mono font-semibold mt-0.5">{specs.network.downlinkMbps ? `${specs.network.downlinkMbps} Mbps` : 'Unavailable'}</div></div>
                      <div><div className="text-slate-500">Round-Trip Ping</div><div className="text-base font-mono font-semibold mt-0.5">{specs.network.pingMs !== null ? `${specs.network.pingMs} ms` : 'Unavailable'}</div></div>
                      <div><div className="text-slate-500">Data Saver</div><div className="text-base font-semibold mt-0.5">{specs.network.saveData ? 'On' : 'Off'}</div></div>
                      <div className="col-span-2 sm:col-span-3 text-[11px] text-slate-500">
                        Note: Web browsers hide your private Wi-Fi SSID name for security; all link status, speed, and latency values above are live from your device.
                      </div>
                    </>
                  )}
                  {perfMetric === 'gpu' && (
                    <>
                      <div className="col-span-2"><div className="text-slate-500">Renderer</div><div className="text-sm font-mono font-semibold mt-0.5 break-all">{specs.gpuRenderer}</div></div>
                      <div><div className="text-slate-500">Vendor</div><div className="text-sm font-semibold mt-0.5">{specs.gpuVendor}</div></div>
                      <div><div className="text-slate-500">Resolution</div><div className="text-base font-mono font-semibold mt-0.5">{specs.screenWidth} × {specs.screenHeight}</div></div>
                      <div><div className="text-slate-500">Scale Factor</div><div className="text-base font-mono font-semibold mt-0.5">{specs.pixelRatio}×</div></div>
                      <div><div className="text-slate-500">Live Frame Rate</div><div className="text-base font-mono font-semibold mt-0.5">{specs.gpuFps} FPS</div></div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* APP HISTORY */}
          {tab === 'history' && (
            <div className="p-4">
              <div className="text-[11px] text-slate-500 mb-3">Resource usage since {new Date(historyResetTs).toLocaleTimeString()}</div>
              <table className="w-full tabular-nums">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                    <th className="py-2 px-2 font-medium">Name</th>
                    <th className="py-2 px-2 font-medium text-right">Active Windows</th>
                    <th className="py-2 px-2 font-medium text-right">Category</th>
                    <th className="py-2 px-2 font-medium text-right">Installed</th>
                  </tr>
                </thead>
                <tbody>
                  {APP_CATALOG.filter((a) => settings.installedApps.includes(a.id)).map((a) => (
                    <tr key={a.id} className="border-b border-slate-100 dark:border-white/5">
                      <td className="py-2 px-2 flex items-center gap-2 font-medium">
                        <AppIcon appId={a.id} size="sm" bare /> {a.name}
                      </td>
                      <td className="py-2 px-2 text-right font-mono">{windows.filter((w) => w.appId === a.id).length}</td>
                      <td className="py-2 px-2 text-right text-slate-500">{a.category}</td>
                      <td className="py-2 px-2 text-right text-emerald-500">Yes</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* STARTUP APPS */}
          {tab === 'startup' && (
            <table className="w-full">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                  <th className="py-2 px-4 font-medium">Name</th>
                  <th className="py-2 px-2 font-medium">Category</th>
                  <th className="py-2 px-2 font-medium">Status</th>
                  <th className="py-2 px-2 font-medium">Startup impact</th>
                  <th className="py-2 px-4 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {APP_CATALOG.filter((a) => settings.installedApps.includes(a.id) && a.id !== 'posapp_runner').map((a) => {
                  const enabled = startupApps.includes(a.id);
                  return (
                    <tr key={a.id} className="border-b border-slate-100 dark:border-white/5">
                      <td className="py-2 px-4 flex items-center gap-2 font-medium">
                        <AppIcon appId={a.id} size="sm" bare /> {a.name}
                      </td>
                      <td className="py-2 px-2 text-slate-500">{a.category}</td>
                      <td className={`py-2 px-2 font-medium ${enabled ? 'text-emerald-500' : 'text-slate-500'}`}>{enabled ? 'Enabled' : 'Disabled'}</td>
                      <td className="py-2 px-2 text-slate-500">{['browser', 'editor', 'security'].includes(a.id) ? 'Medium' : 'Low'}</td>
                      <td className="py-2 px-4 text-right">
                        <button
                          onClick={() => toggleStartup(a.id)}
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/10"
                        >
                          {enabled ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {/* USERS */}
          {tab === 'users' && (
            <table className="w-full">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                  <th className="py-2 px-4 font-medium">User</th>
                  <th className="py-2 px-2 font-medium">Email</th>
                  <th className="py-2 px-2 font-medium">Role</th>
                  <th className="py-2 px-2 font-medium">Status</th>
                  <th className="py-2 px-4 text-right font-medium">Session</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isActive = currentUser?.username === u.username;
                  return (
                    <tr key={u.username} className="border-b border-slate-100 dark:border-white/5">
                      <td className="py-2.5 px-4 flex items-center gap-2 font-medium">
                        <span className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white" style={{ backgroundColor: u.avatarColor }}>
                          {u.displayName.slice(0, 1).toUpperCase()}
                        </span>
                        {u.displayName} ({u.username})
                      </td>
                      <td className="py-2.5 px-2 font-mono text-slate-500">{u.email || '—'}</td>
                      <td className="py-2.5 px-2">
                        <span className={`inline-flex items-center gap-1 ${u.role === 'admin' ? 'text-red-500 font-medium' : 'text-slate-500'}`}>
                          {u.role === 'admin' && <Shield size={12} />}
                          {u.role}
                        </span>
                      </td>
                      <td className="py-2.5 px-2">{isActive ? 'Active' : 'Disconnected'}</td>
                      <td className="py-2.5 px-4 text-right">
                        {isActive && (
                          <button onClick={logout} className="px-2.5 py-1 rounded border border-slate-200 dark:border-white/15 hover:bg-red-600 hover:text-white">
                            Sign out
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {/* DETAILS */}
          {tab === 'details' && (
            <table className="w-full font-mono text-[11px] tabular-nums">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                  <th className="py-2 px-4 font-medium">Name</th>
                  <th className="py-2 px-2 font-medium">PID</th>
                  <th className="py-2 px-2 font-medium">Status</th>
                  <th className="py-2 px-2 font-medium">User name</th>
                  <th className="py-2 px-2 text-right font-medium">CPU</th>
                  <th className="py-2 px-2 text-right font-medium">Working set</th>
                  <th className="py-2 px-4 font-medium">Platform</th>
                </tr>
              </thead>
              <tbody>
                {filteredApps.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => setSelectedPid(p.id)}
                    className={`border-b border-slate-100 dark:border-white/5 cursor-default ${
                      selectedPid === p.id ? 'bg-red-600/18' : 'hover:bg-slate-100/70 dark:hover:bg-white/5'
                    }`}
                  >
                    <td className="py-1.5 px-4">{p.appId}.posapp</td>
                    <td className="py-1.5 px-2">{p.pid}</td>
                    <td className="py-1.5 px-2">{p.status}</td>
                    <td className="py-1.5 px-2">{currentUser?.username || 'user'}</td>
                    <td className="py-1.5 px-2 text-right">{p.cpu}%</td>
                    <td className="py-1.5 px-2 text-right">{p.mem} MB</td>
                    <td className="py-1.5 px-4 text-slate-500">{specs.platform}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {/* SERVICES */}
          {tab === 'services' && (
            <table className="w-full">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-white/10">
                  <th className="py-2 px-4 font-medium">Name</th>
                  <th className="py-2 px-2 font-medium">PID</th>
                  <th className="py-2 px-2 font-medium">Description</th>
                  <th className="py-2 px-2 font-medium">Status</th>
                  <th className="py-2 px-2 font-medium">Group</th>
                  <th className="py-2 px-4 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {services.map((s) => (
                  <tr key={s.id} className="border-b border-slate-100 dark:border-white/5">
                    <td className="py-2 px-4 font-mono font-medium">{s.name}</td>
                    <td className="py-2 px-2 font-mono tabular-nums text-slate-500">{s.status === 'Running' ? s.pid : '—'}</td>
                    <td className="py-2 px-2 text-slate-500">{s.description}</td>
                    <td className={`py-2 px-2 font-medium ${s.status === 'Running' ? 'text-emerald-500' : 'text-slate-500'}`}>{s.status}</td>
                    <td className="py-2 px-2 text-slate-500">{s.group}</td>
                    <td className="py-2 px-4 text-right">
                      <button
                        onClick={() => toggleService(s.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/10"
                      >
                        {s.status === 'Running' ? <RotateCw size={11} /> : <Play size={11} />}
                        {s.status === 'Running' ? 'Stop' : 'Start'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Run New Task Modal */}
      {showRunModal && (
        <div
          className="fixed inset-0 z-[9600] flex items-center justify-center bg-black/45 backdrop-blur-sm"
          onClick={() => setShowRunModal(false)}
        >
          <form
            onSubmit={handleRunNewTask}
            onClick={(e) => e.stopPropagation()}
            className="w-80 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-white/15 p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-sm">Create new task</h4>
              <button type="button" onClick={() => setShowRunModal(false)}><X size={14} /></button>
            </div>
            <p className="text-[11px] text-slate-500">Type the name of a ProanOS app (terminal, files, browser, editor, security, settings).</p>
            <input
              autoFocus
              value={runInput}
              onChange={(e) => setRunInput(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-white/15 font-mono allow-select"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowRunModal(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-500">OK</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
