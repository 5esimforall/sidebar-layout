/**
 * Minimal Foundry configuration augmentations for Sidebar Layout.
 * Core Foundry globals and types are provided by `fvtt-types`.
 */

import type { ExplicitLayout, ResolvedLayout } from "./layout.d.ts";

export interface ExternalActionConfig {
  id: string;
  label: string;
  icon?: string | undefined;
  onClick: () => void;
  visible?: (() => boolean) | undefined;
}

export interface SidebarLayoutApi {
  openEditor: () => Promise<foundry.applications.api.ApplicationV2.Any>;
  refresh: () => ResolvedLayout | undefined;
  registerAction: (config: ExternalActionConfig) => boolean;
  unregisterAction: (id: string) => boolean;
}

declare module "fvtt-types/configuration" {
  interface ModuleConfig {
    "sidebar-layout": {
      api?: SidebarLayoutApi;
    };
  }

  interface SettingConfig {
    "sidebar-layout.layout": ExplicitLayout | Record<string, unknown>;
    "sidebar-layout.defaultLayout": ExplicitLayout | Record<string, unknown>;
    "sidebar-layout.lastUsed": Record<string, string>;
  }

  namespace Hooks {
    interface HookConfig {
      sidebarLayoutApplied: (resolved: ResolvedLayout) => void;
    }
  }
}
