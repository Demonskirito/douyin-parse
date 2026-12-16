import http from 'node:http';
import https from 'node:https';

const PORT = Number(process.argv[2] || 8788);
const TOKEN = process.env.RELAY_TOKEN || '';
const UA = 'Mozilla/5.0 (Linux; Android 13; SM-S908B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36';

const ALLOWED_HOSTS = [
  'douyin.com',
  'snssdk.com',
  'amemv.com',
  'byteimg.com',
  'ixigua.com',
  'bytedance.com',
  'tiktokcdn.com',
  'douyinvod.com',
  'zjcdn.com',
  'gdcdn.com',
  'douyinpic.com',
  'douyinstatic.com',
  'bytecdn.com',
];

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data));
}

function relay(target, res) {
  const parsed = new URL(target);
  const client = parsed.protocol === 'https:' ? https : http;
  const upstream = client.get(
    target,
    {
      headers: {
        'User-Agent': UA,
        Referer: 'https://www.douyin.com/',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    },
    (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        res.writeHead(response.statusCode || 200, {
          'Content-Type': response.headers['content-type'] || 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(Buffer.concat(chunks));
      });
    },
  );

  upstream.setTimeout(20000, () => upstream.destroy(new Error('upstream timeout')));
  upstream.on('error', (error) => {
    sendJson(res, 502, { success: false, error: error.message });
  });
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname !== '/fetch') {
    res.writeHead(404);
    return res.end('Not found');
  }

  if (TOKEN && url.searchParams.get('token') !== TOKEN) {
    return sendJson(res, 403, { success: false, error: 'Forbidden' });
  }

  const target = url.searchParams.get('url');
  if (!target) {
    return sendJson(res, 400, { success: false, error: 'missing url' });
  }

  try {
    const parsed = new URL(target);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('unsupported protocol');
    }
    const allowed = ALLOWED_HOSTS.some(
      (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`),
    );
    if (!allowed) throw new Error('host not allowed');
    relay(target, res);
  } catch (error) {
    sendJson(res, 400, { success: false, error: error.message });
  }
});

server.listen(PORT, () => {
  console.log(`relay listening on http://127.0.0.1:${PORT}`);
});
