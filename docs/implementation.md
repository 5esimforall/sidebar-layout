# Sidebar Layout 实现说明

本文规定实现结构、数据模型、DOM 约束与验证要求；产品愿景见 [../DESIGN.md](../DESIGN.md)。
目标平台为 Foundry VTT V13，源码依据为 13.351（`client/applications/sidebar/sidebar.mjs`、`client/applications/api/application.mjs`、`templates/sidebar/tabs.hbs`）。

## 1. 原生侧栏的约束

实现只拥有导航层。以下约束来自 13.351 源码，决定了“移动按钮而不删除、不替换”的做法：

| 约束 | 源码依据 | 实现规则 |
| --- | --- | --- |
| `changeTab` 必须找到按钮 | `ApplicationV2#changeTab` 在 `this.#content`（无边框应用即 `#sidebar` 本身）中查询 `.tabs [data-group="primary"][data-tab=X]`，找不到即抛错 | 原生标签按钮永远留在 `#sidebar` 内某个带 `tabs` 类的容器中；收起只加 `hidden` |
| 激活状态只在 `.tabs` 内同步 | `changeTab` 遍历 `.tabs [data-group]` 切换 `active` 与 `aria-pressed` | 子标签栏和收起容器都带 `tabs` 类 |
| 标签内容依赖占位元素 | `Sidebar#_configureRenderOptions` 按 `TABS` 键生成 `<template id>`；`_insertElement` 找不到同 id 元素时追加到 `document.body` | 不修改 `CONFIG.ui.sidebar.TABS`，不替换 `CONFIG.ui.sidebar` |
| 点击由应用根元素委托 | `#sidebar` 上的 click/contextmenu 委托处理 `data-action="tab"` | 移动后的原生按钮保持原有左键切换、右键弹出行为 |
| 聊天提示点依赖相邻选择器 | `ChatLog` 使用 `#sidebar .tabs [data-tab="chat"] + .notification-pip` | 以 `<li>` 为单位整体移动原生按钮 |
| 导航只渲染一次 | `Sidebar#_renderHTML` 非首次渲染只重绘各标签，不重绘 `tabs` 部件 | 首次 `renderSidebar` 时登记原生按钮；之后由本模组负责重排 |
| 原生顺序即插入顺序 | 模组在 `setup` 前后修改 `CONFIG.ui.sidebar.TABS`（如 Slow Insert），`initializeUI` 在 `setup` 之后渲染侧栏 | 以首次渲染时导航中的 `<li>` 顺序作为原生顺序 |

设置标签的核心按钮是 `button[data-action="openApp"][data-app]`，处理函数 `Settings.#onOpenApp` 为私有。
动作入口通过对原生按钮调用 `click()` 转发，
设置页根元素上的捕获监听（例如 Mod Manager 的拦截器）和核心委托处理都会照常执行。
设置标签弹出窗口也触发 `renderSettings`；动作目录只读取 `ui.settings` 对应的侧栏实例。

## 2. 目录结构

```
projects/sidebar-layout/
  AGENTS.md  DESIGN.md  README.md  package.json
  docs/implementation.md
  module/
    module.json  README.md
    scripts/
      constants.mjs   模块 id、设置键、钩子名
      layout.mjs      纯逻辑：归一化、解析、编辑操作（不访问 DOM 与 game）
      actions.mjs     动作目录：核心设置动作发现、外部注册、调用
      sidebar.mjs     SidebarController：登记原生按钮、应用解析结果、事件与状态同步
      editor.mjs      LayoutEditor（ApplicationV2）
      main.mjs        设置、菜单、快捷键、钩子与公开 API
    styles/sidebar-layout.css
    lang/en.json  lang/cn.json
  tests/
    layout.test.mjs  sidebar.test.mjs  editor.test.mjs
  tools/
    package.mjs  check-lang.mjs
```

`module.json`：id `sidebar-layout`，标题 `Sidebar Layout · 侧栏布局`，版本 `0.1.0`，
兼容 `minimum 13 / verified 13.351 / maximum 13`，
语言映射沿用 Mod Manager 的写法（`en`，以及 `cn`、`zh`、`zh-CN`、`zh-Hans` 指向 `lang/cn.json`）。
本地化键前缀为 `SIDEBARLAYOUT.`。

## 3. 术语

