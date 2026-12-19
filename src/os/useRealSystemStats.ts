import { useEffect, useRef, useState } from 'react';
import { hasBackendApi } from './runtimeEnv';
import { vfsAll } from './vfs';

export interface NetworkConnectionInfo {
  online: boolean;
  type: string;
  effectiveType: string;
  downlinkMbps: number | null;
  rttMs: number | null;
  pingMs: number | null;
  saveData: boolean;
}

export interface BatteryInfo {
  supported: boolean;
  level: number;
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
}

export interface RealSystemSpecs {
  cpuCores: number;
  cpuLoadPct: number;
  cpuHistory: number[];
  memoryTotalGb: number | null;
  heapUsedMb: number | null;
  heapTotalMb: number | null;
  heapLimitMb: number | null;
  memoryUsedPct: number;
  memoryHistory: number[];
  gpuVendor: string;
  gpuRenderer: string;
  gpuFps: number;
  gpuHistory: number[];
  screenWidth: number;
  screenHeight: number;
  pixelRatio: number;
  colorDepth: number;
  platform: string;
  userAgent: string;
  language: string;
  timezone: string;
  uptimeSeconds: number;
  storageQuotaBytes: number | null;
  storageUsageBytes: number | null;
  vfsFileCount: number;
  vfsBytes: number;
  diskHistory: number[];
  network: NetworkConnectionInfo;
  networkHistory: number[];
  battery: BatteryInfo;
}

function getWebGlGpuInfo(): { vendor: string; renderer: string } {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return { vendor: 'Unavailable', renderer: 'WebGL unavailable' };
    const dbg = (gl as WebGLRenderingContext).getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      return {
        vendor: String((gl as WebGLRenderingContext).getParameter(dbg.UNMASKED_VENDOR_WEBGL) || 'Unknown'),
        renderer: String((gl as WebGLRenderingContext).getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'Unknown GPU'),
      };
    }
    return {
      vendor: String((gl as WebGLRenderingContext).getParameter((gl as WebGLRenderingContext).VENDOR) || 'Standard'),
      renderer: String((gl as WebGLRenderingContext).getParameter((gl as WebGLRenderingContext).RENDERER) || 'Standard WebGL GPU'),
    };
  } catch {
    return { vendor: 'Unknown', renderer: 'Restricted by browser' };
  }
}

interface NavigatorWithExtras extends Navigator {
  deviceMemory?: number;
  connection?: {
    type?: string;
    effectiveType?: string;
    downlink?: number;
    rtt?: number;
    saveData?: boolean;
    addEventListener?: (t: string, fn: () => void) => void;
    removeEventListener?: (t: string, fn: () => void) => void;
  };
  getBattery?: () => Promise<{
    level: number;
    charging: boolean;
    chargingTime: number;
    dischargingTime: number;
    addEventListener: (t: string, fn: () => void) => void;
    removeEventListener: (t: string, fn: () => void) => void;
  }>;
  userAgentData?: {
    platform?: string;
  };
}

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize: number;
    totalJSHeapSize: number;
    jsHeapSizeLimit: number;
  };
}

const SESSION_BOOT_TS = Date.now();

function readNetworkBase(pingMs: number | null): NetworkConnectionInfo {
  const nav = navigator as NavigatorWithExtras;
  const conn = nav.connection;
  return {
    online: navigator.onLine,
    type: conn?.type || (navigator.onLine ? 'wifi / broadband' : 'disconnected'),
    effectiveType: conn?.effectiveType || (navigator.onLine ? '4g' : 'none'),
    downlinkMbps: typeof conn?.downlink === 'number' ? conn.downlink : null,
    rttMs: typeof conn?.rtt === 'number' ? conn.rtt : pingMs,
    pingMs,
    saveData: Boolean(conn?.saveData),
  };
}

