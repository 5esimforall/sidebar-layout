import test from "node:test";
import assert from "node:assert/strict";
import {
  addAction, addToGroup, createGroup, dissolveGroup, hideTab, hideTabs, insertActionAt, insertHiddenTabAt,
  moveMember, moveMemberTo, moveSlot, moveSlotTo, normalizeLayout, placeUnplacedTabs, removeAction,
  removeFromGroup, renameGroup, resolveLayout, retainUnavailable, selectLayout, setGroupIcon, showTab, toExplicit
} from "../module/scripts/layout.mjs";

const layout = (slots = [], hidden = []) => ({version: 1, slots, hidden});
const entry = key => ({kind: "entry", key});
const tab = id => entry(`tab:${id}`);
const action = id => entry(`action:${id}`);
const group = (id, members, label = "", icon = "") => ({
  kind: "group", id, label, icon, members: members.map(id => `tab:${id}`)
});
const descriptors = ids => ids.map(id => ({id, label: id.toUpperCase(), icon: `fa-solid fa-${id}`}));
const available = (tabs, actions = []) => ({tabs: descriptors(tabs), actions: descriptors(actions)});
const visible = (kind, id) => ({kind, id});

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("normalization rejects invalid roots and unknown versions but accepts an explicit empty v1 layout", () => {
  for (const raw of [undefined, null, 0, "", "text", [], {}, {version: 0}, {version: 2}, {version: "1"}]) {
    assert.equal(normalizeLayout(raw), null);
  }
  assert.deepEqual(normalizeLayout({version: 1}), layout());
  assert.deepEqual(normalizeLayout({version: 1, slots: {}, hidden: "tab:actors"}), layout());
});

test("normalization validates keys, group fields, label length and icons without taking ownership", () => {
  const raw = freeze(layout([
    null, {}, {kind: "group", id: "", members: ["tab:tables"]},
    entry("script:boom"), entry("tab:"), entry("tab:not valid"), entry("action:<tag>"), entry({}),
    tab("slow-insert.a_1"), action("my-mod.open-v2"), group("a", ["chat", "with spaces"], `  ${"🦊".repeat(43)}  `, 'fa-x"><b'),
    {...group("b", ["items"]), label: 4, icon: ["fa-book"]},
    {...group("c", ["settings"], " Settings ", "fa-solid fa-gears"), members: ["action:core.setup", "tab:settings"]}
  ], ["tab:tables", "action:core.modules", "tab:'", "tab:settings"]));
  const checked = normalizeLayout(raw);
  assert.deepEqual(checked, layout([
    tab("slow-insert.a_1"), action("my-mod.open-v2"), group("a", ["chat"], "🦊".repeat(40)),
    group("b", ["items"]), group("c", ["settings"], "Settings", "fa-solid fa-gears")
  ], ["tab:tables"]));
  assert.notEqual(checked.slots[3].members, raw.slots.at(-2).members);
  assert.deepEqual(raw.hidden, ["tab:tables", "action:core.modules", "tab:'", "tab:settings"]);
});

test("normalization claims slots, group members and hidden tabs in order and suffixes surviving duplicate groups", () => {
  const raw = layout([
    tab("chat"), group("g1", ["chat", "actors", "actors"]), tab("actors"),
    group("g1", ["chat"]), group("g1", ["items"]), group("g1", ["journal"]),
    action("core.controls"), action("core.controls")
  ], ["tab:chat", "tab:items", "tab:cards", "tab:cards"]);
  assert.deepEqual(normalizeLayout(raw), layout([
    tab("chat"), group("g1", ["actors"]), group("g1-2", ["items"]), group("g1-3", ["journal"]), action("core.controls")
  ], ["tab:cards"]));
  assert.deepEqual(normalizeLayout(layout([
    group("g", ["chat"]), group("g", ["items"]), group("g-2", ["settings"])
  ])).slots.map(slot => slot.id), ["g", "g-3", "g-2"]);
});