| 术语 | 含义 |
| --- | --- |
| 入口（entry） | 侧栏上可放置的一个目标，以入口键标识 |
| 入口键（entry key） | `tab:<tabId>` 或 `action:<actionId>` |
| 标签（tab） | Foundry 原生侧栏标签，`tabId` 即 `data-tab`（如 `actors`、`slowinsert`） |
| 动作（action） | 点击后打开窗口或执行命令的入口；核心动作 id 为 `core.<data-app>`，外部动作 id 为 `<moduleId>.<name>` |
| 槽位（slot） | 主侧栏中的一个位置：单个入口或一个分组 |
| 分组（group） | 只含标签的槽位，拥有 `id`、`label`、`icon` 与有序成员 |
| 收起（hidden） | 不在侧栏显示、但仍保留在 DOM 中的标签 |
| 未安置（unplaced） | 当前可用、但布局中没有提到的标签；显示在原生位置 |
| 原生顺序（native order） | 首次渲染时导航中标签按钮的顺序 |
| 存储布局（stored layout） | 设置中保存的布局数据 |
| 解析布局（resolved layout） | 存储布局与当前可用入口合并后的显示结构 |
| 草稿（draft） | 编辑器中尚未保存的布局 |
| 布局来源（layout source） | `user`、`world` 或 `native`，指当前生效布局来自哪里 |

## 4. 数据模型

### 存储布局（第 1 版）

```js
{
  version: 1,
  slots: [
    {kind: "entry", key: "tab:chat"},
    {kind: "group", id: "g1", label: "资料", icon: "fa-solid fa-book",
     members: ["tab:actors", "tab:items", "tab:journal"]},
    {kind: "entry", key: "action:core.configure"}
  ],
  hidden: ["tab:cards", "tab:tables"]
}
```

### `normalizeLayout(raw)`

把任意外部输入转成上述结构，或在输入不构成布局时返回 `null`：

1. 非对象、空对象、`version !== 1` 返回 `null`。
2. 入口键须匹配 `/^(tab|action):[A-Za-z0-9_.-]+$/`；不匹配的条目丢弃。
3. 分组：`id` 为非空字符串；`label` 去首尾空白并截断到 40 字符；`icon` 须匹配 `/^[A-Za-z0-9 _-]*$/`，否则置为空字符串；`members` 只保留 `tab:` 键。
4. 去重：按 `slots`（分组成员按组内顺序）再到 `hidden` 的顺序扫描，同一入口键只保留第一次出现。
5. 重复的分组 `id` 按出现顺序追加 `-2`、`-3` 等后缀；跳过与其他有效分组原有 `id` 冲突的后缀。
6. 删除去重后成员为空的分组。
7. `hidden` 只保留 `tab:` 键，并移除 `tab:settings`。

### `resolveLayout(layout, available)`

`available` 为 `{tabs: [{id, label, icon}], actions: [{id, label, icon}]}`，`tabs` 按原生顺序排列。返回：

```js
{
  slots: [
    {kind: "tab", id: "chat"},
    {kind: "group", id: "g1", label: "资料", icon: "fa-solid fa-book", members: ["actors", "items"]},
    {kind: "action", id: "core.configure"}
  ],
  hidden: ["cards"]
}
```

规则：

1. `layout` 为 `null` 时，每个可用标签按原生顺序成为一个 `tab` 槽位，`hidden` 为空。
2. 布局中引用的标签或动作当前不可用时跳过；分组成员同样过滤，过滤后为空的分组跳过。存储布局本身保持不变，入口重新可用后回到原位。
3. 未安置标签按原生顺序逐个插入：找原生顺序中位于它之前、且已出现在解析结果槽位里的最近标签，插在包含该标签的槽位之后；向前找不到时，找之后最近的已出现标签，插在其槽位之前；两者都没有时追加到末尾。收起的标签不作为锚点。多个未安置标签锚定到同一分组时，后处理的标签排在先前插入的标签之后，保持原生相对顺序。
4. 动作只在布局明确放置时出现，没有“未安置动作”的概念。
5. 分组 `label` 为空时显示第一个成员的标签名；`icon` 为空时使用第一个成员的图标。

### 布局来源

生效布局按优先级取：`normalizeLayout(user 设置)` → `normalizeLayout(world 设置)` → `null`（原生），并同时返回来源 `user`、`world` 或 `native`。

### 编辑操作

