# 项目文档

- [产品设计](../DESIGN.md)记录目标体验与成功标准。
- [使用说明](../README.zh.md)介绍配置与操作，[项目约定](../AGENTS.md)记录开发与验证规则。
- [按平台交付](#按平台交付)说明主包与原生组件的分工、加载过程和发布顺序。
- [浮窗术语校对](#浮窗术语校对)与[听写和润色](#听写和润色)说明全局词库的查询方式与正文传递范围。
- [Windows 上屏实验](#windows-上屏实验)说明 WebView2 的运行条件、可写控件和实机测试。
- [Linux 上屏实验](#linux-上屏实验)说明系统依赖、X11 与 Wayland 的入口以及 GTK 输入框验证。

## 按平台交付

本节是[单插件交付设计](../DESIGN.md#一个插件按平台交付)的实现方案。
主包 `0.1.1` 保留 `bin/panel.js`，三种辅助进程分别随匹配的平台包交付。

| 平台包后缀 | DSH Host | 窗口和编辑器 | 直接写回 |
| --- | --- | --- | --- |
| `darwin-arm64` | macOS 14 及以上，arm64 | AppKit 和 WKWebView | Mac 辅助功能，另有仅核对窗口的例外 |
| `win32-x64` | Windows x64 | Win32 和 WebView2 Runtime 123 及以上 | Unicode `EDIT`、Rich Edit 和可确认选区的 UI 自动化控件 |
| `linux` | Linux x64 或 arm64 | GTK 3 和 WebKitGTK 4.1 | AT-SPI 2 可编辑文本控件 |

### 构建与安装

源码中的 `platforms/targets.mts` 记录系统、架构、包名、精确版本、可执行入口、后端和协议版本。
Host 内联这份清单。`scripts/platform.mts` 拒绝重复目标，核对开发清单的系统和依赖版本，并按目标生成交付清单。

| 产物 | 内容与约束 |
| --- | --- |
| `@miorin/dsh-desktop-input` | 唯一声明 `dsh.bundle` 的主包，沿用条目 `dsh-desktop-input`。包含 Host、设置 Client、共用 React 面板、语言和详情资源，移出原生可执行文件。 |
| 平台包，如 `@miorin/dsh-desktop-input-darwin-arm64` | 普通 npm 依赖。只带本目标预构建程序、必要资源、许可和可解析的清单。没有 DSH 条目、设置或安装脚本。 |

主包在 `optionalDependencies` 中逐个锁定平台包的精确版本。
pnpm 根据平台包的 `os`、`cpu` 筛选压缩包。
Linux 使用纯 Python zipapp，两个架构共用一份程序，由系统提供动态库。
包管理器仍可能查询所有候选版本，锁文件也可能记录其他目标。
显式配置 `supportedArchitectures` 可以预装多个目标。
安装器只知道安装环境，无法按 Web 或桌面配置过滤下载。

按[开发验证](../README.zh.md#开发验证)安装依赖。
工作区的 pnpm 覆盖规则把平台包链接到各自的 `bin/<平台包后缀>/`。
首次安装时目标目录可能还不存在，`prepare` 构建后会验证链接。
`pnpm run build` 生成本机程序。Mac 检查 arm64 和本地签名，Windows 检查 PE 架构与 GUI 子系统，Linux 校验归档内容。
`pnpm run pack:platform` 在独立的 `bin/delivery-*/` 目录中打包，去除开发依赖和脚本。
在 Apple 芯片的 Mac 上备好 Swift 6、Go 1.22 及以上和 Python 3.9 及以上，执行 `pnpm run pack:all` 生成四份 npm 包。
`node scripts/platform.mjs --all --check` 复查三个组件。
直接在源码根目录执行 `pnpm pack` 仅用于清点文件，仍会保留开发清单。
离线链接所选目标的 `desktop-input/`，复制时保留预装的 `node_modules` 和执行权限。
单个主包压缩包不含原生程序。开发链接、离线目录和常规安装共用以下解析过程。

### 从启用到就绪

1. `dsh.bundle.platforms` 只声明已有交付目标的 Host 操作系统。
   插件先检查启动器提供的 `profileContext.name`，仅本机 `desktop` 进入解析流程。
   按 Host 的 `process.platform`、`process.arch` 和必要的系统库条件选出唯一目标。
   浏览器、物理 CPU 型号和继承的环境变量不决定目标。
2. 解析主包入口的真实路径，用 `createRequire` 相对该入口定位目标包显式导出的清单。
   核对包名、精确版本、目标、协议、后端和入口。
   解析符号链接后，检查入口是平台包真实目录内的普通文件。
   Mac 和 Windows 检查执行权限，Linux 检查可读性并用 `/usr/bin/python3 -I` 启动。
   对照包内 SHA-256 摘要发现文件损坏。摘要与程序来自同一包，来源可信度仍取决于安装渠道。
   不拼接 pnpm 存储目录，不从工作目录、`PATH` 或其他架构中搜索替代程序。
3. Host 将主包内面板的绝对路径传给原生进程，沿用私有管道和 `ctx.effect` 生命周期。
   Host 在 15 秒内核对[就绪消息](#进程与窗口)后再启用请求，启动超时、握手不符或进程退出时撤销就绪状态并释放资源。
4. 原生端报告桌面入口、热键、麦克风和上屏能力，区分可用、待授权与不支持，权限变化时重新报告。
   面板只使用共用请求和事件接口，各端适配系统 WebView 的消息绑定。
   设置按能力显示，沿用 Mac 原有配置键和默认值。
   应用、窗口、控件、选区和写入复核留在原生端。
   Host 不接收目标信息，不在日志中记录正文或录音。

Linux 同一目标包覆盖 X11 和 Wayland，连接显示服务后按实际后端初始化快捷键、窗口激活与辅助功能。
Wayland 会话可能同时提供 XWayland，不能只看 `DISPLAY`。
通过 Linux 准入的 WSL 或无图形会话仍需检查本机桌面能力。
Windows 使用系统 WebView2，缺失或版本过低时提示补齐运行环境。
各平台的窗口级写入例外遵循[产品边界](../DESIGN.md#共用浮窗与本机能力)。

### 失败处理

DSH 的安装结果、插件启用状态和原生进程就绪状态分别判断。
可选依赖缺失时，安装和升级仍可能显示 `applied`。
保留主包的设置与诊断入口，详情页根据解析结果和本次握手显示本机可用性。
升级未就绪时不能假定 DSH 已恢复旧版本。

Host 通过 Connection 注册仅所有者可访问的 `GET /api/desktop-input/status`，响应禁止缓存。
详情页可见时读取 `web`、`unsupported`、`starting`、`ready` 或 `failed`。
启动中每秒查询，其他状态每三秒查询。五秒超时或数据无效时撤下旧状态并重试，隐藏和卸载时取消查询。
停用插件时同时释放路由。

| 检查结果 | 处理 |
| --- | --- |
| 目标未覆盖或没有可用桌面 | 说明系统、架构、系统库或会话限制，不尝试其他目标。 |
| 组件缺失、错版、入口损坏或不可执行 | 启动前停止，显示所需包名和精确版本，提示检查可选依赖并通过 DSH 修复或重装。 |
| 缺少系统依赖、握手失败或进程异常退出 | 指出缺少的依赖或失败阶段。关闭管道并等待退出，修复后由用户重新启用。 |
| 部分权限被拒绝或撤回 | 只停用受影响的操作，给出授权入口或说明。仍可编辑时保留草稿和手动复制。 |

首次启动和故障恢复都不自动下载或编译。
每次写入前独立复核原目标，分步写入中断或结果不明时停止，不补发、不自动粘贴。

### 发布与验收

四个 npm 包共用仓库的 `publish.yml`。工作流先检查锁定的 `darwin-arm64` 版本是否已发布到 npm，
以及 `main` 推送是否改动 `native/macos/`（也可手动勾选 `macos_arm64`）：需要验证新或已改动的 Mac 组件时，
由 `macos-26` 编译、验签并运行 `WKWebView` 自测；Mac 组件未变且已发布时，`ubuntu-24.04` 直接从源码构建主包、
`win32-x64` 与 `linux`，拉取并复核已发布的 `darwin-arm64` 压缩包（含 Mach-O `arm64` 与 `LC_CODE_SIGNATURE` 校验），
再将离线包交给 Windows 与 Ubuntu 测试机。
Windows x64 和 Ubuntu x64 各自从源码构建并启动本机组件，再用 DSH 加载器验证离线包的桌面和 Web 配置。
Windows 验证 WebView2 启停、快捷键、受控 `EDIT` 写入和还焦。
Ubuntu 在 Xvfb 和 Openbox 中验证真实 GTK 控件与 Host 管道。
在 `main` 手动运行工作流时，勾选 `native_x64` 可让这两台测试机各自打包、解压并验收，
无需等待 Mac；勾选 `macos_arm64` 可强制运行 Apple 芯片构建与自测。
本地可将一次 `pack:all` 生成的四个 `.tgz` 放进空的 `dist/`，运行 `node platforms/publish.mts --dry-run`；
复用已发布的原生包时加上 `--fetch-published`。
预演只读取本地包（或显式拉取已发布的原生包），将各平台的完整离线归档写入 `release/`，
再用 `node platforms/smoke.mts <解压后的主包目录>` 在目标桌面验证启动。

首次绑定由维护者在插件根目录运行 `node platforms/bootstrap-oidc.mts` 并完成 npm 验证。
新增平台时可按目标单独登记，例如 `node platforms/bootstrap-oidc.mts win32-x64 linux`，保留其他包的原有权限。
手动从 `main` 发布到 npm 时，保持 `native_x64` 关闭，将 `npm_version` 设为主包的精确版本。
留空只运行验收。三端通过后，工作流复用已发布的精确平台版本，逐个下载校验，
再将主包发布到对应的宿主版本通道（与上游现行稳定线一致时同步更新 `latest`）。
每包最多等待十分钟，等待期间只重试读取。
推送版本标签还会创建或更新 GitHub Release，附上四个 npm 压缩包和三份预装依赖的离线目录归档。

1. 工作区工具按一级目录发现项目，因此由仓库的发布流程显式编排多个产物的构建和发布。
   为每个 npm 包单独绑定可信发布权限（OIDC）。
2. 先构建有变化的原生包，在目标系统检查架构、包内容、权限和平台要求的签名，
   完成[逐目标验收](../DESIGN.md#每个交付目标)后发布。
   保留旧版供旧主包安装。协议变更时，所有继续支持的目标都要用新协议重新验收。
3. 发布主包前，确认预定包源能提供每个锁定版本。
   使用设有最短发布时间的包管理器时，还要考虑新版本的等待期。
   用空缓存和一次性 DSH 配置安装候选主包，分别核对元数据查询、压缩包下载、实际入口和握手。
   覆盖开关、升级、缺包、协议不符、离线重启和本地链接。
   逐次核实旧进程退出、设置保留、Web 不启动。
4. 所有目标通过后再发布主包。只改面板时沿用原生版本，只修一个目标时仅更新该目标的锁定版本，用户始终从主包升级。

## 进程与窗口

DSH Host 通过 `profileContext.name` 识别桌面配置，用 Cordis 的 `ctx.effect` 管理一个辅助进程。
各端在本地 WebView 内加载共用 React 入口，禁止网页发起网络请求和外部导航。
Mac 和 Linux 使用非持久会话，Windows 使用 InPrivate，WebView2 仍会创建用户数据目录。
面板通过 WKWebView 的带回复消息、WebView2 的 `chrome.webview` 或 WebKitGTK 的脚本消息与本机窗口通信，
服务请求和目标应用的写回操作分别处理。
编辑器就绪、桌面入口可用后，辅助进程写出一行不超过 1024 字节的 JSON。
首包包含 `type: ready`、`protocol: 1`、`backend`（`appkit`、`webview2` 或 `webkitgtk`）和 `capabilities`。
Host 确认后才下发快捷键与偏好。能力变化时只发送 `type: capabilities` 和完整的 `capabilities`。

| 能力 | 含义 |
| --- | --- |
| `accessibility` | Mac 检查辅助功能授权，Windows 表示可尝试标准控件，Linux 检查 AT-SPI 服务。每次上屏仍需复核目标。 |
| `microphone` | `prompt` 待确认、`granted` 可用、`denied` 拒绝、`unavailable` 受限或不可用。 |
| `shortcuts` | `off` 未配置、`available` 全部注册成功、`limited` 有一项或多项未生效。Linux 还可报告 `unsupported`。 |
| `session` | 只由 Linux 上报，取值为 `x11` 或 `wayland`。Wayland 的 `shortcuts` 必须为 `unsupported`。 |

辅助进程在更新快捷键及定时检查时复查能力。
Mac 另在授权回调、辅助功能通知和应用激活时复查。状态检查不会启动录音或请求授权。
停用时 Host 取消请求，关闭管道并等待进程退出，超过 1.5 秒强制终止。
Host 消失时，辅助进程读到 EOF 退出。

`src/panel/` 使用 `@miorin/dsh-voice-dictation` 的听写状态机、React 控件和行内审阅。
WebView 管理草稿、选区、输入法和编辑撤销。面板为共享控件提供按钮与图标，外观跟随系统。
界面语言通过 Host 观察 DSH `settings` 中的 `locale.preference` 及 `settings/document-updated` 事件，
经管道推送给辅助进程，同步更新浮窗文案、语音控件提示与桌面入口。
DSH 未设置语言时按系统或浏览器语言列表选择，找不到支持的语言时回退为英文。

Host 通过 `Config.shortcuts` 和 `Config.dictationShortcuts` 提供两组互斥快捷键。
Windows 与 X11 默认使用 Ctrl+Alt+Space 和 Ctrl+Alt+D，配置中的 `Option` 表示 Alt，苹果听写键仅限 Mac。
Wayland 使用桌面键盘按钮，隐藏全局键设置，保留切回 X11 时的原配置。
`Config.autoDictate` 控制「打开时默认语音输入」，默认关闭。
`Config.compatInsert` 只在 Mac 显示并生效，默认开启。
Client 在 `plugins.bundle.config` 详情页渲染设置，Host 调用 `settings.configure({ auto: false })` 禁用自动表单。
在详情页录入快捷键时会调用可选的 `shortcuts.recording(true/false)` 暂缓宿主快捷键拦截，
跨组录入或移动同一按键时，带着配置版本一次更新两组，避免只移除原键。
配置变更经 `loader/volatile-update` 实时推送 `shortcuts`（`{ toggle, dictation }`）、
`autoDictate` 和仅限 Mac 的 `compatInsert` 事件，无需重启或丢弃草稿。

唤起浮窗时原生端发送 `open` 事件，附带 `canDictate` 与 `forceDictate`。
桌面入口与唤起快捷键置 `forceDictate: false`，由目标状态、
`autoDictate` 与空草稿决定是否静默预检 `catalog` 并自动开始听写。
录音快捷键在无待核对上屏警告且未聚焦/受保护时直接响系统提示音而不弹窗，
成功捕获目标时置 `forceDictate: true` 直接收起选区到末尾并开始录音。
面板已打开时，菜单栏图标仍直接收起窗口，唤起与录音快捷键改为发送 `shortcut`（`'toggle'` / `'dictation'`）信号：
`'toggle'` 在空草稿时直接关闭，有草稿时直接上屏关闭，
录音/转写/润色中则置位 `pendingClose` 等落盘后自动上屏关闭（无法上屏、冲突或错误时经 `beep` 提示并保留浮窗）；
`'dictation'` 会解除 `pendingClose`，在录音中停录落稿，在空闲或提示态下开始下一段录音。
开始编辑、`Esc` 与浮窗内听写键（Mac 上为 `⇧⌘D`，其余为 `Ctrl+Shift+D`）同样解除 `pendingClose`。
本地「合并缩写」调用 `@miorin/text-morphisms` 和内置缩写表，使用同一套对照控件。
浮窗最宽 872 点，默认单行及空草稿听写高 50 点。
折行、带草稿听写和审阅时展开，正文达到 336 点后在编辑区内滚动。
Wayland 的窗口位置由合成器决定。

## 唤起与上屏

以下两节描述 Mac 的具体路径。Windows 和 Linux 会在浮窗收起后复核原输入框，详细约束见各自的上屏实验。

### Mac 快捷键与编辑控件

默认唤起快捷键为 ⌃⌥Space，默认录音快捷键为苹果听写键（F5，虚拟键码 `176` / `0xB0`），菜单栏键盘图标保持纯开/关入口。
原生端 `native/macos/Shortcut.swift` 采用按需双后端并保留角色（`toggle` / `dictation`，
同键冲突时 `toggle` 优先）：普通组合键及 `F1`–`F20` 仅使用 Carbon `RegisterEventHotKey` / `UnregisterEventHotKey`，
无需事件监听或辅助功能权限；仅在任一组配置了 `Dictation` 且 `AXIsProcessTrusted()` 为真时，
才安装只监听 `keyDown` / `keyUp` 的主动 `CGEventTap`（`.cgSessionEventTap` + `.defaultTap`），
吞掉裸按的键码 `176`（忽略系统自动附带的 `.maskSecondaryFn` 与 `.maskAlphaShift`）并异步携带角色触发浮窗，
避免弹出系统听写提示或触发超时禁用。
插件通过 `com.apple.accessibility.api` 通知与应用切换回调在权限变更后自动启用或卸载拦截器。
未授权、快捷键被占用或列表为空时，仍可使用菜单栏图标。
原生端在浮窗取得焦点前，通过 macOS 辅助功能接口确定原应用、编辑控件和选区。
目标信息留在本机，无需读取目标文档全文，也不安装或切换系统输入源。

按 Enter 或点蓝色箭头时，原生端复核目标，通常通过可写的 `AXSelectedText` 在原光标处插入定稿或替换原选区。
DSH 桌面版、Chromium 与 `WKWebView` 的 `contenteditable` 编辑器会报告写入成功却不更新正文，
Qt 等框架则不实现可写的 `AXSelectedText`，且 Qt 控件的 `AXWindow` 指向以原生 `NSWindow` 为父级的顶层 Qt 辅助元素。
原生端沿 `AXWindow` 的 `AXParent` 链核对所属 `NSWindow`，并依据 `AXDOMClassList`、
`AXDOMIdentifier` 或 `AXWebArea` 识别 Web DOM 编辑器。
针对 DSH 会话输入栏、侧边便笺、Electron 与 Web DOM 可编辑控件，
以及 `AXSelectedText` 不可写但仍可确认可编辑（`AXValue` 可写或 `AXEditable` 为真）的非只读文本控件，
插件先收起浮窗，等待原控件重新获得焦点后再复核目标与选区。
非 DSH 应用首次捕获尚未暴露编辑控件时，
插件会设置 `AXManualAccessibility` 并查询焦点窗口的 `AXChildren`（唤醒 Qt 5 `QNSView` 无障碍树），
必要时再探测首层子元素并短暂轮询等待初始化。
按块可编辑的 Web DOM 编辑器在窗口重新激活时若将焦点转至外层可编辑或文本框容器，
只要原段落的选区、字数和光标行号未变，焦点复核会识别外层容器与原段落之间的交接。
插件排除可识别的内嵌终端。无法确认原选区或编辑权限时保留草稿。
进程、窗口、控件和选区仍匹配时，向该进程投递一次 Unicode 文字事件，再核对光标和新增片段；
对于输入时会重绘替换段落节点的 Web DOM 编辑器，核对期间也会检查同一窗口内新获得焦点的 Web 编辑节点。
单次最多 32,767 个 UTF-16 码元。文本无法完整编码时提示手动复制，
含以 `\n` 或 `\t` 开头的文本（macOS `NSTextInputContext` 会将其解释为控制命令并可能触发发送）。
写入结果不确定时提示核对，不自动重试。成功后清空对应草稿，收起浮窗，焦点回到原应用。
编辑时若草稿非空，按 Esc 先通过 WebKit 编辑命令清空内容（可用 Command+Z 撤销）并保持浮窗打开；空白时再按 Esc 收起浮窗。
失焦或点菜单栏图标仍收起浮窗并保留内存中的草稿。切换应用后需要重新唤起。
没有辅助功能权限、无法确认目标或控件不支持写入时保留草稿供手动复制。
密码框和终端类应用禁止写入。插件不会自动粘贴或模拟发送按键。

### 识别不到输入框时仍然上屏

有些应用只公开一个没有控件的窗口，上述按控件确认的路径因此全部失效。
微信 4.2.1（Qt 5）就是如此：据反汇编判断，它只在检测到 VoiceOver 等辅助工具时才启用 `QAccessible`。
框架不能说明问题，同样基于 Qt 的 Telegram Desktop 会正常公开控件，
因此[产品设计](../DESIGN.md#识别不到输入框时仍然上屏)要求按窗口表现判断。

`Destination.Route` 区分三种上屏方式：`inPlace` 写 `AXSelectedText`，
`refocus` 还焦后投递事件并回读，`window` 只确认窗口。
常规捕获先唤醒辅助功能树并轮询，仍得到 `unsupported` 时才由 `WindowTarget` 检查焦点窗口。
焦点元素须为空，或只是应用、窗口、`AXGroup`、`AXUnknown`；窗口的子元素除标题栏按钮和 `AXTitleUIElement` 外，
也只能是不含控件的 `AXGroup` 或 `AXUnknown`。
遍历最多 32 个节点，超出或查询失败都不算未公开控件。
DSH 和 Electron 应用确定会公开控件，只是可能来不及，因此不进入这条路径。

满足条件时，`LSApplicationCategoryType` 为开发工具的应用返回 `protected`，因为此时无法识别内嵌终端；
`compatInsert` 关闭时返回 `hidden`，浮窗据此说明原因；开启时选用 `window`。
未声明类别的终端只能靠 `Destination.allowed` 的标识名单拦截。

投递前要求同一 `AXFocusedWindow` 连续五次、每次间隔 20 ms 保持焦点，给应用恢复焦点控件留出时间，600 ms 内未满足则留稿。
随后再检查一次窗口，唤起后才公开控件的应用返回 `changed`，重新唤起即走常规路径。
`TextEvents(singleLine:)` 拒绝一切换行与控制字符，浮窗用同样的规则提前禁用上屏并说明原因。

`window` 方式无法回读，因此上屏结果是 `posted` 而不是 `inserted`。
浮窗收到 `posted` 后用 WebKit 编辑命令清空草稿，不显示提示，重新打开后可用 Command+Z 恢复；
收到 `inserted` 时直接重置正文。
运行中关闭开关会立即撤回已捕获的 `window` 目标。

## 浮窗术语校对

浮窗按[全局范围](../DESIGN.md#随手使用全局术语)校对。
面板通过原生进程发出两种只读请求，参数均为 `{}`。
Host 在进程内调用 `POST /api/draft-glossary`，固定传 `sessionId: ''` 和 `workspaceId: null`。
面板不指定会话、工作区或路径，也不把草稿、选区或目标应用信息交给 Host 做匹配。

| 原生请求 | 面板接口 | 返回值 |
| --- | --- | --- |
| `glossary` | `getGlossary(signal)` | `{ version, rules, baseEnabled }`，`rules` 为 `@miorin/text-morphisms/glossary` 的 `EffectiveRule[]` |
| `glossaryVersion` | `glossaryVersion(signal)` | 当前版本字符串，用于采用前复核 |

Host 用 `resolve` 读取规则，只转发 `base` 和 `global` 两类规则的匹配字段。
原始版本含来源路径，Host 将其转换为不含路径的版本标识。
复核时优先以原始版本调用 `check`，没有缓存版本或返回 `409` 时重新调用 `resolve`。
未接入词库时两个查询都返回 `null`。

面板在本地匹配，按原文位置记录每一处的选择和忽略状态。
行内预览在编辑区原位显示，切换写法只更新预览。
打开预览和点「应用所选」时，面板都会复核草稿和词库版本，任一变化都要重新生成建议。
查询失败或词库停用时清除旧建议，不能用缓存结果改写草稿。
输入法组词和听写审阅优先处理键盘操作。
词库缺席或原生组件不支持查询时，面板仍能编辑、听写和上屏。

## 听写和润色

点击麦克风后读取 DSH 的语音服务与语言。云端识别先显示服务名和数据用途，确认后再申请系统权限。
Mac 使用 AVFoundation，Windows 使用 WinMM，Linux 使用 GStreamer 和 PulseAudio 接口。
三端统一为单声道 16 kHz PCM16，录音期间向面板报告电平，停止后封装为 WAV。
系统启用减少动态效果时，降低波形更新频率并取消横向滚动。
音频只留在内存中，时长上限取服务设置与 120 秒中的较小值。
取消、录音中失焦或设备中断都会丢弃音频。

原生端用私有管道向 Host 请求 `catalog`、`transcribe`、`postProcess`、`plan` 和 `polish`，按请求序号取消。
查询 `catalog` 时，若所选 `host-local` 识别器处于 `standby`，Host 尽力而为地调用可选的 `prepare` 预热。
转写前核对录音时与当前的服务、处理位置、语言和 WAV 格式。
服务变化时不改投其他识别器。
开始录音查询目录时，Host 还会通过进程内的 `POST /api/dictation-refine/local-models` 发出固定的 `wake` 操作。
口述润色插件决定是否预热自动模式的本地模型。
录音无需等待预热，预热失败不阻塞听写。

Host 通过 `GET /api/dictation-refine/plan` 读取启用步骤和个人听写纠错开关。
手动或自动模式下，单独开启个人听写纠错也能取得计划。
保留原文时仍取语音后处理选项。插件缺席时可正常听写。
计划格式错误时，Host 拒绝请求并记录警告，不提交润色正文。
每次调用 `POST /api/dictation-refine/polish` 前重新核对计划修订号和自动执行许可。

面板只提交修订号、触发方式、可选的布尔 `selection` 和本次听写或选中的文字。
桌面输入 Host 固定加上 `desktop: true`，省略 `sessionId` 和 `workspaceId`。
口述润色只为新听写按偏好请求桌面纠错，选区润色跳过纠错。
模型步骤按各自的参考设置使用命中的全局术语和动态例句。
桌面不使用工作区随附词，固定句仅按相关性检索。
向本机应用写入定稿不经过 Host。

## 验证范围

`pnpm test` 在一次性目录用 DSH Loader 加载插件真实补丁，验证 Web 和桌面分支、
进程启停、管道取消、识别器变化与润色请求边界。
同级目录中已有构建好的听写润色插件时，浮窗测试自动联测两个插件。
单独检出时，运行 `DICTATION_REFINE_DIR=/path/to/dsh-dictation-refine node --test test/panel.test.mts` 可强制联测。
该测试用合成录音和推理替身，检查录音前预热、自动回填、选区只传所选文字以及保留前后文。

同级目录还有构建好的草稿术语校对插件时，`test/glossary-integration.test.mts` 将三个插件接在一起。
也可用 `DICTATION_GLOSSARY_DIR` 和 `DICTATION_REFINE_DIR` 指定这两个构建目录。
测试用临时词库核对未确认时可见建议、确认后的双来源纠错、只提示例外、原文轨迹和撤回后的版本变化。
模型超时或失败时，浮窗保留已完成的本地纠错并说明原因。

在目标系统验收离线包时，先在源码根目录运行 `pnpm install --frozen-lockfile --ignore-scripts`。
将环境变量 `DSH_INPUT_TEST_BUNDLE` 设为解压后的 `desktop-input` 目录的绝对路径，再从源码根目录运行以下命令。
测试将插件链接到临时配置，检查 Web 不启动、桌面能就绪、切换快捷键不重启、停用与退出后进程消失。

```sh
node --test --test-name-pattern='desktop disable|Web profile loads' test/host.test.mts
```

macOS 自测使用静音采样缓冲、模拟电平和服务回复，驱动实际 WebKit 界面，并用真实的 AppKit 窗口验证「未公开控件」的判断。
词库场景核对两处术语、审阅时按回车不会上屏，以及一次 ⌘Z 可撤销整批应用。
给 `bin/darwin-arm64/bin/desktop-input "$PWD/bin/panel.js" --self-test` 设置 `DSH_INPUT_TEST_OUTPUT` 为已有的空目录，
可导出明暗截图与电平变化帧。
跨应用验收应覆盖原位插入、选区替换、焦点返回、切换应用、快捷键冲突、权限拒绝和不支持的编辑控件。
Mac 上在 DSH 桌面版的空白会话输入栏上屏一段带表情的中文，再从中间插入文字，选中新增部分并替换为多行内容。
每次确认草稿仅更新一次、光标位于新增内容末尾、会话未发送。
浮窗打开后移动原光标，应拒绝写入并显示原草稿。
保持「识别不到输入框时仍然上屏」默认开启，在微信「文件传输助手」中依次验证单行插入、
替换选中文字、上屏前切换到另一个微信窗口时留稿，以及消息从未自动发送。
人工验收另需覆盖实际设备和权限、真实识别和模型、菜单栏点击、系统输入法候选、手动复制和多显示器拖动。

## Windows 上屏实验

Windows x64 组件使用资源管理器通知区域和 `RegisterHotKey`。
需安装 Microsoft Edge WebView2 Runtime 123 或更新版本。
组件以当前用户身份运行，使用系统 WinMM 录音。
托盘图标重建时先尝试更新，失败再添加或稍后重试，保留内存中的草稿。
本地交叉编译的程序未签名。

唤起时先确认前台窗口和键盘焦点，拒绝已识别的终端、密码框和只读控件。
上屏前先把原窗口带回前台，等待应用恢复键盘焦点，复核进程及其创建时间、线程、窗口、控件和选区。

Unicode `EDIT` 和 Rich Edit 使用系统编辑消息，拒绝自动转换文本的样式，并复核长度、容量和修改标志。
单行拒绝换行，多行将换行编码为 CRLF。使用一次 `EM_REPLACESEL`，核对新长度、控件身份和光标位置。
Rich Edit 的选区把一个换行算作一个段落标记，`WM_GETTEXTLENGTH` 则将它展开成两个字符。
多行控件用[末行起点](https://learn.microsoft.com/en-us/windows/win32/controls/em-lineindex)加上
[末行长度](https://learn.microsoft.com/en-us/windows/win32/controls/em-linelength)计算文档末尾的位置，
让跨段选区、容量检查和写入后的光标使用相同的坐标。
自动折行不会额外占用位置。这些元数据无法排除同长度、相同选区的内容变更。
原生编辑控件被拒绝后不会再尝试其他路径。

网页输入框等控件可通过 Windows UI 自动化（UIA）公开键盘焦点和选区。
辅助进程在独立线程上查询，给 Chromium 最多约 300 毫秒初始化辅助功能树。
WebView2 的焦点子窗口可属于另一个进程，因此同时核对顶层窗口、子窗口及 UIA 元素的归属。
`TextPattern.GetSelection` 必须返回唯一可写范围，空范围表示光标。
上屏时比较原元素和范围的两个端点。只向原焦点窗口投递单行文字的 `WM_CHAR`，拒绝换行、制表符和其他控制字符。
同一网页中的多个输入框可能共享窗口句柄。每次只投递一个 Unicode 码点，代理对连续投递。
等原 UIA 元素报告光标已移动，复核焦点后才继续，最后在新光标之前用 `FindText` 核对本次定稿。
只有选区尚未变化时才轮询，单个字符等待预算为 600 毫秒，整段投递预算为 5 秒。
界面自动跳到下个输入框、超时或结果不明时停止投递，保留草稿且不补发。
已投递的字符无法撤回。

在交互式 Windows 桌面用 PowerShell 进入解压后的 `desktop-input` 目录。
以下检查使用普通用户权限，只向独立子进程创建的 `EDIT` 和 Rich Edit 测试框写入固定文本。
仅测试框会被全文回读，控制台只报告检查结果。

```powershell
$env:DSH_INPUT_EXE = (Resolve-Path '.\node_modules\@miorin\dsh-desktop-input-win32-x64\bin\desktop-input.exe').Path
$env:DSH_INPUT_PANEL = (Resolve-Path '.\bin\panel.js').Path
& $env:DSH_INPUT_EXE --probe | Out-Host
$LASTEXITCODE
```

如果系统没有自动激活测试窗口，按提示在 8 秒内点击该窗口。
测试进行时不要输入或切换应用。下表在两类控件上各执行一次，Rich Edit 另测插入换行和替换跨段选区。
通过时应看到十行 `PASS`，退出码为 `0`。
`FAIL` 或非零退出码表示未通过，未能取得前台焦点也算失败。

| 场景 | 首个编辑框的预期结果 | 两框合计写入次数 |
| --- | --- | --- |
| `insert` 在 🙂 后插入 | `甲🙂你好，世界🌏旧文乙`，光标在 🌏 后 | 1 |
| `replace` 选中「旧文」后替换 | `甲🙂你好，世界🌏乙`，光标在 🌏 后 | 1 |
| `focus-changed` 确认前聚焦第二个框 | `甲🙂旧文乙`，拒写 | 0 |
| `caret-moved` 确认前移动光标 | `甲🙂旧文乙`，拒写 | 0 |

表中每项都会再次尝试同一确认，第二个框必须始终保持 `甲🙂旧文乙`。
接收端统计两个编辑框收到的回车按键、回车或换行字符及粘贴消息，所有场景都要求 `sendKeys=0`。
这个检查不启动 WebView2，也不验证第三方应用的发送逻辑。

若另有插件源码和 Go 1.22 或更新版本，保留以上两个环境变量，切换到源码根目录执行以下命令。
第一轮加载实际面板，检查启动期间关闭管道、就绪、注册或撤销 F20 和正常退出。
第二轮在临时面板副本上驱动选区替换，要求真实窗口在前台，核对只写一次、没有发送按键且原框恢复焦点。
独立的 WebView2 测试窗口验证网页选区替换、空白可编辑区域插入、同页换焦、移动光标和受保护控件。
其中自动换焦用例在首字写入时切换到另一个输入框，要求停止写入且第二个框保持空白。

```powershell
go -C native/windows test -count=1 -v -run TestWindowsPanel
$env:DSH_INPUT_INTERACTIVE = '1'
go -C native/windows test -count=1 -v -run '^TestWindows(Panel|WebField)$'
Remove-Item Env:DSH_INPUT_INTERACTIVE
```

Windows 上也可在 `native/windows/` 运行 `go run . --probe`。
Go 模块依赖和第三方许可随源码维护。在 Mac 上可在该目录执行以下命令。
竞态测试覆盖录音状态、热键解析、管道和受控目标，交叉编译与静态检查不会执行 Win32 调用。

```sh
go mod verify
go test -race ./...
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go vet ./...
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go test -c -o "${TMPDIR:?}/desktop-input.test.exe"
```

## Linux 上屏实验

Linux 组件在本地图形会话中使用系统 `/usr/bin/python3`（3.9 及以上）、PyGObject、
GTK 3 和 WebKitGTK 4.1（引擎 2.46 及以上）。
以下是 Debian 或 Ubuntu 上常见的系统包。
浮窗需要第一行，其余按所需功能安装。

| 功能 | 系统包或服务 |
| --- | --- |
| 编辑器 | `python3`、`python3-gi`、`gir1.2-gtk-3.0`、`gir1.2-webkit2-4.1` |
| 上屏 | D-Bus 用户会话、`gir1.2-atspi-2.0`、`at-spi2-core` 和目标应用的无障碍接口 |
| X11 全局键 | `libxcb1` |
| Wayland 不抢焦按钮 | `gir1.2-gtklayershell-0.1` 和支持该协议的合成器，可选 |
| 录音 | `gir1.2-gstreamer-1.0`、`gstreamer1.0-plugins-base`、`gstreamer1.0-pulseaudio` 和 PulseAudio 或 `pipewire-pulse` |

X11 通过 XCB 被动注册全局键。Wayland 不尝试截获 XWayland 按键。
在支持 GtkLayerShell 的桌面，键盘按钮不会获得键盘焦点。
其他 Wayland 桌面可能在按下按钮时切换焦点，因此仅在指针移入时记住目标，最多两秒，离开即清除。
若点击抢走焦点，先隐藏按钮再等待原输入框重新获得焦点并复核原选区。
点击过迟或位置改变时仍可编辑和复制。
Weston 重新显示按钮后可能需要再点回原框。

确认上屏先隐藏浮窗，最多等 600 毫秒让目标自然恢复焦点。
复核进程、窗口及标题指纹、控件、可编辑状态、长度、光标和选区。
仅支持公开 `Text` 和 `EditableText` 接口的 `ENTRY` 或 `TEXT` 控件，拒绝密码框及可识别的终端。
最多提交 32,767 个 Unicode 字符，只有明确声明多行的目标允许换行。
无法确认时保留草稿。

验证受控控件时，在有 D-Bus 和 AT-SPI 的桌面中使用普通用户，从源码 `native/linux/` 按会话选择一条命令。
测试程序与交付包使用同一套目标判断和写入逻辑，无需安装 DSH 或更换输入法。

```sh
python3 -B probe.py x11 --extra
python3 -B probe.py wayland --extra
```

程序只允许指定的 GTK 后端。首行应分别显示 `GdkX11Display` 或 `GdkWaylandDisplay`。
在 Wayland 会话中运行 `x11` 可能走 XWayland，不能据此认定 Wayland 原生路径通过。
窗口未自动激活时按提示点击测试窗口，运行期间不要输入或切换应用。

控制器只遍历本次子进程的窗口，经 AT-SPI 查找两个 `Gtk.Entry`，核对活动窗口、焦点、可编辑性、光标和选区。
使用与 Windows 实验相同的初始文本和定稿。
换焦用例将两个光标放在同一位置，确保控件变化本身会阻止写入。
通过时退出码为 0。前四项检查单行输入，后四项检查 `Gtk.TextView` 多行插入、正反向替换和密码框拒写。
`changes` 是两个输入框发出的正文变更次数，`sendKeys` 统计回车、激活和粘贴信号。

```text
PASS insert changes=1 sendKeys=0
PASS replace changes=2 sendKeys=0
PASS focus-changed changes=0 sendKeys=0
PASS caret-moved changes=0 sendKeys=0
PASS multiline changes=1 sendKeys=0
PASS multiline-replace changes=2 sendKeys=0
PASS multiline-reverse changes=2 sendKeys=0
PASS password protected
```

替换分两步。程序先在选区末尾插入定稿，只回读新增片段，复核长度、焦点、光标和选区后再删除旧选区并复查。
两步之间发生变化时会停止，可能同时留下旧文和定稿。
确认只能使用一次，失败不会自动重试。程序不合成按键或调用剪贴板粘贴。
GTK 选择文字或组字可能改变 X11 主选区（中键粘贴），原应用清除选区时拒绝写入。
保留草稿，重新选中原文后再开窗确认。
在同目录运行 `python3 -B -m unittest -v` 可单独测试中断和失败路径，无需图形环境。

已在 arm64 虚拟机中对 X11、Weston 和 Sway 验证受控 GTK 控件及真实 WebKitGTK 浮窗。
X11 上用 IBus 智能拼音和 Fcitx 5，Sway 上用 Fcitx 5，输入 `nihao` 后空格选词只更改草稿，另按 Enter 才向原框插入一次。
Weston 测试使用 Fcitx 5 的 GTK 3 前端，停用其 Wayland 扩展以免与桌面输入面板争用。
在这两种嵌套 Wayland 桌面上，IBus 的独立 GTK 候选窗会令浮窗失焦收起。
虚拟声源与模拟服务可覆盖录音到自动润色的请求流程。
实机仍需检查设备授权、真实语音服务和目标应用自身的输入行为。
