# 桌面黑洞 · Desktop Black Hole

> 拉一下，清空桌面；再拉一下，找回一切。

桌面黑洞是一个 Windows / macOS 桌面应用：桌面上方垂下一根「引力绳」，把散落的文件拖进黑洞，文件会被**真实移动**到本机 Vault 目录并按分类归档；召唤出的黑洞悬浮面板（约 1120×740，居中且透明无整体底板，可按住顶部栏拖动）采用「宇宙轨道式」界面：透明背景、居中的 Three.js 紫蓝黑洞与椭圆轨道环、沿轨道缓慢漂浮的文件卡片（按类型自定义 SVG 图标）、极简顶部搜索/控制栏，以及底部胶囊形收纳入口（拖拽提示、凸起「＋」选择文件、分类快捷入口与「更多」）；支持搜索、打开、分类、打标签、恢复原位置/副本/新位置、移入系统回收站，以及崩溃恢复。

- 技术栈：Electron 31 + React 18 + TypeScript + Vite（electron-vite）+ three.js（黑洞着色器）+ framer-motion + better-sqlite3
- 本地优先：不上传、不联网、不依赖账号
- 归档即真实搬家：源文件被移动到 Vault，不是隐藏、不是快捷方式、不是只改路径

---

## 快速开始

```bash
cd desktop-black-hole
npm install        # 首次安装；postinstall 会为 Electron 重建 better-sqlite3
npm run dev        # 开发模式（HMR + 主进程 watch），启动绳子窗口 + 黑洞悬浮面板
```

常用命令：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | electron-vite 开发模式（`--watch`，主进程/preload 改动会自动重启 Electron） |
| `npm run build` | 构建到 `out/`（main / preload / renderer） |
| `npm start` | 以构建产物预览运行（需先 build） |
| `npm run typecheck` | Node 侧 + Web 侧 TypeScript 检查 |
| `npm run lint` | ESLint 检查 |
| `npm test` | Vitest 单元测试（61 个用例：分类器、搜索、轨道布局、VaultService 全流程与崩溃恢复） |
| `npm run test:e2e` | 构建后用 playwright-core 启动真实 Electron 跑端到端冒烟（13 步） |
| `npm run package` | electron-builder 生成未安装的目录包到 `release/` |
| `npm run package:mac` | 打包 macOS（dmg + zip，x64 / arm64） |
| `npm run package:win` | 打包 Windows（NSIS 安装器，x64；需在 Windows 上执行） |
| `npm run rebuild` | 手动为 Electron 重建 better-sqlite3 |

### 环境注意事项

- **Python**：`electron-rebuild` 编译 `better-sqlite3` 需要带 `distutils` 的 Python。若系统默认 `python3` 过新导致失败，请指定：
  `PYTHON=/usr/bin/python3 npm_config_python=/usr/bin/python3 npm install`
- **单元测试运行时**：`better-sqlite3` 按 Electron ABI 编译，系统 Node 直接跑 Vitest 会报 `NODE_MODULE_VERSION` 不匹配。`npm test` 通过 `scripts/run-vitest.mjs` 以 `ELECTRON_RUN_AS_NODE=1` 使用 Electron 内置 Node 运行 Vitest，无需反复重建原生模块。
- **Electron 二进制不完整 / 打包下载慢**：若 `node_modules/electron/dist` 里缺少 `Electron.app`（安装被中断），可手动解压缓存：
  ```bash
  unzip -oq ~/Library/Caches/electron/*/electron-v31.7.3-darwin-x64.zip -d node_modules/electron/dist
  echo "Electron.app/Contents/MacOS/Electron" > node_modules/electron/path.txt
  ```
  `electron-builder` 打包时若从网络重新下载 Electron 很慢，可复用本地缓存 zip：
  `npx electron-builder --dir -c.electronDist="$HOME/Library/Caches/electron/<缓存目录>"`（该目录内需有 `electron-v31.7.3-darwin-x64.zip`）。
