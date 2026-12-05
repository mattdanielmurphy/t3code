// Which icons the window's top-right toolbar shows. Pure: shared by the web client and tests.

export type ToolbarItemId = "feedback" | "threadDetails" | "terminal" | "rightPanel";

export interface ToolbarItem {
  readonly id: ToolbarItemId;
  readonly label: string;
  readonly defaultVisible: boolean;
}

/** In toolbar order, left to right. */
export const TOOLBAR_ITEMS: readonly ToolbarItem[] = [
  { id: "feedback", label: "Feedback", defaultVisible: true },
  // Its panel holds the branch and git controls, which most threads never need at a glance.
  { id: "threadDetails", label: "Thread details (branch, git)", defaultVisible: false },
  { id: "terminal", label: "Terminal", defaultVisible: true },
  { id: "rightPanel", label: "Right panel (files, diff, browser)", defaultVisible: true },
];

export type ToolbarVisibility = Readonly<Record<ToolbarItemId, boolean>>;

/** The client setting; sparse, so a new item shows its default and unknown ids survive. */
export const TOOLBAR_SETTING_KEY = "slubToolbarItems";

export type ToolbarSettings = { readonly slubToolbarItems?: Readonly<Record<string, boolean>> };

export function resolveToolbarVisibility(settings: ToolbarSettings): ToolbarVisibility {
  const overrides = settings.slubToolbarItems ?? {};
  return Object.fromEntries(
    TOOLBAR_ITEMS.map((item) => [item.id, overrides[item.id] ?? item.defaultVisible]),
  ) as ToolbarVisibility;
}

/** The next stored value after showing or hiding one item; a default choice is not stored. */
export function setToolbarItem(
  settings: ToolbarSettings,
  id: ToolbarItemId,
  visible: boolean,
): Record<string, boolean> {
  const { [id]: _previous, ...rest } = settings.slubToolbarItems ?? {};
  const item = TOOLBAR_ITEMS.find((candidate) => candidate.id === id);
  return item === undefined || item.defaultVisible === visible ? rest : { ...rest, [id]: visible };
}

export function isDefaultToolbar(visibility: ToolbarVisibility): boolean {
  return TOOLBAR_ITEMS.every((item) => visibility[item.id] === item.defaultVisible);
}
