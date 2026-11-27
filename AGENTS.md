# AGENTS

本文件指导自动化助手在 Sidebar Layout 项目中工作。

开始任务前，必须先阅读并遵循工作区公共规则 [../../AGENTS.md](../../AGENTS.md)，再阅读本文件。以下仅列出项目专属要求。

## 项目入口

- `DESIGN.md`：产品愿景、目标体验与成功标准。
- `docs/implementation.md`：原生侧栏约束、数据模型、DOM 规则、测试要求与当前边界。
- `README.md`：项目结构、开发命令、打包与部署边界。
- `module/README.md`：模块使用说明与版本记录。
- `module/scripts/`：运行时代码；`module/styles/`：样式；`module/lang/`：本地化。
- `tests/`：布局逻辑、侧栏 DOM 与编辑器测试。

## 领域术语

区分入口、标签、动作、槽位、分组、收起与未安置，定义见 `docs/implementation.md` 第 3 节。
区分存储布局、解析布局与草稿；布局来源只有 `user`、`world`、`native` 三种。

## 实现原则

本模组只拥有侧栏导航层：原生标签按钮只移动、只加 `hidden`，不删除、不克隆；
不修改 `CONFIG.ui.sidebar.TABS`，不替换 `CONFIG.ui.sidebar` 或任何标签应用。
动作入口转发到原生按钮的点击，不复制核心处理逻辑。

## 验证与部署

完整测试与检查命令为 `npm test` 与 `npm run check`；发行时执行 `npm run package`。

重点检查收起标签的可唤起性、`changeTab` 不抛错、聊天提示点、分组激活与上次使用、未安置标签位置、动作转发与拦截器、预览恢复和布局来源切换。
界面变更在隔离的 Foundry 测试实例中验证，同时观察 GM 与玩家视角；检查结束后恢复测试布局与视口。