全部是 `layout.mjs` 中的纯函数，输入草稿，返回新草稿或 `{draft, error}`，不修改输入：

| 操作 | 规则 |
| --- | --- |
| `toExplicit(resolved)` | 把解析布局转成显式草稿，所有可用标签都被安置；编辑器以此作为初始草稿 |
| `moveSlot(draft, index, delta)` | 主侧栏槽位上移或下移，越界时不变 |
| `moveMember(draft, groupId, index, delta)` | 组内成员上移或下移 |
| `moveSlotTo(draft, from, to)` | 拖放用，移动到目标索引之前 |
| `hideTab(draft, key)` | 从槽位或分组中移除并加入 `hidden`；`tab:settings` 返回错误 `settingsRequired` |
| `showTab(draft, key)` | 从 `hidden` 移除，按未安置规则回到原生位置（解析时完成） |
| `addAction(draft, key)` / `removeAction(draft, key)` | 动作追加到末尾或移除 |
| `createGroup(draft, keys, {label, icon})` | 至少 1 个标签；只接受主侧栏上的 `tab:` 槽位，否则返回错误 `groupTabsOnly`；分组放在所选槽位中最靠前的位置，成员按当前槽位顺序排列；新 `id` 为 `g` 加递增数字，保证唯一 |
| `addToGroup(draft, groupId, key)` | 标签从原位置移入分组末尾；动作返回 `groupTabsOnly` |
| `removeFromGroup(draft, groupId, key)` | 成员移到分组槽位之后；分组空后删除 |
| `dissolveGroup(draft, groupId)` | 成员按组内顺序原地展开 |
| `renameGroup` / `setGroupIcon` | 文本按归一化规则处理 |

## 5. 动作目录（`actions.mjs`）

动作描述为 `{id, label, icon, invoke()}`，来源有两类：

- **核心动作**：在 `ui.settings.element` 中查询 `button[data-action="openApp"][data-app]`。`id = "core." + dataset.app`，`label` 取按钮文本去空白，`icon` 取内部 `<i>` 的类名。`invoke()` 在调用时重新查询同一按钮并执行 `button.click()`；按钮已不存在时发出本地化警告通知。权限不足时原生按钮不会渲染，动作自然不可用。
- **外部动作**：通过 API 注册 `{id, label, icon, onClick, visible}`。`id` 必须匹配 `<moduleId>.<name>` 且不得以 `core.` 开头；`visible` 缺省视为可见，抛错视为不可见并记录到控制台。
  无效或重复 id 的注册返回 `false`，已注册的动作保持不变。

可用动作列表在应用布局前计算。`renderSettings` 钩子触发后重新计算核心动作；可用集合变化时才重新应用布局。

## 6. 侧栏控制器（`sidebar.mjs`）

`SidebarController` 是单例，持有原生按钮登记表、生效布局、预览草稿和上次使用记录。

### 登记

首次 `renderSidebar`（`#sidebar-content` 此时已创建，所有标签已渲染）时：

1. 取 `nav#sidebar-tabs > menu`，记录折叠按钮所在的 `<li>`（`[data-action="toggleState"]`）。
2. 按 DOM 顺序登记每个含 `button[data-tab][data-group="primary"]` 的 `<li>`：`id`、`label`（`aria-label`）、`icon`（按钮类名去掉 `ui-control`、`plain`、`icon`、`active`）、`li` 引用。该顺序即原生顺序。
3. 之后每次应用时只在 `nav#sidebar-tabs` 与 `#sidebar-content` 的直接子标签栏中扫描 `button[data-tab][data-group="primary"]`，把未登记、也非本模组生成的按钮追加到登记表末尾。标签内容可能带有自己的 `primary` 标签组，扫描范围因此限定在导航层。

### 应用 `apply(resolved)`

每次都从登记表完整重建，保证幂等：

1. 移除上一次生成的节点（均带 `data-sidebar-layout` 属性），原生 `<li>` 先移出。
2. 按槽位顺序向主 `menu` 写入：
   - `tab` 槽位：原生 `<li>`，移除 `hidden`。
   - `action` 槽位：生成 `<li data-sidebar-layout="action">`，内含 `<button type="button" class="ui-control plain icon {icon}" data-sidebar-layout-action="{id}" aria-label="{label}" data-tooltip>`。不使用 `data-action`，避免进入 ApplicationV2 动作分派。
   - `group` 槽位：生成 `<li data-sidebar-layout="group" data-group-id>`，内含分组按钮（类名同上，另加 `sidebar-layout-group-button`，`aria-label` 为分组名，`aria-pressed`）和 `<div class="notification-pip">`。
   - 折叠按钮的 `<li>` 永远放在最后。
