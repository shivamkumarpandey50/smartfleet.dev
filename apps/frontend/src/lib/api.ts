import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import type { AuthState } from '../types';

const KEY = 'sf_auth';

// Trade-off: sessionStorage is simple but readable by injected scripts (XSS). Week 4 hardening moves the
// refresh token to an httpOnly cookie.
export const authStorage = {
  get(): AuthState | null {
    try {
      const raw = sessionStorage.getItem(KEY);
      return raw ? (JSON.parse(raw) as AuthState) : null;
    } catch {
      return null;
    }
  },
  set(state: AuthState) {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  },
  clear() {
    sessionStorage.removeItem(KEY);
  },
};

export const api = axios.create({ baseURL: '/api' });

api.interceptors.request.use((config) => {
  const auth = authStorage.get();
  if (auth) config.headers.Authorization = `Bearer ${auth.accessToken}`;
  return config;
});

let refreshing: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const auth = authStorage.get();
  if (!auth) return null;
  try {
    // Plain axios (not `api`) so a failing refresh cannot recurse through the interceptor.
    const res = await axios.post('/api/auth/refresh', { refreshToken: auth.refreshToken });
    const d = res.data.data as { accessToken: string; refreshToken: string };
    authStorage.set({ ...auth, accessToken: d.accessToken, refreshToken: d.refreshToken });
    return d.accessToken;
  } catch {
    return null;
  }
}

api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const original = error.config as (AxiosRequestConfig & { _retried?: boolean }) | undefined;
    const isAuthCall = original?.url?.startsWith('/auth/');
    if (error.response?.status === 401 && original && !original._retried && !isAuthCall) {
      original._retried = true;
      // Many parallel 401s share one refresh call (refresh tokens are single-use).
      refreshing ??= refreshAccessToken().finally(() => {
        refreshing = null;
      });
      const token = await refreshing;
      if (token) {
        original.headers = { ...original.headers, Authorization: `Bearer ${token}` };
        return api(original);
      }
      authStorage.clear();
      window.location.assign('/login');
    }
    return Promise.reject(error);
  },
);

export async function get<T>(url: string, params?: object): Promise<T> {
  const r = await api.get(url, { params });
  return r.data.data as T;
}
export async function post<T>(url: string, body?: object, headers?: Record<string, string>): Promise<T> {
  const r = await api.post(url, body ?? {}, { headers });
  return r.data.data as T;
}
export async function patch<T>(url: string, body: object): Promise<T> {
  const r = await api.patch(url, body);
  return r.data.data as T;
}

export function errorMessage(e: unknown): string {
  if (axios.isAxiosError(e)) return (e.response?.data as { message?: string } | undefined)?.message ?? e.message;
  return 'Something went wrong';
}