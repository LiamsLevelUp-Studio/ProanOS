export function BootScreen() {
  return (
    <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#090608] text-slate-100">
      <div className="flex flex-col items-center">
        <div className="relative flex items-center justify-center w-20 h-20 rounded-2xl bg-gradient-to-br from-red-950/80 to-zinc-950 border border-red-500/25 shadow-2xl">
          <svg viewBox="0 0 48 48" className="w-11 h-11" fill="none">
            <rect x="8" y="8" width="14" height="14" rx="4" fill="#dc2626" />
            <rect x="26" y="8" width="14" height="14" rx="4" fill="#f87171" fillOpacity="0.88" />
            <rect x="8" y="26" width="14" height="14" rx="4" fill="#ef4444" fillOpacity="0.58" />
            <rect x="26" y="26" width="14" height="14" rx="4" fill="#dc2626" fillOpacity="0.32" />
          </svg>
        </div>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-white">ProanOS</h1>
        <p className="mt-1.5 text-xs text-red-200/70 tracking-wide">Browser Desktop Operating System</p>

        <div className="mt-8 w-56 h-1 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full w-full rounded-full bg-red-600 animate-boot-bar" />
        </div>
      </div>
    </div>
  );
}
