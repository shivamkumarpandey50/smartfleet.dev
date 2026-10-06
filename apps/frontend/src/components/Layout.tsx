import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { seen } from '../lib/seen';
import type { AppNotification } from '../opsTypes';

export default function Layout() {
  const { user, logout } = useAuth();
  const cart = useCart();
  const nav = useNavigate();
  const lastSeen = useSyncExternalStore(seen.subscribe, seen.get);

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
        <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-4 px-4 py-3 text-sm">
          <Link to="/" className="text-lg font-bold">SmartFleet</Link>
          <div className="flex flex-1 flex-wrap gap-4">
            {user?.role === 'CUSTOMER' && <Link to="/orders">My orders</Link>}
            {user?.role === 'RESTAURANT_ADMIN' && <Link to="/dashboard">Dashboard</Link>}
            {user?.role === 'DELIVERY_PARTNER' && <Link to="/driver">Driver</Link>}
            {user?.role === 'ADMIN' && <Link to="/admin">Admin</Link>}
            {user && (
              <Link to="/notifications">
                Notifications
                {unread > 0 && <span className="ml-1 rounded-full bg-red-600 px-1.5 py-0.5 text-xs text-white">{unread}</span>}
              </Link>
            )}
          </div>
          {user?.role === 'CUSTOMER' && <Link to="/checkout" className="rounded bg-gray-900 px-3 py-1 text-white">Cart ({cart.count})</Link>}
          {user ? (
            <>
              <span className="text-gray-600">{user.fullName} · {user.role}</span>
              <button className="underline" onClick={async () => { await logout(); nav('/login'); }}>Logout</button>
            </>
          ) : (
            <>
              <Link to="/login">Login</Link>
              <Link to="/register">Register</Link>
            </>
          )}
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6"><Outlet /></main>
    </div>
  );
}