test("settings is never hidden, but may be a group member", () => {
  assert.deepEqual(normalizeLayout(layout([], ["tab:settings"])), layout());
  const draft = freeze(layout([group("g1", ["settings", "chat"])]));
  assert.deepEqual(hideTab(draft, "tab:settings"), {draft, error: "settingsRequired"});
  assert.deepEqual(addToGroup(layout([group("g1", ["chat"]), tab("settings")]), "g1", "tab:settings"),
    layout([group("g1", ["chat", "settings"])]));
});

test("native layout includes all tabs in native order and never includes unplaced actions", () => {
  assert.deepEqual(resolveLayout(null, available(["chat", "slowinsert", "settings"], ["core.configure"])), {
    slots: [visible("tab", "chat"), visible("tab", "slowinsert"), visible("tab", "settings")],
    hidden: []
  });
});

test("unplaced tabs chain after their nearest preceding native tab, even when the anchor is a group member", () => {
  const draft = layout([
    tab("settings"), action("core.modules"), group("g1", ["actors", "chat"]),
    tab("items")
  ], ["tab:scenes"]);
  const catalog = available(["chat", "scenes", "actors", "slowinsert", "tables", "items", "settings"], ["core.modules"]);
  assert.deepEqual(resolveLayout(draft, catalog), {
    slots: [
      visible("tab", "settings"), visible("action", "core.modules"),
      {kind: "group", id: "g1", label: "ACTORS", icon: "fa-solid fa-actors", members: ["actors", "chat"]},
      visible("tab", "slowinsert"), visible("tab", "tables"), visible("tab", "items")
    ],
    hidden: ["scenes"]
  });
});

test("unplaced tabs anchored to the same group keep their native order", () => {
  // Reproduces 13.351 arenae: convenientEffects anchors on items, macros on journal; both live in g1.
  const catalog = available(["chat", "actors", "items", "convenientEffects", "journal", "tables", "macros", "settings"]);
  const resolved = resolveLayout(layout([
    tab("chat"), group("g1", ["actors", "items", "journal"]), tab("settings")
  ], ["tab:tables"]), catalog);
  assert.deepEqual(resolved.slots.map(slot => slot.id), ["chat", "g1", "convenientEffects", "macros", "settings"]);
});

test("unplaced tabs use a following anchor or append to the end when hidden tabs provide no anchor", () => {
  const catalog = available(["chat", "actors", "items", "settings"], ["core.modules", "core.configure"]);
  const resolved = resolveLayout(layout([action("core.modules"), tab("settings")], ["tab:actors"]), catalog);
  assert.deepEqual(resolved, {
    slots: [visible("action", "core.modules"), visible("tab", "chat"), visible("tab", "items"), visible("tab", "settings")],
    hidden: ["actors"]
  });
  assert.deepEqual(resolveLayout(layout([action("core.modules")], ["tab:actors"]), catalog), resolved);
});

test("resolution filters unavailable entries, hidden tabs, GM-only tabs and empty groups without rewriting stored data", () => {
  const stored = freeze(layout([
    group("empty", ["slowinsert"]), group("gm", ["scenes", "actors"]),
    action("core.world"), tab("journal"), tab("settings")
  ], ["tab:tables", "tab:cards"]));
  const player = available(["actors", "cards", "settings"], ["core.modules"]);
  const playerLayout = resolveLayout(stored, player);
  assert.deepEqual(playerLayout, {
    slots: [
      {kind: "group", id: "gm", label: "ACTORS", icon: "fa-solid fa-actors", members: ["actors"]},
      visible("tab", "settings")
    ],
    hidden: ["cards"]
  });
  const gm = available(["scenes", "slowinsert", "actors", "cards", "journal", "tables", "settings"], ["core.world"]);
  assert.deepEqual(resolveLayout(stored, gm), {
    slots: [
      {kind: "group", id: "empty", label: "SLOWINSERT", icon: "fa-solid fa-slowinsert", members: ["slowinsert"]},
      {kind: "group", id: "gm", label: "SCENES", icon: "fa-solid fa-scenes", members: ["scenes", "actors"]},
      visible("action", "core.world"), visible("tab", "journal"), visible("tab", "settings")
    ],
    hidden: ["tables", "cards"]
  });
  assert.deepEqual(toExplicit(playerLayout), layout([group("gm", ["actors"], "ACTORS", "fa-solid fa-actors"), tab("settings")], ["tab:cards"]));
});