- **测试临时目录**：macOS 平台适配器会保护 `/var`、`/private` 等系统路径，因此 E2E 的源文件与 `BLACKHOLE_USER_DATA` 都创建在工作区 `.e2e-tmp/` 下，单元测试通过注入假平台适配器绕过保护规则。
- **打包签名**：本地默认关闭签名/hardening（`identity: null`）。macOS 上如出现 Gatekeeper 提示属于预期；正式分发需配置开发者证书与公证。

---

## 使用方式

1. **唤起绳子**：应用启动后常驻托盘/菜单栏，可在托盘菜单点击「召唤黑洞」，或按全局快捷键（macOS 默认 `Control+Alt+Space`，Windows 默认 `Control+Shift+Space`，可在设置中更改）。
2. **拉绳召唤**：绳子出现在屏幕顶部中央，吊坠轻轻摆动；鼠标靠近可交互，按住吊坠向下拖过阈值（约 90–130px）松手即可召唤黑洞；未过阈值松手会回弹并隐藏。绳子默认 15 秒无活动自动隐藏。
3. **归档文件**：黑洞是居中的悬浮面板（约 1120×740，四周露出桌面与 Finder/资源管理器），可以：
   - 直接把文件/文件夹从桌面或 Finder/资源管理器拖入面板，拖到黑洞中心（高亮为可释放区域）后松手；
   - 点底部收纳条中央凸起的「＋」按钮，用系统文件选择器多选文件/文件夹（支持混合选择），选中后同样走幽灵卡片 + 真实归档事务；
   - 点顶部栏右侧「▭」把面板缩成屏幕顶部 480×76 的小条，完全不遮挡桌面与 Finder，可继续从任何位置把文件拖到小条上——松手后自动展开面板并开始收纳/动画；小条上也可点「选择文件…」「展开」；
   - 拖入 → 引力吸附 → 幽灵卡片沿弧线旋转缩小飞向黑洞 → 真实事务（同卷原子移动 / 跨卷复制→校验→提交→删除源）→ 成功后越过事件视界吞没、轨道产生一圈扩散脉冲并让新卡片进入轨道；
   - 失败时幽灵卡片沿原路弹回并显示原因，源文件保持原样。
4. **浏览与操作**：
   - 中央黑洞 + 三条同心椭圆轨道环（内圈装饰环、主卡片轨道、外圈）：文件卡片沿主椭圆轨道漂浮（概览显示最近归档的 8–10 张，分类/搜索分页额外使用外圈）；卡片沿椭圆轨道缓慢移动，鼠标移入面板时暂停方便点击，移出后继续；指针靠近黑洞时吸积盘、光子环与粒子亮度增强；
   - 底部收纳条保留拖拽提示与分类入口：文档 / 图片 / 视频 / 应用 + 「更多」（展开全部 8 个分类与数量）；单击卡片选中并在右侧显示详情；双击打开；右键菜单（打开、恢复原位置、恢复为副本、恢复到新位置、更改分类、在文件夹中显示、移入回收站）；
   - 点击底部收纳条分类切换该分类（分页显示在内圈+外圈）；顶部搜索框支持文件名、标签、扩展名、分类名、原路径组合搜索（空格分词 AND，名称命中优先）；
   - 滚轮缩放、空白处拖动平移、右下角「重置视图」；
   - `Esc` 或点击空白处 / 顶部关闭按钮收起黑洞；有文件事务进行中时会提示并延迟收起，不会打断事务。
5. **设置**：快捷键录制与冲突提示、Vault 位置（打开文件夹 / 更换位置，仅允许空文件夹并自动迁移）、显示屏幕偏好（跟随光标 / 主屏 / 上次使用）、绳子自动隐藏时间、版本信息。

---

## 目录结构

