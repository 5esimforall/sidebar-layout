// @ts-check
import {HOOKS, MODULE_ID, SETTINGS} from "./constants.mjs";
import {LayoutEditor, openEditor, syncEditorSource} from "./editor.mjs";
import {sidebarController} from "./sidebar.mjs";

Hooks.once("init", () => {
  const onChange = () => {
    sidebarController.updateLayout();
    syncEditorSource();
  };
  if (typeof game !== "undefined") {
    game.settings?.register(MODULE_ID, SETTINGS.LAYOUT, {
      name: "SIDEBARLAYOUT.Settings.Layout.Name",
      scope: "user", config: false, type: Object, default: {}, onChange
    });
    game.settings?.register(MODULE_ID, SETTINGS.DEFAULT_LAYOUT, {
      name: "SIDEBARLAYOUT.Settings.DefaultLayout.Name",
      scope: "world", config: false, type: Object, default: {}, onChange
    });
    game.settings?.register(MODULE_ID, SETTINGS.LAST_USED, {
      name: "SIDEBARLAYOUT.Settings.LastUsed.Name",
      scope: "client", config: false, type: Object, default: {}
    });
    game.settings?.registerMenu(MODULE_ID, "editor", {
      name: "SIDEBARLAYOUT.Settings.Editor.Name",
      label: "SIDEBARLAYOUT.Settings.Editor.Label",
      hint: "SIDEBARLAYOUT.Settings.Editor.Hint",
      icon: "fa-solid fa-table-columns",
      type: LayoutEditor,
      restricted: false
    });
    game.keybindings?.register(MODULE_ID, "openEditor", {
      name: "SIDEBARLAYOUT.Keybinding.Open.Name",
      hint: "SIDEBARLAYOUT.Keybinding.Open.Hint",
      editable: [],
      onDown: () => {
        void openEditor();
        return true;
      }
    });

    const mod = game.modules?.get(MODULE_ID);
    if (mod && mod.active !== false) {
      mod.api = {
        openEditor,
        refresh: () => sidebarController.refresh(),
        registerAction: config => sidebarController.registerAction(config),
        unregisterAction: id => sidebarController.unregisterAction(id)
      };
    }
  }
});

Hooks.on(HOOKS.RENDER_SIDEBAR, sidebar => sidebarController.onRenderSidebar(sidebar));
Hooks.on(HOOKS.CHANGE_SIDEBAR_TAB, () => sidebarController.onTabChange());
Hooks.on(HOOKS.RENDER_SETTINGS, settings => sidebarController.onRenderSettings(settings));
