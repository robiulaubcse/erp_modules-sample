import React, { useState } from 'react';
import { updatePassword, signOut } from 'firebase/auth';
import { doc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { User } from '../types';
import { Lock, LogOut, Eye, EyeOff } from 'lucide-react';

export default function ForcePasswordChange({ user, onComplete }: { user: User, onComplete: () => void }) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please verify and re-enter.');
      return;
    }
    setLoading(true);
    setError(null);

    try {
      if (auth && auth.currentUser) {
        const firebaseNewPass = newPassword.length < 6 ? `${newPassword}_bclsec` : newPassword;
        await updatePassword(auth.currentUser, firebaseNewPass);
        if (db) {
          await updateDoc(doc(db, 'users', user.uid), {
            mustChangePassword: false,
            updatedAt: new Date().toISOString()
          });
        }
        onComplete();
      }
    } catch (err: any) {
      if (err.code === 'auth/requires-recent-login') {
        setError('For security, your session has expired. Please sign out and sign in again, then update your password.');
      } else {
        setError(err.message || 'Failed to update password.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    if (auth) {
      await signOut(auth);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/95 backdrop-blur-sm p-6">
      <div className="bg-white rounded-[32px] p-8 max-w-md w-full shadow-2xl border border-slate-150 space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="w-14 h-14 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4">
            <Lock size={28} />
          </div>
          <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tight">Security Update Required</h2>
          <p className="text-xs text-slate-500 font-medium leading-relaxed mt-1">
            Your account ({user.displayName || user.email}) requires an immediate password update before accessing the system.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5 text-left">
            <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">New Password</label>
            <div className="relative">
              <input 
                type={showNewPw ? 'text' : 'password'} 
                required 
                minLength={6} 
                value={newPassword} 
                onChange={e => setNewPassword(e.target.value)} 
                placeholder="Minimum 6 characters"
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

          <div className="space-y-1.5 text-left">
            <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">Confirm New Password</label>
            <div className="relative">
              <input 
                type={showConfirmPw ? 'text' : 'password'} 
                required 
                minLength={6} 
                value={confirmPassword} 
                onChange={e => setConfirmPassword(e.target.value)} 
                placeholder="Re-type new password"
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
            disabled={loading} 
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
            className="text-slate-400 hover:text-rose-600 font-bold text-xs uppercase tracking-widest transition-colors flex items-center justify-center gap-2 mx-auto cursor-pointer"
          >
            <LogOut size={14} /> Sign out instead
          </button>
        </div>
      </div>
    </div>
  );
}
