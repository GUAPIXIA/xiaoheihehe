export function safeLiveUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const url = raw.trim();
  if (/^https:\/\//i.test(url) || /^\/(?!\/)/.test(url)) return url;
  return '';
}

function stripQuery(src: string): string {
  const cut = src.indexOf('?');
  return cut === -1 ? src : src.slice(0, cut);
}

export function liveUrlOf(src: string, livePhotos?: Record<string, string>): string {
  if (!livePhotos) return '';
  const direct = safeLiveUrl(livePhotos[src]);
  if (direct) return direct;
  const base = stripQuery(src);
  for (const [cover, live] of Object.entries(livePhotos)) {
    if (stripQuery(cover) === base) {
      const safe = safeLiveUrl(live);
      if (safe) return safe;
    }
  }
  return '';
}

// Feed endpoints return cover URLs without `live_url`; Xiaoheihe hosts Live Photo covers under `/live/`.
export function isLivePhotoHint(src: string): boolean {
  try {
    const parsed = new URL(src);
    return parsed.protocol === 'https:' && /(?:^|\.)max-c\.com$/i.test(parsed.hostname) && parsed.pathname.startsWith('/live/');
  } catch {
    return false;
  }
}

export function hasLivePhoto(src: string, livePhotos?: Record<string, string>): boolean {
  return Boolean(liveUrlOf(src, livePhotos)) || isLivePhotoHint(src);
}

export function LiveIcon({ size = 13, playing = false }: { size?: number; playing?: boolean }) {
  return <svg className={`live-icon${playing ? ' is-playing' : ''}`} width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.25" strokeDasharray="1.8 1.6" />
    <circle cx="8" cy="8" r="4" stroke="currentColor" strokeWidth="1.25" />
    <circle cx="8" cy="8" r="1.5" fill="currentColor" />
  </svg>;
}

export function LiveBadge() {
  return <span className="live-badge" aria-hidden="true"><LiveIcon size={11} />实况</span>;
}
