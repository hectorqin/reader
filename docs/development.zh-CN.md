# 开发指南

[项目首页](../README.zh-CN.md) · [文档中心](README.md) · [English](development.en.md)

## 环境

- Node.js 22 及以上（`server/package.json` 的 `engines`），推荐 24，与当前容器和 CI 保持一致；服务端使用内置 `node:sqlite`，TypeScript 通过 `tsx` 直接运行。
- npm、Git；服务端和 Web 各有独立 `package.json` 与锁文件，根目录 `package.json` 只放仓库级工具（Prettier 与 git 钩子）。
- UI 评审需要 Chromium。
- 构建 Android 另需 JDK 17+、Android SDK 35、Build Tools 35.0.1；Web 资源构建脚本需要 POSIX shell（Windows 可使用 Git Bash 或 WSL）。

以下命令从仓库根目录执行。

## 安装依赖

```sh
npm ci                  # 仓库根目录：Prettier 与 git 钩子（husky、lint-staged）
npm ci --prefix server
npm ci --prefix web
```

根目录 `package.json` 只放仓库级工具。在根目录执行 `npm ci` 会安装两个 git 钩子：

- **pre-commit**：用 Prettier 格式化暂存文件（`.prettierrc.json`：2 空格缩进、单引号、分号、行宽 120；CSS 保留双引号）。Markdown 不做重排。
- **commit-msg**：要求 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/) 格式 `<type>(<scope>): <subject>`，type 为 `feat fix perf refactor style test docs build ci chore revert` 之一，标题不超过 100 字符；合并与回滚提交直接放行。

全量格式化用 `npm run format`，与 CI 相同的检查用 `npm run format:check`。编辑器请启用 `.editorconfig`。

界面评审使用 Chromium，在 Web 目录安装：

```sh
cd web
npx playwright install chromium
```

Linux CI 可使用 `npx playwright install --with-deps chromium` 安装所需系统库。也可设置 `CHROME_PATH` 指向现有 Chrome/Chromium。

## 启动开发服务

在仓库根目录开两个终端。使用测试书库，不要把数据目录放进书库里（`DATA_DIR` 位于 `BOOKS_DIR` 内时服务端拒绝启动）。

Linux/macOS：

```sh
mkdir -p /tmp/reader-dev-books /tmp/reader-dev-data
BOOKS_DIR=/tmp/reader-dev-books DATA_DIR=/tmp/reader-dev-data npm run dev --prefix server
```

PowerShell：

```powershell
$env:BOOKS_DIR = Join-Path $env:TEMP 'reader-dev-books'
$env:DATA_DIR = Join-Path $env:TEMP 'reader-dev-data'
New-Item -ItemType Directory -Force -Path $env:BOOKS_DIR, $env:DATA_DIR | Out-Null
npm run dev --prefix server
```

第二个终端：

```sh
npm run dev --prefix web
```

访问 `http://localhost:5174`。Vite 默认把 `/api` 代理到 `http://127.0.0.1:5888`；通过 `READER_SERVER` 环境变量可调整代理目标。

## 检查与测试

按修改范围执行，以下是各模块入口：

```sh
npm run typecheck --prefix server
npm test --prefix server
npm run build --prefix server

npm run typecheck --prefix web
npm test --prefix web
npm run build --prefix web
```

不要把历史测试数量当作当前验证结果。

运行单个测试：

```sh
# 服务端（node:test），可加 --test-name-pattern="..." 过滤
cd server && npx tsx --test test/media-api.test.ts

# Web 大多数测试使用 Vitest
cd web && npx vitest run test/foo.test.ts
# 少数为 node:test 编写的文件（api、asset-url、windowed-toc）
cd web && npx tsx --test test/windowed-toc.test.ts
```

Web 有两套测试运行器：`npm test` 先跑 Vitest，再用 `tsx --test` 跑上述 node:test 文件；这些文件在 `web/vite.config.ts` 中被 Vitest 排除。新增 node:test 文件时，要同时加入 `test` 脚本和 Vitest 的 `exclude` 列表。Web 测试会引用服务端代码，运行前两端都需要 `npm ci`。

### UI 评审

