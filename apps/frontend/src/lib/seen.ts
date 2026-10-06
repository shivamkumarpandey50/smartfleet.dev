const KEY = 'sf_notif_seen';
const listeners = new Set<() => void>();

export const seen = {
  get: () => sessionStorage.getItem(KEY) ?? '',
  set: (iso: string) => {
    sessionStorage.setItem(KEY, iso);
    listeners.forEach((l) => l());
  },
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};