3. 收起的原生 `<li>` 加 `hidden` 后放入 `nav` 内的 `<menu class="sidebar-layout-hidden" data-sidebar-layout="hidden" hidden>`（位于 `nav.tabs` 之内，`changeTab` 可以找到）。
4. 每个分组生成一个子标签栏 `<menu class="tabs sidebar-layout-substrip" data-sidebar-layout="substrip" data-group-id role="tablist" data-tooltip-direction="DOWN">`，放入成员的原生 `<li>`，按槽位顺序插入 `#sidebar-content` 最前面，作为其直接子元素。使用 `<menu>` 而非 `<nav>`，避开 Foundry 对 `nav.tabs` 的通用样式。
5. 若当前激活标签在解析结果中被收起，调用 `ui.sidebar.changeTab(firstVisibleTabId, "primary")` 切到第一个可见标签（主侧栏 `tab` 槽位或分组首个成员），不改变展开状态。
6. 同步状态（见下），然后 `Hooks.callAll("sidebarLayoutApplied", resolved)`。

`resolved` 为原生布局时，结果必须与首次登记时的原生 DOM 顺序完全一致，且没有任何生成节点。

### 状态同步 `sync()`

- 当前标签 `ui.sidebar.tabGroups.primary` 属于某分组时：该分组按钮 `aria-pressed="true"` 并加 `active`，其子标签栏加 `active`；其余分组相反。
- 每个子标签栏用一个 `MutationObserver`（`subtree`，`attributeFilter: ["class"]`）监听成员提示点，分组按钮的 `.notification-pip` 在任一成员 `.notification-pip.active` 存在时加 `active`。重建时断开旧观察器。

### 交互

| 事件 | 行为 |
| --- | --- |
| 分组按钮左键 | 当前标签在组内：侧栏展开则 `ui.sidebar.collapse()`，否则 `ui.sidebar.expand()`。当前标签不在组内：取上次使用的可用成员（缺省为首个成员），调用 `ui[tabId].activate()` |
| 分组按钮右键（`contextmenu`） | 阻止默认菜单，对组内当前标签（不在组内时用上次使用的成员）调用 `ui[tabId].renderPopout()` |
| 动作按钮左键 | `action.invoke()` |
| `changeSidebarTab` 钩子 | 当前标签属于某分组时更新该组的上次使用记录（写入 `lastUsed` 客户端设置，300ms 去抖），然后 `sync()` |
| 后续 `renderSidebar` | 只执行 `sync()`（导航不会被核心重绘） |

分组按钮和动作按钮是原生 `<button>`，Enter 与 Space 走同一点击路径。

### 预览

`preview(draft)` 用草稿解析并应用，期间设置变化只更新生效布局、不覆盖预览；`endPreview()` 重新应用生效布局。

## 7. 设置、菜单与快捷键（`main.mjs`）

| 键 | 作用域 | 类型 | 默认值 | 用途 |
| --- | --- | --- | --- | --- |
| `layout` | `user` | `Object` | `{}` | 个人布局；`{}` 表示跟随世界默认 |
| `defaultLayout` | `world` | `Object` | `{}` | GM 下发的世界默认布局 |
| `lastUsed` | `client` | `Object` | `{}` | `groupId → tabId` |

- `layout` 与 `defaultLayout` 的 `onChange` 让控制器重新计算生效布局并应用（预览中除外）。
- 菜单 `editor`：`registerMenu`，`restricted: false`，类型为 `LayoutEditor`。
- 快捷键 `openEditor`：默认不绑定（`editable: []`），打开编辑器。
- 钩子：`renderSidebar` 进行登记与应用，`changeSidebarTab` 处理上次使用与同步，`renderSettings` 刷新核心动作。

公开 API 挂在 `game.modules.get("sidebar-layout").api`，在 `init` 中设置：

```js
{
  openEditor(),                                 // 打开或聚焦编辑器
  refresh(),                                    // 重新扫描入口并应用生效布局
  registerAction({id, label, icon, onClick, visible}),
  unregisterAction(id)
}
```

## 8. 布局编辑器（`editor.mjs`）