```
desktop-black-hole/
├─ build/icon.png                 # 应用图标（托盘与打包）
├─ electron-builder.yml           # 打包配置（mac dmg/zip、win nsis）
├─ electron.vite.config.ts
├─ vitest.config.ts / eslint.config.mjs
├─ scripts/run-vitest.mjs         # 用 Electron 内置 Node 运行 Vitest
├─ src/
│  ├─ shared/                     # 主/渲染共享的纯逻辑与类型
│  │  ├─ types.ts                 # VaultItem / OperationRecord / 设置 / 事件载荷等
│  │  ├─ categories.ts            # 8 大分类定义与展示信息
│  │  ├─ orbitLayout.ts           # 椭圆弧长参数化轨道布局、分页、容量、缩放
│  │  ├─ search.ts                # 分词搜索与排序
│  │  ├─ api.ts / ipc.ts          # 预加载 API 类型与 IPC 通道常量
│  ├─ main/
│  │  ├─ index.ts                 # 应用生命周期、设置、恢复、托盘、快捷键、退出保护
│  │  ├─ windows.ts               # 绳子窗口（点击穿透）与非全屏黑洞悬浮面板窗口管理
│  │  ├─ ipc.ts                   # 最小化 IPC 处理器（串行事务队列）
│  │  ├─ logger.ts                # 文件日志
│  │  ├─ platform/                # PlatformAdapter（PlatformAdapter.ts / macAdapter / winAdapter / index）
│  │  └─ services/
│  │     ├─ db.ts                 # better-sqlite3 数据层（items/categories/tags/operations/settings）
│  │     ├─ classifier.ts         # 扩展名/类型分类 + 关键字标签 + 分类依据
│  │     ├─ fsOps.ts              # 哈希、复制（带进度）、目录树校验、删除等
│  │     └─ vaultService.ts       # 归档/恢复/改分类/标签/回收站/迁移/崩溃恢复事务核心
│  ├─ preload/                    # contextBridge 暴露 window.blackHole（最小 API）
│  └─ renderer/
│     ├─ index.html               # 按 ?view=rope|overlay 渲染不同视图
│     └─ src/
│        ├─ RopeApp.tsx           # 绳子/吊坠交互（摆动、悬停、拖拽弹性、阈值召唤）
│        ├─ OverlayApp.tsx        # 黑洞主界面：轨道、拖放、幽灵动画、搜索、菜单、弹窗、Toast
│        ├─ components/           # BlackHoleCanvas(WebGL)、FileCard、TypeIcon(分类SVG图标)、
│        │                        # DetailPanel、SettingsPanel、ContextMenu、IngestLayer、Toasts
│        ├─ hooks/usePrefersReducedMotion.ts
│        ├─ lib/format.ts、shortcut.ts
│        └─ styles/global.css、rope.css、overlay.css
├─ tests/
│  ├─ unit/                       # classifier / search / orbitLayout / vaultService
│  └─ e2e/run-e2e.mjs             # playwright-core 驱动真实 Electron
└─ out/、release/                 # 构建产物与打包产物（gitignore）
```

---

## 架构与关键设计

### 进程与安全边界

- 所有文件系统操作与 SQLite 访问都在**主进程**完成；渲染进程无 Node fs，只有 `contextIsolation` 下的最小类型化 API（`window.blackHole`）。
- 平台差异封装在 `PlatformAdapter`：默认快捷键、默认 Vault 目录、受保护路径判断（macOS 含 `/System`、`/Applications`、`*.app` 本体、`/var`、`/private`、云盘同步根目录等；Windows 含系统目录、`Program Files`、`.exe/.msi` 本体、云盘同步根等）、云占位文件判断、快捷方式/别名解析、`trashItem` 调用系统回收站。
- 两个窗口都设为常驻隐藏：空闲时没有遮挡桌面的窗口；黑洞悬浮面板（1120×740，透明背景、无整体底板，仅黑洞、轨道卡片、极简顶部搜索栏与底部收纳条直接浮在桌面上，跟随所选屏幕居中）仅在召唤时显示，四周露出桌面以便直接拖入文件，按住顶部栏可移动面板；「收纳条」模式把同一窗口缩为顶部 480×76 的悬浮条（不遮挡桌面/Finder，可接收拖放，松手自动展开）；底部收纳条提供原生多选文件/文件夹按钮与分类入口；WebGL 在隐藏或收纳条模式下卸载/暂停；尊重 `prefers-reduced-motion`（关闭轨道旋转、漂浮与动效）。

