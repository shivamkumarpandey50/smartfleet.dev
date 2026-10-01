import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import StatusBadge from '../components/StatusBadge';
import { get } from '../lib/api';
import { rupees } from '../lib/format';
import type { CursorPage, Order } from '../types';

export default function OrdersPage() {
  // First page only (30 newest). Week 3 can reuse the infinite-query pattern from RestaurantsPage if needed.
  const q = useQuery({
    queryKey: ['my-orders'],
    queryFn: () => get<CursorPage<Order>>('/orders/my-orders', { limit: 30 }),
    refetchInterval: 5000, // polling now; WebSocket live updates arrive in Week 3
  });

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">My orders</h1>
      {q.isLoading && <p>Loading...</p>}
      {q.data?.items.length === 0 && <p className="text-gray-600">No orders yet.</p>}
      {q.data?.items.map((o) => (
        <Link key={o.id} to={`/orders/${o.id}`} className="flex items-center justify-between rounded bg-white p-4 shadow-sm hover:shadow">
          <div>
            <p className="font-medium">{o.restaurantName}</p>
            <p className="text-sm text-gray-600">{o.items.length} item(s) · {rupees(o.totalPaise)} · {new Date(o.createdAt).toLocaleString()}</p>
          </div>
          <StatusBadge status={o.status} />
        </Link>
      ))}
    </div>
  );
}