UI 评审在真实 Chromium 中通过 CDP 截图并测量；浏览器缺失时按上面的步骤准备环境。评审脚本位于 `web/tools/ui-review/`，截图和报告写入被 Git 忽略的 `artifacts/ui-review/`；不要把一次运行的截图提交到 `docs/`。

| 命令 | 内容 | 输出 |
| --- | --- | --- |
| `npm run ui:review --prefix web` | 先构建，再评审应用各屏 | `artifacts/ui-review/react-app/`，结果在 `verification.json` |
| `npm run ui:review:only --prefix web` | 同上，但复用已有 `web/dist`（CI 使用） | 同上 |
| `npm run ui:review:reader --prefix web` | 阅读器场景；不自动构建，需先 `npm run build` | `artifacts/ui-review/reader/` |
| `npm run ui:review:footnote --prefix web` | 先构建，再检查脚注原处预览、书后注与书内片段链接不改路由 | `artifacts/ui-review/footnote/` |
| `npm run ui:review:ai --prefix web` | 先构建，再走一遍选区 →「问AI」→ 翻译与提问 | `artifacts/ui-review/ai-assist/` |
| `npm run ui:review:focus --prefix web` | 先构建，再检查专注模式：默认关、章首/中部/章末的焦点段落、↑↓、刷新后保留、翻页模式不提供 | `artifacts/ui-review/focus-mode/` |
| `npm run ui:review:images --prefix web` | 先构建，再检查图片查看器：点开、左右切换、双击缩放、拖动不出边、关闭后位置不变 | `artifacts/ui-review/image-viewer/` |
| `npm run ui:sources --prefix web` | 先构建，再走书源流程；需已安装服务端依赖 | `artifacts/ui-review/sources/` |
| `npm run ui:review:en --prefix web` | 先构建，再以英文界面（`en-US` 浏览器）在 390×844 与 1280×800 下评审：先验证语言选择本身，再检查 37 个页面/面板（75 项）无横向滚动、横排控件不重叠且不超出边缘、可见文本无残留中文（API 响应中的夹具数据除外，见 `tools/ui-review/residual-chinese.mjs`） | `artifacts/ui-review/english-layout/`，结果在 `verification.json` |
| `npm run ui:review:en:only --prefix web` | 同上，但复用已有 `web/dist` | 同上 |

可用 `UI_REVIEW_DIR` 改变输出目录。布局改动后运行评审并查看截图。评审不模拟安全区，贴边栏位需另用 CDP `Emulation.setSafeAreaInsetsOverride` 检查。

存量评审脚本断言的是中文界面。无头 Chromium 默认报告 `en-US`，而界面默认跟随系统语言会因此切到英文，所以每个评审浏览器都带上 `web/tools/ui-review/locale.mjs` 导出的 `REVIEW_BROWSER_ARGS`（`--accept-lang=zh-CN`）启动。新增评审脚本时同样传入；只有 `ui:review:en` 显式使用英文。

### 界面语言（i18n）

Web 界面支持简体中文与英文，方案与守卫见 [多语言（i18n）技术方案](i18n.md)。

