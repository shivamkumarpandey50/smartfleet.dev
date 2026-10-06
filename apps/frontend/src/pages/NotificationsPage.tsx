import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { seen } from '../lib/seen';
import type { AppNotification } from '../opsTypes';

export default function NotificationsPage() {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ['notifications', user?.id],
    queryFn: () => get<AppNotification[]>('/notifications'),
    refetchInterval: 5000,
  });
  const items = q.data;

  // Opening the page marks everything up to the newest notification as seen (per tab).
  useEffect(() => {
    if (items && items.length > 0) seen.set(items[0].createdAt);
  }, [items]);

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Notifications</h1>
      <p className="text-sm text-gray-500">Created by notification-service from Kafka events. Refreshes every 5 seconds.</p>
      {q.isError && <p className="text-sm text-red-600">{errorMessage(q.error)}</p>}
      {items?.length === 0 && <p className="text-gray-600">Nothing yet. Place or move an order.</p>}
      {items?.map((n) => (
        <div key={n.id} className="rounded bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="font-medium">{n.title}</p>
            <span className="text-xs text-gray-500">{new Date(n.createdAt).toLocaleTimeString()}</span>
          </div>
          <p className="text-sm text-gray-700">{n.body}</p>
          <span className="mt-1 inline-block rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-600">{n.type}</span>
        </div>
      ))}
    </div>
  );
}