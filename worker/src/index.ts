interface Env {
  DOUYIN_RELAY_URL?: string;
  RELAY_TOKEN?: string;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const MOBILE_UAS = [
  'Mozilla/5.0 (Linux; Android 13; SM-S908B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
];

const FEED_HOSTS = [
  'https://www.douyin.com',
  'https://api.amemv.com',
  'https://aweme-hl.snssdk.com',
  'https://aweme.snssdk.com',
];

const ALLOWED_HOSTS = [
  'douyinvod.com',
  'byteimg.com',
  'ixigua.com',
  'snssdk.com',
  'amemv.com',
  'douyin.com',
  'tiktokcdn.com',
  'bytedance.com',
  'zjcdn.com',
  'gdcdn.com',
  'douyinpic.com',
  'douyinstatic.com',
  'bytecdn.com',
];

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function extractFirstUrl(input: string): string {
  const match = input.match(/https?:\/\/[^\s，,。;；"']+/);
  if (!match) throw new Error('输入中没有找到有效链接');
  let raw = match[0];
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // 保留原始编码
  }
  return raw.replace(/[)\]}，。；;]+$/, '');
}

async function resolveInput(rawUrl: string): Promise<{ finalUrl: string; html: string }> {
  const resp = await fetch(rawUrl, {
    headers: { 'User-Agent': MOBILE_UAS[0] },
    redirect: 'follow',
    signal: timeoutSignal(8000),
  });
  const html = await resp.text().catch(() => '');
  return { finalUrl: resp.url || rawUrl, html: html.slice(0, 300000) };
}

function idFromQuery(url: string): string | null {
  try {
    const params = new URL(url).searchParams;
    for (const [key, value] of params.entries()) {
      const normalized = key.toLowerCase();
      if (
        (normalized === 'aweme_id' || normalized === 'modal_id' || normalized === 'video_id') &&
        /^\d{15,25}$/.test(value)
      ) {
        return value;
      }
    }
  } catch {
    // 忽略非法 URL
  }
  return null;
}

function extractIdFromUrl(url: string): string | null {
  const urlPatterns = [
    /\/video\/(\d{15,25})/,
    /\/share\/video\/(\d{15,25})/,
    /\/note\/(\d{15,25})/,
  ];
  for (const pattern of urlPatterns) {
    const found = url.match(pattern);
    if (found) return found[1];
  }
  return idFromQuery(url);
}

function extractAwemeId(rawUrl: string, finalUrl: string, html: string): string | null {
  for (const source of [finalUrl, rawUrl]) {
    const id = extractIdFromUrl(source);
    if (id) return id;
  }
  const htmlPatterns = [
    /"aweme_id"\s*:\s*"(\d{15,25})"/,
    /"aweme_id"\s*:\s*(\d{15,25})/,
  ];
  for (const pattern of htmlPatterns) {
    const found = html.match(pattern);
    if (found) return found[1];
  }
  return null;
}

function buildFeedUrl(host: string, awemeId: string, uaIndex: number): string {
  const params = new URLSearchParams({
    aweme_id: awemeId,
    aid: '6383',
    channel: 'douyin',
    device_platform: 'android',
    version_code: '110000',
    version_name: '11.0.0',
    build_number: '11.0.0',
    update_version_code: '110000',
    manifest_version_code: '110000',
    os_api: '29',
    os_version: '10',
    dpi: '480',
    resolution: '1080*2400',
    device_brand: uaIndex === 0 ? 'samsung' : 'Apple',
    device_model: uaIndex === 0 ? 'SM-S908B' : 'iPhone15,3',
    _rticket: String(Date.now()),
    ts: String(Math.floor(Date.now() / 1000)),
  });
  return `${host}/aweme/v1/feed/?${params.toString()}`;
}

function withRelay(targetUrl: string, env: Env): string {
  if (!env.DOUYIN_RELAY_URL) return targetUrl;
  const base = env.DOUYIN_RELAY_URL.replace(/\/$/, '');
  const token = env.RELAY_TOKEN ? `&token=${encodeURIComponent(env.RELAY_TOKEN)}` : '';
  return `${base}/fetch?url=${encodeURIComponent(targetUrl)}${token}`;
}

