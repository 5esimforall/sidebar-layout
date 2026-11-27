import {MODULE_ID, SETTINGS, SETTINGS_TAB_KEY} from "./constants.mjs";
import {
  addAction, addToGroup, createGroup, dissolveGroup, hideTab, moveMember, moveMemberTo, moveSlot, moveSlotTo, normalizeLayout,
  placeUnplacedTabs, removeAction, removeFromGroup, renameGroup, resolveLayout, retainUnavailable, setGroupIcon,
  showTab, toExplicit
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
  ["fa-solid fa-gears", "SIDEBARLAYOUT.Icon.Settings"]
];
const SOURCE_LABEL = {
  user: "SIDEBARLAYOUT.Source.User",
  world: "SIDEBARLAYOUT.Source.World",
  native: "SIDEBARLAYOUT.Source.Native"
};
const DRAG_ROW = "[data-slot-key], [data-member-key]";
const l = key => game.i18n.localize(key);
const slotKey = slot => slot.kind === "group" ? `group:${slot.id}` : slot.key;
const focusKey = (control, key = "") => key ? `${control}:${key}` : control;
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

function control(doc, key, label, onClick, {icon, disabled = false, title} = {}) {
  const button = element(doc, "button");
  button.type = "button";
  button.dataset.focusKey = key;
  button.disabled = disabled;
  if (icon) {
    button.classList.add("sl-icon-button");
    button.append(glyph(doc, icon));
    button.setAttribute("aria-label", label);
    button.title = label;
  } else button.textContent = label;
  if (title) {
    button.title = title;
    button.setAttribute("aria-description", title);
  }
  button.addEventListener("click", event => onClick(button, event));
  return button;
}

