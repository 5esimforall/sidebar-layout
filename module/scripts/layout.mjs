import {SETTINGS_TAB_KEY} from "./constants.mjs";

const VERSION = 1;
const ENTRY_KEY = /^(tab|action):[A-Za-z0-9_.-]+$/;
const ICON = /^[A-Za-z0-9 _-]*$/;

const array = value => Array.isArray(value) ? value : [];
const isKey = value => typeof value === "string" && ENTRY_KEY.test(value);
const isTabKey = value => isKey(value) && value.startsWith("tab:");
const isActionKey = value => isKey(value) && value.startsWith("action:");
const entry = key => ({kind: "entry", key});
const slotKeys = slot => slot.kind === "group" ? slot.members : [slot.key];
const slotIdentity = slot => slot.kind === "group" ? `group:${slot.id}` : slot.key;

function normalizeLabel(value) {
  return typeof value === "string" ? Array.from(value.trim()).slice(0, 40).join("") : "";
}

export function normalizeIcon(value) {
  return typeof value === "string" && ICON.test(value) ? value : "";
}

export function normalizeLayout(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.version !== VERSION) return null;

  const seen = new Set();
  const claim = key => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const slots = [];
  for (const slot of array(raw.slots)) {
    if (slot?.kind === "entry" && isKey(slot.key) && claim(slot.key)) {
      slots.push(entry(slot.key));
    } else if (slot?.kind === "group" && typeof slot.id === "string" && slot.id.length) {
      const members = array(slot.members).filter(key => isTabKey(key) && claim(key));
      if (members.length) {
        slots.push({
          kind: "group", id: slot.id, label: normalizeLabel(slot.label), icon: normalizeIcon(slot.icon), members
        });
      }
    }
  }

  // Reserve distinct IDs before suffixing so a duplicate cannot take another group's ID.
  const reserved = new Set(slots.filter(slot => slot.kind === "group").map(slot => slot.id));
  const assigned = new Set();
  for (const slot of slots) {
    if (slot.kind !== "group") continue;
    const id = slot.id;
    if (assigned.has(id)) {
      let suffix = 2;
      while (reserved.has(`${id}-${suffix}`)) suffix++;
      slot.id = `${id}-${suffix}`;
      reserved.add(slot.id);
    }
    assigned.add(slot.id);
  }

  const hidden = array(raw.hidden).filter(key => isTabKey(key) && key !== SETTINGS_TAB_KEY && claim(key));
  return {version: VERSION, slots, hidden};
}

export function selectLayout(user, world) {
  const userLayout = normalizeLayout(user);
  if (userLayout) return {layout: userLayout, source: "user"};
  const worldLayout = normalizeLayout(world);
  return worldLayout ? {layout: worldLayout, source: "world"} : {layout: null, source: "native"};
}

/**
 * Insert after the nearest preceding anchor, or before the next anchor when none precedes.
 * `follows` marks items inserted earlier in this pass; they come earlier in `order`, so a new
 * item sharing their anchor slot (such as one group) is placed after them.
 */
function insertNear(items, order, index, matches, item, follows = () => false) {
  for (let i = index - 1; i >= 0; i--) {
    let at = items.findIndex(candidate => matches(candidate, order[i]));
    if (at !== -1) {
      while (at + 1 < items.length && follows(items[at + 1])) at++;
      items.splice(at + 1, 0, item);
      return;
    }
  }
  for (let i = index + 1; i < order.length; i++) {
    const at = items.findIndex(candidate => matches(candidate, order[i]));
    if (at !== -1) {
      items.splice(at, 0, item);
      return;
    }
  }
  items.push(item);
}

/** Place unplaced tabs without rewriting any existing slot or stripping unavailable entries. */
export function placeUnplacedTabs(draft, tabs) {
  const order = tabs.map(({id}) => `tab:${id}`);
  const placed = new Set([...draft.slots.flatMap(slotKeys), ...draft.hidden]);
  if (order.every(key => placed.has(key))) return draft;
  const slots = [...draft.slots];
  const inserted = new Set();
  order.forEach((key, index) => {
    if (placed.has(key)) return;
    const slot = entry(key);
    insertNear(slots, order, index, (candidate, anchor) => slotKeys(candidate).includes(anchor), slot,
      candidate => inserted.has(candidate));
    inserted.add(slot);
  });
  return {...draft, slots};
}

