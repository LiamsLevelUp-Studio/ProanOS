import type { PosAppManifest } from '../os/types';

interface PosAppRunnerProps {
  payload?: Record<string, unknown>;
}

export function PosAppRunnerApp({ payload }: PosAppRunnerProps) {
  const manifest = payload?.manifest as PosAppManifest | undefined;

  if (!manifest || typeof manifest.entryHtml !== 'string') {
    return (
      <div className="flex items-center justify-center h-full text-xs text-slate-500 p-6 text-center">
        No valid .posapp manifest provided. Double-click any .posapp bundle inside Files to run it in a sandboxed window.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-slate-950">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900 border-b border-white/10 text-[11px] text-slate-400">
        <span>
          {manifest.name} · v{manifest.version} · by {manifest.author}
        </span>
        <span>Sandboxed .posapp Runtime</span>
      </div>
      <iframe
        title={manifest.name}
        sandbox="allow-scripts allow-forms"
        srcDoc={manifest.entryHtml}
        className="flex-1 w-full border-0 bg-slate-950"
      />
    </div>
  );
}
