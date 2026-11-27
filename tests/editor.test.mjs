import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {JSDOM} from "jsdom";
import {MODULE_ID, SETTINGS, HOOKS} from "../module/scripts/constants.mjs";

const language = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const localize = key => language[key] ?? key;
const format = (key, params) => localize(key).replace(/\{(\w+)\}/g, (_, name) => params[name]);
const layout = (slots, hidden = []) => ({version: 1, slots, hidden});
const tab = id => ({kind: "entry", key: `tab:${id}`});
const action = id => ({kind: "entry", key: `action:${id}`});
const group = (id, members, label = "", icon = "") => ({kind: "group", id, label, icon, members: members.map(id => `tab:${id}`)});
const nextTurn = () => new Promise(setImmediate);

class ApplicationV2 {
  options;
  element = null;
  rendered = false;
  minimized = false;
  raised = 0;

  constructor(options = {}) {
    this.options = {...this.constructor.DEFAULT_OPTIONS, ...options};
  }

  async render(options = {}) {
    if (typeof options === "boolean") options = {force: options};
    options.isFirstRender = !this.rendered;
    if (options.isFirstRender) {
      if (!options.force) return this;
      const frame = document.createElement("div");
      frame.id = this.options.id;
      frame.className = "application";
      const content = document.createElement("div");
      content.className = "window-content";
      frame.append(content);
      this.element = frame;
    }
    const result = await this._renderHTML({}, options);
    this._replaceHTML(result, this.element.querySelector(".window-content"), options);
    if (options.isFirstRender) document.body.append(this.element);
    this.rendered = true;
    await this._onRender({}, options);
    if (options.force) this.bringToFront();
    return this;
  }

  async _onRender() {}
  _onClose() {}

  bringToFront() { this.raised++; }
  async maximize() { this.minimized = false; }

  async close(options = {}) {
    if (!this.rendered) return this;
    this.rendered = false;
    this.element.remove();
    this.element = null;
    this._onClose(options);
    return this;
  }
}

globalThis.foundry = {applications: {api: {ApplicationV2}}};
const listeners = new Map();
const once = new Map();
globalThis.Hooks = {
  once(name, fn) { once.set(name, fn); },
  on(name, fn) {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(fn);
  },
  callAll(name, ...args) {
    const callback = once.get(name);
    once.delete(name);
    callback?.(...args);
    for (const fn of listeners.get(name) ?? []) fn(...args);
  }
};
await import("../module/scripts/main.mjs");

const registered = new Map();
let menu;
let binding;
const module = {};
const settingConfigs = {
  register(namespace, key, config) {
    assert.equal(namespace, MODULE_ID);
    registered.set(key, config);
  },
  registerMenu(namespace, key, config) {
    assert.equal(namespace, MODULE_ID);
    menu = {key, ...config};
  }
};

