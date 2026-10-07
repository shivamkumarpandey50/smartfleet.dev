import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api, errorMessage, get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { seen } from '../lib/seen';
import type { AppNotification } from '../opsTypes';
import type { Role } from '../types';

const ROLE_LABEL: Record<Role, string> = {
  CUSTOMER: 'Customer',
  RESTAURANT_ADMIN: 'Restaurant owner',
  DELIVERY_PARTNER: 'Driver',
  ADMIN: 'Admin',
};

const link = ({ isActive }: { isActive: boolean }) =>
  `rounded px-2 py-1 ${isActive ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-100'}`;

export default function Layout() {
  const { user, logout } = useAuth();
  const cart = useCart();
  const nav = useNavigate();
  const lastSeen = useSyncExternalStore(seen.subscribe, seen.get);

  // Liveness check of the gateway + restaurant-service (a public endpoint). Failing = show a clear banner.
  const apiStatus = useQuery({
    queryKey: ['api-status'],
    queryFn: async () => {
      await api.get('/restaurants', { params: { limit: 1 } });
      return true;
    },
    refetchInterval: 10000,
    retry: false,
  });

  const notifications = useQuery({
    queryKey: ['notifications', user?.id],
    queryFn: () => get<AppNotification[]>('/notifications'),
    enabled: Boolean(user),
    refetchInterval: 8000,
  });
  const unread = (notifications.data ?? []).filter((n) => n.createdAt > lastSeen).length;

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <header className="border-b bg-white">
        <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 px-4 py-3 text-sm">
          <Link to="/" className="mr-2 text-lg font-bold">SmartFleet</Link>
          <NavLink to="/" end className={link}>Restaurants</NavLink>
          {user?.role === 'CUSTOMER' && <NavLink to="/orders" className={link}>My orders</NavLink>}
          {user?.role === 'RESTAURANT_ADMIN' && <NavLink to="/dashboard" className={link}>Dashboard</NavLink>}
          {user?.role === 'DELIVERY_PARTNER' && <NavLink to="/driver" className={link}>Driver</NavLink>}
          {user?.role === 'ADMIN' && <NavLink to="/admin" className={link}>Admin</NavLink>}
          {user && (
            <NavLink to="/notifications" className={link}>
              Notifications
              {unread > 0 && <span className="ml-1 rounded-full bg-red-600 px-1.5 py-0.5 text-xs text-white">{unread}</span>}
            </NavLink>
          )}
          <span className="flex-1" />
          {user?.role === 'CUSTOMER' && <Link to="/checkout" className="rounded bg-gray-900 px-3 py-1 text-white">Cart ({cart.count})</Link>}
          {user ? (
            <>
              <span className="text-gray-600">{user.fullName} <span className="rounded bg-gray-100 px-2 py-0.5 text-xs">{ROLE_LABEL[user.role]}</span></span>
              <button className="underline" onClick={async () => { await logout(); nav('/login'); }}>Logout</button>
            </>
          ) : (
            <>
              <NavLink to="/login" className={link}>Login</NavLink>
              <NavLink to="/register" className={link}>Register</NavLink>
            </>
          )}
        </nav>
        {apiStatus.isError && (
          <div className="border-t border-red-200 bg-red-50 px-4 py-2 text-center text-sm text-red-800">
            Backend problem: {errorMessage(apiStatus.error)}
          </div>
        )}
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6"><Outlet /></main>
    </div>
  );
}