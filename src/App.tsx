import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpToLine, Bell, Bookmark, Check, ChevronDown, ChevronRight, ChevronsUpDown, CircleHelp, Home, Maximize2, MessageCircle, Minus, Moon, MoreHorizontal, PanelTop, PencilLine, Pin, PinOff, RefreshCw, Search, Settings, SlidersHorizontal, Smile, Sun, TextSearch, ThumbsUp, User, X } from 'lucide-react';
import { type Community, type Comment, type Post } from './data';
import { api, desktop, errorOf, getCommunities, openOfficial, resizeWindow, setWindowAlwaysOnTop, windowAction, type Account, type ApiError, type Bootstrap, type Detail, type ResizeEdge } from './api';
import { useSaved, useFeed, type FeedMode } from './useBackend';
import { Avatar, Badges, CommunityIcon, ErrorNotice, LoginPanel, postTime } from './Online';
import { fillHomeCommunities, mergeCommunities } from './community';
import { CommentThread, commentImages } from './CommentThread';
import { UserHome } from './UserHome';
import { MessagesPage, type MessagePostTarget } from './MessagesPage';
import { CloudHistory } from './CloudHistory';
import { EmojiPicker, RichText } from './Emoji';
import { matchesShortcut, resolveKeybindings, shortcutLabel, ShortcutsEditor } from './Shortcuts';
import { HomeCommunitiesEditor } from './HomeCommunitiesEditor';
import { BlockedCommunitiesEditor } from './BlockedCommunitiesEditor';
import { BlockedKeywordsEditor } from './BlockedKeywordsEditor';
import { defaultPreferences, defaultCommunityFilter, defaultBlockedKeywords, defaultHomeCommunities, type Preferences, type Filter } from './settingsDefaults';
import { AboutPanel } from './AboutPanel';
import { DetailBodyImage, ImageGallery } from './ImageGallery';
import { FadeImage } from './FadeImage';
import { hasLivePhoto, isLivePhotoHint, LiveBadge, liveUrlOf } from './livePhoto';
import { FeedSkeleton, CommentsSkeleton } from './Skeletons';
import { hasViewTransition, motionAllowed, pinTransitionName, settleImage, transitionRunning, useDelayedFlag, usePresence, viewTransition } from './motion';

type Page = '首页' | '消息' | '我的收藏' | '浏览记录';
type ViewerImage = { images: string[]; livePhotos?: Record<string, string>; liveLoading?: boolean; index: number; title: string; heading: string; postId?: number; source: 'post' | 'comment' };