function fixture(t, {isGM = false, user = {}, world = {}} = {}) {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const ids = ["chat", ...(isGM ? ["scenes"] : []), "actors", "items", "cards", "settings"];
  const nav = ids.map(id => `<li><button type="button" data-tab="${id}" data-group="primary" data-action="tab" class="ui-control plain icon fa-solid fa-${id}" aria-label="${id}" aria-pressed="${id === "chat"}"></button><div class="notification-pip"></div></li>`).join("");
  const panels = ids.map(id => `<section id="${id}" class="tab" data-tab="${id}" data-group="primary"></section>`).join("");
  const dom = new JSDOM(`<!doctype html><body><aside id="sidebar"><nav class="tabs" id="sidebar-tabs"><menu>${nav}<li><button type="button" data-action="toggleState"></button></li></menu></nav><div id="sidebar-content" class="flexcol">${panels}</div></aside>`);
  globalThis.document = dom.window.document;
  const root = document.querySelector("#sidebar");
  const values = {layout: user, defaultLayout: world, lastUsed: {}};
  const writes = [];
  const notifications = [];
  let failWrites = false;
  globalThis.game = {
    user: {isGM},
    modules: new Map([[MODULE_ID, module]]),
    keybindings: {
      register(namespace, key, config) {
        assert.equal(namespace, MODULE_ID);
        binding = {key, ...config};
      }
    },
    settings: {
      ...settingConfigs,
      get(namespace, key) { assert.equal(namespace, MODULE_ID); return values[key]; },
      async set(namespace, key, value) {
        assert.equal(namespace, MODULE_ID);
        if (failWrites || (key === SETTINGS.DEFAULT_LAYOUT && !game.user.isGM)) throw Error("Write denied");
        values[key] = structuredClone(value);
        writes.push({key, value: values[key]});
        registered.get(key).onChange?.(value);
      }
    },
    i18n: {localize, format}
  };
  globalThis.ui = {
    notifications: {
      warn: message => notifications.push({kind: "warn", message}),
      error: message => notifications.push({kind: "error", message})
    },
    settings: {element: document.querySelector("#settings")},
    sidebar: {
      element: root,
      expanded: false,
      tabGroups: {primary: "chat"},
      changeTab(id, group) {
        const buttons = root.querySelectorAll(`.tabs button[data-group="${group}"]`);
        assert.ok([...buttons].some(button => button.dataset.tab === id));
        this.tabGroups[group] = id;
        for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.tab === id));
        for (const section of root.querySelectorAll(".tab")) section.classList.toggle("active", section.dataset.tab === id);
        Hooks.callAll(HOOKS.CHANGE_SIDEBAR_TAB, ui[id]);
      }
    }
  };
  ui.settings.element.innerHTML = `
    <button data-action="openApp" data-app="configure"><i class="fa-solid fa-gears"></i>Configure Settings</button>
    <button data-action="openApp" data-app="modules"><i class="fa-solid fa-cube"></i>${isGM ? "Manage" : "View"} Modules</button>
    ${isGM ? '<button data-action="openApp" data-app="world"><i class="fa-solid fa-globe"></i>Edit World</button>' : ""}
  `;
  Hooks.callAll("init");
  Hooks.callAll(HOOKS.RENDER_SETTINGS, ui.settings, ui.settings.element);
  Hooks.callAll(HOOKS.RENDER_SIDEBAR, ui.sidebar, root);
  t.after(async () => {
    const app = new menu.type();
    if (app.rendered) await app.close();
    t.mock.timers.runAll();
    dom.window.close();
  });

  return {
    root, dom, values, writes, notifications, api: module.api,
    open: () => module.api.openEditor(),
    denyWrites: () => { failWrites = true; },
    update(key, value) {
      values[key] = value;
      registered.get(key).onChange?.(value);
    }
  };
}

const control = (app, key) => app.element.querySelector(`[data-focus-key="${key}"]`);
const ordered = app => [...app.element.querySelectorAll(".sl-slots > [data-slot-key]")].map(row => row.dataset.slotKey);
const members = (app, id) => [...app.element.querySelectorAll(`[data-slot-key="group:${id}"] [data-member-key]`)].map(row => row.dataset.memberKey);
const status = app => app.element.querySelector(".sl-status").textContent;
const main = root => [...root.querySelectorAll("#sidebar-tabs > menu:first-child > li")].map(li =>
  li.dataset.groupId ?? li.firstElementChild.dataset.tab ?? li.firstElementChild.dataset.sidebarLayoutAction ?? "toggle"
);
const currentFocus = app => app.element.ownerDocument.activeElement.dataset.focusKey;
const groupLabel = root => root.querySelector(".sidebar-layout-group-button")?.getAttribute("aria-label");

async function click(app, key) {
  const button = control(app, key);
  assert.ok(button, `Expected editor control ${key}`);
  button.focus();
  button.click();
  await nextTurn();
}

function input(app, key, value, type = "change") {
  const field = control(app, key);
  field.focus();
  field.value = value;
  field.dispatchEvent(new field.ownerDocument.defaultView.Event(type, {bubbles: true}));
  return field;
}

function drag(app, from, to) {
  const doc = app.element.ownerDocument;
  const resolveNode = selectorOrKey => app.element.querySelector(
    selectorOrKey.startsWith("[")
      ? selectorOrKey
      : `[data-slot-key="${selectorOrKey}"], [data-member-key="${selectorOrKey}"], [data-hidden-key="${selectorOrKey}"], [data-action-key="${selectorOrKey}"]`
  );
  const dataTransfer = {setData(type, value) { this[type] = value; }};
  const fire = (node, type) => {
    const event = new doc.defaultView.Event(type, {bubbles: true, cancelable: true});
    Object.defineProperty(event, "dataTransfer", {value: dataTransfer});
    return node.dispatchEvent(event);
  };
  const fromNode = resolveNode(from);
  const toNode = resolveNode(to);
  assert.ok(fromNode, `Expected drag source ${from}`);
  assert.ok(toNode, `Expected drop target ${to}`);
  fire(fromNode, "dragstart");
  assert.equal(dataTransfer["text/plain"], fromNode.dataset.memberKey ?? fromNode.dataset.slotKey ?? fromNode.dataset.hiddenKey ?? fromNode.dataset.actionKey);
  assert.equal(fire(toNode, "dragover"), false);
  assert.equal(fire(toNode, "drop"), false);
}

