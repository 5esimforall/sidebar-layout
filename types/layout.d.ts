export type TabKey = `tab:${string}`;
export type ActionKey = `action:${string}`;
export type EntryKey = TabKey | ActionKey;

export interface EntrySlot {
  kind: "entry";
  key: EntryKey;
}

export interface GroupSlot {
  kind: "group";
  id: string;
  label: string;
  icon: string;
  members: TabKey[];
}

export type LayoutSlot = EntrySlot | GroupSlot;

export interface ExplicitLayout {
  version: 1;
  slots: LayoutSlot[];
  hidden: TabKey[];
}

export type LayoutSource = "user" | "world" | "native";

export interface LayoutSelection {
  layout: ExplicitLayout | null;
  source: LayoutSource;
}

export interface AvailableTab {
  id: string;
  label: string;
  icon: string;
}

export interface AvailableAction {
  id: string;
  label?: string;
  icon?: string;
}

export interface AvailableSidebar {
  tabs: AvailableTab[];
  actions: AvailableAction[];
}

export interface ResolvedEntrySlot {
  kind: "tab" | "action";
  id: string;
}

export interface ResolvedGroupSlot {
  kind: "group";
  id: string;
  label: string;
  icon: string;
  members: string[];
}

export type ResolvedSlot = ResolvedEntrySlot | ResolvedGroupSlot;

export interface ResolvedLayout {
  slots: ResolvedSlot[];
  hidden: string[];
}

export interface LayoutErrorResult {
  draft: ExplicitLayout;
  error: "settingsRequired" | "groupTabsOnly";
}
