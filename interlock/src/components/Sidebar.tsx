import React from 'react';
import { NavigationPath } from '../types';
import { AuthUser } from '../lib/authClient';

interface SidebarProps {
  currentPath: NavigationPath;
  onNavigate: (path: NavigationPath) => void;
  clusterHealth?: string;
  user?: AuthUser | null;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentPath,
  onNavigate,
  clusterHealth = 'OFFLINE',
  user = null,
}) => {
  const menuItems = [
    { id: 'team-workspace' as NavigationPath, label: 'Team & Workspace', icon: 'group', step: '01' },
    { id: 'connect-agents' as NavigationPath, label: 'Connect Agents', icon: 'hub', step: '02' },
    { id: 'pair-agent' as NavigationPath, label: 'Pair Your Agent', icon: 'key', step: '03' },
    { id: 'agent-fleet-dashboard' as NavigationPath, label: 'Fleet Dashboard', icon: 'grid_view', step: '04' },
  ];

  return (
    <aside className="fixed left-0 top-16 h-[calc(100vh-4rem)] w-60 bg-black border-r border-white/20 z-40 hidden lg:flex flex-col justify-between overflow-y-auto py-6 px-4">
      <div className="flex flex-col gap-6">
        <div className="px-2 font-mono text-[11px] text-white uppercase tracking-wider">
          Navigation
        </div>

        <nav className="flex flex-col gap-1.5">
          {menuItems.map((item) => {
            const isActive = currentPath === item.id;
            return (
              <button
                key={item.id} aria-current={isActive ? 'page' : undefined}
                onClick={() => onNavigate(item.id)}
                className={`flex items-center justify-between px-3 py-2.5 rounded-lg text-left transition-all cursor-pointer w-full ${
                  isActive
                    ? 'bg-white text-black font-medium'
                    : 'text-white hover:bg-white/10 hover:text-white'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-[18px]">
                    {item.icon}
                  </span>
                  <span className="text-sm">{item.label}</span>
                </div>
                <span className="font-mono text-[11px]">{item.step}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-3">
        {/* Signed-in identity (Gmail / GitHub) — the real session, not a mock */}
        <button
          onClick={() => onNavigate('auth')}
          className={`flex items-center justify-between p-3 rounded-lg border transition-all text-left cursor-pointer ${
            currentPath === 'auth'
              ? 'bg-black border-white text-white'
              : 'bg-black border-white/25 hover:border-white text-white'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {user?.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="w-6 h-6 rounded-full object-cover border border-white/40 shrink-0"
              />
            ) : (
              <span className="material-symbols-outlined text-[16px] text-white">
                {user ? 'verified_user' : 'key'}
              </span>
            )}
            <div className="flex flex-col min-w-0">
              <span className="font-mono text-[11px] text-white uppercase">
                {user ? 'Signed in' : 'Session'}
              </span>
              <span className="font-mono text-xs text-white truncate">
                {user ? user.name : 'Not authenticated'}
              </span>
              <span className="font-mono text-[11px] text-white truncate">
                {user ? user.providerLabel.toUpperCase() : 'SIGN IN REQUIRED'}
              </span>
            </div>
          </div>
          <span className="material-symbols-outlined text-[16px] text-white">chevron_right</span>
        </button>

        {/* Mesh Status */}
        <div className="p-3 bg-black rounded-lg flex items-center justify-between border border-white/20 font-mono text-xs">
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${clusterHealth === 'LIVE MESH' ? 'bg-white' : 'border border-white'}`}></span>
            <span className="text-white text-[11px]">Mesh Health</span>
          </div>
          <span className="text-white font-medium text-[11px]">{user ? clusterHealth : 'LOCKED'}</span>
        </div>
      </div>
    </aside>
  );
};
