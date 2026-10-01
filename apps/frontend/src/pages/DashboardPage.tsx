import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import StatusBadge from '../components/StatusBadge';
import { errorMessage, get, patch, post } from '../lib/api';
import { rupees } from '../lib/format';
import type { CursorPage, Order, OrderStatus } from '../types';

const NEXT: Partial<Record<OrderStatus, { label: string; to: OrderStatus }>> = {
  CREATED: { label: 'Accept', to: 'CONFIRMED' },
  CONFIRMED: { label: 'Start preparing', to: 'PREPARING' },
  PREPARING: { label: 'Mark ready', to: 'READY_FOR_PICKUP' },
};

export default function DashboardPage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['restaurant-orders'],
    queryFn: () => get<CursorPage<Order>>('/orders/restaurant', { limit: 30 }),
    refetchInterval: 5000,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ['restaurant-orders'] });
  const advance = useMutation({ mutationFn: (v: { id: string; status: OrderStatus }) => patch<Order>(`/orders/${v.id}/status`, { status: v.status }), onSuccess: refresh });
  const reject = useMutation({ mutationFn: (id: string) => post<Order>(`/orders/${id}/cancel`, { reason: 'Rejected by restaurant' }), onSuccess: refresh });
  const error = advance.error ?? reject.error;

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Incoming orders</h1>
      {error && <p className="text-sm text-red-600">{errorMessage(error)}</p>}
      {q.data?.items.length === 0 && <p className="text-gray-600">No orders yet.</p>}
      {q.data?.items.map((o) => {
        const next = NEXT[o.status];
        const waitingForPayment = o.status === 'CREATED' && !o.payment;
        return (
          <div key={o.id} className="flex items-center justify-between rounded bg-white p-4 shadow-sm">
            <div>
              <p className="font-medium">#{o.id.slice(0, 8)} · {rupees(o.totalPaise)} <StatusBadge status={o.status} /></p>
              <p className="text-sm text-gray-600">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</p>
              <p className="text-xs text-gray-500">{waitingForPayment ? 'Waiting for payment' : o.payment ? `Paid (${o.payment.method})` : ''}</p>
            </div>
            <div className="flex gap-2">
              {next && <button disabled={waitingForPayment || advance.isPending} onClick={() => advance.mutate({ id: o.id, status: next.to })} className="rounded bg-gray-900 px-3 py-1 text-sm text-white disabled:opacity-40">{next.label}</button>}
              {(o.status === 'CREATED' || o.status === 'CONFIRMED' || o.status === 'PREPARING') && (
                <button disabled={reject.isPending} onClick={() => reject.mutate(o.id)} className="rounded border border-red-600 px-3 py-1 text-sm text-red-700">Reject</button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}