export class LayoutEditor extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "sidebar-layout-editor",
    tag: "div",
    window: {
      title: "SIDEBARLAYOUT.Editor.Title",
      icon: "fa-solid fa-table-columns",
      resizable: true
    },
    position: {width: 640, height: 620}
  };

  #session;
  #focusRequest;
  #drag;

  constructor(options) {
    if (editor) return editor;
    super(options);
    editor = this;
  }

  _renderHTML(_context, _options) {
    if (!this.#session) {
      sidebarController.refresh();
      this.#session = {selected: new Set(), saving: false};
      this.#loadEffectiveDraft(this.#session);
    }

    const doc = this.element.ownerDocument;
    const session = this.#session;
    const {tabs, actions} = sidebarController.available;
    const entries = new Map([
      ...tabs.map(tab => [`tab:${tab.id}`, tab]),
      ...actions.map(action => [`action:${action.id}`, action])
    ]);
    const shell = element(doc, "div", "sl-editor");
    shell.tabIndex = -1;
    shell.append(this.#toolbar(doc, session));
    const columns = element(doc, "div", "sl-columns");
    const sidebar = element(doc, "section", "sl-main");
    sidebar.append(element(doc, "h2", "", l("SIDEBARLAYOUT.Editor.Sidebar")), this.#slotList(doc, session, entries));
    columns.append(sidebar, this.#library(doc, session.draft, entries));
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
    const scrollTop = content.querySelector(".sl-columns")?.scrollTop;
    this.#drag = undefined;
    content.replaceChildren(result);
    if (scrollTop) result.querySelector(".sl-columns").scrollTop = scrollTop;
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
    this.#session = this.#drag = this.#focusRequest = undefined;
  }

  #loadEffectiveDraft(session) {
    session.stored = sidebarController.effective.layout;
    session.baseAvailable = sidebarController.available;
    session.draft = session.saved = toExplicit(sidebarController.effectiveResolved);
    session.selected.clear();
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

  #change(result, ...preferred) {
    if (result.error) return this.#warn(result.error);
    const session = this.#session;
    if (result === session.draft) return;
    session.draft = result;
    sidebarController.preview(result);
    this.#rerender(...preferred);
  }

  #toolbar(doc, session) {
    const bar = element(doc, "div", "sl-toolbar");
    bar.append(
      control(doc, "create-group", l("SIDEBARLAYOUT.Editor.CreateGroup"), () => {
        const result = createGroup(session.draft, [...session.selected], {reservedGroupIds: session.groupIds});
        if (result.error) return this.#warn(result.error);
        const group = result.slots.find(slot => slot.kind === "group" && slot.members.some(key => session.selected.has(key)));
        session.selected.clear();
        session.groupIds.add(group.id);
        this.#change(result, focusKey("group-label", slotKey(group)));
      }, {disabled: !session.selected.size}),
      control(doc, "restore-native", l("SIDEBARLAYOUT.Editor.RestoreNative"), () => {
        const draft = toExplicit(resolveLayout(null, sidebarController.available));
        session.stored = null;
        session.selected.clear();
        this.#change(draft, "restore-native");
      })
    );
    return bar;
  }

  #movement(doc, key, previous, next, move) {
    const up = focusKey("move-up", key);
    const down = focusKey("move-down", key);
    return [
      control(doc, up, l("SIDEBARLAYOUT.Editor.MoveUp"), () => this.#change(move(previous), up, down), {
        icon: "fa-solid fa-arrow-up", disabled: previous === undefined
      }),
      control(doc, down, l("SIDEBARLAYOUT.Editor.MoveDown"), () => this.#change(move(next), down, up), {
        icon: "fa-solid fa-arrow-down", disabled: next === undefined
      })
    ];
  }

  #hideControl(doc, key) {
    const required = key === SETTINGS_TAB_KEY;
    return control(doc, focusKey("hide", key), l("SIDEBARLAYOUT.Editor.Hide"), () => {
      const session = this.#session;
      session.selected.delete(key);
      this.#change(hideTab(session.draft, key), focusKey("show", key));
    }, {disabled: required, title: required ? l("SIDEBARLAYOUT.Error.SettingsRequired") : undefined});
  }

  #slotList(doc, session, entries) {
    const list = element(doc, "ol", "sl-slots");
    const visible = session.draft.slots.map((slot, index) => ({slot, index}))
      .filter(({slot}) => slot.kind === "group" ? slot.members.some(key => entries.has(key)) : entries.has(slot.key));
    const mainTabs = new Set(visible.filter(({slot}) => slot.kind === "entry" && slot.key.startsWith("tab:")).map(({slot}) => slot.key));
    for (const key of session.selected) {
      if (!mainTabs.has(key)) session.selected.delete(key);
    }

    visible.forEach(({slot, index}, at) => {
      const key = slotKey(slot);
      const row = element(doc, "li", "sl-slot");
      row.dataset.slotKey = key;
      row.draggable = true;
      const header = element(doc, "div", "sl-row");
      const move = target => moveSlot(session.draft, index, target - index);
      const moves = this.#movement(doc, key, visible[at - 1]?.index, visible[at + 1]?.index, move);
      if (slot.kind === "group") this.#groupRow(doc, row, header, slot, moves, entries);
      else {
        const descriptor = entries.get(key);
        const tab = key.startsWith("tab:");
        if (tab) {
          const checkbox = element(doc, "input");
          checkbox.type = "checkbox";
          checkbox.checked = session.selected.has(key);
          checkbox.setAttribute("aria-label", game.i18n.format("SIDEBARLAYOUT.Editor.SelectTab", {name: descriptor.label}));
          checkbox.dataset.focusKey = focusKey("select", key);
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) session.selected.add(key);
            else session.selected.delete(key);
            checkbox.closest(".sl-editor").querySelector('[data-focus-key="create-group"]').disabled = !session.selected.size;
          });
          header.append(checkbox);
        }
        header.append(
          glyph(doc, descriptor.icon),
          element(doc, "span", "sl-name", descriptor.label),
          element(doc, "span", "sl-kind", l(tab ? "SIDEBARLAYOUT.Kind.Tab" : "SIDEBARLAYOUT.Kind.Action")),
          ...moves,
          tab ? this.#hideControl(doc, key) : control(doc, focusKey("remove-action", key), l("SIDEBARLAYOUT.Editor.Remove"), () => {
            this.#change(removeAction(session.draft, key), focusKey("add-action", key));
          })
        );
        row.append(header);
      }
      list.append(row);
    });
    return list;
  }

  #groupRow(doc, row, header, group, moves, entries) {
    const session = this.#session;
    const key = slotKey(group);
    const first = entries.get(group.members.find(member => entries.has(member)));
    const icon = glyph(doc, group.icon.trim() ? group.icon : first.icon);
    const label = element(doc, "input", "sl-name");
    label.type = "text";
    label.value = group.label;
    label.placeholder = first.label;
    label.setAttribute("aria-label", l("SIDEBARLAYOUT.Editor.GroupLabel"));
    label.dataset.focusKey = focusKey("group-label", key);
    header.append(icon, label, element(doc, "span", "sl-kind", l("SIDEBARLAYOUT.Kind.Group")), ...moves,
      control(doc, focusKey("dissolve", key), l("SIDEBARLAYOUT.Editor.Dissolve"), () => {
        this.#change(dissolveGroup(session.draft, group.id), focusKey("select", group.members[0]));
      })
    );

    const fields = element(doc, "div", "sl-group-fields");
    const iconField = element(doc, "input");
    iconField.type = "text";
    iconField.value = group.icon;
    iconField.placeholder = first.icon;
    iconField.setAttribute("aria-label", l("SIDEBARLAYOUT.Editor.GroupIcon"));
    iconField.dataset.focusKey = focusKey("group-icon", key);
    const presets = element(doc, "div", "sl-presets");
    const presetButtons = PRESET_ICONS.map(([preset, title], index) => {
      const field = focusKey(`preset-${index}`, key);
      const button = control(doc, field, l(title), () => this.#change(setGroupIcon(session.draft, group.id, preset), field), {
        icon: preset
      });
      button.setAttribute("aria-pressed", String(preset === group.icon));
      return button;
    });
    presets.append(...presetButtons);
    for (const [input, field, update] of [[label, "label", renameGroup], [iconField, "icon", setGroupIcon]]) {
      input.addEventListener("input", () => {
        if (this.#session !== session) return;
        sidebarController.preview(update(session.draft, group.id, input.value));
      });
      input.addEventListener("change", () => {
        if (this.#session !== session) return;
        const next = update(session.draft, group.id, input.value);
        const updated = next.slots.find(slot => slotKey(slot) === key);
        if (!updated) return;
        session.draft = next;
        sidebarController.preview(next);
        input.value = updated[field];
        icon.className = updated.icon.trim() ? updated.icon : first.icon;
        presetButtons.forEach((button, index) => button.setAttribute("aria-pressed", String(updated.icon === PRESET_ICONS[index][0])));
        // Keep the control receiving the blur (including another clicked button) in the DOM.
        this.#updateStatus(row.closest(".sl-editor"));
      });
    }
    fields.append(iconField, presets);

    const add = this.#groupPicker(doc, group, entries);
    if (add) fields.append(add);
    row.append(header, fields);

    const members = element(doc, "ol", "sl-members");
    const available = group.members.map((member, index) => ({member, index})).filter(({member}) => entries.has(member));
    available.forEach(({member, index}, at) => {
      const descriptor = entries.get(member);
      const li = element(doc, "li", "sl-row");
      li.draggable = true;
      li.dataset.memberKey = member;
      li.dataset.groupId = group.id;
      const move = target => moveMember(session.draft, group.id, index, target - index);
      li.append(
        glyph(doc, descriptor.icon), element(doc, "span", "sl-name", descriptor.label),
        ...this.#movement(doc, member, available[at - 1]?.index, available[at + 1]?.index, move),
        control(doc, focusKey("remove-member", member), l("SIDEBARLAYOUT.Editor.RemoveMember"), () => {
          this.#change(removeFromGroup(session.draft, group.id, member), focusKey("select", member));
        }),
        this.#hideControl(doc, member)
      );
      members.append(li);
    });
    row.append(members);
  }

  #groupPicker(doc, group, entries) {
    const session = this.#session;
    const tabKeys = session.draft.slots.flatMap(slot => slot.kind === "group"
      ? (slot.id !== group.id ? slot.members : [])
      : slot.key.startsWith("tab:") ? [slot.key] : []
    ).filter(key => entries.has(key));
    if (!tabKeys.length) return;
    const row = element(doc, "div", "sl-add-member");
    const select = element(doc, "select");
    const key = slotKey(group);
    select.dataset.focusKey = focusKey("choose-member", key);
    select.setAttribute("aria-label", l("SIDEBARLAYOUT.Editor.ChooseMember"));
    select.append(element(doc, "option", "", l("SIDEBARLAYOUT.Editor.ChooseMember")));
    select.firstChild.value = "";
    for (const tab of tabKeys) {
      const option = element(doc, "option", "", entries.get(tab).label);
      option.value = tab;
      select.append(option);
    }
    const button = control(doc, focusKey("add-member", key), l("SIDEBARLAYOUT.Editor.AddMember"), () => {
      session.selected.delete(select.value);
      this.#change(addToGroup(session.draft, group.id, select.value), select.dataset.focusKey, focusKey("group-label", key));
    }, {disabled: true});
    select.addEventListener("change", () => { button.disabled = !select.value; });
    row.append(select, button);
    return row;
  }

  #library(doc, draft, entries) {
    const aside = element(doc, "aside", "sl-library");
    const placed = new Set(draft.slots.filter(slot => slot.kind === "entry").map(slot => slot.key));
    const hidden = draft.hidden.filter(key => entries.has(key));
    const addable = [...entries.keys()].filter(key => key.startsWith("action:") && !placed.has(key));
    const sections = [
      ["SIDEBARLAYOUT.Editor.Hidden", hidden, "show", "SIDEBARLAYOUT.Editor.Show", key => {
        this.#change(placeUnplacedTabs(showTab(this.#session.draft, key), sidebarController.available.tabs),
          focusKey("hide", key));
      }],
      ["SIDEBARLAYOUT.Editor.Addable", addable, "add-action", "SIDEBARLAYOUT.Editor.Add", key => {
        this.#change(addAction(this.#session.draft, key), focusKey("remove-action", key));
      }]
    ];
    for (const [title, keys, name, label, action] of sections) {
      const section = element(doc, "section");
      section.append(element(doc, "h2", "", l(title)));
      if (keys.length) {
        const list = element(doc, "ul", "sl-catalog");
        for (const key of keys) {
          const descriptor = entries.get(key);
          const row = element(doc, "li", "sl-row");
          row.append(glyph(doc, descriptor.icon), element(doc, "span", "sl-name", descriptor.label),
            control(doc, focusKey(name, key), l(label), () => action(key))
          );
          list.append(row);
        }
        section.append(list);
      } else section.append(element(doc, "p", "sl-empty", l("SIDEBARLAYOUT.Editor.Empty")));
      aside.append(section);
    }
    return aside;
  }

  #footer(doc) {
    const footer = element(doc, "footer", "sl-footer");
    const status = element(doc, "div", "sl-status");
    status.setAttribute("role", "status");
    const buttons = element(doc, "div", "sl-footer-actions");
    buttons.append(
      control(doc, "save-user", l("SIDEBARLAYOUT.Editor.SaveUser"), () => this.#save(SETTINGS.LAYOUT, "save-user")),
      control(doc, "follow-world", l("SIDEBARLAYOUT.Editor.FollowWorld"), () => this.#save(SETTINGS.LAYOUT, "follow-world"))
    );
    if (game.user.isGM) {
      buttons.append(control(doc, "save-world", l("SIDEBARLAYOUT.Editor.SaveWorld"), () => this.#save(SETTINGS.DEFAULT_LAYOUT, "save-world")));
    }
    buttons.append(control(doc, "cancel", l("SIDEBARLAYOUT.Editor.Cancel"), () => this.close()));
    footer.append(status, buttons);
    return footer;
  }

  #updateStatus(shell) {
    const {draft, saved} = this.#session;
    const source = l(SOURCE_LABEL[sidebarController.effective.source]);
    const state = l(sameDraft(draft, saved) ? "SIDEBARLAYOUT.Editor.Saved" : "SIDEBARLAYOUT.Editor.Unsaved");
    shell.querySelector(".sl-status").textContent = game.i18n.format("SIDEBARLAYOUT.Editor.Status", {source, state});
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

  #attachEvents(shell) {
    shell.addEventListener("keydown", event => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        void this.close();
      }
    });
    shell.addEventListener("dragstart", event => {
      const row = event.target.closest?.(DRAG_ROW);
      if (!row || event.target.closest("button, input, select")) return;
      this.#drag = this.#rowRef(row);
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", this.#drag.key);
      }
    });
    shell.addEventListener("dragend", () => { this.#drag = undefined; });
    shell.addEventListener("dragover", event => {
      if (this.#drag && event.target.closest?.(DRAG_ROW)) {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      }
    });
    shell.addEventListener("drop", event => {
      const row = event.target.closest?.(DRAG_ROW);
      const source = this.#drag;
      this.#drag = undefined;
      if (!source || !row) return;
      event.preventDefault();
      const target = this.#rowRef(row);
      if (source.key === target.key) return;
      this.#drop(source, target);
    });
  }

  #rowRef(row) {
    return {key: row.dataset.memberKey ?? row.dataset.slotKey, groupId: row.dataset.groupId};
  }

  #drop(source, target) {
    const session = this.#session;
    const draft = session.draft;
    const index = (layout, key) => layout.slots.findIndex(slot => slotKey(slot) === key);
    const sourceTab = source.key.startsWith("tab:");
    let next;
    if (target.groupId) {
      next = source.groupId === target.groupId ? draft : addToGroup(draft, target.groupId, source.key);
      if (!next.error) {
        const group = next.slots.find(slot => slot.id === target.groupId);
        next = moveMemberTo(next, group.id, group.members.indexOf(source.key), group.members.indexOf(target.key));
      }
    } else {
      const targetSlot = draft.slots[index(draft, target.key)];
      if (targetSlot.kind === "group" && !source.key.startsWith("group:")) {
        next = addToGroup(draft, targetSlot.id, source.key);
      } else {
        const fromGroup = sourceTab && source.groupId ? removeFromGroup(draft, source.groupId, source.key) : draft;
        next = moveSlotTo(fromGroup, index(fromGroup, source.key), index(fromGroup, target.key));
      }
    }
    if (!next.error && next !== draft) session.selected.delete(source.key);
    this.#change(next, focusKey("move-up", source.key), focusKey("move-down", source.key));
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