test("init registers setting scopes, an unrestricted menu, an unbound shortcut and the public API", async t => {
  const {api} = fixture(t);
  assert.deepEqual([...registered].map(([key, config]) => [key, config.scope, config.type, config.default, config.config]), [
    ["layout", "user", Object, {}, false], ["defaultLayout", "world", Object, {}, false], ["lastUsed", "client", Object, {}, false]
  ]);
  assert.equal(menu.key, "editor");
  assert.equal(menu.restricted, false);
  assert.equal(binding.key, "openEditor");
  assert.deepEqual(binding.editable, []);
  assert.deepEqual(Object.keys(api), ["openEditor", "refresh", "registerAction", "unregisterAction"]);
  assert.equal(binding.onDown(), true);
  await nextTurn();
  const app = await api.openEditor();
  assert.equal(app.element.id, "sidebar-layout-editor");
  assert.equal(app.options.window.resizable, true);
  assert.equal(app.options.position.width, 820);
  assert.equal(app.options.position.height, 660);
  assert.equal(app.rendered, true);
  assert.equal(currentFocus(app), "restore-native");
});

test("opening builds an explicit draft from the effective layout and reuses the editor instance", async t => {
  const {open, root, writes, values} = fixture(t, {
    world: layout([tab("settings"), action("core.configure"), tab("chat"), group("g1", ["items"])], ["tab:cards"])
  });
  const app = await open();
  assert.deepEqual(ordered(app), ["tab:settings", "action:core.configure", "tab:chat", "tab:actors", "group:g1"]);
  assert.deepEqual(members(app, "g1"), ["tab:items"]);
  assert.equal(groupLabel(root), "items");
  assert.ok(control(app, "show:tab:cards"));
  assert.equal(control(app, "add-action:action:core.configure"), null);
  assert.ok(control(app, "add-action:action:core.modules"));
  assert.equal(control(app, "add-action:action:core.world"), null);
  assert.match(status(app), /World default.*No unsaved changes/);
  assert.deepEqual(writes, []);

  await click(app, "save-user");
  assert.deepEqual(values.layout, layout([
    tab("settings"), action("core.configure"), tab("chat"), tab("actors"), group("g1", ["items"], "items", "fa-solid fa-items")
  ], ["tab:cards"]));
  await click(app, "move-up:tab:actors");
  const dirty = ordered(app);
  assert.equal(new menu.type(), app);
  await new menu.type().render(true);
  app.minimized = true;
  root.querySelector("[data-tab]").focus();
  assert.equal(await open(), app);
  assert.equal(app.minimized, false);
  assert.equal(currentFocus(app), "restore-native");
  assert.equal(app.element.ownerDocument.querySelectorAll("#sidebar-layout-editor").length, 1);
  assert.deepEqual(ordered(app), dirty);
  assert.match(status(app), /Unsaved changes/);
});

test("buttons sort, hide and show tabs with focus restoration and a protected settings tab", async t => {
  const {open, root} = fixture(t);
  const app = await open();
  assert.equal(control(app, "move-up:tab:chat").disabled, true);
  assert.equal(control(app, "move-down:tab:settings").disabled, true);
  await click(app, "move-up:tab:items");
  assert.deepEqual(ordered(app), ["tab:chat", "tab:items", "tab:actors", "tab:cards", "tab:settings"]);
  assert.deepEqual(main(root), ["chat", "items", "actors", "cards", "settings", "toggle"]);
  assert.equal(currentFocus(app), "move-up:tab:items");
  await click(app, "move-up:tab:items");
  assert.equal(currentFocus(app), "move-down:tab:items"); // The up control is now disabled.
  const settingsHide = control(app, "hide:tab:settings");
  assert.equal(settingsHide.disabled, true);
  assert.match(settingsHide.title, /must stay/);
  settingsHide.click();
  assert.deepEqual(ordered(app), ["tab:items", "tab:chat", "tab:actors", "tab:cards", "tab:settings"]);

  await click(app, "hide:tab:items");
  assert.deepEqual(main(root), ["chat", "actors", "cards", "settings", "toggle"]);
  assert.equal(root.querySelector('[data-sidebar-layout="hidden"] [data-tab="items"]').parentElement.hidden, true);
  assert.equal(currentFocus(app), "show:tab:items");
  await click(app, "show:tab:items");
  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "tab:items", "tab:cards", "tab:settings"]);
  assert.equal(currentFocus(app), "hide:tab:items");
  assert.equal(root.querySelector('[data-sidebar-layout="hidden"]'), null);
  assert.match(status(app), /No unsaved changes/);
});

