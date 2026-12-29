# 部署配置

[项目首页](../README.zh-CN.md) · [文档中心](README.md) · [English](configuration.en.md)

初次部署请先看[入门指南](getting-started.zh-CN.md)。本页适用于部署后的配置、维护与排错。

## 目录与权限

- `BOOKS_DIR` 是用户书籍目录。`:ro` 用于只读部署；`:rw` 配合文件系统写权限启用上传和管理员文件管理（成员只能上传书籍文件，可在业务设置「书库」中关闭）。
- `DATA_DIR` 保存 SQLite、账号、阅读记录、密钥、封面、扫描状态、上传暂存、下载文件与影音资料，必须始终可写。
- `DATA_DIR` 不能与 `BOOKS_DIR` 相同或位于其内部，启动时会拒绝该配置。
- 镜像入口脚本默认以 `reader` 用户运行，并在 `/data` 属主不匹配时修正其属主；它不会修改书籍目录的属主。在绿联、群晖等 NAS 上挂载共享目录遇到 `/books` 权限不足（`EACCES`）时，可设置 `PUID` / `PGID` 为宿主机拥有该目录权限的用户 UID/GID（例如 `1000` / `100`，或按需设为 `0`）。

书库只读不影响账号和阅读进度写入数据目录。需要上传时，除修改 `:rw` 外，还要检查宿主机 ACL 或目录权限。

## 页面业务配置

「我的 → 服务配置 → 功能模块」提供全站影音开关与新用户默认权限；「我的 → 用户管理」提供每个账号的影音开关。这些是数据库业务设置，不是环境变量；共享核心数据库的实例共用总开关。关闭不删除影音数据，也不影响阅读和书籍朗读。详见[纯阅读模式](media-features.md)。

管理员在「我的 → 服务配置」中管理 AI 功能、媒体播放方式、HTTP 朗读、扫描、刮削、登录有效期、对外地址、浏览器来源、TMDB、MusicBrainz 及 WebDAV 备份目标，注册策略在「我的 → 注册与邀请」中设置。配置写入 reader.db，保存后无需重启。详见[业务配置](business-settings.zh-CN.md)。

升级首次启动会导入旧业务环境变量；数据库存在配置后不再读取这些环境变量，清空字段也不会恢复旧值。

会被一次性导入的旧变量：`PUBLIC_URL`、`CORS_ORIGINS`、`ACCESS_TOKEN_TTL`、`REFRESH_TOKEN_TTL`（登录与服务访问）；`SCAN_INTERVAL`、`WATCH_INTERVAL`（扫描间隔取两者中大于 0 的较小值）；`ALLOW_REGISTRATION=true`（注册策略设为开放）；`AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL`；`MEDIA_TMDB_TOKEN`、`MEDIA_TMDB_API_KEY`、`MEDIA_MUSICBRAINZ_USER_AGENT`；`TTS_URL`、`TTS_TOKEN`、`TTS_VOICES_URL`、`TTS_TIMEOUT_MS`、`TTS_CACHE_BYTES`；`WEBDAV_URL`、`WEBDAV_USERNAME`、`WEBDAV_PASSWORD`、`WEBDAV_MAX_BYTES`。新部署无需设置它们。

## 界面语言与 AI 输出语言