### 数据与 Vault

- 默认 Vault：macOS `~/Library/Application Support/DesktopBlackHole/Vault/`；Windows `%LOCALAPPDATA%\DesktopBlackHole\Vault/`（测试可通过 `BLACKHOLE_USER_DATA` 覆盖 userData，进而决定默认 Vault 与 DB 位置）。
- Vault 内按分类分目录：`Vault/<categoryId>/<原文件名>`。
- SQLite 表：`items`、`categories`、`tags`、`item_tags`、`operations`（状态：`pending / copying / verifying / source_removing / committed / failed / needs_recovery`）、`settings`。
- 归档事务：
  - 同卷：`rename` 原子移动，然后 DB 标记提交；
  - 跨卷：空间预检查 → 复制到 `*.bhtmp-<opId>` → 校验大小 + SHA-256 → 原子改名转正 → DB 写入 `pending_commit` → 删除源文件 → 标记归档与 `committed`；
  - 任一步失败都会回滚临时文件/Vault 副本/DB 记录，**源文件绝不删除**；
  - 「事件视界」吞没动画只在事务与 DB 都成功后才播放。
- 启动恢复 `recoverPendingOperations()` 会检查未完成 operations 与孤儿 `pending_commit` 记录，按状态执行：提交已到达目标的、继续可完成的、回滚未产生目标的；当源与目标同时存在且无法确认一致性时标记 `needs_recovery` 并在界面顶部提示人工确认，不自动删除任何文件。
- 恢复冲突：原位置已存在同名文件时**不覆盖**，弹窗让用户选择「恢复为副本（`原名 (恢复).ext`）/ 选择新位置 / 取消」；原目录缺失时提示选择新位置；Vault 文件缺失时标记 `needs_recovery`。
- 永久删除不存在：移入回收站前有确认弹窗，随后调用系统回收站（`shell.trashItem`），失败会回滚状态。

### 界面与动效

- 轨道布局为椭圆弧长参数化（`src/shared/orbitLayout.ts`），避免卡片在短轴两端拥挤；视口过小时按比例缩放（0.62–1.15）；卡片中心位于 `(width/2, height*0.45)`，三条轨道依次为内圈装饰环 `318×176 * scale`、主卡片轨道 `420×232 * scale`、外圈 `486×282 * scale`（概览与分类/搜索始终绘制三环；分类/搜索分页使用主环 + 外环放卡片，主环最多 10 张、外环最多 12 张）。
- 黑洞为 three.js 自定义着色器（放大到 `1080 * scale` 画布：柔和羽化的事件视界、蓝紫吸积盘、压低亮度的光子环与紫蓝内晕、引力透镜弧、向心粒子、三条椭圆轨道环与沿轨道运动的光点/星芒；`uHover` 在指针靠近时增强盘面/环/粒子亮度，`uDrop/uPull/uSuccess/uFailure` 驱动拖入、吸入与成功/失败脉冲）；DOM 视界底衬使用径向渐变 + 模糊羽化，避免纯黑硬边圆盘。
- 卡片由 React 渲染，通过 CSS `offset-path: ellipse(...)` + 负 `animation-delay` 沿轨道连续缓慢旋转，鼠标进入面板暂停、离开继续；卡片内部有轻微漂浮摆动（`prefers-reduced-motion` 时全部冻结）。成功收纳后渲染与主轨道同尺寸的 `.orbit-pulse` 扩散脉冲，新卡片以弹簧缩放进入轨道；幽灵卡片飞行改为带旋转缩小的弧线轨迹，真实事务完成后才播放吞没/弹回。

