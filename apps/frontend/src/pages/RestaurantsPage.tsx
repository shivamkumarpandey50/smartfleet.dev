import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { get } from '../lib/api';
import type { CursorPage, Restaurant } from '../types';

const CUISINES = ['', 'north indian', 'south indian', 'italian'];

export default function RestaurantsPage() {
  const [cuisine, setCuisine] = useState('');
  const q = useInfiniteQuery({
    queryKey: ['restaurants', cuisine],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      get<CursorPage<Restaurant>>('/restaurants', { cursor: pageParam, limit: 9, cuisine: cuisine || undefined }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const restaurants = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">Restaurants</h1>
        <select className="rounded border px-2 py-1 text-sm" value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
          {CUISINES.map((c) => <option key={c} value={c}>{c || 'All cuisines'}</option>)}
        </select>
      </div>
      {q.isLoading && <p>Loading...</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {restaurants.map((r) => (
          <Link key={r.id} to={`/restaurants/${r.id}`} className="rounded bg-white p-4 shadow hover:shadow-md">
            <h2 className="font-semibold">{r.name}</h2>
            <p className="text-sm capitalize text-gray-600">{r.cuisine}</p>
            <p className="text-sm text-gray-500">{r.address}</p>
            <p className={`mt-2 text-xs ${r.isOpen ? 'text-green-700' : 'text-red-700'}`}>{r.isOpen ? 'Open' : 'Closed'}</p>
          </Link>
        ))}
      </div>
      {q.hasNextPage && (
        <button className="rounded border px-4 py-2" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
          {q.isFetchingNextPage ? 'Loading...' : 'Load more'}
        </button>
      )}
    </div>
  );
}