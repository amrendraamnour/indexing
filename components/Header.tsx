
import React from 'react';

interface HeaderProps {
  onOpenSettings: () => void;
  onOpenStatus?: () => void;
  configStatus: 'none' | 'partial' | 'full';
}

const Header: React.FC<HeaderProps> = ({ onOpenSettings, configStatus, onOpenStatus }) => {
  const statusConfig = {
    none: { label: 'Missing Credentials', class: 'bg-red-50 text-red-700 border-red-200' },
    partial: { label: 'JSON Loaded (No Token)', class: 'bg-amber-50 text-amber-700 border-amber-200' },
    full: { label: 'API Fully Active', class: 'bg-green-50 text-green-700 border-green-200' }
  };

  const currentStatus = statusConfig[configStatus];

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center">
            <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </div>
          <h1 className="text-xl font-bold text-slate-800 tracking-tight">IndexMaster <span className="text-indigo-600">Pro</span></h1>
        </div>
        <div className="flex items-center space-x-4">
          <span className={`text-[10px] font-bold px-2 py-1 rounded-full border uppercase tracking-wider transition-colors ${currentStatus.class}`}>
            {currentStatus.label}
          </span>
          <button
            onClick={onOpenStatus}
            title="Search Status"
            className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M9 17v-6a2 2 0 012-2h2a2 2 0 012 2v6"/><path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M12 3v4"/><path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M5 21h14"/></svg>
          </button>
          <button 
            onClick={onOpenSettings}
            className="p-2 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors"
            title="Configure API Credentials"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37a1.724 1.724 0 002.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
};

export default Header;