test("buttons create, rename, reorder, add and move members, set icons and dissolve the group", async t => {
  const {open, root, values} = fixture(t);
  const app = await open();
  assert.equal(control(app, "create-group").disabled, true);
  await click(app, "select:tab:items");
  await click(app, "select:tab:actors");
  assert.equal(control(app, "create-group").disabled, false);
  await click(app, "create-group");
  assert.deepEqual(ordered(app), ["tab:chat", "group:g1", "tab:cards", "tab:settings"]);
  assert.deepEqual(members(app, "g1"), ["tab:actors", "tab:items"]);
  assert.equal(currentFocus(app), "group-label:group:g1");
  assert.equal(groupLabel(root), "actors");
  assert.equal(app.element.querySelector(".sl-icon-drawer"), null);

  await click(app, "toggle-icon-picker:group:g1");
  assert.equal(app.element.querySelectorAll(".sl-presets button").length, 20);

  const name = input(app, "group-label:group:g1", "  Tools  ", "input");
  assert.equal(groupLabel(root), "Tools");
  assert.equal(control(app, "group-label:group:g1"), name);
  assert.equal(name.value, "  Tools  ");
  input(app, "group-label:group:g1", "  Tools  ");
  assert.equal(name.value, "Tools");
  assert.equal(currentFocus(app), "group-label:group:g1");
  assert.equal(groupLabel(root), "Tools");
  await click(app, "preset-9:group:g1");
  assert.equal(root.querySelector(".sidebar-layout-group-button").classList.contains("fa-cube"), true);
  assert.equal(control(app, "reset-icon:group:g1").disabled, false);
  input(app, "group-icon:group:g1", "invalid<class");
  assert.equal(control(app, "group-icon:group:g1").value, "");
  assert.equal(root.querySelector(".sidebar-layout-group-button").classList.contains("fa-actors"), true);

  await click(app, "move-up:tab:items");
  assert.deepEqual(members(app, "g1"), ["tab:items", "tab:actors"]);
  assert.equal(root.querySelector(".sidebar-layout-group-button").classList.contains("fa-items"), true);
  await click(app, "toggle-add-member:group:g1");
  await click(app, "quick-add-member:group:g1:tab:settings");
  assert.deepEqual(members(app, "g1"), ["tab:items", "tab:actors", "tab:settings"]);
  assert.equal(control(app, "hide:tab:settings").disabled, true);
  await click(app, "remove-member:tab:actors");
  assert.deepEqual(ordered(app), ["tab:chat", "group:g1", "tab:actors", "tab:cards"]);
  assert.deepEqual(members(app, "g1"), ["tab:items", "tab:settings"]);

  await click(app, "save-user");
  assert.deepEqual(values.layout, layout([tab("chat"), group("g1", ["items", "settings"], "Tools"), tab("actors"), tab("cards")]));
  await click(app, "dissolve:group:g1");
  assert.deepEqual(ordered(app), ["tab:chat", "tab:items", "tab:settings", "tab:actors", "tab:cards"]);
  assert.equal(root.querySelector("[data-sidebar-layout=group]"), null);
});