function availableKeys(available) {
  return new Set([
    ...available.tabs.map(({id}) => `tab:${id}`),
    ...available.actions.map(({id}) => `action:${id}`)
  ]);
}

export function resolveLayout(layout, available) {
  if (!layout) return {slots: available.tabs.map(({id}) => ({kind: "tab", id})), hidden: []};

  const keys = availableKeys(available);
  const tabs = new Map(available.tabs.map(tab => [tab.id, tab]));
  const slots = [];
  for (const slot of layout.slots) {
    if (slot.kind === "group") {
      const members = slot.members.filter(key => keys.has(key));
      if (members.length) slots.push({...slot, members});
    } else if (keys.has(slot.key)) slots.push(slot);
  }
  const hidden = layout.hidden.filter(key => keys.has(key));
  const explicit = placeUnplacedTabs({...layout, slots, hidden}, available.tabs);
  return {
    slots: explicit.slots.map(slot => {
      if (slot.kind === "group") {
        const members = slot.members.map(key => key.slice(4));
        const first = tabs.get(members[0]);
        return {...slot, label: slot.label || first.label, icon: slot.icon.trim() ? slot.icon : first.icon, members};
      }
      const colon = slot.key.indexOf(":");
      return {kind: slot.key.slice(0, colon), id: slot.key.slice(colon + 1)};
    }),
    hidden: hidden.map(key => key.slice(4))
  };
}

export function toExplicit(resolved) {
  return {
    version: VERSION,
    slots: resolved.slots.map(slot => slot.kind === "group"
      ? {...slot, members: slot.members.map(id => `tab:${id}`)}
      : entry(`${slot.kind}:${slot.id}`)),
    hidden: resolved.hidden.map(id => `tab:${id}`)
  };
}

/** Carry unavailable references across an edit of the available projection. */
export function retainUnavailable(draft, stored, available) {
  if (!stored) return draft;
  const keys = availableKeys(available);
  const claimed = new Set([...draft.slots.flatMap(slotKeys), ...draft.hidden]);
  const missing = key => !keys.has(key) && !claimed.has(key);
  const slots = [...draft.slots];
  const hidden = [...draft.hidden];
  const groupIds = new Set(slots.filter(slot => slot.kind === "group").map(slot => slot.id));
  // A removed group stays removed; its unavailable members return as standalone tabs.
  const previous = stored.slots.flatMap(slot => slot.kind === "group" && !groupIds.has(slot.id) && !slot.members.every(missing)
    ? slot.members.map(entry)
    : [slot]);
  const order = previous.map(slotIdentity);
  const matchesSlot = (slot, id) => slotIdentity(slot) === id;
  const equal = (a, b) => a === b;

  previous.forEach((slot, index) => {
    if (slot.kind !== "group") {
      if (missing(slot.key)) insertNear(slots, order, index, matchesSlot, slot);
      return;
    }
    const missingMembers = slot.members.filter(missing);
    if (!missingMembers.length) return;
    const at = slots.findIndex(candidate => matchesSlot(candidate, order[index]));
    if (at !== -1) {
      const members = [...slots[at].members];
      slot.members.forEach((key, i) => {
        if (missing(key)) insertNear(members, slot.members, i, equal, key);
      });
      slots[at] = {...slots[at], members};
    } else {
      insertNear(slots, order, index, matchesSlot, {...slot, members: missingMembers});
    }
  });
  stored.hidden.forEach((key, index) => {
    if (missing(key)) insertNear(hidden, stored.hidden, index, equal, key);
  });
  return {...draft, slots, hidden};
}

const inBounds = (list, index) => Number.isInteger(index) && index >= 0 && index < list.length;

function move(list, from, to) {
  if (!inBounds(list, from) || !inBounds(list, to) || from === to) return list;
  const moved = [...list];
  moved.splice(to, 0, ...moved.splice(from, 1));
  return moved;
}

function moveBefore(list, from, to) {
  if (!Number.isInteger(to) || to < 0 || to > list.length) return list;
  return move(list, from, to > from ? to - 1 : to);
}

function editGroup(draft, groupId, update) {
  const index = draft.slots.findIndex(slot => slot.kind === "group" && slot.id === groupId);
  if (index === -1) return draft;
  const group = draft.slots[index];
  const replacement = update(group);
  if (replacement === group) return draft;
  const slots = [...draft.slots];
  slots.splice(index, 1, ...replacement);
  return {...draft, slots};
}

