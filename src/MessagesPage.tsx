import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, ChevronRight, ExternalLink, MessageSquare, RefreshCw, Search, ThumbsUp, User, X } from 'lucide-react';
import {
  api, errorOf, openOfficial,
  type Account, type ApiError, type ChatMessage, type ChatMessagesResponse, type ChatPeer,
  type DiscountGroup, type DiscountMessagesResponse, type InteractiveMessage,
  type InteractiveMessagesResponse, type InteractiveTab, type MessageConversation,
  type MessageConversationsResponse, type NotifyMessage, type NotifyMessagesResponse,
  type StrangerMessagesResponse,
} from './api';
import { ErrorNotice } from './Online';
import { RichText } from './Emoji';
import { FadeImage } from './FadeImage';

export interface MessagePostTarget {
  linkId: number;
  title?: string;
  excerpt?: string;
  image?: string;
  author?: string;
  rootCommentId?: number;
  commentId?: number;
}

type ActiveView =
  | { kind: 'home' }
  | { kind: 'notify'; subEntry: string; title: string }
  | { kind: 'chat'; toUserId: string; title: string; fromStranger?: boolean }
  | { kind: 'stranger' }
  | { kind: 'discount' };

const DEFAULT_TABS: InteractiveTab[] = [
  { id: 'comment', label: '所有评论' },
  { id: 'award', label: '赞' },
  { id: 'follow', label: '关注' },
  { id: 'at', label: '@我的' },
];

const HOME_CONVERSATION: MessageConversation = {
  key: 'home::0:互动消息',
  id: '0',
  entry: 'home',
  subEntry: '',
  userId: '',
  title: '互动消息',
  preview: '近期活动消息',
  avatarUrl: '',
  avatarDarkUrl: '',
  timestamp: 0,
  isTop: true,
  unread: 0,
};

