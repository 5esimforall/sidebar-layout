// @ts-check
/** @typedef {import('../../types/layout.d.ts').AvailableSidebar} AvailableSidebar */
/** @typedef {import('../../types/layout.d.ts').AvailableTab} AvailableTab */
/** @typedef {import('../../types/layout.d.ts').EntryKey} EntryKey */
/** @typedef {import('../../types/layout.d.ts').EntrySlot} EntrySlot */
/** @typedef {import('../../types/layout.d.ts').ExplicitLayout} ExplicitLayout */
/** @typedef {import('../../types/layout.d.ts').GroupSlot} GroupSlot */
/** @typedef {import('../../types/layout.d.ts').LayoutErrorResult} LayoutErrorResult */
/** @typedef {import('../../types/layout.d.ts').LayoutSelection} LayoutSelection */
/** @typedef {import('../../types/layout.d.ts').LayoutSlot} LayoutSlot */
/** @typedef {import('../../types/layout.d.ts').ResolvedLayout} ResolvedLayout */
/** @typedef {import('../../types/layout.d.ts').ResolvedSlot} ResolvedSlot */
/** @typedef {import('../../types/layout.d.ts').TabKey} TabKey */
import {SETTINGS_TAB_KEY} from "./constants.mjs";

const VERSION = 1;
const ENTRY_KEY = /^(tab|action):[A-Za-z0-9_.-]+$/;
const ICON = /^[A-Za-z0-9 _-]*$/;

/** @param {unknown} value @returns {any[]} */
const array = value => Array.isArray(value) ? value : [];
/** @param {unknown} value @returns {value is EntryKey} */
const isKey = value => typeof value === "string" && ENTRY_KEY.test(value);
/** @param {unknown} value @returns {value is TabKey} */
const isTabKey = value => isKey(value) && value.startsWith("tab:");
/** @param {unknown} value @returns {value is import('../../types/layout.d.ts').ActionKey} */
const isActionKey = value => isKey(value) && value.startsWith("action:");
/** @param {EntryKey} key @returns {EntrySlot} */
const entry = key => ({kind: "entry", key});
/** @param {LayoutSlot} slot @returns {EntryKey[]} */
const slotKeys = slot => slot.kind === "group" ? slot.members : [slot.key];
/** @param {LayoutSlot} slot @returns {string} */
const slotIdentity = slot => slot.kind === "group" ? `group:${slot.id}` : slot.key;

/** @param {unknown} value */
function normalizeLabel(value) {
  return typeof value === "string" ? Array.from(value.trim()).slice(0, 40).join("") : "";
}

/** @param {unknown} value */
export function normalizeIcon(value) {
  return typeof value === "string" && ICON.test(value) ? value : "";
}

/**
 * @param {any} raw
 * @returns {ExplicitLayout | null}
 */
export function normalizeLayout(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.version !== VERSION) return null;

  const seen = new Set();
  /** @param {string} key */
  const claim = key => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  /** @type {LayoutSlot[]} */
  const slots = [];
  for (const slot of array(raw.slots)) {
    if (slot?.kind === "entry" && isKey(slot.key) && claim(slot.key)) {
      slots.push(entry(slot.key));
    } else if (slot?.kind === "group" && typeof slot.id === "string" && slot.id.length) {
      const members = array(slot.members).filter(/** @returns {key is TabKey} */ key => isTabKey(key) && claim(key));
      if (members.length) {
        slots.push({
          kind: "group", id: slot.id, label: normalizeLabel(slot.label), icon: normalizeIcon(slot.icon), members
        });
      }
    }
  }

  // Reserve distinct IDs before suffixing so a duplicate cannot take another group's ID.
  const reserved = new Set(slots.filter(/** @returns {slot is GroupSlot} */ slot => slot.kind === "group").map(slot => slot.id));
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

  const hidden = array(raw.hidden).filter(/** @returns {key is TabKey} */ key => isTabKey(key) && key !== SETTINGS_TAB_KEY && claim(key));
  return {version: VERSION, slots, hidden};
}

/**
 * @param {any} user
 * @param {any} world
 * @returns {LayoutSelection}
 */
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
/**
 * @template T, K
 * @param {T[]} items
 * @param {K[]} order
 * @param {number} index
 * @param {(candidate: T, anchor: K) => boolean} matches
 * @param {T} item
 * @param {(candidate: T) => boolean} [follows]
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
/**
 * @param {ExplicitLayout} draft
 * @param {AvailableTab[]} tabs
 * @returns {ExplicitLayout}
 */
