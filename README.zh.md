# dsh-desktop-input

[English](README.md)

在 Mac 的 DSH 桌面版中试用缩写合并和选区上屏。文字只会插入插件自带的实验接收框。
无需麦克风、辅助功能权限、系统输入源或模型。

## 构建与使用

使用安装了 Swift 6、Node.js 24 和 pnpm 的 Mac。
源码链接 `../../packages/` 下三个本地开发包，先构建 `cs-ai-acronyms`、`text-morphisms` 和 `dsh-voice-dictation`。
在本目录运行 `pnpm install --frozen-lockfile` 和 `npm run build`，再从 DSH 桌面版的 **插件 → 添加插件** 选择本目录。

1. 点击 Mac 菜单栏的键盘图标。浮窗沿用 DSH 主输入栏的布局，语言与深浅色跟随 Mac 系统。
   点击「＋」可粘贴文字、查看快捷键或关闭窗口。
2. 点击「合并缩写」处理选区，没有选区时处理整段。
   在「改动」菜单中选一处即可撤回或恢复。
3. 点击蓝色箭头或按 Enter 替换实验框里的选中文字，Shift+Enter 换行。
   插入、移动接收框光标或重开浮窗后，在接收框或箭头旁的菜单中选择「使用当前选区」再确认。

关闭任一窗口会同时收起两窗，草稿留在内存中。
停用「桌面输入」或退出 DSH 会丢弃草稿。若辅助进程异常退出，重新启用插件即可重试。
当前样机不支持外部应用和其他平台。

在 DSH 开发环境中运行 `npm test` 和 `npm run check`。
Mac 测试会短暂创建菜单栏图标，在隐藏窗口中操作 AppKit 编辑器。

[项目文档](docs/README.md)
