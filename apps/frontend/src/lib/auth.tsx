import { createContext, useContext, useState, type ReactNode } from 'react';
import { authStorage, post } from './api';
import type { AuthState, Role, User } from '../types';

interface AuthCtx {
  user: User | null;
  login(email: string, password: string): Promise<User>;
  register(input: { email: string; password: string; fullName: string; role: Role }): Promise<User>;
  logout(): Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => authStorage.get()?.user ?? null);

  const save = (s: AuthState) => {
    authStorage.set(s);
    setUser(s.user);
    return s.user;
  };

  const value: AuthCtx = {
    user,
    login: async (email, password) => save(await post<AuthState>('/auth/login', { email, password })),
    register: async (input) => save(await post<AuthState>('/auth/register', input)),
    logout: async () => {
      const auth = authStorage.get();
      if (auth) await post('/auth/logout', { refreshToken: auth.refreshToken }).catch(() => undefined);
      authStorage.clear();
      setUser(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}