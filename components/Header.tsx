import React from 'react';
import type { User } from 'firebase/auth';

interface HeaderProps {
  onOpenSettings: () => void;
  configStatus: 'none' | 'partial' | 'full';
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

const Header: React.FC<HeaderProps> = ({
  onOpenSettings,
  configStatus,
  user,
  authReady,
  isSigningIn,
  onSignIn,
  onSignOut,
}) => {
  const statusConfig = {
    none: { label: 'Missing GSC Key', class: 'bg-red-50 text-red-700 border-red-200' },
    partial: { label: 'JSON Loaded (No Token)', class: 'bg-amber-50 text-amber-700 border-amber-200' },
    full: { label: 'GSC API Active', class: 'bg-green-50 text-green-700 border-green-200' },
  };

  const currentStatus = statusConfig[configStatus];

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center shrink-0">
            <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </div>
          <h1 className="text-xl font-bold text-slate-800 tracking-tight truncate">
            IndexMaster <span className="text-indigo-600">Pro</span>
          </h1>
        </div>

        <div className="flex items-center space-x-3 shrink-0">
          <span
            className={`hidden sm:inline-flex text-[10px] font-bold px-2.5 py-1 rounded-full border uppercase tracking-wider transition-colors ${currentStatus.class}`}
          >
            {currentStatus.label}
          </span>

          {authReady && (
            user ? (
              <div className="flex items-center space-x-2 bg-slate-50 border border-slate-200 rounded-full pl-1.5 pr-2.5 py-1">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'User'}
                    referrerPolicy="no-referrer"
                    className="w-6 h-6 rounded-full object-cover"
                  />
                ) : (
                  <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-[11px] font-bold">
                    {(user.email || 'U')[0].toUpperCase()}
                  </div>
                )}
                <div className="hidden md:flex flex-col leading-tight">
                  <span className="text-[11px] font-bold text-slate-700 max-w-[140px] truncate">
                    {user.displayName || user.email}
                  </span>
                  <span className="text-[9px] font-bold text-emerald-600 uppercase tracking-wider">
                    Firestore Synced
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="text-[11px] font-semibold text-slate-500 hover:text-red-600 pl-1 transition-colors"
                  title="Sign out"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isSigningIn}
                onClick={onSignIn}
                className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg transition-all disabled:opacity-50 flex items-center space-x-1.5 shadow-sm"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.24-.93 2.29-1.97 3v2.49h3.19c1.86-1.72 2.94-4.25 2.94-7.25 0-.42-.04-.83-.25-1.22z" />
                  <path d="M12.17 22c2.66 0 4.89-.88 6.52-2.38l-3.19-2.49c-.88.59-2.01.95-3.33.95-2.56 0-4.73-1.73-5.51-4.05H3.38v2.56C5 19.83 8.33 22 12.17 22z" />
                  <path d="M6.66 14.03a5.88 5.88 0 010-3.82V7.65H3.38a9.89 9.89 0 000 8.94l3.28-2.56z" />
                  <path d="M12.17 6.16c1.45 0 2.75.5 3.77 1.48l2.82-2.82C17.05 3.22 14.83 2.24 12.17 2.24c-3.84 0-7.17 2.17-8.79 5.41l3.28 2.56c.78-2.32 2.95-4.05 5.51-4.05z" />
                </svg>
                <span>{isSigningIn ? 'Signing in...' : 'Sign in'}</span>
              </button>
            )
          )}

          <button
            onClick={onOpenSettings}
            className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors"
            title="Configure GSC API Credentials"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
};

export default Header;