test("dragging sorts before the target, moves tabs into/out of groups, and rejects actions as members", async t => {
  const {open, root, notifications} = fixture(t, {
    user: layout([tab("chat"), tab("actors"), group("g1", ["items", "cards"]), tab("settings")])
  });
  const app = await open();
  await click(app, "add-action:action:core.modules");
  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "group:g1", "tab:settings", "action:core.modules"]);
  assert.equal(control(app, "add-action:action:core.modules"), null);
  assert.equal(control(app, "select:action:core.modules"), null);
  drag(app, "action:core.modules", "tab:chat");
  await nextTurn();
  assert.equal(ordered(app)[0], "action:core.modules");
  drag(app, "tab:actors", "group:g1");
  await nextTurn();
  assert.deepEqual(members(app, "g1"), ["tab:items", "tab:cards", "tab:actors"]);
  drag(app, "tab:actors", "tab:items");
  await nextTurn();
  assert.deepEqual(members(app, "g1"), ["tab:actors", "tab:items", "tab:cards"]);
  drag(app, "tab:cards", "tab:chat");
  await nextTurn();
  assert.deepEqual(ordered(app), ["action:core.modules", "tab:cards", "tab:chat", "group:g1", "tab:settings"]);
  assert.equal(root.querySelector(".sidebar-layout-substrip").querySelector('[data-tab="cards"]'), null);

  drag(app, "action:core.modules", "group:g1");
  assert.deepEqual(members(app, "g1"), ["tab:actors", "tab:items"]);
  assert.deepEqual(notifications, [{kind: "warn", message: localize("SIDEBARLAYOUT.Error.GroupTabsOnly")}]);
  await click(app, "remove-action:action:core.modules");
  assert.ok(control(app, "add-action:action:core.modules"));
  assert.equal(root.querySelector("[data-sidebar-layout=action]"), null);
});

test("GM may save a world default without replacing a personal layout; following it writes an empty user setting", async t => {
  const original = layout([tab("settings"), tab("chat"), tab("scenes"), tab("actors"), tab("items"), tab("cards")]);
  const {open, root, writes, values} = fixture(t, {isGM: true, user: original});
  const app = await open();
  assert.ok(control(app, "save-world"));
  assert.ok(control(app, "add-action:action:core.world"));
  await click(app, "hide:tab:scenes");
  await click(app, "save-world");
  const world = layout([tab("settings"), tab("chat"), tab("actors"), tab("items"), tab("cards")], ["tab:scenes"]);
  assert.deepEqual(writes, [{key: "defaultLayout", value: world}]);
  assert.deepEqual(values.layout, original);
  assert.match(status(app), /My layout.*No unsaved changes/);
  assert.equal(app.rendered, true);
  assert.equal(root.querySelector('[data-sidebar-layout="hidden"] [data-tab="scenes"]')?.dataset.tab, "scenes");
  await app.close();
  assert.deepEqual(main(root), ["settings", "chat", "scenes", "actors", "items", "cards", "toggle"]);
  await open();
  await click(app, "follow-world");
  assert.deepEqual(writes.at(-1), {key: "layout", value: {}});
  assert.equal(control(app, "show:tab:scenes").disabled, false);
  assert.match(status(app), /World default.*No unsaved changes/);
  await app.close();
  assert.deepEqual(main(root), ["settings", "chat", "actors", "items", "cards", "toggle"]);
});

test("a player cannot save the world default and preserves unavailable GM entries when saving their own draft", async t => {
  const world = layout([
    tab("settings"), group("g1", ["scenes", "actors"], "Prep"), action("core.world"), tab("chat"), tab("items"), tab("cards")
  ]);
  const {open, values, writes} = fixture(t, {world});
  const app = await open();
  assert.equal(control(app, "save-world"), null);
  assert.equal(control(app, "add-action:action:core.world"), null);
  assert.deepEqual(members(app, "g1"), ["tab:actors"]);
  input(app, "group-label:group:g1", "  My prep  ");
  await click(app, "hide:tab:cards");
  await click(app, "save-user");
  assert.equal(app.rendered, true);
  assert.deepEqual(writes, [{key: "layout", value: layout([
    tab("settings"), group("g1", ["scenes", "actors"], "My prep", "fa-solid fa-actors"), action("core.world"), tab("chat"), tab("items")
  ], ["tab:cards"])}]);
  assert.deepEqual(values.defaultLayout, world);
  assert.match(status(app), /My layout.*No unsaved changes/);
});