---

## 设计取舍

1. **概览只放最近 12 项中的实际轨道容量（≤10）**，其余通过底部收纳条分类入口与分页查看；兼顾「最近文件」与轨道不拥挤。
2. **分类入口下沉到底部收纳条**：主轨道只保留文件卡片，不再在轨道上堆叠分类星球；收纳条提供文档/图片/视频/应用快捷入口与「更多」弹层（列出全部 8 个分类及数量），分类内页使用主环 + 外环双环分页（加内圈装饰环共三环），保证 60+ 文件也能完整浏览。
3. **哈希上限 256MB**：小于等于阈值的文件归档时计算 SHA-256 存入 `contentHash` 并用于跨卷校验；大文件沿用流式校验（复制路径实时哈希计算大小与摘要）。目录按文件树逐项校验大小与内容摘要。
4. **Vault 更换位置要求目标为空文件夹**，在主进程串行队列中做整目录迁移（同卷 rename，跨卷复制校验后删旧）并批量重写 DB 路径；事务进行中禁止切换。
5. **自动隐藏绳子默认 15 秒**（可选 8/15/30/60 秒），主屏/光标所在屏/上次屏幕可配置，多显示器和高 DPI 由 `screen` API 边界处理。
6. **云占位文件保守处理**：带云占位标记（macOS `.icloud` / dataless、Windows `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` 等）一律不归档并提示原因，避免把未下载的占位文件移走。
7. **不移动应用本体**：macOS `.app` 目录、Windows `.exe/.msi` 安装包本体直接拒绝，提示拖入快捷方式/别名；符号链接也拒绝归档。
8. **恢复副本命名规则**：`原名 (恢复).ext`（目录为 `原名 (恢复)`），已存在时继续追加序号，永不覆盖。
9. **IPC 变更串行化**：所有归档/恢复/改分类/回收站操作经主进程 `enqueue` 队列串行执行；退出时若事务进行中会延迟退出直到安全完成。
10. **退出/收起不打断事务**：`Esc`/空白点击收起前检查 busy，必要时用 Toast 提示等待。
11. **主界面为非全屏悬浮面板**：全屏透明窗口会拦截整个桌面的鼠标事件，用户无法从桌面/Finder 开始拖动文件；因此改为约 1120×740 的居中悬浮面板（圆角、透明背景、顶部栏可拖动、按所选屏幕 workArea 居中），四周露出桌面与 Finder 以便直接拖入；小屏幕按 workArea 自适应缩小。
12. **选择文件与收纳条**：即使悬浮面板挡住了桌面/Finder，也能通过底部收纳条中央的「＋」调用系统原生多选对话框（文件和文件夹可混合多选）直接归档；需要直接从桌面/Finder 拖文件时，点顶部栏「▭」把窗口缩成顶部 480×76 的小条（不遮挡任何窗口），拖放后自动展开面板并播放完整收纳动效。两者都复用同一套 IPC、幽灵动画和 VaultService 事务，不绕过安全约束。
13. **无整体背景底板**：主界面不绘制覆盖整个窗口的深色渐变背景/圆角边框底板，透明窗口上只保留极简顶部搜索/控制栏、黑洞本体、轨道卡片、底部收纳条与 Toast 等功能模块；黑洞 WebGL 画布的 alpha 跟随发光强度（暗部透明、亮部发光），并保留纯黑事件视界，使黑洞直接浮在桌面壁纸上，不出现方形或圆盘状暗色背景；底部收纳条与空态文案使用半透明玻璃胶囊保证在浅色壁纸上可读。
14. **宇宙轨道式布局**：以参考视觉为目标彻底重构而非换色——卡片由 React 渲染并沿 Three.js 同尺寸的椭圆轨道旋转漂浮，轨道环与运动光点也在着色器中绘制以保持透视一致；指针悬停面板暂停轨道便于点击，靠近黑洞增亮吸积盘；收纳成功后才触发轨道扩散脉冲与新卡片入场；所有文件类型使用统一风格的自定义 SVG 图标（`TypeIcon`），不再依赖系统 Emoji 观感。