function Modal({ title, subtitle, children, onClose, wide = false, className = '', closing = false, variant = 'default', morphing = false }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean; className?: string; closing?: boolean; variant?: 'default' | 'image'; morphing?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        const elements = ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, select, [tabindex="0"]');
        if (!elements?.length) return;
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, []);
  return <div className={`modal-backdrop ${variant === 'image' ? 'image-backdrop' : ''} ${closing ? 'is-closing' : ''} ${morphing ? 'is-morphing' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget && !closing) onClose(); }}>
    <div className={`modal ${wide ? 'modal-wide' : ''} ${variant === 'image' ? 'image-modal' : ''} ${closing ? 'is-closing' : ''} ${morphing ? 'is-morphing' : ''} ${className}`} ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="modal-heading"><div><h2 id="modal-title">{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" aria-label="关闭弹窗" onClick={onClose}><X size={19} /></button></div>
      {children}
    </div>
  </div>;
}

const RESIZE_EDGES: ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export default function App() {
  const [prefs, setPrefs, storageError, prefsHydrated] = useSaved<Preferences>('heybox.preferences', defaultPreferences);
  const showSidebar = prefs.showSidebar === true;
  const keybindings = useMemo(() => resolveKeybindings(prefs.keybindings), [prefs.keybindings]);
  const motion = motionAllowed(prefs.animations);
  const [zoomDraft, setZoomDraft] = useState(prefs.zoom);
  const windowHeight = prefs.windowHeight ?? 760;
  const windowWidth = prefs.windowWidth ?? (showSidebar ? 960 : 720);
  const [widthDraft, setWidthDraft] = useState(windowWidth);
  const widthTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingWidth = useRef<number | undefined>(undefined);
  const [heightDraft, setHeightDraft] = useState(windowHeight);
  const heightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingHeight = useRef<number | undefined>(undefined);
  const zoomTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingZoom = useRef<number | undefined>(undefined);
  const dragResizeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const skipNextWindowScale = useRef(false);
  const pendingScaleOnRestore = useRef(false);
  const programmaticResizeUntil = useRef(0);
  useEffect(() => { setZoomDraft(prefs.zoom); }, [prefs.zoom]);
  useEffect(() => { setHeightDraft(windowHeight); }, [windowHeight]);
  useEffect(() => { setWidthDraft(windowWidth); }, [windowWidth]);
  useEffect(() => () => { clearTimeout(zoomTimer.current); clearTimeout(heightTimer.current); clearTimeout(widthTimer.current); clearTimeout(dragResizeTimer.current); }, []);
  const [savedFilter, setFilter, filterStorageError, filterHydrated] = useSaved<Filter>('heybox.community-filter', defaultCommunityFilter);
  const filter = useMemo<Filter>(() => ({ mode: 'exclude', included: [], excluded: savedFilter.mode === 'exclude' ? savedFilter.excluded : [], unknown: true }), [savedFilter]);
  useEffect(() => {
    if (filterHydrated && (savedFilter.mode !== 'exclude' || savedFilter.included.length > 0 || !savedFilter.unknown)) setFilter(filter);
  }, [filterHydrated, savedFilter, filter]);
  const [bookmarks, setBookmarks] = useSaved<number[]>('heybox.bookmarks', []);
  const [history, setHistory] = useSaved<number[]>('heybox.history', []);
  const [blockedKeywords, setBlockedKeywords, keywordsStorageError] = useSaved<string[]>('heybox.blocked-keywords', defaultBlockedKeywords);
  const keywordMatches = useMemo(() => blockedKeywords.map(word => word.trim().toLowerCase()).filter(Boolean), [blockedKeywords]);
  const [savedHomeCommunities, setHomeCommunities, homeCommunitiesError] = useSaved<Community[] | null>('heybox.home-communities', defaultHomeCommunities);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [randomCommunityPool, setRandomCommunityPool] = useState<Community[]>([]);
  const [randomCommunitySeed] = useState(() => Math.floor(Math.random() * 0x100000000));
  const fixedHomeCommunities = (savedHomeCommunities ?? defaultHomeCommunities).map(saved => {
    const fresh = communities.find(c => c.id === saved.id);
    return fresh ? { ...fresh, icon: fresh.icon || saved.icon } : saved;
  });
  const homeCommunities = fillHomeCommunities(fixedHomeCommunities, randomCommunityPool, randomCommunitySeed).map(c => {
    const fresh = communities.find(item => item.id === c.id);
    return fresh ? { ...fresh, icon: fresh.icon || c.icon } : c;
  });
  const [account, setAccount] = useState<Account | null>(null);
  const [dataDirectory, setDataDirectory] = useState('');
  const [profile, setProfile] = useState<Account | null>(null);
  const postOriginProfile = useRef<Account | null>(null);
  const [communitiesError, setCommunitiesError] = useState<ApiError | null>(null);
  const [page, setPage] = useState<Page>('首页');
  const tab = '推荐';
  const [activeCommunity, setActiveCommunity] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [menu, setMenu] = useState(false);
  const [modal, setModal] = useState<'settings' | 'user' | null>(null);
  const [settingsTab, setSettingsTab] = useState('外观');
  const exitMs = motion ? 140 : 0;
  const settingsPresence = usePresence(modal === 'settings', exitMs);
  const userPresence = usePresence(modal === 'user', exitMs);
  const profilePresence = usePresence(!!profile, exitMs);
  const lastProfile = useRef<Account | null>(null);
  if (profile) lastProfile.current = profile;
  const menuPresence = usePresence(menu, motion ? 100 : 0);
  const [selected, setSelected] = useState<Post | null>(null);
  const [image, setImage] = useState<ViewerImage | null>(null);
  const imageSource = useRef<HTMLElement | null>(null);
  const viewerDetailController = useRef<AbortController | null>(null);
  useEffect(() => () => { viewerDetailController.current?.abort(); }, []);
  const lastImage = useRef<ViewerImage | null>(null);
  if (image) lastImage.current = image;
  const [imageMorphing, setImageMorphing] = useState(false);
  const imageMorph = motion && hasViewTransition();
  const imagePresence = usePresence(!!image && !imageMorph, motion ? 140 : 0);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const isPhotoPost = selected?.kind === '图文' && selected.images.length > 0;
  useEffect(() => { setGalleryIndex(0); }, [selected?.id]);
  const showImage = (next: ViewerImage, source: HTMLElement | null) => {
    imageSource.current = source;
    // The morph was spiked from 68% to 125% window scale and stays aligned, so it is enabled at
    // every zoom level; the fallback below is only for reduced motion or an unsupported WebView2.
    if (!imageMorph || !source || transitionRunning()) { setImage(next); return; }
    let cleanup = () => {};
    viewTransition(true, () => { setImageMorphing(true); setImage(next); }, {
      before: () => { cleanup = pinTransitionName(source, 'vt-image'); },
      // The source thumbnail stays in the document behind the viewer; move the name to the
      // expanded picture so the new snapshot has exactly one vt-image.
      afterUpdate: () => {
        cleanup();
        const expanded = document.querySelector<HTMLImageElement>('.image-modal .expanded-image img');
        cleanup = pinTransitionName(expanded, 'vt-image');
        if (expanded) expanded.classList.add('is-loaded');
        return settleImage(expanded);
      },
      cleanup: () => cleanup(),
    });
  };
  const closeImage = () => {
    viewerDetailController.current?.abort();
    viewerDetailController.current = null;
    if (!imageMorph || transitionRunning()) { setImageMorphing(false); setImage(null); return; }
    const source = imageSource.current;
    let cleanup = () => {};
    viewTransition(true, () => setImage(null), {
      before: () => { cleanup = pinTransitionName(document.querySelector('.image-modal .expanded-image img'), 'vt-image'); },
      // The new snapshot is the feed/detail again: name the thumbnail we came from.
      afterUpdate: () => {
        cleanup();
        if (source?.isConnected) {
          cleanup = pinTransitionName(source, 'vt-image');
          source.classList.add('is-loaded');
        }
        return settleImage(source);
      },
      cleanup: () => { cleanup(); setImageMorphing(false); },
    });
  };
  const openImage = (post: Post, index: number, source: HTMLElement | null = null) => {
    viewerDetailController.current?.abort();
    viewerDetailController.current = null;
    const needsLiveDetail = post.images.some(src => isLivePhotoHint(src) && !liveUrlOf(src, post.livePhotos));
    showImage({ images: [...post.images], livePhotos: post.livePhotos, liveLoading: needsLiveDetail, index, title: post.title, heading: '查看图片', postId: post.id, source: 'post' }, source);
    if (needsLiveDetail && selected?.id !== post.id) {
      const controller = new AbortController();
      viewerDetailController.current = controller;
      void api<Detail>('detail', { id: post.id, page: 1 }, controller.signal).then(result => {
        if (controller.signal.aborted || viewerDetailController.current !== controller) return;
        if (result.post) updatePost({ ...result.post, isCy: result.isCy || result.post.isCy });
        setImage(previous => previous?.source === 'post' && previous.postId === post.id ? { ...previous, livePhotos: { ...previous.livePhotos, ...result.post?.livePhotos }, liveLoading: false } : previous);
      }).catch(() => {
        if (!controller.signal.aborted) setImage(previous => previous?.source === 'post' && previous.postId === post.id ? { ...previous, liveLoading: false } : previous);
      }).finally(() => {
        if (viewerDetailController.current === controller) viewerDetailController.current = null;
      });
    }
  };
  const openCommentImage = (comment: Comment, index: number, source: HTMLElement | null = null) => {
    viewerDetailController.current?.abort();
    viewerDetailController.current = null;
    const images = commentImages(comment);
    if (!images.length) return;
    showImage({ images, livePhotos: comment.livePhotos, index: Math.max(0, Math.min(index, images.length - 1)), title: comment.author, heading: `${comment.author} 的评论图片`, source: 'comment' }, source);
  };
  const openSingleImage = (url: string, title: string, source: HTMLElement | null = null) => {
    viewerDetailController.current?.abort();
    viewerDetailController.current = null;
    if (!url) return;
    showImage({ images: [url], index: 0, title, heading: `${title} 的图片`, source: 'comment' }, source);
  };
  const changeViewedImage = (index: number) => {
    setImage(previous => previous ? { ...previous, index } : null);
    // Only the post's own photo gallery syncs galleryIndex; comment images never touch it.
    if (image?.source === 'post' && image.postId === selected?.id && isPhotoPost) setGalleryIndex(index);
  };
  const [comments, setComments] = useState<Comment[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const commentsSkeleton = useDelayedFlag(detailLoading && !comments.length, 120);
  const [detailError, setDetailError] = useState<ApiError | null>(null);
  const [commentPage, setCommentPage] = useState(1);
  const [moreComments, setMoreComments] = useState(false);
  const [replyTarget, setReplyTarget] = useState<Comment | null>(null);
  const [sending, setSending] = useState(false);
  const [pendingLike, setPendingLike] = useState<number | null>(null);
  const [favoriteOverrides, setFavoriteOverrides] = useState<Record<number, boolean>>({});
  const pendingFavorite = useRef(new Set<number>());
  useEffect(() => { setFavoriteOverrides({}); }, [account?.id]);
  const [pop, setPop] = useState<{ kind: 'like' | 'save' | 'comment'; id: number } | null>(null);
  const popTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const popNow = (kind: 'like' | 'save' | 'comment', id: number) => {
    clearTimeout(popTimer.current);
    setPop({ kind, id });
    popTimer.current = setTimeout(() => setPop(null), motion ? 220 : 0);
  };
  const pendingCommentLike = useRef(new Set<number>());
  const [onlineRefresh, setOnlineRefresh] = useState(0);
  const [reply, setReply] = useState('');
  const [replyFocusTick, setReplyFocusTick] = useState(0);
  const replyFocusPending = useRef(false);
  const [replyFocused, setReplyFocused] = useState(false);
  const replyFocusedRef = useRef(false);
  const [emojiPicker, setEmojiPicker] = useState(false);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const replyFormRef = useRef<HTMLFormElement>(null);
  const [composerDocked, setComposerDocked] = useState(false);
  const [docking, setDocking] = useState(false);
  const dockingFirst = useRef(true);
  // Floating buttons only animate their lift while the composer docks/undocks; the ResizeObserver
  // below changes --reply-dock-lift continuously while typing, and a permanent transition would lag.
  useEffect(() => {
    if (dockingFirst.current) { dockingFirst.current = false; return; }
    if (!motion) return;
    setDocking(true);
    const timer = setTimeout(() => setDocking(false), 240);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composerDocked]);
  const composerTriggerRef = useRef<HTMLElement | null>(null);
  // Ends the composer's focus pause (used when the reply flow is finished or cancelled, where the
  // browser may not fire a usable blur, e.g. the focused submit button becoming disabled).
  const releaseReplyFocus = () => {
    replyFocusedRef.current = false; setReplyFocused(false);
    if (replyFormRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur();
  };
  // Leaves the floating composer (S1 -> S0) without touching the draft, handing focus back to the
  // element that revealed it when it is still in the document.
  const collapseComposer = () => {
    setComposerDocked(false);
    const trigger = composerTriggerRef.current;
    if (trigger?.isConnected) trigger.focus();
  };
  const replySelection = useRef({start:0,end:0});
  const [notice, setNotice] = useState('');
  const [closed, setClosed] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [pinPending, setPinPending] = useState(false);
  const toggleWindowPin = async () => {
    if (pinPending) return;
    setPinPending(true);
    try {
      await setWindowAlwaysOnTop(!alwaysOnTop);
      setAlwaysOnTop(previous => !previous);
    } catch (error) { notify(errorOf(error).message); }
    finally { setPinPending(false); }
  };
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const [systemDark, setSystemDark] = useState(window.matchMedia('(prefers-color-scheme: dark)').matches);
  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const commentsRef = useRef<HTMLDivElement>(null);
  const commentsEndRef = useRef<HTMLDivElement>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const noticeExitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [noticeClosing, setNoticeClosing] = useState(false);
  const notify = (message: string) => {
    clearTimeout(timer.current); clearTimeout(noticeExitTimer.current);
    setNoticeClosing(false); setNotice(message);
    timer.current = setTimeout(() => {
      setNoticeClosing(true);
      noticeExitTimer.current = setTimeout(() => { setNotice(''); setNoticeClosing(false); }, motion ? 160 : 0);
    }, 3000);
  };
  const useCloudHistory = page === '浏览记录' && !!account;
  const feedMode: FeedMode = page === '我的收藏' ? (account ? 'favorites' : 'local') : page === '浏览记录' ? (account ? 'feed' : 'local') : 'feed';
  const localIds = feedMode === 'local' ? (page === '我的收藏' ? bookmarks : history) : null;
  const feed = useFeed({ filter, topic: activeCommunity, query: search, tab, width: 604, refresh: onlineRefresh }, localIds, feedMode);
  useEffect(() => {
    if (feedMode === 'favorites' && feed.error?.code === 'login') setAccount(null);
  }, [feedMode, feed.error]);
  const posts = feed.posts;
  const feedSkeleton = useDelayedFlag(feed.loading && !posts.length, 120);
  const listContext = JSON.stringify([page, feedMode, tab, activeCommunity, search, filter, page === '首页' ? blockedKeywords : [], onlineRefresh]);
  const listScroll = useRef<{ context: string; top: number } | null>(null);
  const scrollView = useRef<{ context: string; postId?: number }>({ context: listContext });
  const restoringList = useRef(false);
  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const previous = scrollView.current;
    scrollView.current = { context: listContext, postId: selected?.id };
    if (previous.context !== listContext) {
      listScroll.current = null; restoringList.current = false;
      root.scrollTo({ top: 0, behavior: 'instant' });
    } else if (previous.postId !== selected?.id) {
      if (selected) {
        restoringList.current = false;
        root.scrollTo({ top: 0, behavior: 'instant' });
      } else restoringList.current = true;
    }
    if (!selected && restoringList.current && listScroll.current?.context === listContext) {
      root.scrollTo({ top: listScroll.current.top, behavior: 'instant' });
      // Local lists may still be loading after their IDs change on opening a post.
      if (!feed.loading && (posts.length > 0 || feed.error)) restoringList.current = false;
    }
  }, [listContext, selected?.id, feed.loading, posts.length, feed.error]);
  const loadMoreRef = useRef(feed.loadMore);
  loadMoreRef.current = feed.loadMore;

  useEffect(() => {
    const infinitePage = page === '首页' || (page === '我的收藏' && !!account);
    if (!infinitePage || selected || modal || image || profile || closed || minimized || feed.loading || feed.error || !feed.hasMore) return;
    const root = contentRef.current, target = feedEndRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadMoreRef.current();
    }, { root, rootMargin: '0px 0px 240px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [page, account?.id, selected?.id, modal, image, profile, closed, minimized, feed.loading, feed.error, feed.hasMore]);

  const refreshRecommendations = () => {
    listScroll.current = null; restoringList.current = false;
    contentRef.current?.scrollTo({ top: 0 });
    if (activeCommunity !== null || search) {
      setActiveCommunity(null); setSearch('');
    } else feed.reload();
  };

  const scrollDetail = (toComments: boolean) => {
    const root = contentRef.current, target = commentsRef.current;
    if (!root || (toComments && !target)) return;
    const bounds = root.getBoundingClientRect();
    const scale = bounds.height / root.offsetHeight || 1;
    const top = toComments && target ? Math.max(0, root.scrollTop + (target.getBoundingClientRect().top - bounds.top) / scale - 8) : 0;
    const behavior = prefs.animations && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant';
    root.scrollTo({ top, behavior });
  };

  useEffect(() => {
    let canceled = false;
    void api<Bootstrap>('bootstrap').then(result => { if (!canceled) { setAccount(result.account); setDataDirectory(result.dataDirectory); } }).catch(error => { if (!canceled) notify(errorOf(error).message); });
    void getCommunities().then(result => { if (!canceled) { setCommunities(previous => mergeCommunities(result, previous)); setRandomCommunityPool(previous => previous.length ? previous : result); setCommunitiesError(null); } }).catch(error => { if (!canceled) setCommunitiesError(errorOf(error)); });
    return () => { canceled = true; };
  }, [onlineRefresh]);
  useEffect(() => {
    const extras = posts.flatMap(p => p.topics);
    setCommunities(previous => mergeCommunities(previous, extras));
  }, [posts]);
  useEffect(() => {
    if (!desktop) return;
    if (skipNextWindowScale.current) { skipNextWindowScale.current = false; return; }
    if (maximized) { pendingScaleOnRestore.current = true; return; }
    programmaticResizeUntil.current = performance.now() + 600;
    void windowAction('scale', prefs.zoom, showSidebar, windowHeight, windowWidth).catch(error => notify(errorOf(error).message));
    // Maximize/restore uses native window.maximize()/unmaximize(); only re-apply scale if settings changed while maximized.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.zoom, showSidebar, windowHeight, windowWidth]);
  const updatePost = (post: Post) => {
    feed.setPosts(previous => previous.map(p => p.id === post.id ? post : p));
    setSelected(previous => previous?.id === post.id ? post : previous);
    setImage(previous => previous?.source === 'post' && previous.postId === post.id ? { ...previous, livePhotos: { ...previous.livePhotos, ...post.livePhotos }, liveLoading: false } : previous);
  };
  const detailLocate = useRef<{ rootCommentId?: number; commentId?: number } | null>(null);
  const requestDetail = async (id: number, pageNumber = 1) => {
    if (detailRequest.current !== id) return;
    if (pageNumber > 1 && detailController.current) return;
    detailController.current?.abort();
    const controller = new AbortController(); detailController.current = controller;
    setDetailLoading(true); setDetailError(null);
    try {
      const locate = pageNumber === 1 ? detailLocate.current : null;
      const result = await api<Detail>('detail', {
        id,
        page: pageNumber,
        ...(locate?.rootCommentId ? { root_comment_id: locate.rootCommentId } : {}),
        ...(locate?.commentId ? { comment_id: locate.commentId } : {}),
      }, controller.signal);
      if (detailRequest.current !== id || controller.signal.aborted || detailController.current !== controller) return;
      if (result.post) updatePost({ ...result.post, isCy: result.isCy || result.post.isCy });
      setComments(previous => {
        const base = pageNumber === 1 ? [] : previous;
        const ids = new Set(base.map(c => c.id));
        return [...base, ...result.comments.filter(c => !ids.has(c.id) && !!ids.add(c.id))];
      });
      setCommentPage(pageNumber); setMoreComments(result.hasMore && pageNumber < 1000); loadedDetail.current = id;
    } catch (error) {
      if (detailRequest.current === id && !controller.signal.aborted && detailController.current === controller) {
        failedDetailPage.current = pageNumber; setDetailError(errorOf(error));
        setImage(previous => previous?.source === 'post' && previous.postId === id ? { ...previous, liveLoading: false } : previous);
      }
    } finally {
      if (detailController.current === controller) { detailController.current = null; setDetailLoading(false); }
    }
  };
  const detailRequest = useRef<number | null>(null);
  const detailController = useRef<AbortController | null>(null);
  const failedDetailPage = useRef(1);
  const loadedDetail = useRef<number | null>(null);
  useEffect(() => {
    detailController.current?.abort(); detailController.current = null; loadedDetail.current = null;
    detailRequest.current = selected?.id ?? null; setComments([]); setCommentPage(1); setMoreComments(false); setDetailLoading(false); setDetailError(null); setReplyTarget(null); setEmojiPicker(false); setReplyFocused(false); replyFocusedRef.current = false; setComposerDocked(false); composerTriggerRef.current = null;
    if (selected) void requestDetail(selected.id);
    return () => { detailController.current?.abort(); detailController.current = null; detailRequest.current = null; };
  }, [selected?.id, onlineRefresh]);
  const loadCommentsRef = useRef<() => void>(() => {});
  // Replying (reply target, or the composer holding focus) pauses auto-pagination: an incoming page
  // would push the box the user is typing into out of view. The ref mirrors the state so the check is
  // still correct if the observer's first callback lands before React re-renders.
  loadCommentsRef.current = () => { if (selected && moreComments && !detailError && !replyTarget && !replyFocusedRef.current) void requestDetail(selected.id, commentPage + 1); };
  useEffect(() => {
    if (!selected || modal || image || profile || closed || minimized || sending || detailLoading || detailError || !moreComments || replyTarget || replyFocused) return;
    const root = contentRef.current, target = commentsEndRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) loadCommentsRef.current();
    }, { root, rootMargin: '0px 0px 180px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [selected?.id, modal, image, profile, closed, minimized, sending, detailLoading, detailError, moreComments, commentPage, replyTarget, replyFocused]);
  // The reply form lives at the end of the comment list, so the floating controls only need to move
  // while it is actually on screen; otherwise the lift stays 0px and they keep their base position.
  useEffect(() => {
    const form = replyFormRef.current, scroll = contentRef.current;
    if (!form) return;
    let visible = false;
    const sync = () => {
      const inner = form.closest('.window-inner');
      const clearsControls = inner ? form.getBoundingClientRect().right <= inner.getBoundingClientRect().right - 84 : false;
      document.documentElement.style.setProperty('--reply-dock-lift', visible && !clearsControls ? `${form.offsetHeight + 50}px` : '0px');
    };
    const resize = new ResizeObserver(sync);
    resize.observe(form);
    const intersection = scroll ? new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      sync();
    }, { root: scroll }) : null;
    intersection?.observe(form);
    sync();
    return () => { resize.disconnect(); intersection?.disconnect(); document.documentElement.style.removeProperty('--reply-dock-lift'); };
  }, [selected?.id]);
  // Reveal + focus the composer for an explicit reply request (post comment button or a comment's 回复).
  // Wait for this post's comments to render first. Not visible -> dock it (sticky bottom, no page
  // scroll); already visible -> only focus, never change its position.
  useEffect(() => {
    if (!replyFocusPending.current) return;
    if (selected && loadedDetail.current !== selected.id && !detailError) return;
    const input = replyRef.current, form = replyFormRef.current, scroll = contentRef.current;
    if (!input || !form) return;
    replyFocusPending.current = false;
    const box = input.getBoundingClientRect(), bounds = scroll?.getBoundingClientRect();
    const fullyVisible = !!bounds && box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1;
    if (!fullyVisible) setComposerDocked(true);
    input.focus({ preventScroll: true });
  }, [replyFocusTick, detailLoading, detailError, comments.length]);
  // An opened emoji panel makes the composer taller; keep the whole panel inside the viewport.
  useEffect(() => {
    if (!emojiPicker) return;
    replyFormRef.current?.scrollIntoView({ block: 'nearest' });
  }, [emojiPicker]);
  const loginChanged = (next: Account | null) => { setAccount(next); setOnlineRefresh(n => n + 1); };
  const likePost = async (post: Post) => {
    if (!account) { setModal('user'); return; }
    if (pendingLike !== null) return; setPendingLike(post.id);
    try {
      await api('like', { id: post.id, liked: !post.liked });
      if (!post.liked) popNow('like', post.id);
      updatePost({ ...post, liked: !post.liked, likes: Math.max(0, post.likes + (post.liked ? -1 : 1)) });
    }
    catch (error) { notify(errorOf(error).message); if (errorOf(error).code === 'login') { setAccount(null); setModal('user'); } }
    finally { setPendingLike(null); }
  };
  const isSaved = (post: Post) => {
    if (account) return post.id in favoriteOverrides ? favoriteOverrides[post.id] : !!post.favourited;
    return bookmarks.includes(post.id);
  };
  const toggleFavorite = async (post: Post) => {
    if (!account) {
      const saving = !bookmarks.includes(post.id);
      toggle(post.id, bookmarks, setBookmarks);
      if (saving) popNow('save', post.id);
      notify(saving ? '已保存到本地收藏' : '已取消本地收藏');
      return;
    }
    if (pendingFavorite.current.has(post.id)) return;
    const previousSaved = isSaved(post);
    const saving = !previousSaved;
    const hadOverride = post.id in favoriteOverrides;
    const previousOverride = favoriteOverrides[post.id];
    const previousList = page === '我的收藏' && !saving ? feed.posts : null;
    pendingFavorite.current.add(post.id);
    setFavoriteOverrides(prev => ({ ...prev, [post.id]: saving }));
    updatePost({ ...post, favourited: saving });
    if (saving) popNow('save', post.id);
    if (previousList) feed.setPosts(prev => prev.filter(p => p.id !== post.id));
    try {
      await api('favorite', { id: post.id, favourited: saving });
      setBookmarks(prev => saving ? (prev.includes(post.id) ? prev : [post.id, ...prev]) : prev.filter(id => id !== post.id));
      notify(saving ? '已同步收藏到小黑盒' : '已取消小黑盒收藏');
    } catch (error) {
      setFavoriteOverrides(prev => {
        const next = { ...prev };
        if (hadOverride) next[post.id] = previousOverride;
        else delete next[post.id];
        return next;
      });
      updatePost({ ...post, favourited: previousSaved });
      if (previousList) feed.setPosts(previousList);
      notify(errorOf(error).message);
      if (errorOf(error).code === 'login') { setAccount(null); setModal('user'); }
    } finally {
      pendingFavorite.current.delete(post.id);
    }
  };
  const likeComment = async (comment: Comment) => {
    if (!account) { setModal('user'); return; }
    if (pendingCommentLike.current.has(comment.id)) return;
    const liked = !comment.supported;
    pendingCommentLike.current.add(comment.id);
    setComments(previous => previous.map(item => item.id === comment.id ? { ...item, supported: liked, likes: Math.max(0, item.likes + (liked ? 1 : -1)) } : item));
    if (liked) popNow('comment', comment.id);
    try { await api('likeComment', { id: comment.id, liked }); }
    catch (error) {
      setComments(previous => previous.map(item => item.id === comment.id ? { ...item, supported: !!comment.supported, likes: comment.likes } : item));
      notify(errorOf(error).message);
      if (errorOf(error).code === 'login') { setAccount(null); setModal('user'); }
    }
    finally { pendingCommentLike.current.delete(comment.id); }
  };
  const submitComment = async () => {
    if (!selected || !reply.trim() || sending) return;
    if (!account) { setModal('user'); return; }
    setSending(true);
    try {
      await api('comment', { id: selected.id, text: reply.trim(), reply: replyTarget?.id, root: replyTarget?.rootId, is_cy: selected.isCy });
      setReply(''); setReplyTarget(null); setComposerDocked(false); notify('评论已发送');
      // A sent comment ends the composer's focus pause so comment pagination resumes.
      releaseReplyFocus();
      await requestDetail(selected.id);
    } catch (error) {
      notify(errorOf(error).message); if (errorOf(error).code === 'login') setAccount(null);
      // Disabling the submit button while sending drops focus to <body>, which releases the
      // pagination pause early; take the focus back so a failed send keeps the draft in view.
      replyRef.current?.focus();
    }
    finally { setSending(false); }
  };
  const showPersonProfile = (id: string, name = '', avatarUrl = '', level = 0) => {
    if (!/^[1-9]\d{0,19}$/.test(id)) { notify('暂时无法获取这位盒友的主页信息'); return; }
    setProfile({id, name, avatarUrl, level});
  };
  const showProfile = async (post: Post) => {
    let author = post;
    try {
      if (!/^[1-9]\d{0,19}$/.test(author.userId)) {
        const detail = await api<Detail>('detail', {id:post.id, page:1});
        if (detail.post) author = detail.post;
      }
      showPersonProfile(author.userId, author.author, author.avatarUrl, author.level);
    } catch (error) { notify(errorOf(error).message); }
  };
  // Shared-element navigation morph: only photo posts have a gallery picture big enough to morph
  // into; text posts keep the root crossfade. The window scale was spiked from 68% to 125% and the
  // morph stayed aligned, so no fit gate is applied.
  const canMorphNavigation = (post: Post | null | undefined) =>
    motion && !!post && post.kind === '图文' && post.images.length > 0;
  const leavePost = () => {
    const post = selected;
    detailLocate.current = null;
    const update = () => {
      setSelected(null);
      if (postOriginProfile.current) { setProfile(postOriginProfile.current); postOriginProfile.current = null; }
    };
    if (!motion || modal || image) { update(); return; }
    const morph = canMorphNavigation(post);
    let cleanup = () => {};
    viewTransition(true, update, {
      // Name the detail picture in the old snapshot, then the feed thumbnail in the new one.
      before: () => {
        if (!morph) return;
        cleanup = pinTransitionName(document.querySelector('.post-detail .image-gallery .gallery-image img'), 'vt-post-hero');
      },
      afterUpdate: () => {
        if (!morph || !post) return;
        const card = document.querySelector<HTMLImageElement>(`[data-post-id="${post.id}"] .post-images img`);
        const pin = pinTransitionName(card, 'vt-post-hero');
        if (card) card.classList.add('is-loaded');
        const previous = cleanup;
        cleanup = () => { previous(); pin(); };
        return settleImage(card);
      },
      cleanup: () => cleanup(),
    });
  };
  const closeWindow = async () => {
    try {
      const preferences = { ...prefs, zoom: pendingZoom.current ?? prefs.zoom, windowHeight: pendingHeight.current ?? windowHeight, ...(pendingWidth.current !== undefined ? { windowWidth: pendingWidth.current } : {}) };
      clearTimeout(zoomTimer.current); pendingZoom.current = undefined;
      clearTimeout(heightTimer.current); pendingHeight.current = undefined;
      clearTimeout(widthTimer.current); pendingWidth.current = undefined;
      clearTimeout(dragResizeTimer.current);
      setPrefs(preferences);
      for (const [key, value] of [['heybox.preferences', preferences], ['heybox.community-filter', filter], ['heybox.bookmarks', bookmarks], ['heybox.history', history], ['heybox.home-communities', savedHomeCommunities], ['heybox.blocked-keywords', blockedKeywords]]) await api('stateSet', { key, value });
      await windowAction('close');
    } catch (error) { notify(errorOf(error).message); }
  };

  const dragSyncRef = useRef<() => void>(() => {});
  dragSyncRef.current = () => {
    if (!desktop || !prefsHydrated || maximized || minimized || closed) return;
    if (performance.now() < programmaticResizeUntil.current) return;
    if (window.outerWidth >= window.screen.availWidth && window.outerHeight >= window.screen.availHeight) return;
    const zoomScale = prefs.zoom / 100 || 1;
    const nextWidth = Math.max(600, Math.min(1600, Math.round(window.innerWidth / zoomScale)));
    const nextHeight = Math.max(480, Math.min(1200, Math.round(window.innerHeight / zoomScale)));
    if (nextWidth === windowWidth && nextHeight === windowHeight) return;
    setWidthDraft(nextWidth); setHeightDraft(nextHeight);
    pendingWidth.current = nextWidth; pendingHeight.current = nextHeight;
    clearTimeout(dragResizeTimer.current);
    dragResizeTimer.current = setTimeout(() => {
      pendingWidth.current = undefined; pendingHeight.current = undefined;
      skipNextWindowScale.current = true;
      setPrefs(previous => ({ ...previous, windowWidth: nextWidth, windowHeight: nextHeight }));
    }, 350);
  };

  useEffect(() => {
    const onResize = () => { setViewport({ width: window.innerWidth, height: window.innerHeight }); dragSyncRef.current(); };
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onTheme = () => setSystemDark(media.matches);
    window.addEventListener('resize', onResize); media.addEventListener('change', onTheme);
    return () => { window.removeEventListener('resize', onResize); media.removeEventListener('change', onTheme); clearTimeout(timer.current); };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if ((modal || image || profile) && (event.key === 'Escape' || (prefs.shortcuts && matchesShortcut(event, keybindings.close)))) {
        event.preventDefault();
        if (image) closeImage(); else if (modal) setModal(null); else setProfile(null);
        return;
      }
      // Esc cancels the floating composer, but only when no overlay owns the key (overlays win above).
      if (composerDocked && !modal && !image && !profile && event.key === 'Escape') {
        event.preventDefault(); collapseComposer(); return;
      }
      const target = event.target as HTMLElement;
      if (!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        const direction = event.key === 'ArrowLeft' ? -1 : 1;
        if (image && image.images.length > 1) {
          event.preventDefault(); changeViewedImage(Math.max(0, Math.min(image.index + direction, image.images.length - 1))); return;
        }
        if (!modal && !profile && isPhotoPost && selected && selected.images.length > 1) {
          event.preventDefault(); setGalleryIndex(index => Math.max(0, Math.min(Math.min(index, selected.images.length - 1) + direction, selected.images.length - 1))); return;
        }
      }
      if (target.closest('input, textarea, select, [contenteditable="true"]') || modal || image || profile || !prefs.shortcuts) return;
      if (matchesShortcut(event, keybindings.search)) { event.preventDefault(); searchRef.current?.focus(); }
      else if (matchesShortcut(event, keybindings.settings)) { event.preventDefault(); setModal('settings'); }
      else if (matchesShortcut(event, keybindings.back)) { event.preventDefault(); leavePost(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, image, profile, prefs.shortcuts, keybindings, selected?.id, selected?.images.length, isPhotoPost, composerDocked]);

  const theme = prefs.theme === 'system' ? (systemDark ? 'dark' : 'light') : prefs.theme;
  const toggle = (id: number, items: number[], update: (items: number[]) => void) => update(items.includes(id) ? items.filter(item => item !== id) : [...items, id]);
  const openFilter = () => { setSettingsTab('屏蔽社区'); setModal('settings'); };
  const previousPage = useRef<Exclude<Page, '消息'>>('首页');
  const goPage = (next: Page) => {
    if (next !== '消息') previousPage.current = next;
    else if (page !== '消息') previousPage.current = page;
    const update = () => { setPage(next); setSelected(null); setActiveCommunity(null); setMenu(false); setSearch(''); };
    if (!motion) { update(); return; }
    viewTransition(true, update);
  };
  const toggleMessages = () => {
    if (page === '消息') {
      if (selected) { leavePost(); return; }
      const back = previousPage.current;
      const update = () => { setPage(back); setMenu(false); };
      if (!motion) { update(); return; }
      viewTransition(true, update);
      return;
    }
    previousPage.current = page;
    const update = () => { setPage('消息'); setSelected(null); setMenu(false); };
    if (!motion) { update(); return; }
    viewTransition(true, update);
  };
  const openPost = (post: Post, source?: HTMLElement | null) => {
    if (!selected) listScroll.current = { context: listContext, top: contentRef.current?.scrollTop ?? 0 };
    postOriginProfile.current = null;
    const update = () => { setSelected(post); setReply(''); setHistory([post.id, ...history.filter(id => id !== post.id)].slice(0, 100)); };
    if (!motion || modal || image || profile) { update(); return; }
    const morph = canMorphNavigation(post);
    const cover = morph ? (source ?? document.querySelector<HTMLElement>(`[data-post-id="${post.id}"] .post-images img`)) : null;
    let cleanup = () => {};
    viewTransition(true, update, {
      before: () => { if (morph) cleanup = pinTransitionName(cover, 'vt-post-hero'); },
      afterUpdate: () => {
        if (!morph) return;
        const hero = document.querySelector<HTMLImageElement>('.post-detail .image-gallery .gallery-image img');
        const pin = pinTransitionName(hero, 'vt-post-hero');
        if (hero) hero.classList.add('is-loaded');
        const previous = cleanup;
        cleanup = () => { previous(); pin(); };
        return settleImage(hero);
      },
      cleanup: () => cleanup(),
    });
  };
  const openPostFromMessage = (target: MessagePostTarget) => {
    if (!target.linkId) return;
    detailLocate.current = target.rootCommentId || target.commentId
      ? { rootCommentId: target.rootCommentId, commentId: target.commentId }
      : null;
    const existing = posts.find(p => p.id === target.linkId);
    const post: Post = existing ?? {
      id: target.linkId,
      userId: '',
      author: target.author || '',
      avatar: (target.author || '盒').slice(0, 1),
      avatarUrl: '',
      color: '#5c6c85',
      time: '',
      title: target.title || target.excerpt || '正在读取帖子…',
      excerpt: target.excerpt || '',
      body: [],
      topicIds: [],
      topics: [],
      likes: 0,
      comments: 0,
      images: target.image ? [target.image] : [],
      level: 0,
      medalUrl: '',
      medalName: '',
      liked: false,
      createdAt: 0,
      videoUrl: '',
      isCy: false,
    };
    openPost(post);
  };
  // The comment button next to like replies to the post itself: clear any reply target, open the post
  // if needed, then reveal + focus the composer once it is rendered (effect-driven, no timers).
  const focusReplyBox = () => { composerTriggerRef.current = document.activeElement as HTMLElement | null; replyFocusPending.current = true; setReplyFocusTick(tick => tick + 1); };
  const replyToPost = (post: Post) => {
    setReplyTarget(null);
    if (selected?.id !== post.id) openPost(post);
    focusReplyBox();
  };
  const visiblePosts = useMemo(() => {
    let result = posts.filter(post => {
      if (page === '我的收藏' && !account && !bookmarks.includes(post.id)) return false;
      if (page === '浏览记录' && !account && !history.includes(post.id)) return false;
      if (page === '首页') {
        if (activeCommunity && !post.topicIds.includes(activeCommunity)) return false;
        if (post.topicIds.some(id => filter.excluded.includes(id))) return false;
        const title = post.title.toLowerCase(), excerpt = post.excerpt.toLowerCase();
        if (keywordMatches.some(word => title.includes(word) || excerpt.includes(word))) return false;
      }
      const text = `${post.title} ${post.excerpt} ${post.author} ${post.topicIds.map(id => communities.find(c => c.id === id)?.name).join(' ')}`;
      return page === '首页' || text.toLowerCase().includes(search.trim().toLowerCase());
    });
    if (page === '浏览记录' && !account) result = [...result].sort((a, b) => history.indexOf(a.id) - history.indexOf(b.id));
    return result;
  }, [posts, communities, page, account?.id, bookmarks, history, activeCommunity, tab, filter, search, keywordMatches]);

  const scale = prefs.zoom / 100;
  const baseWidth = windowWidth;
  const availableWidth = Math.max(1, viewport.width - (maximized || desktop ? 0 : 48));
  const availableHeight = Math.max(1, viewport.height - (maximized || desktop ? 0 : 64));
  const fit = desktop
    ? Math.min(scale, availableWidth / 600, availableHeight / 480)
    : Math.min(scale, availableWidth / baseWidth, availableHeight / windowHeight);
  const frameWidth = maximized || desktop ? availableWidth : baseWidth * fit;
  const frameHeight = maximized || desktop ? availableHeight : windowHeight * fit;
  const windowStyle = { width: frameWidth, height: frameHeight };
  const patchPrefs = (next: Partial<Preferences>) => {
    if ('windowWidth' in next) {
      clearTimeout(widthTimer.current); pendingWidth.current = undefined;
      setWidthDraft(next.windowWidth ?? (showSidebar ? 960 : 720));
    }
    if (next.zoom !== undefined) {
      clearTimeout(zoomTimer.current); pendingZoom.current = undefined;
      setZoomDraft(next.zoom);
    }
    if (next.windowHeight !== undefined) {
      clearTimeout(heightTimer.current); pendingHeight.current = undefined;
      setHeightDraft(next.windowHeight);
    }
    setPrefs(previous => ({ ...previous, ...next }));
  };
  const changeTheme = (theme: Preferences['theme']) => {
    if (!motion) { patchPrefs({ theme }); return; }
    viewTransition(true, () => patchPrefs({ theme }));
  };
  const changeZoomDraft = (zoom: number) => {
    setZoomDraft(zoom); pendingZoom.current = zoom;
    clearTimeout(zoomTimer.current);
    zoomTimer.current = setTimeout(() => {
      pendingZoom.current = undefined;
      setPrefs(previous => ({ ...previous, zoom }));
    }, 300);
  };
  const changeHeightDraft = (windowHeight: number) => {
    setHeightDraft(windowHeight); pendingHeight.current = windowHeight;
    clearTimeout(heightTimer.current);
    heightTimer.current = setTimeout(() => {
      pendingHeight.current = undefined;
      setPrefs(previous => ({ ...previous, windowHeight }));
    }, 300);
  };
  const changeWidthDraft = (windowWidth: number) => {
    setWidthDraft(windowWidth); pendingWidth.current = windowWidth;
    clearTimeout(widthTimer.current);
    widthTimer.current = setTimeout(() => {
      pendingWidth.current = undefined;
      setPrefs(previous => ({ ...previous, windowWidth }));
    }, 300);
  };

  const topicBadges = (post: Post) => <div className="post-topics">{post.topicIds.length ? post.topicIds.map(id => {
    const topic = communities.find(c => c.id === id) ?? post.topics.find(c => c.id === id);
    return <button key={id} className="topic-tag" onClick={event => { event.stopPropagation(); setSelected(null); setPage('首页'); setActiveCommunity(id); }}>{topic?.name ?? `社区 ${id}`}<ChevronRight size={11} /></button>;
  }) : <span className="topic-tag muted">未分类</span>}</div>;
  const actions = (post: Post) => <div className="post-actions">
    <button disabled={pendingLike === post.id} className={post.liked ? 'is-liked' : ''} aria-label={`${post.liked ? '取消点赞' : '点赞'} ${post.title}`} onClick={() => void likePost(post)}><ThumbsUp size={15} className={pop?.kind === 'like' && pop.id === post.id ? 'is-popping' : ''} /><span key={post.likes} className="count">{post.likes}</span></button>
    <button onClick={() => replyToPost(post)} aria-label={`回复 ${post.title}`}><MessageCircle size={16} /><span className="count">{post.comments}</span></button>
    <button className={isSaved(post) ? 'is-saved' : ''} aria-label={`${isSaved(post) ? '取消收藏' : '收藏'} ${post.title}`} aria-pressed={isSaved(post)} onClick={() => void toggleFavorite(post)}><Bookmark size={15} className={pop?.kind === 'save' && pop.id === post.id ? 'is-popping' : ''} /></button>
    <button className="post-more" aria-label={`更多操作 ${post.title}`} onClick={openFilter}><MoreHorizontal size={18} /></button>
  </div>;
  const renderPostBody = (post: Post) => {
    if (isPhotoPost || !post.blocks?.length) {
      return <>
        {post.body.map((p, index) => <p key={index}><RichText text={p} /></p>)}
        {!isPhotoPost && post.images.map((src, index) => {
          const liveUrl = liveUrlOf(src, post.livePhotos);
          return <DetailBodyImage key={src} src={src} alt={`${post.title} 图片 ${index + 1}`} label={`查看正文图片 ${index + 1}`} liveUrl={liveUrl} liveHint={!liveUrl && isLivePhotoHint(src)} liveLoading={detailLoading} suspended={!!image} onOpen={source => openImage(post, index, source)} />;
        })}
      </>;
    }
    const renderedImages = new Set<string>();
    let imageOrder = 0;
    return <>
      {post.blocks.map((block, index) => {
        if (block.type === 'heading') {
          return block.level <= 2
            ? <h2 className="post-heading" key={index}><RichText text={block.text} /></h2>
            : <h3 className="post-subheading" key={index}><RichText text={block.text} /></h3>;
        }
        if (block.type === 'quote') {
          return <blockquote className="post-quote" key={index}><RichText text={block.text} /></blockquote>;
        }
        if (block.type === 'image') {
          renderedImages.add(block.url);
          const idx = post.images.indexOf(block.url);
          const openIndex = idx >= 0 ? idx : imageOrder;
          const displayIndex = imageOrder++;
          const liveUrl = liveUrlOf(block.url, post.livePhotos);
          return <figure className="detail-figure" key={`${block.url}-${index}`}>
            <DetailBodyImage src={block.url} alt={block.caption || `${post.title} 图片 ${displayIndex + 1}`} label={`查看正文图片 ${displayIndex + 1}`} liveUrl={liveUrl} liveHint={!liveUrl && isLivePhotoHint(block.url)} liveLoading={detailLoading} suspended={!!image} onOpen={source => openImage(post, openIndex, source)} />
            {block.caption && <figcaption className="detail-image-caption"><RichText text={block.caption} /></figcaption>}
          </figure>;
        }
        return <p key={index}><RichText text={block.text} /></p>;
      })}
      {post.images.map((src, index) => {
        if (renderedImages.has(src)) return null;
        const displayIndex = imageOrder++;
        const liveUrl = liveUrlOf(src, post.livePhotos);
        return <DetailBodyImage key={src} src={src} alt={`${post.title} 图片 ${displayIndex + 1}`} label={`查看正文图片 ${displayIndex + 1}`} liveUrl={liveUrl} liveHint={!liveUrl && isLivePhotoHint(src)} liveLoading={detailLoading} suspended={!!image} onOpen={source => openImage(post, index, source)} />;
      })}
    </>;
  };

  const profileData = profile ?? (profilePresence.mounted ? lastProfile.current : null);
  // Fallback exit keeps the last viewer content mounted while the panel fades out.
  const imageData = image ?? (imagePresence.mounted ? lastImage.current : null);
  const hasVT = hasViewTransition();

  return <div className={`desktop-stage theme-${theme} ${prefs.animations ? '' : 'no-motion'} ${hasVT ? 'has-view-transition' : ''} ${docking ? 'is-docking' : ''} ${maximized ? 'is-maximized' : ''} ${desktop ? 'native-desktop' : ''}`}>
    {(closed || minimized) ? <div className="preview-rest"><img className="brand-mark" src="/branding/heybox-icon.png" alt="小黑盒盒图标" /><h2>{closed ? '窗口已关闭' : '已收起到任务栏'}</h2><p>当前为前端窗口演示</p><button className="primary-button" onClick={() => { setClosed(false); setMinimized(false); }}>重新打开社区</button></div> :
    <div className="desktop-window" style={windowStyle}>
      {desktop && !maximized && RESIZE_EDGES.map(edge => <div key={edge} aria-hidden="true" className={`resize-handle resize-${edge}`} onMouseDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        void resizeWindow(edge).catch(error => notify(errorOf(error).message));
      }} />)}
      <div className="window-inner" style={{ width: frameWidth / fit, height: frameHeight / fit, transform: `scale(${fit})` }}>
        <header className="titlebar" onMouseDown={event => {
          if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest('button, a, input, textarea, select, [role="button"], [contenteditable], .titlebar-search, .page-dropdown')) return;
          void windowAction('drag').catch(error => notify(errorOf(error).message));
        }}>
          <div className="page-menu-wrap">{selected ? <button className="page-menu page-back" onClick={() => { setMenu(false); leavePost(); }} aria-label="返回"><ArrowLeft size={17} /><span>返回</span></button> : <button className={`page-menu ${menu ? 'active' : ''}`} onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label="切换页面"><span>{page}</span><ChevronDown size={15} /></button>}
            {!selected && (menu || menuPresence.mounted) && <><button className={`menu-dismiss ${menuPresence.closing ? 'is-closing' : ''}`} tabIndex={-1} aria-label="收起菜单" onClick={() => setMenu(false)} /><nav className={`page-dropdown ${menuPresence.closing ? 'is-closing' : ''}`}>{([{ name: '首页', icon: Home }, { name: '消息', icon: Bell }, { name: '我的收藏', icon: Bookmark }, { name: '浏览记录', icon: PanelTop }] as const).map(item => <button key={item.name} className={page === item.name ? 'selected' : ''} onClick={() => goPage(item.name)}><item.icon size={16} />{item.name}{page === item.name && <Check size={14} />}</button>)}</nav></>}
          </div>
          <div className="titlebar-search"><Search size={14} /><input ref={searchRef} aria-label="搜索帖子或社区" placeholder="搜索帖子、社区" value={search} onChange={e => { setSearch(e.target.value); setSelected(null); if (page === '消息') setPage('首页'); }} />{search ? <button aria-label="清空搜索" onClick={() => setSearch('')}><X size={13} /></button> : <kbd>{prefs.shortcuts ? shortcutLabel(keybindings.search) : ''}</kbd>}</div>
          <div className="titlebar-right"><button className={`icon-button ${page === '消息' && !selected ? 'is-active' : ''}`} title={page === '消息' && !selected ? '关闭消息' : '消息'} aria-label="消息" aria-pressed={page === '消息' && !selected} onClick={toggleMessages}><Bell size={18} /></button><button className="icon-button" title="设置" aria-label="设置" onClick={() => setModal('settings')}><Settings size={18} /></button><button className="icon-button" title="用户" aria-label="用户" onClick={() => setModal('user')}>{account?.avatarUrl ? <img className="titlebar-avatar" src={account.avatarUrl} alt="当前用户头像" referrerPolicy="no-referrer" /> : <User size={18} />}</button><span className="titlebar-divider" /><button className={`window-control pin-control ${alwaysOnTop ? 'is-pinned' : ''}`} title={alwaysOnTop ? '取消窗口置顶' : '窗口置顶'} aria-label={alwaysOnTop ? '取消窗口置顶' : '窗口置顶'} aria-pressed={alwaysOnTop} disabled={pinPending} onClick={() => void toggleWindowPin()}>{alwaysOnTop ? <PinOff size={16} /> : <Pin size={16} />}</button><button className="window-control" title="最小化" aria-label="最小化" onClick={() => desktop ? void windowAction('minimize').catch(error => notify(errorOf(error).message)) : setMinimized(true)}><Minus size={17} /></button><button className="window-control" title={maximized ? '还原窗口' : '最大化'} aria-label={maximized ? '还原窗口' : '最大化'} onClick={async () => { try { const nextMaximized = !maximized; clearTimeout(dragResizeTimer.current); pendingWidth.current = undefined; pendingHeight.current = undefined; programmaticResizeUntil.current = performance.now() + 800; if (desktop) await windowAction('maximize'); setMaximized(nextMaximized); if (desktop && !nextMaximized && pendingScaleOnRestore.current) { pendingScaleOnRestore.current = false; void windowAction('scale', prefs.zoom, showSidebar, windowHeight, windowWidth).catch(error => notify(errorOf(error).message)); } } catch (error) { notify(errorOf(error).message); } }}><Maximize2 size={13} /></button><button className="window-control close-control" title="关闭" aria-label="关闭窗口" onClick={() => desktop ? void closeWindow() : prefs.exit === 'tray' ? setMinimized(true) : setClosed(true)}><X size={18} /></button></div>
        </header>

        <div className={`content-scroll ${page === '消息' && !selected ? 'is-messages-view' : ''}`} ref={contentRef}>
          {page === '消息' && (
            <div className="messages-shell" hidden={!!selected}>
              <MessagesPage
                account={account}
                theme={theme}
                onLogin={() => setModal('user')}
                onAuthExpired={() => setAccount(null)}
                onOpenPost={openPostFromMessage}
                onProfile={(id, name, avatarUrl) => showPersonProfile(id, name, avatarUrl)}
                onOpenImage={openSingleImage}
              />
            </div>
          )}
          {(page !== '消息' || !!selected) && <main className={`main-layout ${showSidebar && page !== '消息' ? '' : 'sidebar-hidden'}`}>
            <section className="feed-column">
              {selected ? <div className="post-detail">
                {isPhotoPost && <ImageGallery images={selected.images} livePhotos={selected.livePhotos} liveLoading={detailLoading} suspended={!!image} index={galleryIndex} title={selected.title} onChange={setGalleryIndex} onOpen={source => openImage(selected, Math.min(galleryIndex, selected.images.length - 1), source)} />}
                <button className="author-line detail-author" aria-label={`查看 ${selected.author} 的主页`} onClick={() => void showProfile(selected)}><Avatar post={selected} /><div><strong>{selected.author}<Badges post={selected} /></strong><small>{postTime(selected)}{selected.ipLocation?.trim() && <><span className="meta-dot">·</span><span className="ip-location">{selected.ipLocation}</span></>}</small></div></button>
                <h1><RichText text={selected.title} /></h1>{!isPhotoPost && topicBadges(selected)}
                {detailLoading && !comments.length && <><span className="sr-only" role="status">正在读取帖子与评论…</span>{commentsSkeleton && <CommentsSkeleton />}</>}
                {detailError && !comments.length && <ErrorNotice error={detailError} retry={() => void requestDetail(selected.id, failedDetailPage.current)} login={() => setModal('user')} />}
                <div className="post-body">{renderPostBody(selected)}{selected.videoUrl && <video controls preload="none" src={selected.videoUrl} />}</div>
                {isPhotoPost && topicBadges(selected)}
                {actions(selected)}<div className="comments-heading" ref={commentsRef}><h3>评论</h3><span>{selected.comments}</span><span className="comment-sort">热门评论</span></div>
                {comments.map(comment => <CommentThread key={`${selected.id}:${comment.id}`} comment={comment} highlightId={detailLocate.current?.commentId ?? detailLocate.current?.rootCommentId} onReply={c => { setReplyTarget(c); focusReplyBox(); }} onProfile={c => showPersonProfile(c.userId, c.author, c.avatarUrl, c.level)} onLogin={() => setModal('user')} onImage={openCommentImage} onLike={likeComment} popping={pop?.kind === 'comment' && pop.id === comment.id} />)}
                {!detailLoading && !detailError && !comments.length && <p className="loading-state">还没有评论</p>}
                {detailError && comments.length > 0 && <ErrorNotice error={detailError} retry={() => void requestDetail(selected.id, failedDetailPage.current)} login={() => setModal('user')} />}
                {moreComments && !detailError && <div className="feed-end comments-end" ref={commentsEndRef} role="status">{detailLoading ? '正在加载更多评论…' : '继续下滑加载更多评论'}</div>}
                <form className={`reply-form${composerDocked ? ' is-docked' : ''}`} ref={replyFormRef} onFocusCapture={() => { replyFocusedRef.current = true; setReplyFocused(true); }} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { replyFocusedRef.current = false; setReplyFocused(false); } }} onSubmit={event => { event.preventDefault(); void submitComment(); }}>
                  {replyTarget && <div className="reply-target">回复 @{replyTarget.author}<button type="button" onClick={() => { setReplyTarget(null); releaseReplyFocus(); }}><X size={12} /></button></div>}
                  <textarea ref={replyRef} onSelect={e => { replySelection.current = {start:e.currentTarget.selectionStart,end:e.currentTarget.selectionEnd}; }} id="reply-input" aria-label="评论内容" placeholder={account ? '说说你的想法…' : '扫码登录后参与讨论'} maxLength={5000} value={reply} onChange={e => setReply(e.target.value)} />
                  <div className="reply-toolbar"><button type="button" className="emoji-toggle" aria-label="选择表情" aria-expanded={emojiPicker} onClick={() => setEmojiPicker(!emojiPicker)}><Smile size={18} /></button><span>{account ? '评论将发送到小黑盒' : '登录后才能评论'}</span><button className="primary-button" disabled={!reply.trim() || sending || !!detailError || detailLoading} type="submit">{sending ? '发送中…' : '评论'}</button>{composerDocked && <button type="button" className="composer-collapse" aria-label="收起评论框" title="收起评论框（Esc）" onClick={collapseComposer}><ChevronDown size={16} /></button>}</div>
                  {emojiPicker && <EmojiPicker onSelect={token => { const {start,end} = replySelection.current; const from = Math.min(start,reply.length), to = Math.min(end,reply.length); const next=reply.slice(0,from)+token+reply.slice(to); if (next.length > 5000) { notify('评论最多输入 5000 个字符'); return; } setReply(next); const caret=from+token.length; replySelection.current={start:caret,end:caret}; requestAnimationFrame(()=>{ replyRef.current?.focus(); replyRef.current?.setSelectionRange(caret,caret); }); }} />}
                </form>
              </div> : useCloudHistory ? null : <>
                {page !== '首页' && <div className="feed-heading"><h2>{page}<span>{visiblePosts.length}</span><em className={`sync-pill ${account ? 'is-cloud' : ''}`}>{account ? '云端同步' : '本地记录'}</em></h2>{page === '我的收藏' && account ? <button type="button" className="icon-button" title="刷新收藏" aria-label="刷新收藏" disabled={feed.loading} onClick={feed.reload}><RefreshCw size={15} className={feed.loading ? 'is-spinning' : ''} /></button> : !account && <button type="button" className="text-button sync-login-btn" onClick={() => setModal('user')}>扫码登录同步云端</button>}</div>}
                {page === '首页' && <nav className="community-ribbon" aria-label="社区分区">{homeCommunities.map(c => <button key={c.id} className={activeCommunity === c.id ? 'active' : ''} onClick={() => { setActiveCommunity(activeCommunity === c.id ? null : c.id); }}><CommunityIcon community={c} /><span>{c.name}</span></button>)}<button className="home-community-manage" aria-label="调整首页社区" title="编辑首页分区" onClick={() => { setSettingsTab('首页社区'); setModal('settings'); }}><PencilLine size={15} /></button></nav>}
                {activeCommunity && <div className="active-community"><span>正在浏览：<strong>{communities.find(c => c.id === activeCommunity)?.name}</strong></span><button onClick={() => setActiveCommunity(null)}><X size={13} />返回全部</button></div>}
                {search && <div className="search-summary">“{search}” 的搜索结果 <span>{visiblePosts.length} 篇</span></div>}
                {feed.loading && !posts.length && <><span className="sr-only" role="status">正在读取小黑盒社区…</span>{feedSkeleton && <FeedSkeleton />}</>}
                {feed.error && !posts.length && <ErrorNotice error={feed.error} retry={feed.reload} login={() => setModal('user')} />}
                <div className="post-list">{visiblePosts.map(post => <article className="post-card" key={post.id} data-post-id={post.id} onClick={event => { if (!(event.target as Element).closest('button, a, input, textarea, select, [role="button"]')) openPost(post); }}><button className="post-content" onClick={() => openPost(post)}><h2><RichText text={post.title} /></h2><p><RichText text={post.excerpt} /></p></button>{post.images.length > 0 && <div className={`post-images ${post.images.length === 1 ? 'single-image' : ''}`}>{post.images.slice(0, 3).map((src, index) => <button key={src} onClick={event => openImage(post, index, event.currentTarget.querySelector('img'))} aria-label={`查看 ${post.title} 的图片 ${index + 1}`}><FadeImage src={src} alt={`${post.title} 配图 ${index + 1}`} loading="lazy" referrerPolicy="no-referrer" />{hasLivePhoto(src, post.livePhotos) && <LiveBadge />}<span><Maximize2 size={14} /></span>{index === 2 && post.images.length > 3 && <span className="image-count">共{post.images.length}张</span>}</button>)}</div>}<div className="post-footer"><button className="author-line post-author" aria-label={`查看 ${post.author} 的资料`} onClick={() => void showProfile(post)}><Avatar post={post} /><div><strong><span className="author-name">{post.author}</span><Badges post={post} /></strong><small>{postTime(post)}{post.kind && <><span className="meta-dot">·</span>{post.kind}</>}</small></div></button><div className="post-footer-right">{topicBadges(post)}{actions(post)}</div></div></article>)}</div>
                {!feed.loading && !feed.error && !feed.hasMore && !visiblePosts.length && <div className="empty-state"><Search size={30} strokeWidth={1.3} /><h3>{page === '我的收藏' ? '把喜欢的帖子留在这里' : page === '浏览记录' ? '还没有浏览记录' : '没有符合条件的帖子'}</h3><p>{page === '我的收藏' ? (account ? '你在小黑盒收藏的帖子会同步显示在这里。' : '点击帖子下方的收藏，下次随时回来看看；登录后可同步云端收藏。') : page === '浏览记录' ? '打开一篇帖子后，会在这里留下记录；登录后可同步云端浏览历史。' : '换个搜索词，或在设置中检查社区与关键词屏蔽。'}</p><button className="secondary-button" onClick={() => page === '首页' ? (setSearch(''), setActiveCommunity(null)) : goPage('首页')}>{page === '首页' ? '返回推荐' : '去首页看看'}</button></div>}
                {feed.error && posts.length > 0 && <ErrorNotice error={feed.error} retry={() => void feed.loadMore()} login={() => setModal('user')} />}
                {(page === '首页' || (page === '我的收藏' && !!account)) && feed.hasMore && !feed.error && <div className="feed-end" ref={feedEndRef} role="status">{feed.loading ? '正在加载更多…' : '继续下滑加载更多'}</div>}{visiblePosts.length > 0 && !feed.hasMore && <div className="feed-end"><span />暂时看到这里<span /></div>}
              </>}
              {useCloudHistory && (
                <div hidden={!!selected}>
                  <CloudHistory
                    search={search}
                    scrollRootRef={contentRef}
                    paused={!!selected || !!modal || !!image || !!profile || closed || minimized}
                    refreshToken={onlineRefresh}
                    onOpenPost={openPostFromMessage}
                    onLogin={() => setModal('user')}
                    onAuthExpired={() => setAccount(null)}
                  />
                </div>
              )}
            </section>
            {showSidebar && page !== '消息' && <aside className="sidebar"><section className="community-panel"><div className="sidebar-heading"><h3>我的社区</h3><button onClick={openFilter} aria-label="管理屏蔽社区"><SlidersHorizontal size={15} /></button></div><div className="community-list">{communities.slice(0, 6).map(c => <button className={`${activeCommunity === c.id ? 'active' : ''} ${filter.mode === 'exclude' && filter.excluded.includes(c.id) ? 'community-blocked' : ''}`} key={c.id} onClick={() => { setSelected(null); setPage('首页'); setActiveCommunity(activeCommunity === c.id ? null : c.id); }}><CommunityIcon community={c} /><span>{c.name}<small>{filter.mode === 'exclude' && filter.excluded.includes(c.id) ? '已屏蔽' : c.members}</small></span><ChevronRight size={13} /></button>)}</div><button className="all-communities" onClick={openFilter}>屏蔽社区<ChevronRight size={13} /></button></section><div className="sidebar-footer"><span>第三方社区客户端</span><button onClick={() => { setSettingsTab('关于'); setModal('settings'); }}>关于</button></div></aside>}
          </main>}
        </div>
        {page === '首页' && !selected && <button className="refresh-control" aria-label="刷新推荐内容" title="刷新推荐内容" disabled={feed.loading} onClick={refreshRecommendations}><RefreshCw size={19} className={feed.loading ? 'is-spinning' : ''} /></button>}
        {selected && <div className="detail-navigation">
          <button aria-label="回到顶部" title="回到顶部" onClick={() => scrollDetail(false)}><ArrowUpToLine size={19} /></button>
          <button aria-label="跳到评论区" title="跳到评论区" onClick={() => scrollDetail(true)}><MessageCircle size={19} /></button>
        </div>}
        <button className="zoom-control" aria-label="调整窗口缩放" title="调整窗口缩放" onClick={() => { setSettingsTab('外观'); setModal('settings'); }}>{prefs.zoom}%<ChevronsUpDown size={11} /></button>


        {(modal === 'settings' || settingsPresence.mounted) && <Modal wide title="设置" closing={settingsPresence.closing} onClose={() => setModal(null)}><div className="settings-layout"><nav className="settings-nav">{[{ name: '外观', icon: Sun }, { name: '首页社区', icon: Home }, { name: '屏蔽社区', icon: SlidersHorizontal }, { name: '关键词屏蔽', icon: TextSearch }, { name: '退出方式', icon: PanelTop }, { name: '快捷键', icon: ChevronsUpDown }, { name: '关于', icon: CircleHelp }].map(item => <button className={settingsTab === item.name ? 'active' : ''} key={item.name} onClick={() => setSettingsTab(item.name)}><item.icon size={15} />{item.name}</button>)}</nav><div className="settings-content"><div className="settings-pane" key={settingsTab}>{settingsTab === '外观' && <><h3>主题</h3><div className="theme-options">{([{ value: 'light', text: '浅色', icon: Sun }, { value: 'dark', text: '深色', icon: Moon }, { value: 'system', text: '跟随系统', icon: PanelTop }] as const).map(item => <button key={item.value} className={prefs.theme === item.value ? 'active' : ''} onClick={() => changeTheme(item.value)}><item.icon size={18} />{item.text}</button>)}</div><h3 className="setting-section-title">窗口缩放 <span>{zoomDraft}%</span></h3><p className="setting-description">调整窗口和界面比例，适合不同大小的屏幕。</p><input aria-label="窗口缩放" className="scale-slider" type="range" min="50" max="300" step="5" value={zoomDraft} onChange={e => changeZoomDraft(Number(e.target.value))} /><div className="scale-presets">{[50, 75, 100, 125, 150, 200, 300].map(value => <button key={value} className={zoomDraft === value ? 'active' : ''} onClick={() => patchPrefs({ zoom: value })}>{value}%</button>)}</div><div className="window-width-setting"><h3 className="setting-section-title">窗口宽度 <span>{widthDraft}px</span></h3><p className="setting-description">独立调整横向空间，宽度随窗口缩放变化。恢复默认后使用项目预设宽度。</p><input aria-label="窗口宽度" className="scale-slider" type="range" min="600" max="1600" step="20" value={widthDraft} onChange={e => changeWidthDraft(Number(e.target.value))} /><div className="scale-presets">{[720, 800, 960, 1280, 1600].map(value => <button key={value} className={widthDraft === value ? 'active' : ''} onClick={() => patchPrefs({ windowWidth: value })}>{value}px</button>)}<button onClick={() => patchPrefs({ windowWidth: defaultPreferences.windowWidth })}>恢复默认宽度</button></div></div><h3 className="setting-section-title">窗口高度 <span>{heightDraft}px</span></h3><p className="setting-description">调整窗口纵向空间。高度随窗口缩放变化，超出屏幕时自动适配。</p><input aria-label="窗口高度" className="scale-slider" type="range" min="480" max="1200" step="20" value={heightDraft} onChange={e => changeHeightDraft(Number(e.target.value))} /><div className="scale-presets">{[600, 760, 900, 1020, 1080, 1200].map(value => <button key={value} className={heightDraft === value ? 'active' : ''} onClick={() => patchPrefs({ windowHeight: value })}>{value}px{value === defaultPreferences.windowHeight ? '（默认）' : ''}</button>)}</div><div className="setting-row"><div><strong>显示右侧栏</strong><small>显示我的社区列表</small></div><button className={`switch ${showSidebar ? 'on' : ''}`} role="switch" aria-label="显示右侧栏" aria-checked={showSidebar} onClick={() => patchPrefs({ showSidebar: !showSidebar })}><span /></button></div><div className="setting-row"><div><strong>动画效果</strong><small>页面转场、加载与菜单使用轻量动效</small></div><button className={`switch ${prefs.animations ? 'on' : ''}`} role="switch" aria-label="动画效果" aria-checked={prefs.animations} onClick={() => patchPrefs({ animations: !prefs.animations })}><span /></button></div></>}{settingsTab === '关键词屏蔽' && <BlockedKeywordsEditor keywords={blockedKeywords} onChange={setBlockedKeywords} />}{settingsTab === '屏蔽社区' && <><BlockedCommunitiesEditor excluded={filter.excluded} catalog={communities} onChange={excluded => setFilter({ mode: 'exclude', included: [], excluded, unknown: true })} />{communitiesError && <ErrorNotice error={communitiesError} retry={() => setOnlineRefresh(n => n + 1)} />}</>}{settingsTab === '首页社区' && <><HomeCommunitiesEditor value={fixedHomeCommunities} catalog={communities} onChange={setHomeCommunities} onReset={() => setHomeCommunities(defaultHomeCommunities)} />{communitiesError && <ErrorNotice error={communitiesError} retry={() => setOnlineRefresh(n => n + 1)} />}</>}{settingsTab === '退出方式' && <><h3>点击关闭按钮时</h3><label className="radio-option"><input type="radio" name="exit" checked={prefs.exit === 'close'} onChange={() => patchPrefs({ exit: 'close' })} /><div><strong>退出应用</strong><small>关闭社区窗口</small></div></label><label className="radio-option"><input type="radio" name="exit" checked={prefs.exit === 'tray'} onChange={() => patchPrefs({ exit: 'tray' })} /><div><strong>收起到系统托盘</strong><small>保留窗口状态，随时继续浏览</small></div></label><p className="setting-description">桌面端可收起到系统托盘，从托盘菜单重新打开。</p></>}{settingsTab === '快捷键' && <><div className="setting-row"><div><strong>启用快捷键</strong><small>输入评论或编辑内容时自动停用</small></div><button className={`switch ${prefs.shortcuts ? 'on' : ''}`} role="switch" aria-label="启用快捷键" aria-checked={prefs.shortcuts} onClick={() => patchPrefs({ shortcuts: !prefs.shortcuts })}><span /></button></div><ShortcutsEditor bindings={keybindings} enabled={prefs.shortcuts} onChange={keybindings => patchPrefs({ keybindings })} /></>}{settingsTab === '关于' && <AboutPanel dataDirectory={dataDirectory} notify={notify} />}</div></div></div><div className="settings-bottom">{storageError || homeCommunitiesError || filterStorageError || keywordsStorageError ? '设置保存失败，请重试' : '设置自动保存'}<button className="primary-button" onClick={() => setModal(null)}>完成</button></div></Modal>}

        {(modal === 'user' || userPresence.mounted) && <Modal title="你的社区账号" closing={userPresence.closing} onClose={() => setModal(null)}><LoginPanel account={account} onAccount={loginChanged} notify={notify} /></Modal>}
        {profileData && <Modal title="盒友主页" wide closing={profilePresence.closing} onClose={() => setProfile(null)}><UserHome key={profileData.id} initial={profileData} onOpenPost={post => { setProfile(null); openPost(post); postOriginProfile.current = profileData; }} onLogin={() => { setProfile(null); setModal('user'); }} /></Modal>}

        {imageData && <Modal title={imageData.heading} wide variant="image" closing={imagePresence.closing} morphing={imageMorphing} onClose={closeImage}><ImageGallery images={imageData.images} livePhotos={imageData.livePhotos} liveLoading={!!imageData.liveLoading} suspended={imagePresence.closing} index={imageData.index} title={imageData.title} label={imageData.source === 'comment' ? '评论图片' : '帖子图片'} onChange={changeViewedImage} expanded /></Modal>}
        {notice && <div className={`toast ${noticeClosing ? 'is-closing' : ''}`} role="status"><Check size={15} />{notice}</div>}
      </div>
    </div>}
  </div>;
}