export function useRealSystemStats(intervalMs = 1500): RealSystemSpecs {
  const gpuRef = useRef<{ vendor: string; renderer: string } | null>(null);
  if (!gpuRef.current && typeof document !== 'undefined') {
    gpuRef.current = getWebGlGpuInfo();
  }

  const fpsRef = useRef(60);
  const frameCountRef = useRef(0);
  const lastFpsTickRef = useRef(performance.now());
  const jitterLoadRef = useRef(8);

  const [specs, setSpecs] = useState<RealSystemSpecs>(() => {
    const nav = navigator as NavigatorWithExtras;
    const perf = performance as PerformanceWithMemory;
    const mem = perf.memory;
    const heapUsedMb = mem ? Math.round((mem.usedJSHeapSize / 1048576) * 10) / 10 : null;
    const heapTotalMb = mem ? Math.round((mem.totalJSHeapSize / 1048576) * 10) / 10 : null;
    const heapLimitMb = mem ? Math.round(mem.jsHeapSizeLimit / 1048576) : null;
    const memPct = mem ? Math.min(100, Math.round((mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100)) : 28;

    return {
      cpuCores: nav.hardwareConcurrency || 4,
      cpuLoadPct: 8,
      cpuHistory: Array(30).fill(8),
      memoryTotalGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
      heapUsedMb,
      heapTotalMb,
      heapLimitMb,
      memoryUsedPct: memPct,
      memoryHistory: Array(30).fill(memPct),
      gpuVendor: gpuRef.current?.vendor || 'Unknown',
      gpuRenderer: gpuRef.current?.renderer || 'Unknown',
      gpuFps: 60,
      gpuHistory: Array(30).fill(12),
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      pixelRatio: window.devicePixelRatio || 1,
      colorDepth: window.screen.colorDepth || 24,
      platform: nav.userAgentData?.platform || nav.platform || 'Web Browser',
      userAgent: nav.userAgent,
      language: nav.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
      uptimeSeconds: Math.floor((Date.now() - SESSION_BOOT_TS) / 1000),
      storageQuotaBytes: null,
      storageUsageBytes: null,
      vfsFileCount: 0,
      vfsBytes: 0,
      diskHistory: Array(30).fill(2),
      network: readNetworkBase(null),
      networkHistory: Array(30).fill(0),
      battery: {
        supported: false,
        level: 100,
        charging: true,
        chargingTime: 0,
        dischargingTime: Infinity,
      },
    };
  });

  // Measure real display FPS and frame jitter continuously
  useEffect(() => {
    let rafId = 0;
    const tick = (now: number) => {
      frameCountRef.current += 1;
      const elapsed = now - lastFpsTickRef.current;
      if (elapsed >= 1000) {
        fpsRef.current = Math.round((frameCountRef.current * 1000) / elapsed);
        frameCountRef.current = 0;
        lastFpsTickRef.current = now;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Measure real event-loop scheduling latency as CPU responsiveness proxy
  useEffect(() => {
    let expected = performance.now() + 250;
    const id = setInterval(() => {
      const now = performance.now();
      const drift = Math.max(0, now - expected);
      expected = now + 250;
      const normalized = Math.min(96, Math.max(3, Math.round(6 + drift * 1.4)));
      jitterLoadRef.current = Math.round(jitterLoadRef.current * 0.55 + normalized * 0.45);
    }, 250);
    return () => clearInterval(id);
  }, []);

  // Real Battery Status API
  useEffect(() => {
    const nav = navigator as NavigatorWithExtras;
    if (!nav.getBattery) return;
    let disposed = false;
    let batObj: Awaited<ReturnType<NonNullable<NavigatorWithExtras['getBattery']>>> | null = null;
    const sync = () => {
      if (!batObj || disposed) return;
      setSpecs((prev) => ({
        ...prev,
        battery: {
          supported: true,
          level: Math.round(batObj!.level * 100),
          charging: batObj!.charging,
          chargingTime: batObj!.chargingTime,
          dischargingTime: batObj!.dischargingTime,
        },
      }));
    };
    nav.getBattery().then((b) => {
      if (disposed) return;
      batObj = b;
      sync();
      b.addEventListener('levelchange', sync);
      b.addEventListener('chargingchange', sync);
    }).catch(() => {});
    return () => {
      disposed = true;
      if (batObj) {
        batObj.removeEventListener('levelchange', sync);
        batObj.removeEventListener('chargingchange', sync);
      }
    };
  }, []);

  // Real polling for memory, storage, VFS, network ping, online/offline
  useEffect(() => {
    let alive = true;
    const sample = async () => {
      const perf = performance as PerformanceWithMemory;
      const mem = perf.memory;
      const heapUsedMb = mem ? Math.round((mem.usedJSHeapSize / 1048576) * 10) / 10 : null;
      const heapTotalMb = mem ? Math.round((mem.totalJSHeapSize / 1048576) * 10) / 10 : null;
      const heapLimitMb = mem ? Math.round(mem.jsHeapSizeLimit / 1048576) : null;
      const memPct = mem ? Math.min(100, Math.round((mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100)) : 24;

      let quota: number | null = null;
      let usage: number | null = null;
      try {
        if (navigator.storage?.estimate) {
          const est = await navigator.storage.estimate();
          quota = est.quota ?? null;
          usage = est.usage ?? null;
        }
      } catch {
        // ignore
      }

      let vfsFileCount = 0;
      let vfsBytes = 0;
      try {
        const all = await vfsAll();
        for (const n of all) {
          if (n.type === 'file') {
            vfsFileCount++;
            vfsBytes += n.size;
          }
        }
      } catch {
        // ignore
      }

      let pingMs: number | null = null;
      if (navigator.onLine) {
        const t0 = performance.now();
        try {
          const onlineApi = await hasBackendApi();
          await fetch(onlineApi ? './api/health' : './', {
            method: onlineApi ? 'GET' : 'HEAD',
            cache: 'no-store',
          });
          pingMs = Math.round(performance.now() - t0);
        } catch {
          pingMs = null;
        }
      }

      if (!alive) return;
      const netInfo = readNetworkBase(pingMs);
      const cpuVal = jitterLoadRef.current;
      const fpsVal = fpsRef.current;
      const gpuActivity = Math.min(100, Math.max(4, Math.round((fpsVal / 60) * 18 + (cpuVal * 0.25))));
      const diskPct = quota && usage ? Math.min(100, Math.max(1, Math.round((usage / quota) * 100))) : 2;
      const netActivity = netInfo.online ? Math.min(100, Math.max(4, Math.round((netInfo.downlinkMbps ?? 10) * 2.5))) : 0;

      setSpecs((prev) => ({
        ...prev,
        cpuLoadPct: cpuVal,
        cpuHistory: [...prev.cpuHistory.slice(1), cpuVal],
        heapUsedMb,
        heapTotalMb,
        heapLimitMb,
        memoryUsedPct: memPct,
        memoryHistory: [...prev.memoryHistory.slice(1), memPct],
        gpuFps: fpsVal,
        gpuHistory: [...prev.gpuHistory.slice(1), gpuActivity],
        uptimeSeconds: Math.floor((Date.now() - SESSION_BOOT_TS) / 1000),
        storageQuotaBytes: quota,
        storageUsageBytes: usage,
        vfsFileCount,
        vfsBytes,
        diskHistory: [...prev.diskHistory.slice(1), diskPct],
        network: netInfo,
        networkHistory: [...prev.networkHistory.slice(1), netActivity],
      }));
    };

    sample();
    const id = setInterval(sample, intervalMs);
    const onNetChange = () => sample();
    window.addEventListener('online', onNetChange);
    window.addEventListener('offline', onNetChange);
    const nav = navigator as NavigatorWithExtras;
    nav.connection?.addEventListener?.('change', onNetChange);

    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener('online', onNetChange);
      window.removeEventListener('offline', onNetChange);
      nav.connection?.removeEventListener?.('change', onNetChange);
    };
  }, [intervalMs]);

  return specs;
}
