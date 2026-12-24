import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { FadeImage } from './FadeImage';
import { isLivePhotoHint, LiveIcon, liveUrlOf } from './livePhoto';

type LiveState = 'idle' | 'loading' | 'playing' | 'error';

function useLivePlayback(liveUrl: string, suspended = false, autoPlay = false) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const autoPlayedUrl = useRef('');
  const [liveState, setLiveState] = useState<LiveState>('idle');
  const [muted, setMuted] = useState(false);

  const stop = useCallback(() => {
    const video = videoRef.current;
    if (video) {
      video.pause();
      try { video.currentTime = 0; } catch { /* ignore unseekable stream */ }
    }
    setLiveState('idle');
  }, []);

  const start = useCallback((retrying = false) => {
    const video = videoRef.current;
    if (!liveUrl || !video) return;
    setLiveState('loading');
    if (retrying) video.load();
    try { video.currentTime = 0; } catch { /* ignore before metadata */ }
    video.muted = muted;
    void video.play().catch(error => {
      if (error?.name === 'NotAllowedError' && !video.muted) {
        video.muted = true;
        setMuted(true);
        void video.play().catch(() => setLiveState('error'));
      } else if (error?.name !== 'AbortError') {
        setLiveState('error');
      }
    });
  }, [liveUrl, muted]);

  useEffect(() => {
    if (suspended || !liveUrl) {
      stop();
      return;
    }
    if (autoPlay && autoPlayedUrl.current !== liveUrl) {
      autoPlayedUrl.current = liveUrl;
      start(false);
    }
  }, [liveUrl, suspended, autoPlay, stop, start]);

  useEffect(() => () => {
    videoRef.current?.pause();
    autoPlayedUrl.current = '';
  }, []);

  const toggle = useCallback(() => {
    if (!liveUrl) return;
    if (liveState === 'playing' || liveState === 'loading') {
      stop();
      return;
    }
    start(liveState === 'error');
  }, [liveUrl, liveState, stop, start]);

  const toggleMute = useCallback(() => {
    setMuted(previous => {
      const next = !previous;
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
  }, []);

  const onPlaying = useCallback(() => {
    const video = videoRef.current;
    if (video && video.videoWidth === 0) {
      video.pause();
      setLiveState('error');
      return;
    }
    setLiveState('playing');
  }, []);

  const onEnded = useCallback(() => {
    setLiveState('idle');
  }, []);

  const onError = useCallback(() => {
    setLiveState(previous => (previous === 'idle' ? 'idle' : 'error'));
  }, []);

  return { videoRef, liveState, muted, toggle, toggleMute, stop, onPlaying, onEnded, onError };
}

function LivePillControls({ liveUrl, liveHint, liveLoading, liveState, muted, onToggle, onToggleMute, variant = 'overlay' }: {
  liveUrl: string; liveHint: boolean; liveLoading: boolean; liveState: LiveState; muted: boolean;
  onToggle: () => void; onToggleMute: () => void; variant?: 'overlay' | 'footer';
}) {
  if (!liveUrl && !liveHint) return null;
  const active = liveState === 'playing' || liveState === 'loading';
  const disabled = !liveUrl;
  const label = !liveUrl
    ? (liveLoading ? '正在加载实况' : '实况')
    : liveState === 'loading'
      ? '缓冲中…'
      : liveState === 'playing'
        ? '实况'
        : liveState === 'error'
          ? '实况重试'
          : '实况';
  const aria = !liveUrl
    ? (liveLoading ? '正在读取实况视频' : '实况照片')
    : active
      ? '停止播放实况照片'
      : liveState === 'error'
        ? '实况播放失败，点击重试'
        : '播放实况照片';
  const title = !liveUrl
    ? (liveLoading ? '正在读取实况视频…' : '暂未获取到实况视频')
    : active
      ? '点击停止播放'
      : liveState === 'error'
        ? '当前设备可能不支持该实况视频编码，点击重试'
        : variant === 'footer'
          ? '播放实况照片（Space）'
          : '点击播放实况照片';

  return <div className={`live-controls live-controls-${variant}`} onClick={event => event.stopPropagation()}>
    <button type="button" className={`live-pill${active ? ' is-playing' : ''}${liveState === 'error' ? ' is-error' : ''}`}
      disabled={disabled} aria-label={aria} aria-pressed={active} title={title} onClick={onToggle}>
      <LiveIcon size={13} playing={active} /><span>{label}</span>
    </button>
    {active && <button type="button" className="live-mute-button"
      aria-label={muted ? '取消静音' : '静音'} aria-pressed={muted} title={muted ? '取消静音' : '静音'} onClick={onToggleMute}>
      {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
    </button>}
  </div>;
}

function ExpandedImage({ src, alt, liveUrl, liveHint, liveLoading, suspended, onPrevious, onNext, navigation }: {
  src: string; alt: string; liveUrl: string; liveHint: boolean; liveLoading: boolean; suspended: boolean;
  onPrevious?: () => void; onNext?: () => void; navigation: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ imageX: number; imageY: number; viewportX: number; viewportY: number } | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; screenScale: number } | null>(null);
  const suppressDoubleClickUntil = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<'fit' | 'actual' | 'custom'>('fit');
  const [zoom, setZoom] = useState(1);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setBounds({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  const widthScale = size.width ? Math.min(1, Math.max(1, bounds.width - 32) / size.width) : 1;
  const fitScale = size.height ? Math.min(widthScale, Math.max(1, bounds.height - 32) / size.height) : 1;
  const scale = mode === 'fit' ? fitScale : mode === 'actual' ? 1 : zoom;
  const ready = state === 'ready' && bounds.width > 0;
  const live = useLivePlayback(liveUrl, suspended, ready);
  const selectMode = (next: typeof mode) => {
    anchor.current = null;
    setMode(next);
    if (viewport.current) {
      viewport.current.scrollTop = 0;
      viewport.current.scrollLeft = Math.max(0, (viewport.current.scrollWidth - viewport.current.clientWidth) / 2);
    }
  };

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const previous = anchor.current;
    const image = element.querySelector('img');
    if (previous && image) {
      const rect = element.getBoundingClientRect();
      const imageRect = image.getBoundingClientRect();
      const screenScale = rect.width / element.offsetWidth;
      element.scrollLeft += (imageRect.left - rect.left) / screenScale + previous.imageX * scale - previous.viewportX;
      element.scrollTop += (imageRect.top - rect.top) / screenScale + previous.imageY * scale - previous.viewportY;
      anchor.current = null;
    } else {
      element.scrollTop = 0;
      element.scrollLeft = Math.max(0, (element.scrollWidth - element.clientWidth) / 2);
    }
  }, [scale, mode]);

  const changeZoom = (factor: number, point?: { x: number; y: number }) => {
    const element = viewport.current;
    const image = element?.querySelector('img');
    if (!element || !image || !ready) return;
    const next = Math.max(Math.min(0.1, fitScale), Math.min(4, scale * factor));
    if (next === scale) return;
    const rect = element.getBoundingClientRect();
    const imageRect = image.getBoundingClientRect();
    const screenScale = rect.width / element.offsetWidth;
    const x = point?.x ?? rect.left + element.clientWidth * screenScale / 2;
    const y = point?.y ?? rect.top + element.clientHeight * screenScale / 2;
    anchor.current = {
      imageX: (x - imageRect.left) / imageRect.width * size.width,
      imageY: (y - imageRect.top) / imageRect.height * size.height,
      viewportX: (x - rect.left) / screenScale,
      viewportY: (y - rect.top) / screenScale,
    };
    setZoom(next);
    setMode('custom');
  };

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!ready) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      changeZoom(Math.exp(-Math.max(-100, Math.min(100, delta)) * 0.002), { x: event.clientX, y: event.clientY });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !ready) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      if (event.key === '+' || event.key === '=') { event.preventDefault(); changeZoom(1.25); }
      if (event.key === '-') { event.preventDefault(); changeZoom(0.8); }
      if (event.key === '0') { event.preventDefault(); selectMode('fit'); }
      if (event.code === 'Space' && liveUrl && !target?.closest('button')) { event.preventDefault(); live.toggle(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const frameStyle = { width: size.width * scale || undefined, height: size.height * scale || undefined };

  return <div className="expanded-image">
    <div className={`gallery-stage${dragging ? ' is-dragging' : ''}`}>
      <div className={`gallery-viewport${ready ? ' gallery-pannable' : ''}${dragging ? ' gallery-dragging' : ''}`} ref={viewport} tabIndex={0} role="region" aria-label="图片阅读区域，滚轮缩放，拖拽移动" aria-busy={state === 'loading'}
        onPointerDown={event => {
          if (!ready || event.button !== 0 || !event.isPrimary || !(event.target as HTMLElement).closest('.gallery-image-surface')) return;
          const element = event.currentTarget;
          suppressDoubleClickUntil.current = 0;
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop, screenScale: element.getBoundingClientRect().width / element.offsetWidth };
          element.setPointerCapture(event.pointerId);
          element.focus({ preventScroll: true });
          setDragging(true);
        }}
        onPointerMove={event => {
          const current = drag.current;
          if (!current || current.id !== event.pointerId) return;
          const dx = (event.clientX - current.x) / current.screenScale;
          const dy = (event.clientY - current.y) / current.screenScale;
          if (Math.hypot(dx, dy) > 4) suppressDoubleClickUntil.current = performance.now() + 300;
          event.currentTarget.scrollLeft = current.left - dx;
          event.currentTarget.scrollTop = current.top - dy;
        }}
        onPointerUp={event => {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          setDragging(false);
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => { drag.current = null; setDragging(false); }}
        onLostPointerCapture={() => { drag.current = null; setDragging(false); }}
        onDoubleClick={event => {
          if (ready && !(event.target as HTMLElement).closest('button') && performance.now() >= suppressDoubleClickUntil.current) selectMode(mode === 'actual' ? 'fit' : 'actual');
        }}>
        {state !== 'error' && <div className="gallery-image-surface" style={{ width: Math.max(bounds.width, size.width * scale + 32), height: Math.max(bounds.height, size.height * scale + 32) }}>
          <div className="gallery-media-frame" style={frameStyle}>
            <FadeImage key={attempt} src={src} alt={alt} referrerPolicy="no-referrer" draggable={false}
              style={{ width: size.width * scale || undefined, height: size.height * scale || undefined, visibility: ready ? 'visible' : 'hidden' }}
              onLoad={event => { setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); setState('ready'); }}
              onError={() => setState('error')} />
            {liveUrl && <video ref={live.videoRef} className={`live-video${live.liveState === 'playing' ? ' is-playing' : ''}`}
              src={liveUrl} preload="none" playsInline muted={live.muted}
              onPlaying={live.onPlaying} onEnded={live.onEnded} onError={live.onError} />}
          </div>
        </div>}
        {state === 'loading' && <span className="gallery-loading" role="status">正在加载图片…</span>}
        {state === 'error' && <div className="gallery-error" role="alert"><span>图片加载失败</span><button onClick={() => { setState('loading'); setAttempt(value => value + 1); }}><RefreshCw size={14} />重试</button></div>}
      </div>
      {onPrevious && <button type="button" className="gallery-edge-arrow gallery-edge-previous" aria-label="上一张" title="上一张图片（←）" onClick={onPrevious}><span><ChevronLeft size={22} /></span></button>}
      {onNext && <button type="button" className="gallery-edge-arrow gallery-edge-next" aria-label="下一张" title="下一张图片（→）" onClick={onNext}><span><ChevronRight size={22} /></span></button>}
    </div>
    <div className="gallery-view-footer">
      <div className="gallery-live-slot">
        <LivePillControls liveUrl={liveUrl} liveHint={liveHint} liveLoading={liveLoading} liveState={live.liveState} muted={live.muted} onToggle={live.toggle} onToggleMute={live.toggleMute} variant="footer" />
      </div>
      <div className="gallery-navigation">{navigation}</div>
      <div className="gallery-zoom-controls" role="group" aria-label="图片缩放">
        <button aria-label="缩小图片" title="缩小（−）" disabled={!ready || scale <= Math.min(0.1, fitScale)} onClick={() => changeZoom(0.8)}><ZoomOut size={16} /></button>
        <span aria-live="polite">{ready ? `${Math.round(scale * 100)}%` : '—'}</span>
        <button aria-label="放大图片" title="放大（+）" disabled={!ready || scale >= 4} onClick={() => changeZoom(1.25)}><ZoomIn size={16} /></button>
      </div>
    </div>
  </div>;
}

