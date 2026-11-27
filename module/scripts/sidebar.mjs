import {ActionCatalog} from "./actions.mjs";
import {HOOKS, MODULE_ID, SETTINGS} from "./constants.mjs";
import {resolveLayout, selectLayout} from "./layout.mjs";

const PRIMARY_TAB = 'button[data-tab][data-group="primary"]';
const CONTROL_CLASSES = new Set(["ui-control", "plain", "icon", "active"]);

export class SidebarController {
  #catalog = new ActionCatalog();
  #sidebar;
  #root;
  #nav;
  #menu;
  #content;
  #toggle;
  #tabs = new Map();
  #actions = new Map();
  #generated = [];
  #groups = new Map();
  #effective = {layout: null, source: "native"};
  #preview; // undefined means there is no preview.
  #lastUsed = new Map();
  #lastUsedTimer;

  get effective() {
    return this.#effective;
  }

  get available() {
    const tabs = [];
    for (const {li, ...tab} of this.#tabs.values()) {
      if (this.#root.contains(li)) tabs.push(tab);
    }
    const actions = Array.from(this.#actions.values(), ({id, label, icon}) => ({id, label, icon}));
    return {tabs, actions};
  }

  get effectiveResolved() {
    return resolveLayout(this.#effective.layout, this.available);
  }

  onRenderSidebar(sidebar) {
    const root = sidebar.element;
    if (root && root === this.#root) {
      this.sync();
      return;
    }

    const nav = root?.querySelector("nav#sidebar-tabs");
    const menu = nav?.querySelector(":scope > menu");
    const content = root?.querySelector("#sidebar-content");
    if (!menu || !content) return;

    this.#root?.removeEventListener("click", this.#onClick);
    this.#root?.removeEventListener("contextmenu", this.#onContextMenu);
    this.#disconnectObservers();
    this.#sidebar = sidebar;
    this.#root = root;
    this.#nav = nav;
    this.#menu = menu;
    this.#content = content;
    this.#toggle = menu.querySelector('[data-action="toggleState"]')?.closest("li");
    this.#generated = [];
    this.#tabs.clear();

    for (const li of menu.children) {
      const button = li.querySelector(PRIMARY_TAB);
      if (button) this.#registerTab(button, li);
    }
    this.#root.addEventListener("click", this.#onClick);
    this.#root.addEventListener("contextmenu", this.#onContextMenu);
    const lastUsed = game.settings.get(MODULE_ID, SETTINGS.LAST_USED);
    if (!this.#lastUsedTimer) this.#lastUsed = new Map(Object.entries(lastUsed ?? {}));
    this.#readEffective();
    this.refresh();
  }

  #registerTab(button, li) {
    const id = button.dataset.tab;
    const known = this.#tabs.get(id);
    if (!id || (known && this.#root.contains(known.li))) return;
    const icon = Array.from(button.classList).filter(name => !CONTROL_CLASSES.has(name)).join(" ");
    this.#tabs.set(id, {id, label: button.getAttribute("aria-label") ?? id, icon, li});
  }

  /** Only sidebar navigation can contribute tabs; tab contents may carry their own primary tab groups. */
  #scanTabs() {
    const containers = [this.#nav, ...this.#content.querySelectorAll(":scope > .sidebar-layout-substrip")];
    for (const container of containers) {
      for (const button of container.querySelectorAll(PRIMARY_TAB)) {
        const li = button.closest("li");
        if (!li || li.hasAttribute("data-sidebar-layout")) continue;
        this.#registerTab(button, li);
      }
    }
  }

  #readEffective() {
    this.#effective = selectLayout(
      game.settings.get(MODULE_ID, SETTINGS.LAYOUT),
      game.settings.get(MODULE_ID, SETTINGS.DEFAULT_LAYOUT)
    );
  }

  updateLayout() {
    this.#readEffective();
    if (this.#root && this.#preview === undefined) this.#applyCurrent();
  }

  refresh() {
    if (!this.#root) return;
    return this.#applyCurrent();
  }

  onRenderSettings(settings) {
    if (!this.#root || settings !== ui.settings) return;
    const actions = this.#catalog.list();
    const changed = actions.size !== this.#actions.size || [...actions.keys()].some(id => !this.#actions.has(id));
    this.#actions = actions;
    if (changed) this.#applyCurrent(actions);
  }

  registerAction(config) {
    if (!this.#catalog.register(config)) return false;
    if (this.#root) this.onRenderSettings(ui.settings);
    return true;
  }

  unregisterAction(id) {
    if (!this.#catalog.unregister(id)) return false;
    if (this.#root) this.onRenderSettings(ui.settings);
    return true;
  }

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
      if (node.matches("menu")) {
        for (const li of Array.from(node.children)) this.#menu.insertBefore(li, this.#toggle ?? null);
      }
      node.remove();
    }
    this.#generated = [];
  }

  #make(tag, kind) {
    const element = this.#root.ownerDocument.createElement(tag);
    element.dataset.sidebarLayout = kind;
    this.#generated.push(element);
    return element;
  }

  #control(label, icon) {
    const button = this.#root.ownerDocument.createElement("button");
    button.type = "button";
    button.className = ["ui-control plain icon", icon].filter(Boolean).join(" ");
    button.setAttribute("aria-label", label);
    button.setAttribute("data-tooltip", "");
    return button;
  }

  #writeGroup(slot, before) {
    const li = this.#make("li", "group");
    li.dataset.groupId = slot.id;
    const button = this.#control(slot.label, slot.icon);
    button.classList.add("sidebar-layout-group-button");
    button.dataset.memberCount = String(slot.members.length);
    const memberLabels = slot.members.map(id => this.#tabs.get(id)?.label ?? id);
    if (slot.members.length > 1 || (memberLabels[0] && memberLabels[0] !== slot.label)) {
      button.setAttribute("data-tooltip", `${slot.label} · ${memberLabels.join(" / ")}`);
    }
    const pip = this.#root.ownerDocument.createElement("div");
    pip.className = "notification-pip";
    li.append(button, pip);

    const strip = this.#make("menu", "substrip");
    strip.className = "tabs sidebar-layout-substrip";
    strip.dataset.groupId = slot.id;
    strip.dataset.tooltipDirection = "DOWN";
    strip.setAttribute("role", "tablist");
    strip.setAttribute("aria-label", slot.label);
    this.#content.insertBefore(strip, before);
    for (const id of slot.members) {
      const native = this.#tabs.get(id).li;
      native.hidden = false;
      strip.append(native);
    }
    const Observer = this.#root.ownerDocument.defaultView.MutationObserver;
    const observer = new Observer(() => this.#syncPip(strip, pip));
    observer.observe(strip, {subtree: true, attributeFilter: ["class"]});
    this.#groups.set(slot.id, {slot, strip, button, pip, observer});
    return li;
  }

  apply(resolved) {
    if (!this.#root) return;
    const focused = this.#root.ownerDocument.activeElement;
    this.#removeGenerated();
    const before = this.#content.firstChild;
    const main = [];
    let firstVisible;
    for (const slot of resolved.slots) {
      if (slot.kind === "tab") {
        const li = this.#tabs.get(slot.id).li;
        li.hidden = false;
        main.push(li);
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
      this.#nav.append(hidden);
      for (const id of resolved.hidden) {
        const {li} = this.#tabs.get(id);
        li.hidden = true;
        hidden.append(li);
      }
    }

    // Keep native nodes connected and avoid moving any that are already in order.
    let cursor = this.#menu.firstElementChild;
    for (const li of main) {
      if (li === cursor) cursor = cursor.nextElementSibling;
      else this.#menu.insertBefore(li, cursor);
    }
    if (this.#toggle && this.#toggle !== this.#menu.lastElementChild) this.#menu.append(this.#toggle);

    if (firstVisible && resolved.hidden.includes(this.#sidebar.tabGroups.primary)) {
      this.#sidebar.changeTab(firstVisible, "primary");
    }
    this.sync();
    if (focused?.matches(PRIMARY_TAB) && this.#root.contains(focused) && !focused.closest("[hidden]")) {
      const strip = focused.closest(".sidebar-layout-substrip");
      if (!strip || (strip.classList.contains("active") && this.#sidebar.expanded)) focused.focus({preventScroll: true});
    }
    Hooks.callAll(HOOKS.LAYOUT_APPLIED, resolved);
  }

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
        game.settings.set(MODULE_ID, SETTINGS.LAST_USED, Object.fromEntries(this.#lastUsed)).catch(error => {
          console.warn(`${MODULE_ID} | Failed to save last-used tabs`, error);
        });
      }, 300);
      break;
    }
    this.sync();
  }

  #groupFor(target) {
    const button = target.closest?.(".sidebar-layout-group-button");
    const group = this.#groups.get(button?.parentElement.dataset.groupId);
    return group?.button === button ? group : undefined;
  }

  #lastMember(slot) {
    const remembered = this.#lastUsed.get(slot.id);
    return slot.members.includes(remembered) ? remembered : slot.members[0];
  }

  #onClick = event => {
    if (event.button !== 0) return;
    const group = this.#groupFor(event.target);
    if (group) {
      const {slot} = group;
      const current = this.#sidebar.tabGroups.primary;
      if (slot.members.includes(current)) {
        if (this.#sidebar.expanded) this.#sidebar.collapse();
        else this.#sidebar.expand();
      } else ui[this.#lastMember(slot)]?.activate?.();
      return;
    }
    const button = event.target.closest?.("button[data-sidebar-layout-action]");
    if (button) this.#actions.get(button.dataset.sidebarLayoutAction)?.invoke();
  };

  #onContextMenu = event => {
    const group = this.#groupFor(event.target);
    if (!group) return;
    event.preventDefault();
    const {slot} = group;
    const current = this.#sidebar.tabGroups.primary;
    const target = slot.members.includes(current) ? current : this.#lastMember(slot);
    ui[target]?.renderPopout?.();
  };
}

export const sidebarController = new SidebarController();
