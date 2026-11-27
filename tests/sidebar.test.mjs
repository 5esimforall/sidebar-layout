import test from "node:test";
import assert from "node:assert/strict";
import {JSDOM} from "jsdom";
import {SidebarController} from "../module/scripts/sidebar.mjs";
import {MODULE_ID, SETTINGS, HOOKS} from "../module/scripts/constants.mjs";

const layout = (slots, hidden = []) => ({version: 1, slots, hidden});
const tab = id => ({kind: "entry", key: `tab:${id}`});
const action = id => ({kind: "entry", key: `action:${id}`});
const group = (id, ...members) => ({kind: "group", id, label: "Workspace", icon: "fa-solid fa-book", members: members.map(id => `tab:${id}`)});
const tabMarkup = (id, active) => `<li><button type="button" class="ui-control plain icon fa-solid fa-${id}"
  data-action="tab" data-tab="${id}" data-group="primary" role="tab" aria-label="${id}" aria-pressed="${id === active}" data-tooltip></button><div class="notification-pip"></div></li>`;
const sectionMarkup = (id, active) => `<section id="${id}" class="tab sidebar-tab${id === active ? " active" : ""}" data-tab="${id}" data-group="primary"></section>`;

function fixture(t, {tabs = ["chat", "actors", "items", "settings"], user = {}, world = {}, lastUsed = {}, active = "chat"} = {}) {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const dom = new JSDOM(`<!doctype html><aside id="sidebar"><nav id="sidebar-tabs" class="tabs faded-ui" role="tablist"><menu class="flexcol">${tabs.map(id => tabMarkup(id, active)).join("")}<li><button type="button" data-action="toggleState"></button></li></menu></nav><div class="flexcol" id="sidebar-content">${tabs.map(id => sectionMarkup(id, active)).join("")}</div></aside>`);
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  const root = doc.querySelector("#sidebar");
  const menu = doc.querySelector("#sidebar-tabs > menu");
  const content = doc.querySelector("#sidebar-content");
  const toggle = menu.lastElementChild;
  const native = new Map([...menu.querySelectorAll("[data-tab]")].map(button => [button.dataset.tab, button]));
  const settingsElement = doc.querySelector("#settings");
  settingsElement.innerHTML = `
    <button type="button" data-action="openApp" data-app="configure"><i class="fa-solid fa-gears"></i> Configure Settings </button>
    <button type="button" data-action="openApp" data-app="modules"><i class="fa-solid fa-cube"></i> Manage Modules </button>`;
  const forwarded = {core: [], intercepted: []};
  settingsElement.addEventListener("click", event => {
    if (event.target.dataset.app !== "modules") return;
    forwarded.intercepted.push(event.target);
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  settingsElement.addEventListener("click", event => {
    if (event.target.matches("button[data-action='openApp']")) forwarded.core.push(event.target);
  });

  const values = {[SETTINGS.LAYOUT]: user, [SETTINGS.DEFAULT_LAYOUT]: world, [SETTINGS.LAST_USED]: lastUsed};
  const writes = [];
  const warnings = [];
  globalThis.game = {
    settings: {
      get(namespace, key) {
        assert.equal(namespace, MODULE_ID);
        return values[key];
      },
      async set(namespace, key, value) {
        assert.equal(namespace, MODULE_ID);
        values[key] = value;
        writes.push({key, value});
      }
    },
    i18n: {format: (key, {label}) => `${key}: ${label}`}
  };

  const calls = {tab: [], collapse: 0, expand: 0, activate: [], popout: []};
  const applied = [];
  const controller = new SidebarController();
  globalThis.Hooks = {
    callAll(hook, value) {
      if (hook === HOOKS.CHANGE_SIDEBAR_TAB) controller.onTabChange();
      if (hook === HOOKS.LAYOUT_APPLIED) applied.push(value);
    }
  };

  const sidebar = {
    element: root, tabGroups: {primary: active},
    get expanded() { return content.classList.contains("expanded"); },
    expand() { calls.expand++; content.classList.add("expanded"); },
    collapse() { calls.collapse++; content.classList.remove("expanded"); },
    changeTab(id, group) {
      if (this.tabGroups[group] === id) return;
      const select = `.tabs [data-group="${group}"]`;
      if (!root.querySelector(`${select}[data-tab="${id}"]`)) throw new Error(`Missing navigation: ${group}/${id}`);
      for (const node of root.querySelectorAll(select)) {
        node.classList.toggle("active", node.dataset.tab === id);
        if (node instanceof dom.window.HTMLButtonElement) node.setAttribute("aria-pressed", String(node.dataset.tab === id));
      }
      for (const node of content.querySelectorAll(`.tab[data-group="${group}"]`)) {
        node.classList.toggle("active", node.dataset.tab === id);
      }
      calls.tab.push([id, group]);
      this.tabGroups[group] = id;
      Hooks.callAll(HOOKS.CHANGE_SIDEBAR_TAB, ui[id]);
    }
  };

  globalThis.ui = {sidebar, notifications: {warn: message => warnings.push(message)}};
  function tabApp(id) {
    return {
      element: content.querySelector(`[data-tab="${id}"]`),
      activate() {
        calls.activate.push(id);
        sidebar.changeTab(id, "primary");
        if (!sidebar.expanded) sidebar.expand();
      },
      renderPopout() { calls.popout.push(id); }
    };
  }
  for (const id of tabs) ui[id] = tabApp(id);

  // Mirror Foundry's root event delegation without converting moved native buttons.
  root.addEventListener("click", event => {
    if (event.target.dataset.action === "toggleState") return sidebar.expanded ? sidebar.collapse() : sidebar.expand();
    if (event.target.dataset.action !== "tab") return;
    const wasActive = event.target.getAttribute("aria-pressed") === "true";
    sidebar.changeTab(event.target.dataset.tab, "primary");
    if (sidebar.expanded && wasActive) sidebar.collapse();
    else if (!sidebar.expanded) sidebar.expand();
  });
  root.addEventListener("contextmenu", event => {
    if (event.target.dataset.action === "tab") ui[event.target.dataset.tab].renderPopout();
  });

  return {
    controller, dom, root, menu, toggle, content, native, sidebar, calls, applied, values, writes, warnings, forwarded, settingsElement,
    render: () => controller.onRenderSidebar(sidebar),
    addTab(id) {
      toggle.insertAdjacentHTML("beforebegin", tabMarkup(id, ""));
      content.insertAdjacentHTML("beforeend", sectionMarkup(id, ""));
      ui[id] = tabApp(id);
      return menu.querySelector(`[data-tab="${id}"]`);
    }
  };
}

const selector = kind => `[data-sidebar-layout="${kind}"]`;
const groupButton = (root, id) => root.querySelector(`${selector("group")}[data-group-id="${id}"] button`);
const strip = (root, id) => root.querySelector(`${selector("substrip")}[data-group-id="${id}"]`);
const actionButton = (root, id) => root.querySelector(`button[data-sidebar-layout-action="${id}"]`);
const mainOrder = menu => [...menu.children].map(li =>
  li.dataset.groupId ?? li.firstElementChild.dataset.tab ?? li.firstElementChild.dataset.sidebarLayoutAction ?? "toggleState"
);
const idsIn = node => [...node.querySelectorAll("[data-tab]")].map(button => button.dataset.tab);

test("native layout matches the initial 13.351 DOM order and retains the same native nodes", t => {
  const {root, menu, content, toggle, native, render, controller, applied} = fixture(t, {
    tabs: ["chat", "actors", "items", "slowinsert", "settings"]
  });
  const navMarkup = menu.outerHTML;
  const sections = [...content.children];
  render();
  assert.deepEqual(mainOrder(menu), ["chat", "actors", "items", "slowinsert", "settings", "toggleState"]);
  assert.equal(menu.outerHTML, navMarkup);
  assert.deepEqual([...content.children], sections);
  assert.equal(menu.lastElementChild, toggle);
  assert.equal(root.querySelector("[data-sidebar-layout]"), null);
  for (const [id, node] of native) assert.equal(root.querySelector(`.tabs [data-tab="${id}"]`), node);
  assert.deepEqual(controller.available.tabs.find(({id}) => id === "slowinsert"), {
    id: "slowinsert", label: "slowinsert", icon: "fa-solid fa-slowinsert"
  });
  assert.equal(controller.effective.source, "native");
  assert.deepEqual(applied[0].hidden, []);
});

test("applying twice is idempotent; native, grouped and hidden entries retain element identity", t => {
  const {root, menu, content, toggle, native, render, controller, applied, values} = fixture(t, {
    user: layout([group("g1", "actors"), action("core.modules"), tab("chat"), tab("settings")], ["tab:items"])
  });
  render();
  const expected = root.innerHTML;
  controller.refresh();
  assert.equal(root.innerHTML, expected);
  assert.deepEqual(applied[1], applied[0]);
  assert.deepEqual(mainOrder(menu), ["g1", "core.modules", "chat", "settings", "toggleState"]);
  assert.equal(content.firstElementChild, strip(root, "g1"));
  assert.equal(strip(root, "g1").querySelector("[data-tab]"), native.get("actors"));
  assert.equal(root.querySelector(`${selector("hidden")} [data-tab]`), native.get("items"));
  assert.equal(menu.lastElementChild, toggle);

  values.layout = {};
  controller.updateLayout();
  assert.deepEqual(mainOrder(menu), ["chat", "actors", "items", "settings", "toggleState"]);
  for (const button of native.values()) {
    assert.equal(button.closest("li").parentElement, menu);
    assert.equal(button.closest("li").hidden, false);
  }
  assert.equal(root.querySelector("[data-sidebar-layout]"), null);
});

test("a hidden tab remains in .tabs, can be activated and updates the original controls", t => {
  const {root, content, menu, native, sidebar, render} = fixture(t, {user: layout([tab("settings")], ["tab:items"])});
  render();
  assert.equal(menu.querySelector('[data-tab="items"]'), null);
  const hidden = root.querySelector(`.tabs > ${selector("hidden")}`);
  assert.equal(hidden.hidden, true);
  assert.equal(native.get("items").closest("li").hidden, true);
  assert.equal(hidden.querySelector("button"), native.get("items"));
  assert.doesNotThrow(() => sidebar.changeTab("items", "primary"));
  assert.equal(sidebar.tabGroups.primary, "items");
  assert.equal(native.get("items").classList.contains("active"), true);
  assert.equal(native.get("items").getAttribute("aria-pressed"), "true");
  assert.equal(content.querySelector(".tab.active").dataset.tab, "items");
  assert.equal(native.get("chat").getAttribute("aria-pressed"), "false");
  assert.throws(() => sidebar.changeTab("unavailable", "primary"), /Missing navigation/);
});

test("group buttons activate the last-used tab, toggle the sidebar and pop out the correct member", t => {
  const {root, render, sidebar, calls, writes, native, applied} = fixture(t, {
    user: layout([tab("chat"), group("g1", "actors", "items"), tab("settings")]),
    lastUsed: {g1: "items"}
  });
  render();
  const button = groupButton(root, "g1");
  const g1Strip = strip(root, "g1");
  assert.equal(button.tagName, "BUTTON");
  assert.equal(button.hasAttribute("data-action"), false);
  assert.equal(button.getAttribute("aria-label"), "Workspace");
  assert.equal(button.dataset.memberCount, "2");
  assert.equal(button.getAttribute("data-tooltip"), "Workspace · actors / items");
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.equal(g1Strip.dataset.activeLabel, undefined);

  const contextMenu = () => button.dispatchEvent(new root.ownerDocument.defaultView.MouseEvent("contextmenu", {button: 2, bubbles: true, cancelable: true}));
  assert.equal(contextMenu(), false);
  assert.deepEqual(calls.popout, ["items"]);
  button.click();
  assert.deepEqual(calls.activate, ["items"]);
  assert.equal(sidebar.expanded, true);
  assert.equal(sidebar.tabGroups.primary, "items");
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.equal(g1Strip.dataset.activeLabel, "Workspace · items");
  button.click();
  assert.equal(sidebar.expanded, false);
  button.click();
  assert.equal(sidebar.expanded, true);
  assert.equal(calls.collapse, 1);
  assert.equal(calls.expand, 2);
  assert.deepEqual(calls.activate, ["items"]);

  // The moved child still uses Foundry's delegated click path.
  native.get("actors").click();
  assert.equal(sidebar.tabGroups.primary, "actors");
  assert.equal(g1Strip.dataset.activeLabel, "Workspace · actors");
  assert.equal(contextMenu(), false);
  assert.deepEqual(calls.popout, ["items", "actors"]);
  native.get("items").click();
  native.get("actors").click();
  t.mock.timers.tick(299);
  assert.deepEqual(writes, []);
  t.mock.timers.tick(1);
  assert.deepEqual(writes, [{key: "lastUsed", value: {g1: "actors"}}]);
  render();
  assert.equal(applied.length, 1);
  assert.equal(groupButton(root, "g1"), button);
});

test("a stale remembered member falls back, and only the active group's direct child strip is active", t => {
  const {root, content, sidebar, render, calls} = fixture(t, {
    user: layout([group("g1", "actors"), tab("chat"), group("g2", "items"), tab("settings")]),
    lastUsed: {g1: "removed"}
  });
  render();
  const strips = [...content.querySelectorAll(":scope > .sidebar-layout-substrip")];
  assert.deepEqual(strips.map(node => node.dataset.groupId), ["g1", "g2"]);
  assert.ok(strips.every(node => node.matches('menu.tabs[role="tablist"][data-tooltip-direction="DOWN"]')));
  assert.equal(content.querySelector(".sidebar-layout-substrip.active"), null);
  groupButton(root, "g1").click();
  assert.deepEqual(calls.activate, ["actors"]);
  assert.deepEqual(strips.map(node => node.classList.contains("active")), [true, false]);
  assert.equal(strips[0].dataset.activeLabel, "Workspace · actors");
  assert.equal(strips[1].dataset.activeLabel, undefined);
  assert.equal(groupButton(root, "g1").dataset.memberCount, "1");
  groupButton(root, "g2").click();
  assert.deepEqual(strips.map(node => node.classList.contains("active")), [false, true]);
  assert.equal(strips[0].dataset.activeLabel, undefined);
  assert.equal(strips[1].dataset.activeLabel, "Workspace · items");
  assert.equal(groupButton(root, "g1").getAttribute("aria-pressed"), "false");
  assert.equal(groupButton(root, "g2").getAttribute("aria-pressed"), "true");
  sidebar.changeTab("settings", "primary");
  assert.equal(content.querySelector(".sidebar-layout-substrip.active"), null);
  assert.equal(strips[0].dataset.activeLabel, undefined);
  assert.equal(strips[1].dataset.activeLabel, undefined);
});

test("chat keeps the native notification-pip adjacency and group pip follows mutation and rebuild", async t => {
  const {root, native, render, controller} = fixture(t, {
    user: layout([group("g1", "chat", "actors"), tab("items"), tab("settings")])
  });
  render();
  const chat = root.querySelector('#sidebar .tabs [data-tab="chat"] + .notification-pip');
  assert.equal(chat, native.get("chat").nextElementSibling);
  const pip = groupButton(root, "g1").nextElementSibling;
  chat.classList.add("active");
  await Promise.resolve();
  assert.equal(pip.classList.contains("active"), true);
  controller.refresh();
  const updated = groupButton(root, "g1").nextElementSibling;
  assert.notEqual(updated, pip);
  assert.equal(updated.classList.contains("active"), true);
  chat.classList.remove("active");
  await Promise.resolve();
  assert.equal(updated.classList.contains("active"), false);
  assert.equal(pip.classList.contains("active"), true);
});

test("actions forward to the current native button and respect the capture interceptor", t => {
  const {root, render, forwarded, settingsElement, controller, warnings} = fixture(t, {
    user: layout([tab("chat"), action("core.modules"), action("core.configure"), action("core.world"), tab("settings")])
  });
  render();
  const modules = actionButton(root, "core.modules");
  const configure = actionButton(root, "core.configure");
  assert.equal(modules.hasAttribute("data-action"), false);
  assert.equal(modules.getAttribute("aria-label"), "Manage Modules");
  assert.equal(modules.className, "ui-control plain icon fa-solid fa-cube");
  assert.equal(modules.hasAttribute("data-tooltip"), true);
  assert.equal(actionButton(root, "core.world"), null);
  const original = settingsElement.querySelector('[data-app="modules"]');
  modules.click();
  assert.deepEqual(forwarded.intercepted, [original]);
  assert.deepEqual(forwarded.core, []);
  configure.click();
  assert.deepEqual(forwarded.core, [settingsElement.querySelector('[data-app="configure"]')]);

  const replacement = original.cloneNode(true); // Simulate the settings app re-rendering its own button.
  original.replaceWith(replacement);
  controller.onRenderSettings(ui.settings);
  assert.equal(actionButton(root, "core.modules"), modules); // Same availability; no sidebar rebuild.
  modules.click();
  assert.deepEqual(forwarded.intercepted, [original, replacement]);
  replacement.remove();
  modules.click();
  assert.deepEqual(warnings, ["SIDEBARLAYOUT.Action.Missing: Manage Modules"]);
  controller.onRenderSettings({element: settingsElement}); // A settings popout is not the in-sidebar app.
  assert.equal(actionButton(root, "core.modules"), modules);
  controller.onRenderSettings(ui.settings);
  assert.equal(actionButton(root, "core.modules"), null);
  settingsElement.append(replacement);
  controller.onRenderSettings(ui.settings);
  assert.equal(actionButton(root, "core.modules").getAttribute("aria-label"), "Manage Modules");
});

test("external actions reject invalid and duplicate registrations, react to visibility, and unregister", t => {
  const {root, render, controller, applied} = fixture(t, {
    user: layout([tab("chat"), action("my-module.open"), action("my-module.broken"), tab("settings")])
  });
  let calls = 0;
  let visible = false;
  const onClick = () => { calls++; };
  const descriptor = {id: "my-module.open", label: " Open ", icon: "fa-solid fa-star", visible: () => visible, onClick};
  assert.equal(controller.registerAction(descriptor), true);
  for (const invalid of [null, {}, {...descriptor, id: "core.world"}, {...descriptor, id: "noNamespace"}, {...descriptor, id: "bad.id."},
    {...descriptor, id: "x.open", label: ""}, {...descriptor, id: "x.open", visible: true}, {...descriptor, id: "x.open", onClick: null}, descriptor
  ]) assert.equal(controller.registerAction(invalid), false);
  render();
  assert.equal(actionButton(root, descriptor.id), null);
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(controller.registerAction({id: "my-module.broken", label: "Broken", visible: () => { throw Error("visibility"); }, onClick}), true);
  assert.equal(actionButton(root, "my-module.broken"), null);
  assert.match(warn.mock.calls[0].arguments[0], /my-module\.broken/);
  assert.equal(applied.length, 1);
  assert.equal(controller.unregisterAction("my-module.broken"), true);

  visible = true;
  controller.refresh();
  const button = actionButton(root, descriptor.id);
  assert.equal(button.getAttribute("aria-label"), "Open");
  button.click();
  assert.equal(calls, 1);
  assert.equal(controller.unregisterAction(descriptor.id), true);
  assert.equal(controller.unregisterAction(descriptor.id), false);
  assert.equal(actionButton(root, descriptor.id), null);
});

test("new tabs use their native registration position, including late discoveries after the original order", t => {
  const {root, menu, render, addTab, controller} = fixture(t, {
    tabs: ["chat", "actors", "slowinsert", "items", "settings"],
    user: layout([tab("settings"), group("g1", "actors", "chat"), tab("items")])
  });
  render();
  assert.deepEqual(mainOrder(menu), ["settings", "g1", "slowinsert", "items", "toggleState"]);
  const late = addTab("late-module");
  controller.refresh();
  assert.deepEqual(mainOrder(menu), ["settings", "late-module", "g1", "slowinsert", "items", "toggleState"]);
  assert.equal(root.querySelector('.tabs [data-tab="late-module"]'), late);
  assert.deepEqual(controller.available.tabs.map(({id}) => id), ["chat", "actors", "slowinsert", "items", "settings", "late-module"]);
});

test("primary tab buttons inside tab contents are never registered as sidebar tabs", t => {
  const {content, menu, render, controller} = fixture(t, {
    user: layout([group("g1", "actors", "items"), tab("chat"), tab("settings")])
  });
  content.querySelector("#actors").innerHTML = `<nav class="tabs"><li><button type="button"
    data-action="tab" data-tab="details" data-group="primary">Details</button></li></nav>`;
  render();
  controller.refresh();
  assert.deepEqual(controller.available.tabs.map(({id}) => id), ["chat", "actors", "items", "settings"]);
  assert.deepEqual(mainOrder(menu), ["g1", "chat", "settings", "toggleState"]);
  assert.ok(content.querySelector('#actors [data-tab="details"]'), "tab content keeps its own navigation");
});

test("hiding the active tab chooses the first visible tab, skips actions, and preserves expansion", t => {
  const {root, menu, sidebar, calls, native, render} = fixture(t, {
    user: layout([action("core.modules"), group("g1", "items", "actors"), tab("settings")], ["tab:chat"])
  });
  render();
  assert.deepEqual(mainOrder(menu), ["core.modules", "g1", "settings", "toggleState"]);
  assert.deepEqual(calls.tab, [["items", "primary"]]);
  assert.equal(sidebar.expanded, false);
  assert.equal(calls.expand + calls.collapse, 0);
  assert.equal(strip(root, "g1").classList.contains("active"), true);
  assert.equal(native.get("chat").closest("li").hidden, true);
  assert.equal(native.get("chat").getAttribute("aria-pressed"), "false");
});

test("setting changes update the source without replacing a preview, and close applies the newest effective layout", t => {
  const {root, menu, values, render, controller} = fixture(t, {world: layout([tab("settings"), tab("chat")])});
  render();
  assert.equal(controller.effective.source, "world");
  assert.deepEqual(mainOrder(menu), ["settings", "chat", "actors", "items", "toggleState"]);
  controller.preview(layout([group("g1", "actors", "items"), tab("chat"), tab("settings")]));
  values.layout = layout([tab("chat"), tab("settings")], ["tab:items"]);
  controller.updateLayout();
  assert.equal(controller.effective.source, "user");
  assert.deepEqual(mainOrder(menu), ["g1", "chat", "settings", "toggleState"]);
  assert.deepEqual(idsIn(strip(root, "g1")), ["actors", "items"]);
  controller.endPreview();
  assert.deepEqual(mainOrder(menu), ["chat", "actors", "settings", "toggleState"]);
  assert.deepEqual(idsIn(root.querySelector(selector("hidden"))), ["items"]);
  values.layout = values.defaultLayout = {};
  controller.updateLayout();
  assert.equal(controller.effective.source, "native");
  assert.deepEqual(mainOrder(menu), ["chat", "actors", "items", "settings", "toggleState"]);
});