`LayoutEditor` 继承 `ApplicationV2`，与 Mod Manager 一致，自行实现 `_renderHTML` / `_replaceHTML` 构建 DOM，不使用 Handlebars 模板，便于 jsdom 测试。
窗口 id `sidebar-layout-editor`，单例；默认宽约 640px，可调整尺寸。

### 结构

- **工具栏**：“合并为分组”（选中至少 1 个主侧栏标签时可用）、“恢复原生布局”。
- **左栏“侧栏”**：槽位列表，每行包含选择框（仅主侧栏标签）、图标、名称、类型标记（标签、动作、分组），以及上移、下移按钮。
  - 标签行：“收起”按钮；设置标签的“收起”按钮禁用，提示说明原因。
  - 动作行：“移除”按钮。
  - 分组行：可编辑名称输入框、图标输入框（Font Awesome 类名）与 12 个预设图标按钮、“解散”按钮；下方缩进列出成员，每个成员有上移、下移、“移出分组”、“收起”按钮。使用标签选择框和“加入分组”按钮可替代拖入操作。
- **右栏**：“已收起的标签”列表（每项“显示”按钮）；“可添加的动作”列表（每项“添加”按钮），只列出当前可用且未放置的动作。
- **页脚**：当前生效来源说明（我的布局、世界默认、原生）；按钮“保存为我的布局”“跟随世界默认”（清除个人布局）、“设为世界默认”（仅 GM）、“取消”。

### 行为

- 打开时以 `toExplicit(当前生效解析布局)` 作为草稿，并开始预览。
- 每次草稿变化都调用 `controller.preview(draft)` 并重新渲染编辑器；重新渲染后焦点回到触发操作的同一控件（以 `data-focus-key` 定位）。
- 拖放：行可拖动；放到另一行之上表示移到该行之前；标签放到分组行上表示加入分组，分组拖到分组行上表示在主侧栏排序；放到成员行上表示在组内排序。拖放只是快捷方式，所有结果都能用按钮完成。
- 名称与图标输入在 `change` 时提交，`input` 时只更新预览。
- 保存：写入对应设置，草稿标记为已保存，保持窗口打开。保存时把打开草稿时不可用的入口合并回存储布局；已解散分组的缺席成员保留为独立标签。
- “恢复原生布局”将原生顺序载入草稿，仍需保存；“跟随世界默认”清除个人布局，并将新的生效布局载入草稿。
- 关闭（含 `Esc` 与“取消”）：调用 `controller.endPreview()`，侧栏回到生效布局。
- 操作返回错误时用本地化通知说明原因（`settingsRequired`、`groupTabsOnly`）。

## 9. 样式（`sidebar-layout.css`）

- 分组按钮与动作按钮沿用原生 `ui-control plain icon` 外观；分组按钮右下角用小三角标记，与单个标签区分。
- 子标签栏：默认 `display: none`，`.active` 时 `display: flex`；`flex: none`，宽 `var(--sidebar-width)`，横向排列，间距 4px，内边距约 6px 8px，背景 `var(--sidebar-background, var(--color-cool-5-90))`，左上圆角 5px。子标签栏可见时，紧随其后的标签内容区左上角改为直角。
- 13.351 的聊天内容容器使用 `pointer-events: none`。展开时子标签栏显式接收指针事件；侧栏折叠时子标签栏不可见且不进入键盘焦点顺序。
- `.sidebar-layout-hidden` 及其内容不显示。
- 编辑器样式全部限定在 `#sidebar-layout-editor` 下。

## 10. 测试要求

使用 `node --test` 与 jsdom，夹具需复现 13.351 的结构：

- `#sidebar` 内的 `nav#sidebar-tabs.tabs > menu > li`（按钮与 `.notification-pip` 相邻）、折叠按钮，以及含各标签 `<section class="tab" data-tab data-group="primary">` 的 `#sidebar-content`。
- 模拟 `ui.sidebar`：`tabGroups`、`expanded`、`expand()`、`collapse()`，以及按 `ApplicationV2#changeTab` 语义实现的 `changeTab`（查询 `.tabs [data-group][data-tab]`，找不到即抛错；切换 `.tabs [data-group]` 的 `active` 与 `aria-pressed`；触发 `changeSidebarTab`）。
- 模拟 `ui[tabId].activate()` 与 `renderPopout()`，以及含 `openApp` 按钮、委托监听和一个捕获阶段拦截器的 `ui.settings.element`。

