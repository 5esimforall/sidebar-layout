// @ts-check
/** @typedef {import('../../types/layout.d.ts').AvailableSidebar} AvailableSidebar */
/** @typedef {import('../../types/layout.d.ts').AvailableTab} AvailableTab */
/** @typedef {import('../../types/layout.d.ts').ExplicitLayout} ExplicitLayout */
/** @typedef {import('../../types/layout.d.ts').LayoutSelection} LayoutSelection */
/** @typedef {import('../../types/layout.d.ts').ResolvedGroupSlot} ResolvedGroupSlot */
/** @typedef {import('../../types/layout.d.ts').ResolvedLayout} ResolvedLayout */
/** @typedef {import('../../types/foundry.d.ts').ExternalActionConfig} ExternalActionConfig */
/** @typedef {import('./actions.mjs').ActionEntry} ActionEntry */
/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   icon: string,
 *   li: HTMLLIElement
 * }} SidebarTabEntry
 */
/**
 * @typedef {{
 *   slot: ResolvedGroupSlot,
 *   strip: HTMLMenuElement,
 *   button: HTMLButtonElement,
 *   pip: HTMLDivElement,
 *   observer: MutationObserver
 * }} SidebarGroupEntry
 */
import {ActionCatalog} from "./actions.mjs";
import {HOOKS, MODULE_ID, SETTINGS} from "./constants.mjs";
import {resolveLayout, selectLayout} from "./layout.mjs";

const PRIMARY_TAB = 'button[data-tab][data-group="primary"]';
const CONTROL_CLASSES = new Set(["ui-control", "plain", "icon", "active"]);

/** @param {EventTarget | null} target @returns {Element | null} */
function asElement(target) {
  return target && typeof target === "object" && "closest" in target && typeof target.closest === "function"
    ? /** @type {Element} */ (target)
    : null;
}

/** @param {string | undefined} id */
function sidebarTabApp(id) {
  if (!id || typeof ui === "undefined") return undefined;
  return /** @type {Record<string, { activate?: () => void; renderPopout?: () => unknown } | undefined>} */ (
    /** @type {unknown} */ (ui)
  )[id];
}

export class SidebarController {
  #catalog = new ActionCatalog();
  /** @type {foundry.applications.sidebar.Sidebar.Any | undefined} */
  #sidebar;
  /** @type {HTMLElement | undefined} */
  #root;
  /** @type {HTMLElement | null | undefined} */
  #nav;
  /** @type {HTMLElement | null | undefined} */
  #menu;
  /** @type {HTMLElement | null | undefined} */
  #content;
  /** @type {HTMLLIElement | null | undefined} */
  #toggle;
  /** @type {Map<string, SidebarTabEntry>} */
  #tabs = new Map();
  /** @type {Map<string, ActionEntry>} */
  #actions = new Map();
  /** @type {HTMLElement[]} */
  #generated = [];
  /** @type {Map<string, SidebarGroupEntry>} */
  #groups = new Map();
  /** @type {LayoutSelection} */
  #effective = {layout: null, source: "native"};
  /** @type {ExplicitLayout | null | undefined} */
  #preview; // undefined means there is no preview.
  /** @type {Map<string, string>} */
  #lastUsed = new Map();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #lastUsedTimer;

  /** @returns {LayoutSelection} */
  get effective() {
    return this.#effective;
  }