function editMembers(draft, groupId, change) {
  return editGroup(draft, groupId, group => {
    const members = change(group.members);
    return members === group.members ? group : members.length ? [{...group, members}] : [];
  });
}

export function moveSlot(draft, index, delta) {
  const slots = move(draft.slots, index, index + delta);
  return slots === draft.slots ? draft : {...draft, slots};
}

export function moveSlotTo(draft, from, to) {
  const slots = moveBefore(draft.slots, from, to);
  return slots === draft.slots ? draft : {...draft, slots};
}

export function moveMember(draft, groupId, index, delta) {
  return editMembers(draft, groupId, members => move(members, index, index + delta));
}

export function moveMemberTo(draft, groupId, from, to) {
  return editMembers(draft, groupId, members => moveBefore(members, from, to));
}

function removeTab(draft, key) {
  const slot = draft.slots.find(slot => slotKeys(slot).includes(key));
  if (slot?.kind === "group") return editMembers(draft, slot.id, members => members.filter(member => member !== key));
  if (slot) return {...draft, slots: draft.slots.filter(candidate => candidate !== slot)};
  return showTab(draft, key);
}

export function hideTab(draft, key) {
  if (key === SETTINGS_TAB_KEY) return {draft, error: "settingsRequired"};
  if (!isTabKey(key) || draft.hidden.includes(key)) return draft;
  const removed = removeTab(draft, key);
  return removed === draft ? draft : {...removed, hidden: [...removed.hidden, key]};
}

export function showTab(draft, key) {
  return draft.hidden.includes(key) ? {...draft, hidden: draft.hidden.filter(tab => tab !== key)} : draft;
}

export function addAction(draft, key) {
  if (!isActionKey(key) || draft.slots.some(slot => slot.kind === "entry" && slot.key === key)) return draft;
  return {...draft, slots: [...draft.slots, entry(key)]};
}

export function removeAction(draft, key) {
  if (!isActionKey(key) || !draft.slots.some(slot => slot.kind === "entry" && slot.key === key)) return draft;
  return {...draft, slots: draft.slots.filter(slot => slot.kind !== "entry" || slot.key !== key)};
}

export function createGroup(draft, keys, {label, icon, reservedGroupIds = []} = {}) {
  const selected = new Set(array(keys));
  const members = draft.slots.filter(slot => slot.kind === "entry" && isTabKey(slot.key) && selected.has(slot.key));
  if (!selected.size || members.length !== selected.size) return {draft, error: "groupTabsOnly"};

  let nextId = 1n;
  for (const id of [...draft.slots.filter(slot => slot.kind === "group").map(slot => slot.id), ...reservedGroupIds]) {
    if (!/^g\d+$/.test(id)) continue;
    const number = BigInt(id.slice(1));
    if (number >= nextId) nextId = number + 1n;
  }
  const group = {
    kind: "group", id: `g${nextId}`, label: normalizeLabel(label), icon: normalizeIcon(icon),
    members: members.map(({key}) => key)
  };
  const slots = draft.slots.flatMap(slot => slot === members[0] ? [group] : members.includes(slot) ? [] : [slot]);
  return {...draft, slots};
}

export function addToGroup(draft, groupId, key) {
  if (!isTabKey(key)) return {draft, error: "groupTabsOnly"};
  const group = draft.slots.find(slot => slot.kind === "group" && slot.id === groupId);
  if (!group || group.members.includes(key)) return draft;
  const removed = removeTab(draft, key);
  return removed === draft ? draft : editMembers(removed, groupId, members => [...members, key]);
}

export function removeFromGroup(draft, groupId, key) {
  return editGroup(draft, groupId, group => {
    if (!group.members.includes(key)) return group;
    const members = group.members.filter(member => member !== key);
    return members.length ? [{...group, members}, entry(key)] : [entry(key)];
  });
}

export function dissolveGroup(draft, groupId) {
  return editGroup(draft, groupId, group => group.members.map(entry));
}

function setGroupField(draft, groupId, field, value) {
  return editGroup(draft, groupId, group => group[field] === value ? group : [{...group, [field]: value}]);
}

export function renameGroup(draft, groupId, label) {
  return setGroupField(draft, groupId, "label", normalizeLabel(label));
}

export function setGroupIcon(draft, groupId, icon) {
  return setGroupField(draft, groupId, "icon", normalizeIcon(icon));
}
