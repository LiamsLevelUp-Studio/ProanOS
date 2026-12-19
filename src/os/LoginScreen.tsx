import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  UserPlus,
} from 'lucide-react';
import { WALLPAPERS } from './constants';
import { hashPassword } from './crypto';
import { useOs } from './OsContext';

export function LoginScreen() {
  const { users, settings, login, loginWithPin, setUserPin, createUserAccount } = useOs();
  const hasAccounts = users.length > 0;

  const [mode, setMode] = useState<'login' | 'register'>(hasAccounts ? 'login' : 'register');
  const [selectedUsername, setSelectedUsername] = useState<string>(users[0]?.username || '');
  const [signInMethod, setSignInMethod] = useState<'pin' | 'password'>('pin');

  // Windows PIN login state
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);

  // Legacy pre-PIN setup state (for accounts created before PIN support)
  const [legacyPassword, setLegacyPassword] = useState('');
  const [setupPin, setSetupPin] = useState('');
  const [setupConfirmPin, setSetupConfirmPin] = useState('');

  // Password fallback state
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Activate Key (new account) state
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [licenseKey, setLicenseKey] = useState('');
  const [regPin, setRegPin] = useState('');
  const [regConfirmPin, setRegConfirmPin] = useState('');
  const [showRegPin, setShowRegPin] = useState(false);

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const pinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 10000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (users.length === 0) {
      setMode('register');
      setSelectedUsername('');
      return;
    }
    if (!users.some((u) => u.username === selectedUsername)) {
      setSelectedUsername(users[0].username);
    }
  }, [users, selectedUsername]);

  const selectedUser = users.find((u) => u.username === selectedUsername) || users[0] || null;
  const wallpaper = WALLPAPERS.find((w) => w.id === settings.wallpaperId) || WALLPAPERS[0];
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  const unlockAutofill = (e: React.FocusEvent<HTMLInputElement>) => {
    e.currentTarget.removeAttribute('readonly');
  };

  const resetInputs = () => {
    setPin('');
    setPassword('');
    setLegacyPassword('');
    setSetupPin('');
    setSetupConfirmPin('');
    setError('');
  };

  const selectAccount = (uname: string) => {
    setSelectedUsername(uname);
    setMode('login');
    setSignInMethod('pin');
    resetInputs();
    window.setTimeout(() => pinInputRef.current?.focus(), 40);
  };

  const handlePinChange = async (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 12);
    setPin(digits);
    if (error) setError('');

    // Authentic Windows Hello auto-unlock once the exact PIN digits are typed
    if (selectedUser?.pinHash && digits.length >= 4 && !busy) {
      const candidateHash = await hashPassword(digits, selectedUser.salt);
      if (candidateHash === selectedUser.pinHash) {
        setBusy(true);
        try {
          await loginWithPin(selectedUser.username, digits);
        } finally {
          setBusy(false);
        }
      }
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setError('');
    if (pin.length < 4) {
      setError('Enter your 4–12 digit PIN.');
      return;
    }
    setBusy(true);
    try {
      const res = await loginWithPin(selectedUser.username, pin);
      if (!res.ok) {
        setError(res.error || 'The PIN is incorrect. Try again.');
        setPin('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleLegacyPinSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setError('');
    if (!/^\d{4,12}$/.test(setupPin)) {
      setError('Choose a 4 to 12 digit numeric PIN.');
      return;
    }
    if (setupPin !== setupConfirmPin) {
      setError('PINs do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await setUserPin(selectedUser.username, setupPin, legacyPassword, true);
      if (!res.ok) setError(res.error || 'Could not set PIN.');
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setError('');
    setBusy(true);
    try {
      const res = await login(selectedUser.username, password);
      if (!res.ok) {
        setError(res.error || 'The password is incorrect.');
        setPassword('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{4,12}$/.test(regPin)) {
      setError('Windows PIN must be 4 to 12 digits.');
      return;
    }
    if (regPin !== regConfirmPin) {
      setError('PINs do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await createUserAccount(username, email, displayName, regPin, licenseKey);
      if (!res.ok) setError(res.error || 'Could not activate account.');
    } finally {
      setBusy(false);
    }
  };

  const needsInitialPinSetup = Boolean(selectedUser && !selectedUser.pinHash && signInMethod === 'pin');

  return (
    <div className="fixed inset-0 z-[9990] flex flex-col justify-between overflow-hidden bg-zinc-950 select-none">
      {/* Blurred wallpaper & acrylic scrim */}
      <img
        src={wallpaper.url}
        alt=""
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover scale-105 blur-[14px]"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-red-950/35 to-black/80" />

      {/* Top spacer for vertical centering */}
      <div className="relative z-10 h-10 shrink-0" />

      {/* Center Stage */}
      <div className="relative z-10 flex-1 flex items-center justify-center px-5 py-4 overflow-y-auto os-scroll">
        {mode === 'login' && selectedUser ? (
          <div className="w-full max-w-sm flex flex-col items-center text-center text-white">
            {/* Large Windows-style circular profile avatar */}
            <div
              className="w-28 h-28 rounded-full flex items-center justify-center text-4xl font-semibold text-white shadow-2xl ring-2 ring-white/25"
              style={{ backgroundColor: selectedUser.avatarColor }}
            >
              {selectedUser.displayName.slice(0, 1).toUpperCase()}
            </div>

            <h1 className="mt-5 text-2xl font-semibold tracking-tight text-white drop-shadow-sm">
              {selectedUser.displayName}
            </h1>
            <p className="mt-1 text-xs text-white/65">@{selectedUser.username}</p>

            {/* Case 1: Account has PIN -> Windows 11 single PIN input */}
            {!needsInitialPinSetup && signInMethod === 'pin' && (
              <form onSubmit={handlePinSubmit} autoComplete="off" className="mt-6 w-72">
                <div className="flex items-center rounded-md bg-zinc-900/80 backdrop-blur-xl border border-white/20 focus-within:border-red-500 shadow-2xl overflow-hidden transition-colors">
                  <input
                    ref={pinInputRef}
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={12}
                    name="proanos_win_pin"
                    autoComplete="new-password"
                    readOnly
                    onFocus={unlockAutofill}
                    autoFocus
                    value={pin}
                    onChange={(e) => handlePinChange(e.target.value)}
                    placeholder="PIN"
                    aria-label="PIN"
                    className="flex-1 min-w-0 bg-transparent px-3.5 py-2.5 text-sm text-white placeholder:text-white/50 tracking-[0.25em] focus:outline-none allow-select"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((s) => !s)}
                    title={showPin ? 'Hide PIN' : 'Show PIN'}
                    className="px-2.5 py-2.5 text-white/60 hover:text-white transition-colors"
                  >
                    {showPin ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    title="Sign in"
                    className="px-3.5 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white transition-colors flex items-center justify-center"
                  >
                    <ArrowRight size={16} />
                  </button>
                </div>

                {error && (
                  <p className="mt-3 text-xs text-red-200 bg-red-950/75 border border-red-500/40 rounded-md px-3 py-2">
                    {error}
                  </p>
                )}

                <div className="mt-5 flex items-center justify-center gap-4 text-xs text-white/75">
                  <button
                    type="button"
                    onClick={() => {
                      setSignInMethod('password');
                      setError('');
                    }}
                    className="hover:text-white underline-offset-4 hover:underline transition-colors"
                  >
                    Sign-in options
                  </button>
                </div>
              </form>
            )}

            {/* Case 2: Pre-PIN legacy account -> one-time PIN creation */}
            {needsInitialPinSetup && (
              <form
                onSubmit={handleLegacyPinSetup}
                autoComplete="off"
                className="mt-5 w-80 rounded-xl bg-zinc-950/80 backdrop-blur-2xl border border-white/15 p-4 text-left shadow-2xl space-y-3"
              >
                <p className="text-xs text-white/80 leading-relaxed">
                  Verify your password once to create a Windows PIN for instant sign-in.
                </p>
                <div>
                  <label className="block text-[11px] font-medium text-white/70 mb-1">Current Password</label>
                  <input
                    type="password"
                    name="proanos_legacy_pw"
                    autoComplete="new-password"
                    readOnly
                    onFocus={unlockAutofill}
                    required
                    value={legacyPassword}
                    onChange={(e) => setLegacyPassword(e.target.value)}
                    placeholder="Enter current password"
                    className="w-full px-3 py-2 text-sm rounded-md bg-white/10 border border-white/15 text-white placeholder:text-white/40 focus:outline-none focus:border-red-500 allow-select"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-white/70 mb-1">New PIN</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={12}
                      name="proanos_setup_pin"
                      autoComplete="new-password"
                      readOnly
                      onFocus={unlockAutofill}
                      required
                      value={setupPin}
                      onChange={(e) => setSetupPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder="4–12 digits"
                      className="w-full px-3 py-2 text-sm rounded-md bg-white/10 border border-white/15 text-white placeholder:text-white/40 tracking-widest focus:outline-none focus:border-red-500 allow-select"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-white/70 mb-1">Confirm PIN</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={12}
                      name="proanos_setup_pin_confirm"
                      autoComplete="new-password"
                      readOnly
                      onFocus={unlockAutofill}
                      required
                      value={setupConfirmPin}
                      onChange={(e) => setSetupConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder="Repeat PIN"
                      className="w-full px-3 py-2 text-sm rounded-md bg-white/10 border border-white/15 text-white placeholder:text-white/40 tracking-widest focus:outline-none focus:border-red-500 allow-select"
                    />
                  </div>
                </div>

                {error && (
                  <p className="text-xs text-red-200 bg-red-600/25 border border-red-500/40 rounded-md px-3 py-1.5">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full flex items-center justify-center gap-2 py-2 px-4 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-60 text-sm font-medium text-white transition-colors"
                >
                  <span>{busy ? 'Saving PIN...' : 'Set PIN & Sign In'}</span>
                  <ArrowRight size={15} />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSignInMethod('password');
                    setError('');
                  }}
                  className="w-full text-center text-xs text-white/65 hover:text-white transition-colors pt-1"
                >
                  Use password instead
                </button>
              </form>
            )}

            {/* Case 3: Password fallback */}
            {signInMethod === 'password' && (
              <form onSubmit={handlePasswordSubmit} autoComplete="off" className="mt-6 w-72">
                <div className="flex items-center rounded-md bg-zinc-900/80 backdrop-blur-xl border border-white/20 focus-within:border-red-500 shadow-2xl overflow-hidden transition-colors">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="proanos_win_password"
                    autoComplete="new-password"
                    readOnly
                    onFocus={unlockAutofill}
                    autoFocus
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="Password"
                    aria-label="Password"
                    className="flex-1 min-w-0 bg-transparent px-3.5 py-2.5 text-sm text-white placeholder:text-white/50 focus:outline-none allow-select"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    className="px-2.5 py-2.5 text-white/60 hover:text-white transition-colors"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    title="Sign in"
                    className="px-3.5 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white transition-colors flex items-center justify-center"
                  >
                    <ArrowRight size={16} />
                  </button>
                </div>

                {error && (
                  <p className="mt-3 text-xs text-red-200 bg-red-950/75 border border-red-500/40 rounded-md px-3 py-2">
                    {error}
                  </p>
                )}

                <div className="mt-5 flex items-center justify-center text-xs text-white/75">
                  <button
                    type="button"
                    onClick={() => {
                      setSignInMethod('pin');
                      setError('');
                    }}
                    className="hover:text-white underline-offset-4 hover:underline transition-colors"
                  >
                    {selectedUser.pinHash ? 'Use Windows PIN' : 'Set up a Windows PIN'}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          /* Activate Key / New Account Panel */
          <form
            onSubmit={handleRegisterSubmit}
            autoComplete="off"
            className="w-full max-w-md rounded-2xl bg-zinc-950/85 backdrop-blur-2xl border border-red-500/20 p-6 shadow-2xl text-slate-100"
          >
            {hasAccounts && (
              <div className="grid grid-cols-2 gap-1.5 p-1 mb-5 rounded-xl bg-white/5 border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    resetInputs();
                  }}
                  className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
                >
                  <LogIn size={13} />
                  <span>PIN Sign In</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('register')}
                  className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-medium bg-red-600 text-white shadow-sm transition-colors"
                >
                  <UserPlus size={13} />
                  <span>Activate Key</span>
                </button>
              </div>
            )}

            <div className="mb-4">
              <h2 className="text-lg font-semibold text-white">
                {hasAccounts ? 'Activate New Account' : 'Activate ProanOS'}
              </h2>
              <p className="mt-1 text-xs text-slate-300">
                Redeem a single-use license key and choose a numeric PIN for quick Windows-style login.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-300 mb-1">Email Address</label>
                <div className="relative">
                  <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    name="proanos_reg_email"
                    autoComplete="off"
                    readOnly
                    onFocus={unlockAutofill}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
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
                    name="proanos_reg_license"
                    autoComplete="off"
                    readOnly
                    onFocus={unlockAutofill}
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
                    name="proanos_reg_display"
                    autoComplete="off"
                    readOnly
                    onFocus={unlockAutofill}
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name"
                    className="w-full px-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">Username</label>
                  <input
                    type="text"
                    name="proanos_reg_user"
                    autoComplete="off"
                    readOnly
                    onFocus={unlockAutofill}
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="username"
                    className="w-full px-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 font-mono focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">Create PIN (4–12 digits)</label>
                  <div className="relative">
                    <Lock size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type={showRegPin ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={12}
                      name="proanos_reg_pin"
                      autoComplete="new-password"
                      readOnly
                      onFocus={unlockAutofill}
                      required
                      value={regPin}
                      onChange={(e) => setRegPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      placeholder="••••"
                      className="w-full pl-8 pr-8 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 tracking-widest focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPin((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      {showRegPin ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-300 mb-1">Confirm PIN</label>
                  <input
                    type={showRegPin ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={12}
                    name="proanos_reg_pin_confirm"
                    autoComplete="new-password"
                    readOnly
                    onFocus={unlockAutofill}
                    required
                    value={regConfirmPin}
                    onChange={(e) => setRegConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    placeholder="Repeat PIN"
                    className="w-full px-3 py-2 text-sm rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 tracking-widest focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
                  />
                </div>
              </div>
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
              <span>{busy ? 'Activating...' : 'Redeem Key & Activate'}</span>
              <ArrowRight size={15} />
            </button>
          </form>
        )}
      </div>

      {/* Bottom Bar: Windows 11 Account Switcher (left) + Live Clock (right) */}
      <div className="relative z-10 flex items-end justify-between gap-6 px-6 pb-6 pt-2">
        <div className="flex flex-col items-start gap-1.5 max-w-xs">
          {users.map((u) => {
            const active = mode === 'login' && selectedUser?.username === u.username;
            return (
              <button
                type="button"
                key={u.username}
                onClick={() => selectAccount(u.username)}
                className={`flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-left transition-colors ${
                  active
                    ? 'bg-white/20 text-white backdrop-blur-md shadow-sm'
                    : 'text-white/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span
                  className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold text-white shrink-0"
                  style={{ backgroundColor: u.avatarColor }}
                >
                  {u.displayName.slice(0, 1).toUpperCase()}
                </span>
                <span className="text-sm font-medium truncate max-w-[180px]">{u.displayName}</span>
              </button>
            );
          })}

          {mode === 'login' && (
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium text-white/75 hover:text-white hover:bg-white/10 transition-colors"
            >
              <UserPlus size={14} />
              <span>Activate Key</span>
            </button>
          )}
        </div>

        <div className="text-right text-white shrink-0">
          <div className="text-3xl sm:text-4xl font-semibold tracking-tight tabular-nums drop-shadow-sm">
            {timeStr}
          </div>
          <div className="mt-0.5 text-xs text-white/80">{dateStr}</div>
        </div>
      </div>
    </div>
  );
}
