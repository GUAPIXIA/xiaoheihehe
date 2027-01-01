import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ChevronRight, Clock, ExternalLink, RefreshCw } from 'lucide-react';
import { api, errorOf, openOfficial, type ApiError, type HistoryItem, type HistoryPage } from './api';
import { ErrorNotice } from './Online';
import { RichText } from './Emoji';
import { FadeImage } from './FadeImage';
import type { MessagePostTarget } from './MessagesPage';

const HISTORY_TABS = [
  { id: 'all', label: '全部' },
  { id: 'link', label: '内容' },
  { id: 'game', label: '游戏' },
  { id: 'wiki_article', label: '数据库' },
] as const;

const KIND_LABELS: Record<string, string> = {
  link: '内容',
  game: '游戏',
  wiki_article: '数据库',
};

function pad2(n: number) {
  return n < 10 ? `0${n}` : `${n}`;
}

function dateGroupKey(ts: number): string {
  if (!ts) return 'unknown';
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dateGroupLabel(ts: number): string {
  if (!ts) return '更早';
  const d = new Date(ts * 1000);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = today - 86400 * 1000;
  const ms = d.getTime();
  if (ms >= today) return '今天';
  if (ms >= yesterday) return '昨天';
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function itemTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function CloudHistory({
  search,
  scrollRootRef,
  paused,
  refreshToken,
  onOpenPost,
  onLogin,
  onAuthExpired,
}: {
  search: string;
  scrollRootRef: RefObject<HTMLDivElement | null>;
  paused: boolean;
  refreshToken: number;
  onOpenPost: (target: MessagePostTarget) => void;
  onLogin: () => void;
  onAuthExpired: () => void;
}) {
  const [kind, setKind] = useState<string>('all');
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [localRefresh, setLocalRefresh] = useState(0);
  const offsetRef = useRef(0);
  const busyRef = useRef(false);
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const loadPage = async (reset: boolean) => {
    if (busyRef.current && !reset) return;
    if (!reset && !hasMore) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const gen = reset ? ++genRef.current : genRef.current;
    const nextOffset = reset ? 0 : offsetRef.current;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    if (reset) {
      setItems([]);
      offsetRef.current = 0;
      setHasMore(true);
    }
    try {
      const res = await api<HistoryPage>('history', { kind, offset: nextOffset, width: 604 }, controller.signal);
      if (gen !== genRef.current || controller.signal.aborted) return;
      setItems(prev => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map(i => i.key));
        return [...base, ...res.items.filter(i => !seen.has(i.key) && !!seen.add(i.key))];
      });
      offsetRef.current = res.nextOffset;
      setHasMore(res.hasMore);
    } catch (e) {
      if (gen !== genRef.current || controller.signal.aborted) return;
      const err = errorOf(e);
      setError(err);
      if (err.code === 'login') onAuthExpired();
    } finally {
      if (gen === genRef.current) {
        setLoading(false);
        busyRef.current = false;
      }
    }
  };

  useEffect(() => {
    void loadPage(true);
    return () => { controllerRef.current?.abort(); busyRef.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, refreshToken, localRefresh]);

  const loadMoreRef = useRef(loadPage);
  loadMoreRef.current = loadPage;
  useEffect(() => {
    if (paused || loading || error || !hasMore) return;
    const root = scrollRootRef.current;
    const target = endRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) void loadMoreRef.current(false);
    }, { root, rootMargin: '0px 0px 240px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [paused, loading, error, hasMore, scrollRootRef, items.length]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(i =>
      i.title.toLowerCase().includes(q) || i.extraTag.toLowerCase().includes(q),
    );
  }, [items, search]);

  const groups = useMemo(() => {
    const out: { key: string; label: string; items: HistoryItem[] }[] = [];
    for (const item of filtered) {
      const key = dateGroupKey(item.timestamp);
      const last = out[out.length - 1];
      if (!last || last.key !== key) {
        out.push({ key, label: dateGroupLabel(item.timestamp), items: [item] });
      } else {
        last.items.push(item);
      }
    }
    return out;
  }, [filtered]);

  const openItem = (item: HistoryItem) => {
    if (item.kind === 'link' && item.linkId && item.linkId > 0) {
      onOpenPost({ linkId: item.linkId, title: item.title, image: item.image });
    } else if (item.officialUrl) {
      void openOfficial(item.officialUrl).catch(() => {});
    }
  };

  return (
    <div className="cloud-history">
      <div className="feed-heading">
        <h2>
          浏览记录
          <span>{filtered.length}</span>
          <em className="sync-pill is-cloud">云端同步</em>
        </h2>
        <button
          type="button"
          className="icon-button"
          title="刷新浏览记录"
          aria-label="刷新浏览记录"
          disabled={loading}
          onClick={() => setLocalRefresh(n => n + 1)}
        >
          <RefreshCw size={15} className={loading ? 'is-spinning' : ''} />
        </button>
      </div>
      <div className="history-tabs" role="tablist" aria-label="浏览记录分类">
        {HISTORY_TABS.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={kind === t.id}
            className={`history-tab ${kind === t.id ? 'is-active' : ''}`}
            onClick={() => setKind(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {loading && !items.length && <p className="loading-state" role="status">正在读取云端浏览记录…</p>}
      {error && !items.length && <ErrorNotice error={error} retry={() => void loadPage(true)} login={onLogin} />}
      <div className="history-groups">
        {groups.map(group => (
          <section key={group.key} className="history-group">
            <h3 className="history-date-heading">{group.label}</h3>
            <div className="history-card-list">
              {group.items.map(item => {
                const actionable = (item.kind === 'link' && !!item.linkId) || !!item.officialUrl;
                const isExternal = item.kind !== 'link' && !!item.officialUrl;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`history-item ${actionable ? 'is-clickable' : ''}`}
                    disabled={!actionable}
                    onClick={() => openItem(item)}
                  >
                    <span className="history-thumb">
                      {item.image ? (
                        <FadeImage src={item.image} alt="" loading="lazy" referrerPolicy="no-referrer" />
                      ) : (
                        <Clock size={18} />
                      )}
                      {KIND_LABELS[item.kind] && (
                        <span className="history-kind-badge">{KIND_LABELS[item.kind]}</span>
                      )}
                    </span>
                    <div className="history-item-body">
                      <div className="history-item-title"><RichText text={item.title || '查看内容'} /></div>
                      <div className="history-item-meta">
                        {item.extraTag && <span className="topic-tag">{item.extraTag}</span>}
                        {item.timestamp > 0 && <time>{itemTime(item.timestamp)}</time>}
                      </div>
                    </div>
                    {actionable && (
                      <span className="history-item-arrow">
                        {isExternal ? <ExternalLink size={14} /> : <ChevronRight size={15} />}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      {!loading && !error && !filtered.length && (
        <div className="empty-state">
          <Clock size={30} strokeWidth={1.3} />
          <h3>{search.trim() ? '没有匹配的浏览记录' : '还没有云端浏览记录'}</h3>
          <p>{search.trim() ? '换个搜索词试试。' : '在小黑盒 App、网页端或这里浏览过的内容会同步显示在这里。'}</p>
        </div>
      )}
      {error && items.length > 0 && <ErrorNotice error={error} retry={() => void loadPage(false)} login={onLogin} />}
      {hasMore && !error && items.length > 0 && (
        <div className="feed-end" ref={endRef} role="status">
          {loading ? '正在加载更多…' : '继续下滑加载更多'}
        </div>
      )}
      {!hasMore && filtered.length > 0 && <div className="feed-end"><span />暂时看到这里<span /></div>}
    </div>
  );
}
