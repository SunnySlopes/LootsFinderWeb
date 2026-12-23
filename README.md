# Loots Finder Web

简体中文 | [English](README.en.md)

Loots Finder Web 是一个面向 Minecraft Java 版玩家的定种地图工具，桌面端和移动端浏览器均可使用。输入世界种子和游戏版本后，可以在浏览器里查看主世界、下界与末地的群系和结构分布，筛选特定战利品，并保存或分享当前地图会话。

它是**纯静态网页**：界面、地图计算和存档都在浏览器内完成，不需要安装客户端、运行本地后端或连接在线计算服务。

## 快速开始

### 直接使用已部署的网站

用现代桌面或移动浏览器打开站点即可，无需安装任何软件或注册账号。第一次打开会加载地图引擎，请稍等片刻。

### 部署自己的站点

将本目录 [`web/`](web) 中的全部文件上传到任意静态网站托管，然后访问对应网址即可。页面使用相对路径加载脚本、图标和 WASM，因此既可以放在站点根路径，也可以放在子目录。

适合的托管方式包括 Nginx、Apache、Caddy、GitHub Pages、Cloudflare Pages、Netlify、对象存储静态站点等。服务器只需提供静态文件，无需 Node.js、PHP、数据库或其他后端。

需要上传的内容：

```text
web/
├─ index.html
├─ web-bridge.js
├─ aio-worker.js
├─ assets/          界面脚本与样式
├─ wasm/            WebAssembly 引擎
├─ icons/           结构图标
└─ icon.png
```

托管注意事项：

- 请通过 HTTP 或 HTTPS 访问，不要直接用 `file://` 双击打开页面。
- 服务器应给 `.wasm` 返回 `application/wasm`，给 `.js` 返回 JavaScript 类型。常见静态托管会自动处理。
- 页面按当前目录解析资源，因此 GitHub Pages 这类项目站点（例如 `https://用户名.github.io/仓库名/`）也可以直接使用。
- 不需要配置 COOP、COEP、SharedArrayBuffer 或任何特殊响应头。

### 部署到 GitHub Pages

仓库根目录的 `index.html` 会跳转到 [`web/`](web)。如果 Pages 仍从 `main` 分支根目录发布，推送后打开 `https://用户名.github.io/仓库名/` 就会进入应用，而不再只显示 README。

若希望站点直接挂在仓库 Pages 根路径，可改用 GitHub Actions：

1. 打开仓库 **Settings → Pages**。
2. 将 **Source** 设为 **GitHub Actions**。
3. 推送到 `main`，或手动运行 **Deploy GitHub Pages** 工作流。

工作流会把 `web/` 发布为站点内容。

### 本地试用

如果想先在电脑上预览，可以运行下面的命令。它只会启动一个普通的静态文件服务器，与部署到线上托管的效果相同。

```powershell
npm start                  # 启动并打开浏览器
npm run serve              # 只启动服务
npm run serve -- --port 4180 --no-open
```

默认地址是 <http://127.0.0.1:4173>。这一步需要 Node.js 20 或更高版本；线上运行不需要 Node.js。

## 使用方法

1. **选择世界**：在左侧选择游戏版本、填写世界种子，并选择维度和采样 Y。大型生物群系、坐标网格等选项也在这里设置。
2. **浏览地图**：在地图上拖动平移，用滚轮或右上角的 `+`、`−` 缩放。右侧坐标栏可输入坐标前往，也可以粘贴 `/tp` 或 `(x, z)` 形式的文本后解析。
3. **选择图层**：左侧按主世界、下界、末地列出结构与地物。勾选后会在地图上显示对应图标；部分地下结构需要放大到一定程度才会显示。
4. **查看地形**：把地图放大到 1 格 = 1 像素后，可开启“展示地形”查看真实地表和洞穴层。地形着色计算量较大，加载时会比普通群系图慢一些，但页面仍可正常操作。
5. **查找战利品**：放大地图后开启“展示战利品”，可按杂项、模板、唱片、陶片筛选。带有目标内容的箱子或方块会显示标记，点击结构或标记可查看详情。
6. **调整配色**：右侧色板可以展开群系列表、修改单个群系颜色、按大陆性或温度分组，也可以一键恢复默认或整体变暗。
7. **保存与迁移**：世界、视图、主题和图层设置会自动保存。需要备份或分享时，使用“导出会话文件”；在新浏览器或另一台设备上使用“导入会话文件”即可恢复。自定义配色也可以单独导入或导出。

### 手机与平板

