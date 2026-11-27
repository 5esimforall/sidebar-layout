import {MODULE_ID, SETTINGS, SETTINGS_TAB_KEY} from "./constants.mjs";
import {
  addToGroup, createGroup, dissolveGroup, hideTab, hideTabs, insertActionAt, insertHiddenTabAt,
  moveMember, moveMemberTo, moveSlot, moveSlotTo, normalizeLayout, placeUnplacedTabs, removeAction,
  removeFromGroup, renameGroup, resolveLayout, retainUnavailable, setGroupIcon, showTab, toExplicit
} from "./layout.mjs";
import {sidebarController} from "./sidebar.mjs";

const PRESET_ICONS = [
  ["fa-solid fa-book", "SIDEBARLAYOUT.Icon.Book"],
  ["fa-solid fa-folder", "SIDEBARLAYOUT.Icon.Folder"],
  ["fa-solid fa-map", "SIDEBARLAYOUT.Icon.Map"],
  ["fa-solid fa-shield-halved", "SIDEBARLAYOUT.Icon.Shield"],
  ["fa-solid fa-users", "SIDEBARLAYOUT.Icon.Users"],
  ["fa-solid fa-dice-d20", "SIDEBARLAYOUT.Icon.Dice"],
  ["fa-solid fa-comments", "SIDEBARLAYOUT.Icon.Chat"],
  ["fa-solid fa-music", "SIDEBARLAYOUT.Icon.Music"],
  ["fa-solid fa-scroll", "SIDEBARLAYOUT.Icon.Scroll"],
  ["fa-solid fa-cube", "SIDEBARLAYOUT.Icon.Cube"],
  ["fa-solid fa-star", "SIDEBARLAYOUT.Icon.Star"],
  ["fa-solid fa-gears", "SIDEBARLAYOUT.Icon.Settings"],
  ["fa-solid fa-compass", "SIDEBARLAYOUT.Icon.Compass"],
  ["fa-solid fa-khanda", "SIDEBARLAYOUT.Icon.Combat"],
  ["fa-solid fa-feather-pointed", "SIDEBARLAYOUT.Icon.Quill"],
  ["fa-solid fa-layer-group", "SIDEBARLAYOUT.Icon.Layers"],
  ["fa-solid fa-toolbox", "SIDEBARLAYOUT.Icon.Toolbox"],
  ["fa-solid fa-wrench", "SIDEBARLAYOUT.Icon.Wrench"],
  ["fa-solid fa-flask", "SIDEBARLAYOUT.Icon.Flask"],
  ["fa-solid fa-eye", "SIDEBARLAYOUT.Icon.Eye"]
];
const SOURCE_LABEL = {
  user: "SIDEBARLAYOUT.Source.User",
  world: "SIDEBARLAYOUT.Source.World",
  native: "SIDEBARLAYOUT.Source.Native"
};
const MAX_HISTORY = 40;
const DRAG_ROW = "[data-member-key], [data-slot-key], [data-hidden-key], [data-action-key]";
const DROP_INDICATOR_CLASSES = ["is-drop-before", "is-drop-after", "is-drop-into", "is-drop-zone-active"];

const l = key => game.i18n.localize(key);
const f = (key, data) => game.i18n.format(key, data);
const slotKey = slot => slot.kind === "group" ? `group:${slot.id}` : slot.key;
const focusKey = (controlName, key = "") => key ? `${controlName}:${key}` : controlName;
const slotIndex = (layout, key) => layout.slots.findIndex(slot => slotKey(slot) === key);
const sameDraft = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

let editor;

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function glyph(doc, icon) {
  const node = element(doc, "i", icon);
  node.setAttribute("aria-hidden", "true");
  return node;
}

function control(doc, key, label, onClick, {icon, textLabel, badge, className, disabled = false, title} = {}) {
  const button = element(doc, "button", className);
  button.type = "button";
  button.dataset.focusKey = key;
  button.disabled = disabled;
  if (icon && textLabel === undefined) {
    button.classList.add("sl-icon-button");
    button.append(glyph(doc, icon));
    button.setAttribute("aria-label", label);
    button.title = label;
  } else if (icon) {
    button.classList.add("sl-btn");
    button.append(glyph(doc, icon), element(doc, "span", "", textLabel));
  } else {
    button.classList.add("sl-btn");
    button.textContent = label;
  }
  if (badge !== undefined) {
    button.append(element(doc, "span", "sl-btn-badge", String(badge)));
  }
  if (title) {
    button.title = title;
    button.setAttribute("aria-description", title);
  }
  button.addEventListener("click", event => onClick(button, event));
  return button;
}

function describeModuleTitle(actionKey) {
  if (actionKey.startsWith("action:core.")) return "";
  const actionId = actionKey.slice("action:".length);
  const modId = actionId.split(".")[0];
  return game.modules?.get?.(modId)?.title ?? modId;
}