  /** @returns {AvailableSidebar} */
  get available() {
    /** @type {AvailableTab[]} */
    const tabs = [];
    for (const {li, ...tab} of this.#tabs.values()) {
      if (this.#root?.contains(li)) tabs.push(tab);
    }
    const actions = Array.from(this.#actions.values(), ({id, label, icon}) => ({id, label, icon}));
    return {tabs, actions};
  }

  /** @returns {ResolvedLayout} */
  get effectiveResolved() {
    return resolveLayout(this.#effective.layout, this.available);
  }

  /** @param {foundry.applications.sidebar.Sidebar.Any} sidebar */
  onRenderSidebar(sidebar) {
    const root = sidebar.element;
    if (root && root === this.#root) {
      this.sync();
      return;
    }

    const nav = /** @type {HTMLElement | null | undefined} */ (root?.querySelector("nav#sidebar-tabs"));
    const menu = /** @type {HTMLElement | null | undefined} */ (nav?.querySelector(":scope > menu"));
    const content = /** @type {HTMLElement | null | undefined} */ (root?.querySelector("#sidebar-content"));
    if (!root || !nav || !menu || !content) return;

    this.#root?.removeEventListener("click", this.#onClick);
    this.#root?.removeEventListener("contextmenu", this.#onContextMenu);
    this.#disconnectObservers();
    this.#sidebar = sidebar;
    this.#root = root;
    this.#nav = nav;
    this.#menu = menu;
    this.#content = content;
    this.#toggle = /** @type {HTMLLIElement | null} */ (menu.querySelector('[data-action="toggleState"]')?.closest("li") ?? null);
    this.#generated = [];
    this.#tabs.clear();

    for (const child of menu.children) {
      const li = /** @type {HTMLLIElement} */ (child);
      const button = /** @type {HTMLButtonElement | null} */ (li.querySelector(PRIMARY_TAB));
      if (button) this.#registerTab(button, li);
    }
    this.#root.addEventListener("click", this.#onClick);
    this.#root.addEventListener("contextmenu", this.#onContextMenu);
    const lastUsed = typeof game !== "undefined" ? game.settings?.get(MODULE_ID, SETTINGS.LAST_USED) : undefined;
    if (!this.#lastUsedTimer) this.#lastUsed = new Map(Object.entries(lastUsed ?? {}));
    this.#readEffective();
    this.refresh();
  }

  /**
   * @param {HTMLButtonElement} button
   * @param {HTMLLIElement} li
   */
  #registerTab(button, li) {
    const id = button.dataset.tab;
    const known = id ? this.#tabs.get(id) : undefined;
    if (!id || (known && this.#root?.contains(known.li))) return;
    const icon = Array.from(button.classList).filter(name => !CONTROL_CLASSES.has(name)).join(" ");
    this.#tabs.set(id, {id, label: button.getAttribute("aria-label") ?? id, icon, li});
  }

  /** Only sidebar navigation can contribute tabs; tab contents may carry their own primary tab groups. */
  #scanTabs() {
    if (!this.#nav || !this.#content) return;
    const containers = [this.#nav, ...this.#content.querySelectorAll(":scope > .sidebar-layout-substrip")];
    for (const container of containers) {
      for (const el of container.querySelectorAll(PRIMARY_TAB)) {
        const button = /** @type {HTMLButtonElement} */ (el);
        const li = /** @type {HTMLLIElement | null} */ (button.closest("li"));
        if (!li || li.hasAttribute("data-sidebar-layout")) continue;
        this.#registerTab(button, li);
      }
    }
  }

  #readEffective() {
    this.#effective = selectLayout(
      typeof game !== "undefined" ? game.settings?.get(MODULE_ID, SETTINGS.LAYOUT) : undefined,
      typeof game !== "undefined" ? game.settings?.get(MODULE_ID, SETTINGS.DEFAULT_LAYOUT) : undefined
    );
  }

  updateLayout() {
    this.#readEffective();
    if (this.#root && this.#preview === undefined) this.#applyCurrent();
  }

  /** @returns {ResolvedLayout | undefined} */
  refresh() {
    if (!this.#root) return;
    return this.#applyCurrent();
  }

  /** @param {foundry.applications.sidebar.tabs.Settings.Any | undefined} settings */
  onRenderSettings(settings) {
    if (!this.#root || typeof ui === "undefined" || settings !== ui.settings) return;
    const actions = this.#catalog.list();
    const changed = actions.size !== this.#actions.size || [...actions.keys()].some(id => !this.#actions.has(id));
    this.#actions = actions;
    if (changed) this.#applyCurrent(actions);
  }

  /**
   * @param {ExternalActionConfig} config
   * @returns {boolean}
   */
  registerAction(config) {
    if (!this.#catalog.register(config)) return false;
    if (this.#root && typeof ui !== "undefined") this.onRenderSettings(ui.settings);
    return true;
  }

  /**
   * @param {string} id
   * @returns {boolean}
   */
  unregisterAction(id) {
    if (!this.#catalog.unregister(id)) return false;
    if (this.#root && typeof ui !== "undefined") this.onRenderSettings(ui.settings);
    return true;
  }

  /**
   * @param {ExplicitLayout | null} draft
   * @returns {ResolvedLayout}
   */
  preview(draft) {
    this.#preview = draft;
    if (this.#root) return this.#applyCurrent();
    return resolveLayout(draft, this.available);
  }

  endPreview() {
    if (this.#preview === undefined) return;
    this.#preview = undefined;
    if (this.#root) this.#applyCurrent();
  }

  /**
   * @param {Map<string, ActionEntry>} [actions]
   * @returns {ResolvedLayout}
   */
  #applyCurrent(actions = this.#catalog.list()) {
    this.#scanTabs();
    this.#actions = actions;
    const layout = this.#preview === undefined ? this.#effective.layout : this.#preview;
    const resolved = resolveLayout(layout, this.available);
    this.apply(resolved);
    return resolved;
  }

  #disconnectObservers() {
    for (const {observer} of this.#groups.values()) observer.disconnect();
    this.#groups.clear();
  }

  #removeGenerated() {
    this.#disconnectObservers();
    for (const node of this.#generated) {
      if (node.matches("menu") && this.#menu) {
        for (const li of Array.from(node.children)) this.#menu.insertBefore(li, this.#toggle ?? null);
      }
      node.remove();
    }
    this.#generated = [];
  }

  /**
   * @template {keyof HTMLElementTagNameMap} K
   * @param {K} tag
   * @param {string} kind
   * @returns {HTMLElementTagNameMap[K]}
   */
  #make(tag, kind) {
    const root = /** @type {HTMLElement} */ (this.#root);
    const element = root.ownerDocument.createElement(tag);
    element.dataset.sidebarLayout = kind;
    this.#generated.push(element);
    return element;
  }

  /**
   * @param {string} label
   * @param {string} icon
   * @returns {HTMLButtonElement}
   */
  #control(label, icon) {
    const root = /** @type {HTMLElement} */ (this.#root);
    const button = root.ownerDocument.createElement("button");
    button.type = "button";
    button.className = ["ui-control plain icon", icon].filter(Boolean).join(" ");
    button.setAttribute("aria-label", label);
    button.setAttribute("data-tooltip", "");
    return button;
  }

  /**
   * @param {ResolvedGroupSlot} slot
   * @param {ChildNode | null} before
   * @returns {HTMLLIElement}
   */
  #writeGroup(slot, before) {
    const root = /** @type {HTMLElement} */ (this.#root);
    const content = /** @type {HTMLElement} */ (this.#content);
    const li = this.#make("li", "group");
    li.dataset.groupId = slot.id;
    const button = this.#control(slot.label, slot.icon);
    button.classList.add("sidebar-layout-group-button");
    button.dataset.memberCount = String(slot.members.length);
    const memberLabels = slot.members.map(id => this.#tabs.get(id)?.label ?? id);
    if (slot.members.length > 1 || (memberLabels[0] && memberLabels[0] !== slot.label)) {
      button.setAttribute("data-tooltip", `${slot.label} · ${memberLabels.join(" / ")}`);
    }
    const pip = root.ownerDocument.createElement("div");
    pip.className = "notification-pip";
    li.append(button, pip);

    const strip = this.#make("menu", "substrip");
    strip.className = "tabs sidebar-layout-substrip";
    strip.dataset.groupId = slot.id;
    strip.dataset.tooltipDirection = "DOWN";
    strip.setAttribute("role", "tablist");
    strip.setAttribute("aria-label", slot.label);
    content.insertBefore(strip, before);
    for (const id of slot.members) {
      const tab = this.#tabs.get(id);
      if (!tab) continue;
      tab.li.hidden = false;
      strip.append(tab.li);
    }
    const Observer = root.ownerDocument.defaultView?.MutationObserver ?? MutationObserver;
    const observer = new Observer(() => this.#syncPip(strip, pip));
    observer.observe(strip, {subtree: true, attributeFilter: ["class"]});
    this.#groups.set(slot.id, {slot, strip, button, pip, observer});
    return li;
  }

  /** @param {ResolvedLayout} resolved */
  apply(resolved) {
    const root = this.#root;
    const sidebar = this.#sidebar;
    const nav = this.#nav;
    const menu = this.#menu;
    const content = this.#content;
    if (!root || !sidebar || !nav || !menu || !content) return;
    const focused = root.ownerDocument.activeElement;
    this.#removeGenerated();
    const before = content.firstChild;
    /** @type {HTMLLIElement[]} */
    const main = [];
    /** @type {string | undefined} */
    let firstVisible;
    for (const slot of resolved.slots) {
      if (slot.kind === "tab") {
        const tab = this.#tabs.get(slot.id);
        if (!tab) continue;
        tab.li.hidden = false;
        main.push(tab.li);
        firstVisible ??= slot.id;
      } else if (slot.kind === "group") {
        main.push(this.#writeGroup(slot, before));
        firstVisible ??= slot.members[0];
      } else if (slot.kind === "action") {
        const action = this.#actions.get(slot.id);
        if (!action) continue;
        const li = this.#make("li", "action");
        const button = this.#control(action.label, action.icon);
        button.dataset.sidebarLayoutAction = action.id;
        li.append(button);
        main.push(li);
      }
    }

    if (resolved.hidden.length) {
      const hidden = this.#make("menu", "hidden");
      hidden.className = "sidebar-layout-hidden";
      hidden.hidden = true;
      nav.append(hidden);
      for (const id of resolved.hidden) {
        const tab = this.#tabs.get(id);
        if (!tab) continue;
        tab.li.hidden = true;
        hidden.append(tab.li);
      }
    }

    // Keep native nodes connected and avoid moving any that are already in order.
    let cursor = menu.firstElementChild;
    for (const li of main) {
      if (li === cursor) cursor = cursor.nextElementSibling;
      else menu.insertBefore(li, cursor);
    }
    if (this.#toggle && this.#toggle !== menu.lastElementChild) menu.append(this.#toggle);

    if (firstVisible && resolved.hidden.includes(sidebar.tabGroups.primary)) {
      sidebar.changeTab(firstVisible, "primary");
    }
    this.sync();
    if (focused?.matches(PRIMARY_TAB) && root.contains(focused) && !focused.closest("[hidden]")) {
      const strip = focused.closest(".sidebar-layout-substrip");
      if ((!strip || (strip.classList.contains("active") && sidebar.expanded)) && "focus" in focused && typeof focused.focus === "function") {
        /** @type {HTMLElement} */ (focused).focus({preventScroll: true});
      }
    }
    Hooks.callAll(HOOKS.LAYOUT_APPLIED, resolved);
  }

  /**
   * @param {HTMLElement} strip
   * @param {HTMLElement} pip
   */
  #syncPip(strip, pip) {
    pip.classList.toggle("active", Boolean(strip.querySelector(".notification-pip.active")));
  }

  sync() {
    if (!this.#sidebar) return;
    const current = this.#sidebar.tabGroups.primary;
    const activeLabel = this.#tabs.get(current)?.label ?? "";
    for (const {slot, strip, button, pip} of this.#groups.values()) {
      const active = slot.members.includes(current);
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
      strip.classList.toggle("active", active);
      if (active) {
        strip.dataset.activeLabel = activeLabel && activeLabel !== slot.label
          ? `${slot.label} · ${activeLabel}`
          : (activeLabel || slot.label);
      } else {
        delete strip.dataset.activeLabel;
      }
      this.#syncPip(strip, pip);
    }
  }

  onTabChange() {
    if (!this.#sidebar) return;
    const current = this.#sidebar.tabGroups.primary;
    for (const {slot} of this.#groups.values()) {
      if (!slot.members.includes(current) || this.#lastUsed.get(slot.id) === current) continue;
      this.#lastUsed.set(slot.id, current);
      clearTimeout(this.#lastUsedTimer);
      this.#lastUsedTimer = setTimeout(() => {
        this.#lastUsedTimer = undefined;
        if (typeof game === "undefined") return;
        game.settings?.set(MODULE_ID, SETTINGS.LAST_USED, Object.fromEntries(this.#lastUsed))?.catch(error => {
          console.warn(`${MODULE_ID} | Failed to save last-used tabs`, error);
        });
      }, 300);
      break;
    }
    this.sync();
  }

  /**
   * @param {EventTarget | null} target
   * @returns {SidebarGroupEntry | undefined}
   */
  #groupFor(target) {
    const button = asElement(target)?.closest?.(".sidebar-layout-group-button");
    const groupId = button?.parentElement?.dataset.groupId;
    const group = groupId ? this.#groups.get(groupId) : undefined;
    return group?.button === button ? group : undefined;
  }

  /**
   * @param {ResolvedGroupSlot} slot
   * @returns {string}
   */
  #lastMember(slot) {
    const remembered = this.#lastUsed.get(slot.id);
    return remembered && slot.members.includes(remembered) ? remembered : slot.members[0];
  }

  /** @type {(event: MouseEvent) => void} */
  #onClick = event => {
    if (event.button !== 0 || !this.#sidebar) return;
    const group = this.#groupFor(event.target);
    if (group) {
      const {slot} = group;
      const current = this.#sidebar.tabGroups.primary;
      if (slot.members.includes(current)) {
        if (this.#sidebar.expanded) this.#sidebar.collapse();
        else this.#sidebar.expand();
      } else sidebarTabApp(this.#lastMember(slot))?.activate?.();
      return;
    }
    const button = /** @type {HTMLButtonElement | null | undefined} */ (
      asElement(event.target)?.closest?.("button[data-sidebar-layout-action]")
    );
    const actionId = button?.dataset.sidebarLayoutAction;
    if (actionId) this.#actions.get(actionId)?.invoke();
  };

  /** @type {(event: MouseEvent) => void} */
  #onContextMenu = event => {
    if (!this.#sidebar) return;
    const group = this.#groupFor(event.target);
    if (!group) return;
    event.preventDefault();
    const {slot} = group;
    const current = this.#sidebar.tabGroups.primary;
    const target = slot.members.includes(current) ? current : this.#lastMember(slot);
    sidebarTabApp(target)?.renderPopout?.();
  };
}

export const sidebarController = new SidebarController();