窄屏下地图会占满工作区，顶部提供“地图”“设置”“配色”三个入口：

- 点“设置”或“配色”会从屏幕底部打开对应面板；点面板右上角的 `×`、面板外的遮罩，或顶部的“地图”即可收起。
- 在地图上**单指拖动**可平移，**双指捏合**可缩放，**双击**可放大两倍。右上角的 `+`、`−` 按钮也可用于缩放。
- 在“配色”面板输入坐标并点“前往”后，面板会自动收起，直接显示目标位置。
- 触控按钮、输入框和色块已按手指操作放大；界面会适配屏幕旋转与刘海/手势条安全区。

## 数据与隐私

- 所有地图、结构和战利品计算都在当前浏览器内进行，服务器不会收到种子、坐标或会话内容。
- 自动保存使用当前站点在当前浏览器里的本地存储。更换浏览器、设备或清除站点数据后不会自动同步，请先导出会话文件。
- 点击“导出”会由浏览器下载 JSON 或 `.colormap` 文件；“导入”通过文件选择器读取本地文件。

## 常见问题

**页面打开后一直空白或提示加载失败？**

请确认是通过 HTTP(S) 访问，并检查 `web/wasm/aio_engine.wasm`、`web/aio-worker.js` 等文件是否完整上传且能正常访问。直接在文件管理器中双击 `index.html` 通常无法运行 Web Worker 和加载 WASM。

**为什么有些图层开关找不到？**

部分图层只在足够近的缩放级别显示。例如地形叠加需要达到 1:1；继续放大后，战利品图层和详细标记选项才会出现。

**地形为什么比群系图慢？**

WebAssembly 引擎以单线程方式运行在地图 Worker 中，以便部署到普通静态托管而不要求特殊的跨源隔离配置。地形需要计算大量高程和洞穴数据，所以首次显示会比普通群系色块慢；已经看过的瓦片会缓存在页面中。

**我的会话会同步到其他设备吗？**

不会。自动保存仅限当前浏览器和当前站点。请使用会话导出/导入功能迁移数据。

**这个工具支持基岩版吗？**

不支持。它面向 Minecraft Java 版 1.18.2–26.4 的种子与结构生成规则。原版引擎对个别战利品位置与内容的已知精度限制也会原样保留。

## 技术概览

- 地图界面基于原版 Loots Finder 前端，支持原版主题、中文/English 切换、桌面三栏布局与移动端底部面板，以及鼠标/触控操作。
- 地图与战利品计算由原版 `cubiomes + loots` C/C++ 引擎完成，并编译为 WebAssembly。
- 引擎在独立 Web Worker 中运行；界面通过消息调用引擎，二进制瓦片以可转移缓冲区返回。
- 页面不包含本地后端或原生可执行文件。可选的 Node 脚本只用于本地预览；重建前端或 WASM 才需要开发工具链。

## 开发与重建

仅修改前端或引擎源码时才需要以下步骤；部署和普通使用不需要执行。

```powershell
# 前端：从 upstream/src 构建到 web/assets
npm install --include=dev
npm run build:web

# WASM 引擎：从 wasm-native 构建到 web/wasm
# 需要已激活的 Emscripten SDK、CMake 和 Ninja
$env:EMSDK = 'C:\path\to\emsdk'; $env:EM_CONFIG = "$env:EMSDK\.emscripten"
npm run build:wasm
```

目录说明：

| 路径 | 用途 |
| --- | --- |
| `index.html` | GitHub Pages 从仓库根目录发布时，跳转到 `web/` |
| `web/` | 完整的可部署静态站点 |
| `.github/workflows/pages.yml` | 将 `web/` 发布到 GitHub Pages 的工作流 |
| `upstream/src/` | 地图界面源码 |
| `wasm-native/` | 移植后的 cubiomes + loots 引擎源码与构建配置 |
| `scripts/` | 前端/WASM 构建脚本和可选静态预览服务 |
| `tests/` | 引擎一致性测试与浏览器端到端测试 |

## 许可与致谢

本项目沿用上游 **GNU GPL v3.0-only** 许可。原版 Loots Finder、界面资源、图标及 cubiomes/loots 引擎的版权归 SunnySlopes 及上游贡献者所有；WebAssembly 移植、浏览器桥接与测试代码同样按 GPLv3 提供。详见 [`LICENSE`](LICENSE) 与 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。

- [Loots Finder](https://github.com/SunnySlopes/LootsFinder)
- [cubiomes](https://github.com/xpple/cubiomes)
- [Emscripten](https://emscripten.org/)
