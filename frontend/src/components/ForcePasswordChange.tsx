
import React, { useState } from 'react';
import { apiRequest, apiLogout } from '../lib/apiClient';
import { User } from '../types';
import { Lock, LogOut, Eye, EyeOff } from 'lucide-react';

export default function ForcePasswordChange({
  user,
  onComplete,
}: {
  user: User;
  onComplete: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);

  const [loading, setLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!currentPassword) {
      setError('Please enter your current password.');
      return;
    }

    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please verify and re-enter.');
      return;
    }

    if (currentPassword === newPassword) {
      setError('New password must be different from your current password.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await apiRequest('/accounts/password-change/', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
          confirm_new_password: confirmPassword,
        }),
      });

      onComplete();
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to update password.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;

    setSigningOut(true);
    setError(null);

    try {
      await apiLogout();
      window.location.reload();
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to sign out. Please try again.'
      );
      setSigningOut(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/95 backdrop-blur-sm p-6">
      <div className="bg-white rounded-[32px] p-8 max-w-md w-full shadow-2xl border border-slate-150 space-y-6">

        <div className="flex flex-col items-center text-center">
          <div className="w-14 h-14 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
            <Lock size={28} />
          </div>

          <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight">
            Security Update Required
          </h2>

          <p className="text-xs text-slate-500 font-medium leading-relaxed mt-1">
            Your account ({user.displayName || user.email}) requires an immediate password update before accessing the system.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">

          {/* Current Password */}
          <div className="space-y-1.5 text-left">
            <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">
              Current Password
            </label>

            <div className="relative">
              <input
                type={showCurrentPw ? 'text' : 'password'}
                required
                value={currentPassword}
                onChange={e => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                autoComplete="current-password"
                className="w-full bg-slate-50 border-2 border-slate-150 rounded-2xl pl-5 pr-12 py-3.5 text-sm font-bold text-slate-900 focus:border-indigo-600 focus:bg-white outline-none transition-all"
              />

              <button
                type="button"
                onClick={() => setShowCurrentPw(prev => !prev)}
                aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer p-1"
              >
                {showCurrentPw ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {/* New Password */}
          <div className="space-y-1.5 text-left">
            <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">
              New Password
            </label>

            <div className="relative">
              <input
                type={showNewPw ? 'text' : 'password'}
                required
                minLength={6}
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                autoComplete="new-password"
                className="w-full bg-slate-50 border-2 border-slate-150 rounded-2xl pl-5 pr-12 py-3.5 text-sm font-bold text-slate-900 focus:border-indigo-600 focus:bg-white outline-none transition-all"
              />

              <button
                type="button"
                onClick={() => setShowNewPw(prev => !prev)}
                aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer p-1"
              >
                {showNewPw ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {/* Confirm New Password */}
          <div className="space-y-1.5 text-left">
            <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">
              Confirm New Password
            </label>

            <div className="relative">
              <input
                type={showConfirmPw ? 'text' : 'password'}
                required
                minLength={6}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Re-type new password"
                autoComplete="new-password"
                className="w-full bg-slate-50 border-2 border-slate-150 rounded-2xl pl-5 pr-12 py-3.5 text-sm font-bold text-slate-900 focus:border-indigo-600 focus:bg-white outline-none transition-all"
              />

              <button
                type="button"
                onClick={() => setShowConfirmPw(prev => !prev)}
                aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer p-1"
              >
                {showConfirmPw ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-semibold text-center">
              {error}
            </div>
          )}

          <button
            disabled={loading || signingOut}
            type="submit"
            className="w-full bg-indigo-600 text-white rounded-2xl py-4 font-black text-xs uppercase tracking-widest hover:bg-slate-900 transition-all cursor-pointer shadow-md disabled:opacity-50"
          >
            {loading ? 'Updating Password...' : 'Save Password & Continue'}
          </button>
        </form>

        <div className="pt-2 border-t border-slate-100 text-center">
          <button
            type="button"
            onClick={handleSignOut}
            disabled={loading || signingOut}
            className="text-slate-400 hover:text-rose-600 font-bold text-xs uppercase tracking-widest transition-colors flex items-center justify-center gap-2 mx-auto cursor-pointer disabled:opacity-50"
          >
            <LogOut size={14} />
            {signingOut ? 'Signing Out...' : 'Sign out instead'}
          </button>
        </div>

      </div>
    </div>
  );
}
