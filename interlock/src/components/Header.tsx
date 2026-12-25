import React from 'react';
import { NavigationPath } from '../types';
import { BRAND_LOGO_URL } from '../data/mockData';
import { AuthUser } from '../lib/authClient';

interface HeaderProps {
  currentPath: NavigationPath;
  onNavigate: (path: NavigationPath) => void;
  /** The signed-in identity — null while signed out or still probing. */
  user: AuthUser | null;
  onSignOut?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ currentPath, onNavigate, user, onSignOut }) => {
  const [open, setOpen] = React.useState(false);
  const pages: [NavigationPath, string][] = [
    ['team-workspace', 'Team & Workspace'],
    ['connect-agents', 'Connect Agents'],
    ['pair-agent', 'Pair Your Agent'],
    ['agent-fleet-dashboard', 'Fleet Dashboard'],
    ['auth', 'Account'],
  ];
  return (
    <header className="fixed inset-x-0 top-0 z-50 bg-black border-b border-white/20"
      onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
      <div className="h-16 px-5 lg:px-10 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <img alt="" className="size-8" src={BRAND_LOGO_URL} />
          <span className="text-xl font-semibold tracking-tight">Interlock</span>
        </div>
        {user && (
          <div className="flex items-center gap-5 text-sm">
            <button className="lg:hidden cursor-pointer" aria-expanded={open}
              aria-controls="workspace-menu" onClick={() => setOpen(!open)}>
              {open ? 'Close' : 'Menu'}
            </button>
            <button className="cursor-pointer hover:underline" onClick={onSignOut}>Sign out</button>
          </div>
        )}
      </div>
      {user && open && (
        <nav id="workspace-menu" className="lg:hidden p-3 border-t border-white/20">
          {pages.map(([path, label]) => (
            <button key={path} aria-current={currentPath === path ? 'page' : undefined}
              onClick={() => { onNavigate(path); setOpen(false); }}
              className="block w-full text-left p-3 rounded-md aria-[current=page]:bg-white aria-[current=page]:text-black">
              {label}
            </button>
          ))}
        </nav>
      )}
    </header>
  );
};