async function fetchAweme(awemeId: string, env: Env): Promise<any> {
  const errors: string[] = [];
  for (const host of FEED_HOSTS) {
    for (let i = 0; i < MOBILE_UAS.length; i++) {
      try {
        const targetUrl = buildFeedUrl(host, awemeId, i);
        const requestUrl = withRelay(targetUrl, env);
        const resp = await fetch(requestUrl, {
          headers: {
            'User-Agent': MOBILE_UAS[i],
            Accept: 'application/json, text/plain, */*',
            Referer: 'https://www.douyin.com/',
            'Accept-Language': 'zh-CN,zh;q=0.9',
          },
          signal: timeoutSignal(9000),
        });
        if (!resp.ok) {
          errors.push(`${new URL(host).hostname} HTTP ${resp.status}`);
          continue;
        }
        const payload: any = await resp.json();
        const list = payload?.aweme_list;
        if (!Array.isArray(list) || list.length === 0) {
          errors.push(`${new URL(host).hostname} 空列表`);
          continue;
        }
        const aweme = list.find((item: any) => String(item?.aweme_id) === awemeId);
        if (!aweme) {
          errors.push(`${new URL(host).hostname} 软限流（返回推荐流）`);
          continue;
        }
        return aweme;
      } catch (error: any) {
        errors.push(`${new URL(host).hostname} ${error?.message || '请求失败'}`);
      }
    }
  }
  throw new Error(`所有节点均未返回目标作品：${errors.slice(0, 6).join('；')}`);
}

interface MediaItem {
  type: 'video' | 'image' | 'audio';
  url: string;
  filename: string;
  quality?: string;
  proxyUrl: string;
}

function makeProxyUrl(url: string, filename: string): string {
  return `/proxy?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(filename)}`;
}

function extractMedia(aweme: any): Record<string, unknown> {
  const rawTitle = String(aweme.desc || 'douyin_video');
  const rawAuthor = String(aweme.author?.nickname || 'unknown');
  const safeTitle = rawTitle.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 80);
  const safeAuthor = rawAuthor.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 40);
  const video = aweme.video || {};

  // 图集：新版在 images，旧版在 image_post_list
  const gallery: any[] =
    Array.isArray(aweme.images) && aweme.images.length > 0
      ? aweme.images
      : Array.isArray(aweme.image_post_list) && aweme.image_post_list.length > 0
        ? aweme.image_post_list
        : [];

  if (gallery.length > 0) {
    const media: MediaItem[] = [];
    gallery.forEach((image: any, index: number) => {
      // url_list 是无水印地址；download_url_list 带抖音号水印，不使用
      const urls = image?.url_list || image?.image_url?.url_list || [];
      const source = urls[urls.length - 1] || urls[0];
      if (!source) return;
      const filename = `${safeAuthor}_${safeTitle}_${aweme.aweme_id}_${index + 1}.jpg`;
      media.push({
        type: 'image',
        url: String(source),
        filename,
        proxyUrl: makeProxyUrl(String(source), filename),
      });
    });

    // 图集配乐，单独输出为 mp3
    const musicUrl = aweme.music?.play_url?.url_list?.[0];
    if (musicUrl) {
      const filename = `${safeAuthor}_${safeTitle}_${aweme.aweme_id}_bgm.mp3`;
      media.push({
        type: 'audio',
        url: String(musicUrl),
        filename,
        quality: String(aweme.music?.title || '背景音乐'),
        proxyUrl: makeProxyUrl(String(musicUrl), filename),
      });
    }

    const cover = gallery[0]?.url_list?.[gallery[0]?.url_list?.length - 1] || gallery[0]?.url_list?.[0] || '';
    return {
      title: rawTitle,
      author: rawAuthor,
      cover: String(cover),
      type: 'image',
      media,
    };
  }

  // 视频：按码率从高到低挑选
  const cover = video.cover?.url_list?.[0] || video.origin_cover?.url_list?.[0] || '';
  const candidates: { url: string; quality: string; score: number }[] = [];
  const bitRates = Array.isArray(video.bit_rate) ? video.bit_rate : [];
  for (const rate of bitRates) {
    const urls = rate?.play_addr?.url_list || [];
    const score = Number(rate?.bit_rate || rate?.br || 0);
    for (const url of urls) {
      candidates.push({ url: String(url), quality: `${Math.round(score / 1000)}kbps`, score });
    }
  }
  for (const url of video.play_addr?.url_list || []) {
    candidates.push({ url: String(url), quality: 'play_addr', score: 1 });
  }
  for (const url of video.download_addr?.url_list || []) {
    candidates.push({ url: String(url), quality: 'download_addr', score: 0 });
  }

  const unique: { url: string; quality: string; score: number }[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    const url = item.url.replace(/playwm/g, 'play');
    if (!url.startsWith('http') || seen.has(url)) continue;
    seen.add(url);
    unique.push({ ...item, url });
  }
  unique.sort((a, b) => b.score - a.score);

  const media: MediaItem[] = [];
  if (unique.length > 0) {
    const best = unique[0];
    const filename = `${safeAuthor}_${safeTitle}_${aweme.aweme_id}.mp4`;
    media.push({
      type: 'video',
      url: best.url,
      quality: best.quality,
      filename,
      proxyUrl: `/proxy?url=${encodeURIComponent(best.url)}&filename=${encodeURIComponent(filename)}`,
    });
  }

  return {
    title: rawTitle,
    author: rawAuthor,
    cover,
    type: 'video',
    media,
  };
}