- **`web/src/` 中禁止新增裸中文。** 所有界面文案都放进 `web/src/shared/i18n/locales/` 的强类型字典：新增词条时**同时**在 `zh-CN/` 和 `en/` 的对应域文件中添加（键名、`{占位符}` 完全一致）。类型以 `zh-CN` 为准，`en` 缺键或参数写错会让 `npm run typecheck --prefix web` 失败。
- **从 `web/src/shared/i18n/index.ts` 导入。** React 组件用 `const { t } = useI18n()`；命令式代码直接导入 `t()`，并通过 `subscribeLocale()` 在切换语言时重绘（销毁时取消订阅）。句中要嵌入链接或 `<code>` 时用 `tParts()`（不要拼 HTML）；服务端错误用 `formatApiError()` 按 `code` 本地化；日期、数字用 `formatDate()` / `formatNumber()` / `formatRelativeTime()`，不要手工拼接。
- **文案要能跟随切换。** 不要把翻译好的字符串存进 React state、Zustand 或模块常量；保存键或解析函数，渲染时再调用 `t()`。展示给读者的错误抛 `LocalizedError`（`web/src/formats/localized-error.ts`），留在屏幕上的失败提示也会随语言切换。
- **`npm test --prefix web` 内置 `test/i18n.test.ts`。** 它检查两份字典键集合与占位符一致、英文字典除语言名外不含中文、已登记的错误码都有文案，以及 `web/src/` 中注释以外不出现中文。不属于界面文案的中文放进两张简短的豁免表：`TEXT_PATTERN_FILES`（解析文本格式的正则）或 `TEXT_DATA_FILES`（数据表），两张表只减不增。
- **检查英文版式**：改动布局或文案后运行 `npm run ui:review:en --prefix web`。英文通常更长，按钮文案保持简短，并确认 390px 宽的手机上不出现横向滚动。
- **服务端与 Android。** 服务端返回稳定的错误 `code` 和结构化字段（如 `noticeCode`），不直出界面文案；AI 接口读取 `Accept-Language`。Android 外壳文案位于 `android/app/src/main/res/values/strings.xml`（英文）与 `values-zh-rCN/strings.xml`，`StringResourcesTest` 要求两者键与占位符一致。

### 图标

图标统一在 `web/src/ui/icon.tsx` 的 `ICONS` 中把名称映射到 Lucide 图标（使用本项目自己的英文名，`test/icons.test.ts` 会拒绝借用其他图标集的名称，也只允许这个文件引入 `lucide-react`）。规则见 `docs/ui.md` §1。

## 持续集成与发布

- GitHub Actions `.github/workflows/ci.yml`：每个 PR 和每个分支的 push 都会运行。格式检查任务在根目录执行 `npm run format:check`；服务端与 Web 分别执行 install → typecheck → test → build；另有 UI 评审（复用 Web 产物，截图作为制品保留），以及 Android 的 `check-shell.sh`、Web 资源打包校验，以及 debug 与 release APK（制品 `reader-android-apk` / `reader-debug-apk`，文件名 `reader-pro-<版本>.apk`；版本取发布标签，否则取 `git describe`）。
- `.github/workflows/release.yml`：只在推送 `v*` 标签或手动运行时触发，先跑 CI，再在 amd64 与 arm64 原生 runner 上构建镜像并发布到 Docker Hub `hectorqin/reader-pro`。标签发布 `x.y.z`、`x.y`、`latest` 与 `sha-*`；手动运行发布分支名与 `sha-*`。标签发布还会创建 GitHub Release：说明由 `scripts/release-notes.mjs` 按上一个 `v*` 标签以来的 Conventional Commits 分类生成（标题与安装说明为中英双语，提交标题保持原文；附注标签的说明放在最前，版本亮点可在其中用中英双语写），附件为 release APK、`reader-web-<版本>.zip` 与 `SHA256SUMS.txt`；带后缀的标签（如 `v1.3.0-rc.1`）标记为预发布。需要仓库机密 `DOCKER_USERNAME`、`DOCKER_PASSWORD`；设置了 `ANDROID_KEYSTORE_BASE64`（`.jks` 的 base64）、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`（可选 `ANDROID_KEY_PASSWORD`）时 APK 用该密钥签名（`sh scripts/android-signing-secrets.sh` 会生成 keystore 并用你的 `gh` 登录设置这些机密，生成的目录务必备份），否则用 runner 临时生成的 debug 密钥（这样的 APK 之间不能覆盖升级）。`main` 是长期开发分支，push 到 `main` 不会发布。

## 构建与运行

### 单容器镜像

```sh
docker build -f server/Dockerfile -t reader:local .
```

构建上下文必须是仓库根目录，镜像会同时构建 Web 和服务端。可执行 `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build` 使用源码部署；后续管理也保留两个 `-f` 参数。

### 不使用容器

先执行两端的 `npm run build`，再从仓库根目录启动：

```sh
BOOKS_DIR=/tmp/reader-dev-books DATA_DIR=/tmp/reader-dev-data WEB_DIR="$PWD/web/dist" npm start --prefix server
```

PowerShell 中先设置 `$env:BOOKS_DIR`、`$env:DATA_DIR`，并将 `$env:WEB_DIR = (Resolve-Path 'web/dist').Path`，再运行 `npm start --prefix server`。`WEB_DIR` 需要指向产物目录，服务端不会自动猜测另一个项目中的 `web/dist`。

### Android

从仓库根目录构建 Web 资源，再构建 APK：

```sh
sh android/scripts/build-web-assets.sh
cd android
./gradlew :app:assembleDebug
```

Windows 原生终端使用 `gradlew.bat`。产物为 `android/app/build/outputs/apk/debug/app-debug.apk`。可通过 `-PdefaultServerUrl=http://nas.local:5888` 预设地址；未预设时由用户填写服务地址并登录。编译 APK 不等于完成真机阅读验证。

