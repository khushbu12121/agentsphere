'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { api, session } from './api';

export interface Me {
  user: { id: string; email: string; name: string } | null;
  organization: { id: string; name: string; slug: string; default_provider: string };
  role: 'owner' | 'builder' | 'operator' | 'auditor';
  roleLabel: string;
  permissions: string[];
}

interface Ctx {
  me: Me | null;
  loading: boolean;
  can: (p: string) => boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (body: { orgName: string; name: string; email: string; password: string }) => Promise<void>;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
}

const AuthContext = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const qc = useQueryClient();

  const reload = useCallback(async () => {
    if (!session.get()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      setMe(await api.get<Me>('/auth/me'));
    } catch {
      session.clear();
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const login = async (email: string, password: string) => {
    const d = await api.post('/auth/login', { email, password });
    session.set({ accessToken: d.accessToken, refreshToken: d.refreshToken });
    qc.clear();
    await reload();
  };
  const register = async (body: { orgName: string; name: string; email: string; password: string }) => {
    const d = await api.post('/auth/register', body);
    session.set({ accessToken: d.accessToken, refreshToken: d.refreshToken });
    qc.clear();
    await reload();
  };
  const logout = async () => {
    const s = session.get();
    if (s?.refreshToken) await api.post('/auth/logout', { refreshToken: s.refreshToken }).catch(() => undefined);
    session.clear();
    qc.clear();
    setMe(null);
    router.replace('/login');
  };
  const can = (p: string) => !!me?.permissions?.includes(p);

  return <AuthContext.Provider value={{ me, loading, can, login, register, logout, reload }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const c = useContext(AuthContext);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
