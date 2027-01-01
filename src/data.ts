export interface Community { id: number; name: string; short: string; color: string; members: string; icon: string }
export type BodyBlock =
  | { type: 'text'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'quote'; text: string }
  | { type: 'image'; url: string; caption?: string };
export interface Post {
  id: number; userId: string; author: string; avatar: string; avatarUrl: string; color: string; time: string;
  title: string; excerpt: string; body: string[]; blocks?: BodyBlock[]; topicIds: number[]; topics: Community[];
  likes: number; comments: number; images: string[]; livePhotos?: Record<string, string>; kind?: string; followed?: boolean;
  level: number; medalUrl: string; medalName: string; liked: boolean; favourited?: boolean; createdAt: number; videoUrl: string; isCy: boolean;
  ipLocation?: string;
}
export interface Comment {
  id: number; userId: string; author: string; avatar: string; avatarUrl: string; text: string; images: string[]; livePhotos?: Record<string, string>; likes: number; supported: boolean; time: string; rootId: number;
  level: number; medalUrl: string; medalName: string; pinned: boolean; isAuthor: boolean; createdAt: number;
  replyTo: string; replyCount: number; hasMoreReplies: boolean; replies: Comment[]; ipLocation?: string;
}