function GalleryImage({ src, alt, liveUrl, liveHint, liveLoading, suspended, onOpen }: {
  src: string; alt: string; liveUrl: string; liveHint: boolean; liveLoading: boolean; suspended: boolean; onOpen?: (source: HTMLElement | null) => void;
}) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const live = useLivePlayback(liveUrl, suspended);
  const media = <>
    <FadeImage key={attempt} src={src} alt={alt} referrerPolicy="no-referrer" draggable={false} onLoad={() => setState('ready')} onError={() => setState('error')} />
    {liveUrl && <video ref={live.videoRef} className={`live-video${live.liveState === 'playing' ? ' is-playing' : ''}`}
      src={liveUrl} preload="none" playsInline muted={live.muted}
      onPlaying={live.onPlaying} onEnded={live.onEnded} onError={live.onError} />}
  </>;
  return <>
    {state !== 'error' && (onOpen ? <button className="gallery-image" aria-label={`查看大图：${alt}`} onClick={event => { live.stop(); onOpen(event.currentTarget.querySelector('img')); }}>{media}</button> : <div className="gallery-image">{media}</div>)}
    {state !== 'error' && <LivePillControls liveUrl={liveUrl} liveHint={liveHint} liveLoading={liveLoading} liveState={live.liveState} muted={live.muted} onToggle={live.toggle} onToggleMute={live.toggleMute} variant="overlay" />}
    {state === 'loading' && <span className="gallery-loading" role="status">正在加载图片…</span>}
    {state === 'error' && <div className="gallery-error" role="alert"><span>图片加载失败</span><button onClick={() => { setState('loading'); setAttempt(value => value + 1); }}><RefreshCw size={14} />重试</button></div>}
  </>;
}

