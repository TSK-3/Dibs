import React from 'react';
import { Activity, Boxes, CircleUserRound, LayoutGrid, LogOut, Menu, Plug, X } from 'lucide-react';
import { NavigationPath } from '../types';
import { BRAND_LOGO_URL } from '../data/mockData';
import { AuthUser } from '../lib/authClient';

interface HeaderProps {
  currentPath: NavigationPath;
  onNavigate: (path: NavigationPath) => void;
  user: AuthUser | null;
  connection?: string;
  onSignOut?: () => void;
}

const pages = [
  { path: 'team-workspace', name: 'Workspace', Icon: LayoutGrid },
  { path: 'connect-agents', name: 'Agents', Icon: Boxes },
  { path: 'pair-agent', name: 'Pairing', Icon: Plug },
  { path: 'agent-fleet-dashboard', name: 'Dashboard', Icon: Activity },
] as const;

export function Header({ currentPath, onNavigate, user, onSignOut, connection }: HeaderProps) {
  const [open, setOpen] = React.useState(false);
  const go = (path: NavigationPath) => {
    setOpen(false);
    onNavigate(path);
    window.scrollTo(0, 0);
  };
  return (
    <header className="fixed inset-x-0 top-0 z-50 bg-black border-b border-white/20"
      onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
      <div className="mx-auto max-w-7xl h-16 px-5 sm:px-10 flex items-center justify-between gap-3">
        <button className="flex items-center gap-2.5" onClick={() => go(user ? 'team-workspace' : 'auth')}>
          <img alt="" className="size-7" src={BRAND_LOGO_URL} />
          <span className="text-xl font-semibold tracking-tight">Interlock</span>
        </button>
        {user ? <>
          <nav aria-label="Workspace" id="workspace-menu"
            className={`${open ? 'flex' : 'hidden'} absolute inset-x-0 top-16 bg-black border-b border-white/25 flex-col p-3 lg:static lg:flex lg:flex-row lg:p-0 lg:border-none gap-1`}>
            {pages.map(({path, name, Icon}) => (
              <button key={path} aria-current={currentPath === path ? 'page' : undefined}
                onClick={() => go(path)} className="nav-item">
                <Icon size={16} />{name}
              </button>
            ))}
            <button className="nav-item lg:hidden" onClick={() => go('auth')}><CircleUserRound size={16} />Account</button>
            <button className="nav-item lg:hidden" onClick={onSignOut}><LogOut size={16} />Sign out</button>
          </nav>
          <div className="flex items-center gap-4 text-sm">
            {connection && <span className="flex items-center gap-2 text-xs">
              <span className={`size-2 rounded-full border border-white ${connection === 'Online' ? 'bg-white' : ''}`} />
              {connection}
            </span>}
            <button className="lg:hidden p-2" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open}
              aria-controls="workspace-menu" onClick={() => setOpen(!open)}>
              {open ? <X size={20} /> : <Menu size={20} />}
            </button>
            <button className="hidden lg:flex size-8 items-center justify-center rounded-full border border-white/40 hover:border-white"
              aria-label="Account" title={user.name} onClick={() => go('auth')}>
              {user.name.slice(0,1).toUpperCase()}
            </button>
            <button className="hidden lg:block" aria-label="Sign out" title="Sign out" onClick={onSignOut}><LogOut size={17} /></button>
          </div>
        </> : <a href="#example" className="text-sm hover:underline underline-offset-4">Try an example ↘</a>}
      </div>
    </header>
  );
}
