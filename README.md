# Sidebar Layout · 侧栏布局

面向 Foundry VTT V13 的右侧侧栏布局模组。用户可以调整标签顺序、收起不常用的标签、把相关标签并入分组，并把设置动作放到侧栏上一键打开。

产品目标与成功标准见 [DESIGN.md](DESIGN.md)，实现约束见 [docs/implementation.md](docs/implementation.md)，安装和操作见 [module/README.md](module/README.md)。

## 目录

- `module/`：Foundry 模组源码，可安装到 `Data/modules/sidebar-layout/`。
- `module/scripts/layout.mjs`：存储布局归一化、当前入口解析与草稿编辑的纯逻辑。
- `module/scripts/sidebar.mjs`、`actions.mjs`：原生按钮登记、导航重排、分组状态同步与动作转发。
- `module/scripts/editor.mjs`：ApplicationV2 布局编辑器；`main.mjs` 注册设置、菜单、快捷键、钩子与公开 API。
- `module/styles/`、`module/lang/`：侧栏和编辑器样式、中英本地化；`module/styles/shared/theme.css` 是从同级 `bifrost` 同步生成的共享灰紫主题。
- `tests/`：布局逻辑、侧栏 DOM、编辑器交互与样式约束的回归测试。
- `tools/`：打包、本地化检查与共享主题同步（`sync-shared.mjs`）；`dist/` 保存打包输出，不纳入版本管理。

## 开发与验证

在项目目录运行：

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm run check
```

`pnpm test` 运行纯逻辑测试与 jsdom 夹具；`pnpm run check` 校验共享主题与同级 `bifrost` 零漂移（缺少 `bifrost` 检出时跳过），并检查中英本地化键覆盖、键集一致性、脚本语法与 `tsc --noEmit` 类型检查；`pnpm run sync:shared` 重新生成共享主题。

界面变更在隔离的 Foundry V13 实例中验证。从工作区根目录运行下列命令，把 `my-test-world` 换成测试世界 id。启动器将 `module/` 链接到隔离数据目录，并使用独立的世界副本和端口。

```sh
node tools/fvtt-dev.mjs --link sidebar-layout --world my-test-world
```

验证时区分夹具结果与实机观察。实机重点检查 GM 与玩家视角、模组标签、聊天提示点、弹出窗口、键盘焦点、窗口缩放和预览恢复；结束后恢复测试布局与视口。

## 打包与部署

```sh
pnpm run package
```

该命令需要 `zip`，输出 `dist/sidebar-layout-v<version>.zip`。压缩包顶层为 `sidebar-layout/`，只包含可安装的模组文件。

将顶层目录解压到 Foundry 数据目录的 `Data/modules/`，重启 Foundry，然后在世界的模组管理器中启用 **Sidebar Layout · 侧栏布局**。开发源码、运行副本和世界数据分别管理；仓库修改不会自动同步到日常运行目录。

## 边界

模组仅重排右侧侧栏导航；保留原生标签应用、按钮和设置动作处理。各目录的内容、搜索和列表仍由 Foundry 或提供该标签的模组管理。设置标签内部的动作顺序、左侧场景控件、玩家列表和快捷栏保持原样。
