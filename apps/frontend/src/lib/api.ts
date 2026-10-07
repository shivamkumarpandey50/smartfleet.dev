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

const SERVICES: [RegExp, string][] = [
  [/^\/(auth|users)|^\/admin\/users/, 'user-service'],
  [/^\/restaurants/, 'restaurant-service'],
  [/^\/orders|^\/admin\/orders/, 'order-service'],
  [/^\/deliveries|^\/admin\/drivers/, 'delivery-service'],
  [/^\/notifications/, 'notification-service'],
  [/^\/admin\/analytics/, 'analytics-service'],
];

export function errorMessage(e: unknown): string {
  if (!axios.isAxiosError(e)) return 'Something went wrong';
  const status = e.response?.status;
  const body = e.response?.data as { message?: string } | undefined;
  // No response at all, or an empty 500 from the dev proxy: the gateway itself is not running.
  if (!e.response || (status === 500 && !body?.message)) {
    return 'Cannot reach the SmartFleet API. The gateway (port 3000) is probably not running. Start everything with .\\scripts\\dev.ps1 and reload this page.';
  }
  if (status === 502 || status === 504) {
    const service = SERVICES.find(([re]) => re.test(e.config?.url ?? ''))?.[1] ?? 'A backend service';
    return `${service} is not reachable right now (HTTP ${status}). It is probably stopped or still starting. Check Admin > System, or start it with .\\scripts\\dev.ps1.`;
  }
  if (status === 429) return 'Too many requests. Please wait a minute and try again.';
  return body?.message ?? e.message;
}