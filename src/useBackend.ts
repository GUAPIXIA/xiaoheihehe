import { useEffect, useRef, useState } from 'react';
import { api, errorOf, type ApiError, type Cursor, type FavoritesPage, type FeedPage } from './api';
import type { Post } from './data';

export function useSaved<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try { const saved = localStorage.getItem(key); return saved ? JSON.parse(saved) as T : initial; } catch { return initial; }
  });
  const [hydrated, setHydrated] = useState(false);
  const [storageError, setStorageError] = useState('');
  const current = useRef(value); current.current = value;
  useEffect(() => {
    let canceled = false; let retry: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const saved = await api<T | null>('stateGet', { key });
        if (canceled) return;
        if (saved !== null) setValue(saved);
        else await api('stateSet', { key, value: current.current });
        setStorageError(''); setHydrated(true);
      } catch (error) {
        if (!canceled) { setStorageError(errorOf(error).message); retry = setTimeout(load, 5000); }
      }
    }
    void load();
    return () => { canceled = true; clearTimeout(retry); };
  }, [key]);
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value));
    if (!hydrated) return;
    const timer = setTimeout(() => { void api('stateSet', { key, value }).then(() => setStorageError('')).catch(error => setStorageError(errorOf(error).message)); }, 200);
    return () => clearTimeout(timer);
  }, [key, value, hydrated]);
  return [value, setValue, storageError, hydrated] as const;
}

export type FeedMode = 'feed' | 'favorites' | 'local';

export function useFeed(request: Record<string, unknown>, localIds: number[] | null, mode: FeedMode = 'feed') {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const cursor = useRef<Cursor | null>(null);
  const favOffset = useRef(0);
  const generation = useRef(0);
  const busy = useRef(false);
  const effectiveRequest = mode === 'favorites' ? { width: request.width, refresh: request.refresh } : request;
  const key = JSON.stringify([mode, effectiveRequest, mode === 'local' ? localIds : null]);
  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    setPosts([]); setError(null); setLoading(true); setHasMore(false); cursor.current = null; favOffset.current = 0; busy.current = true;
    const timer = setTimeout(() => {
      if (mode === 'local') {
        void api<Post[]>('localPosts', { ids: localIds ?? [] }, controller.signal).then(result => {
          if (current === generation.current) setPosts(Array.isArray(result) ? result : []);
        }).catch(error => { if (current === generation.current && !controller.signal.aborted) setError(errorOf(error)); })
          .finally(() => { if (current === generation.current) { setLoading(false); busy.current = false; } });
        return;
      }
      if (mode === 'favorites') {
        void api<FavoritesPage>('favorites', { offset: 0, width: Number(request.width) || 604 }, controller.signal).then(result => {
          if (current !== generation.current) return;
          setPosts(result.posts); favOffset.current = result.nextOffset; setHasMore(result.hasMore);
        }).catch(error => { if (current === generation.current && !controller.signal.aborted) setError(errorOf(error)); })
          .finally(() => { if (current === generation.current) { setLoading(false); busy.current = false; } });
        return;
      }
      void api<FeedPage>('feed', request, controller.signal).then(result => {
        if (current !== generation.current) return;
        setPosts(result.posts); cursor.current = result.cursor; setHasMore(result.hasMore);
      }).catch(error => { if (current === generation.current && !controller.signal.aborted) setError(errorOf(error)); })
        .finally(() => { if (current === generation.current) { setLoading(false); busy.current = false; } });
    }, mode === 'feed' && request.query ? 450 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
    // The serialized key includes every field; avoid restarting for object identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refresh]);
  const loadMore = async () => {
    if (busy.current || !hasMore) return;
    if (mode === 'local') return;
    if (mode === 'feed' && !cursor.current) return;
    const current = generation.current; busy.current = true; setLoading(true); setError(null);
    try {
      if (mode === 'favorites') {
        const result = await api<FavoritesPage>('favorites', { offset: favOffset.current, width: Number(request.width) || 604 });
        if (current !== generation.current) return;
        setPosts(previous => [...previous, ...result.posts.filter(p => !previous.some(old => old.id === p.id))]);
        favOffset.current = result.nextOffset; setHasMore(result.hasMore);
      } else {
        const result = await api<FeedPage>('feed', { ...request, cursor: cursor.current });
        if (current !== generation.current) return;
        setPosts(previous => [...previous, ...result.posts.filter(p => !previous.some(old => old.id === p.id))]);
        cursor.current = result.cursor; setHasMore(result.hasMore);
      }
    } catch (error) { if (current === generation.current) setError(errorOf(error)); }
    finally { if (current === generation.current) { setLoading(false); busy.current = false; } }
  };
  return { posts, setPosts, loading, error, hasMore, loadMore, reload: () => setRefresh(n => n + 1) };
}