export function DetailBodyImage({ src, alt, label, liveUrl, liveHint, liveLoading, suspended, onOpen }: {
  src: string; alt: string; label: string; liveUrl: string; liveHint: boolean; liveLoading: boolean; suspended: boolean; onOpen: (source: HTMLElement | null) => void;
}) {
  const live = useLivePlayback(liveUrl, suspended);
  if (!liveUrl && !liveHint) {
    return <button className="detail-image" aria-label={label} onClick={event => onOpen(event.currentTarget.querySelector('img'))}>
      <FadeImage src={src} alt={alt} referrerPolicy="no-referrer" />
    </button>;
  }
  return <div className="detail-image-live">
    <button className="detail-image" aria-label={label} onClick={event => { live.stop(); onOpen(event.currentTarget.querySelector('img')); }}>
      <FadeImage src={src} alt={alt} referrerPolicy="no-referrer" />
      {liveUrl && <video ref={live.videoRef} className={`live-video${live.liveState === 'playing' ? ' is-playing' : ''}`}
        src={liveUrl} preload="none" playsInline muted={live.muted}
        onPlaying={live.onPlaying} onEnded={live.onEnded} onError={live.onError} />}
    </button>
    <LivePillControls liveUrl={liveUrl} liveHint={liveHint} liveLoading={liveLoading} liveState={live.liveState} muted={live.muted} onToggle={live.toggle} onToggleMute={live.toggleMute} variant="overlay" />
  </div>;
}

