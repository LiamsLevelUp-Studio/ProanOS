import {
  Activity,
  AppWindow,
  Box,
  Calculator,
  Clock,
  Code2,
  Cpu,
  FileSearch,
  FileText,
  FolderOpen,
  Globe,
  MessageSquareCode,
  PackageCheck,
  Palette,
  PlayCircle,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Terminal,
} from 'lucide-react';
import type { AppId } from './types';

const ICON_COMPONENTS = {
  FolderOpen,
  Terminal,
  Code2,
  Globe,
  MessageSquareCode,
  ShieldAlert,
  FileSearch,
  PlayCircle,
  FileText,
  Palette,
  Calculator,
  Clock,
  Activity,
  Cpu,
  ShoppingBag,
  Settings,
  Box,
  PackageCheck,
  AppWindow,
};

const APP_COLORS: Record<AppId, string> = {
  files: 'bg-red-500/20 text-red-400 border-red-400/30',
  terminal: 'bg-zinc-800/90 text-red-300 border-red-500/30',
  editor: 'bg-rose-600/20 text-rose-400 border-rose-400/30',
  browser: 'bg-red-600/20 text-red-300 border-red-500/30',
  ai: 'bg-rose-500/20 text-rose-300 border-rose-400/25',
  security: 'bg-amber-500/20 text-amber-300 border-amber-400/25',
  viewer: 'bg-red-500/15 text-red-300 border-red-400/25',
  media: 'bg-rose-500/25 text-rose-300 border-rose-400/30',
  notepad: 'bg-zinc-700/60 text-red-200 border-red-400/20',
  paint: 'bg-pink-500/20 text-pink-300 border-pink-400/25',
  calculator: 'bg-zinc-700/60 text-slate-200 border-white/15',
  clock: 'bg-orange-500/20 text-orange-300 border-orange-400/25',
  taskmanager: 'bg-red-600/20 text-red-300 border-red-500/30',
  sysmonitor: 'bg-rose-600/20 text-rose-300 border-rose-400/30',
  store: 'bg-red-600/25 text-red-300 border-red-500/30',
  settings: 'bg-zinc-700/60 text-slate-300 border-white/15',
  posapp_runner: 'bg-red-500/20 text-red-300 border-red-400/30',
  installer: 'bg-red-600/25 text-red-300 border-red-500/40',
  webapp: 'bg-red-600/20 text-red-300 border-red-400/30',
};

const APP_ICON_KEY: Record<AppId, keyof typeof ICON_COMPONENTS> = {
  files: 'FolderOpen',
  terminal: 'Terminal',
  editor: 'Code2',
  browser: 'Globe',
  ai: 'MessageSquareCode',
  security: 'ShieldAlert',
  viewer: 'FileSearch',
  media: 'PlayCircle',
  notepad: 'FileText',
  paint: 'Palette',
  calculator: 'Calculator',
  clock: 'Clock',
  taskmanager: 'Activity',
  sysmonitor: 'Cpu',
  store: 'ShoppingBag',
  settings: 'Settings',
  posapp_runner: 'Box',
  installer: 'PackageCheck',
  webapp: 'AppWindow',
};

interface AppIconProps {
  appId: AppId;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  bare?: boolean;
  className?: string;
}

export function AppIcon({ appId, size = 'md', bare = false, className = '' }: AppIconProps) {
  const Icon = ICON_COMPONENTS[APP_ICON_KEY[appId] || 'Box'];
  const iconSize = size === 'sm' ? 14 : size === 'md' ? 18 : size === 'lg' ? 22 : 26;

  if (bare) {
    return <Icon size={iconSize} className={className} />;
  }

  const boxSize =
    size === 'sm'
      ? 'w-7 h-7 rounded-lg'
      : size === 'md'
        ? 'w-9 h-9 rounded-xl'
        : size === 'lg'
          ? 'w-11 h-11 rounded-2xl'
          : 'w-13 h-13 rounded-2xl';

  return (
    <div
      className={`flex items-center justify-center border shrink-0 shadow-sm ${boxSize} ${APP_COLORS[appId]} ${className}`}
    >
      <Icon size={iconSize} strokeWidth={1.9} />
    </div>
  );
}

export function CustomAppIcon({
  name,
  iconColor,
  iconDataUrl,
  size = 'md',
  className = '',
}: {
  name: string;
  iconColor: string;
  iconDataUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const boxSize =
    size === 'xs'
      ? 'w-4 h-4 rounded'
      : size === 'sm'
        ? 'w-7 h-7 rounded-lg'
        : size === 'md'
          ? 'w-9 h-9 rounded-xl'
          : size === 'lg'
            ? 'w-11 h-11 rounded-2xl'
            : 'w-14 h-14 rounded-2xl';
  const textSize =
    size === 'xs'
      ? 'text-[9px]'
      : size === 'sm'
        ? 'text-xs'
        : size === 'md'
          ? 'text-sm'
          : size === 'lg'
            ? 'text-lg'
            : 'text-2xl';

  if (iconDataUrl) {
    return (
      <div
        className={`flex items-center justify-center shrink-0 overflow-hidden ${boxSize} ${className}`}
      >
        <img
          src={iconDataUrl}
          alt={name}
          className="w-full h-full object-contain drop-shadow-sm"
          draggable={false}
        />
      </div>
    );
  }

  return (
    <div
      className={`flex items-center justify-center shrink-0 font-bold text-white shadow-sm border border-white/25 ${boxSize} ${textSize} ${className}`}
      style={{ backgroundColor: iconColor }}
    >
      {(name || 'A').slice(0, 1).toUpperCase()}
    </div>
  );
}