test("unsaved previews are discarded by Cancel and Escape, including when a setting changes during preview", async t => {
  const world = layout([tab("settings"), tab("chat")], ["tab:cards"]);
  const {open, root, writes, update, dom} = fixture(t, {world});
  const app = await open();
  await click(app, "restore-native");
  assert.deepEqual(main(root), ["chat", "actors", "items", "cards", "settings", "toggle"]);
  assert.equal(root.querySelector("[data-sidebar-layout]"), null);
  await click(app, "cancel");
  assert.equal(app.rendered, false);
  assert.deepEqual(main(root), ["settings", "chat", "actors", "items", "toggle"]);
  assert.equal(root.querySelector('[data-sidebar-layout="hidden"] [data-tab="cards"]').dataset.tab, "cards");
  assert.deepEqual(writes, []);

  await open();
  await click(app, "hide:tab:items");
  update("layout", layout([tab("actors"), tab("settings"), tab("chat")], ["tab:cards"]));
  assert.deepEqual(main(root), ["settings", "chat", "actors", "toggle"]);
  assert.match(status(app), /My layout.*Unsaved changes/);
  const key = new dom.window.KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true});
  assert.equal(control(app, "show:tab:items").dispatchEvent(key), false);
  await nextTurn();
  assert.equal(app.rendered, false);
  assert.deepEqual(main(root), ["actors", "items", "settings", "chat", "toggle"]);
  assert.deepEqual(writes, []);
});

test("restoring and saving native order is distinct from following a custom world default", async t => {
  const world = layout([tab("settings"), tab("chat")], ["tab:cards"]);
  const {open, root, values} = fixture(t, {world});
  const app = await open();
  await click(app, "restore-native");
  await click(app, "save-user");
  assert.deepEqual(values.layout, layout(["chat", "actors", "items", "cards", "settings"].map(tab)));
  await app.close();
  assert.deepEqual(main(root), ["chat", "actors", "items", "cards", "settings", "toggle"]);
  assert.equal(root.querySelector("[data-sidebar-layout]"), null);
  assert.deepEqual(values.defaultLayout, world);
});

test("failed writes keep the unsaved preview and notify; a later close restores the stored layout", async t => {
  const {open, root, notifications, writes, denyWrites} = fixture(t);
  const app = await open();
  await click(app, "hide:tab:cards");
  denyWrites();
  t.mock.method(console, "error", () => {});
  await click(app, "save-user");
  assert.deepEqual(writes, []);
  assert.deepEqual(notifications, [{kind: "error", message: localize("SIDEBARLAYOUT.Error.SaveFailed")}]);
  assert.match(status(app), /Native.*Unsaved changes/);
  assert.equal(root.querySelector('[data-sidebar-layout="hidden"] [data-tab="cards"]')?.dataset.tab, "cards");
  await app.close();
  assert.deepEqual(main(root), ["chat", "actors", "items", "cards", "settings", "toggle"]);
});

test("undo and redo restore draft edits, native restores, and keyboard shortcuts", async t => {
  const {open, root, dom} = fixture(t);
  const app = await open();
  assert.equal(control(app, "undo").disabled, true);
  assert.equal(control(app, "redo").disabled, true);

  await click(app, "hide:tab:cards");
  assert.equal(control(app, "undo").disabled, false);
  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "tab:items", "tab:settings"]);

  await click(app, "restore-native");
  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "tab:items", "tab:cards", "tab:settings"]);

  await click(app, "undo");
  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "tab:items", "tab:settings"]);
  assert.equal(control(app, "redo").disabled, false);

  await click(app, "redo");
  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "tab:items", "tab:cards", "tab:settings"]);

  control(app, "redo").focus();
  const shell = app.element.querySelector(".sl-editor");
  shell.dispatchEvent(new dom.window.KeyboardEvent("keydown", {key: "z", ctrlKey: true, bubbles: true, cancelable: true}));
  await nextTurn();
  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "tab:items", "tab:settings"]);
  assert.deepEqual(main(root), ["chat", "actors", "items", "settings", "toggle"]);

  shell.dispatchEvent(new dom.window.KeyboardEvent("keydown", {key: "Z", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true}));
  await nextTurn();
  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "tab:items", "tab:cards", "tab:settings"]);
});

test("contextual selection bar batches hides while respecting locked settings tab", async t => {
  const {open} = fixture(t);
  const app = await open();
  assert.equal(app.element.querySelector(".sl-selection-bar"), null);

  await click(app, "select:tab:settings");
  assert.ok(app.element.querySelector(".sl-selection-bar"));
  assert.equal(control(app, "batch-hide").disabled, true);

  await click(app, "select:tab:items");
  await click(app, "select:tab:cards");
  assert.equal(control(app, "batch-hide").disabled, false);
  await click(app, "batch-hide");

  assert.deepEqual(ordered(app), ["tab:chat", "tab:actors", "tab:settings"]);
  assert.ok(control(app, "show:tab:items"));
  assert.ok(control(app, "show:tab:cards"));
  assert.equal(app.element.querySelector(".sl-selection-bar"), null);
});

