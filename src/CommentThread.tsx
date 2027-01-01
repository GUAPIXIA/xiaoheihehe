import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Pin, RefreshCw, ThumbsUp } from 'lucide-react';
import { api, errorOf, type ApiError } from './api';
import type { Comment } from './data';
import { Badges, ErrorNotice, postTime } from './Online';
import { RichText } from './Emoji';
import { FadeImage } from './FadeImage';
import { hasLivePhoto, LiveBadge } from './livePhoto';

interface ReplyPage { comments: Comment[]; hasMore: boolean; lastval: string }
// Upstream may include empty/unsafe entries; only active http(s) or same-origin "/path" images are rendered.
export function commentImages(comment: Comment): string[] {
  const images: string[] = [];
  for (const raw of comment.images ?? []) {
    if (typeof raw !== 'string') continue;
    const src = raw.trim();
    if (!/^https?:\/\//i.test(src) && !/^\/(?!\/)/.test(src)) continue;
    if (images.includes(src)) continue;
    images.push(src);
  }
  return images;
}
function CommentImage({ src, alt, label, live, onOpen }: { src: string; alt: string; label: string; live?: boolean; onOpen: (source: HTMLElement | null) => void }) {
  const [failed, setFailed] = useState(false);
  return <button type="button" className={`comment-image${failed ? ' is-error' : ''}`} aria-label={label} title={label} onClick={event => onOpen(event.currentTarget.querySelector('img'))}>
    <FadeImage src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    {live && !failed && <LiveBadge />}
    {failed && <span className="comment-image-error" aria-hidden="true"><RefreshCw size={12} />加载失败</span>}
  </button>;
}
function CommentImages({ comment, onImage }: { comment: Comment; onImage: (c: Comment, index: number, source: HTMLElement | null) => void }) {
  const images = commentImages(comment);
  if (!images.length) return null;
  return <div className={`comment-images${images.length === 1 ? ' comment-images-single' : ''}`}>
    {images.map((src, index) => <CommentImage key={src} src={src} alt={`${comment.author} 的评论图片 ${index + 1}`} label={`查看 ${comment.author} 的评论图片 ${index + 1}`} live={hasLivePhoto(src, comment.livePhotos)} onOpen={source => onImage(comment, index, source)} />)}
  </div>;
}
export function CommentThread({ comment, onReply, onProfile, onLogin, onImage, onLike, popping = false, highlightId }: { comment: Comment; onReply: (c: Comment) => void; onProfile: (c: Comment) => void; onLogin: () => void; onImage: (c: Comment, index: number, source: HTMLElement | null) => void; onLike: (c: Comment) => void; popping?: boolean; highlightId?: number }) {
  const [replies, setReplies] = useState(comment.replies ?? []);
  const [expanded, setExpanded] = useState(false);
  const [hasMore, setHasMore] = useState(!!comment.hasMoreReplies);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const cursor = useRef('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const preview = comment.replies ?? [];
    setReplies(preview); setExpanded(false); setHasMore(!!comment.hasMoreReplies); setError(null); setLoading(false);
    cursor.current = preview.length ? String(preview[preview.length - 1].id) : '';
    return () => { request.current?.abort(); request.current = null; };
    // Only reply payload changes reset the thread; a like updates other fields and must keep replies expanded.
  }, [comment.id, comment.replies, comment.hasMoreReplies]);
  const loadReplies = async () => {
    if (request.current) return;
    setExpanded(true);
    if (!hasMore) return;
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError(null);
    try {
      const result = await api<ReplyPage>('subComments', { root: comment.id, lastval: cursor.current }, controller.signal);
      if (controller.signal.aborted) return;
      if (result.hasMore && (!result.lastval || result.lastval === cursor.current)) throw { code: 'pagination', message: '回复分页未前进，请重试' };
      setReplies(previous => {
        const ids = new Set(previous.map(c => c.id));
        return [...previous, ...result.comments.filter(c => c.id !== comment.id && !ids.has(c.id) && !!ids.add(c.id))];
      });
      cursor.current = result.lastval; setHasMore(result.hasMore);
    } catch (e) { if (!controller.signal.aborted) setError(errorOf(e)); }
    finally { if (!controller.signal.aborted) { request.current = null; setLoading(false); } }
  };
  const author = (c: Comment, pinned = false) => <strong className="comment-author"><button className="comment-profile-link" onClick={() => onProfile(c)} aria-label={`查看 ${c.author} 的主页`}>{c.author}</button>{c.isAuthor && <span className="comment-author-tag">作者</span>}<Badges post={c} />{pinned && <span className="comment-pin" title="置顶评论"><Pin size={9} strokeWidth={2.2} aria-hidden="true" /><span>置顶</span></span>}</strong>;
  return <div className={`comment ${comment.pinned ? 'pinned-comment' : ''} ${highlightId && comment.id === highlightId ? 'comment-highlighted' : ''}`}>
    <button className="avatar small-avatar" aria-label={`查看 ${comment.author} 的主页头像`} onClick={() => onProfile(comment)}>{comment.avatarUrl ? <img src={comment.avatarUrl} alt="" referrerPolicy="no-referrer" /> : comment.avatar}</button>
    <div className="comment-content">{author(comment, comment.pinned)}<p><RichText text={comment.text} /></p><CommentImages comment={comment} onImage={onImage} /><small>{postTime(comment)}{comment.ipLocation?.trim() && <><span className="meta-dot">·</span><span className="ip-location">{comment.ipLocation}</span></>}<button onClick={() => onReply(comment)}>回复</button></small>
      {(replies.length > 0 || comment.replyCount > 0 || hasMore) && <div className="comment-replies">
        {(expanded ? replies : replies.slice(0, 2)).map(c => <div className={`sub-comment ${highlightId && c.id === highlightId ? 'comment-highlighted' : ''}`} key={c.id}>
          {author(c)}{c.replyTo && <span className="reply-to"> 回复 {c.replyTo}</span>}<p><RichText text={c.text} /></p><CommentImages comment={c} onImage={onImage} />
          <small>{postTime(c)}{c.ipLocation?.trim() && <><span className="meta-dot">·</span><span className="ip-location">{c.ipLocation}</span></>}<button onClick={() => onReply(c)}>回复</button></small>
        </div>)}
        {error && <ErrorNotice error={error} retry={() => void loadReplies()} login={onLogin} />}
        <div className="reply-navigation">
          {!expanded && (hasMore || replies.length > 2) && <button onClick={() => void loadReplies()} aria-expanded={false}>全部 {comment.replyCount || replies.length} 条回复<ChevronDown size={13} /></button>}
          {expanded && hasMore && !error && <button disabled={loading} onClick={() => void loadReplies()}>{loading ? '正在加载回复…' : '加载更多回复'}<ChevronDown size={13} /></button>}
          {expanded && <button onClick={() => setExpanded(false)} aria-expanded={true}>收起回复<ChevronUp size={13} /></button>}
        </div>
      </div>}
    </div><button type="button" className={`comment-like${comment.supported ? ' is-supported' : ''}`} aria-pressed={!!comment.supported} aria-label={`${comment.supported ? '取消点赞' : '点赞'} ${comment.author} 的评论`} title={`${comment.supported ? '取消点赞' : '点赞'} ${comment.author} 的评论`} onClick={() => onLike(comment)}><ThumbsUp size={12} className={popping ? 'is-popping' : ''} /><span key={comment.likes} className="count">{comment.likes}</span></button>
  </div>;
}
