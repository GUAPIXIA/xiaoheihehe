async (page) => {
  // Fully mocked end-to-end check for the Messages center:
  // conversations, friend search, interactive tabs (comment/award/follow/at),
  // official notifications, stranger DMs -> chat -> back, game discounts,
  // and opening a post from a comment notification then returning with state preserved.
  const ORIGIN = 'http://127.0.0.1:5173';
  const preferences = { theme: 'light', zoom: 100, exit: 'close', shortcuts: true, animations: false, showSidebar: false, windowWidth: 960, windowHeight: 820 };
  const states = {
    'heybox.preferences': preferences,
    'heybox.community-filter': { mode: 'exclude', included: [], excluded: [], unknown: true },
    'heybox.bookmarks': [],
    'heybox.history': [],
    'heybox.home-communities': [],
    'heybox.blocked-keywords': [],
  };

  const account = { id: '12345', name: '超级瓜皮侠', avatarUrl: '' };
  const detailPost = {
    id: 777, userId: '12345', author: '超级瓜皮侠', avatar: '超', avatarUrl: '', color: '#5c6c85',
    time: '昨天', title: '更新了新版本 0.3.11', excerpt: '增添了对实况图的支持', body: ['正文内容'],
    topicIds: [], topics: [], likes: 12, comments: 2, images: [], kind: '图文', level: 18,
    medalUrl: '', medalName: '', liked: false, createdAt: 1735000000, videoUrl: '', isCy: false,
  };
  const detailComments = [
    {
      id: 501, userId: '55362558', author: '玩家55362558', avatar: '玩', avatarUrl: '',
      text: '说的对，图2呢', images: [], likes: 3, supported: false, time: '昨天', rootId: 501,
      level: 8, medalUrl: '', medalName: '', pinned: false, isAuthor: false, createdAt: 1735000100,
      replyTo: '', replyCount: 0, hasMoreReplies: false, replies: [],
    },
  ];
  const detailRequests = [];

  await page.addInitScript(saved => {
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, JSON.stringify(value));
  }, states);

  await page.route('**/api/command', async route => {
    const request = route.request().postDataJSON();
    let data = null;
    switch (request.type) {
      case 'bootstrap': data = { account, states, dataDirectory: 'synthetic-test' }; break;
      case 'stateGet': data = states[request.payload.key] ?? null; break;
      case 'stateSet': states[request.payload.key] = request.payload.value; data = true; break;
      case 'communities': data = []; break;
      case 'emojis': data = { version: 'synthetic', emojis: [] }; break;
      case 'feed': data = { posts: [detailPost], cursor: { offset: 30, topics: {}, exhausted: [], rotation: 0 }, hasMore: false }; break;
      case 'detail':
        detailRequests.push(request.payload);
        data = { post: detailPost, comments: detailComments, page: request.payload.page, hasMore: false, isCy: false };
        break;
      case 'messageConversations':
        data = {
          interactiveTabs: [
            { id: 'comment', label: '所有评论' },
            { id: 'award', label: '赞' },
            { id: 'follow', label: '关注' },
            { id: 'at', label: '@我的' },
          ],
          conversations: [
            { key: 'official_msg_v2:official_msg:1:官方消息', id: '1', entry: 'official_msg_v2', subEntry: 'official_msg', userId: '', title: '官方消息', preview: '《影之刃零》荣获金盒奖年度最佳国产游戏', avatarUrl: '', avatarDarkUrl: '', timestamp: 1735000000, isTop: true, unread: 0 },
            { key: 'discount::2:游戏优惠', id: '2', entry: 'discount', subEntry: '', userId: '', title: '游戏优惠', preview: '《亡命迪斯科》当前为历史最低价格', avatarUrl: '', avatarDarkUrl: '', timestamp: 1734500000, isTop: false, unread: 0 },
            { key: 'stranger_message::3:陌生人私信', id: '3', entry: 'stranger_message', subEntry: '', userId: '', title: '陌生人私信', preview: '误歆: 有的', avatarUrl: '', avatarDarkUrl: '', timestamp: 1734000000, isTop: false, unread: 1 },
            { key: 'message::63483352:玩家63483352', id: '63483352', entry: 'message', subEntry: '', userId: '63483352', title: '玩家63483352', preview: '[分享帖子]', avatarUrl: '', avatarDarkUrl: '', timestamp: 1735050000, isTop: false, unread: 0 },
          ],
        };
        break;
      case 'messageInteractive':
        if (request.payload.tab === 'follow') {
          data = {
            items: [{ id: 'f1', messageType: 4, timestamp: 1735000000, userId: '9001', username: '风间涉AUA', avatarUrl: '', text: '关注了你', replyToUser: '', replyToText: '', linkId: 0, linkImg: '', linkUser: '', linkTitle: '', linkDesc: '', rootCommentId: 0, commentId: 0 }],
            nextOffset: 1, hasMore: false,
          };
        } else {
          data = {
            items: [{
              id: 'm1', messageType: 1, timestamp: 1735000000, userId: '55362558', username: '玩家55362558',
              avatarUrl: '', text: '说的对，图2呢', replyToUser: '超级瓜皮侠', replyToText: '只能输入英文字母',
              linkId: 777, linkImg: '', linkUser: '超级瓜皮侠', linkTitle: '更新了新版本 0.3.11',
              linkDesc: '增添了对实况图的支持', rootCommentId: 501, commentId: 501,
            }],
            nextOffset: 1, hasMore: false,
          };
        }
        break;
      case 'messageNotify':
        data = {
          title: '官方消息',
          items: [{ id: 'n1', timestamp: 1735000000, senderName: '小黑盒官方', senderAvatar: '', title: '金盒奖揭晓', text: '《影之刃零》荣获年度最佳国产游戏', thumb: '', largeThumb: false, linkId: 777, officialUrl: 'https://xiaoheihe.cn/app/bbs/link/777' }],
          nextOffset: 1, lastval: '1735000000', hasMore: false,
        };
        break;
      case 'messageStrangers':
        data = {
          items: [{ key: 'message::8888:误歆', id: '8888', entry: 'message', subEntry: '', userId: '8888', title: '误歆', preview: '有的', avatarUrl: '', avatarDarkUrl: '', timestamp: 1734000000, isTop: false, unread: 0 }],
          nextOffset: 1, hasMore: false,
        };
        break;
      case 'messageChat':
        data = {
          sender: { id: '12345', name: '超级瓜皮侠', avatarUrl: '' },
          recipient: { id: request.payload.to_user_id, name: request.payload.to_user_id === '8888' ? '误歆' : '玩家63483352', avatarUrl: '' },
          items: [{ seq: '10', senderId: request.payload.to_user_id, msgType: 4, content: '有的', imageUrl: '', timestamp: 1734000000, linkId: null, linkTitle: '', linkImg: '' }],
          nextOffset: 1, nextSeq: '10', hasMore: false,
        };
        break;
      case 'messageDiscounts':
        data = {
          items: [{
            id: 'd1', timestamp: 1734500000, datetime: '2026-12-18', platform: 'steam', platformIcon: '',
            description: '愿望单游戏降价提醒', maxDiscount: '-75%',
            games: [{ appId: '632470', gameType: 'pc', name: '亡命迪斯科', image: '', expired: false, isFree: false, currentPrice: '29', originalPrice: '116', discount: '-75%', discountDesc: '史低', deadline: '12月25日截止', officialUrl: 'https://xiaoheihe.cn/app/topic/game/pc/632470' }],
          }],
          nextOffset: 1, lastTimestamp: '1734500000', hasMore: false,
        };
        break;
      default: break;
    }
    await route.fulfill({ json: { ok: true, data } });
  });

  await page.goto(ORIGIN, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '消息' }).click();
  await page.locator('.msg-comment-item').first().waitFor({ state: 'visible' });

  // Switch interactive tab to 关注
  await page.getByRole('tab', { name: '关注' }).click();
  await page.locator('.msg-follow-item', { hasText: '风间涉AUA' }).waitFor({ state: 'visible' });
  await page.getByRole('tab', { name: '所有评论' }).click();
  await page.locator('.msg-comment-item', { hasText: '说的对，图2呢' }).waitFor({ state: 'visible' });

  // Open post from comment notification & verify root_comment_id + comment_id + highlight
  await page.locator('.msg-comment-item').first().click();
  await page.locator('.post-detail h1', { hasText: '更新了新版本 0.3.11' }).waitFor({ state: 'visible' });
  await page.locator('.comment.comment-highlighted').waitFor({ state: 'visible' });
  if (!detailRequests.some(r => r.id === 777 && r.root_comment_id === 501 && r.comment_id === 501)) {
    throw new Error(`Expected comment locate params in detail request: ${JSON.stringify(detailRequests)}`);
  }

  // Return to Messages and check conversations
  await page.getByRole('button', { name: '返回' }).click();
  await page.locator('.message-center').waitFor({ state: 'visible' });

  // Official notify
  await page.locator('.msg-conv-item', { hasText: '官方消息' }).click();
  await page.locator('.msg-notify-card', { hasText: '金盒奖揭晓' }).waitFor({ state: 'visible' });

  // Stranger -> Chat -> Back
  await page.locator('.msg-conv-item', { hasText: '陌生人私信' }).click();
  await page.locator('.msg-stranger-list .msg-conv-item', { hasText: '误歆' }).click();
  await page.locator('.msg-chat-bubble', { hasText: '有的' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '返回陌生人私信' }).click();
  await page.locator('.msg-stranger-list').waitFor({ state: 'visible' });

  // Game discounts
  await page.locator('.msg-conv-item', { hasText: '游戏优惠' }).click();
  await page.locator('.msg-discount-game', { hasText: '亡命迪斯科' }).waitFor({ state: 'visible' });

  // Search filter in sidebar
  await page.getByRole('textbox', { name: '搜索好友' }).fill('63483352');
  const filteredCount = await page.locator('.msg-conversations .msg-conv-item').count();
  if (filteredCount !== 1) throw new Error(`Expected 1 filtered conversation, got ${filteredCount}`);

  // Clicking the Messages button again closes the Messages page and returns to the previous page
  await page.getByRole('button', { name: '消息' }).click();
  await page.locator('.message-center').waitFor({ state: 'hidden' });
  await page.locator('.post-list').waitFor({ state: 'visible' });

  return { ok: true, detailRequests };
}
