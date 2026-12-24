# Loots Finder Web

简体中文 | [English](README.en.md)

Loots Finder Web 是一个面向 Minecraft Java 版玩家的定种地图工具，桌面端和移动端浏览器均可使用。输入世界种子和游戏版本后，可以在浏览器里查看主世界、下界与末地的群系和结构分布，筛选特定战利品，并保存或分享当前地图会话。

它是**纯静态、无后端的网页**：根目录的 [`index.html`](index.html) 就是完整应用，不是跳转页。界面、地图计算和存档都在浏览器内完成；根目录的 `index.html` 可以直接双击打开，也可以把同一套文件部署到任意静态托管。

## 快速开始

### 直接打开根目录的 index.html

- **Windows**：双击 [`index.html`](index.html)，或双击 [`open.bat`](open.bat) 用默认浏览器打开；想明确使用 Firefox 可双击 [`open-firefox.bat`](open-firefox.bat)。
- **macOS / Linux**：打开 [`index.html`](index.html)，或执行 `./open.sh`。
- 不需要安装客户端、Node.js、Java 或本地后端，也不需要联网下载 WASM。直接打开时页面使用 `file://`，计算引擎在页面主线程运行（单线程）；现代 Chrome / Edge / Firefox 均可运行。

直接打开时，WASM 已内嵌在 [`wasm/aio_engine.js`](wasm/aio_engine.js) 中，地图图标也内嵌在前端脚本里，因此不受 `file://` 的外部模块、Worker 跨源或图片污染画布限制。首次打开需要解析约 3 MB 的脚本，通常一两秒内显示地图。

**Microsoft Edge 增强安全性提示**：Edge 开启“增强你的网页安全性”后会禁用 JIT，让 WebAssembly 改用解释器，地图加载可能从数秒变成一两分钟。页面在 Edge 中启动时会用一个小型 WASM 基准探测这种模式；确认后会从页面顶部居中弹出一行提示，**10 秒后自动淡出消失**，其他浏览器或普通模式的 Edge 不会出现该提示。即使主线程正在等待解释器完成计算，淡出动画仍由合成线程按 10 秒时间线执行。如看到提示，可在 Edge 设置中关闭“增强你的网页安全性”，或换用 Firefox / Chrome。

### 通过 HTTP 本地预览（引擎在后台 Worker 中运行）

```powershell
npm start                  # 启动并自动打开 http://127.0.0.1:4173/
npm run serve              # 只启动服务，不打开浏览器
npm run serve -- --port 4180 --no-open
```

也可以双击 [`start.cmd`](start.cmd)，或使用任意静态文件服务器指向仓库根目录，例如 `python -m http.server 4173`。这一步的 Node.js 只用于启动静态预览服务，线上运行不需要。

通过 HTTP(S) 访问时，页面使用 [`aio-worker.js`](aio-worker.js) 中的 Web Worker：WASM 仍在单个 Worker 内单线程计算，但不会阻塞界面交互，加载地形、战利品等重任务时页面更流畅。如果浏览器无法创建 Worker，页面会自动回退到主线程引擎，不会直接报错退出。

### 部署到静态网站 / GitHub Pages

将根目录中的运行时文件按原相对路径上传到任意静态站点（Nginx、Apache、Caddy、GitHub Pages、Cloudflare Pages、Netlify、对象存储等）即可，访问站点根地址会直接进入应用：

```text
index.html
web-bridge.js
aio-worker.js
assets/          # 界面脚本与样式
wasm/            # 单文件、已内嵌 WASM 的引擎脚本
icons/           # 结构图标（前端脚本中也已内嵌一份作为绘制来源）
icon.png
```

托管注意事项：

- 请把站点发布在域名或子路径根目录时保持这些文件的相对位置；页面按当前目录解析资源，GitHub Pages 项目站点（`https://用户名.github.io/仓库名/`）也可以直接使用。
- 服务器应给 `.js` 返回 JavaScript 类型。HTTP 下 `wasm/aio_engine.js` 通过 `data:application/wasm` 自行实例化，不需要单独上传或配置 `.wasm` 文件。
- 不需要 COOP、COEP、SharedArrayBuffer 或任何特殊响应头，也没有 `/api`、数据库或远程计算。

