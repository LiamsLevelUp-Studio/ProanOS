import React, { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  LayoutGrid,
  LogOut,
  Mic,
  MicOff,
  Moon,
  Search,
  Settings,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { playSystemChime } from './audio';
import { APP_CATALOG, APP_MAP, WALLPAPERS } from './constants';
import { AppIcon, CustomAppIcon } from './AppIcon';
import { useOs } from './OsContext';
import { WindowFrame } from './WindowFrame';
import { vfsDelete } from './vfs';
import type { AppId, CustomInstalledApp, WindowState } from './types';

import { FileManagerApp } from '../apps/FileManagerApp';
import { TerminalApp } from '../apps/TerminalApp';
import { CodeEditorApp } from '../apps/CodeEditorApp';
import { BrowserApp } from '../apps/BrowserApp';
import { AiAssistantApp } from '../apps/AiAssistantApp';
import { SecurityLabApp } from '../apps/SecurityLabApp';
import { UniversalViewerApp } from '../apps/UniversalViewerApp';
import { PosAppRunnerApp } from '../apps/PosAppRunnerApp';
import { InstallerWizardApp, WebAppWindow } from '../apps/InstallerApp';
import { AppStoreApp, SettingsApp, SystemMonitorApp } from '../apps/SystemApps';
import { TaskManagerApp } from '../apps/TaskManagerApp';
import { CalculatorApp, ClockCalendarApp, MediaPlayerApp, NotepadApp, PaintApp } from '../apps/UtilityApps';
import { useRealSystemStats } from './useRealSystemStats';

function renderAppContent(win: WindowState) {
  switch (win.appId) {
    case 'files':
      return <FileManagerApp payload={win.payload} />;
    case 'terminal':
      return <TerminalApp />;
    case 'editor':
      return <CodeEditorApp payload={win.payload} />;
    case 'browser':
      return <BrowserApp payload={win.payload} />;
    case 'ai':
      return <AiAssistantApp />;
    case 'security':
      return <SecurityLabApp />;
    case 'viewer':
      return <UniversalViewerApp payload={win.payload} />;
    case 'posapp_runner':
      return <PosAppRunnerApp payload={win.payload} />;
    case 'installer':
      return <InstallerWizardApp payload={win.payload} windowId={win.id} />;
    case 'webapp':
      return <WebAppWindow payload={win.payload} windowId={win.id} />;
    case 'settings':
      return <SettingsApp payload={win.payload} />;
    case 'taskmanager':
      return <TaskManagerApp />;
    case 'sysmonitor':
      return <SystemMonitorApp />;
    case 'store':
      return <AppStoreApp />;
    case 'calculator':
      return <CalculatorApp />;
    case 'notepad':
      return <NotepadApp payload={win.payload} />;
    case 'media':
      return <MediaPlayerApp payload={win.payload} />;
    case 'paint':
      return <PaintApp />;
    case 'clock':
      return <ClockCalendarApp />;
    default:
      return null;
  }
}

export function DesktopShell() {
  const {
    currentUser,
    settings,
    windows,
    activeWindowId,
    notifications,
    toasts,
    altTabOpen,
    altTabIndex,
    toggleTheme,
    updateSettings,
    openApp,
    restoreOrFocusApp,
    logout,
    dismissToast,
    clearNotifications,
    markNotificationsRead,
  } = useOs();

  const [now, setNow] = useState(new Date());
  const realSpecs = useRealSystemStats(2500);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [launcherSearch, setLauncherSearch] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [audioOpen, setAudioOpen] = useState(false);
  const [desktopMenu, setDesktopMenu] = useState<{ x: number; y: number } | null>(null);
  const [customAppMenu, setCustomAppMenu] = useState<{ x: number; y: number; app: CustomInstalledApp } | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const closeMenus = () => {
      setDesktopMenu(null);
      setCustomAppMenu(null);
    };
    window.addEventListener('click', closeMenus);
    return () => window.removeEventListener('click', closeMenus);
  }, []);

  const wallpaper = WALLPAPERS.find((w) => w.id === settings.wallpaperId) || WALLPAPERS[0];
  const installedCatalog = APP_CATALOG.filter(
    (a) => settings.installedApps.includes(a.id) && a.id !== 'posapp_runner' && a.id !== 'installer' && a.id !== 'webapp',
  );
  const filteredLauncher = installedCatalog.filter(
    (a) =>
      a.name.toLowerCase().includes(launcherSearch.toLowerCase()) ||
      a.category.toLowerCase().includes(launcherSearch.toLowerCase()),
  );
  const customApps = settings.customApps || [];
  const filteredCustomLauncher = customApps.filter(
    (a) =>
      a.name.toLowerCase().includes(launcherSearch.toLowerCase()) ||
      a.platform.toLowerCase().includes(launcherSearch.toLowerCase()),
  );
  const customDesktopApps = customApps.filter((a) => a.desktopShortcut);
  const desktopApps = installedCatalog.filter((a) => a.desktopIcon);
  const unreadCount = notifications.filter((n) => !n.read).length;

  const dockAppIds = Array.from(
    new Set<AppId>([
      ...settings.pinnedApps.filter((id) => settings.installedApps.includes(id)),
      ...windows.map((w) => w.appId).filter((id) => id !== 'webapp' && id !== 'installer'),
    ]),
  );

  const openCustomApp = (app: CustomInstalledApp) => {
    openApp('webapp', {
      title: app.name,
      width: 1160,
      height: 720,
      payload: { app },
    });
  };

  const dockCustomApps = customApps.filter((app) => {
    const isOpen = windows.some((w) => w.appId === 'webapp' && (w.payload?.app as CustomInstalledApp | undefined)?.id === app.id);
    return app.pinToDock || isOpen;
  });

  const sortedForAltTab = [...windows].sort((a, b) => b.zIndex - a.zIndex);

  return (
    <div
      className="fixed inset-0 overflow-hidden bg-slate-950"
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('[data-os-window]')) return;
        e.preventDefault();
        setDesktopMenu({ x: e.clientX, y: e.clientY });
      }}
      onClick={() => {
        if (launcherOpen) setLauncherOpen(false);
        if (notifOpen) setNotifOpen(false);
        if (audioOpen) setAudioOpen(false);
      }}
    >
      {/* Active Wallpaper */}
      <img
        src={wallpaper.url}
        alt=""
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover pointer-events-none"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-red-950/15 to-black/35 pointer-events-none" />

      {/* Top System Menu Bar */}
      <header
        onClick={(e) => e.stopPropagation()}
        className="fixed top-0 left-0 right-0 h-9 z-[8000] px-4 flex items-center justify-between bg-white/75 dark:bg-zinc-950/72 backdrop-blur-xl border-b border-slate-900/10 dark:border-red-500/20 text-xs text-slate-800 dark:text-slate-100"
      >
        <div className="flex items-center gap-4">
          <button
            onClick={() => {
              setLauncherOpen((o) => !o);
              setNotifOpen(false);
              setAudioOpen(false);
            }}
            className="flex items-center gap-1.5 font-semibold tracking-tight hover:opacity-80 whitespace-nowrap"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none">
              <rect x="2" y="2" width="9" height="9" rx="2.5" fill="#dc2626" />
              <rect x="13" y="2" width="9" height="9" rx="2.5" fill="#ef4444" />
              <rect x="2" y="13" width="9" height="9" rx="2.5" fill="#f87171" fillOpacity="0.6" />
              <rect x="13" y="13" width="9" height="9" rx="2.5" fill="#dc2626" fillOpacity="0.35" />
            </svg>
            <span>ProanOS</span>
          </button>
          <span className="hidden sm:inline text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
            {windows.find((w) => w.id === activeWindowId)?.title || 'Desktop'}
          </span>
        </div>

        {/* System Tray */}
        <div className="flex items-center gap-1">
          <button
            onClick={toggleTheme}
            title="Toggle Light / Dark Mode"
            className="p-1.5 rounded-md hover:bg-slate-900/10 dark:hover:bg-white/10"
          >
            {settings.theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            onClick={() => openApp('taskmanager')}
            title={
              realSpecs.network.online
                ? `Connected (${realSpecs.network.effectiveType.toUpperCase()}${realSpecs.network.downlinkMbps ? ` · ${realSpecs.network.downlinkMbps} Mbps` : ''}${realSpecs.network.pingMs !== null ? ` · ${realSpecs.network.pingMs}ms` : ''})`
                : 'Offline'
            }
            className="flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-slate-900/10 dark:hover:bg-white/10"
          >
            {realSpecs.network.online ? <Wifi size={14} /> : <WifiOff size={14} className="text-red-400" />}
            {realSpecs.network.online && realSpecs.network.downlinkMbps !== null && (
              <span className="hidden lg:inline text-[10px] tabular-nums opacity-75">{realSpecs.network.downlinkMbps}M</span>
            )}
          </button>
          <button
            onClick={() => {
              setAudioOpen((o) => !o);
              setNotifOpen(false);
              setLauncherOpen(false);
            }}
            title={settings.muted ? 'Muted — Click for Volume & Audio' : `Volume ${settings.volume}% — Click for Audio Controls`}
            className={`flex items-center gap-1 px-1.5 py-1 rounded-md hover:bg-slate-900/10 dark:hover:bg-white/10 ${audioOpen ? 'bg-red-600/20 text-red-500' : ''}`}
          >
            {settings.muted || settings.volume === 0 ? (
              <VolumeX size={14} className="opacity-60" />
            ) : settings.volume < 45 ? (
              <Volume1 size={14} />
            ) : (
              <Volume2 size={14} />
            )}
            <span className="hidden md:inline text-[10px] tabular-nums opacity-80">
              {settings.muted ? 'Mute' : `${settings.volume}%`}
            </span>
          </button>
          <div
            className="hidden sm:flex items-center gap-1 px-1.5 text-[11px] tabular-nums opacity-85"
            title={realSpecs.battery.supported ? `Battery ${realSpecs.battery.level}% (${realSpecs.battery.charging ? 'Charging' : 'On Battery'})` : 'AC Power / Desktop'}
          >
            <BatteryCharging size={14} />
            <span>{realSpecs.battery.supported ? `${realSpecs.battery.level}%` : 'AC'}</span>
          </div>
          <button
            onClick={() => {
              setNotifOpen((o) => !o);
              setLauncherOpen(false);
              setAudioOpen(false);
              markNotificationsRead();
            }}
            className="relative p-1.5 rounded-md hover:bg-slate-900/10 dark:hover:bg-white/10"
            title="Notifications"
          >
            <Bell size={14} />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-red-500" />
            )}
          </button>
          <button
            onClick={() => openApp('clock')}
            className="px-2 py-1 rounded-md hover:bg-slate-900/10 dark:hover:bg-white/10 tabular-nums font-medium whitespace-nowrap"
          >
            {now.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              hour12: !settings.use24HourClock,
            })}
          </button>
          <button
            onClick={logout}
            title={`Lock (${currentUser?.displayName || 'User'})`}
            className="p-1.5 rounded-md hover:bg-slate-900/10 dark:hover:bg-white/10"
          >
            <LogOut size={13} />
          </button>
        </div>
      </header>

      {/* Desktop Icons Grid */}
      {settings.showDesktopIcons && (
        <div className="absolute top-14 left-5 bottom-24 flex flex-col flex-wrap gap-3 content-start z-10">
          {desktopApps.map((app) => (
            <button
              key={app.id}
              onDoubleClick={() => openApp(app.id)}
              onClick={(e) => e.stopPropagation()}
              className="group w-20 flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 transition-colors"
            >
              <AppIcon appId={app.id} size="lg" className="shadow-lg group-hover:scale-105 transition-transform" />
              <span className="text-[11px] font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] text-center leading-tight">
                {app.name}
              </span>
            </button>
          ))}
          {customDesktopApps.map((app) => (
            <button
              key={app.id}
              onDoubleClick={() => openCustomApp(app)}
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDesktopMenu(null);
                setCustomAppMenu({ x: e.clientX, y: e.clientY, app });
              }}
              className="group w-20 flex flex-col items-center gap-1.5 p-2 rounded-xl hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 transition-colors"
            >
              <CustomAppIcon
                name={app.name}
                iconColor={app.iconColor}
                iconDataUrl={app.iconDataUrl}
                size="lg"
                className="group-hover:scale-105 transition-transform"
              />
              <span className="text-[11px] font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)] text-center leading-tight line-clamp-2 break-words">
                {app.name}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Window Layer */}
      <div data-os-window className="contents">
        {windows.map((win) => (
          <WindowFrame key={win.id} win={win}>
            {renderAppContent(win)}
          </WindowFrame>
        ))}
      </div>

      {/* App Launcher / Start Menu */}
      {launcherOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[8500] w-[540px] max-w-[92vw] rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-2xl border border-slate-900/10 dark:border-white/15 shadow-2xl p-5 text-slate-900 dark:text-slate-100 animate-window-in"
        >
          <div className="relative mb-4">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              autoFocus
              value={launcherSearch}
              onChange={(e) => setLauncherSearch(e.target.value)}
              placeholder="Search apps, tools, and utilities..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900/5 dark:bg-white/10 border border-slate-900/10 dark:border-white/10 text-xs focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
            />
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 max-h-72 overflow-y-auto os-scroll">
            {filteredLauncher.map((app) => (
              <button
                key={app.id}
                onClick={() => {
                  openApp(app.id);
                  setLauncherOpen(false);
                  setLauncherSearch('');
                }}
                className="flex flex-col items-center gap-1.5 p-2.5 rounded-xl hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
              >
                <AppIcon appId={app.id} size="md" />
                <span className="text-[11px] font-medium truncate max-w-full">{app.name}</span>
              </button>
            ))}
            {filteredCustomLauncher.map((app) => (
              <button
                key={app.id}
                onClick={() => {
                  openCustomApp(app);
                  setLauncherOpen(false);
                  setLauncherSearch('');
                }}
                className="flex flex-col items-center gap-1.5 p-2.5 rounded-xl hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
              >
                <CustomAppIcon
                  name={app.name}
                  iconColor={app.iconColor}
                  iconDataUrl={app.iconDataUrl}
                  size="md"
                />
                <span className="text-[11px] font-medium truncate max-w-full">{app.name}</span>
              </button>
            ))}
          </div>
          <div className="mt-4 pt-3 border-t border-slate-900/10 dark:border-white/10 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <span
                className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold text-white"
                style={{ backgroundColor: currentUser?.avatarColor || '#dc2626' }}
              >
                {currentUser?.displayName.slice(0, 1).toUpperCase()}
              </span>
              <span className="font-medium">{currentUser?.displayName}</span>
            </div>
            <button onClick={logout} className="flex items-center gap-1 text-slate-500 hover:text-rose-500">
              <LogOut size={13} /> Sign out
            </button>
          </div>
        </div>
      )}

      {/* Notification Center Drawer */}
      {notifOpen && (
        <aside
          onClick={(e) => e.stopPropagation()}
          className="fixed top-11 right-3 bottom-20 w-80 z-[8500] rounded-2xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-2xl border border-slate-900/10 dark:border-white/15 shadow-2xl flex flex-col overflow-hidden text-slate-900 dark:text-slate-100 animate-toast-in"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-900/10 dark:border-white/10 text-xs">
            <span className="font-semibold">Notifications</span>
            <button onClick={clearNotifications} className="text-slate-500 hover:text-slate-900 dark:hover:text-white">Clear all</button>
          </div>
          <div className="flex-1 overflow-y-auto os-scroll p-3 space-y-2">
            {notifications.length === 0 ? (
              <div className="text-center text-xs text-slate-500 py-10">No notifications yet.</div>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className="p-3 rounded-xl bg-slate-900/5 dark:bg-white/5 border border-slate-900/5 dark:border-white/5 text-xs">
                  <div className="font-medium">{n.title}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{n.message}</div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Quick Audio & Display Controls Popover */}
      {audioOpen && (
        <aside
          onClick={(e) => e.stopPropagation()}
          className="fixed top-11 right-3 w-80 z-[8550] rounded-2xl bg-white/92 dark:bg-slate-900/92 backdrop-blur-2xl border border-slate-900/10 dark:border-white/15 shadow-2xl p-4 space-y-4 text-xs text-slate-900 dark:text-slate-100 animate-toast-in"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sm">Audio & Quick Controls</span>
            <button
              onClick={() => {
                setAudioOpen(false);
                openApp('settings', { payload: { tab: 'sound' } });
              }}
              className="inline-flex items-center gap-1 text-[11px] text-red-500 hover:underline"
            >
              <Settings size={12} /> Sound settings
            </button>
          </div>

          {/* Speaker Volume Slider */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-600 dark:text-slate-300">Speaker Volume</span>
              <span className="tabular-nums font-mono">{settings.muted ? 'Muted' : `${settings.volume}%`}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => updateSettings({ muted: !settings.muted })}
                className={`p-1.5 rounded-lg border border-slate-200 dark:border-white/10 ${
                  settings.muted ? 'bg-red-600/20 text-red-500' : 'hover:bg-slate-200/70 dark:hover:bg-white/10'
                }`}
                title={settings.muted ? 'Unmute Speaker' : 'Mute Speaker'}
              >
                {settings.muted || settings.volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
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
              <button
                onClick={() => playSystemChime(settings.volume, settings.muted)}
                className="px-2 py-1 rounded-md border border-slate-200 dark:border-white/15 text-[11px] hover:bg-red-600/15 hover:text-red-500"
              >
                Test
              </button>
            </div>
          </div>

          {/* Microphone Gain Slider */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-600 dark:text-slate-300">Microphone Input</span>
              <span className="tabular-nums font-mono">{settings.micMuted ? 'Muted' : `${settings.micGain ?? 100}%`}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => updateSettings({ micMuted: !settings.micMuted })}
                className={`p-1.5 rounded-lg border border-slate-200 dark:border-white/10 ${
                  settings.micMuted ? 'bg-red-600/20 text-red-500' : 'hover:bg-slate-200/70 dark:hover:bg-white/10'
                }`}
                title={settings.micMuted ? 'Unmute Mic' : 'Mute Mic'}
              >
                {settings.micMuted ? <MicOff size={15} /> : <Mic size={15} />}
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

          {/* Brightness Slider */}
          <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-white/10">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-600 dark:text-slate-300">Brightness</span>
              <span className="tabular-nums font-mono">{settings.brightness ?? 100}%</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Sun size={15} className="text-slate-500 shrink-0" />
              <input
                type="range"
                min={40}
                max={100}
                value={settings.brightness ?? 100}
                onChange={(e) => updateSettings({ brightness: Number(e.target.value) })}
                className="flex-1 accent-red-600 cursor-pointer"
              />
            </div>
          </div>

          {/* Quick Toggle Chips */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              onClick={() => updateSettings({ nightLight: !settings.nightLight })}
              className={`px-3 py-2 rounded-xl border text-[11px] font-medium transition-colors ${
                settings.nightLight
                  ? 'bg-red-600 text-white border-red-500'
                  : 'border-slate-200 dark:border-white/10 hover:bg-slate-200/60 dark:hover:bg-white/5'
              }`}
            >
              Night Light: {settings.nightLight ? 'On' : 'Off'}
            </button>
            <button
              onClick={() => updateSettings({ notificationSounds: settings.notificationSounds === false })}
              className={`px-3 py-2 rounded-xl border text-[11px] font-medium transition-colors ${
                settings.notificationSounds !== false
                  ? 'bg-red-600/15 text-red-600 dark:text-red-400 border-red-500/30'
                  : 'border-slate-200 dark:border-white/10 hover:bg-slate-200/60 dark:hover:bg-white/5'
              }`}
            >
              Alerts: {settings.notificationSounds !== false ? 'Sound' : 'Silent'}
            </button>
          </div>
        </aside>
      )}

      {/* Bottom Glass Dock / Taskbar */}
      <nav
        onClick={(e) => e.stopPropagation()}
        className={`fixed bottom-3 left-1/2 -translate-x-1/2 z-[8000] flex items-center rounded-2xl bg-white/75 dark:bg-slate-900/72 backdrop-blur-2xl border border-slate-900/10 dark:border-white/15 shadow-[0_12px_40px_rgba(0,0,0,0.35)] max-w-[96vw] overflow-x-auto ${
          settings.dockSize === 'compact' ? 'gap-1 px-2.5 py-1.5' : settings.dockSize === 'large' ? 'gap-2.5 px-4 py-2.5' : 'gap-1.5 px-3 py-2'
        }`}
      >
        <button
          onClick={() => {
            setLauncherOpen((o) => !o);
            setNotifOpen(false);
            setAudioOpen(false);
          }}
          title="Applications"
          className="flex items-center justify-center w-10 h-10 rounded-xl bg-slate-900/5 dark:bg-white/10 hover:bg-red-600 hover:text-white text-slate-700 dark:text-slate-200 transition-colors shrink-0"
        >
          <LayoutGrid size={18} />
        </button>

        <div className="w-px h-7 bg-slate-900/15 dark:bg-white/15 mx-1 shrink-0" />

        {dockAppIds.map((appId) => {
          const isOpen = windows.some((w) => w.appId === appId);
          const isFocused = windows.some((w) => w.appId === appId && w.id === activeWindowId && !w.minimized);
          return (
            <button
              key={appId}
              title={APP_MAP[appId]?.name}
              onClick={() => restoreOrFocusApp(appId)}
              className="group relative flex flex-col items-center p-0.5 rounded-xl hover:-translate-y-1 transition-transform duration-150 shrink-0"
            >
              <AppIcon
                appId={appId}
                size="md"
                className={isFocused ? 'ring-2 ring-red-500/80' : ''}
              />
              {isOpen && (
                <span className={`absolute -bottom-1 w-1.5 h-1 rounded-full ${isFocused ? 'bg-red-500 w-3' : 'bg-slate-400 dark:bg-white/60'}`} />
              )}
            </button>
          );
        })}
        {dockCustomApps.length > 0 && (
          <div className="w-px h-7 bg-slate-900/15 dark:bg-white/15 mx-1 shrink-0" />
        )}
        {dockCustomApps.map((app) => {
          const isOpen = windows.some((w) => w.appId === 'webapp' && (w.payload?.app as CustomInstalledApp | undefined)?.id === app.id);
          const isFocused = windows.some(
            (w) => w.appId === 'webapp' && (w.payload?.app as CustomInstalledApp | undefined)?.id === app.id && w.id === activeWindowId && !w.minimized,
          );
          return (
            <button
              key={app.id}
              title={app.name}
              onClick={() => openCustomApp(app)}
              className="group relative flex flex-col items-center p-0.5 rounded-xl hover:-translate-y-1 transition-transform duration-150 shrink-0"
            >
              <CustomAppIcon
                name={app.name}
                iconColor={app.iconColor}
                iconDataUrl={app.iconDataUrl}
                size="md"
                className={isFocused ? 'ring-2 ring-red-500/80' : ''}
              />
              {isOpen && (
                <span className={`absolute -bottom-1 w-1.5 h-1 rounded-full ${isFocused ? 'bg-red-500 w-3' : 'bg-slate-400 dark:bg-white/60'}`} />
              )}
            </button>
          );
        })}
      </nav>

      {/* Right-click Desktop Context Menu */}
      {desktopMenu && (
        <div
          style={{
            left: Math.min(desktopMenu.x, window.innerWidth - 200),
            top: Math.min(desktopMenu.y, window.innerHeight - 220),
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[9200] w-48 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-white/15 shadow-2xl py-1.5 text-xs text-slate-800 dark:text-slate-100"
        >
          <button onClick={() => { openApp('terminal'); setDesktopMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white">Open Terminal</button>
          <button onClick={() => { openApp('files'); setDesktopMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white">Open Files</button>
          <button onClick={() => { openApp('browser'); setDesktopMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white">Open ProanWeb</button>
          <div className="my-1 border-t border-slate-200 dark:border-white/10" />
          <button onClick={() => { toggleTheme(); setDesktopMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white">
            Switch to {settings.theme === 'dark' ? 'Light' : 'Dark'} Mode
          </button>
          <button onClick={() => { openApp('settings'); setDesktopMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white">Change Wallpaper...</button>
          <button onClick={() => { openApp('sysmonitor'); setDesktopMenu(null); }} className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white">System Monitor</button>
        </div>
      )}

      {/* Right-click Custom Installed App Menu */}
      {customAppMenu && (
        <div
          style={{
            left: Math.min(customAppMenu.x, window.innerWidth - 200),
            top: Math.min(customAppMenu.y, window.innerHeight - 160),
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-[9250] w-48 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-white/15 shadow-2xl py-1.5 text-xs text-slate-800 dark:text-slate-100"
        >
          <button
            onClick={() => {
              openCustomApp(customAppMenu.app);
              setCustomAppMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white font-medium"
          >
            Open {customAppMenu.app.name}
          </button>
          <button
            onClick={() => {
              openApp('files', { payload: { path: customAppMenu.app.installDir || '/home/user/Program Files' } });
              setCustomAppMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-red-600 hover:text-white"
          >
            Open Install Folder
          </button>
          <div className="my-1 border-t border-slate-200 dark:border-white/10" />
          <button
            onClick={async () => {
              const target = customAppMenu.app;
              setCustomAppMenu(null);
              try {
                await vfsDelete(target.posappPath, true);
              } catch {
                // ignore if missing
              }
              if (target.installDir) {
                try {
                  await vfsDelete(target.installDir, true);
                } catch {
                  // ignore if missing
                }
              }
              updateSettings({ customApps: (settings.customApps || []).filter((a) => a.id !== target.id) });
            }}
            className="w-full px-3 py-1.5 text-left text-rose-500 hover:bg-rose-600 hover:text-white"
          >
            Uninstall App
          </button>
        </div>
      )}

      {/* Alt+Tab Switcher Overlay */}
      {altTabOpen && sortedForAltTab.length > 0 && (
        <div className="fixed inset-0 z-[9700] flex items-center justify-center bg-black/30 backdrop-blur-sm pointer-events-none">
          <div className="flex items-center gap-3 p-4 rounded-2xl bg-slate-900/90 border border-white/15 shadow-2xl">
            {sortedForAltTab.map((w, i) => (
              <div
                key={w.id}
                className={`flex flex-col items-center gap-2 px-4 py-3 rounded-xl w-28 ${
                  i === altTabIndex % sortedForAltTab.length ? 'bg-red-600/35 ring-2 ring-red-400' : 'bg-white/5'
                }`}
              >
                <AppIcon appId={w.appId} size="lg" />
                <span className="text-[11px] text-white truncate max-w-full">{w.title}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Toast Stack */}
      <div className="fixed top-12 right-4 z-[9600] flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto w-72 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-white/15 shadow-xl p-3 text-xs animate-toast-in flex items-start justify-between gap-2 text-slate-900 dark:text-slate-100"
          >
            <div>
              <div className="font-semibold">{t.title}</div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{t.message}</div>
            </div>
            <button onClick={() => dismissToast(t.id)} className="text-slate-400 hover:text-slate-200">
              <X size={13} />
            </button>
          </div>
        ))}
      </div>

      {/* Real Night Light & Brightness Overlays */}
      {settings.nightLight && (
        <div className="fixed inset-0 z-[9850] bg-amber-500/15 mix-blend-multiply pointer-events-none" />
      )}
      {(settings.brightness ?? 100) < 100 && (
        <div
          className="fixed inset-0 z-[9860] bg-black pointer-events-none"
          style={{ opacity: Math.max(0, Math.min(0.65, (100 - (settings.brightness ?? 100)) / 100)) }}
        />
      )}
    </div>
  );
}