test("layouts are selected from user, then world, then native", () => {
  const world = layout([tab("settings")], ["tab:items"]);
  assert.deepEqual(selectLayout(layout(), world), {layout: layout(), source: "user"});
  assert.deepEqual(selectLayout({version: 88}, world), {layout: world, source: "world"});
  assert.deepEqual(selectLayout({}, {}), {layout: null, source: "native"});
});

test("slot moves swap by delta or insert before a target without mutating the draft", () => {
  const draft = freeze(layout([tab("chat"), group("g1", ["items"]), tab("settings"), action("core.modules")]));
  assert.deepEqual(moveSlot(draft, 2, -1).slots, [tab("chat"), tab("settings"), group("g1", ["items"]), action("core.modules")]);
  assert.deepEqual(moveSlotTo(draft, 0, 3).slots, [group("g1", ["items"]), tab("settings"), tab("chat"), action("core.modules")]);
  assert.deepEqual(moveSlotTo(draft, 3, 0).slots, [action("core.modules"), tab("chat"), group("g1", ["items"]), tab("settings")]);
  assert.deepEqual(moveSlotTo(draft, 0, 4).slots.at(-1), tab("chat"));
  assert.equal(moveSlot(draft, 3, 1), draft);
  assert.equal(moveSlot(draft, 0, -1), draft);
  assert.equal(moveSlotTo(draft, -1, 0), draft);
  assert.equal(moveSlotTo(draft, 1, 99), draft);
  assert.equal(moveSlotTo(draft, 1, 2), draft);
});

test("member moves keep other slots and reject unknown groups, invalid indices and boundaries", () => {
  const draft = freeze(layout([group("g1", ["actors", "items", "chat"]), tab("settings")]));
  assert.deepEqual(moveMember(draft, "g1", 0, 1).slots[0], group("g1", ["items", "actors", "chat"]));
  assert.deepEqual(moveMemberTo(draft, "g1", 2, 0).slots[0], group("g1", ["chat", "actors", "items"]));
  assert.deepEqual(moveMemberTo(draft, "g1", 0, 2).slots[0], group("g1", ["items", "actors", "chat"]));
  assert.equal(moveMember(draft, "missing", 1, 1), draft);
  assert.equal(moveMember(draft, "g1", 0, -1), draft);
  assert.equal(moveMemberTo(draft, "g1", 0, -1), draft);
});

test("hide and show remove tab placements, remove emptied groups, and return tabs through unplaced resolution", () => {
  const draft = freeze(layout([tab("chat"), group("g1", ["actors"]), tab("settings")], ["tab:cards"]));
  assert.deepEqual(hideTab(draft, "tab:chat"), layout([group("g1", ["actors"]), tab("settings")], ["tab:cards", "tab:chat"]));
  const hidden = hideTab(draft, "tab:actors");
  assert.deepEqual(hidden, layout([tab("chat"), tab("settings")], ["tab:cards", "tab:actors"]));
  assert.equal(hideTab(draft, "tab:cards"), draft);
  assert.equal(hideTab(draft, "tab:absent"), draft);
  assert.equal(hideTab(draft, "action:core.controls"), draft);
  assert.equal(showTab(draft, "tab:absent"), draft);
  const shown = showTab(hidden, "tab:actors");
  assert.deepEqual(shown, layout([tab("chat"), tab("settings")], ["tab:cards"]));
  assert.deepEqual(placeUnplacedTabs(shown, descriptors(["chat", "actors", "settings"])),
    layout([tab("chat"), tab("actors"), tab("settings")], ["tab:cards"]));
});