export class LayoutEditor extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "sidebar-layout-editor",
    classes: ["sidebar-layout-app"],
    tag: "div",
    window: {
      title: "SIDEBARLAYOUT.Editor.Title",
      icon: "fa-solid fa-table-columns",
      resizable: true
    },
    position: {width: 820, height: 660}
  };

  #session;
  #focusRequest;
  #drag;
  #dropTarget;

  constructor(options) {
    if (editor) return editor;
    super(options);
    editor = this;
  }

  _renderHTML(_context, _options) {
    if (!this.#session) {
      sidebarController.refresh();
      this.#session = {
        selected: new Set(),
        saving: false,
        undoStack: [],
        redoStack: [],
        openIconPicker: null,
        openMemberPicker: null,
        collapsedGroups: new Set(),
        libraryQuery: "",
        highlightedSlot: null
      };
      this.#loadEffectiveDraft(this.#session);
    }

    const doc = this.element.ownerDocument;
    const session = this.#session;
    const entries = this.#buildEntryMap();
    const shell = element(doc, "div", "sl-editor");
    shell.tabIndex = -1;

    shell.append(this.#toolbar(doc, session, entries));

    const columns = element(doc, "div", "sl-columns");
    columns.append(
      this.#previewRail(doc, session, entries),
      this.#mainPane(doc, session, entries),
      this.#library(doc, session, entries)
    );
    shell.append(columns, this.#footer(doc));

    this.#attachEvents(shell);
    this.#updateStatus(shell);
    return shell;
  }

  _replaceHTML(result, content, _options) {
    const previousFocus = content.ownerDocument.activeElement;
    if (!this.#focusRequest && content.contains(previousFocus) && previousFocus.dataset.focusKey) {
      this.#focusRequest = [previousFocus.dataset.focusKey];
    }
    const scrollPositions = new Map();
    for (const selector of [".sl-main-body", ".sl-library-body", ".sl-preview-rail"]) {
      const node = content.querySelector(selector);
      if (node?.scrollTop) scrollPositions.set(selector, node.scrollTop);
    }
    this.#drag = undefined;
    this.#dropTarget = undefined;
    content.replaceChildren(result);
    for (const [selector, top] of scrollPositions) {
      const target = result.querySelector(selector);
      if (target) target.scrollTop = top;
    }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const request = this.#focusRequest;
    this.#focusRequest = undefined;
    if (request || options.isFirstRender || options.force) this.focusEditor(request);
  }

  _onClose(options) {
    super._onClose(options);
    if (this.#session) sidebarController.endPreview();
    this.#session = this.#drag = this.#dropTarget = this.#focusRequest = undefined;
  }

  #buildEntryMap() {
    const {tabs, actions} = sidebarController.available;
    return new Map([
      ...tabs.map(tab => [`tab:${tab.id}`, tab]),
      ...actions.map(action => [`action:${action.id}`, action])
    ]);
  }

  #loadEffectiveDraft(session) {
    session.stored = sidebarController.effective.layout;
    session.baseAvailable = sidebarController.available;
    session.draft = session.saved = toExplicit(sidebarController.effectiveResolved);
    session.selected.clear();
    session.undoStack = [];
    session.redoStack = [];
    session.openIconPicker = null;
    session.openMemberPicker = null;
    session.highlightedSlot = null;
    session.groupIds = new Set(session.stored?.slots.filter(slot => slot.kind === "group").map(slot => slot.id));
    sidebarController.preview(session.draft);
  }

  focusEditor(preferred = []) {
    const shell = this.element?.querySelector(".sl-editor");
    if (!shell) return;
    if (!preferred.length && shell.contains(shell.ownerDocument.activeElement)) return;
    const controls = [...shell.querySelectorAll("[data-focus-key]:enabled")];
    for (const key of preferred) {
      const exact = controls.find(node => node.dataset.focusKey === key);
      if (exact) {
        exact.focus();
        return;
      }
    }
    (controls.find(node => node.dataset.focusKey === "restore-native") ?? shell).focus();
  }

  #rerender(...preferred) {
    this.#focusRequest = preferred.filter(Boolean);
    void this.render().catch(error => console.error(`${MODULE_ID} | Failed to render the layout editor`, error));
  }

  #warn(error) {
    const key = error === "settingsRequired" ? "SIDEBARLAYOUT.Error.SettingsRequired" : "SIDEBARLAYOUT.Error.GroupTabsOnly";
    ui.notifications.warn(l(key));
  }

  #pushHistory(session, prevDraft, prevStored = session.stored) {
    session.undoStack.push({draft: prevDraft, stored: prevStored});
    if (session.undoStack.length > MAX_HISTORY) session.undoStack.shift();
    session.redoStack = [];
  }

  #pruneTransientState(session) {
    const validGroupIds = new Set(session.draft.slots.filter(slot => slot.kind === "group").map(slot => slot.id));
    if (session.openIconPicker && !validGroupIds.has(session.openIconPicker)) session.openIconPicker = null;
    if (session.openMemberPicker && !validGroupIds.has(session.openMemberPicker)) session.openMemberPicker = null;
    for (const id of session.collapsedGroups) {
      if (!validGroupIds.has(id)) session.collapsedGroups.delete(id);
    }
    const validSlots = new Set(session.draft.slots.map(slotKey));
    if (session.highlightedSlot && !validSlots.has(session.highlightedSlot)) session.highlightedSlot = null;
    for (const key of session.selected) {
      const slot = session.draft.slots.find(candidate => candidate.kind === "entry" && candidate.key === key);
      if (!slot) session.selected.delete(key);
    }
  }

  #commitDraft(result, ...preferred) {
    if (result?.error) return this.#warn(result.error);
    const session = this.#session;
    if (!result || result === session.draft) return;
    this.#pushHistory(session, session.draft, session.stored);
    session.draft = result;
    this.#pruneTransientState(session);
    sidebarController.preview(result);
    this.#rerender(...preferred);
  }

  #undo() {
    const session = this.#session;
    if (!session?.undoStack.length) return;
    session.redoStack.push({draft: session.draft, stored: session.stored});
    const prev = session.undoStack.pop();
    session.draft = prev.draft;
    session.stored = prev.stored;
    this.#pruneTransientState(session);
    sidebarController.preview(session.draft);
    this.#rerender("undo", "redo", "restore-native");
  }

  #redo() {
    const session = this.#session;
    if (!session?.redoStack.length) return;
    session.undoStack.push({draft: session.draft, stored: session.stored});
    const next = session.redoStack.pop();
    session.draft = next.draft;
    session.stored = next.stored;
    this.#pruneTransientState(session);
    sidebarController.preview(session.draft);
    this.#rerender("redo", "undo", "restore-native");
  }

  #visibleSlots(session, entries) {
    return session.draft.slots.map((slot, index) => ({slot, index}))
      .filter(({slot}) => slot.kind === "group" ? slot.members.some(key => entries.has(key)) : entries.has(slot.key));
  }

  #groupTabs(selectedKeys = [...this.#session.selected]) {
    const session = this.#session;
    const result = createGroup(session.draft, selectedKeys, {reservedGroupIds: session.groupIds});
    if (result.error) return this.#warn(result.error);
    const group = result.slots.find(slot => slot.kind === "group" && slot.members.some(key => selectedKeys.includes(key)));
    session.selected.clear();
    session.groupIds.add(group.id);
    this.#commitDraft(result, focusKey("group-label", slotKey(group)));
  }

  #toolbar(doc, session, entries) {
    const bar = element(doc, "header", "sl-toolbar");
    const visible = this.#visibleSlots(session, entries);
    const groupCount = visible.filter(({slot}) => slot.kind === "group").length;
    const hiddenCount = session.draft.hidden.filter(key => entries.has(key)).length;

    const meta = element(doc, "div", "sl-toolbar-meta");
    const pill = element(doc, "span", "sl-live-pill");
    pill.append(element(doc, "span", "sl-live-dot"), element(doc, "span", "", l("SIDEBARLAYOUT.Editor.LivePreview")));
    const counts = element(doc, "span", "sl-summary-counts", f("SIDEBARLAYOUT.Editor.SummaryCounts", {
      slots: visible.length, groups: groupCount, hidden: hiddenCount
    }));
    meta.append(pill, counts);

    const actions = element(doc, "div", "sl-toolbar-actions");
    actions.append(
      control(doc, "undo", l("SIDEBARLAYOUT.Editor.Undo"), () => this.#undo(), {
        icon: "fa-solid fa-rotate-left", disabled: !session.undoStack.length, className: "sl-btn-ghost"
      }),
      control(doc, "redo", l("SIDEBARLAYOUT.Editor.Redo"), () => this.#redo(), {
        icon: "fa-solid fa-rotate-right", disabled: !session.redoStack.length, className: "sl-btn-ghost"
      }),
      control(doc, "create-group", l("SIDEBARLAYOUT.Editor.CreateGroup"), () => this.#groupTabs(), {
        icon: "fa-solid fa-layer-group",
        textLabel: l("SIDEBARLAYOUT.Editor.CreateGroup"),
        badge: session.selected.size || undefined,
        disabled: !session.selected.size,
        className: "sl-btn-accent-subtle"
      }),
      control(doc, "restore-native", l("SIDEBARLAYOUT.Editor.RestoreNative"), () => {
        const prevStored = session.stored;
        const draft = toExplicit(resolveLayout(null, sidebarController.available));
        if (sameDraft(draft, session.draft) && prevStored === null) return;
        this.#pushHistory(session, session.draft, prevStored);
        session.stored = null;
        session.draft = draft;
        session.selected.clear();
        this.#pruneTransientState(session);
        sidebarController.preview(draft);
        this.#rerender("restore-native");
      }, {icon: "fa-solid fa-arrow-rotate-left", textLabel: l("SIDEBARLAYOUT.Editor.RestoreNative"), className: "sl-btn-ghost"})
    );

    bar.append(meta, actions);
    return bar;
  }

  #previewRail(doc, session, entries) {
    const rail = element(doc, "aside", "sl-preview-rail");
    rail.setAttribute("aria-label", l("SIDEBARLAYOUT.Editor.PreviewTitle"));
    rail.append(element(doc, "div", "sl-preview-caption", l("SIDEBARLAYOUT.Editor.PreviewTitle")));

    const strip = element(doc, "div", "sl-preview-strip");
    for (const {slot} of this.#visibleSlots(session, entries)) {
      const key = slotKey(slot);
      const btn = element(doc, "button", "sl-preview-btn");
      btn.type = "button";
      btn.dataset.previewKey = key;
      if (session.highlightedSlot === key) btn.classList.add("is-active");

      let icon = "";
      let label = "";
      if (slot.kind === "group") {
        const availMembers = slot.members.filter(member => entries.has(member));
        const first = entries.get(availMembers[0]);
        icon = slot.icon.trim() ? slot.icon : first.icon;
        label = slot.label.trim() || first.label;
        const memberNames = availMembers.map(member => entries.get(member).label).join(" / ");
        btn.title = availMembers.length > 1 ? `${label} · ${memberNames}` : label;
        btn.classList.add("sl-preview-group");
        btn.append(glyph(doc, icon), element(doc, "span", "sl-preview-count", String(availMembers.length)));
      } else {
        const descriptor = entries.get(key);
        icon = descriptor.icon;
        label = descriptor.label;
        btn.title = label;
        if (key.startsWith("action:")) btn.classList.add("sl-preview-action");
        btn.append(glyph(doc, icon));
      }
      btn.setAttribute("aria-label", label);
      btn.addEventListener("click", () => this.#highlightAndFocusSlot(key));
      strip.append(btn);
    }

    const collapseHint = element(doc, "div", "sl-preview-collapse");
    collapseHint.title = l("SIDEBARLAYOUT.Editor.CollapseSidebar");
    collapseHint.append(glyph(doc, "fa-solid fa-caret-right"));
    strip.append(collapseHint);

    rail.append(strip);
    return rail;
  }

  #highlightAndFocusSlot(key) {
    const shell = this.element?.querySelector(".sl-editor");
    if (!shell || !this.#session) return;
    this.#session.highlightedSlot = key;
    for (const btn of shell.querySelectorAll(".sl-preview-btn")) {
      btn.classList.toggle("is-active", btn.dataset.previewKey === key);
    }
    const target = [...shell.querySelectorAll(".sl-slot")].find(node => node.dataset.slotKey === key);
    for (const row of shell.querySelectorAll(".sl-slot.is-highlighted")) row.classList.remove("is-highlighted");
    if (!target) return;
    target.classList.add("is-highlighted");
    target.scrollIntoView?.({block: "nearest", behavior: "smooth"});
    const preferred = [
      focusKey("group-label", key),
      focusKey("select", key),
      focusKey("move-up", key),
      focusKey("move-down", key),
      focusKey("remove-action", key)
    ];
    for (const focusTargetKey of preferred) {
      const node = [...target.querySelectorAll("[data-focus-key]:enabled")].find(el => el.dataset.focusKey === focusTargetKey);
      if (node) {
        node.focus();
        break;
      }
    }
  }

  #movement(doc, key, previous, next, move) {
    const up = focusKey("move-up", key);
    const down = focusKey("move-down", key);
    return [
      control(doc, up, l("SIDEBARLAYOUT.Editor.MoveUp"), () => this.#commitDraft(move(previous), up, down), {
        icon: "fa-solid fa-chevron-up", disabled: previous === undefined
      }),
      control(doc, down, l("SIDEBARLAYOUT.Editor.MoveDown"), () => this.#commitDraft(move(next), down, up), {
        icon: "fa-solid fa-chevron-down", disabled: next === undefined
      })
    ];
  }

  #hideControl(doc, key) {
    const required = key === SETTINGS_TAB_KEY;
    return control(doc, focusKey("hide", key), l("SIDEBARLAYOUT.Editor.Hide"), () => {
      const session = this.#session;
      session.selected.delete(key);
      this.#commitDraft(hideTab(session.draft, key), focusKey("show", key));
    }, {
      icon: required ? "fa-solid fa-lock" : "fa-solid fa-eye-slash",
      disabled: required,
      title: required ? l("SIDEBARLAYOUT.Error.SettingsRequired") : l("SIDEBARLAYOUT.Editor.Hide"),
      className: required ? "sl-btn-locked" : undefined
    });
  }

  #mainPane(doc, session, entries) {
    const main = element(doc, "section", "sl-main");
    const visible = this.#visibleSlots(session, entries);

    const header = element(doc, "div", "sl-pane-header");
    const titleWrap = element(doc, "div", "sl-pane-title");
    titleWrap.append(
      element(doc, "h2", "", l("SIDEBARLAYOUT.Editor.Sidebar")),
      element(doc, "span", "sl-count-pill", String(visible.length))
    );
    header.append(titleWrap, element(doc, "span", "sl-drag-hint", l("SIDEBARLAYOUT.Editor.DragHint")));
    main.append(header);

    if (session.selected.size > 0) {
      main.append(this.#selectionBar(doc, session));
    }

    const body = element(doc, "div", "sl-main-body");
    body.append(this.#slotList(doc, session, entries, visible));

    const endZone = element(doc, "div", "sl-drop-end");
    endZone.dataset.dropZone = "slots-end";
    endZone.append(glyph(doc, "fa-solid fa-angles-down"), element(doc, "span", "", l("SIDEBARLAYOUT.Editor.DropEnd")));
    body.append(endZone);

    main.append(body);
    return main;
  }

  #selectionBar(doc, session) {
    const bar = element(doc, "div", "sl-selection-bar");
    const countLabel = element(doc, "span", "sl-selection-label", f("SIDEBARLAYOUT.Editor.SelectionCount", {
      count: session.selected.size
    }));
    const canHideAny = [...session.selected].some(key => key !== SETTINGS_TAB_KEY);
    const actions = element(doc, "div", "sl-selection-actions");
    actions.append(
      control(doc, "selection-group", l("SIDEBARLAYOUT.Editor.CreateGroup"), () => this.#groupTabs(), {
        icon: "fa-solid fa-layer-group", textLabel: l("SIDEBARLAYOUT.Editor.CreateGroup"), className: "sl-btn-compact sl-btn-accent-subtle"
      }),
      control(doc, "batch-hide", l("SIDEBARLAYOUT.Editor.BatchHide"), () => {
        const keys = [...session.selected];
        const result = hideTabs(session.draft, keys);
        if (result.error) return this.#warn(result.error);
        const firstHidden = keys.find(key => key !== SETTINGS_TAB_KEY);
        session.selected.clear();
        this.#commitDraft(result, firstHidden ? focusKey("show", firstHidden) : "restore-native");
      }, {
        icon: "fa-solid fa-eye-slash",
        textLabel: l("SIDEBARLAYOUT.Editor.BatchHide"),
        disabled: !canHideAny,
        title: canHideAny ? undefined : l("SIDEBARLAYOUT.Error.SettingsRequired"),
        className: "sl-btn-compact"
      }),
      control(doc, "clear-selection", l("SIDEBARLAYOUT.Editor.ClearSelection"), () => {
        const first = [...session.selected][0];
        session.selected.clear();
        this.#rerender(first ? focusKey("select", first) : "restore-native");
      }, {className: "sl-btn-compact sl-btn-ghost"})
    );
    bar.append(countLabel, actions);
    return bar;
  }

  #slotList(doc, session, entries, visible) {
    const list = element(doc, "ol", "sl-slots");
    const mainTabs = new Set(visible.filter(({slot}) => slot.kind === "entry" && slot.key.startsWith("tab:")).map(({slot}) => slot.key));
    for (const key of session.selected) {
      if (!mainTabs.has(key)) session.selected.delete(key);
    }

    visible.forEach(({slot, index}, at) => {
      const key = slotKey(slot);
      const isGroup = slot.kind === "group";
      const isTab = !isGroup && key.startsWith("tab:");
      const row = element(doc, "li", `sl-slot ${isGroup ? "sl-slot--group" : (isTab ? "sl-slot--tab" : "sl-slot--action")}`);
      row.dataset.slotKey = key;
      row.draggable = true;
      if (session.highlightedSlot === key) row.classList.add("is-highlighted");
      if (isTab && session.selected.has(key)) row.classList.add("is-selected");

      const header = element(doc, "div", "sl-row sl-slot-header");
      const move = target => moveSlot(session.draft, index, target - index);
      const moves = this.#movement(doc, key, visible[at - 1]?.index, visible[at + 1]?.index, move);

      if (isGroup) {
        this.#groupRow(doc, row, header, slot, moves, entries);
      } else {
        const descriptor = entries.get(key);
        const grip = element(doc, "span", "sl-grip");
        grip.setAttribute("aria-hidden", "true");
        grip.append(glyph(doc, "fa-solid fa-grip-vertical"));
        header.append(grip);

        if (isTab) {
          const checkbox = element(doc, "input", "sl-checkbox");
          checkbox.type = "checkbox";
          checkbox.checked = session.selected.has(key);
          checkbox.setAttribute("aria-label", f("SIDEBARLAYOUT.Editor.SelectTab", {name: descriptor.label}));
          checkbox.dataset.focusKey = focusKey("select", key);
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) session.selected.add(key);
            else session.selected.delete(key);
            this.#rerender(checkbox.dataset.focusKey);
          });
          header.append(checkbox);
        }

        const iconTile = element(doc, "span", `sl-entry-icon ${isTab ? "is-tab" : "is-action"}`);
        iconTile.append(glyph(doc, descriptor.icon));
        header.append(iconTile, element(doc, "span", "sl-name", descriptor.label));

        if (isTab && key === SETTINGS_TAB_KEY) {
          header.append(element(doc, "span", "sl-tag sl-tag--lock", l("SIDEBARLAYOUT.Editor.SettingsLocked")));
        } else if (!isTab) {
          const isCore = key.startsWith("action:core.");
          const modTitle = describeModuleTitle(key);
          const tag = element(doc, "span", `sl-tag ${isCore ? "sl-tag--core" : "sl-tag--module"}`,
            l(isCore ? "SIDEBARLAYOUT.Kind.CoreAction" : "SIDEBARLAYOUT.Kind.ModuleAction"));
          if (modTitle) tag.title = modTitle;
          header.append(tag);
        }

        const rightControls = element(doc, "div", "sl-row-actions");
        rightControls.append(
          ...moves,
          isTab
            ? this.#hideControl(doc, key)
            : control(doc, focusKey("remove-action", key), l("SIDEBARLAYOUT.Editor.Remove"), () => {
                this.#commitDraft(removeAction(session.draft, key), focusKey("add-action", key));
              }, {icon: "fa-solid fa-xmark", className: "sl-btn-danger-hover"})
        );
        header.append(rightControls);
        row.append(header);
      }

      list.append(row);
    });
    return list;
  }

  #syncPreviewNodeInPlace(shell, key, {label, icon}) {
    const previewBtn = [...(shell?.querySelectorAll(".sl-preview-btn") ?? [])].find(node => node.dataset.previewKey === key);
    if (!previewBtn) return;
    if (label !== undefined) {
      previewBtn.setAttribute("aria-label", label);
      previewBtn.title = label;
    }
    if (icon !== undefined) {
      const iconEl = previewBtn.querySelector("i");
      if (iconEl) iconEl.className = icon;
    }
  }

  #groupRow(doc, row, header, group, moves, entries) {
    const session = this.#session;
    const key = slotKey(group);
    const availableMembers = group.members.map((member, index) => ({member, index})).filter(({member}) => entries.has(member));
    const first = entries.get(availableMembers[0].member);
    const activeIcon = group.icon.trim() ? group.icon : first.icon;
    const isIconOpen = session.openIconPicker === group.id;
    const isCollapsed = session.collapsedGroups.has(group.id);
    const pickerToggleKey = focusKey("toggle-icon-picker", key);

    const grip = element(doc, "span", "sl-grip");
    grip.setAttribute("aria-hidden", "true");
    grip.append(glyph(doc, "fa-solid fa-grip-vertical"));

    const avatarBtn = element(doc, "button", `sl-group-avatar${isIconOpen ? " is-open" : ""}`);
    avatarBtn.type = "button";
    avatarBtn.dataset.focusKey = pickerToggleKey;
    avatarBtn.setAttribute("aria-label", l("SIDEBARLAYOUT.Editor.PickIcon"));
    avatarBtn.setAttribute("aria-expanded", String(isIconOpen));
    avatarBtn.title = l("SIDEBARLAYOUT.Editor.PickIcon");
    const avatarIcon = glyph(doc, activeIcon);
    const editDot = element(doc, "span", "sl-avatar-badge");
    editDot.setAttribute("aria-hidden", "true");
    editDot.append(glyph(doc, "fa-solid fa-pen"));
    avatarBtn.append(avatarIcon, editDot);
    avatarBtn.addEventListener("click", () => {
      session.openIconPicker = isIconOpen ? null : group.id;
      session.openMemberPicker = null;
      this.#rerender(pickerToggleKey);
    });

    const label = element(doc, "input", "sl-name sl-group-title");
    label.type = "text";
    label.value = group.label;
    label.placeholder = first.label;
    label.setAttribute("aria-label", l("SIDEBARLAYOUT.Editor.GroupLabel"));
    label.dataset.focusKey = focusKey("group-label", key);

    const countPill = element(doc, "span", "sl-count-pill", f("SIDEBARLAYOUT.Editor.GroupCount", {
      count: availableMembers.length
    }));

    const collapseBtn = control(doc, focusKey("toggle-group", key), l("SIDEBARLAYOUT.Editor.ToggleGroup"), () => {
      if (isCollapsed) session.collapsedGroups.delete(group.id);
      else {
        session.collapsedGroups.add(group.id);
        if (session.openMemberPicker === group.id) session.openMemberPicker = null;
      }
      this.#rerender(focusKey("toggle-group", key));
    }, {icon: isCollapsed ? "fa-solid fa-chevron-right" : "fa-solid fa-chevron-down"});
    collapseBtn.setAttribute("aria-expanded", String(!isCollapsed));

    const dissolveBtn = control(doc, focusKey("dissolve", key), l("SIDEBARLAYOUT.Editor.Dissolve"), () => {
      this.#commitDraft(dissolveGroup(session.draft, group.id), focusKey("select", group.members[0]));
    }, {icon: "fa-solid fa-object-ungroup", className: "sl-btn-danger-hover"});

    const rightControls = element(doc, "div", "sl-row-actions");
    rightControls.append(...moves, collapseBtn, dissolveBtn);

    header.append(grip, avatarBtn, label, countPill, rightControls);
    row.append(header);

    // Optional collapsible icon picker drawer
    let iconField = null;
    let presetButtons = [];
    let resetIconBtn = null;
    if (isIconOpen) {
      const drawer = element(doc, "div", "sl-icon-drawer");
      const drawerHead = element(doc, "div", "sl-icon-drawer-head");
      drawerHead.append(element(doc, "span", "sl-icon-drawer-title", l("SIDEBARLAYOUT.Editor.IconDrawerTitle")));
      resetIconBtn = control(doc, focusKey("reset-icon", key), l("SIDEBARLAYOUT.Editor.ResetIcon"), () => {
        this.#commitDraft(setGroupIcon(session.draft, group.id, ""), pickerToggleKey);
      }, {textLabel: l("SIDEBARLAYOUT.Editor.ResetIcon"), disabled: !group.icon.trim(), className: "sl-btn-compact sl-btn-ghost"});
      drawerHead.append(resetIconBtn);

      const presets = element(doc, "div", "sl-presets");
      presetButtons = PRESET_ICONS.map(([preset, titleKey], index) => {
        const fieldKey = focusKey(`preset-${index}`, key);
        const btn = control(doc, fieldKey, l(titleKey), () => {
          this.#commitDraft(setGroupIcon(session.draft, group.id, preset), fieldKey);
        }, {icon: preset});
        btn.setAttribute("aria-pressed", String(preset === group.icon));
        return btn;
      });
      presets.append(...presetButtons);

      const customRow = element(doc, "div", "sl-icon-custom");
      iconField = element(doc, "input", "sl-icon-input");
      iconField.type = "text";
      iconField.value = group.icon;
      iconField.placeholder = first.icon;
      iconField.setAttribute("aria-label", l("SIDEBARLAYOUT.Editor.GroupIcon"));
      iconField.dataset.focusKey = focusKey("group-icon", key);
      customRow.append(element(doc, "span", "sl-icon-custom-label", l("SIDEBARLAYOUT.Editor.GroupIcon")), iconField);

      drawer.append(drawerHead, presets, customRow);
      row.append(drawer);
    }

    const bindField = (inputNode, fieldName, updateFn) => {
      if (!inputNode) return;
      inputNode.addEventListener("input", () => {
        if (this.#session !== session) return;
        const previewDraft = updateFn(session.draft, group.id, inputNode.value);
        sidebarController.preview(previewDraft);
        const updatedSlot = previewDraft.slots.find(slot => slotKey(slot) === key);
        const shell = row.closest(".sl-editor");
        if (updatedSlot?.kind === "group") {
          const nextIcon = updatedSlot.icon.trim() ? updatedSlot.icon : first.icon;
          const nextLabel = updatedSlot.label || first.label;
          if (fieldName === "icon") {
            avatarIcon.className = nextIcon;
            this.#syncPreviewNodeInPlace(shell, key, {icon: nextIcon});
          } else {
            this.#syncPreviewNodeInPlace(shell, key, {label: nextLabel});
          }
        }
      });
      inputNode.addEventListener("change", () => {
        if (this.#session !== session) return;
        const prevDraft = session.draft;
        const next = updateFn(prevDraft, group.id, inputNode.value);
        const updated = next.slots.find(slot => slotKey(slot) === key);
        if (!updated || updated.kind !== "group") return;
        if (next !== prevDraft) {
          this.#pushHistory(session, prevDraft, session.stored);
          session.draft = next;
        }
        sidebarController.preview(next);
        inputNode.value = updated[fieldName];
        const nextIcon = updated.icon.trim() ? updated.icon : first.icon;
        const nextLabel = updated.label || first.label;
        avatarIcon.className = nextIcon;
        if (resetIconBtn) resetIconBtn.disabled = !updated.icon.trim();
        presetButtons.forEach((button, index) => button.setAttribute("aria-pressed", String(updated.icon === PRESET_ICONS[index][0])));
        const shell = row.closest(".sl-editor");
        this.#syncPreviewNodeInPlace(shell, key, {icon: nextIcon, label: nextLabel});
        const undoBtn = shell?.querySelector('[data-focus-key="undo"]');
        if (undoBtn) undoBtn.disabled = !session.undoStack.length;
        const redoBtn = shell?.querySelector('[data-focus-key="redo"]');
        if (redoBtn) redoBtn.disabled = !session.redoStack.length;
        // Keep the control receiving the blur (including another clicked button) in the DOM.
        if (shell) this.#updateStatus(shell);
      });
    };

    bindField(label, "label", renameGroup);
    bindField(iconField, "icon", setGroupIcon);

    if (!isCollapsed) {
      const tray = element(doc, "div", "sl-members-tray");
      const members = element(doc, "ol", "sl-members");
      availableMembers.forEach(({member, index}, at) => {
        const descriptor = entries.get(member);
        const li = element(doc, "li", "sl-row sl-member-row");
        li.draggable = true;
        li.dataset.memberKey = member;
        li.dataset.groupId = group.id;

        const memberGrip = element(doc, "span", "sl-grip");
        memberGrip.setAttribute("aria-hidden", "true");
        memberGrip.append(glyph(doc, "fa-solid fa-grip-vertical"));

        const iconTile = element(doc, "span", "sl-member-icon");
        iconTile.append(glyph(doc, descriptor.icon));

        const move = target => moveMember(session.draft, group.id, index, target - index);
        const memberActions = element(doc, "div", "sl-row-actions");
        memberActions.append(
          ...this.#movement(doc, member, availableMembers[at - 1]?.index, availableMembers[at + 1]?.index, move),
          control(doc, focusKey("remove-member", member), l("SIDEBARLAYOUT.Editor.RemoveMember"), () => {
            this.#commitDraft(removeFromGroup(session.draft, group.id, member), focusKey("select", member));
          }, {icon: "fa-solid fa-arrow-up-right-from-square"}),
          this.#hideControl(doc, member)
        );

        li.append(memberGrip, iconTile, element(doc, "span", "sl-name", descriptor.label), memberActions);
        members.append(li);
      });
      tray.append(members);

      const quickAdd = this.#quickAddMember(doc, session, group, entries);
      if (quickAdd) tray.append(quickAdd);
      row.append(tray);
    }
  }

  #quickAddMember(doc, session, group, entries) {
    const key = slotKey(group);
    const eligibleKeys = session.draft.slots.flatMap(slot => slot.kind === "group"
      ? (slot.id !== group.id ? slot.members : [])
      : (slot.key.startsWith("tab:") ? [slot.key] : [])
    ).filter(tabKey => entries.has(tabKey));
    if (!eligibleKeys.length) return null;

    const wrap = element(doc, "div", "sl-member-add-bar");
    const isOpen = session.openMemberPicker === group.id;
    const toggleKey = focusKey("toggle-add-member", key);
    const toggleBtn = control(doc, toggleKey, l("SIDEBARLAYOUT.Editor.AddMember"), () => {
      session.openMemberPicker = isOpen ? null : group.id;
      session.openIconPicker = null;
      const firstChipKey = eligibleKeys[0] ? focusKey("quick-add-member", `${key}:${eligibleKeys[0]}`) : toggleKey;
      this.#rerender(isOpen ? toggleKey : firstChipKey, toggleKey);
    }, {
      icon: isOpen ? "fa-solid fa-minus" : "fa-solid fa-plus",
      textLabel: l("SIDEBARLAYOUT.Editor.AddMember"),
      className: `sl-btn-compact sl-btn-ghost sl-add-member-toggle${isOpen ? " is-open" : ""}`
    });
    toggleBtn.setAttribute("aria-expanded", String(isOpen));
    wrap.append(toggleBtn);

    if (isOpen) {
      const chips = element(doc, "div", "sl-member-chips");
      eligibleKeys.forEach((tabKey, idx) => {
        const descriptor = entries.get(tabKey);
        const chipKey = focusKey("quick-add-member", `${key}:${tabKey}`);
        const nextCandidate = eligibleKeys[idx + 1] ?? eligibleKeys[idx - 1];
        const chip = control(doc, chipKey, descriptor.label, () => {
          session.selected.delete(tabKey);
          const result = addToGroup(session.draft, group.id, tabKey);
          if (!result?.error && !nextCandidate) session.openMemberPicker = null;
          this.#commitDraft(
            result,
            nextCandidate ? focusKey("quick-add-member", `${key}:${nextCandidate}`) : focusKey("group-label", key)
          );
        }, {icon: descriptor.icon, textLabel: descriptor.label, className: "sl-chip"});
        chips.append(chip);
      });
      wrap.append(chips);
    }

    return wrap;
  }

  #library(doc, session, entries) {
    const aside = element(doc, "aside", "sl-library");

    const head = element(doc, "div", "sl-library-head");
    head.append(element(doc, "h2", "", l("SIDEBARLAYOUT.Editor.Library")));

    const searchWrap = element(doc, "div", "sl-search");
    searchWrap.append(glyph(doc, "fa-solid fa-magnifying-glass"));
    const searchInput = element(doc, "input", "sl-search-input");
    searchInput.type = "search";
    searchInput.value = session.libraryQuery;
    searchInput.placeholder = l("SIDEBARLAYOUT.Editor.SearchLibrary");
    searchInput.setAttribute("aria-label", l("SIDEBARLAYOUT.Editor.SearchLibrary"));
    searchInput.dataset.focusKey = "library-search";

    const clearBtn = control(doc, "clear-library-search", l("SIDEBARLAYOUT.Editor.ClearSearch"), () => {
      session.libraryQuery = "";
      searchInput.value = "";
      clearBtn.hidden = true;
      body.replaceChildren(...this.#libraryBodyContent(doc, session, entries));
      searchInput.focus();
    }, {icon: "fa-solid fa-xmark", className: "sl-search-clear"});
    clearBtn.hidden = !session.libraryQuery;

    searchWrap.append(searchInput, clearBtn);
    head.append(searchWrap);

    const body = element(doc, "div", "sl-library-body");
    body.append(...this.#libraryBodyContent(doc, session, entries));

    searchInput.addEventListener("input", () => {
      if (this.#session !== session) return;
      session.libraryQuery = searchInput.value;
      clearBtn.hidden = !session.libraryQuery;
      body.replaceChildren(...this.#libraryBodyContent(doc, session, entries));
    });

    aside.append(head, body);
    return aside;
  }

  #libraryBodyContent(doc, session, entries) {
    const query = session.libraryQuery.trim().toLowerCase();
    const matches = (descriptor, extra = "") => {
      if (!query) return true;
      return descriptor.label.toLowerCase().includes(query)
        || descriptor.id.toLowerCase().includes(query)
        || extra.toLowerCase().includes(query);
    };

    const placed = new Set(session.draft.slots.filter(slot => slot.kind === "entry").map(slot => slot.key));
    const allHidden = session.draft.hidden.filter(key => entries.has(key));
    const filteredHidden = allHidden.filter(key => matches(entries.get(key)));

    const hiddenSection = element(doc, "section", "sl-lib-section sl-drop-hide-zone");
    hiddenSection.dataset.dropZone = "hide";
    const hiddenHead = element(doc, "div", "sl-lib-head");
    hiddenHead.append(
      glyph(doc, "fa-solid fa-eye-slash"),
      element(doc, "h3", "", l("SIDEBARLAYOUT.Editor.Hidden")),
      element(doc, "span", "sl-count-pill", String(allHidden.length))
    );
    hiddenSection.append(hiddenHead);

    if (filteredHidden.length) {
      const list = element(doc, "ul", "sl-catalog");
      for (const key of filteredHidden) {
        const descriptor = entries.get(key);
        const row = element(doc, "li", "sl-row sl-lib-item");
        row.draggable = true;
        row.dataset.hiddenKey = key;

        const grip = element(doc, "span", "sl-grip");
        grip.setAttribute("aria-hidden", "true");
        grip.append(glyph(doc, "fa-solid fa-grip-vertical"));

        row.append(
          grip,
          element(doc, "span", "sl-entry-icon is-tab"),
          element(doc, "span", "sl-name", descriptor.label),
          control(doc, focusKey("show", key), l("SIDEBARLAYOUT.Editor.Show"), () => {
            this.#commitDraft(placeUnplacedTabs(showTab(session.draft, key), sidebarController.available.tabs),
              focusKey("hide", key));
          }, {icon: "fa-solid fa-eye", textLabel: l("SIDEBARLAYOUT.Editor.Show"), className: "sl-btn-compact"})
        );
        row.querySelector(".sl-entry-icon").append(glyph(doc, descriptor.icon));
        list.append(row);
      }
      hiddenSection.append(list);
    } else {
      const emptyMsg = element(doc, "p", "sl-empty sl-drop-hint", l(
        allHidden.length && query ? "SIDEBARLAYOUT.Editor.NoMatches" : "SIDEBARLAYOUT.Editor.NoHidden"
      ));
      hiddenSection.append(emptyMsg);
    }

    const dropNote = element(doc, "div", "sl-hide-drop-cue", l("SIDEBARLAYOUT.Editor.DropHide"));
    hiddenSection.append(dropNote);

    const allAddable = [...entries.keys()].filter(key => key.startsWith("action:") && !placed.has(key));
    const filteredActions = allAddable.filter(key => matches(entries.get(key), describeModuleTitle(key)));
    const moduleActions = filteredActions.filter(key => !key.startsWith("action:core."));
    const coreActions = filteredActions.filter(key => key.startsWith("action:core."));

    const actionSection = element(doc, "section", "sl-lib-section");
    const actionHead = element(doc, "div", "sl-lib-head");
    actionHead.append(
      glyph(doc, "fa-solid fa-bolt"),
      element(doc, "h3", "", l("SIDEBARLAYOUT.Editor.Addable")),
      element(doc, "span", "sl-count-pill", String(allAddable.length))
    );
    actionSection.append(actionHead);

    const renderActionList = (keys, categoryLabel) => {
      if (!keys.length) return;
      if (categoryLabel) {
        actionSection.append(element(doc, "div", "sl-lib-subhead", categoryLabel));
      }
      const list = element(doc, "ul", "sl-catalog");
      for (const key of keys) {
        const descriptor = entries.get(key);
        const modTitle = describeModuleTitle(key);
        const row = element(doc, "li", "sl-row sl-lib-item");
        row.draggable = true;
        row.dataset.actionKey = key;

        const grip = element(doc, "span", "sl-grip");
        grip.setAttribute("aria-hidden", "true");
        grip.append(glyph(doc, "fa-solid fa-grip-vertical"));

        const iconTile = element(doc, "span", "sl-entry-icon is-action");
        iconTile.append(glyph(doc, descriptor.icon));

        const info = element(doc, "div", "sl-lib-info");
        info.append(element(doc, "span", "sl-name", descriptor.label));
        if (modTitle) info.append(element(doc, "span", "sl-lib-sub", modTitle));

        row.append(
          grip,
          iconTile,
          info,
          control(doc, focusKey("add-action", key), l("SIDEBARLAYOUT.Editor.Add"), () => {
            this.#commitDraft(insertActionAt(session.draft, key), focusKey("remove-action", key));
          }, {icon: "fa-solid fa-plus", textLabel: l("SIDEBARLAYOUT.Editor.Add"), className: "sl-btn-compact sl-btn-accent-subtle"})
        );
        list.append(row);
      }
      actionSection.append(list);
    };

    if (filteredActions.length) {
      const showHeaders = moduleActions.length > 0 && coreActions.length > 0;
      renderActionList(moduleActions, showHeaders ? l("SIDEBARLAYOUT.Editor.CategoryModule") : (moduleActions.length ? l("SIDEBARLAYOUT.Editor.CategoryModule") : ""));
      renderActionList(coreActions, showHeaders || moduleActions.length ? l("SIDEBARLAYOUT.Editor.CategoryCore") : "");
    } else {
      actionSection.append(element(doc, "p", "sl-empty", l(
        allAddable.length && query ? "SIDEBARLAYOUT.Editor.NoMatches" : "SIDEBARLAYOUT.Editor.NoActions"
      )));
    }

    return [hiddenSection, actionSection];
  }

  #footer(doc) {
    const footer = element(doc, "footer", "sl-footer");
    const status = element(doc, "div", "sl-status");
    status.setAttribute("role", "status");
    const buttons = element(doc, "div", "sl-footer-actions");
    buttons.append(
      control(doc, "cancel", l("SIDEBARLAYOUT.Editor.Cancel"), () => this.close(), {className: "sl-btn-ghost"}),
      control(doc, "follow-world", l("SIDEBARLAYOUT.Editor.FollowWorld"), () => this.#save(SETTINGS.LAYOUT, "follow-world"))
    );
    if (game.user.isGM) {
      buttons.append(control(doc, "save-world", l("SIDEBARLAYOUT.Editor.SaveWorld"), () => this.#save(SETTINGS.DEFAULT_LAYOUT, "save-world")));
    }
    buttons.append(control(doc, "save-user", l("SIDEBARLAYOUT.Editor.SaveUser"), () => this.#save(SETTINGS.LAYOUT, "save-user"), {
      icon: "fa-solid fa-check", textLabel: l("SIDEBARLAYOUT.Editor.SaveUser"), className: "sl-btn-primary"
    }));
    footer.append(status, buttons);
    return footer;
  }

  #updateStatus(shell) {
    const {draft, saved} = this.#session;
    const dirty = !sameDraft(draft, saved);
    const source = l(SOURCE_LABEL[sidebarController.effective.source]);
    const state = l(dirty ? "SIDEBARLAYOUT.Editor.Unsaved" : "SIDEBARLAYOUT.Editor.Saved");
    const status = shell.querySelector(".sl-status");
    status.dataset.dirty = String(dirty);
    status.textContent = f("SIDEBARLAYOUT.Editor.Status", {source, state});
    const saveBtn = shell.querySelector('[data-focus-key="save-user"]');
    saveBtn?.classList.toggle("is-dirty", dirty);
  }

  syncSource() {
    const shell = this.element?.querySelector(".sl-editor");
    if (shell && this.#session) this.#updateStatus(shell);
  }

  async #save(setting, controlKey) {
    const session = this.#session;
    if (session.saving || (setting === SETTINGS.DEFAULT_LAYOUT && !game.user.isGM)) return;
    session.saving = true;
    const follow = controlKey === "follow-world";
    const submitted = session.draft;
    const stored = follow ? {} : normalizeLayout(retainUnavailable(submitted, session.stored, session.baseAvailable));
    try {
      await game.settings.set(MODULE_ID, setting, stored);
      if (this.#session !== session) return;
      if (follow) this.#loadEffectiveDraft(session);
      else {
        session.saved = submitted;
        session.stored = stored;
      }
      this.#rerender(controlKey);
    } catch (error) {
      ui.notifications.error(l("SIDEBARLAYOUT.Error.SaveFailed"));
      console.error(`${MODULE_ID} | Failed to save the layout`, error);
    } finally {
      session.saving = false;
    }
  }

  #clearDropIndicators(shell) {
    for (const cls of DROP_INDICATOR_CLASSES) {
      for (const node of shell.querySelectorAll(`.${cls}`)) node.classList.remove(cls);
    }
    this.#dropTarget = undefined;
  }

  #resolveDrop(event, source) {
    const targetEl = event.target;
    const row = targetEl?.closest?.("[data-member-key], [data-slot-key]");
    if (row) {
      const target = this.#rowRef(row);
      if (source.key === target.key) return null;
      const isGroupTarget = target.type === "slot" && target.key.startsWith("group:");
      const allowInto = isGroupTarget && !source.key.startsWith("group:");
      const rect = typeof row.getBoundingClientRect === "function" ? row.getBoundingClientRect() : {top: 0, height: 0};
      let placement;
      if (rect.height > 0 && Number.isFinite(event.clientY)) {
        const ratio = (event.clientY - rect.top) / rect.height;
        if (allowInto) {
          placement = ratio < 0.25 ? "before" : (ratio > 0.75 ? "after" : "into");
        } else {
          placement = ratio < 0.5 ? "before" : "after";
        }
      } else {
        placement = allowInto ? "into" : "before";
      }
      return {node: row, target, placement};
    }

    const endZone = targetEl?.closest?.('[data-drop-zone="slots-end"]');
    if (endZone) {
      return {node: endZone, target: {type: "end"}, placement: "end"};
    }

    const hideZone = targetEl?.closest?.('[data-drop-zone="hide"]');
    if (hideZone && (source.type === "slot" || source.type === "member") && source.key.startsWith("tab:")) {
      return {node: hideZone, target: {type: "hide"}, placement: "hide"};
    }

    return null;
  }

  #attachEvents(shell) {
    shell.addEventListener("keydown", event => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        const session = this.#session;
        if (session?.openIconPicker) {
          const focusTarget = focusKey("toggle-icon-picker", `group:${session.openIconPicker}`);
          session.openIconPicker = null;
          this.#rerender(focusTarget);
          return;
        }
        if (session?.openMemberPicker) {
          const focusTarget = focusKey("toggle-add-member", `group:${session.openMemberPicker}`);
          session.openMemberPicker = null;
          this.#rerender(focusTarget);
          return;
        }
        void this.close();
        return;
      }

      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const lower = event.key.toLowerCase();
      const inTextInput = event.target?.matches?.("input:not([type='checkbox']), textarea");
      if (lower === "s") {
        event.preventDefault();
        void this.#save(SETTINGS.LAYOUT, "save-user");
      } else if (!inTextInput && lower === "z") {
        event.preventDefault();
        if (event.shiftKey) this.#redo();
        else this.#undo();
      } else if (!inTextInput && lower === "y") {
        event.preventDefault();
        this.#redo();
      }
    });

    shell.addEventListener("dragstart", event => {
      const row = event.target.closest?.(DRAG_ROW);
      if (!row || event.target.closest("button, input, select")) return;
      this.#drag = this.#rowRef(row);
      row.classList.add("is-dragging");
      if (this.#drag.key.startsWith("tab:") && this.#drag.key !== SETTINGS_TAB_KEY && (this.#drag.type === "slot" || this.#drag.type === "member")) {
        shell.classList.add("is-dragging-tab");
      }
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", this.#drag.key);
      }
    });

    shell.addEventListener("dragend", () => {
      for (const node of shell.querySelectorAll(".is-dragging")) node.classList.remove("is-dragging");
      shell.classList.remove("is-dragging-tab");
      this.#clearDropIndicators(shell);
      this.#drag = undefined;
    });

    shell.addEventListener("dragleave", event => {
      if (!this.#drag) return;
      const related = event.relatedTarget;
      if (!related || !shell.contains(related)) this.#clearDropIndicators(shell);
    });

    shell.addEventListener("dragover", event => {
      if (!this.#drag) return;
      const resolved = this.#resolveDrop(event, this.#drag);
      if (!resolved) {
        this.#clearDropIndicators(shell);
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      if (this.#dropTarget?.node === resolved.node && this.#dropTarget?.placement === resolved.placement) return;
      this.#clearDropIndicators(shell);
      const cls = resolved.placement === "before"
        ? "is-drop-before"
        : resolved.placement === "after"
          ? "is-drop-after"
          : resolved.placement === "into"
            ? "is-drop-into"
            : "is-drop-zone-active";
      resolved.node.classList.add(cls);
      this.#dropTarget = {node: resolved.node, placement: resolved.placement};
    });

    shell.addEventListener("drop", event => {
      const source = this.#drag;
      this.#drag = undefined;
      for (const node of shell.querySelectorAll(".is-dragging")) node.classList.remove("is-dragging");
      shell.classList.remove("is-dragging-tab");
      this.#clearDropIndicators(shell);
      if (!source) return;
      const resolved = this.#resolveDrop(event, source);
      if (!resolved) return;
      event.preventDefault();
      this.#drop(source, resolved.target, resolved.placement);
    });
  }

  #rowRef(row) {
    if (row.dataset.memberKey) return {type: "member", key: row.dataset.memberKey, groupId: row.dataset.groupId};
    if (row.dataset.hiddenKey) return {type: "hidden", key: row.dataset.hiddenKey};
    if (row.dataset.actionKey) return {type: "action", key: row.dataset.actionKey};
    return {type: "slot", key: row.dataset.slotKey};
  }

  #drop(source, target, placement) {
    const session = this.#session;
    const draft = session.draft;
    let next = draft;
    let preferred = [focusKey("move-up", source.key), focusKey("move-down", source.key)];

    if (placement === "hide") {
      next = hideTab(draft, source.key);
      preferred = [focusKey("show", source.key)];
    } else if (placement === "end") {
      if (source.type === "hidden") next = insertHiddenTabAt(draft, source.key, draft.slots.length);
      else if (source.type === "action") next = insertActionAt(draft, source.key, draft.slots.length);
      else if (source.type === "member") {
        const unwrapped = removeFromGroup(draft, source.groupId, source.key);
        next = moveSlotTo(unwrapped, slotIndex(unwrapped, source.key), unwrapped.slots.length);
      } else {
        next = moveSlotTo(draft, slotIndex(draft, source.key), draft.slots.length);
      }
    } else if (target.type === "member") {
      if (source.type === "slot" && source.key.startsWith("group:")) return;
      next = source.groupId === target.groupId ? draft : addToGroup(draft, target.groupId, source.key);
      if (!next.error) {
        session.collapsedGroups.delete(target.groupId);
        const group = next.slots.find(slot => slot.kind === "group" && slot.id === target.groupId);
        const targetIdx = group.members.indexOf(target.key);
        const toBefore = placement === "after" ? targetIdx + 1 : targetIdx;
        next = moveMemberTo(next, group.id, group.members.indexOf(source.key), toBefore);
      }
    } else if (target.type === "slot") {
      const targetSlot = draft.slots[slotIndex(draft, target.key)];
      if (!targetSlot) return;
      if (placement === "into" && targetSlot.kind === "group" && !source.key.startsWith("group:")) {
        next = addToGroup(draft, targetSlot.id, source.key);
        if (!next.error) session.collapsedGroups.delete(targetSlot.id);
      } else {
        const offset = placement === "after" ? 1 : 0;
        if (source.type === "hidden") {
          next = insertHiddenTabAt(draft, source.key, slotIndex(draft, target.key) + offset);
        } else if (source.type === "action") {
          next = insertActionAt(draft, source.key, slotIndex(draft, target.key) + offset);
          preferred = [focusKey("remove-action", source.key), ...preferred];
        } else if (source.type === "member") {
          const fromGroup = removeFromGroup(draft, source.groupId, source.key);
          const idx = slotIndex(fromGroup, target.key);
          next = idx === -1
            ? fromGroup
            : moveSlotTo(fromGroup, slotIndex(fromGroup, source.key), idx + offset);
        } else {
          next = moveSlotTo(draft, slotIndex(draft, source.key), slotIndex(draft, target.key) + offset);
        }
      }
    }

    if (!next.error && next !== draft) session.selected.delete(source.key);
    this.#commitDraft(next, ...preferred);
  }
}

export async function openEditor() {
  const app = new LayoutEditor();
  if (!app.rendered) await app.render({force: true});
  else {
    if (app.minimized) await app.maximize();
    app.bringToFront();
  }
  app.focusEditor();
  return app;
}

export function syncEditorSource() {
  editor?.syncSource();
}
