import { useEffect, useRef, useState } from 'react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Mic,
  MicOff,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Shield,
  Sun,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  FileType2,
  Info,
  PackageCheck,
} from 'lucide-react';
import { playSystemChime } from '../os/audio';
import { APP_CATALOG, WALLPAPERS, formatBytes } from '../os/constants';
import { AppIcon, CustomAppIcon } from '../os/AppIcon';
import { useOs } from '../os/OsContext';
import { useRealSystemStats } from '../os/useRealSystemStats';
import { vfsDelete } from '../os/vfs';
import type { AppId } from '../os/types';

type SettingsTab = 'appearance' | 'display' | 'sound' | 'network' | 'apps' | 'users' | 'associations' | 'about';

export function SettingsApp({ payload }: { payload?: Record<string, unknown> }) {
  const {
    settings,
    updateSettings,
    toggleTheme,
    users,
    currentUser,
    createUserAccount,
    removeUserAccount,
    updateUserRole,
    setUserPin,
    openApp,
    notify,
  } = useOs();
  const specs = useRealSystemStats(2500);

  const initialTab =
    typeof payload?.tab === 'string' &&
    ['appearance', 'display', 'sound', 'network', 'apps', 'users', 'associations', 'about'].includes(payload.tab)
      ? (payload.tab as SettingsTab)
      : 'appearance';

  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [newUser, setNewUser] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newKey, setNewKey] = useState('');
  const [myNewPin, setMyNewPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  // Audio devices & live mic test state
  const [speakers, setSpeakers] = useState<MediaDeviceInfo[]>([]);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState('');
  const [permStates, setPermStates] = useState<Record<string, string>>({});

  const micStreamRef = useRef<MediaStream | null>(null);
  const micRafRef = useRef<number | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);

  const loadAudioDevices = async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      setSpeakers(list.filter((d) => d.kind === 'audiooutput'));
      setMics(list.filter((d) => d.kind === 'audioinput'));
    } catch {
      // Browser restricted device enumeration
    }
  };

  const loadPermissions = async () => {
    if (!navigator.permissions?.query) return;
    const names = ['microphone', 'camera', 'notifications'] as PermissionName[];
    const next: Record<string, string> = {};
    for (const name of names) {
      try {
        const res = await navigator.permissions.query({ name });
        next[name] = res.state;
      } catch {
        next[name] = 'unknown';
      }
    }
    setPermStates(next);
  };

  const stopMicTest = () => {
    if (micRafRef.current) cancelAnimationFrame(micRafRef.current);
    micRafRef.current = null;
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (micCtxRef.current) {
      micCtxRef.current.close().catch(() => {});
      micCtxRef.current = null;
    }
    setMicTesting(false);
    setMicLevel(0);
  };

  const startMicTest = async () => {
    setMicError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone API is not available in this browser.');
      return;
    }
    try {
      const audioConstraint: MediaTrackConstraints =
        settings.micDeviceId && settings.micDeviceId !== 'default'
          ? { deviceId: { exact: settings.micDeviceId } }
          : {};
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
      micStreamRef.current = stream;

      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      micCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const gainNode = ctx.createGain();
      gainNode.gain.value = settings.micMuted ? 0 : (settings.micGain ?? 100) / 100;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(gainNode);
      gainNode.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      setMicTesting(true);
      await loadAudioDevices();
      await loadPermissions();

      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setMicLevel(Math.min(100, Math.round(rms * 280)));
        micRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch (err) {
      setMicError(err instanceof Error ? err.message : 'Microphone permission denied.');
      stopMicTest();
    }
  };

  useEffect(() => {
    if (tab === 'sound') {
      loadAudioDevices();
    } else {
      stopMicTest();
    }
    if (tab === 'network') {
      loadPermissions();
    }
  }, [tab]);

  useEffect(() => {
    return () => stopMicTest();
  }, []);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,12}$/.test(newPass)) {
      notify('Invalid PIN', 'Windows PIN must be 4 to 12 digits.', 'error');
      return;
    }
    const res = await createUserAccount(newUser, newEmail, newDisplay, newPass, newKey);
    if (res.ok) {
      setNewUser('');
      setNewEmail('');
      setNewDisplay('');
      setNewPass('');
      setNewKey('');
    } else {
      notify('Account Error', res.error || 'Could not create user.', 'error');
    }
  };

  const handleUpdateMyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setPinBusy(true);
    try {
      const res = await setUserPin(currentUser.username, myNewPin);
      if (res.ok) {
        setMyNewPin('');
        notify('Windows PIN Updated', 'Your lock screen PIN has been saved.', 'success');
      } else {
        notify('PIN Error', res.error || 'Could not update PIN.', 'error');
      }
    } finally {
      setPinBusy(false);
    }
  };

  const navItems: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'appearance', label: 'Appearance', icon: <Palette size={14} /> },
    { id: 'display', label: 'Display', icon: <Monitor size={14} /> },
    { id: 'sound', label: 'Sound & Mic', icon: <Volume2 size={14} /> },
    { id: 'network', label: 'Network & Privacy', icon: <Wifi size={14} /> },
    { id: 'apps', label: 'Installed Apps', icon: <PackageCheck size={14} /> },
    { id: 'users', label: 'Users', icon: <Users size={14} /> },
    { id: 'associations', label: 'File Associations', icon: <FileType2 size={14} /> },
    { id: 'about', label: 'About', icon: <Info size={14} /> },
  ];

  return (
    <div className="flex h-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs">
      <aside className="w-48 shrink-0 border-r border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-950/40 p-2.5 space-y-0.5 overflow-y-auto os-scroll">
        {navItems.map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`w-full flex items-center gap-2 text-left px-3 py-2 rounded-lg transition-colors whitespace-nowrap ${
              tab === item.id
                ? 'bg-red-600/15 text-red-600 dark:text-red-400 font-medium'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-white/5'
            }`}
          >
            {item.icon}
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </aside>

      <div className="flex-1 overflow-y-auto os-scroll p-6 space-y-6">
        {tab === 'appearance' && (
          <>
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-white/10">
              <div>
                <h3 className="text-sm font-semibold">Theme Mode</h3>
                <p className="text-slate-500 mt-0.5">Switch between dark and light desktop appearance.</p>
              </div>
              <button
                onClick={toggleTheme}
                className="flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/10 font-medium"
              >
                {settings.theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
                <span>{settings.theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}</span>
              </button>
            </div>

            <div>
              <h3 className="text-sm font-semibold mb-3">Desktop Wallpaper</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {WALLPAPERS.map((wp) => {
                  const active = settings.wallpaperId === wp.id;
                  return (
                    <button
                      key={wp.id}
                      onClick={() => updateSettings({ wallpaperId: wp.id })}
                      className={`group rounded-xl overflow-hidden border text-left transition-all ${
                        active ? 'ring-2 ring-red-500 border-red-500' : 'border-slate-200 dark:border-white/10 hover:border-slate-400'
                      }`}
                    >
                      <div className="aspect-video overflow-hidden bg-slate-800">
                        <img src={wp.url} alt={wp.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                      </div>
                      <div className="px-2.5 py-1.5 text-[11px] font-medium flex items-center justify-between">
                        <span>{wp.name}</span>
                        {active && <span className="text-red-500">Active</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-white/10">
              <div className="flex items-center justify-between">
                <span>Show Desktop Icons</span>
                <input
                  type="checkbox"
                  checked={settings.showDesktopIcons}
                  onChange={(e) => updateSettings({ showDesktopIcons: e.target.checked })}
                  className="w-4 h-4 accent-red-600"
                />
              </div>
              <div className="flex items-center justify-between">
                <span>Dock Size</span>
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/15 p-0.5">
                  {(['compact', 'normal', 'large'] as const).map((sz) => (
                    <button
                      key={sz}
                      onClick={() => updateSettings({ dockSize: sz })}
                      className={`px-2.5 py-1 rounded-md capitalize text-[11px] ${
                        (settings.dockSize || 'normal') === sz
                          ? 'bg-red-600 text-white'
                          : 'text-slate-500 hover:bg-slate-200/60 dark:hover:bg-white/10'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span>Reduce Motion</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings.reduceMotion)}
                  onChange={(e) => updateSettings({ reduceMotion: e.target.checked })}
                  className="w-4 h-4 accent-red-600"
                />
              </div>
            </div>
          </>
        )}

        {tab === 'display' && (
          <div className="space-y-5 max-w-lg">
            <div>
              <h3 className="text-sm font-semibold">Display & Brightness</h3>
              <p className="text-slate-500 mt-0.5">Adjust screen dimming, warm night tint, and clock format.</p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-medium">Brightness</span>
                <span className="font-mono tabular-nums">{settings.brightness ?? 100}%</span>
              </div>
              <input
                type="range"
                min={40}
                max={100}
                value={settings.brightness ?? 100}
                onChange={(e) => updateSettings({ brightness: Number(e.target.value) })}
                className="w-full accent-red-600 cursor-pointer"
              />
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">Night Light</div>
                  <div className="text-[11px] text-slate-500">Applies a warm overlay to reduce blue light at night.</div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.nightLight)}
                  onChange={(e) => updateSettings({ nightLight: e.target.checked })}
                  className="w-4 h-4 accent-red-600"
                />
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-white/10">
                <div>
                  <div className="font-medium">24-Hour Clock</div>
                  <div className="text-[11px] text-slate-500">Show system tray time in 24-hour format (e.g. 14:30).</div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings.use24HourClock)}
                  onChange={(e) => updateSettings({ use24HourClock: e.target.checked })}
                  className="w-4 h-4 accent-red-600"
                />
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-white/10 text-[11px] font-mono space-y-1.5">
              <div className="flex justify-between"><span className="text-slate-500">Resolution</span><span>{specs.screenWidth} × {specs.screenHeight}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Pixel Ratio</span><span>{specs.pixelRatio}×</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Live Frame Rate</span><span>{specs.gpuFps} FPS</span></div>
            </div>
          </div>
        )}

        {tab === 'sound' && (
          <div className="space-y-5 max-w-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">Sound & Audio Devices</h3>
                <p className="text-slate-500 mt-0.5">Configure speakers, microphone input, gain, and system sounds.</p>
              </div>
              <button
                onClick={loadAudioDevices}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/10 text-[11px]"
              >
                <RefreshCw size={12} /> Refresh Devices
              </button>
            </div>

            {/* Speaker / Output */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-4">
              <div className="flex items-center justify-between">
                <div className="font-semibold flex items-center gap-2">
                  <Volume2 size={15} className="text-red-500" /> Output (Speaker)
                </div>
                <button
                  onClick={() => playSystemChime(settings.volume, settings.muted)}
                  className="px-3 py-1 rounded-md bg-red-600 text-white text-[11px] font-medium hover:bg-red-500"
                >
                  Test Speaker
                </button>
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Output Device</label>
                <select
                  value={settings.speakerDeviceId || 'default'}
                  onChange={(e) => updateSettings({ speakerDeviceId: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10"
                >
                  <option value="default">System Default Speaker</option>
                  {speakers.map((s, idx) => (
                    <option key={s.deviceId || idx} value={s.deviceId}>
                      {s.label || `Speaker Output ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span>Master Volume</span>
                  <span className="font-mono tabular-nums">{settings.muted ? 'Muted' : `${settings.volume}%`}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    onClick={() => updateSettings({ muted: !settings.muted })}
                    className={`p-1.5 rounded-lg border border-slate-200 dark:border-white/15 ${settings.muted ? 'bg-red-600/20 text-red-500' : ''}`}
                  >
                    {settings.muted || settings.volume === 0 ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={settings.muted ? 0 : settings.volume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      updateSettings({ volume: val, muted: val === 0 });
                    }}
                    className="flex-1 accent-red-600 cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-white/10">
                <span>Notification & Alert Sounds</span>
                <input
                  type="checkbox"
                  checked={settings.notificationSounds !== false}
                  onChange={(e) => updateSettings({ notificationSounds: e.target.checked })}
                  className="w-4 h-4 accent-red-600"
                />
              </div>
            </div>

            {/* Microphone / Input */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-4">
              <div className="flex items-center justify-between">
                <div className="font-semibold flex items-center gap-2">
                  <Mic size={15} className="text-red-500" /> Input (Microphone)
                </div>
                <button
                  onClick={() => (micTesting ? stopMicTest() : startMicTest())}
                  className={`px-3 py-1 rounded-md text-[11px] font-medium ${
                    micTesting
                      ? 'bg-rose-600 text-white hover:bg-rose-500'
                      : 'border border-slate-200 dark:border-white/15 hover:bg-red-600/15 hover:text-red-500'
                  }`}
                >
                  {micTesting ? 'Stop Mic Test' : 'Test Microphone'}
                </button>
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Input Device</label>
                <select
                  value={settings.micDeviceId || 'default'}
                  onChange={(e) => {
                    updateSettings({ micDeviceId: e.target.value });
                    if (micTesting) stopMicTest();
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10"
                >
                  <option value="default">System Default Microphone</option>
                  {mics.map((m, idx) => (
                    <option key={m.deviceId || idx} value={m.deviceId}>
                      {m.label || `Microphone Input ${idx + 1}`}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-500 mt-1">
                  Device names appear after you grant microphone permission during a mic test.
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span>Input Gain</span>
                  <span className="font-mono tabular-nums">{settings.micMuted ? 'Muted' : `${settings.micGain ?? 100}%`}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    onClick={() => updateSettings({ micMuted: !settings.micMuted })}
                    className={`p-1.5 rounded-lg border border-slate-200 dark:border-white/15 ${settings.micMuted ? 'bg-red-600/20 text-red-500' : ''}`}
                  >
                    {settings.micMuted ? <MicOff size={14} /> : <Mic size={14} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={150}
                    value={settings.micMuted ? 0 : settings.micGain ?? 100}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      updateSettings({ micGain: val, micMuted: val === 0 });
                    }}
                    className="flex-1 accent-red-600 cursor-pointer"
                  />
                </div>
              </div>

              {/* Live Mic Meter */}
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span>Live Input Level</span>
                  <span className="font-mono tabular-nums">{micTesting ? `${micLevel}%` : 'Idle'}</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 via-amber-400 to-red-500 transition-[width] duration-75"
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
                {micError && <div className="text-[11px] text-rose-500 pt-1">{micError}</div>}
              </div>
            </div>
          </div>
        )}

        {tab === 'network' && (
          <div className="space-y-5 max-w-xl">
            <div>
              <h3 className="text-sm font-semibold">Network & Privacy</h3>
              <p className="text-slate-500 mt-0.5">Live connection metrics and browser hardware permission status.</p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-2 text-[11px] font-mono">
              <div className="flex justify-between"><span className="text-slate-500">Status</span><span className={specs.network.online ? 'text-emerald-500' : 'text-rose-500'}>{specs.network.online ? 'Online' : 'Offline'}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Connection Type</span><span>{specs.network.effectiveType.toUpperCase()} ({specs.network.type})</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Downlink Speed</span><span>{specs.network.downlinkMbps ? `${specs.network.downlinkMbps} Mbps` : 'Unavailable'}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Server Ping</span><span>{specs.network.pingMs !== null ? `${specs.network.pingMs} ms` : 'Measuring...'}</span></div>
              <p className="font-sans text-[10px] text-slate-500 pt-2 border-t border-slate-200 dark:border-white/10">
                Browsers hide private Wi-Fi network (SSID) names for security, so ProanOS displays real link status, speed, and latency instead.
              </p>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Device Permissions</span>
                <button onClick={loadPermissions} className="text-[11px] text-red-500 hover:underline">Refresh</button>
              </div>
              {(['microphone', 'camera', 'notifications'] as const).map((perm) => (
                <div key={perm} className="flex items-center justify-between py-1.5 border-b last:border-0 border-slate-100 dark:border-white/5">
                  <span className="capitalize">{perm}</span>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-white/10 capitalize">
                    {permStates[perm] || 'prompt'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'apps' && (
          <div className="space-y-4 max-w-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Installed Apps</h3>
                <p className="text-slate-500 mt-0.5">
                  Apps installed from downloaded <span className="font-mono">.exe</span>, <span className="font-mono">.msi</span>, <span className="font-mono">.dmg</span>, <span className="font-mono">.deb</span>, or <span className="font-mono">.apk</span> packages.
                </p>
              </div>
              <button
                onClick={() => openApp('files', { payload: { path: '/home/user/Downloads' } })}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 hover:bg-slate-100 dark:hover:bg-white/10 text-[11px] shrink-0"
              >
                Open Downloads
              </button>
            </div>

            {(settings.customApps || []).length === 0 ? (
              <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-white/15 text-center text-slate-500 space-y-1">
                <PackageCheck size={24} className="mx-auto opacity-40" />
                <div className="font-medium text-slate-700 dark:text-slate-300">No custom apps installed yet</div>
                <div className="text-[11px]">Double-click any downloaded .exe or click Install in ProanWeb Downloads to run the Setup Wizard.</div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {(settings.customApps || []).map((app) => (
                  <div
                    key={app.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <CustomAppIcon
                        name={app.name}
                        iconColor={app.iconColor}
                        iconDataUrl={app.iconDataUrl}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{app.name}</div>
                        <div className="text-[11px] text-slate-500 truncate font-mono">
                          {app.publisher} · v{app.version} · {formatBytes(app.size)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                      <button
                        onClick={() =>
                          updateSettings({
                            customApps: (settings.customApps || []).map((a) =>
                              a.id === app.id ? { ...a, desktopShortcut: !a.desktopShortcut } : a,
                            ),
                          })
                        }
                        className={`px-2 py-1 rounded border text-[11px] ${
                          app.desktopShortcut
                            ? 'border-red-500/40 bg-red-600/10 text-red-500'
                            : 'border-slate-200 dark:border-white/15 text-slate-500'
                        }`}
                      >
                        Desktop: {app.desktopShortcut ? 'On' : 'Off'}
                      </button>
                      <button
                        onClick={() =>
                          updateSettings({
                            customApps: (settings.customApps || []).map((a) =>
                              a.id === app.id ? { ...a, pinToDock: !a.pinToDock } : a,
                            ),
                          })
                        }
                        className={`px-2 py-1 rounded border text-[11px] ${
                          app.pinToDock
                            ? 'border-red-500/40 bg-red-600/10 text-red-500'
                            : 'border-slate-200 dark:border-white/15 text-slate-500'
                        }`}
                      >
                        {app.pinToDock ? 'Unpin' : 'Pin Dock'}
                      </button>
                      <button
                        onClick={() =>
                          openApp('webapp', {
                            title: app.name,
                            width: 1160,
                            height: 720,
                            payload: { app },
                          })
                        }
                        className="px-3 py-1 rounded bg-red-600 text-white text-[11px] font-medium hover:bg-red-500"
                      >
                        Launch
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            await vfsDelete(app.posappPath, true);
                          } catch {
                            // ignore missing manifest
                          }
                          if (app.installDir) {
                            try {
                              await vfsDelete(app.installDir, true);
                            } catch {
                              // ignore missing folder
                            }
                          }
                          updateSettings({
                            customApps: (settings.customApps || []).filter((a) => a.id !== app.id),
                          });
                          notify('Uninstalled', `${app.name} was removed from ProanOS.`, 'info');
                        }}
                        className="p-1.5 rounded text-rose-500 hover:bg-rose-500/10"
                        title="Uninstall app"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-semibold mb-2">Local Accounts</h3>
              <div className="space-y-2">
                {users.map((u) => (
                  <div key={u.username} className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-white/10">
                    <div className="flex items-center gap-3">
                      <span className="w-8 h-8 rounded-full flex items-center justify-center font-bold text-white" style={{ backgroundColor: u.avatarColor }}>
                        {u.displayName.slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <div className="font-medium">{u.displayName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {u.email ? `${u.email} · ` : ''}{u.username} · {u.role}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => updateUserRole(u.username, u.role === 'admin' ? 'user' : 'admin')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-white/15 hover:bg-red-600/15 hover:text-red-500 text-[11px]"
                      >
                        <Shield size={12} />
                        {u.role === 'admin' ? 'Set User' : 'Make Admin'}
                      </button>
                      {currentUser?.username !== u.username && users.length > 1 && (
                        <button onClick={() => removeUserAccount(u.username)} className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {currentUser && (
              <form onSubmit={handleUpdateMyPin} className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-3 max-w-md">
                <div className="font-semibold">
                  {currentUser.pinHash ? 'Change Windows PIN' : 'Set Windows PIN'} ({currentUser.displayName})
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Unlock the login screen with only a 4 to 12 digit numeric PIN.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    required
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={12}
                    value={myNewPin}
                    onChange={(e) => setMyNewPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    placeholder="Enter new 4–12 digit PIN"
                    className="flex-1 px-3 py-1.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 tracking-widest"
                  />
                  <button
                    type="submit"
                    disabled={pinBusy}
                    className="px-4 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-500 disabled:opacity-60 whitespace-nowrap"
                  >
                    {pinBusy ? 'Saving...' : 'Save PIN'}
                  </button>
                </div>
              </form>
            )}

            <form onSubmit={handleAddUser} className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-3 max-w-md">
              <div className="font-semibold flex items-center gap-1.5"><UserPlus size={14} /> Add Licensed User</div>
              <input required type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="Email Address" className="w-full px-3 py-1.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10" />
              <input required value={newKey} onChange={(e) => setNewKey(e.target.value.toUpperCase())} placeholder="Single-Use License Key (PROAN-...)" className="w-full px-3 py-1.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
              <input required value={newDisplay} onChange={(e) => setNewDisplay(e.target.value)} placeholder="Display Name" className="w-full px-3 py-1.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10" />
              <input required value={newUser} onChange={(e) => setNewUser(e.target.value)} placeholder="username" className="w-full px-3 py-1.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 font-mono" />
              <input
                required
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={12}
                value={newPass}
                onChange={(e) => setNewPass(e.target.value.replace(/\D/g, '').slice(0, 12))}
                placeholder="Windows PIN (4–12 digits)"
                className="w-full px-3 py-1.5 rounded bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 tracking-widest"
              />
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-500">Redeem Key & Create</button>
            </form>
          </div>
        )}

        {tab === 'associations' && (
          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Default File Associations</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {Object.entries(settings.fileAssociations).map(([ext, appId]) => (
                <div key={ext} className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-white/10">
                  <span className="font-mono font-medium">.{ext}</span>
                  <select
                    value={appId}
                    onChange={(e) =>
                      updateSettings({
                        fileAssociations: { ...settings.fileAssociations, [ext]: e.target.value as AppId },
                      })
                    }
                    className="bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 rounded px-2 py-1 text-[11px]"
                  >
                    {APP_CATALOG.filter((a) => ['installer', 'viewer', 'editor', 'notepad', 'media', 'posapp_runner'].includes(a.id)).map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'about' && (
          <div className="space-y-4 max-w-lg">
            <div>
              <h3 className="text-lg font-semibold">ProanOS 1.0 LTS</h3>
              <p className="text-slate-500 leading-relaxed mt-1">
                Device specifications reported live from your browser hardware and network APIs.
              </p>
            </div>
            <dl className="pt-3 border-t border-slate-200 dark:border-white/10 space-y-2 font-mono text-[11px]">
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Active User</dt><dd>{currentUser?.displayName} ({currentUser?.role})</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Email</dt><dd>{currentUser?.email || '—'}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Platform</dt><dd>{specs.platform}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Logical CPU Cores</dt><dd>{specs.cpuCores}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Device RAM</dt><dd>{specs.memoryTotalGb ? `${specs.memoryTotalGb} GB` : 'Hidden by browser'}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">GPU</dt><dd className="text-right truncate max-w-[260px]">{specs.gpuRenderer}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Display</dt><dd>{specs.screenWidth} × {specs.screenHeight} @ {specs.pixelRatio}× ({specs.gpuFps} FPS)</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Battery</dt><dd>{specs.battery.supported ? `${specs.battery.level}% ${specs.battery.charging ? '(Charging)' : ''}` : 'AC / Unknown'}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Browser Storage</dt><dd>{specs.storageQuotaBytes ? `${formatBytes(specs.storageUsageBytes || 0)} / ${formatBytes(specs.storageQuotaBytes)}` : 'Unavailable'}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Wi-Fi / Network</dt><dd>{specs.network.online ? `${specs.network.effectiveType.toUpperCase()}${specs.network.downlinkMbps ? ` · ${specs.network.downlinkMbps} Mbps` : ''}${specs.network.pingMs !== null ? ` · ${specs.network.pingMs} ms` : ''}` : 'Offline'}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-slate-500">Timezone</dt><dd>{specs.timezone}</dd></div>
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}

export function SystemMonitorApp() {
  const { windows } = useOs();
  const specs = useRealSystemStats(1400);
  const cpuData = specs.cpuHistory.map((v, i) => ({ t: i, v }));
  const memData = specs.memoryHistory.map((v, i) => ({ t: i, v }));

  return (
    <div className="h-full overflow-y-auto os-scroll p-5 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10">
          <div className="text-slate-500">CPU ({specs.cpuCores} cores)</div>
          <div className="text-2xl font-semibold tabular-nums mt-1">{specs.cpuLoadPct}%</div>
        </div>
        <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10">
          <div className="text-slate-500">Memory</div>
          <div className="text-2xl font-semibold tabular-nums mt-1">{specs.memoryTotalGb ? `${specs.memoryTotalGb} GB` : `${specs.memoryUsedPct}%`}</div>
        </div>
        <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10">
          <div className="text-slate-500">Wi-Fi / Link</div>
          <div className="text-lg font-semibold tabular-nums mt-1">
            {specs.network.online ? (specs.network.downlinkMbps ? `${specs.network.downlinkMbps} Mbps` : 'Online') : 'Offline'}
          </div>
        </div>
        <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10">
          <div className="text-slate-500">Active Windows</div>
          <div className="text-2xl font-semibold tabular-nums mt-1">{windows.length}</div>
        </div>
      </div>

      <div className="h-44 p-3 rounded-xl border border-slate-200 dark:border-white/10">
        <div className="text-xs font-medium mb-2">CPU Responsiveness & Load</div>
        <ResponsiveContainer width="100%" height="85%">
          <AreaChart data={cpuData}>
            <XAxis dataKey="t" hide />
            <YAxis domain={[0, 100]} width={28} fontSize={10} />
            <Tooltip />
            <Area type="monotone" dataKey="v" stroke="#dc2626" fill="#dc2626" fillOpacity={0.2} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className="h-44 p-3 rounded-xl border border-slate-200 dark:border-white/10">
        <div className="text-xs font-medium mb-2">Memory (JS Heap {specs.heapUsedMb !== null ? `${specs.heapUsedMb} MB used` : `${specs.memoryUsedPct}%`})</div>
        <ResponsiveContainer width="100%" height="85%">
          <AreaChart data={memData}>
            <XAxis dataKey="t" hide />
            <YAxis domain={[0, 100]} width={28} fontSize={10} />
            <Tooltip />
            <Area type="monotone" dataKey="v" stroke="#10b981" fill="#10b981" fillOpacity={0.2} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function AppStoreApp() {
  const { settings, installApp, uninstallApp, openApp } = useOs();

  return (
    <div className="h-full overflow-y-auto os-scroll p-5 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
      <div className="mb-5">
        <h3 className="text-base font-semibold">ProanOS App Store</h3>
        <p className="text-xs text-slate-500 mt-0.5">Install built-in applications or launch them directly from your app launcher.</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {APP_CATALOG.filter((a) => a.id !== 'posapp_runner').map((app) => {
          const installed = settings.installedApps.includes(app.id);
          return (
            <div key={app.id} className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-950/40">
              <AppIcon appId={app.id} size="lg" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">{app.name}</span>
                  <span className="text-[11px] text-slate-500">{app.category} · v{app.version}</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 line-clamp-2">{app.description}</p>
                <div className="mt-2.5 flex items-center gap-2">
                  {installed ? (
                    <>
                      <button onClick={() => openApp(app.id)} className="px-3 py-1 rounded-md bg-red-600 text-white text-[11px] font-medium hover:bg-red-500">
                        Open
                      </button>
                      {!app.builtIn && (
                        <button onClick={() => uninstallApp(app.id)} className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-white/15 text-[11px] hover:bg-rose-500/10 hover:text-rose-500">
                          Remove
                        </button>
                      )}
                    </>
                  ) : (
                    <button onClick={() => installApp(app.id)} className="px-3 py-1 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-medium hover:opacity-90">
                      Install
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