export function placeUnplacedTabs(draft, tabs) {
  /** @type {TabKey[]} */
  const order = tabs.map(({id}) => /** @type {TabKey} */ (`tab:${id}`));
  const placed = new Set([...draft.slots.flatMap(slotKeys), ...draft.hidden]);
  if (order.every(key => placed.has(key))) return draft;
  const slots = [...draft.slots];
  /** @type {Set<LayoutSlot>} */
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

/** @param {AvailableSidebar} available */
function availableKeys(available) {
  return new Set([
    ...available.tabs.map(({id}) => `tab:${id}`),
    ...available.actions.map(({id}) => `action:${id}`)
  ]);
}

/**
 * @param {ExplicitLayout | null | undefined} layout
 * @param {AvailableSidebar} available
 * @returns {ResolvedLayout}
 */
export function resolveLayout(layout, available) {
  if (!layout) return {slots: available.tabs.map(({id}) => ({kind: "tab", id})), hidden: []};

  const keys = availableKeys(available);
  const tabs = new Map(available.tabs.map(tab => [tab.id, tab]));
  /** @type {LayoutSlot[]} */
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
        const first = /** @type {AvailableTab} */ (tabs.get(members[0]));
        return {...slot, label: slot.label || first.label, icon: slot.icon.trim() ? slot.icon : first.icon, members};
      }
      const colon = slot.key.indexOf(":");
      return {kind: /** @type {"tab" | "action"} */ (slot.key.slice(0, colon)), id: slot.key.slice(colon + 1)};
    }),
    hidden: hidden.map(key => key.slice(4))
  };
}

/**
 * @param {ResolvedLayout} resolved
 * @returns {ExplicitLayout}
 */
export function toExplicit(resolved) {
  return {
    version: VERSION,
    slots: resolved.slots.map(slot => slot.kind === "group"
      ? {...slot, members: slot.members.map(id => /** @type {TabKey} */ (`tab:${id}`))}
      : entry(/** @type {EntryKey} */ (`${slot.kind}:${slot.id}`))),
    hidden: resolved.hidden.map(id => /** @type {TabKey} */ (`tab:${id}`))
  };
}

/** Carry unavailable references across an edit of the available projection. */
/**
 * @param {ExplicitLayout} draft
 * @param {ExplicitLayout | null | undefined} stored
 * @param {AvailableSidebar} available
 * @returns {ExplicitLayout}
 */
export function retainUnavailable(draft, stored, available) {
  if (!stored) return draft;
  const keys = availableKeys(available);
  const claimed = new Set([...draft.slots.flatMap(slotKeys), ...draft.hidden]);
  /** @param {EntryKey} key */
  const missing = key => !keys.has(key) && !claimed.has(key);
  const slots = [...draft.slots];
  const hidden = [...draft.hidden];
  const groupIds = new Set(slots.filter(/** @returns {slot is GroupSlot} */ slot => slot.kind === "group").map(slot => slot.id));
  // A removed group stays removed; its unavailable members return as standalone tabs.
  const previous = stored.slots.flatMap(slot => slot.kind === "group" && !groupIds.has(slot.id) && !slot.members.every(missing)
    ? slot.members.map(entry)
    : [slot]);
  const order = previous.map(slotIdentity);
  /** @type {(slot: LayoutSlot, id: string) => boolean} */
  const matchesSlot = (slot, id) => slotIdentity(slot) === id;
  /** @type {(a: string, b: string) => boolean} */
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
      const existing = /** @type {GroupSlot} */ (slots[at]);
      const members = [...existing.members];
      slot.members.forEach((key, i) => {
        if (missing(key)) insertNear(members, slot.members, i, equal, key);
      });
      slots[at] = {...existing, members};
    } else {
      insertNear(slots, order, index, matchesSlot, {...slot, members: missingMembers});
    }
  });
  stored.hidden.forEach((key, index) => {
    if (missing(key)) insertNear(hidden, stored.hidden, index, equal, key);
  });
  return {...draft, slots, hidden};
}

/** @param {readonly unknown[]} list @param {number} index */
const inBounds = (list, index) => Number.isInteger(index) && index >= 0 && index < list.length;

/**
 * @template T
 * @param {T[]} list
 * @param {number} from
 * @param {number} to
 * @returns {T[]}
 */
function move(list, from, to) {
  if (!inBounds(list, from) || !inBounds(list, to) || from === to) return list;
  const moved = [...list];
  moved.splice(to, 0, ...moved.splice(from, 1));
  return moved;
}

/**
 * @template T
 * @param {T[]} list
 * @param {number} from
 * @param {number} to
 * @returns {T[]}
 */