function pad2(n: number) {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatMessageTime(ts: number): string {
  if (!ts) return '';
  const date = new Date(ts * 1000);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400 * 1000;
  const timeMs = date.getTime();
  const hm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (timeMs >= startOfToday) return hm;
  if (timeMs >= startOfYesterday) return `昨天${hm}`;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatDateOnly(ts: number): string {
  if (!ts) return '';
  const date = new Date(ts * 1000);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function MsgAvatar({ src, name, size = 40, kind }: { src?: string; name: string; size?: number; kind?: 'home' }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  if (kind === 'home') {
    return (
      <span className="msg-avatar msg-avatar-home" style={{ width: size, height: size }}>
        <ThumbsUp size={Math.round(size * 0.44)} />
      </span>
    );
  }
  const initial = (name || '盒').trim().slice(0, 1);
  return (
    <span className="msg-avatar" style={{ width: size, height: size }}>
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  );
}

function resolveConvAvatar(conv: MessageConversation, theme: 'light' | 'dark'): string {
  if (theme === 'dark' && conv.avatarDarkUrl) return conv.avatarDarkUrl;
  return conv.avatarUrl || conv.avatarDarkUrl || '';
}

function ConversationRow({
  conv,
  active,
  theme,
  onClick,
}: {
  conv: MessageConversation;
  active: boolean;
  theme: 'light' | 'dark';
  onClick: () => void;
}) {
  const avatar = resolveConvAvatar(conv, theme);
  return (
    <button
      type="button"
      className={`msg-conv-item ${active ? 'is-active' : ''}`}
      onClick={onClick}
    >
      <MsgAvatar
        src={avatar}
        name={conv.title}
        size={42}
        kind={conv.entry === 'home' ? 'home' : undefined}
      />
      <div className="msg-conv-body">
        <div className="msg-conv-top">
          <span className="msg-conv-title">{conv.title || '未命名会话'}</span>
          {conv.timestamp > 0 && <span className="msg-conv-time">{formatMessageTime(conv.timestamp)}</span>}
        </div>
        <div className="msg-conv-bottom">
          <span className="msg-conv-preview">
            {conv.preview ? <RichText text={conv.preview} /> : '\u00A0'}
          </span>
          {conv.unread > 0 && (
            <span className="msg-unread-badge">{conv.unread > 99 ? '99+' : conv.unread}</span>
          )}
        </div>
      </div>
    </button>
  );
}

function InteractivePane({
  tabs,
  activeTab,
  onTabChange,
  onOpenPost,
  onProfile,
  onLogin,
  onAuthExpired,
  refreshKey,
}: {
  tabs: InteractiveTab[];
  activeTab: string;
  onTabChange: (tab: string) => void;
  onOpenPost: (target: MessagePostTarget) => void;
  onProfile: (id: string, name?: string, avatarUrl?: string) => void;
  onLogin: () => void;
  onAuthExpired: () => void;
  refreshKey: number;
}) {
  const [items, setItems] = useState<InteractiveMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const offsetRef = useRef(0);
  const busyRef = useRef(false);
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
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
      scrollRef.current?.scrollTo({ top: 0 });
    }
    try {
      const res = await api<InteractiveMessagesResponse>(
        'messageInteractive',
        { tab: activeTab, offset: nextOffset },
        controller.signal,
      );
      if (gen !== genRef.current || controller.signal.aborted) return;
      setItems(prev => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map(i => i.id));
        return [...base, ...res.items.filter(i => !seen.has(i.id) && !!seen.add(i.id))];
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
  }, [activeTab, refreshKey]);

  const loadMoreRef = useRef(loadPage);
  loadMoreRef.current = loadPage;
  useEffect(() => {
    if (loading || error || !hasMore) return;
    const root = scrollRef.current;
    const target = endRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) void loadMoreRef.current(false);
    }, { root, rootMargin: '0px 0px 200px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loading, error, hasMore, items.length]);

  const tabList = tabs.length > 0 ? tabs : DEFAULT_TABS;

  return (
    <div className="msg-pane-inner">
      <div className="msg-tabs" role="tablist" aria-label="互动消息分类">
        {tabList.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            className={`msg-tab ${activeTab === t.id ? 'is-active' : ''}`}
            onClick={() => onTabChange(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="msg-pane-scroll" ref={scrollRef}>
        {activeTab === 'follow' ? (
          <div className="msg-follow-list">
            {items.map(item => (
              <button
                key={item.id}
                type="button"
                className="msg-follow-item"
                onClick={() => { if (item.userId) onProfile(item.userId, item.username, item.avatarUrl); }}
              >
                <MsgAvatar src={item.avatarUrl} name={item.username} size={44} />
                <div className="msg-follow-body">
                  <div className="msg-follow-top">
                    <strong>{item.username || '盒友'}</strong>
                    {item.timestamp > 0 && <span>{formatDateOnly(item.timestamp)}</span>}
                  </div>
                  <p>{item.text || '关注了你'}</p>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="msg-interactive-list">
            {items.map(item => {
              const previewBody = activeTab === 'award'
                ? (item.replyToText || item.linkDesc || item.linkTitle)
                : (item.linkDesc || item.linkTitle);
              const showReplyQuote = item.messageType === 1 && !!item.replyToText;
              const clickablePost = item.linkId > 0;
              return (
                <article
                  key={item.id}
                  className={`msg-comment-item ${clickablePost ? 'is-clickable' : ''}`}
                  onClick={event => {
                    if (!clickablePost) return;
                    if ((event.target as Element).closest('button')) return;
                    onOpenPost({
                      linkId: item.linkId,
                      title: item.linkTitle || item.linkDesc,
                      excerpt: item.linkDesc,
                      image: item.linkImg,
                      author: item.linkUser,
                      rootCommentId: item.rootCommentId || undefined,
                      commentId: item.commentId || undefined,
                    });
                  }}
                >
                  <button
                    type="button"
                    className="msg-avatar-btn"
                    disabled={!item.userId}
                    aria-label={item.username ? `查看 ${item.username} 的主页` : '用户头像'}
                    onClick={() => { if (item.userId) onProfile(item.userId, item.username, item.avatarUrl); }}
                  >
                    <MsgAvatar src={item.avatarUrl} name={item.username} size={34} />
                  </button>
                  <div className="msg-comment-body">
                    <div className="msg-comment-header">
                      <button
                        type="button"
                        className="msg-user-link"
                        disabled={!item.userId}
                        onClick={() => { if (item.userId) onProfile(item.userId, item.username, item.avatarUrl); }}
                      >
                        {item.username || '盒友'}
                      </button>
                      {item.timestamp > 0 && <time>{formatDateOnly(item.timestamp)}</time>}
                    </div>
                    {item.text && (
                      <div className="msg-comment-text">
                        <RichText text={item.text} />
                      </div>
                    )}
                    {(showReplyQuote || previewBody || item.linkImg || item.linkUser) && (
                      <div className="msg-preview-card">
                        {showReplyQuote && (
                          <div className="msg-preview-reply">
                            {item.replyToUser && <span className="msg-preview-reply-user">{item.replyToUser}</span>}
                            <span className="msg-preview-reply-text"><RichText text={item.replyToText} /></span>
                          </div>
                        )}
                        <div className="msg-preview-post">
                          {item.linkImg && (
                            <span className="msg-preview-thumb">
                              <FadeImage src={item.linkImg} alt="" loading="lazy" referrerPolicy="no-referrer" />
                            </span>
                          )}
                          <div className="msg-preview-post-copy">
                            {item.linkUser && <div className="msg-preview-post-user">{item.linkUser}:</div>}
                            {previewBody && (
                              <div className="msg-preview-post-text"><RichText text={previewBody} /></div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {loading && !items.length && <p className="loading-state" role="status">正在读取消息…</p>}
        {error && <div className="msg-error-wrap"><ErrorNotice error={error} retry={() => void loadPage(items.length === 0)} login={onLogin} /></div>}
        {!loading && !error && !items.length && (
          <div className="msg-empty">
            <Bell size={28} strokeWidth={1.3} />
            <p>暂时还没有这类互动消息</p>
          </div>
        )}
        {hasMore && !error && items.length > 0 && (
          <div className="feed-end msg-end" ref={endRef} role="status">
            {loading ? '正在加载更多…' : '继续下滑加载更多'}
          </div>
        )}
        {!hasMore && items.length > 0 && (
          <div className="feed-end msg-end"><span />暂时看到这里<span /></div>
        )}
      </div>
    </div>
  );
}

function NotifyPane({
  subEntry,
  fallbackTitle,
  onOpenPost,
  onLogin,
  onAuthExpired,
  refreshKey,
}: {
  subEntry: string;
  fallbackTitle: string;
  onOpenPost: (target: MessagePostTarget) => void;
  onLogin: () => void;
  onAuthExpired: () => void;
  refreshKey: number;
}) {
  const [title, setTitle] = useState(fallbackTitle);
  const [items, setItems] = useState<NotifyMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const offsetRef = useRef(0);
  const lastvalRef = useRef('');
  const busyRef = useRef(false);
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const loadPage = async (reset: boolean) => {
    if (busyRef.current && !reset) return;
    if (!reset && !hasMore) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const gen = reset ? ++genRef.current : genRef.current;
    const nextOffset = reset ? 0 : offsetRef.current;
    const nextLastval = reset ? '' : lastvalRef.current;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    if (reset) {
      setTitle(fallbackTitle);
      setItems([]);
      offsetRef.current = 0;
      lastvalRef.current = '';
      setHasMore(true);
      scrollRef.current?.scrollTo({ top: 0 });
    }
    try {
      const res = await api<NotifyMessagesResponse>(
        'messageNotify',
        { sub_entry: subEntry, offset: nextOffset, lastval: nextLastval },
        controller.signal,
      );
      if (gen !== genRef.current || controller.signal.aborted) return;
      if (res.title) setTitle(res.title);
      setItems(prev => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map(i => i.id));
        return [...base, ...res.items.filter(i => !seen.has(i.id) && !!seen.add(i.id))];
      });
      offsetRef.current = res.nextOffset;
      lastvalRef.current = res.lastval;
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
  }, [subEntry, refreshKey]);

  const loadMoreRef = useRef(loadPage);
  loadMoreRef.current = loadPage;
  useEffect(() => {
    if (loading || error || !hasMore) return;
    const root = scrollRef.current;
    const target = endRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) void loadMoreRef.current(false);
    }, { root, rootMargin: '0px 0px 200px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loading, error, hasMore, items.length]);

  const openNotify = (item: NotifyMessage) => {
    if (item.linkId && item.linkId > 0) {
      onOpenPost({ linkId: item.linkId, title: item.title, excerpt: item.text, image: item.thumb });
    } else if (item.officialUrl) {
      void openOfficial(item.officialUrl).catch(() => {});
    }
  };

  return (
    <div className="msg-pane-inner">
      <header className="msg-pane-header">
        <h3>{title}</h3>
      </header>
      <div className="msg-pane-scroll" ref={scrollRef}>
        <div className="msg-notify-list">
          {items.map(item => {
            const actionable = !!(item.linkId || item.officialUrl);
            return (
              <div key={item.id} className="msg-notify-wrap">
                {item.timestamp > 0 && <div className="msg-notify-time">{formatMessageTime(item.timestamp)}</div>}
                <button
                  type="button"
                  className={`msg-notify-card ${actionable ? 'is-clickable' : ''}`}
                  disabled={!actionable}
                  onClick={() => openNotify(item)}
                >
                  {(item.senderAvatar || item.senderName) && (
                    <div className="msg-notify-sender">
                      <MsgAvatar src={item.senderAvatar} name={item.senderName} size={20} />
                      <span>{item.senderName}</span>
                    </div>
                  )}
                  <div className={`msg-notify-body ${item.largeThumb ? 'is-large' : ''}`}>
                    {item.largeThumb && item.thumb && (
                      <div className="msg-notify-large-thumb">
                        <FadeImage src={item.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />
                      </div>
                    )}
                    <div className="msg-notify-copy">
                      {item.title && <div className="msg-notify-title"><RichText text={item.title} /></div>}
                      {item.text && <div className="msg-notify-desc"><RichText text={item.text} /></div>}
                    </div>
                    {!item.largeThumb && item.thumb && (
                      <div className="msg-notify-thumb">
                        <FadeImage src={item.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />
                      </div>
                    )}
                  </div>
                  {actionable && (
                    <div className="msg-notify-footer">
                      <span>{item.linkId ? '查看帖子' : '在浏览器中查看'}</span>
                      {item.linkId ? <ChevronRight size={14} /> : <ExternalLink size={13} />}
                    </div>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        {loading && !items.length && <p className="loading-state" role="status">正在读取通知…</p>}
        {error && <div className="msg-error-wrap"><ErrorNotice error={error} retry={() => void loadPage(items.length === 0)} login={onLogin} /></div>}
        {!loading && !error && !items.length && (
          <div className="msg-empty">
            <Bell size={28} strokeWidth={1.3} />
            <p>暂无通知消息</p>
          </div>
        )}
        {hasMore && !error && items.length > 0 && (
          <div className="feed-end msg-end" ref={endRef} role="status">
            {loading ? '正在加载更多…' : '继续下滑加载更多'}
          </div>
        )}
        {!hasMore && items.length > 0 && (
          <div className="feed-end msg-end"><span />暂时看到这里<span /></div>
        )}
      </div>
    </div>
  );
}

function ChatPane({
  toUserId,
  fallbackTitle,
  fromStranger,
  onBackToStrangers,
  onOpenPost,
  onProfile,
  onOpenImage,
  onLogin,
  onAuthExpired,
  refreshKey,
}: {
  toUserId: string;
  fallbackTitle: string;
  fromStranger?: boolean;
  onBackToStrangers: () => void;
  onOpenPost: (target: MessagePostTarget) => void;
  onProfile: (id: string, name?: string, avatarUrl?: string) => void;
  onOpenImage: (url: string, title: string, source: HTMLElement | null) => void;
  onLogin: () => void;
  onAuthExpired: () => void;
  refreshKey: number;
}) {
  const [sender, setSender] = useState<ChatPeer | null>(null);
  const [recipient, setRecipient] = useState<ChatPeer | null>(null);
  const [items, setItems] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const offsetRef = useRef(0);
  const seqRef = useRef('');
  const busyRef = useRef(false);
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadPage = async (reset: boolean) => {
    if (busyRef.current && !reset) return;
    if (!reset && !hasMore) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const gen = reset ? ++genRef.current : genRef.current;
    const nextOffset = reset ? 0 : offsetRef.current;
    const nextSeq = reset ? '' : seqRef.current;
    const el = scrollRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    if (reset) {
      setSender(null);
      setRecipient(null);
      setItems([]);
      offsetRef.current = 0;
      seqRef.current = '';
      setHasMore(true);
    }
    try {
      const res = await api<ChatMessagesResponse>(
        'messageChat',
        { to_user_id: toUserId, offset: nextOffset, seq: nextSeq },
        controller.signal,
      );
      if (gen !== genRef.current || controller.signal.aborted) return;
      if (res.sender) setSender(res.sender);
      if (res.recipient) setRecipient(res.recipient);
      setItems(prev => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map(i => i.seq));
        return [...base, ...res.items.filter(i => !seen.has(i.seq) && !!seen.add(i.seq))];
      });
      offsetRef.current = res.nextOffset;
      seqRef.current = res.nextSeq;
      setHasMore(res.hasMore);
      requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (!node) return;
        if (reset) node.scrollTop = node.scrollHeight;
        else node.scrollTop += node.scrollHeight - prevHeight;
      });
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
  }, [toUserId, refreshKey]);

  const ordered = useMemo(() => [...items].reverse(), [items]);
  const peerName = recipient?.name || fallbackTitle || '私信';

  return (
    <div className="msg-pane-inner">
      <header className="msg-pane-header">
        {fromStranger && (
          <button type="button" className="msg-back-btn" aria-label="返回陌生人私信" onClick={onBackToStrangers}>
            <ArrowLeft size={16} />
          </button>
        )}
        <button
          type="button"
          className="msg-header-user"
          disabled={!toUserId}
          onClick={() => onProfile(toUserId, peerName, recipient?.avatarUrl)}
        >
          <h3>{peerName}</h3>
        </button>
        <span className="msg-readonly-pill">历史记录</span>
      </header>
      <div
        className="msg-pane-scroll msg-chat-scroll"
        ref={scrollRef}
        onScroll={() => {
          const node = scrollRef.current;
          if (node && node.scrollTop < 120 && hasMore && !loading && !error) {
            void loadPage(false);
          }
        }}
      >
        {hasMore && items.length > 0 && (
          <div className="msg-chat-more">
            {loading ? '正在加载更早消息…' : (
              <button type="button" className="text-button" onClick={() => void loadPage(false)}>
                加载更早消息
              </button>
            )}
          </div>
        )}
        {loading && !items.length && <p className="loading-state" role="status">正在读取私信记录…</p>}
        {error && <div className="msg-error-wrap"><ErrorNotice error={error} retry={() => void loadPage(items.length === 0)} login={onLogin} /></div>}
        {!loading && !error && !ordered.length && (
          <div className="msg-empty">
            <MessageSquare size={28} strokeWidth={1.3} />
            <p>暂无私信记录</p>
          </div>
        )}
        <div className="msg-chat-list">
          {ordered.map(msg => {
            const isSender = !!sender?.id && msg.senderId === sender.id;
            const peer = isSender ? sender : recipient;
            return (
              <div key={msg.seq} className={`msg-chat-row ${isSender ? 'is-mine' : 'is-other'}`}>
                <button
                  type="button"
                  className="msg-avatar-btn"
                  disabled={isSender || !toUserId}
                  aria-label={isSender ? '我的头像' : `查看 ${peerName} 的主页`}
                  onClick={() => { if (!isSender && toUserId) onProfile(toUserId, peerName, recipient?.avatarUrl); }}
                >
                  <MsgAvatar src={peer?.avatarUrl} name={peer?.name || peerName} size={32} />
                </button>
                <div className="msg-chat-bubble-wrap">
                  {msg.msgType === 3 || msg.msgType === 7 ? (
                    msg.imageUrl && (
                      <button
                        type="button"
                        className="msg-chat-image-btn"
                        aria-label="查看私信图片"
                        onClick={e => onOpenImage(msg.imageUrl, peerName, e.currentTarget.querySelector('img'))}
                      >
                        <FadeImage src={msg.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                      </button>
                    )
                  ) : (
                    <div className="msg-chat-bubble">
                      {msg.content && (
                        <div className="msg-chat-text"><RichText text={msg.content} /></div>
                      )}
                      {msg.imageUrl && (
                        <button
                          type="button"
                          className="msg-chat-image-btn is-inline"
                          aria-label="查看私信图片"
                          onClick={e => onOpenImage(msg.imageUrl, peerName, e.currentTarget.querySelector('img'))}
                        >
                          <FadeImage src={msg.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                        </button>
                      )}
                      {msg.linkId && msg.linkId > 0 && (
                        <button
                          type="button"
                          className="msg-chat-link-card"
                          onClick={() => onOpenPost({ linkId: msg.linkId!, title: msg.linkTitle || msg.content, image: msg.linkImg })}
                        >
                          {msg.linkImg && <img src={msg.linkImg} alt="" referrerPolicy="no-referrer" />}
                          <span>{msg.linkTitle || '查看分享的帖子'}</span>
                          <ChevronRight size={14} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StrangersPane({
  theme,
  onOpenChat,
  onLogin,
  onAuthExpired,
  refreshKey,
}: {
  theme: 'light' | 'dark';
  onOpenChat: (userId: string, title: string) => void;
  onLogin: () => void;
  onAuthExpired: () => void;
  refreshKey: number;
}) {
  const [items, setItems] = useState<MessageConversation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const offsetRef = useRef(0);
  const busyRef = useRef(false);
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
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
      const res = await api<StrangerMessagesResponse>(
        'messageStrangers',
        { offset: nextOffset },
        controller.signal,
      );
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
  }, [refreshKey]);

  const loadMoreRef = useRef(loadPage);
  loadMoreRef.current = loadPage;
  useEffect(() => {
    if (loading || error || !hasMore) return;
    const root = scrollRef.current;
    const target = endRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) void loadMoreRef.current(false);
    }, { root, rootMargin: '0px 0px 200px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loading, error, hasMore, items.length]);

  return (
    <div className="msg-pane-inner">
      <header className="msg-pane-header">
        <h3>陌生人私信</h3>
      </header>
      <div className="msg-pane-scroll" ref={scrollRef}>
        <div className="msg-stranger-list">
          {items.map(conv => (
            <ConversationRow
              key={conv.key}
              conv={conv}
              active={false}
              theme={theme}
              onClick={() => { if (conv.userId || conv.id) onOpenChat(conv.userId || conv.id, conv.title); }}
            />
          ))}
        </div>
        {loading && !items.length && <p className="loading-state" role="status">正在读取陌生人私信…</p>}
        {error && <div className="msg-error-wrap"><ErrorNotice error={error} retry={() => void loadPage(items.length === 0)} login={onLogin} /></div>}
        {!loading && !error && !items.length && (
          <div className="msg-empty">
            <MessageSquare size={28} strokeWidth={1.3} />
            <p>暂无陌生人私信</p>
          </div>
        )}
        {hasMore && !error && items.length > 0 && (
          <div className="feed-end msg-end" ref={endRef} role="status">
            {loading ? '正在加载更多…' : '继续下滑加载更多'}
          </div>
        )}
        {!hasMore && items.length > 0 && (
          <div className="feed-end msg-end"><span />暂时看到这里<span /></div>
        )}
      </div>
    </div>
  );
}

function DiscountPane({
  onLogin,
  onAuthExpired,
  refreshKey,
}: {
  onLogin: () => void;
  onAuthExpired: () => void;
  refreshKey: number;
}) {
  const [items, setItems] = useState<DiscountGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const offsetRef = useRef(0);
  const lastTsRef = useRef('');
  const busyRef = useRef(false);
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const loadPage = async (reset: boolean) => {
    if (busyRef.current && !reset) return;
    if (!reset && !hasMore) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const gen = reset ? ++genRef.current : genRef.current;
    const nextOffset = reset ? 0 : offsetRef.current;
    const nextTs = reset ? '' : lastTsRef.current;
    busyRef.current = true;
    setLoading(true);
    setError(null);
    if (reset) {
      setItems([]);
      offsetRef.current = 0;
      lastTsRef.current = '';
      setHasMore(true);
    }
    try {
      const res = await api<DiscountMessagesResponse>(
        'messageDiscounts',
        { offset: nextOffset, last_timestamp: nextTs },
        controller.signal,
      );
      if (gen !== genRef.current || controller.signal.aborted) return;
      setItems(prev => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map(i => i.id));
        return [...base, ...res.items.filter(i => !seen.has(i.id) && !!seen.add(i.id))];
      });
      offsetRef.current = res.nextOffset;
      lastTsRef.current = res.lastTimestamp;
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
  }, [refreshKey]);

  const loadMoreRef = useRef(loadPage);
  loadMoreRef.current = loadPage;
  useEffect(() => {
    if (loading || error || !hasMore) return;
    const root = scrollRef.current;
    const target = endRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) void loadMoreRef.current(false);
    }, { root, rootMargin: '0px 0px 200px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [loading, error, hasMore, items.length]);

  return (
    <div className="msg-pane-inner">
      <header className="msg-pane-header">
        <h3>游戏优惠</h3>
      </header>
      <div className="msg-pane-scroll" ref={scrollRef}>
        <div className="msg-discount-list">
          {items.map(group => (
            <section key={group.id} className={`msg-discount-group ${group.maxDiscount === '0' ? 'is-past' : ''}`}>
              {group.datetime && <div className="msg-notify-time">{group.datetime}</div>}
              <div className="msg-discount-card">
                <div className="msg-discount-summary">
                  {group.platformIcon && <MsgAvatar src={group.platformIcon} name={group.platform} size={20} />}
                  <div className="msg-discount-desc">
                    {group.description}
                    {group.maxDiscount && group.maxDiscount !== '0' && (
                      <span className="msg-discount-max">{group.maxDiscount}</span>
                    )}
                  </div>
                </div>
                <div className="msg-discount-games">
                  {group.games.map(game => (
                    <button
                      key={`${group.id}-${game.appId}-${game.name}`}
                      type="button"
                      className={`msg-discount-game ${game.expired ? 'is-expired' : ''}`}
                      disabled={!game.officialUrl}
                      onClick={() => { if (game.officialUrl) void openOfficial(game.officialUrl).catch(() => {}); }}
                    >
                      <div className="msg-game-cover">
                        {game.image && <FadeImage src={game.image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                        {game.discount && <span className="msg-game-off">{game.discount}</span>}
                      </div>
                      <div className="msg-game-info">
                        <div className="msg-game-name">{game.name}</div>
                        <div className="msg-game-meta">
                          <span className="msg-game-price">
                            {game.isFree ? '免费' : game.currentPrice ? `¥${game.currentPrice}` : '查看价格'}
                          </span>
                          {game.originalPrice && <span className="msg-game-origin">¥{game.originalPrice}</span>}
                          {game.discountDesc && <span className="msg-game-badge">{game.discountDesc}</span>}
                          {game.deadline && <span className="msg-game-deadline">{game.deadline}</span>}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </section>
          ))}
        </div>
        {loading && !items.length && <p className="loading-state" role="status">正在读取游戏优惠…</p>}
        {error && <div className="msg-error-wrap"><ErrorNotice error={error} retry={() => void loadPage(items.length === 0)} login={onLogin} /></div>}
        {!loading && !error && !items.length && (
          <div className="msg-empty">
            <Bell size={28} strokeWidth={1.3} />
            <p>暂无游戏优惠提醒</p>
          </div>
        )}
        {hasMore && !error && items.length > 0 && (
          <div className="feed-end msg-end" ref={endRef} role="status">
            {loading ? '正在加载更多…' : '继续下滑加载更多'}
          </div>
        )}
        {!hasMore && items.length > 0 && (
          <div className="feed-end msg-end"><span />暂时看到这里<span /></div>
        )}
      </div>
    </div>
  );
}

export function MessagesPage({
  account,
  theme,
  onLogin,
  onAuthExpired,
  onOpenPost,
  onProfile,
  onOpenImage,
}: {
  account: Account | null;
  theme: 'light' | 'dark';
  onLogin: () => void;
  onAuthExpired: () => void;
  onOpenPost: (target: MessagePostTarget) => void;
  onProfile: (id: string, name?: string, avatarUrl?: string) => void;
  onOpenImage: (url: string, title: string, source: HTMLElement | null) => void;
}) {
  const [conversations, setConversations] = useState<MessageConversation[]>([]);
  const [tabs, setTabs] = useState<InteractiveTab[]>(DEFAULT_TABS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [filterText, setFilterText] = useState('');
  const [activeKey, setActiveKey] = useState(HOME_CONVERSATION.key);
  const [view, setView] = useState<ActiveView>({ kind: 'home' });
  const [interactiveTab, setInteractiveTab] = useState('comment');
  const [refreshKey, setRefreshKey] = useState(0);
  const controllerRef = useRef<AbortController | null>(null);

  const loadConversations = async () => {
    if (!account) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const res = await api<MessageConversationsResponse>('messageConversations', undefined, controller.signal);
      if (controller.signal.aborted) return;
      setConversations(res.conversations);
      if (res.interactiveTabs.length > 0) setTabs(res.interactiveTabs);
    } catch (e) {
      if (controller.signal.aborted) return;
      const err = errorOf(e);
      setError(err);
      if (err.code === 'login') onAuthExpired();
    } finally {
      if (controllerRef.current === controller) setLoading(false);
    }
  };

  useEffect(() => {
    if (!account) {
      setConversations([]);
      setError(null);
      setActiveKey(HOME_CONVERSATION.key);
      setView({ kind: 'home' });
      return;
    }
    void loadConversations();
    return () => { controllerRef.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id, refreshKey]);

  const visibleConversations = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return [HOME_CONVERSATION, ...conversations].filter(c =>
      !q || c.title.toLowerCase().includes(q) || c.preview.toLowerCase().includes(q),
    );
  }, [conversations, filterText]);

  const selectConversation = (conv: MessageConversation) => {
    if (conv.entry === 'home') {
      setActiveKey(conv.key);
      setView({ kind: 'home' });
      return;
    }
    if (conv.entry === 'official_msg_v2') {
      if (conv.subEntry === 'heychat') {
        void openOfficial('https://chat.xiaoheihe.cn/app/').catch(() => {});
        return;
      }
      setActiveKey(conv.key);
      setView({ kind: 'notify', subEntry: conv.subEntry || 'official_msg', title: conv.title || '官方消息' });
      return;
    }
    if (conv.entry === 'message') {
      setActiveKey(conv.key);
      setView({ kind: 'chat', toUserId: conv.id || conv.userId, title: conv.title || '私信' });
      return;
    }
    if (conv.entry === 'stranger_message') {
      setActiveKey(conv.key);
      setView({ kind: 'stranger' });
      return;
    }
    if (conv.entry === 'discount') {
      setActiveKey(conv.key);
      setView({ kind: 'discount' });
      return;
    }
    // Fallback for any other notification sub-entry
    setActiveKey(conv.key);
    setView({ kind: 'notify', subEntry: conv.subEntry || conv.entry || 'official_msg', title: conv.title || '消息' });
  };

  if (!account) {
    return (
      <section className="message-center-guest" aria-label="消息中心">
        <span className="msg-guest-icon"><User size={30} strokeWidth={1.5} /></span>
        <h2>登录后查看你的消息</h2>
        <p>使用小黑盒 App 扫码登录后，即可查看评论回复、赞、关注、@我的、官方消息、游戏优惠与私信记录。</p>
        <button type="button" className="primary-button" onClick={onLogin}>扫码登录</button>
      </section>
    );
  }

  return (
    <section className="message-center" aria-label="消息中心">
      <aside className="msg-aside">
        <div className="msg-aside-header">
          <h2 className="msg-aside-title">最近消息</h2>
          <button
            type="button"
            className="icon-button msg-refresh-btn"
            title="刷新消息"
            aria-label="刷新消息"
            disabled={loading}
            onClick={() => setRefreshKey(k => k + 1)}
          >
            <RefreshCw size={14} className={loading ? 'is-spinning' : ''} />
          </button>
        </div>
        <div className="msg-search-wrap">
          <div className="msg-search">
            <Search size={13} />
            <input
              type="text"
              placeholder="搜索好友"
              aria-label="搜索好友"
              value={filterText}
              onChange={e => setFilterText(e.target.value)}
            />
            {filterText && (
              <button type="button" aria-label="清空好友搜索" onClick={() => setFilterText('')}>
                <X size={12} />
              </button>
            )}
          </div>
        </div>
        <div className="msg-conversations">
          {visibleConversations.map(conv => (
            <ConversationRow
              key={conv.key}
              conv={conv}
              active={activeKey === conv.key}
              theme={theme}
              onClick={() => selectConversation(conv)}
            />
          ))}
          {loading && !conversations.length && (
            <p className="loading-state msg-aside-status" role="status">正在读取会话列表…</p>
          )}
          {error && (
            <div className="msg-aside-error">
              <ErrorNotice error={error} retry={() => void loadConversations()} login={onLogin} />
            </div>
          )}
          {!loading && !error && filterText.trim() && visibleConversations.length === 0 && (
            <p className="loading-state msg-aside-status">没有找到匹配的会话</p>
          )}
        </div>
      </aside>
      <div className="msg-divider" />
      <section className="msg-pane">
        {view.kind === 'home' && (
          <InteractivePane
            tabs={tabs}
            activeTab={interactiveTab}
            onTabChange={setInteractiveTab}
            onOpenPost={onOpenPost}
            onProfile={onProfile}
            onLogin={onLogin}
            onAuthExpired={onAuthExpired}
            refreshKey={refreshKey}
          />
        )}
        {view.kind === 'notify' && (
          <NotifyPane
            subEntry={view.subEntry}
            fallbackTitle={view.title}
            onOpenPost={onOpenPost}
            onLogin={onLogin}
            onAuthExpired={onAuthExpired}
            refreshKey={refreshKey}
          />
        )}
        {view.kind === 'chat' && (
          <ChatPane
            toUserId={view.toUserId}
            fallbackTitle={view.title}
            fromStranger={view.fromStranger}
            onBackToStrangers={() => setView({ kind: 'stranger' })}
            onOpenPost={onOpenPost}
            onProfile={onProfile}
            onOpenImage={onOpenImage}
            onLogin={onLogin}
            onAuthExpired={onAuthExpired}
            refreshKey={refreshKey}
          />
        )}
        {view.kind === 'stranger' && (
          <StrangersPane
            theme={theme}
            onOpenChat={(toUserId, title) => setView({ kind: 'chat', toUserId, title, fromStranger: true })}
            onLogin={onLogin}
            onAuthExpired={onAuthExpired}
            refreshKey={refreshKey}
          />
        )}
        {view.kind === 'discount' && (
          <DiscountPane
            onLogin={onLogin}
            onAuthExpired={onAuthExpired}
            refreshKey={refreshKey}
          />
        )}
      </section>
    </section>
  );
}
