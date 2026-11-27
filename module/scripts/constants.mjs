// @ts-check
export const MODULE_ID = "sidebar-layout";

export const SETTINGS = Object.freeze({
  LAYOUT: "layout",
  DEFAULT_LAYOUT: "defaultLayout",
  LAST_USED: "lastUsed"
});

export const HOOKS = Object.freeze({
  RENDER_SIDEBAR: "renderSidebar",
  CHANGE_SIDEBAR_TAB: "changeSidebarTab",
  RENDER_SETTINGS: "renderSettings",
  LAYOUT_APPLIED: "sidebarLayoutApplied"
});

export const SETTINGS_TAB_KEY = /** @type {const} */ ("tab:settings");
