import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { errorMessage, get } from '../lib/api';
import { km } from '../lib/format';
import type { NearbyRestaurant } from '../opsTypes';
import type { CursorPage, Restaurant } from '../types';

const CUISINES = ['', 'north indian', 'south indian', 'italian'];

function RestaurantCard({ r, distance }: { r: Restaurant; distance?: number }) {
  return (
    <Link to={`/restaurants/${r.id}`} className="rounded bg-white p-4 shadow hover:shadow-md">
      <h2 className="font-semibold">{r.name}</h2>
      <p className="text-sm capitalize text-gray-600">{r.cuisine}</p>
      <p className="text-sm text-gray-500">{r.address}</p>
      <div className="mt-2 flex items-center justify-between text-xs">
        <span className={r.isOpen ? 'text-green-700' : 'text-red-700'}>{r.isOpen ? 'Open' : 'Closed'}</span>
        {distance !== undefined && <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-700">{km(distance)} away</span>}
      </div>
    </Link>
  );
}

export default function RestaurantsPage() {
  const [cuisine, setCuisine] = useState('');
  const [nearby, setNearby] = useState(false);
  const [lat, setLat] = useState('28.4595');
  const [lng, setLng] = useState('77.0266');
  const [radius, setRadius] = useState('5');

  const list = useInfiniteQuery({
    queryKey: ['restaurants', cuisine],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      get<CursorPage<Restaurant>>('/restaurants', { cursor: pageParam, limit: 9, cuisine: cuisine || undefined }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !nearby,
  });

  const coordsOk = lat !== '' && lng !== '' && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  const near = useQuery({
    queryKey: ['restaurants-near', lat, lng, radius, cuisine],
    queryFn: () =>
      get<CursorPage<NearbyRestaurant>>('/restaurants', { lat, lng, radiusKm: radius, cuisine: cuisine || undefined, limit: 20 }),
    enabled: nearby && coordsOk,
  });

  function useMyLocation() {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLat(p.coords.latitude.toFixed(5));
        setLng(p.coords.longitude.toFixed(5));
      },
      () => alert('Location permission denied. Type coordinates instead.'),
    );
  }

  const restaurants = list.data?.pages.flatMap((p) => p.items) ?? [];
  const input = 'w-28 rounded border px-2 py-1 text-sm';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Restaurants</h1>
        <select className="rounded border px-2 py-1 text-sm" value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
          {CUISINES.map((c) => <option key={c} value={c}>{c || 'All cuisines'}</option>)}
        </select>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={nearby} onChange={(e) => setNearby(e.target.checked)} /> Near me (PostGIS)
        </label>
      </div>

      {nearby && (
        <div className="flex flex-wrap items-center gap-2 rounded bg-white p-3 text-sm shadow-sm">
          <input className={input} value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude" />
          <input className={input} value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Longitude" />
          <select className="rounded border px-2 py-1" value={radius} onChange={(e) => setRadius(e.target.value)}>
            {['1', '3', '5', '10', '20'].map((r) => <option key={r} value={r}>{r} km</option>)}
          </select>
          <button className="rounded border px-2 py-1" onClick={useMyLocation}>Use my location</button>
          {!coordsOk && <span className="text-red-600">Enter valid coordinates</span>}
        </div>
      )}

      {nearby ? (
        <>
          {near.isLoading && <p>Searching...</p>}
          {near.isError && <p className="text-sm text-red-600">{errorMessage(near.error)}</p>}
          {near.data?.items.length === 0 && <p className="text-gray-600">No restaurants within {radius} km.</p>}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {near.data?.items.map((r) => <RestaurantCard key={r.id} r={r} distance={r.distanceMeters} />)}
          </div>
        </>
      ) : (
        <>
          {list.isLoading && <p>Loading...</p>}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {restaurants.map((r) => <RestaurantCard key={r.id} r={r} />)}
          </div>
          {list.hasNextPage && (
            <button className="rounded border px-4 py-2" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {list.isFetchingNextPage ? 'Loading...' : 'Load more'}
            </button>
          )}
        </>
      )}
    </div>
  );
}