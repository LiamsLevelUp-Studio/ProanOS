import React, { Component, useRef } from 'react';
import { Columns2, Info, Maximize2, Minimize2, Minus, X } from 'lucide-react';
import { APP_MAP } from './constants';
import { AppIcon, CustomAppIcon } from './AppIcon';
import { useOs } from './OsContext';
import type { CustomInstalledApp, WindowState } from './types';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ appName: string; children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected rendering error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center h-full p-8 text-center bg-white dark:bg-slate-900">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {this.props.appName} encountered an error
          </h3>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 max-w-md">{this.state.message}</p>
          <button
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="mt-4 px-4 py-2 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-500 transition-colors"
          >
            Reload App
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

interface WindowFrameProps {
  win: WindowState;
  children: React.ReactNode;
}

export function WindowFrame({ win, children }: WindowFrameProps) {
  const {
    activeWindowId,
    focusWindow,
    closeWindow,
    minimizeWindow,
    toggleMaximizeWindow,
    snapWindow,
    updateWindowBounds,
  } = useOs();

  const isActive = activeWindowId === win.id;
  const def = APP_MAP[win.appId];
  const minW = def?.minWidth ?? 320;
  const minH = def?.minHeight ?? 240;

  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);

  if (win.minimized) return null;

  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    focusWindow(win.id);
    if (win.maximized) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: win.x,
      origY: win.y,
      origW: win.width,
      origH: win.height,
    };
    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const dx = ev.clientX - dragRef.current.startX;
      const dy = ev.clientY - dragRef.current.startY;
      const nextY = Math.max(36, Math.min(window.innerHeight - 100, dragRef.current.origY + dy));
      const nextX = Math.max(-win.width + 120, Math.min(window.innerWidth - 120, dragRef.current.origX + dx));
      updateWindowBounds(win.id, { x: nextX, y: nextY });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (ev.clientX <= 12) snapWindow(win.id, 'left');
      else if (ev.clientX >= window.innerWidth - 12) snapWindow(win.id, 'right');
      else if (ev.clientY <= 40 && !win.maximized) toggleMaximizeWindow(win.id);
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResize = (dir: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    focusWindow(win.id);
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = win.x;
    const origY = win.y;
    const origW = win.width;
    const origH = win.height;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      let nx = origX;
      let ny = origY;
      let nw = origW;
      let nh = origH;
      if (dir.includes('e')) nw = Math.max(minW, origW + dx);
      if (dir.includes('s')) nh = Math.max(minH, origH + dy);
      if (dir.includes('w')) {
        const clamped = Math.min(origW - minW, dx);
        nx = origX + clamped;
        nw = origW - clamped;
      }
      if (dir.includes('n')) {
        const clamped = Math.min(origH - minH, dy);
        ny = Math.max(36, origY + clamped);
        nh = origH - (ny - origY);
      }
      updateWindowBounds(win.id, { x: nx, y: ny, width: nw, height: nh });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      style={{
        left: win.x,
        top: win.y,
        width: win.width,
        height: win.height,
        zIndex: win.zIndex,
      }}
      onPointerDown={() => {
        if (!isActive) focusWindow(win.id);
      }}
      className={`fixed flex flex-col overflow-hidden animate-window-in transition-shadow duration-150 ${
        win.maximized ? 'rounded-none' : 'rounded-xl'
      } ${
        isActive
          ? 'shadow-[0_24px_64px_rgba(0,0,0,0.42)] ring-1 ring-slate-900/15 dark:ring-white/18'
          : 'shadow-[0_12px_36px_rgba(0,0,0,0.26)] ring-1 ring-slate-900/10 dark:ring-white/10'
      } bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl`}
    >
      {/* Window Title Bar */}
      <div
        onPointerDown={startDrag}
        onDoubleClick={() => toggleMaximizeWindow(win.id)}
        className={`flex items-center justify-between h-10 px-3 shrink-0 cursor-default border-b select-none ${
          isActive
            ? 'bg-slate-100/90 dark:bg-slate-900/95 border-slate-200/80 dark:border-white/10 text-slate-900 dark:text-slate-100'
            : 'bg-slate-50/80 dark:bg-slate-950/80 border-slate-200/50 dark:border-white/5 text-slate-500 dark:text-slate-400'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {win.appId === 'webapp' && win.payload?.app ? (
            <CustomAppIcon
              name={(win.payload.app as CustomInstalledApp).name}
              iconColor={(win.payload.app as CustomInstalledApp).iconColor}
              iconDataUrl={(win.payload.app as CustomInstalledApp).iconDataUrl}
              size="xs"
            />
          ) : (
            <AppIcon appId={win.appId} size="sm" bare className="opacity-85 shrink-0" />
          )}
          <span className="text-xs font-medium truncate tracking-wide">{win.title}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {win.appId === 'webapp' && (
            <button
              title="App Info, Files & Settings"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('proanos-webapp-toggle-info', { detail: { windowId: win.id } }),
                )
              }
              className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-slate-200/80 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 transition-colors"
            >
              <Info size={13} />
            </button>
          )}
          <button
            title="Snap Left"
            onClick={() => snapWindow(win.id, 'left')}
            className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-slate-200/80 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 transition-colors"
          >
            <Columns2 size={13} />
          </button>
          <button
            title="Minimize"
            onClick={() => minimizeWindow(win.id)}
            className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-slate-200/80 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 transition-colors"
          >
            <Minus size={14} />
          </button>
          <button
            title={win.maximized ? 'Restore' : 'Maximize'}
            onClick={() => toggleMaximizeWindow(win.id)}
            className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-slate-200/80 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 transition-colors"
          >
            {win.maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            title="Close"
            onClick={() => closeWindow(win.id)}
            className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-red-500 hover:text-white text-slate-500 dark:text-slate-400 transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* App Content Viewport */}
      <div className="flex-1 min-h-0 overflow-hidden bg-white dark:bg-slate-900">
        <AppErrorBoundary appName={def?.name || 'Application'}>{children}</AppErrorBoundary>
      </div>

      {/* Resize Handles */}
      {!win.maximized && (
        <>
          <div onPointerDown={startResize('n')} className="absolute top-0 left-2 right-2 h-1.5 cursor-ns-resize" />
          <div onPointerDown={startResize('s')} className="absolute bottom-0 left-2 right-2 h-1.5 cursor-ns-resize" />
          <div onPointerDown={startResize('w')} className="absolute left-0 top-2 bottom-2 w-1.5 cursor-ew-resize" />
          <div onPointerDown={startResize('e')} className="absolute right-0 top-2 bottom-2 w-1.5 cursor-ew-resize" />
          <div onPointerDown={startResize('nw')} className="absolute top-0 left-0 w-3 h-3 cursor-nwse-resize" />
          <div onPointerDown={startResize('ne')} className="absolute top-0 right-0 w-3 h-3 cursor-nesw-resize" />
          <div onPointerDown={startResize('sw')} className="absolute bottom-0 left-0 w-3 h-3 cursor-nesw-resize" />
          <div onPointerDown={startResize('se')} className="absolute bottom-0 right-0 w-3 h-3 cursor-nwse-resize" />
        </>
      )}
    </div>
  );
}