GitHub Pages 若直接发布 `main` 分支根目录，根目录的 [`index.html`](index.html) 就是应用，无需旧版的 `web/` 子目录或跳转。使用仓库自带的 **Deploy GitHub Pages** 工作流时，Actions 同样上传仓库根目录作为站点。

## 使用方法

1. **选择世界**：在左侧选择游戏版本、填写世界种子，并选择维度和采样 Y。大型生物群系、坐标网格等选项也在这里设置。
2. **浏览地图**：在地图上拖动平移，用滚轮或右上角的 `+`、`−` 缩放。右侧坐标栏可输入坐标前往，也可以粘贴 `/tp` 或 `(x, z)` 形式的文本后解析。
3. **选择图层**：左侧按主世界、下界、末地列出结构与地物。勾选后会在地图上显示对应图标；部分地下结构需要放大到一定程度才会显示。
4. **查看地形**：把地图放大到 1 格 = 1 像素后，可开启“展示地形”查看真实地表和洞穴层。地形着色计算量较大，加载时会比普通群系图慢一些。
5. **查找战利品**：放大地图后开启“展示战利品”，可按杂项、模板、唱片、陶片筛选。带有目标内容的箱子或方块会显示标记，点击结构或标记可查看详情。
6. **调整配色**：右侧色板可以展开群系列表、修改单个群系颜色、按大陆性或温度分组，也可以一键恢复默认或整体变暗。
7. **保存与迁移**：世界、视图、主题和图层设置会自动保存。需要备份或分享时，使用“导出会话文件”；在新浏览器或另一台设备上使用“导入会话文件”即可恢复。自定义配色也可以单独导入或导出。

### 手机与平板

窄屏下地图会占满工作区，顶部提供“地图”“设置”“配色”三个入口：

- 点“设置”或“配色”会从屏幕底部打开对应面板；点面板右上角的 `×`、面板外的遮罩，或顶部的“地图”即可收起。
- 在地图上**单指拖动**可平移，**双指捏合**可缩放，**双击**可放大两倍。右上角的 `+`、`−` 按钮也可用于缩放。
- 在“配色”面板输入坐标并点“前往”后，面板会自动收起，直接显示目标位置。
- 触控按钮、输入框和色块已按手指操作放大；界面会适配屏幕旋转与刘海/手势条安全区。在哔哩哔哩 App 内打开时，会读取 Toy SDK 返回的 `safeArea`，给页面顶部和底部留出空白，避免顶栏被胶囊按钮挡住。发布页的手机预览拿不到这组 App 接口，页面会按预览框顶部胶囊区域自行留白。

## 数据与隐私

- 所有地图、结构和战利品计算都在当前浏览器内进行，服务器不会收到种子、坐标或会话内容。页面会加载哔哩哔哩 Toy JS SDK，仅用于读取 App 容器安全区；地图数据仍不外发。
- 自动保存使用当前站点（直接打开时为当前 `file://` 页面）在当前浏览器里的本地存储。更换浏览器、设备或清除站点数据后不会自动同步，请先导出会话文件。
- 点击“导出”会由浏览器下载 JSON 或 `.colormap` 文件；“导入”通过文件选择器读取本地文件。

## 常见问题

**用 Firefox 打开后地址栏已显示本地路径，但标签页仍是“新建标签页”或空白？**

这通常只是地址被填入了地址栏、还没有真正提交。按 **Enter**，或点击地址栏下拉建议中的 **访问 / Visit**，页面就会加载；也可以直接双击 [`open-firefox.bat`](open-firefox.bat)，它会明确把根目录 `index.html` 作为参数交给 Firefox。已在 Firefox 162 的普通用户配置中实测：提交地址后完整 UI、地图与图标正常显示，按 F5 刷新后也正常。

**直接双击 `index.html` 后白屏或提示加载失败？**

请确认打开的是仓库根目录的 [`index.html`](index.html)，并且同目录下的 `web-bridge.js`、`assets/`、`wasm/aio_engine.js` 等文件按原相对位置存在且完整。不要把单个 `index.html` 单独复制到别处。若浏览器被策略限制访问本地文件或本地存储，可改用 `npm start` / [`start.cmd`](start.cmd) 通过本机 HTTP 打开。

**直接打开和通过 HTTP 打开有什么区别？**