---

## 测试

- `npm test`：61 个单元测试，覆盖：
  - 分类器：扩展名/文件夹/快捷方式/未知类型、关键字标签、分类依据；
  - 搜索：分词、大小写、AND 语义、名称优先于标签、路径/分类/扩展名匹配；
  - 轨道布局：概览主轨道容量与三环几何（内环 < 主环 < 外环）、卡片中心精确落在椭圆上且弧长分布无重叠、分类/搜索主环+外环分页/末页/页码钳制、缩放边界、最近项排序与分类计数；
  - VaultService：同卷归档、重名重命名、文件夹归档、各类拒绝（不存在/符号链接/受保护/云占位/应用本体/已在 Vault/包含 Vault）、跨卷复制成功与 ENOSPC/空间不足/校验失败/源删除失败回滚、恢复冲突与三种恢复模式、目录缺失、Vault 文件缺失标记、改分类、标签清洗与上限、回收站成功/失败/不可用、Vault 迁移与非法目标、崩溃恢复全状态矩阵与幂等性。
- `npm run test:e2e`：构建后启动真实 Electron，隔离 `BLACKHOLE_USER_DATA`，验证：窗口就绪与隐藏状态 → 绳子触发召唤（并校验悬浮面板尺寸不会遮挡整个桌面）→ 通过真实 IPC 归档并核对 Vault 落盘/源消失/卡片渲染 → 搜索与空态 → 底部收纳条分类切换 / 「更多」8 分类弹层 / 返回概览 → 设置面板 → 恢复冲突弹窗与副本恢复 → 收起面板 → 再次召唤状态重置 → 第二个文件归档与失败 Toast → 卡片 `offset-path` 椭圆轨道、悬停暂停与靠近黑洞增亮 → 收纳条缩为 480×76 窗口并展开回 1120×740（校验底部「＋」选择文件入口可见）→ 干净退出。

---

## 尚未完成 / 已知限制

- **Windows 侧未在本地实机验证**：代码包含 Windows 平台适配器与 NSIS 打包配置，但当前仅在 macOS 上运行并通过测试；`npm run package:win` 需在 Windows 环境执行。
- **签名与公证未配置**：打包产物未签名/公证（`identity: null`），正式分发前需要补充证书配置与自动更新策略。
- **E2E 未覆盖真实 OS 级拖放、原生文件选择对话框与全局快捷键按键注入**：拖入链路通过真实 IPC + 落盘事务 + 界面渲染验证，未模拟系统级文件拖拽、系统文件选择弹窗与全局热键按下（选择文件对话框需人工点选）；收纳条窗口尺寸切换与展开已由 E2E 覆盖；相关视觉动效（幽灵飞行、事件视界吞没）由实现代码与单元/组件逻辑保证，未做逐帧视觉回归。
- **分类为规则式**：基于扩展名/类型 + 文件名关键词标签，未接入 AI/OCR 内容识别（规格中的 V0.2 方向）。
- **快捷方式/别名解析有限**：macOS Finder 别名解析为尽力而为，Windows `.lnk` 仅作为文件归档展示，不解析目标图标/路径；`.url` 等未特殊处理。
- **`macOS .app` 与 Windows 安装包仅按扩展名/类型拦截**：例如伪装的 `.app` 目录也会被拦截，规则偏保守。
- **未实现**：多选批量操作、拖出恢复、文件预览缩略图、i18n（当前仅中文界面）、自动更新、回收站自动清理。