test("actions append once, remove only valid actions, and never mutate the draft", () => {
  const draft = freeze(layout([tab("chat")]));
  const added = addAction(draft, "action:core.controls");
  assert.deepEqual(added, layout([tab("chat"), action("core.controls")]));
  assert.equal(addAction(added, "action:core.controls"), added);
  assert.equal(addAction(added, "tab:items"), added);
  assert.equal(addAction(added, "action:<"), added);
  assert.equal(removeAction(added, "tab:chat"), added);
  assert.equal(removeAction(added, "action:absent"), added);
  assert.deepEqual(removeAction(added, "action:core.controls"), draft);
});

test("createGroup uses the earliest slot, orders selected tabs by layout, and rejects actions or displaced tabs", () => {
  const draft = freeze(layout([tab("chat"), action("core.configure"), group("g4", ["items"]), tab("settings")], ["tab:actors"]));
  assert.deepEqual(createGroup(draft, ["tab:settings", "tab:chat", "tab:settings"], {label: "  Tools  ", icon: "fa-solid fa-book"}), layout([
    group("g5", ["chat", "settings"], "Tools", "fa-solid fa-book"), action("core.configure"), group("g4", ["items"])
  ], ["tab:actors"]));
  assert.deepEqual(createGroup(draft, ["tab:settings"], {reservedGroupIds: new Set(["g6"])}).slots.at(-1), group("g7", ["settings"]));
  for (const keys of [[], ["action:core.configure"], ["tab:items"], ["tab:actors"], ["tab:chat", "tab:unknown"]]) {
    assert.deepEqual(createGroup(draft, keys), {draft, error: "groupTabsOnly"});
  }
});

test("addToGroup moves from a slot, another group or hidden; rejects actions and ignores missing or already present tabs", () => {
  const draft = freeze(layout([tab("chat"), group("g1", ["actors"]), group("g2", ["items"]), tab("settings")], ["tab:cards"]));
  assert.deepEqual(addToGroup(draft, "g1", "tab:chat"), layout([group("g1", ["actors", "chat"]), group("g2", ["items"]), tab("settings")], ["tab:cards"]));
  assert.deepEqual(addToGroup(draft, "g1", "tab:items"), layout([tab("chat"), group("g1", ["actors", "items"]), tab("settings")], ["tab:cards"]));
  assert.deepEqual(addToGroup(draft, "g1", "tab:cards"), layout([tab("chat"), group("g1", ["actors", "cards"]), group("g2", ["items"]), tab("settings")]));
  assert.deepEqual(addToGroup(draft, "g1", "action:core.configure"), {draft, error: "groupTabsOnly"});
  assert.equal(addToGroup(draft, "g1", "tab:actors"), draft);
  assert.equal(addToGroup(draft, "g1", "tab:missing"), draft);
  assert.equal(addToGroup(draft, "missing", "tab:chat"), draft);
});

test("removeFromGroup and dissolveGroup place tabs at the specified position and reject missing members", () => {
  const draft = freeze(layout([tab("chat"), group("g1", ["items", "actors"]), group("g2", ["cards"]), tab("settings")]));
  assert.deepEqual(removeFromGroup(draft, "g1", "tab:items").slots,
    [tab("chat"), group("g1", ["actors"]), tab("items"), group("g2", ["cards"]), tab("settings")]);
  assert.deepEqual(removeFromGroup(draft, "g2", "tab:cards").slots.at(-2), tab("cards"));
  assert.deepEqual(dissolveGroup(draft, "g1").slots, [tab("chat"), tab("items"), tab("actors"), group("g2", ["cards"]), tab("settings")]);
  assert.equal(removeFromGroup(draft, "g1", "tab:unknown"), draft);
  assert.equal(dissolveGroup(draft, "missing"), draft);
});

test("renameGroup and setGroupIcon share normalization rules and leave nonexistent groups alone", () => {
  const draft = freeze(layout([group("g1", ["actors"], "Original", "fa-solid fa-book")]));
  assert.deepEqual(renameGroup(draft, "g1", ` ${"a".repeat(50)} `).slots[0],
    group("g1", ["actors"], "a".repeat(40), "fa-solid fa-book"));
  assert.deepEqual(setGroupIcon(draft, "g1", "fa-solid fa-star").slots[0], group("g1", ["actors"], "Original", "fa-solid fa-star"));
  assert.deepEqual(setGroupIcon(draft, "g1", "fa-<").slots[0], group("g1", ["actors"], "Original"));
  assert.equal(renameGroup(draft, "missing", "Other"), draft);
  assert.equal(setGroupIcon(draft, "missing", "fa-book"), draft);
});

