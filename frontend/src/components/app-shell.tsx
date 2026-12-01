'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity, BarChart3, BookOpen, Bot, ChevronsUpDown, LayoutDashboard, LogOut, Menu, ScrollText, Settings, ShieldCheck, Sparkles, Workflow, Wrench, X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const NAV = [
  { section: 'Overview', items: [{ href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard }] },
  {
    section: 'Build',
    items: [
      { href: '/agents', label: 'Agents', icon: Bot },
      { href: '/tools', label: 'Tools', icon: Wrench },
      { href: '/knowledge', label: 'Knowledge', icon: BookOpen },
      { href: '/workflows', label: 'Workflows', icon: Workflow },
    ],
  },
  {
    section: 'Operate',
    items: [
      { href: '/executions', label: 'Executions', icon: Activity },
      { href: '/approvals', label: 'Approvals', icon: ShieldCheck, badge: 'approvals' },
      { href: '/usage', label: 'Usage & Billing', icon: BarChart3 },
    ],
  },
  {
    section: 'Admin',
    items: [
      { href: '/audit', label: 'Audit log', icon: ScrollText, perm: 'audit:read' },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const { me, can, logout } = useAuth();
  const pending = useQuery({
    queryKey: ['approvals', 'pending-count'],
    queryFn: () => api.get<any[]>('/approvals?status=pending'),
    refetchInterval: 15000,
    enabled: !!me,
  });
  const pendingCount = pending.data?.length ?? 0;

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2 px-4">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink text-white"><Sparkles className="h-4 w-4" /></div>
        <span className="text-[15px] font-semibold tracking-tight">AgentSphere</span>
      </div>
      <div className="mx-3 mb-2 flex items-center justify-between rounded-lg border border-line bg-white px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-brand-50 text-[11px] font-semibold text-brand-600">{me?.organization.name?.[0] ?? 'A'}</div>
          <div className="min-w-0">
            <p className="truncate text-[12.5px] font-medium leading-tight">{me?.organization.name}</p>
            <p className="text-[11px] leading-tight text-ink-3">{me?.roleLabel}</p>
          </div>
        </div>
        <ChevronsUpDown className="h-3.5 w-3.5 text-ink-3" />
      </div>
      <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-2">
        {NAV.map((g) => (
          <div key={g.section}>
            <p className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wider text-ink-3">{g.section}</p>
            <div className="space-y-0.5">
              {g.items.filter((i: any) => !i.perm || can(i.perm)).map((i: any) => {
                const active = path === i.href || path.startsWith(i.href + '/');
                const Icon = i.icon;
                return (
                  <Link key={i.href} href={i.href} onClick={onNavigate}
                    className={cn('group flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13.5px] transition-colors', active ? 'bg-white font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-line' : 'text-ink-2 hover:bg-zinc-100 hover:text-ink')}>
                    <Icon className={cn('h-4 w-4', active ? 'text-ink' : 'text-ink-3 group-hover:text-ink-2')} />
                    <span className="flex-1">{i.label}</span>
                    {i.badge === 'approvals' && pendingCount > 0 && <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold text-white">{pendingCount}</span>}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-line p-3">
        <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-200 text-[12px] font-semibold text-ink-2">{me?.user?.name?.split(' ').map((p) => p[0]).join('').slice(0, 2)}</div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12.5px] font-medium">{me?.user?.name}</p>
            <p className="truncate text-[11.5px] text-ink-3">{me?.user?.email}</p>
          </div>
          <button onClick={logout} className="rounded-md p-1.5 text-ink-3 hover:bg-zinc-100 hover:text-ink" title="Sign out" aria-label="Sign out"><LogOut className="h-4 w-4" /></button>
        </div>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 border-r border-line bg-[#f6f6f7] lg:block">
        <Sidebar />
      </aside>
      <div className="sticky top-0 z-20 flex h-12 items-center justify-between border-b border-line bg-white/90 px-4 backdrop-blur lg:hidden">
        <div className="flex items-center gap-2"><Sparkles className="h-4 w-4" /><span className="font-semibold">AgentSphere</span></div>
        <button onClick={() => setOpen(true)} aria-label="Open menu" className="rounded-md p-1.5 hover:bg-zinc-100"><Menu className="h-5 w-5" /></button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 bg-[#f6f6f7] shadow-xl">
            <button onClick={() => setOpen(false)} className="absolute right-2 top-3 rounded-md p-1.5 hover:bg-zinc-200" aria-label="Close menu"><X className="h-4 w-4" /></button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <main className="lg:pl-60">
        <div className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}
