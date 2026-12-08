
import React, { useState } from 'react';
import { apiRequest } from '../lib/apiClient';
import { Eye, EyeOff } from 'lucide-react';

export default function RegistrationForm({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      await apiRequest('/accounts/register/', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          display_name: displayName.trim(),
          password,
        }),
      });

      setSuccess(true);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to create account.'
      );
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="w-full space-y-4 text-center">
        <div className="text-emerald-500 font-black text-2xl">
          Access Requested
        </div>
        <p className="text-slate-500 text-sm">
          Your account has been created with 'PENDING' access.
          An administrator must approve your role.
        </p>
        <button
          onClick={onBack}
          className="w-full bg-slate-900 text-white rounded-2xl py-3 font-bold text-xs uppercase tracking-widest"
        >
          Back to Login
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="w-full space-y-4">
      <div className="space-y-1.5 text-left">
        <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">
          Display Name
        </label>
        <input
          type="text"
          required
          value={displayName}
          onChange={e => setDisplayName(e.target.value)}
          className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 text-sm focus:ring-2 focus:ring-indigo-600 outline-none"
        />
      </div>

      <div className="space-y-1.5 text-left">
        <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">
          Email
        </label>
        <input
          type="email"
          required
          value={email}
          onChange={e => setEmail(e.target.value)}
          className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 text-sm focus:ring-2 focus:ring-indigo-600 outline-none"
        />
      </div>

      <div className="space-y-1.5 text-left">
        <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">
          Password
        </label>
        <div className="relative">
          <input
            type={showPassword ? 'text' : 'password'}
            required
            value={password}
            onChange={e => setPassword(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-2xl pl-4 pr-11 py-3 text-sm focus:ring-2 focus:ring-indigo-600 outline-none"
          />
          <button
            type="button"
            onClick={() => setShowPassword(prev => !prev)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer p-1"
          >
            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
      </div>

      {error && (
        <div className="text-rose-500 text-xs font-bold text-center">
          {error}
        </div>
      )}

      <button
        disabled={loading}
        type="submit"
        className="w-full bg-indigo-600 text-white rounded-2xl py-3 font-bold text-xs uppercase tracking-widest hover:bg-indigo-700 transition-all cursor-pointer"
      >
        {loading ? 'Requesting...' : 'Request Access'}
      </button>

      <button
        type="button"
        onClick={onBack}
        className="w-full text-slate-400 hover:text-slate-600 font-bold text-xs uppercase tracking-widest"
      >
        Back to Login
      </button>
    </form>
  );
}
