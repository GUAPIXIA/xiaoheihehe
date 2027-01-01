import { invoke, isTauri } from '@tauri-apps/api/core';
import type { Community, Post, Comment } from './data';

export const desktop = isTauri();
export interface ApiError { code: string; message: string; officialUrl?: string }
export interface Account { id: string; name: string; avatarUrl: string; level?: number; bio?: string }
export interface Cursor { offset: number; topics: Record<string, number>; exhausted: number[]; rotation: number }
export interface FeedPage { posts: Post[]; cursor: Cursor; hasMore: boolean }
export interface Detail { post: Post | null; comments: Comment[]; page: number; hasMore: boolean; isCy: boolean }
export interface Qr { session: string; svg: string; expiresAt: number }
export interface QrStatus { state: 'waiting' | 'scanned' | 'expired' | 'error' | 'success'; message?: string; account?: Account }
export interface Bootstrap { account: Account | null; states: Record<string, unknown>; dataDirectory: string }
export interface UpdateInfo { currentVersion: string; version: string; available: boolean; notes: string; publishedAt: string; platform: string; downloadUrl: string; sha256: string; size: number }
export interface InteractiveTab { id: 'comment' | 'award' | 'follow' | 'at' | string; label: string }
export interface MessageConversation {
  key: string; id: string; entry: string; subEntry: string; userId: string;
  title: string; preview: string; avatarUrl: string; avatarDarkUrl: string;
  timestamp: number; isTop: boolean; unread: number;
}
export interface MessageConversationsResponse { conversations: MessageConversation[]; interactiveTabs: InteractiveTab[] }
export interface InteractiveMessage {
  id: string; messageType: number; timestamp: number; userId: string; username: string; avatarUrl: string;
  text: string; replyToUser: string; replyToText: string; linkId: number; linkImg: string;
  linkUser: string; linkTitle: string; linkDesc: string; rootCommentId: number; commentId: number;
}
export interface InteractiveMessagesResponse { items: InteractiveMessage[]; nextOffset: number; hasMore: boolean }
export interface NotifyMessage {
  id: string; timestamp: number; senderName: string; senderAvatar: string; title: string; text: string;
  thumb: string; largeThumb: boolean; linkId?: number | null; officialUrl: string;
}
export interface NotifyMessagesResponse { title: string; items: NotifyMessage[]; nextOffset: number; lastval: string; hasMore: boolean }
export interface ChatPeer { id: string; name: string; avatarUrl: string }
export interface ChatMessage {
  seq: string; senderId: string; msgType: number; content: string; imageUrl: string;
  timestamp: number; linkId?: number | null; linkTitle: string; linkImg: string;
}
export interface ChatMessagesResponse {
  sender: ChatPeer | null; recipient: ChatPeer | null; items: ChatMessage[];
  nextOffset: number; nextSeq: string; hasMore: boolean;
}
export interface StrangerMessagesResponse { items: MessageConversation[]; nextOffset: number; hasMore: boolean }
export interface DiscountGame {
  appId: string; gameType: string; name: string; image: string; expired: boolean; isFree: boolean;
  currentPrice: string; originalPrice: string; discount: string; discountDesc: string; deadline: string; officialUrl: string;
}
export interface DiscountGroup {
  id: string; timestamp: number; datetime: string; platform: string; platformIcon: string;
  description: string; maxDiscount: string; games: DiscountGame[];
}
export interface DiscountMessagesResponse { items: DiscountGroup[]; nextOffset: number; lastTimestamp: string; hasMore: boolean }
export interface FavoritesPage { posts: Post[]; nextOffset: number; hasMore: boolean }
export interface HistoryItem {
  key: string; id: string; kind: 'link' | 'game' | 'wiki_article' | string; timestamp: number;
  title: string; image: string; extraTag: string; linkId?: number | null; officialUrl: string;
}
export interface HistoryPage { items: HistoryItem[]; nextOffset: number; hasMore: boolean }

export async function api<T>(type: string, payload?: unknown, signal?: AbortSignal): Promise<T> {
  const request = payload === undefined ? { type } : { type, payload };
  try {
    if (desktop) return await invoke<T>('command', { request });
    const response = await fetch('/api/command', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Heybox-Client': 'desktop-preview' }, body: JSON.stringify(request), signal });
    if (!response.ok) throw { code: 'backend', message: '本地后端未连接，请启动后端后重试' };
    const result = await response.json();
    if (!result.ok) throw result.error;
    return result.data as T;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error && typeof error === 'object' && 'message' in error && 'code' in error) throw error;
    throw { code: 'backend', message: '本地后端未连接，请启动后端后重试' } satisfies ApiError;
  }
}
export function errorOf(error: unknown): ApiError {
  return error && typeof error === 'object' && 'message' in error ? error as ApiError : { code: 'unknown', message: '请求失败，请重试' };
}
export type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export async function windowAction(action: string, zoom?: number, showSidebar?: boolean, windowHeight?: number, windowWidth?: number) {
  if (desktop) return invoke('window_action', { action, zoom, showSidebar, windowHeight, windowWidth });
}
export async function resizeWindow(direction: ResizeEdge) {
  if (desktop) return invoke('window_action', { action: 'resize', direction });
}
export async function setWindowAlwaysOnTop(alwaysOnTop: boolean) {
  if (desktop) await invoke('window_action', { action: 'alwaysOnTop', alwaysOnTop });
}
export async function openOfficial(url: string) {
  if (desktop) await invoke('open_official', { url });
  else window.open(url, '_blank', 'noopener,noreferrer');
}
export const getCommunities = (query = '') => api<Community[]>('communities', { query });