function moveBefore(list, from, to) {
  if (!Number.isInteger(to) || to < 0 || to > list.length) return list;
  return move(list, from, to > from ? to - 1 : to);
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {(group: GroupSlot) => LayoutSlot[] | GroupSlot} update
 * @returns {ExplicitLayout}
 */
function editGroup(draft, groupId, update) {
  const index = draft.slots.findIndex(slot => slot.kind === "group" && slot.id === groupId);
  if (index === -1) return draft;
  const group = /** @type {GroupSlot} */ (draft.slots[index]);
  const replacement = update(group);
  if (replacement === group) return draft;
  const slots = [...draft.slots];
  slots.splice(index, 1, .../** @type {LayoutSlot[]} */ (replacement));
  return {...draft, slots};
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {(members: TabKey[]) => TabKey[]} change
 * @returns {ExplicitLayout}
 */
function editMembers(draft, groupId, change) {
  return editGroup(draft, groupId, group => {
    const members = change(group.members);
    return members === group.members ? group : members.length ? [{...group, members}] : [];
  });
}

/**
 * @param {ExplicitLayout} draft
 * @param {number} index
 * @param {number} delta
 * @returns {ExplicitLayout}
 */
export function moveSlot(draft, index, delta) {
  const slots = move(draft.slots, index, index + delta);
  return slots === draft.slots ? draft : {...draft, slots};
}

/**
 * @param {ExplicitLayout} draft
 * @param {number} from
 * @param {number} to
 * @returns {ExplicitLayout}
 */
export function moveSlotTo(draft, from, to) {
  const slots = moveBefore(draft.slots, from, to);
  return slots === draft.slots ? draft : {...draft, slots};
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {number} index
 * @param {number} delta
 * @returns {ExplicitLayout}
 */
export function moveMember(draft, groupId, index, delta) {
  return editMembers(draft, groupId, members => move(members, index, index + delta));
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {number} from
 * @param {number} to
 * @returns {ExplicitLayout}
 */
export function moveMemberTo(draft, groupId, from, to) {
  return editMembers(draft, groupId, members => moveBefore(members, from, to));
}

/**
 * @param {ExplicitLayout} draft
 * @param {TabKey} key
 * @returns {ExplicitLayout}
 */
function removeTab(draft, key) {
  const slot = draft.slots.find(slot => slotKeys(slot).includes(key));
  if (slot?.kind === "group") return editMembers(draft, slot.id, members => members.filter(member => member !== key));
  if (slot) return {...draft, slots: draft.slots.filter(candidate => candidate !== slot)};
  return showTab(draft, key);
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} key
 * @returns {ExplicitLayout | LayoutErrorResult}
 */
export function hideTab(draft, key) {
  if (key === SETTINGS_TAB_KEY) return {draft, error: "settingsRequired"};
  if (!isTabKey(key) || draft.hidden.includes(key)) return draft;
  const removed = removeTab(draft, key);
  return removed === draft ? draft : {...removed, hidden: [...removed.hidden, key]};
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} key
 * @returns {ExplicitLayout}
 */
export function showTab(draft, key) {
  return isTabKey(key) && draft.hidden.includes(key) ? {...draft, hidden: draft.hidden.filter(tab => tab !== key)} : draft;
}

/**
 * Clamp an insertion index into `0..length`, defaulting non-integers to `length`.
 * @param {number} index
 * @param {number} length
 * @returns {number}
 */
function clampInsertIndex(index, length) {
  return Number.isInteger(index) ? Math.max(0, Math.min(length, index)) : length;
}

/**
 * Insert a hidden tab directly into `slots` at a clamped index.
 * @param {ExplicitLayout} draft
 * @param {string} key
 * @param {number} [index]
 * @returns {ExplicitLayout}
 */
export function insertHiddenTabAt(draft, key, index = draft.slots.length) {
  if (!isTabKey(key) || !draft.hidden.includes(key)) return draft;
  const slots = [...draft.slots];
  slots.splice(clampInsertIndex(index, slots.length), 0, entry(key));
  return {...draft, slots, hidden: draft.hidden.filter(tab => tab !== key)};
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} key
 * @returns {ExplicitLayout}
 */
export function addAction(draft, key) {
  if (!isActionKey(key) || draft.slots.some(slot => slot.kind === "entry" && slot.key === key)) return draft;
  return {...draft, slots: [...draft.slots, entry(key)]};
}

/**
 * Insert an available action into `slots` at a clamped index.
 * @param {ExplicitLayout} draft
 * @param {string} key
 * @param {number} [index]
 * @returns {ExplicitLayout}
 */
export function insertActionAt(draft, key, index = draft.slots.length) {
  if (!isActionKey(key) || draft.slots.some(slot => slot.kind === "entry" && slot.key === key)) return draft;
  const slots = [...draft.slots];
  slots.splice(clampInsertIndex(index, slots.length), 0, entry(key));
  return {...draft, slots};
}

/**
 * Hide multiple tabs at once while guarding the Settings tab invariant.
 * @param {ExplicitLayout} draft
 * @param {Iterable<string>} keys
 * @returns {ExplicitLayout | LayoutErrorResult}
 */
export function hideTabs(draft, keys) {
  let next = draft;
  let sawSettings = false;
  for (const key of new Set(keys ?? [])) {
    if (key === SETTINGS_TAB_KEY) {
      sawSettings = true;
      continue;
    }
    const result = hideTab(next, key);
    if (!("error" in result)) next = result;
  }
  return next === draft && sawSettings ? {draft, error: "settingsRequired"} : next;
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} key
 * @returns {ExplicitLayout}
 */
export function removeAction(draft, key) {
  if (!isActionKey(key) || !draft.slots.some(slot => slot.kind === "entry" && slot.key === key)) return draft;
  return {...draft, slots: draft.slots.filter(slot => slot.kind !== "entry" || slot.key !== key)};
}

/**
 * @param {ExplicitLayout} draft
 * @param {unknown} keys
 * @param {{ label?: string, icon?: string, reservedGroupIds?: Iterable<string> }} [options]
 * @returns {ExplicitLayout | LayoutErrorResult}
 */
export function createGroup(draft, keys, {label, icon, reservedGroupIds = []} = {}) {
  const selected = new Set(array(keys));
  const members = /** @type {EntrySlot[]} */ (draft.slots.filter(slot => slot.kind === "entry" && isTabKey(slot.key) && selected.has(slot.key)));
  if (!selected.size || members.length !== selected.size) return {draft, error: "groupTabsOnly"};

  let nextId = 1n;
  for (const id of [...draft.slots.filter(/** @returns {slot is GroupSlot} */ slot => slot.kind === "group").map(slot => slot.id), ...reservedGroupIds]) {
    if (!/^g\d+$/.test(id)) continue;
    const number = BigInt(id.slice(1));
    if (number >= nextId) nextId = number + 1n;
  }
  /** @type {GroupSlot} */
  const group = {
    kind: "group", id: `g${nextId}`, label: normalizeLabel(label), icon: normalizeIcon(icon),
    members: members.map(({key}) => /** @type {TabKey} */ (key))
  };
  const slots = draft.slots.flatMap(slot => slot === members[0] ? [group] : members.includes(/** @type {EntrySlot} */ (slot)) ? [] : [slot]);
  return {...draft, slots};
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {string} key
 * @returns {ExplicitLayout | LayoutErrorResult}
 */
export function addToGroup(draft, groupId, key) {
  if (!isTabKey(key)) return {draft, error: "groupTabsOnly"};
  const group = draft.slots.find(/** @returns {slot is GroupSlot} */ slot => slot.kind === "group" && slot.id === groupId);
  if (!group || group.members.includes(key)) return draft;
  const removed = removeTab(draft, key);
  return removed === draft ? draft : editMembers(removed, groupId, members => [...members, key]);
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {string} key
 * @returns {ExplicitLayout}
 */
export function removeFromGroup(draft, groupId, key) {
  if (!isTabKey(key)) return draft;
  return editGroup(draft, groupId, group => {
    if (!group.members.includes(key)) return group;
    const members = group.members.filter(member => member !== key);
    return members.length ? [{...group, members}, entry(key)] : [entry(key)];
  });
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @returns {ExplicitLayout}
 */
export function dissolveGroup(draft, groupId) {
  return editGroup(draft, groupId, group => group.members.map(entry));
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {"label" | "icon"} field
 * @param {string} value
 * @returns {ExplicitLayout}
 */
function setGroupField(draft, groupId, field, value) {
  return editGroup(draft, groupId, group => group[field] === value ? group : [{...group, [field]: value}]);
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {unknown} label
 * @returns {ExplicitLayout}
 */
export function renameGroup(draft, groupId, label) {
  return setGroupField(draft, groupId, "label", normalizeLabel(label));
}

/**
 * @param {ExplicitLayout} draft
 * @param {string} groupId
 * @param {unknown} icon
 * @returns {ExplicitLayout}
 */
export function setGroupIcon(draft, groupId, icon) {
  return setGroupField(draft, groupId, "icon", normalizeIcon(icon));
}