test("saving an edited projection retains unavailable entries and memberships; a dissolved group stays dissolved", () => {
  const stored = freeze(layout([
    tab("chat"), group("g1", ["actors", "scenes"], "Prep"), group("g2", ["macros"]),
    action("core.world"), tab("settings")
  ], ["tab:slowinsert"]));
  const catalog = available(["chat", "actors", "settings"]);
  const draft = toExplicit(resolveLayout(stored, catalog));
  const edited = renameGroup(draft, "g1", "Play");
  assert.deepEqual(retainUnavailable(edited, stored, catalog), layout([
    tab("chat"), group("g1", ["actors", "scenes"], "Play", "fa-solid fa-actors"), group("g2", ["macros"]),
    action("core.world"), tab("settings")
  ], ["tab:slowinsert"]));
  assert.deepEqual(retainUnavailable(dissolveGroup(draft, "g1"), stored, catalog), layout([
    tab("chat"), tab("actors"), tab("scenes"), group("g2", ["macros"]), action("core.world"), tab("settings")
  ], ["tab:slowinsert"]));
});

test("insertActionAt and insertHiddenTabAt place entries at clamped indices without mutating the draft", () => {
  const draft = freeze(layout([tab("chat"), group("g1", ["actors"]), tab("settings")], ["tab:items", "tab:cards"]));
  assert.deepEqual(insertActionAt(draft, "action:core.modules", 1), layout([
    tab("chat"), action("core.modules"), group("g1", ["actors"]), tab("settings")
  ], ["tab:items", "tab:cards"]));
  assert.deepEqual(insertActionAt(draft, "action:core.modules", -4).slots[0], action("core.modules"));
  assert.deepEqual(insertActionAt(draft, "action:core.modules", 99).slots.at(-1), action("core.modules"));
  assert.deepEqual(insertActionAt(draft, "action:core.modules", Number.NaN).slots.at(-1), action("core.modules"));
  const duplicateAction = insertActionAt(draft, "action:core.modules", 0);
  assert.equal(insertActionAt(duplicateAction, "action:core.modules", 2), duplicateAction);
  assert.equal(insertActionAt(draft, "tab:items", 0), draft);
  assert.equal(insertActionAt(draft, "action:<bad>", 0), draft);

  assert.deepEqual(insertHiddenTabAt(draft, "tab:cards", 0), layout([
    tab("cards"), tab("chat"), group("g1", ["actors"]), tab("settings")
  ], ["tab:items"]));
  assert.deepEqual(insertHiddenTabAt(draft, "tab:items", 99), layout([
    tab("chat"), group("g1", ["actors"]), tab("settings"), tab("items")
  ], ["tab:cards"]));
  assert.deepEqual(insertHiddenTabAt(draft, "tab:items", -2).slots[0], tab("items"));
  assert.equal(insertHiddenTabAt(draft, "tab:chat", 0), draft);
  assert.equal(insertHiddenTabAt(draft, "action:core.modules", 0), draft);
});

test("hideTabs hides multiple tabs while keeping settings protected", () => {
  const draft = freeze(layout([tab("chat"), group("g1", ["actors", "items"]), tab("cards"), tab("settings")]));
  assert.deepEqual(hideTabs(draft, ["tab:chat", "tab:chat", "tab:settings", "tab:actors"]), layout([
    group("g1", ["items"]), tab("cards"), tab("settings")
  ], ["tab:chat", "tab:actors"]));
  assert.deepEqual(hideTabs(draft, ["tab:settings"]), {draft, error: "settingsRequired"});
  assert.equal(hideTabs(draft, ["tab:missing", "action:core.modules"]), draft);
});