async function handleProxy(url: URL): Promise<Response> {
  const target = url.searchParams.get('url');
  const filename = url.searchParams.get('filename') || 'download.mp4';
  if (!target) return json({ success: false, error: '缺少 url 参数' }, 400);

  let upstream: URL;
  try {
    upstream = new URL(target);
  } catch {
    return json({ success: false, error: 'url 格式错误' }, 400);
  }
  if (upstream.protocol !== 'https:' && upstream.protocol !== 'http:') {
    return json({ success: false, error: '仅支持 http/https' }, 400);
  }
  if (!ALLOWED_HOSTS.some((host) => upstream.hostname === host || upstream.hostname.endsWith(`.${host}`))) {
    return json({ success: false, error: '域名不在白名单内' }, 403);
  }

  const resp = await fetch(target, {
    headers: { 'User-Agent': MOBILE_UAS[0], Referer: 'https://www.douyin.com/' },
  });
  const headers = new Headers({
    'Content-Type': resp.headers.get('Content-Type') || 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    ...CORS_HEADERS,
  });
  const length = resp.headers.get('Content-Length');
  if (length) headers.set('Content-Length', length);
  return new Response(resp.body, { status: 200, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/parse') {
        const input = url.searchParams.get('url');
        if (!input) return json({ success: false, error: '缺少 url 参数' }, 400);

        const rawUrl = extractFirstUrl(input);
        // URL 里已带作品 ID（如 user/self?...&modal_id=...）时直接请求 feed，
        // 跳过抓取主页这一步，规避 Workers 出口访问主页超时或被拦。
        let finalUrl = rawUrl;
        let awemeId = extractIdFromUrl(rawUrl);
        if (!awemeId) {
          const resolved = await resolveInput(rawUrl);
          finalUrl = resolved.finalUrl;
          awemeId = extractAwemeId(rawUrl, finalUrl, resolved.html);
        }
        if (!awemeId) {
          const isProfile = /\/user\/|\/user\?/.test(`${rawUrl} ${finalUrl}`);
          return json(
            {
              success: false,
              error: isProfile
                ? '这是用户主页链接，请点开具体视频后复制分享链接；主页列表暂不支持'
                : '无法提取视频 ID，请检查链接是否有效',
            },
            400,
          );
        }

        const aweme = await fetchAweme(awemeId, env);
        const data = extractMedia(aweme);
        return json({ success: true, aweme_id: awemeId, ...data });
      }

      if (url.pathname === '/proxy') {
        return await handleProxy(url);
      }

      if (url.pathname === '/') {
        return json({
          name: 'douyin-parser-api',
          endpoints: ['/api/parse?url=分享链接', '/proxy?url=媒体直链&filename=文件名'],
        });
      }

      return json({ success: false, error: 'Not found' }, 404);
    } catch (error: any) {
      return json({ success: false, error: error?.message || '服务内部错误' }, 500);
    }
  },
};
