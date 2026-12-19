import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { APP_MAP, DEFAULT_SETTINGS, getExtension } from './constants';
import { generateSalt, hashPassword } from './crypto';
import type { AppId, OsNotification, OsSettings, OsUser, PosAppManifest, WindowState } from './types';
import { playNotificationBeep } from './audio';
import { hasBackendApi, redeemLicenseClientFallback } from './runtimeEnv';
import { deleteUser, loadSettings, loadUsers, saveSettings, saveUser, seedDefaultVfs, vfsReadText } from './vfs';

type BootStage = 'booting' | 'login' | 'desktop';

interface OsContextValue {
  stage: BootStage;
  users: OsUser[];
  currentUser: OsUser | null;
  settings: OsSettings;
  windows: WindowState[];
  activeWindowId: string | null;
  notifications: OsNotification[];
  toasts: OsNotification[];
  altTabOpen: boolean;
  altTabIndex: number;
  terminalRunRequest: { path: string; code?: string; lang?: string; id: number } | null;
  aiContext: { file: string; code: string } | null;
  login: (identifier: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  loginWithPin: (username: string, pin: string) => Promise<{ ok: boolean; error?: string }>;
  setUserPin: (
    username: string,
    newPin: string,
    currentPassword?: string,
    signInAfter?: boolean,
  ) => Promise<{ ok: boolean; error?: string }>;
  createUserAccount: (
    username: string,
    email: string,
    displayName: string,
    password: string,
    licenseKey: string,
    role?: 'admin' | 'user',
  ) => Promise<{ ok: boolean; error?: string }>;
  removeUserAccount: (username: string) => Promise<void>;
  updateUserRole: (username: string, role: 'admin' | 'user') => Promise<void>;
  logout: () => void;
  updateSettings: (patch: Partial<OsSettings>) => void;
  toggleTheme: () => void;
  openApp: (appId: AppId, opts?: { title?: string; payload?: Record<string, unknown>; width?: number; height?: number }) => string;
  openFile: (path: string, preferredApp?: AppId) => Promise<void>;
  closeWindow: (id: string) => void;
  minimizeWindow: (id: string) => void;
  toggleMaximizeWindow: (id: string) => void;
  snapWindow: (id: string, side: 'left' | 'right') => void;
  focusWindow: (id: string) => void;
  updateWindowBounds: (id: string, bounds: Partial<Pick<WindowState, 'x' | 'y' | 'width' | 'height'>>) => void;
  restoreOrFocusApp: (appId: AppId) => void;
  installApp: (appId: AppId) => void;
  uninstallApp: (appId: AppId) => void;
  togglePinApp: (appId: AppId) => void;
  notify: (title: string, message: string, kind?: OsNotification['kind']) => void;
  dismissToast: (id: string) => void;
  clearNotifications: () => void;
  markNotificationsRead: () => void;
  requestTerminalRun: (path: string, code?: string, lang?: string) => void;
  clearTerminalRunRequest: () => void;
  setAiContext: (ctx: { file: string; code: string } | null) => void;
}

const OsContext = createContext<OsContextValue | null>(null);

export const useOs = (): OsContextValue => {
  const ctx = useContext(OsContext);
  if (!ctx) throw new Error('useOs must be used within OsProvider');
  return ctx;
};

const AVATAR_COLORS = ['#dc2626', '#e11d48', '#b91c1c', '#f43f5e', '#991b1b', '#fb7185'];

export function OsProvider({ children }: { children: React.ReactNode }) {
  const [stage, setStage] = useState<BootStage>('booting');
  const [users, setUsers] = useState<OsUser[]>([]);
  const [currentUser, setCurrentUser] = useState<OsUser | null>(null);
  const [settings, setSettings] = useState<OsSettings>(DEFAULT_SETTINGS);
  const [windows, setWindows] = useState<WindowState[]>([]);
  const [activeWindowId, setActiveWindowId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<OsNotification[]>([]);
  const [toasts, setToasts] = useState<OsNotification[]>([]);
  const [altTabOpen, setAltTabOpen] = useState(false);
  const [altTabIndex, setAltTabIndex] = useState(0);
  const [terminalRunRequest, setTerminalRunRequest] = useState<{ path: string; code?: string; lang?: string; id: number } | null>(null);
  const [aiContext, setAiContext] = useState<{ file: string; code: string } | null>(null);

  const zCounter = useRef(20);
  const winCount = useRef(0);
  const startupLaunched = useRef(false);
  const settingsRef = useRef<OsSettings>(settings);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // Sync Tailwind v4 dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Boot initialization: seed VFS, load users & settings
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        await seedDefaultVfs();
        const [loadedUsers, loadedSettings] = await Promise.all([loadUsers(), loadSettings()]);
        if (!active) return;
        setUsers(loadedUsers);
        setSettings(loadedSettings);
      } catch (err) {
        console.error('ProanOS boot error:', err);
      }
      setTimeout(() => {
        if (active) setStage('login');
      }, 1700);
    };
    init();
    return () => {
      active = false;
    };
  }, []);

  const notify = useCallback((title: string, message: string, kind: OsNotification['kind'] = 'info') => {
    const n: OsNotification = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      message,
      kind,
      timestamp: Date.now(),
      read: false,
    };
    setNotifications((prev) => [n, ...prev].slice(0, 40));
    setToasts((prev) => [...prev.slice(-2), n]);
    const s = settingsRef.current;
    playNotificationBeep(s.volume, s.muted, s.notificationSounds !== false);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== n.id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearNotifications = useCallback(() => setNotifications([]), []);
  const markNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const updateSettings = useCallback((patch: Partial<OsSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next).catch(console.error);
      return next;
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setSettings((prev) => {
      const nextTheme = prev.theme === 'dark' ? 'light' : 'dark';
      const next: OsSettings = {
        ...prev,
        theme: nextTheme,
        wallpaperId:
          prev.wallpaperId === 'alpine-night' && nextTheme === 'light'
            ? 'horizon-dawn'
            : prev.wallpaperId === 'horizon-dawn' && nextTheme === 'dark'
              ? 'alpine-night'
              : prev.wallpaperId,
      };
      saveSettings(next).catch(console.error);
      return next;
    });
  }, []);

  const createUserAccount = useCallback(
    async (
      username: string,
      email: string,
      displayName: string,
      password: string,
      licenseKey: string,
      role: 'admin' | 'user' = 'user',
    ) => {
      const cleanEmail = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return { ok: false, error: 'Please enter a valid email address.' };
      }
      const clean = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
      if (clean.length < 2) return { ok: false, error: 'Username must be at least 2 alphanumeric characters.' };
      if (password.length < 4) return { ok: false, error: 'PIN must be at least 4 digits.' };
      if (users.some((u) => u.username === clean)) return { ok: false, error: 'That username already exists.' };
      if (users.some((u) => (u.email || '').toLowerCase() === cleanEmail)) {
        return { ok: false, error: 'That email address is already registered.' };
      }

      // Atomically validate and consume single-use license key on server (or static client fallback on GitHub Pages)
      let activatedAt = Date.now();
      const backendOnline = await hasBackendApi();
      if (backendOnline) {
        try {
          const res = await fetch('./api/license/redeem', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: cleanEmail, licenseKey: licenseKey.trim() }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            return { ok: false, error: data.error || 'License key validation failed.' };
          }
          activatedAt = data.activatedAt || Date.now();
        } catch {
          return { ok: false, error: 'Unable to reach license verification server.' };
        }
      } else {
        const localCheck = await redeemLicenseClientFallback(cleanEmail, licenseKey);
        if (!localCheck.ok) {
          return { ok: false, error: localCheck.error || 'License key validation failed.' };
        }
        activatedAt = localCheck.activatedAt || Date.now();
      }

      const salt = generateSalt();
      const passwordHash = await hashPassword(password, salt);
      const user: OsUser = {
        username: clean,
        email: cleanEmail,
        displayName: displayName.trim() || clean,
        passwordHash,
        pinHash: passwordHash,
        salt,
        role: users.length === 0 ? 'admin' : role,
        avatarColor: AVATAR_COLORS[users.length % AVATAR_COLORS.length],
        licenseActivatedAt: activatedAt,
        createdAt: Date.now(),
      };
      await saveUser(user);
      setUsers((prev) => [...prev, user]);
      if (!currentUser) {
        setCurrentUser(user);
        setStage('desktop');
        notify('License Activated', `Welcome to ProanOS, ${user.displayName}. Your license is bound to ${user.email}.`, 'success');
      } else {
        notify('Account Created', `Added user "${user.displayName}" (${user.email}).`, 'success');
      }
      return { ok: true };
    },
    [users, currentUser, notify],
  );

  const login = useCallback(
    async (identifier: string, password: string) => {
      if (users.length === 0) {
        return {
          ok: false,
          error: 'No account is activated on this browser yet. Switch to Activate Key to create one.',
        };
      }
      const clean = identifier.trim().toLowerCase();
      const target = users.find((u) => u.username === clean || (u.email || '').toLowerCase() === clean);
      if (!target) return { ok: false, error: 'Account not found for that email or username.' };
      const computed = await hashPassword(password, target.salt);
      if (computed !== target.passwordHash && computed !== target.pinHash) {
        return { ok: false, error: 'Incorrect password. Please try again.' };
      }
      setCurrentUser(target);
      setStage('desktop');
      return { ok: true };
    },
    [users],
  );

  const loginWithPin = useCallback(
    async (username: string, pin: string) => {
      if (users.length === 0) {
        return {
          ok: false,
          error: 'No account is activated on this browser yet. Activate with a license key first.',
        };
      }
      const clean = username.trim().toLowerCase();
      const target = users.find((u) => u.username.toLowerCase() === clean);
      if (!target) return { ok: false, error: 'Selected account was not found.' };
      const computed = await hashPassword(pin, target.salt);
      const expected = target.pinHash || target.passwordHash;
      if (computed !== expected) {
        return { ok: false, error: 'The PIN is incorrect. Try again.' };
      }
      setCurrentUser(target);
      setStage('desktop');
      return { ok: true };
    },
    [users],
  );

  const setUserPin = useCallback(
    async (username: string, newPin: string, currentPassword?: string, signInAfter?: boolean) => {
      const cleanPin = newPin.trim();
      if (!/^\d{4,12}$/.test(cleanPin)) {
        return { ok: false, error: 'PIN must be 4 to 12 digits.' };
      }
      const target = users.find((u) => u.username === username);
      if (!target) return { ok: false, error: 'User account not found.' };

      if (!currentUser || currentUser.username !== username) {
        if (!currentPassword) {
          return { ok: false, error: 'Enter your current password to create a PIN.' };
        }
        const computedPw = await hashPassword(currentPassword, target.salt);
        if (computedPw !== target.passwordHash) {
          return { ok: false, error: 'Incorrect current password.' };
        }
      }

      const nextPinHash = await hashPassword(cleanPin, target.salt);
      const updated: OsUser = { ...target, pinHash: nextPinHash };
      await saveUser(updated);
      setUsers((prev) => prev.map((u) => (u.username === username ? updated : u)));
      setCurrentUser((prev) => (prev?.username === username ? updated : signInAfter ? updated : prev));
      if (signInAfter) {
        setStage('desktop');
      }
      return { ok: true };
    },
    [users, currentUser],
  );

  const removeUserAccount = useCallback(
    async (username: string) => {
      if (users.length <= 1) {
        notify('Cannot Remove', 'At least one user account must exist.', 'warning');
        return;
      }
      await deleteUser(username);
      setUsers((prev) => prev.filter((u) => u.username !== username));
    },
    [users.length, notify],
  );

  const updateUserRole = useCallback(
    async (username: string, role: 'admin' | 'user') => {
      const target = users.find((u) => u.username === username);
      if (!target) return;
      const updated: OsUser = { ...target, role };
      await saveUser(updated);
      setUsers((prev) => prev.map((u) => (u.username === username ? updated : u)));
      setCurrentUser((prev) => (prev?.username === username ? updated : prev));
      notify('Role Updated', `${updated.displayName} is now ${role}.`, 'success');
    },
    [users, notify],
  );

  const logout = useCallback(() => {
    startupLaunched.current = false;
    setCurrentUser(null);
    setWindows([]);
    setActiveWindowId(null);
    setStage('login');
  }, []);

  const focusWindow = useCallback((id: string) => {
    zCounter.current += 1;
    const nextZ = zCounter.current;
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, zIndex: nextZ, minimized: false } : w)));
    setActiveWindowId(id);
  }, []);

  const openApp = useCallback(
    (appId: AppId, opts?: { title?: string; payload?: Record<string, unknown>; width?: number; height?: number }) => {
      const def = APP_MAP[appId];
      if (!def) return '';
      const id = `${appId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      zCounter.current += 1;
      const offset = (winCount.current++ % 6) * 28;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight - 88 : 720;
      const width = Math.min(opts?.width ?? def.defaultWidth, vw - 40);
      const height = Math.min(opts?.height ?? def.defaultHeight, vh - 32);
      const x = Math.max(16, Math.min(vw - width - 16, Math.round((vw - width) / 2) + offset - 60));
      const y = Math.max(44, Math.min(vh - height + 24, Math.round((vh - height) / 2) + offset));

      const win: WindowState = {
        id,
        appId,
        title: opts?.title ?? def.name,
        x,
        y,
        width,
        height,
        zIndex: zCounter.current,
        minimized: false,
        maximized: false,
        snap: null,
        payload: opts?.payload,
      };
      setWindows((prev) => [...prev, win]);
      setActiveWindowId(id);
      return id;
    },
    [],
  );

  // Launch configured startup apps once per desktop session
  useEffect(() => {
    if (stage !== 'desktop' || startupLaunched.current) return;
    startupLaunched.current = true;
    const apps = settings.startupApps || [];
    apps.forEach((appId) => {
      if (settings.installedApps.includes(appId) && APP_MAP[appId]) {
        openApp(appId);
      }
    });
  }, [stage, settings.startupApps, settings.installedApps, openApp]);

  const openFile = useCallback(
    async (filePath: string, preferredApp?: AppId) => {
      const name = filePath.split('/').pop() || filePath;
      const ext = getExtension(name);
      const targetApp: AppId = preferredApp || settings.fileAssociations[ext] || 'viewer';

      if (targetApp === 'posapp_runner' || (ext === 'posapp' && !preferredApp)) {
        try {
          const raw = await vfsReadText(filePath);
          const manifest = JSON.parse(raw) as PosAppManifest;
          if (manifest.format !== 'proanos-app-v1' || typeof manifest.entryHtml !== 'string') {
            throw new Error('Invalid .posapp manifest format.');
          }
          openApp('posapp_runner', {
            title: manifest.name || name,
            width: manifest.window?.width || 560,
            height: manifest.window?.height || 420,
            payload: { path: filePath, manifest },
          });
        } catch (err) {
          notify('Invalid .posapp Package', err instanceof Error ? err.message : 'Unable to parse package.', 'error');
        }
        return;
      }

      openApp(targetApp, {
        title: `${APP_MAP[targetApp].name} — ${name}`,
        payload: { filePath },
      });
    },
    [settings.fileAssociations, openApp, notify],
  );

  const closeWindow = useCallback((id: string) => {
    setWindows((prev) => {
      const next = prev.filter((w) => w.id !== id);
      if (activeWindowId === id) {
        const top = next.filter((w) => !w.minimized).sort((a, b) => b.zIndex - a.zIndex)[0];
        setActiveWindowId(top?.id ?? null);
      }
      return next;
    });
  }, [activeWindowId]);

  const minimizeWindow = useCallback((id: string) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, minimized: true } : w)));
    setActiveWindowId((curr) => (curr === id ? null : curr));
  }, []);

  const toggleMaximizeWindow = useCallback((id: string) => {
    setWindows((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        if (w.maximized) {
          const b = w.prevBounds || { x: 80, y: 60, width: 820, height: 520 };
          return { ...w, ...b, maximized: false, snap: null, prevBounds: undefined };
        }
        return {
          ...w,
          prevBounds: w.snap ? w.prevBounds : { x: w.x, y: w.y, width: w.width, height: w.height },
          x: 0,
          y: 36,
          width: window.innerWidth,
          height: window.innerHeight - 36 - 68,
          maximized: true,
          snap: null,
        };
      }),
    );
    focusWindow(id);
  }, [focusWindow]);

  const snapWindow = useCallback(
    (id: string, side: 'left' | 'right') => {
      const halfW = Math.floor(window.innerWidth / 2);
      const fullH = window.innerHeight - 36 - 68;
      setWindows((prev) =>
        prev.map((w) => {
          if (w.id !== id) return w;
          return {
            ...w,
            prevBounds: w.prevBounds || { x: w.x, y: w.y, width: w.width, height: w.height },
            x: side === 'left' ? 0 : halfW,
            y: 36,
            width: halfW,
            height: fullH,
            maximized: false,
            snap: side,
          };
        }),
      );
      focusWindow(id);
    },
    [focusWindow],
  );

  const updateWindowBounds = useCallback(
    (id: string, bounds: Partial<Pick<WindowState, 'x' | 'y' | 'width' | 'height'>>) => {
      setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, ...bounds, snap: null, maximized: false } : w)));
    },
    [],
  );

  const restoreOrFocusApp = useCallback(
    (appId: AppId) => {
      const matches = windows.filter((w) => w.appId === appId).sort((a, b) => b.zIndex - a.zIndex);
      if (matches.length === 0) {
        openApp(appId);
        return;
      }
      const target = matches[0];
      if (target.id === activeWindowId && !target.minimized) {
        minimizeWindow(target.id);
      } else {
        focusWindow(target.id);
      }
    },
    [windows, activeWindowId, openApp, focusWindow, minimizeWindow],
  );

  const installApp = useCallback(
    (appId: AppId) => {
      setSettings((prev) => {
        if (prev.installedApps.includes(appId)) return prev;
        const next = { ...prev, installedApps: [...prev.installedApps, appId] };
        saveSettings(next).catch(console.error);
        return next;
      });
      notify('App Installed', `${APP_MAP[appId]?.name || appId} is now available in your launcher.`, 'success');
    },
    [notify],
  );

  const uninstallApp = useCallback(
    (appId: AppId) => {
      if (APP_MAP[appId]?.builtIn) return;
      setSettings((prev) => {
        const next = {
          ...prev,
          installedApps: prev.installedApps.filter((id) => id !== appId),
          pinnedApps: prev.pinnedApps.filter((id) => id !== appId),
        };
        saveSettings(next).catch(console.error);
        return next;
      });
      notify('App Removed', `${APP_MAP[appId]?.name || appId} was uninstalled.`, 'info');
    },
    [notify],
  );

  const togglePinApp = useCallback((appId: AppId) => {
    setSettings((prev) => {
      const exists = prev.pinnedApps.includes(appId);
      const next = {
        ...prev,
        pinnedApps: exists ? prev.pinnedApps.filter((id) => id !== appId) : [...prev.pinnedApps, appId],
      };
      saveSettings(next).catch(console.error);
      return next;
    });
  }, []);

  const requestTerminalRun = useCallback(
    (path: string, code?: string, lang?: string) => {
      setTerminalRunRequest({ path, code, lang, id: Date.now() });
      const existingTerm = windows.find((w) => w.appId === 'terminal');
      if (existingTerm) {
        focusWindow(existingTerm.id);
      } else {
        openApp('terminal');
      }
    },
    [windows, focusWindow, openApp],
  );

  const clearTerminalRunRequest = useCallback(() => setTerminalRunRequest(null), []);

  // Alt+Tab Window Switcher Keyboard Handler
  useEffect(() => {
    if (stage !== 'desktop') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'Tab') {
        e.preventDefault();
        if (windows.length === 0) return;
        setAltTabOpen(true);
        setAltTabIndex((prev) => (prev + 1) % windows.length);
      } else if (e.key === 'Escape' && altTabOpen) {
        setAltTabOpen(false);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && altTabOpen) {
        const sorted = [...windows].sort((a, b) => b.zIndex - a.zIndex);
        const target = sorted[altTabIndex % sorted.length];
        if (target) focusWindow(target.id);
        setAltTabOpen(false);
        setAltTabIndex(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [stage, windows, altTabOpen, altTabIndex, focusWindow]);

  const value = useMemo<OsContextValue>(
    () => ({
      stage,
      users,
      currentUser,
      settings,
      windows,
      activeWindowId,
      notifications,
      toasts,
      altTabOpen,
      altTabIndex,
      terminalRunRequest,
      aiContext,
      login,
      loginWithPin,
      setUserPin,
      createUserAccount,
      removeUserAccount,
      updateUserRole,
      logout,
      updateSettings,
      toggleTheme,
      openApp,
      openFile,
      closeWindow,
      minimizeWindow,
      toggleMaximizeWindow,
      snapWindow,
      focusWindow,
      updateWindowBounds,
      restoreOrFocusApp,
      installApp,
      uninstallApp,
      togglePinApp,
      notify,
      dismissToast,
      clearNotifications,
      markNotificationsRead,
      requestTerminalRun,
      clearTerminalRunRequest,
      setAiContext,
    }),
    [
      stage,
      users,
      currentUser,
      settings,
      windows,
      activeWindowId,
      notifications,
      toasts,
      altTabOpen,
      altTabIndex,
      terminalRunRequest,
      aiContext,
      login,
      loginWithPin,
      setUserPin,
      createUserAccount,
      removeUserAccount,
      updateUserRole,
      logout,
      updateSettings,
      toggleTheme,
      openApp,
      openFile,
      closeWindow,
      minimizeWindow,
      toggleMaximizeWindow,
      snapWindow,
      focusWindow,
      updateWindowBounds,
      restoreOrFocusApp,
      installApp,
      uninstallApp,
      togglePinApp,
      notify,
      dismissToast,
      clearNotifications,
      markNotificationsRead,
      requestTerminalRun,
      clearTerminalRunRequest,
    ],
  );

  return <OsContext.Provider value={value}>{children}</OsContext.Provider>;
}