计算内核都相同，均为单线程 WASM。直接打开 `file://` 时，Chrome 不允许页面启动外部 Worker，引擎会自动在页面主线程运行；群系图、种子切换、会话保存等均可正常使用，只有加载很重的地形时可能短暂占用主线程。通过 HTTP 打开时引擎放进专用 Web Worker，界面保持流畅。在浏览器开发者工具中查看 `window.__AIO_WASM__.transport`，会显示 `main-thread-wasm` 或 `web-worker-wasm`。

**Edge 加载极慢，页面顶部出现“检测到 Microsoft Edge 增强安全性”的一行提示？**

这是 Edge 的增强安全性模式在用 WebAssembly 解释器执行计算引擎，并非文件缺失。请按提示关闭该功能或换用其他浏览器。探测结果也记录在 `window.__AIO_EDGE_SECURITY__`（包含 `likelyEnhancedSecurity`、`wasmMs`、`jsMs` 等），便于排查；提示本身不会阻塞页面操作。

**为什么有些图层开关找不到？**

部分图层只在足够近的缩放级别显示。例如地形叠加需要达到 1:1；继续放大后，战利品图层和详细标记选项才会出现。

**地形为什么比群系图慢？**

WebAssembly 引擎以单线程方式运行，不要求特殊的跨源隔离配置。地形需要计算大量高程和洞穴数据，所以首次显示会比普通群系色块慢；已经看过的瓦片会缓存在页面中。

**我的会话会同步到其他设备吗？**

不会。自动保存仅限当前浏览器和当前站点。请使用会话导出/导入功能迁移数据。

**这个工具支持基岩版吗？**

不支持。它面向 Minecraft Java 版 1.18.2–26.4 的种子与结构生成规则。原版引擎对个别战利品位置与内容的已知精度限制也会原样保留。

## 技术概览

- 根目录 [`index.html`](index.html) 直接加载经典脚本（非 ES Module）和独立样式；无需跳转、服务器端渲染或构建步骤即可使用。
- 地图界面基于原版 Loots Finder 前端，保留主题、中文/English 切换、桌面三栏布局、移动端底部面板及鼠标/触控操作。
- 地图与战利品计算由原版 `cubiomes + loots` C/C++ 引擎完成，编译为 WebAssembly；运行时把 2,267,280 字节的 WASM 以 base64 内嵌到 [`wasm/aio_engine.js`](wasm/aio_engine.js)，无需 `fetch` 或额外 `.wasm` 文件。
- [`web-bridge.js`](web-bridge.js) 提供统一 RPC：HTTP(S) 下转发给 [`aio-worker.js`](aio-worker.js) 中的独立 WASM 实例；`file://` 下或 Worker 创建失败时，自动切换到页面主线程的同一份 WASM，并按顺序执行请求。
- [`upstream/src/edge-security.ts`](upstream/src/edge-security.ts) 仅在 Microsoft Edge 的 User-Agent 下运行一个 3000 万次整数循环的极小 WASM 基准，并与等价 JavaScript 循环对比耗时；解释器模式下 WASM 既明显偏慢、耗时比又落在特征区间时判定为增强安全性，从页面顶部居中显示一条 10 秒后自动淡出的单行 `role="status"` 警告。
- 结构图标由前端源码通过 Vite `?inline` 导入为 data URL；在 `file://` 下绘制到地图也不会污染 Canvas，因此读取像素和截图仍可用。
- 页面不包含本地后端或原生可执行文件。可选的 Node 脚本只用于本地预览、前端/WASM 重建和测试。

## 开发与重建

仅修改前端或引擎源码时才需要以下步骤；直接打开、部署和普通使用都不需要执行。

```powershell
# 安装开发依赖（Vite、TypeScript）
npm install --include=dev

# 前端：从 upstream/src 构建到根目录 assets/，并更新根目录 index.html 的哈希文件名
npm run build:web

# WASM 引擎：从 wasm-native 构建，再内嵌成单文件 wasm/aio_engine.js
# 需要已激活的 Emscripten SDK，以及 CMake、Ninja、Node.js
$env:EMSDK = 'C:\path\to\emsdk'; $env:EM_CONFIG = "$env:EMSDK\.emscripten"
npm run build:wasm
```

