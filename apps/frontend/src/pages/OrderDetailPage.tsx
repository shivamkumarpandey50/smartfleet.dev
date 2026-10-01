import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import StatusBadge from '../components/StatusBadge';
import { errorMessage, get, post } from '../lib/api';
import { rupees } from '../lib/format';
import type { Order } from '../types';

export default function OrderDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['order', id], queryFn: () => get<Order>(`/orders/${id}`), refetchInterval: 5000 });

  const cancel = useMutation({
    mutationFn: () => post<Order>(`/orders/${id}/cancel`, { reason: 'Cancelled by customer' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['order', id] }),
  });

  if (q.isLoading) return <p>Loading...</p>;
  if (!q.data) return <p>Order not found.</p>;
  const o = q.data;
  const cancellable = o.status === 'CREATED' || o.status === 'CONFIRMED';

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">{o.restaurantName}</h1>
        <StatusBadge status={o.status} />
      </div>
      <p className="text-sm text-gray-600">Deliver to: {o.deliveryAddress}</p>
      <div className="rounded bg-white p-4 shadow-sm">
        {o.items.map((i) => (
          <div key={i.id} className="flex justify-between text-sm"><span>{i.quantity} × {i.name}</span><span>{rupees(i.unitPricePaise * i.quantity)}</span></div>
        ))}
        <hr className="my-2" />
        <div className="flex justify-between text-sm"><span>Delivery</span><span>{rupees(o.deliveryFeePaise)}</span></div>
        <div className="flex justify-between font-semibold"><span>Total</span><span>{rupees(o.totalPaise)}</span></div>
        <p className="mt-2 text-xs text-gray-500">Payment: {o.payment ? `${o.payment.status} via ${o.payment.method}` : 'pending'}</p>
      </div>
      <div className="rounded bg-white p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Timeline</h2>
        <ol className="space-y-1 text-sm">
          {o.history?.map((h) => (
            <li key={h.id}>{new Date(h.createdAt).toLocaleTimeString()} · <b>{h.toStatus.replaceAll('_', ' ')}</b> <span className="text-gray-500">by {h.actorRole}{h.note ? ` (${h.note})` : ''}</span></li>
          ))}
        </ol>
      </div>
      {cancellable && (
        <button disabled={cancel.isPending} onClick={() => cancel.mutate()} className="rounded border border-red-600 px-4 py-2 text-red-700 disabled:opacity-50">Cancel order</button>
      )}
      {cancel.isError && <p className="text-sm text-red-600">{errorMessage(cancel.error)}</p>}
    </div>
  );
}