test("library filters hidden tabs and categorizes external module actions separately from core actions", async t => {
  const {open, api} = fixture(t, {
    user: layout([tab("chat"), tab("settings")], ["tab:actors", "tab:items"])
  });
  api.registerAction({
    id: "event-trace.open",
    label: "Event Trace",
    icon: "fa-solid fa-clock-rotate-left",
    onClick: () => {}
  });
  const app = await open();

  const subheads = [...app.element.querySelectorAll(".sl-lib-subhead")].map(el => el.textContent);
  assert.deepEqual(subheads, ["Module Actions", "Core Settings"]);

  const search = input(app, "library-search", "trace", "input");
  assert.equal(app.element.ownerDocument.activeElement, search);
  assert.equal(control(app, "add-action:action:event-trace.open") !== null, true);
  assert.equal(control(app, "add-action:action:core.configure"), null);
  assert.equal(control(app, "show:tab:actors"), null);

  await click(app, "clear-library-search");
  assert.equal(search.value, "");
  assert.ok(control(app, "show:tab:actors"));
  assert.ok(control(app, "add-action:action:core.configure"));
});

test("dragging from library or to hide/end zones works and warns when dragging settings to hide", async t => {
  const {open, notifications} = fixture(t, {
    user: layout([tab("chat"), group("g1", ["actors"]), tab("settings")], ["tab:items"])
  });
  const app = await open();

  drag(app, "tab:items", "tab:chat");
  await nextTurn();
  assert.deepEqual(ordered(app), ["tab:items", "tab:chat", "group:g1", "tab:cards", "tab:settings"]);

  drag(app, "action:core.modules", '[data-drop-zone="slots-end"]');
  await nextTurn();
  assert.deepEqual(ordered(app), ["tab:items", "tab:chat", "group:g1", "tab:cards", "tab:settings", "action:core.modules"]);

  drag(app, "tab:chat", '[data-drop-zone="hide"]');
  await nextTurn();
  assert.deepEqual(ordered(app), ["tab:items", "group:g1", "tab:cards", "tab:settings", "action:core.modules"]);
  assert.ok(control(app, "show:tab:chat"));

  drag(app, "tab:settings", '[data-drop-zone="hide"]');
  await nextTurn();
  assert.equal(notifications.at(-1)?.kind, "warn");
  assert.ok(ordered(app).includes("tab:settings"));
});

test("preview rail highlights slots and Escape closes open pickers before closing the editor", async t => {
  const {open, dom} = fixture(t, {
    user: layout([tab("chat"), group("g1", ["actors"], "Party"), tab("settings")])
  });
  const app = await open();

  const previewBtn = app.element.querySelector('.sl-preview-btn[data-preview-key="group:g1"]');
  assert.ok(previewBtn);
  previewBtn.click();
  assert.equal(app.element.querySelector('[data-slot-key="group:g1"]').classList.contains("is-highlighted"), true);
  assert.equal(currentFocus(app), "group-label:group:g1");

  await click(app, "toggle-icon-picker:group:g1");
  assert.ok(app.element.querySelector(".sl-icon-drawer"));

  const escEvent = () => new dom.window.KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true});
  control(app, "preset-0:group:g1").dispatchEvent(escEvent());
  await nextTurn();
  assert.equal(app.rendered, true);
  assert.equal(app.element.querySelector(".sl-icon-drawer"), null);
  assert.equal(currentFocus(app), "toggle-icon-picker:group:g1");

  await click(app, "toggle-add-member:group:g1");
  assert.ok(app.element.querySelector(".sl-member-chips"));
  control(app, "quick-add-member:group:g1:tab:chat").dispatchEvent(escEvent());
  await nextTurn();
  assert.equal(app.rendered, true);
  assert.equal(app.element.querySelector(".sl-member-chips"), null);
  assert.equal(currentFocus(app), "toggle-add-member:group:g1");

  control(app, "toggle-add-member:group:g1").dispatchEvent(escEvent());
  await nextTurn();
  assert.equal(app.rendered, false);
});
