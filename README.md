# 抖音解析下载（GitHub Pages + Cloudflare Workers）

## 架构

```
浏览器
  -> GitHub Pages 静态页面（导航首页 + 视频页 + 图片页）
  -> Cloudflare Workers（/api/parse）
  -> 抖音移动端 feed 接口（免签名）
  -> 返回无水印直链
  -> 浏览器下载
```

前端只负责交互和展示，不直接请求抖音接口，因此不存在 CORS 问题。后端负责短链解析、多节点重试、无水印地址筛选和代理下载。

## 目录结构

```
douyin-parser/
├── index.html              # 导航首页：选择视频解析 / 图片解析
├── video.html              # 视频解析页
├── image.html              # 图片解析页（图集原图 + 配乐）
├── README.md
└── worker/
    ├── src/index.ts        # Workers 后端
    ├── relay-server.mjs    # 可选：自建中转，解决 Workers 出口 IP 被限流
    ├── package.json
    ├── tsconfig.json
    └── wrangler.toml
```

三个页面共用同一个后端地址，在任一页面填写一次即存入浏览器本地存储，无需重复填写。

## 部署步骤

### 1. 部署后端（Cloudflare Workers）

前置条件：Node.js 18+、Cloudflare 账号（免费版即可）。

```bash
cd worker
npm install
npm run typecheck
npx wrangler login
npm run deploy
```

部署成功后终端会输出 `https://<项目名>.<账号名>.workers.dev`，复制这个地址。

注意：`wrangler.toml` 里的 `name = "douyin-parser-api"` 是全局唯一的，如果提示名称已被占用，改成你自己的名字再部署。

### 2. 部署前端（GitHub Pages）

1. 新建一个 GitHub 仓库，把本目录下的 `index.html` 和 `README.md` 上传到仓库根目录。
2. 进入仓库 Settings -> Pages -> Build and deployment。
3. Source 选择 `Deploy from a branch`，Branch 选 `main`、目录选 `/ (root)`，保存。
4. 等待部署完成，打开 Pages 给出的网址。
5. 在页面第一个输入框填入第 1 步拿到的 Workers 地址，地址会被浏览器记住，之后不用重复填。

### 3. 本地调试

```bash
cd worker
npm install
npm run dev
```

本地地址默认是 `http://127.0.0.1:8787`，可以打开：

```
http://127.0.0.1:8787/api/parse?url=你的分享链接
```

直接返回 JSON，方便排查接口问题。

## 接口说明

### 解析链接

```
GET /api/parse?url=<抖音分享链接>
```

成功响应：

```json
{
  "success": true,
  "aweme_id": "7300000000000000000",
  "title": "作品标题",
  "author": "作者昵称",
  "cover": "https://...",
  "type": "video",
  "media": [
    {
      "type": "video",
      "url": "https://...douyinvod.com/...",
      "filename": "作者_标题_ID.mp4",
      "quality": "1080p",
      "proxyUrl": "/proxy?url=...&filename=..."
    }
  ]
}
```

图集（图文）作品的 `type` 为 `image`，`media` 里是无水印原图（`images` 字段，`url_list` 无水印）和配乐：

```json
{
  "success": true,
  "type": "image",
  "media": [
    { "type": "image", "url": "https://...douyinpic.com/...", "filename": "作者_标题_ID_1.jpg", "proxyUrl": "/proxy?url=...&filename=..." },
    { "type": "image", "url": "https://...douyinpic.com/...", "filename": "作者_标题_ID_2.jpg", "proxyUrl": "/proxy?url=...&filename=..." },
    { "type": "audio", "url": "https://...douyinstatic.com/....mp3", "filename": "作者_标题_ID_bgm.mp3", "quality": "配乐名", "proxyUrl": "/proxy?url=...&filename=..." }
  ]
}
```

失败响应：

```json
{ "success": false, "error": "错误信息" }
```

### 代理下载

```
GET /proxy?url=<媒体直链>&filename=<文件名>
```

仅放行字节系域名，防止被当成开放代理滥用。超过约 100MB 的文件建议直接用 `media[].url` 下载，避免 Workers 超时。

## 可选：自建中转

抖音会按出口 IP 信誉做软限流。Cloudflare Workers 的共享 IP 段可能被判定为异常，表现为接口返回 200 但用推荐流顶替目标作品，前端看到的就是"解析失败"。

解决办法是在出口 IP 干净的机器上跑一个中转：

```bash
cd worker
RELAY_TOKEN=你的密码 node relay-server.mjs 8788
```

如果没有公网 IP，可以用 cloudflared 免费映射：

```bash
npx cloudflared tunnel --url http://127.0.0.1:8788
```

拿到 `https://xxx.trycloudflare.com` 后，编辑 `wrangler.toml`：

```toml
[vars]
DOUYIN_RELAY_URL = "https://xxx.trycloudflare.com"
RELAY_TOKEN = "你的密码"
```

然后重新 `npm run deploy`。留空则直接请求抖音。

## 支持的链接格式

- `v.douyin.com/xxxxx/` 分享短链
- `douyin.com/video/<作品ID>`、`douyin.com/note/<作品ID>`
- 带 `aweme_id`、`modal_id` 或 `video_id` 参数的作品链接
- 直接粘贴带口令的完整分享文本也可以，程序会自动提取其中的链接

用户主页链接（`/user/...`）本身不包含可解析的作品列表，请点开具体视频后再复制分享链接。

## 已知限制

| 项目 | 现状 |
|---|---|
| 单视频解析 | 可用，依赖出口 IP 信誉 |
| 图集 / 配乐解析 | 可用，图片取无水印 `url_list`，配乐取 `music.play_url` |
| 最高画质 | 1080p，4K 原画仅存在于 Web 接口，需要真实浏览器指纹 |
| HEVC 编码 | 部分视频为 H.265，Windows 自带播放器需扩展，建议用 VLC/PotPlayer |
| 用户主页列表 | 抖音 Argus 网关拦截，暂不可用 |
| 关键词搜索 | 抖音 Argus 网关拦截，暂不可用 |
| 付费 / DRM 内容 | 无法解析，会返回空媒体列表 |
| 稳定性 | 抖音接口或风控一变就可能失效，需要跟进更新 |

## 合规说明

本项目仅用于技术学习和自有内容的备份。未经授权下载、传播或商用他人视频，可能侵犯著作权并违反平台服务条款。请使用合法授权的内容。
