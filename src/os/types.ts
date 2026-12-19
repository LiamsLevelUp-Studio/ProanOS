export type ThemeMode = 'dark' | 'light';

export type AppId =
  | 'files'
  | 'terminal'
  | 'editor'
  | 'browser'
  | 'ai'
  | 'security'
  | 'settings'
  | 'taskmanager'
  | 'sysmonitor'
  | 'calculator'
  | 'notepad'
  | 'viewer'
  | 'media'
  | 'paint'
  | 'store'
  | 'clock'
  | 'posapp_runner'
  | 'installer'
  | 'webapp';

export interface AppDefinition {
  id: AppId;
  name: string;
  description: string;
  category: 'Core' | 'Development' | 'Security' | 'Media' | 'Utilities' | 'System';
  defaultWidth: number;
  defaultHeight: number;
  minWidth?: number;
  minHeight?: number;
  singleton?: boolean;
  pinnedByDefault?: boolean;
  desktopIcon?: boolean;
  builtIn: boolean;
  version: string;
  iconName: string;
}

export interface WindowState {
  id: string;
  appId: AppId;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  minimized: boolean;
  maximized: boolean;
  snap?: 'left' | 'right' | null;
  prevBounds?: { x: number; y: number; width: number; height: number };
  payload?: Record<string, unknown>;
}

export type VfsNodeType = 'file' | 'dir';

export interface VfsNode {
  path: string;
  name: string;
  parent: string;
  type: VfsNodeType;
  size: number;
  mime: string;
  content?: string | Uint8Array;
  isBinary?: boolean;
  permissions: string;
  owner: string;
  group: string;
  createdAt: number;
  updatedAt: number;
  trashedFrom?: string;
}

export interface OsUser {
  username: string;
  email: string;
  displayName: string;
  passwordHash: string;
  pinHash?: string;
  salt: string;
  role: 'admin' | 'user';
  avatarColor: string;
  licenseActivatedAt?: number;
  createdAt: number;
}

export interface WallpaperItem {
  id: string;
  name: string;
  url: string;
  themeHint: 'dark' | 'light';
}

export interface OsSettings {
  theme: ThemeMode;
  wallpaperId: string;
  accentColor: string;
  fileAssociations: Record<string, AppId>;
  driveView: 'posix' | 'windows';
  showDesktopIcons: boolean;
  volume: number;
  wifiEnabled: boolean;
  muted: boolean;
  micMuted?: boolean;
  micGain?: number;
  speakerDeviceId?: string;
  micDeviceId?: string;
  notificationSounds?: boolean;
  brightness?: number;
  nightLight?: boolean;
  use24HourClock?: boolean;
  reduceMotion?: boolean;
  dockSize?: 'compact' | 'normal' | 'large';
  installedApps: AppId[];
  pinnedApps: AppId[];
  startupApps?: AppId[];
  customApps?: CustomInstalledApp[];
  downloadSources?: Record<string, string>;
}

export interface CustomInstalledApp {
  id: string;
  name: string;
  slug: string;
  sourcePath: string;
  sourceFileName: string;
  installDir?: string;
  launchUrl?: string;
  iconDataUrl?: string;
  iconCount?: number;
  iconColor: string;
  version: string;
  publisher: string;
  description?: string;
  copyright?: string;
  platform: string;
  formatLabel: string;
  arch?: string;
  subsystem?: string;
  installerKind?: string;
  compileTimestamp?: number;
  overlaySize?: number;
  importedDlls?: string[];
  sections?: Array<{ name: string; rawSize: number; virtualSize: number }>;
  framework?: string;
  unpackedFileCount?: number;
  unpackedTotalBytes?: number;
  unpackedEntries?: Array<{ path: string; size: number; dir: boolean }>;
  asarFound?: boolean;
  asarEntryUrl?: string;
  localWebEntryPath?: string;
  unpackNotes?: string[];
  size: number;
  sha256?: string;
  installedAt: number;
  desktopShortcut: boolean;
  pinToDock: boolean;
  posappPath: string;
}

export interface OsNotification {
  id: string;
  title: string;
  message: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  timestamp: number;
  read: boolean;
}

export interface PosAppManifest {
  format: 'proanos-app-v1';
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  permissions?: string[];
  window?: { width?: number; height?: number };
  entryHtml: string;
}

export interface GitCommit {
  id: string;
  message: string;
  author: string;
  timestamp: number;
  snapshot: Record<string, string>;
}

export interface GitRepoState {
  rootPath: string;
  branch: string;
  staged: Record<string, string>;
  commits: GitCommit[];
}

export interface BinaryAnalysisResult {
  fileName: string;
  extension: string;
  size: number;
  platform: 'Windows' | 'Android' | 'macOS' | 'Linux' | 'ProanOS Native' | 'Archive' | 'Document' | 'Unknown';
  formatLabel: string;
  magicHex: string;
  magicMatch: string;
  md5: string;
  sha1: string;
  sha256: string;
  entropy: number;
  headers: Array<{ label: string; value: string }>;
  strings: string[];
  archiveEntries?: Array<{ name: string; size: number; dir: boolean }>;
  executable: boolean;
  note: string;
}
