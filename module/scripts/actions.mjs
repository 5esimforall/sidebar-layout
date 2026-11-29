// @ts-check
/** @typedef {import('../../types/foundry.d.ts').ExternalActionConfig} ExternalActionConfig */
/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   icon: string,
 *   onClick: () => void,
 *   visible?: () => boolean
 * }} RegisteredExternalAction
 */
/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   icon: string,
 *   invoke: () => void
 * }} ActionEntry
 */
import {MODULE_ID} from "./constants.mjs";
import {normalizeIcon} from "./layout.mjs";

const OPEN_APP = 'button[data-action="openApp"][data-app]';
const APP_ID = /^[A-Za-z0-9_.-]+$/;
const EXTERNAL_ID = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/** @returns {Iterable<HTMLButtonElement>} */
function settingsButtons() {
  if (typeof ui === "undefined") return [];
  const elements = ui.settings?.element?.querySelectorAll(OPEN_APP);
  return elements ? /** @type {NodeListOf<HTMLButtonElement>} */ (elements) : [];
}

export class ActionCatalog {
  /** @type {Map<string, RegisteredExternalAction>} */
  #external = new Map();

  /**
   * @param {ExternalActionConfig} config
   * @returns {boolean}
   */
  register(config) {
    if (!config || typeof config !== "object") return false;
    const {id, label, icon, onClick, visible} = config;
    if (typeof id !== "string" || !EXTERNAL_ID.test(id) || id.startsWith("core.") || this.#external.has(id)) return false;
    if (typeof label !== "string" || !label.trim() || typeof onClick !== "function") return false;
    if (visible !== undefined && typeof visible !== "function") return false;
    this.#external.set(id, {id, label: label.trim(), icon: normalizeIcon(icon), onClick, visible});
    return true;
  }

  /**
   * @param {string} id
   * @returns {boolean}
   */
  unregister(id) {
    return this.#external.delete(id);
  }

  /** @returns {Map<string, ActionEntry>} */
  list() {
    /** @type {Map<string, ActionEntry>} */
    const actions = new Map();
    for (const button of settingsButtons()) {
      const app = button.dataset.app;
      if (!app || !APP_ID.test(app)) continue;
      const id = `core.${app}`;
      if (actions.has(id)) continue;
      const label = (button.textContent ?? "").trim();
      const icon = button.querySelector("i")?.className ?? "";
      actions.set(id, {
        id, label, icon,
        invoke() {
          const current = Array.from(settingsButtons()).find(candidate => candidate.dataset.app === app);
          if (current) current.click();
          else if (typeof ui !== "undefined") {
            const message = typeof game !== "undefined" ? game.i18n?.format("SIDEBARLAYOUT.Action.Missing", {label}) : undefined;
            ui.notifications?.warn(message ?? label);
          }
        }
      });
    }

    for (const {id, label, icon, onClick, visible} of this.#external.values()) {
      try {
        if (!visible || visible()) actions.set(id, {id, label, icon, invoke: onClick});
      } catch (error) {
        console.warn(`${MODULE_ID} | Action visibility failed: ${id}`, error);
      }
    }
    return actions;
  }
}