export function ImageGallery({ images, livePhotos, liveLoading = false, suspended = false, index, title, label = '帖子图片', onChange, onOpen, expanded = false }: {
  images: string[]; livePhotos?: Record<string, string>; liveLoading?: boolean; suspended?: boolean;
  index: number; title: string; label?: string; onChange: (index: number) => void; onOpen?: (source: HTMLElement | null) => void; expanded?: boolean;
}) {
  const current = Math.max(0, Math.min(index, images.length - 1));
  const [switching, setSwitching] = useState(false);
  const previous = useRef(current);
  useLayoutEffect(() => {
    if (previous.current === current) return;
    previous.current = current;
    setSwitching(true);
    const timer = setTimeout(() => setSwitching(false), 160);
    return () => clearTimeout(timer);
  }, [current]);
  if (!images.length) return null;
  const currentSrc = images[current];
  const liveUrl = liveUrlOf(currentSrc, livePhotos);
  const liveHint = !liveUrl && isLivePhotoHint(currentSrc);
  const navigation = <>
    {images.length > 1 && <button className="gallery-arrow gallery-previous" aria-label="上一张图片" title="上一张图片（←）" disabled={current === 0} onClick={() => onChange(current - 1)}><ChevronLeft size={22} /></button>}
    <span className="gallery-count" role="status" aria-live="polite" aria-atomic="true">{current + 1}/{images.length}</span>
    {images.length > 1 && <button className="gallery-arrow gallery-next" aria-label="下一张图片" title="下一张图片（→）" disabled={current === images.length - 1} onClick={() => onChange(current + 1)}><ChevronRight size={22} /></button>}
  </>;
  return <div className={`image-gallery ${expanded ? 'image-gallery-expanded' : ''} ${switching ? 'is-switching' : ''}`} role="region" aria-label={label}>
    {expanded
      ? <ExpandedImage key={`${current}:${currentSrc}`} src={currentSrc} alt={`${title} 图片 ${current + 1}`} liveUrl={liveUrl} liveHint={liveHint} liveLoading={liveLoading} suspended={suspended} onPrevious={current > 0 ? () => onChange(current - 1) : undefined} onNext={current < images.length - 1 ? () => onChange(current + 1) : undefined} navigation={navigation} />
      : <><GalleryImage key={currentSrc} src={currentSrc} alt={`${title} 图片 ${current + 1}`} liveUrl={liveUrl} liveHint={liveHint} liveLoading={liveLoading} suspended={suspended} onOpen={onOpen} />{navigation}</>}
  </div>;
}