必须覆盖：

| 文件 | 场景 |
| --- | --- |
| `layout.test.mjs` | 非法输入与未知版本返回 `null`；非法键与图标被清理；跨槽位、分组、收起去重；重复分组 id 加后缀；`tab:settings` 不能收起；未安置标签按前邻、后邻、末尾三种情况插入；不可用入口与空分组被跳过；GM 专属标签缺席时跳过；来源优先级 `user > world > native`；每个编辑操作的结果与错误 |
| `sidebar.test.mjs` | 原生布局应用后 DOM 与登记时一致；应用两次结果相同；收起标签仍在 DOM 中且 `changeTab` 不抛错；分组左键激活上次使用成员、组内再次点击收起与展开、右键弹出；子标签栏只在组内标签激活时显示；聊天提示点相邻选择器仍然命中，且分组按钮同步提示点；动作按钮触发原生按钮并经过捕获拦截器；原生按钮缺失时不渲染该动作；新增模组标签在原生位置出现；激活标签被收起时切换到第一个可见标签 |
| `editor.test.mjs` | 打开时草稿等于当前生效布局；按钮完成排序、收起、显示、合并、移出、解散、重命名；设置标签的收起按钮禁用；保存写入 `layout`；GM 才显示“设为世界默认”并写入 `defaultLayout`；“跟随世界默认”写入 `{}`；关闭未保存时侧栏恢复生效布局 |

`npm run check`：`tools/check-lang.mjs` 检查脚本中使用的本地化键在 en 与 cn 中都存在且两份键集一致，并对全部脚本执行 `node --check`。

## 11. 验证与打包

- `npm test`（41 项）与 `npm run check` 通过；夹具按第 10 节复现 13.351 的侧栏结构。
- 实机验证使用工作区的 `tools/fvtt-dev.mjs --link sidebar-layout` 启动隔离实例，检查 GM 与玩家视角、Slow Insert 等模组标签、聊天提示点、弹出窗口、键盘操作和预览恢复。
- `npm run package` 输出 `dist/sidebar-layout-v<version>.zip`，压缩包顶层为 `sidebar-layout/`。

### 实机记录

隔离 Foundry V13 实机验证（2026-11-27，13.351，`arenae` 世界副本，端口 `30041`，验证后已清理）：

- 启用模组且无任何布局时，14 个原生标签（含 DCE 与 Slow Insert）顺序不变，没有生成节点。
- 两个分组、两个核心动作、两个收起标签的布局正确应用；未安置的 DCE 与宏回到原生位置。此处发现同组锚定的未安置标签顺序颠倒，已修复并补回归测试。
- `ui.cards.activate()` 唤起收起标签不抛错并显示其内容；分组按钮左键打开首个成员并展开、组内再次点击收起与展开、子标签栏切换、上次使用记录写入 `lastUsed` 均符合预期。
- 右键分组按钮弹出当前成员窗口；“配置设置”动作打开 `settings-config`；“管理模组”动作经 Mod Manager 的捕获拦截打开 `ModManagerApp`。
- 聊天并入分组后，核心的 `[data-tab="chat"] + .notification-pip` 选择器仍然命中，点亮与熄灭会同步到分组按钮。本世界的 `ChatLog#notify` 被其他模组用 libWrapper 包装，因此改为直接切换提示点类名验证。
- 编辑器在 1024×768 下正常渲染；预览收起标签后关闭，侧栏恢复生效布局，个人设置未改变。GM 键盘聚焦分组按钮按 Enter 激活首个成员，焦点保留。
- GM 下发世界默认后，无个人布局的用户继承世界默认；玩家（Player3）端 GM 专属的场景与 DCE 标签自动跳过，无权限的 `core.world` 动作不出现；玩家可以保存与清除个人布局，编辑器不显示“设为世界默认”。
- 该世界启用了 Hide Player UI 且对所有玩家隐藏整个侧栏，玩家端只验证了布局逻辑与设置读写，没有视觉与键盘观察。

## 12. 当前边界

- 第一阶段实现 DESIGN 第 1–6 节的全部内容，外部动作注册以 API 形式提供，尚无现有模组接入。
- 只支持 Foundry V13，依据 13.351 源码实现。
- 设置标签内部按钮的显示与顺序不做调整。