不需要 JDK 的检查：

```sh
sh android/scripts/check-shell.sh        # 包名、导入、JS 桥接契约、渲染模式词表
sh android/scripts/verify-web-assets.sh  # 在 build-web-assets.sh 之后，确认 Web 资源会被打进 APK
```

`check-shell.sh` 只把带 `@JavascriptInterface` 的方法算作桥接方法，并要求每个都在 `web/src/android-bridge.d.ts` 中声明（方法语法，可选方法写作 `name?(): T`）。外壳说明见 [android/README.md](../android/README.md)，契约见 [android/contract.md](../android/contract.md)。

## 代码导览

| 目录 | 责任 |
| --- | --- |
| `server/src/config`、`db`、`lib` | 运行时配置、SQLite schema 和访问层、路径约束（`lib/paths.ts`） |
| `server/src/indexer` | 文件格式、扫描、身份与元数据 |
| `server/src/services`、`http` | 业务服务、API、鉴权和资源交付 |
| `server/src/media` | 影音目录、扫描、资料与播放服务 |
| `web/src/app` | 运行时装配、Provider、哈希路由与懒加载页面（`app/router/lazy-pages.tsx`） |
| `web/src/features` | 按领域划分的页面与组件；`features/media` 为影音页面、服务与播放器 |
| `web/src/shared` | 跨领域的查询、状态、主题、多语言（`shared/i18n/`）与 UI |
| `server/src/sources` | 本地书库、OPDS 与进程型扩展插件 |
| `web/src/formats` | EPUB、TXT、漫画等格式处理 |
| `web/src/ui`、`styles` | 共享交互、命令式阅读舞台和阅读样式 |
| `web/src/core`、`store` | 平台能力、同步、离线存储 |
| `android/app/src/main/java/com/htmake/readerpro` | Android Activity、WebView、原生图片、语音桥接与 Media3 播放 |

应用界面使用 React 19 和 React Router（仅哈希路由），服务端数据使用 React Query，共享客户端状态使用 Zustand；阅读内容布局与测量由命令式阅读舞台管理。基础交互组件为项目自有组件（`web/src/ui/toolkit.tsx`、`sheet.tsx`、`action-menu.tsx` 等，Mantine 已移除），图标使用 Lucide React 和项目自有图标字体，书籍样式通过 Shadow DOM 隔离。Web 产物固定入口为 `assets/client.js`、单一样式表，不常用的页面拆为懒加载分块；同一产物由服务端和 Android 共同使用。详细取舍见[架构文档](architecture.md)和[界面规范](ui.md)。

## 贡献流程

影音开关的隔离浏览器回归入口为 `npm --prefix web run ui:review:features`（在仓库根目录运行），使用生产构建与临时数据，不需要连接已部署实例。覆盖范围与产物见[影音验证](media-validation.md)。

1. 描述问题、复现步骤和期望行为；日志、书源及示例请移除凭据。
2. 将修改限制在相关模块，参考已有错误语义和测试方式。
3. 为行为变更补充适当的回归验证；纯文档修改检查链接、命令和示例即可。
4. 提交变更时说明改动、验证方式和已知限制。
5. 提交信息使用 Conventional Commits（如 `fix(web): 刷新后保持书架页码`）；上述钩子会自动格式化代码并检查提交信息。

API 详见 [API 文档](api.md)；影音边界见[模块架构](media-implementation.md)，验证入口见[影音验证](media-validation.md)。