界面语言不需要服务端配置，也没有对应的环境变量。每台设备自行选择「跟随系统 / 简体中文 / English」（见[入门指南](getting-started.zh-CN.md#3-启动与首次登录)），选择保存在浏览器中，不写入 reader.db。

- Web 客户端在每个 API 请求中用 `Accept-Language` 请求头告知当前界面语言；AI 前情提要、章节总结、伴读词典和问 AI 按该语言输出。缺少该请求头或语言不受支持时回退为简体中文。反向代理默认会原样转发这个请求头，不要删除或改写它。
- 中文界面下的问 AI 仍使用「我的 → 服务配置 → AI 功能」中的「翻译与解答语言」（`assistLanguage`，默认简体中文）；英文界面下固定用英文回答。
- AI 缓存按语言分开保存：切换语言不会看到另一种语言生成的内容，已有的中文缓存继续有效；某一章第一次以英文请求时会重新调用模型，计入 AI 用量。
- Android 外壳自身的文案（通知栏、播放控制、桌面快捷方式）随 Android 系统语言切换。

## 部署环境变量

以下是直接运行服务端时的默认值。Docker 镜像另设 `DATA_DIR=/data`、`WEB_DIR=/app/web`、`BOOKS_DIR=/books` 和 `MEDIA_FFPROBE_PATH=/usr/bin/ffprobe`。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `BOOKS_DIR` | `/books` | 书籍目录 |
| `DATA_DIR` | 当前工作目录下的 `data` | 服务端状态和缓存目录 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `PORT` | `5888` | 监听端口 |
| `TRUST_PROXY` | `false` | 可信反向代理的 IP/CIDR，多个以逗号分隔；同机代理可用 `loopback`，不接受无条件信任的 `true` |
| `READER_TOKEN_SECRET` | 自动生成 | 至少 16 字符的签名密钥（旧名 `JWT_SECRET` 仍可用）；未设置时生成并保存在 `DATA_DIR/token.secret` |
| `LOG_LEVEL` | `info` | 日志级别 |
| `PUID` / `PGID` | 镜像内 `reader` 用户 | 仅 Docker 镜像生效：指定容器内服务端运行的 UID/GID，用于匹配 NAS 共享目录权限 |
| `MEDIA_FFPROBE_PATH` | `ffprobe` | 影音技术信息读取程序；缺失时仍可扫描入库，时长、标签及章节信息可能不完整 |
| `MEDIA_FFMPEG_PATH` | `ffmpeg` | 内嵌封面与字幕提取程序，不提供转码 |
| `MEDIA_REMOTE_AUDIO_METADATA` | `false` | 设为 `true` 时，扫描期间读取 OpenList 音乐和有声书的内嵌标签、封面、歌词、时长及章节，每个新增或变化的文件需要少量 Range 请求 |
| `WEB_DIR` | 当前工作目录下的 `web` | 已构建 Web 客户端目录 |

修改 Compose 环境变量后执行 `docker compose up -d`。签名密钥需要稳定保存，否则已有会话会失效。数据目录中的账号、进度和笔记不能靠重新扫描书籍恢复。

默认不信任客户端传来的 `X-Forwarded-*`。使用反向代理时，必须在 `TRUST_PROXY` 中明确列出代理地址，并让代理覆盖转发头，否则限流会按代理自身的 IP 聚合，HTTPS 同源识别也无法使用转发后的协议和主机。不要把所有客户端可直接访问的网段列为可信代理。

认证接口内置限流：登录每 IP 每分钟 60 次，同一 IP 和用户名每分钟最多 10 次连续失败（成功后清零）；注册每 IP 每 10 分钟 5 次；刷新每 IP 每分钟 240 次；修改和重置密码每 IP 每 10 分钟 20 次。密码派生运算同时最多执行 4 个，超限返回 `429` 和 `Retry-After`。限流状态为单进程内存状态，重启会清空，多副本部署需在网关增加共享限流。

## HTTPS 与反向代理

局域网可直接访问 `http://<服务器IP>:5888`。对公网提供服务时使用 HTTPS，保护登录凭据和访问令牌。

例如 Caddy 与 reader 运行在同一台主机上时：

```caddyfile
reader.example.com {
    reverse_proxy 127.0.0.1:5888
}
```

在「我的 → 服务配置 → 登录与服务访问」中设置对外服务地址为 `https://reader.example.com`。如果 Caddy 也在容器中，代理地址应改为容器网络中 reader 的服务地址。

前后端分开部署时，在「登录与服务访问」中设置允许的浏览器来源为 Web 客户端的实际来源。书源搜索采用 Streamable HTTP，代理需要持续转发 `text/event-stream`；不要把搜索响应缓冲到完成后才返回。没有公网 IP 时也可用 VPN 或隧道连接服务。

## HTTP 朗读

优先使用 Android 系统语音或浏览器 `speechSynthesis`。需要 HTTP 语音时，进入「我的 → 服务配置 → HTTP 朗读」，填写合成接口、认证令牌和可选音色列表地址，启用后检测连接、试听并保存。请求超时和音频缓存上限也在此设置。

reader 代理语音请求，不内置合成模型。上游接口需兼容项目的请求协议；不能仅凭服务名称判断是否兼容，详见 [TTS API](api.md)。地址必须从 reader 容器内可达，容器内的 `localhost` 指容器自身。

## 故障排查

### 启动时报数据目录不可写

先看 `docker compose logs --tail=100 reader`。如果是 `/data/token.secret`、数据库或缓存目录的 `EACCES`：

1. 检查 `/data` 没有被只读挂载，且有可用空间。
2. 若设置了 `user:`、`--user` 或替换了入口脚本，需要自行保证该用户可写数据目录。
3. 运行 `docker compose run --rm --no-deps --entrypoint id reader reader` 查看镜像中 `reader` 用户的 UID/GID，再在宿主机修正该数据目录的属主或 ACL；自定义运行用户时以该用户为准。
4. NFS、SMB 或 NTFS 需按共享文件系统的权限机制配置，不能只依赖 `chown`。

设置 `READER_TOKEN_SECRET` 只能省去密钥文件写入，不能替代数据库和缓存所需的写权限。

### 文件管理返回 `READ_ONLY_MOUNT`

检查卷是否为 `:ro`。改用 `:rw` 并重新创建容器后，还需确认服务进程对目标目录有写权限。管理员在文件管理页上传，普通成员在书库页上传书籍；改名、移动、删除和新建目录仅限管理员。

### 页面打开但看不到书

确认挂载目录中的文件对服务进程可读，格式受支持，并等待下一次自动检查（默认 60 秒，见「扫描设置」）；管理员也可调用 `POST /api/v1/library/scan` 立即扫描。扫描器跳过 `.git`、`@eaDir`、`#recycle` 等目录，不跟随符号链接；可在书库文件页核对实际目录。

## 影音媒体库

本地电影、剧集、音乐和有声书目录单独挂载到容器（建议只读），在「我的 → 媒体库」中填写容器路径。直接运行服务端时填写本机绝对路径；媒体根目录不要使用 DATA_DIR。普通用户只可访问已授权的库，扫描、刮削与资料编辑由管理员操作。

官方镜像包含 ffprobe 和 ffmpeg。本机启动时将二者加入 PATH，或设置 MEDIA_FFPROBE_PATH / MEDIA_FFMPEG_PATH 为可执行文件路径。ffprobe 用于时长、编码、标签和章节，ffmpeg 用于内嵌资源提取，均不提供转码。

在线匹配在「我的 → 服务配置」的 TMDB 和 MusicBrainz 分类中配置令牌、API Key、应用标识与联系地址。可测试连接、调整资料语言并保存，无需重启。本地 NFO 和标签读取不依赖在线凭据。

OpenList 连接信息在建库界面设置，无需本地挂载；服务端必须能访问 OpenList 和其下载源。远端音乐和有声书的内嵌资料仅在设置 `MEDIA_REMOTE_AUDIO_METADATA=true` 后读取，某些驱动需要 OpenList Web 代理。配置与限制见 [OpenList 接入](media-openlist.md)。

影音使用独立 media.db；阅读与账号使用 reader.db。备份整个 DATA_DIR，成对恢复，见[备份指南](backup.zh-CN.md)。

### 影音不可用或无法播放

阅读健康检查成功不代表影音已就绪。MEDIA_STARTING 表示正在准备，稍后重试；MEDIA_UNAVAILABLE 需检查服务日志与数据目录。扫描失败时查看任务错误，检查路径、权限或 OpenList 连接后重新扫描。

能显示资料但无法播放时，检查浏览器对媒体容器及编码的支持、下载源连通性和 Range 响应。当前没有转码；OpenList 驱动特定请求头问题可按其配置启用 Web 代理。不要删除 media.db 作为修复方式。
