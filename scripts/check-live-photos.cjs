async (page) => {
  const preferences = { theme: 'light', zoom: 100, exit: 'close', shortcuts: true, animations: false, showSidebar: false };
  const states = { 'heybox.preferences': preferences, 'heybox.community-filter': { mode: 'all', included: [], excluded: [], unknown: true }, 'heybox.bookmarks': [], 'heybox.history': [] };
  const feedCover = 'https://imgheybox1.max-c.com/live/2026/07/27/b5284888490d1e9633b5b56a939a1f70/thumb.jpeg?imageMogr2/auto-orient/ignore-error/1/format/webp';
  const detailCover = 'https://imgheybox1.max-c.com/live/2026/07/27/b5284888490d1e9633b5b56a939a1f70/thumb.jpeg?imageMogr2/auto-orient/ignore-error/1/format/jpg/thumbnail/850x1450%3E';
  const staticCover = 'https://imgheybox1.max-c.com/bbs/2026/09/05/7efe683a56f00d9c12d992cb95c20869.webp';
  const liveVideo = 'https://imgheybox.max-c.com/live/2026/07/27/b5284888490d1e9633b5b56a939a1f70/jpeg/video.mp4';
  const feedPost = {
    id: 186754739, userId: '12345', author: '测试盒友', avatar: '测', avatarUrl: '', color: '#ddd', time: '刚刚',
    title: '实况照片兼容测试', excerpt: '含实况图与普通图', body: ['实况正文'], topicIds: [], topics: [],
    likes: 1, comments: 0, images: [feedCover, staticCover], kind: '图文',
    level: 0, medalUrl: '', medalName: '', liked: false, followed: false, createdAt: 0, videoUrl: '', isCy: false,
  };
  const detailPost = {
    ...feedPost,
    images: [detailCover, staticCover],
    livePhotos: { [detailCover]: liveVideo },
  };
  let detailCalls = 0;
  await page.addInitScript(saved => { for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, JSON.stringify(value)); }, states);
  await page.route('**/api/command', async route => {
    const request = route.request().postDataJSON();
    let data;
    switch (request.type) {
      case 'bootstrap': data = { account: { id: '12345', name: '测试账号', avatarUrl: '' }, states, dataDirectory: 'synthetic-test' }; break;
      case 'stateGet': data = states[request.payload.key] ?? null; break;
      case 'stateSet': states[request.payload.key] = request.payload.value; data = true; break;
      case 'communities': data = []; break;
      case 'emojis': data = { version: 'synthetic', emojis: [] }; break;
      case 'feed': data = { posts: [feedPost], cursor: { offset: 30, topics: {}, exhausted: [], rotation: 0 }, hasMore: false }; break;
      case 'detail': detailCalls++; data = { post: detailPost, comments: [], page: 1, hasMore: false, isCy: false }; break;
      default: throw new Error(`Unexpected command ${request.type}`);
    }
    await route.fulfill({ json: { ok: true, data } });
  });
  try {
    await page.goto('http://127.0.0.1:5173/');
    await page.getByRole('heading', { name: feedPost.title, exact: true }).waitFor();
    if (await page.locator('.post-images .live-badge').count() !== 1) throw new Error('Feed thumbnail should show exactly one Live badge');
    await page.locator('.post-images button').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.locator('video.live-video.is-playing').waitFor({ timeout: 10000 });
    if (detailCalls < 1) throw new Error('Opening a feed Live Photo directly did not fetch detail');
    await dialog.getByRole('button', { name: '静音', exact: true }).click();
    await dialog.getByRole('button', { name: '取消静音', exact: true }).waitFor();
    await dialog.getByRole('button', { name: '停止播放实况照片', exact: true }).click();
    await dialog.getByRole('button', { name: '关闭弹窗' }).click();

    await page.locator('.post-content').click();
    const galleryPill = page.locator('.post-detail .live-pill');
    await galleryPill.waitFor();
    await galleryPill.click();
    await page.locator('.post-detail video.live-video.is-playing').waitFor({ timeout: 10000 });
    await page.locator('.post-detail .gallery-next').click();
    if (await page.locator('.post-detail .live-pill').count() !== 0) throw new Error('Static slide should not show Live Photo pill');
    await page.getByRole('button', { name: '返回', exact: true }).click();
    return { feedBadge: true, feedDirectLightboxPlayback: true, muteToggle: true, detailGalleryPlayback: true, staticSlideClean: true };
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
  }
}
