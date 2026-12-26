# 项目文档

- [产品设计](../DESIGN.md)记录目标体验与成功标准。
- [使用说明](../README.zh.md)介绍配置与操作，[项目约定](../AGENTS.md)记录开发与验证规则。
- [按平台交付](#按平台交付)说明主包与原生组件的分工、加载过程和发布顺序。
- [Windows 上屏实验](#windows-上屏实验)仅用于验证标准编辑框，独立于 Mac 插件运行。
- [Linux 上屏实验](#linux-上屏实验)分别验证 X11 与 Wayland 下的 GTK 输入框。

## 按平台交付

本节是[单插件交付设计](../DESIGN.md#一个插件按平台交付)的实现方案。
当前只构建 `darwin-arm64`。主包保留 `bin/panel.js`，AppKit 辅助进程随匹配的平台包交付。
Windows 和 Linux 仍处于实验阶段，下文对两者的要求用于未来接入。

### 构建与安装

源码中的 `platforms/targets.mts` 记录系统、架构、包名、精确版本、可执行入口、后端和协议版本。
Host 内联这份清单。`scripts/platform.mts` 拒绝重复目标，核对开发清单的系统和依赖版本，并按目标生成交付清单。

| 产物 | 内容与约束 |
| --- | --- |
| `@miorin/dsh-desktop-input` | 唯一声明 `dsh.bundle` 的主包，沿用条目 `dsh-desktop-input`。包含 Host、设置 Client、共用 React 面板、语言和详情资源，移出原生可执行文件。 |
| 平台包，如 `@miorin/dsh-desktop-input-darwin-arm64` | 普通 npm 依赖。只带本目标预构建程序、必要资源、许可和可解析的清单。没有 DSH 条目、设置或安装脚本。 |

主包在 `optionalDependencies` 中逐个锁定平台包的精确版本。
pnpm 根据平台包的 `os`、`cpu` 筛选压缩包，Linux 在二进制依赖特定 C 库时增加 `libc`。
若某个实现完全与架构无关，可只限定系统并列明系统依赖。
包管理器仍可能查询所有候选版本，锁文件也可能记录其他目标。
显式配置 `supportedArchitectures` 可以预装多个目标。
安装器只知道安装环境，无法按 Web 或桌面配置过滤下载。

按[开发验证](../README.zh.md#开发验证)安装依赖。
工作区的 pnpm 覆盖规则把平台包链接到 `bin/darwin-arm64/`。
首次安装时目标目录可能还不存在，`prepare` 构建后会验证链接。
`npm run build` 生成本机程序并检查架构及本地签名。
`npm run pack:platform` 在独立的 `bin/delivery-*/` 目录中打包，去除开发依赖和脚本。
编译目标下限为 macOS 14。直接在源码根目录运行 `npm pack` 只用于清点文件，仍会保留开发清单。
离线链接同目录下的 `desktop-input/`，复制时保留预装的 `node_modules` 和执行权限。
单个主包压缩包不含原生程序。开发链接、离线目录和常规安装共用以下解析过程。

### 从启用到就绪

1. `dsh.bundle.platforms` 只声明已有交付目标的 Host 操作系统。
   插件先检查启动器提供的 `profileContext.name`，仅本机 `desktop` 进入解析流程。
   按 Host 的 `process.platform`、`process.arch` 和必要的系统库条件选出唯一目标。
   浏览器、物理 CPU 型号和继承的环境变量不决定目标。
2. 以主包入口为基准，用 `createRequire(import.meta.url).resolve()` 定位目标包显式导出的清单。
   核对包名、精确版本、目标、协议、后端和入口。
   解析符号链接后，检查指定入口是平台包真实目录内的可执行普通文件。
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
Windows 优先使用系统 WebView2，缺失时提示补齐运行环境。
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

两个 npm 包通过同一仓库的 `publish.yml` 发布。
首次绑定由维护者在插件根目录运行 `node platforms/bootstrap-oidc.mts` 并完成 npm 验证。
推送版本标签后，工作流在 Apple 芯片的 Mac 上构建并测试。
平台包按精确版本取用，主包使用 `dsh-0.4.0` 通道。
GitHub Release 同时提供两个 npm 压缩包和预装依赖的离线目录归档，供受限网络和新版本等待期内使用。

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

DSH Host 通过 `profileContext.name` 识别桌面配置，在 macOS 上用 Cordis 的 `ctx.effect` 管理一个辅助进程。
AppKit 创建单个无标题栏面板，在不持久化的 WKWebView 内加载本地打包的 React 入口，禁止网页发起网络请求和外部导航。
编辑器就绪、菜单栏入口可用后，辅助进程写出一行不超过 1024 字节的 JSON。
首包包含 `type: ready`、`protocol: 1`、`backend: appkit` 和 `capabilities`。
Host 确认后才下发快捷键与偏好。能力变化时只发送 `type: capabilities` 和完整的 `capabilities`。

| 能力 | 含义 |
| --- | --- |
| `accessibility` | 辅助功能是否已授权。每次上屏仍需复核目标。 |
| `microphone` | `prompt` 待授权、`granted` 已授权且有设备、`denied` 拒绝、`unavailable` 受限或不可用。 |
| `shortcuts` | `off` 未配置、`available` 全部注册成功、`limited` 有一项或多项未生效。 |

授权回调、辅助功能通知、应用激活和快捷键变更会触发复查，另有约 30 秒的定时复查。
状态检查不会启动录音或请求授权。停用时 Host 取消请求，关闭管道并等待进程退出，超过 1.5 秒强制终止。
Host 消失时，辅助进程读到 EOF 退出。

`src/panel/` 使用 `@miorin/dsh-voice-dictation` 的听写状态机、React 控件和行内审阅。
WebKit 管理草稿、选区、输入法和编辑撤销。面板为共享控件提供按钮与图标，外观跟随 Mac。
界面语言通过 Host 观察 DSH `settings` 中的 `locale.preference` 及 `settings/document-updated` 事件，
经管道推送给辅助进程，同步更新浮窗文案、语音控件提示与菜单栏标题及工具提示。
DSH 未设置语言时回退到 macOS `Locale.preferredLanguages` 和英文；已设置但不属于插件支持的八种语言时回退为英文。
Host 通过 `Config.shortcuts`（唤起快捷键，默认 `['Control+Option+Space']`，
`volatile()`）、`Config.dictationShortcuts`（录音快捷键，默认 `['Dictation']`，
`volatile()`）与 `Config.autoDictate`（默认 `false`，`volatile()`）提供两组互斥快捷键和「打开时默认语音输入」开关，
并以 `Config.compatInsert`（默认 `true`，`volatile()`）提供「识别不到输入框时仍然上屏」开关，
Client 在 `plugins.bundle.config` 详情页渲染对应设置项（并调用 `settings.configure({ auto: false })` 禁用自动表单）。
在详情页录入快捷键时会调用可选的 `shortcuts.recording(true/false)` 暂缓宿主快捷键拦截，
跨组录入同一按键时会自动从另一组移除。
配置变更经 `loader/volatile-update` 实时推送 `shortcuts`（`{ toggle, dictation }`）、
`autoDictate` 和 `compatInsert` 事件给辅助进程，无需重启或丢弃草稿。
唤起浮窗时原生端发送 `open` 事件（附带 `canDictate` 与 `forceDictate`）：
菜单栏与唤起快捷键置 `forceDictate: false`（仅在普通目标、`unsupported`、
`hidden` 或 `permission` 时置 `canDictate: true`，由 `autoDictate` 与空草稿决定是否静默预检 `catalog` 并自动开始听写）；
录音快捷键在无待核对上屏警告且未聚焦/受保护时直接响系统提示音而不弹窗，
成功捕获目标时置 `forceDictate: true` 直接收起选区到末尾并开始录音。
面板已打开时，菜单栏图标仍直接收起窗口，唤起与录音快捷键改为发送 `shortcut`（`'toggle'` / `'dictation'`）信号：
`'toggle'` 在空草稿时直接关闭，有草稿时直接上屏关闭，
录音/转写/润色中则置位 `pendingClose` 等落盘后自动上屏关闭（无法上屏、冲突或错误时经 `beep` 提示并保留浮窗）；
`'dictation'` 会解除 `pendingClose`，在录音中停录落稿，在空闲或提示态下开始下一段录音。
开始编辑、`Esc` 与 `⇧⌘D` 同样解除 `pendingClose`。
本地「合并缩写」调用 `@miorin/text-morphisms` 和内置缩写表，使用同一套对照控件。
浮窗最宽 872 点，默认单行及空草稿听写高 50 点。
折行、带草稿听写和审阅时向上展开，不改变已有正文宽度，正文达到 336 点后在编辑区内滚动。

## 唤起与上屏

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

## 听写和润色

点击麦克风后读取 DSH 的语音服务与语言。云端识别先显示服务名和数据用途，确认后再申请系统权限。
AVFoundation 在串行队列中采集单声道 16 kHz PCM16，每 800 帧计算一次均方根振幅，向 80 条刻度追加一条。
系统启用减少动态效果时，降低波形更新频率并取消横向滚动。
音频只留在内存中，时长上限取服务设置与 120 秒中的较小值。
取消、录音中失焦或设备中断都会丢弃音频。

原生端用私有管道向 Host 请求 `catalog`、`transcribe`、`postProcess`、`plan` 和 `polish`，按请求序号取消。
查询 `catalog` 时，若所选 `host-local` 识别器处于 `standby`，Host 尽力而为地调用可选的 `prepare` 预热。
转写前核对录音时与当前的服务、处理位置、语言和 WAV 格式。
服务变化时不改投其他识别器。
`postProcess` 通过进程内的 `/api/dictation-refine/plan` 读取语音输入后处理选项（保留原文时同样生效）。
润色通过进程内的 `/api/dictation-refine/plan` 和 `/api/dictation-refine/polish` 使用现有插件，
只提交版本、触发方式、可选的布尔 `selection`（用于选区润色）和本次听写或选中的文字。
没有会话或工作区标识，模型不附带个人术语与例句。未启用润色时仍能转写和编辑。
向本机应用写入定稿不经过 Host。

## 验证范围

`npm test` 在一次性目录用 DSH Loader 加载插件真实补丁，验证 Web 和桌面分支、
进程启停、管道取消、识别器变化与润色请求边界。
macOS 自测使用静音采样缓冲、模拟电平和服务回复，驱动实际 WebKit 界面，并用真实的 AppKit 窗口验证「未公开控件」的判断。
给 `bin/darwin-arm64/bin/desktop-input "$PWD/bin/panel.js" --self-test` 设置 `DSH_INPUT_TEST_OUTPUT` 为已有的空目录，
可导出明暗截图与电平变化帧。
跨应用验收应覆盖原位插入、选区替换、焦点返回、切换应用、快捷键冲突、权限拒绝和不支持的编辑控件。
在 DSH 桌面版的空白会话输入栏上屏一段带表情的中文，再从中间插入文字，选中新增部分并替换为多行内容。
每次确认草稿仅更新一次、光标位于新增内容末尾、会话未发送。
浮窗打开后移动原光标，应拒绝写入并显示原草稿。
保持「识别不到输入框时仍然上屏」默认开启，在微信「文件传输助手」中依次验证单行插入、
替换选中文字、上屏前切换到另一个微信窗口时留稿，以及消息从未自动发送。
人工验收另需覆盖实际设备和权限、真实识别和模型、菜单栏点击、系统输入法候选、手动复制和多显示器拖动。

## Windows 上屏实验

这个独立程序在 Windows x64 桌面上启动一个子进程，创建两个内容相同的标准 `EDIT` 编辑框。
控制器只向子进程报告的编辑框发送消息，逐次检查进程归属，确认时复核前台窗口、焦点控件与选区。
程序只用 `EM_REPLACESEL` 提交固定文本，不使用剪贴板或模拟键盘。
确认只能使用一次，超时也不重试。仅测试框会被全文回读，控制台只报告检查结果。
实验不注册热键，不安装到 DSH，也不参与 Mac 构建。

在交互式 Windows 桌面打开 PowerShell，从可执行文件所在目录运行，普通用户权限即可。

```powershell
.\desktop-input-probe-windows-x64.exe
$LASTEXITCODE
```

如果系统没有自动激活测试窗口，按提示在 8 秒内点击该窗口。
测试进行时不要输入或切换应用。通过时应看到四行 `PASS`，退出码为 `0`。
`FAIL` 或非零退出码表示未通过，未能取得前台焦点也算失败。

| 场景 | 首个编辑框的预期结果 | 两框合计写入次数 |
| --- | --- | --- |
| `insert` 在 🙂 后插入 | `甲🙂你好，世界🌏旧文乙`，光标在 🌏 后 | 1 |
| `replace` 选中「旧文」后替换 | `甲🙂你好，世界🌏乙`，光标在 🌏 后 | 1 |
| `focus-changed` 确认前聚焦第二个框 | `甲🙂旧文乙`，拒写 | 0 |
| `caret-moved` 确认前移动光标 | `甲🙂旧文乙`，拒写 | 0 |

每项都会再次尝试同一确认，第二个框必须始终保持 `甲🙂旧文乙`。
接收端统计两个编辑框收到的回车按键、回车或换行字符及粘贴消息，所有场景都要求 `sendKeys=0`。
这只能验证测试控件没有收到这些消息。
复核与写入之间仍有时间间隔，尚未覆盖真实浮窗还焦、微信、浏览器、其他自定义编辑器或应用自己的发送逻辑。

从源码复现时，在仓库的 `native/windows/` 目录使用 Go 1.22 或更新版本，无第三方依赖。
在 Mac 上可执行以下命令。`go test` 用内存模型运行相同场景，另测误发送检测和写入超时。
交叉编译与静态检查均不会执行 Win32 调用。

```sh
go test -v ./...
GOOS=windows GOARCH=amd64 go vet ./...
GOOS=windows GOARCH=amd64 go build -trimpath -o "${TMPDIR:?}/desktop-input-probe-windows-x64.exe" .
```

Windows x64 上也可在该目录直接运行 `go run .`。

## Linux 上屏实验

在有 D-Bus 会话和 AT-SPI 无障碍服务的 Linux 图形桌面运行。
需要 Python 3.9 或更新版本、PyGObject、GTK 3 和 AT-SPI 2 的类型库。
在 Debian 或 Ubuntu 上，对应的包通常是 `python3-gi`、`gir1.2-gtk-3.0`、`gir1.2-atspi-2.0` 和 `at-spi2-core`。
使用普通桌面用户，从 `native/linux/` 目录按当前会话选择一条命令，无需安装 DSH 或更换输入法。

```sh
python3 probe.py x11
python3 probe.py wayland
```

程序只允许指定的 GTK 后端。首行应分别显示 `GdkX11Display` 或 `GdkWaylandDisplay`。
在 Wayland 会话中运行 `x11` 可能走 XWayland，不能据此认定 Wayland 原生路径通过。
窗口未自动激活时按提示点击测试窗口，运行期间不要输入或切换应用。

控制器只遍历本次子进程的窗口，经 AT-SPI 查找两个 `Gtk.Entry`，核对活动窗口、焦点、可编辑性、光标和选区。
使用与 Windows 实验相同的初始文本和定稿。
换焦用例将两个光标放在同一位置，确保控件变化本身会阻止写入。
通过时退出码为 0，应看到以下四行。
`changes` 是两个输入框发出的正文变更次数，`sendKeys` 统计回车、激活和粘贴信号。

```text
PASS insert changes=1 sendKeys=0
PASS replace changes=2 sendKeys=0
PASS focus-changed changes=0 sendKeys=0
PASS caret-moved changes=0 sendKeys=0
```

替换分两步。程序先在选区末尾插入定稿，复核中间文本、焦点和光标后再删除旧选区。
两步之间发生变化时会停止，可能同时留下旧文和定稿。
确认只能使用一次，失败不会自动重试。程序不合成按键或调用剪贴板粘贴。
GTK 选择文字可能改变桌面的主选区（中键粘贴）。
在同目录运行 `python3 -B -m unittest -v` 可单独测试中断和失败路径，无需图形环境。

本实验只验证受控 GTK 控件。第三方编辑器、真实浮窗还焦、全局快捷键和输入法候选仍需单独验证。
