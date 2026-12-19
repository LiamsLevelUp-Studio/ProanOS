import React, { useState } from 'react';
import { ArrowRight, KeyRound, Mail, UserPlus } from 'lucide-react';
import { WALLPAPERS } from './constants';
import { useOs } from './OsContext';

export function LoginScreen() {
  const { users, settings, login, createUserAccount } = useOs();
  const isFirstBoot = users.length === 0;

  const [mode, setMode] = useState<'login' | 'register'>(isFirstBoot ? 'register' : 'login');
  const [identifier, setIdentifier] = useState(users[0]?.email || users[0]?.username || '');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [licenseKey, setLicenseKey] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const wallpaper = WALLPAPERS.find((w) => w.id === settings.wallpaperId) || WALLPAPERS[0];
  const now = new Date();
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'register' || isFirstBoot) {
        if (password !== confirmPw) {
          setError('Passwords do not match.');
          setBusy(false);
          return;
        }
        const res = await createUserAccount(username, email, displayName, password, licenseKey);
        if (!res.ok) setError(res.error || 'Could not activate account.');
      } else {
        const res = await login(identifier || users[0]?.email || users[0]?.username || '', password);
        if (!res.ok) setError(res.error || 'Sign in failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9990] flex flex-col items-center justify-center overflow-hidden bg-zinc-950">
      <img
        src={wallpaper.url}
        alt=""
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover scale-105 blur-[3px]"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-red-950/35 to-black/80" />

      <div className="relative z-10 flex flex-col items-center w-full max-w-md px-5 py-6 max-h-screen overflow-y-auto os-scroll">
        <div className="mb-6 text-center text-white">
          <div className="text-5xl font-semibold tracking-tight tabular-nums drop-shadow-sm">{timeStr}</div>
          <div className="mt-1.5 text-sm text-white/80">{dateStr}</div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="w-full rounded-2xl bg-zinc-950/80 backdrop-blur-2xl border border-red-500/20 p-6 shadow-2xl text-slate-100"
        >
          <div className="mb-5">
            <h2 className="text-lg font-semibold text-white">
              {isFirstBoot ? 'Activate ProanOS' : mode === 'register' ? 'Activate New Account' : 'Sign In'}
            </h2>
            <p className="mt-1 text-xs text-slate-300">
              {isFirstBoot || mode === 'register'
                ? 'Enter your email address and single-use license key to create your account.'
                : 'Sign in with your licensed email address and password.'}
            </p>
          </div>

          {!isFirstBoot && mode === 'login' && (
            <>
              <div className="mb-3 flex flex-wrap gap-2">
                {users.map((u) => {
                  const idVal = u.email || u.username;
                  const active = (identifier || users[0]?.email || users[0]?.username) === idVal;
                  return (
                    <button
                      type="button"
                      key={u.username}
                      onClick={() => {
                        setIdentifier(idVal);
                        setError('');
                      }}
                      className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-red-600/30 border-red-500/60 text-white'
                          : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-white"
                        style={{ backgroundColor: u.avatarColor }}
                      >
                        {u.displayName.slice(0, 1).toUpperCase()}
                      </span>
                      <span>{u.displayName}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mb-3">
                <label className="block text-[11px] font-medium text-slate-300 mb-1">Email or Username</label>
                <div className="relative">
                  <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                  />
                </div>
              </div>
            </>
          )}

          {(mode === 'register' || isFirstBoot) && (
            <div className="space-y-3 mb-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">Email Address</label>
                <div className="relative">
                  <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    required
                    autoFocus
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (!username && e.target.value.includes('@')) {
                        setUsername(e.target.value.split('@')[0].toLowerCase().replace(/[^a-z0-9]/g, ''));
                      }
                    }}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">License Key (Single-Use)</label>
                <div className="relative">
                  <KeyRound size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-red-400" />
                  <input
                    type="text"
                    required
                    value={licenseKey}
                    onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
                    placeholder="PROAN-XXXX-XXXX-XXXX"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg bg-white/10 border border-red-500/30 text-white placeholder:text-slate-400 font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">Display Name</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex"
                    className="w-full px-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">Username</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="alex"
                    className="w-full px-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 font-mono focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-300 mb-1">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full px-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
              />
            </div>

            {(mode === 'register' || isFirstBoot) && (
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">Confirm Password</label>
                <input
                  type="password"
                  required
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                  placeholder="Repeat password"
                  className="w-full px-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                />
              </div>
            )}
          </div>

          {error && (
            <p className="mt-3 text-xs text-red-200 bg-red-600/20 border border-red-500/35 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="mt-5 w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-60 text-sm font-medium text-white transition-colors"
          >
            <span>
              {busy
                ? 'Verifying...'
                : mode === 'register' || isFirstBoot
                  ? 'Redeem Key & Activate'
                  : 'Unlock Desktop'}
            </span>
            <ArrowRight size={15} />
          </button>

          {!isFirstBoot && (
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError('');
              }}
              className="mt-3 w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-slate-300 hover:text-white transition-colors"
            >
              <UserPlus size={13} />
              <span>{mode === 'login' ? 'Activate another account with key' : 'Back to sign in'}</span>
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