`npm run build:web` 使用 Vite 生成单个前端 chunk 与独立 CSS，并验证该 chunk 可被经典脚本解析器编译，随后用 `<script defer>` 写入根目录 `index.html`。`npm run build:wasm` 先得到 Emscripten 的胶水 JS 与 `.wasm`，再由 [`scripts/embed-wasm.mjs`](scripts/embed-wasm.mjs) 把 `.wasm` 以 `data:application/wasm;base64,...` 写入胶水并删除中间 `.wasm` 文件。

### 测试

```powershell
npm test                   # 根站点结构检查 + WASM ABI/原生一致性测试
npm run test:file          # Chrome、Edge、Firefox 的 file:// 渲染 + JITless Edge 的警告显示/自动收起测试
npm run test:edge-security # 单独运行 Edge 增强安全性探测与一行提示生命周期测试

# 无头 Firefox：完整 UI/Worker/地形/导入导出回归 + 地图修复回归 + 三浏览器 file:// 与 Edge 警告测试
$env:LOOTS_HEADLESS = '1'
npm run test:browser
```

`test:file` 自动查找本机 Chrome、Edge 和 Firefox（也可分别用 `LOOTS_CHROME_PATH`、`LOOTS_EDGE_PATH`、`LOOTS_FIREFOX_PATH` 指定）；某个浏览器未安装时只跳过对应项。Chromium 系浏览器通过无头 DevTools 协议测试，Firefox 通过自带的 Marionette 测试。`test:edge-security` 以 `--jitless --edge-wasm-jitless` 启动隔离的无头 Edge 来模拟增强安全性，验证能探测到该模式、提示在页面顶部居中单行显示，并在约 10 秒后自动淡出移除；普通 Edge/Chrome/Firefox 的测试则验证不会误弹提示。所有报告、截图、下载文件和临时配置都写入已被 Git 忽略的 `test-results/` 或系统临时目录，并在测试结束后清理临时配置，不影响日常浏览器数据。

为控制整包体积，仓库目录不保留 `node_modules/`、`test-results/`、`.idea/`、`.vscode/` 等依赖、编辑器缓存或测试产物；运行页面不需要这些内容。只有执行 `npm run build:web` 重建前端前才需要运行 `npm ci` 恢复 Vite 开发依赖；单元测试和浏览器测试只依赖 Node.js 与本机浏览器，测试报告和截图由测试按需写入 `test-results/`。

### 目录说明

| 路径 | 用途 |
| --- | --- |
| `index.html` | 完整应用入口；可直接 `file://` 打开，也是静态站点首页 |
| `assets/` | Vite 生成的哈希命名前端 JS/CSS |
| `wasm/aio_engine.js` | Emscripten 胶水 + 内嵌 WASM 的单文件引擎 |
| `web-bridge.js` | 浏览器宿主适配、Worker/主线程 RPC、文件选择/下载/本地会话 |
| `aio-worker.js` | HTTP 下的专用 Worker 引擎宿主 |
| `icons/`, `icon.png` | 结构图标源文件与站点图标 |
| `open.bat`, `open-firefox.bat`, `open.sh`, `start.cmd` | Windows/macOS/Linux 直接打开（含指定 Firefox）或本地预览的便捷脚本 |
| `upstream/src/` | 上游派生的地图界面源码（含本次浏览器适配） |
| `wasm-native/` | cubiomes + loots 的 WASM 引擎源码与构建配置 |
| `scripts/` | 前端/WASM 构建、WASM 内嵌和可选静态预览服务 |
| `tests/` | 引擎一致性测试、站点结构测试与真实浏览器端到端测试 |
| `.github/workflows/pages.yml` | 将仓库根目录发布为 GitHub Pages 的工作流 |

## 许可与致谢

本项目沿用上游 **GNU GPL v3.0-only** 许可。原版 Loots Finder、界面资源、图标及 cubiomes/loots 引擎的版权归 SunnySlopes 及上游贡献者所有；WebAssembly 移植、浏览器桥接与测试代码同样按 GPLv3 提供。详见 [`LICENSE`](LICENSE) 与 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。

- [Loots Finder](https://github.com/SunnySlopes/LootsFinder)
- [cubiomes](https://github.com/xpple/cubiomes)
- [Emscripten](https://emscripten.org/)
