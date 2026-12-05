import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { useParams } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon, FolderIcon, FolderPlusIcon, FolderXIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useState, type PointerEventHandler, type ReactNode } from "react";
import { openCommandPalette } from "../web/src/commandPaletteBus";
import {
  filterCommandPaletteGroups,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "../web/src/components/CommandPalette.logic";
import { CommandPaletteContent } from "../web/src/components/CommandPaletteContent";
import { CommandPaletteResults } from "../web/src/components/CommandPaletteResults";
import { useSortedProjectGroups } from "../web/src/components/CommandPaletteLookups";
import { ProjectFavicon } from "../web/src/components/ProjectFavicon";
import { Spinner } from "../web/src/components/ui/spinner";
import { CommandDialog, CommandDialogPopup } from "../web/src/components/ui/command";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";
import { type DraftId, useComposerDraftStore } from "../web/src/composerDraftStore";
import { useScratchProject } from "../web/src/hooks/useScratchProject";
import { cn } from "../web/src/lib/utils";
import { useProjects } from "../web/src/state/entities";
import { useEnvironments } from "../web/src/state/environments";
import { primaryServerKeybindingsAtom } from "../web/src/state/server";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { buildSidebarProjectPickerEntries } from "../web/src/sidebarProjectGrouping";
import { effectiveChoice } from "./projectGuessController.ts";
import {
  chooseProjectForDraft,
  updateProjectGuess,
  useProjectGuessState,
} from "./projectGuessStore.ts";

const NO_PROJECT_VALUE = "send-target:none";
const NEW_PROJECT_VALUE = "send-target:new";

const pillClassName =
  "inline-flex h-9 min-w-0 items-center overflow-hidden rounded-full bg-message-action font-medium text-base text-message-action-foreground shadow-xs shadow-message-action/24 sm:h-8 sm:text-sm";
const segmentClassName =
  "inline-flex h-full min-w-0 cursor-pointer items-center justify-center gap-1.5 outline-none transition-colors enabled:hover:bg-message-action-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64 [&_svg]:pointer-events-none";

/**
 * A split Send control for a projectless draft. The project picker shows the current destination
 * and can grow to the left of the fixed-width Send button.
 */
export function SlubSendTarget(props: {
  /** The unchanged Send button, shown for every draft that has a project. */
  readonly fallback: ReactNode;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onSend: (event: Parameters<PointerEventHandler<HTMLButtonElement>>[0]) => void;
  readonly pointerFocusProps:
    | { readonly onPointerDown?: PointerEventHandler<HTMLElement> }
    | undefined;
  readonly sendTooltip: string;
}) {
  const params = useParams({ strict: false }) as { readonly draftId?: string };
  const draftId = (params.draftId ?? null) as DraftId | null;
  const session = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const projects = useProjects();
  const { scratchWorkspaceRootFor } = useScratchProject();
  const draftProject =
    session === null
      ? null
      : (projects.find(
          (project) =>
            project.environmentId === session.environmentId && project.id === session.projectId,
        ) ?? null);
  const projectless =
    draftProject !== null &&
    isScratchProject(draftProject, scratchWorkspaceRootFor(draftProject.environmentId));
  if (!projectless || draftId === null || session === null) return props.fallback;
  return (
    <ProjectlessSendTarget
      {...props}
      draftId={draftId}
      environmentId={session.environmentId}
      projects={projects}
    />
  );
}

function ProjectlessSendTarget(
  props: Parameters<typeof SlubSendTarget>[0] & {
    readonly draftId: DraftId;
    readonly environmentId: string;
    readonly projects: ReturnType<typeof useProjects>;
  },
) {
  const gt = useGT();
  const { draftId, environmentId, projects } = props;
  const state = useProjectGuessState(draftId);
  const [menuOpen, setMenuOpen] = useState(false);

  // Two strings, so typing re-renders only this button; the controller decides when to ask.
  const text = useComposerDraftStore((store) => store.getComposerDraft(draftId)?.prompt ?? "");
  const attachments = useComposerDraftStore((store) => {
    const draft = store.getComposerDraft(draftId);
    return draft === null
      ? ""
      : [...draft.images.map((image) => image.id), ...draft.files.map((file) => file.id)].join(",");
  });
  const hasImages = useComposerDraftStore(
    (store) => (store.getComposerDraft(draftId)?.images.length ?? 0) > 0,
  );
  useEffect(() => {
    updateProjectGuess(draftId, { text, attachments, hasImages });
  }, [draftId, text, attachments, hasImages]);

  const choice = effectiveChoice(state, environmentId);
  const chosen =
    choice.kind === "project"
      ? (projects.find(
          (project) =>
            project.environmentId === choice.project.environmentId &&
            project.id === choice.project.projectId,
        ) ?? null)
      : null;
  const name = chosen === null ? null : chosen.title;
  const label = name === null ? gt("Send") : gt("Send to {name}", { name });
  const loading = state.pending && state.manual === null;

  return (
    <>
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex min-w-0" />}>
          <span className={pillClassName} data-slub-send-target={name ?? "none"}>
            <button
              type="button"
              className={cn(
                segmentClassName,
                "border-e border-message-action-foreground/20 px-2.5",
              )}
              {...props.pointerFocusProps}
              onClick={() => setMenuOpen(true)}
              aria-label={gt("Choose a project to send to")}
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
            >
              {chosen !== null ? (
                <ProjectFavicon project={chosen} className="size-4 shrink-0" />
              ) : (
                <FolderIcon className="size-4 shrink-0" aria-hidden="true" />
              )}
              {name !== null ? (
                <span className="max-w-40 truncate @max-[480px]/composer-surface:hidden">
                  {name}
                </span>
              ) : null}
              {loading ? (
                <span
                  data-slub-guess-loading="true"
                  className="size-1.5 shrink-0 animate-pulse rounded-full bg-current opacity-70"
                  aria-label={gt("Guessing the project…")}
                />
              ) : (
                <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden="true" />
              )}
            </button>
            <button
              type="submit"
              className={cn(segmentClassName, "w-12 shrink-0 sm:w-11")}
              {...props.pointerFocusProps}
              onClick={props.onSend}
              disabled={props.disabled}
              aria-label={label}
              aria-busy={props.busy || undefined}
            >
              {props.busy ? (
                <Spinner size="sm" aria-hidden="true" />
              ) : (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                  <path
                    d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
          </span>
        </TooltipTrigger>
        <TooltipPopup>
          {name === null
            ? props.sendTooltip
            : gt("{send} in {name}", { send: props.sendTooltip, name })}
        </TooltipPopup>
      </Tooltip>
      <CommandDialog open={menuOpen} onOpenChange={setMenuOpen}>
        {menuOpen ? (
          <SendTargetPicker
            draftId={draftId}
            onPick={(choice) => chooseProjectForDraft(draftId, choice)}
            environmentId={environmentId}
            chosenProjectId={chosen?.id ?? null}
            onClose={() => setMenuOpen(false)}
          />
        ) : null}
      </CommandDialog>
    </>
  );
}

export function SendTargetPicker(props: {
  readonly draftId?: DraftId;
  readonly onPick: (choice: NonNullable<Parameters<typeof chooseProjectForDraft>[1]>) => void;
  readonly leadingItems?: CommandPaletteActionItem[];
  readonly onNewProject?: () => void;
  readonly environmentId: string;
  readonly chosenProjectId: string | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { scratchWorkspaceRootFor } = useScratchProject();
  const keybindings = appAtomRegistry.get(primaryServerKeybindingsAtom);
  const [query, setQuery] = useState("");
  const [highlightedItemValue, setHighlightedItemValue] = useState<string | null>(null);
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  // The sidebar's order, so recent projects come first.
  const groups = useSortedProjectGroups(environmentLabelById);
  const entries = buildSidebarProjectPickerEntries({
    groups: pickableProjectGroups(groups),
    preferredProjectRef: null,
  }).filter(
    ({ targetProject }) =>
      targetProject.environmentId === props.environmentId &&
      !isScratchProject(targetProject, scratchWorkspaceRootFor(targetProject.environmentId)),
  );

  const pick = (choice: NonNullable<Parameters<typeof chooseProjectForDraft>[1]>) => {
    props.onPick(choice);
    props.onClose();
  };
  const items: CommandPaletteActionItem[] = [
    ...(props.leadingItems ?? [
      {
        kind: "action",
        value: NO_PROJECT_VALUE,
        searchTerms: ["no project", "none", "scratch", "without a project"],
        title: gt("No project"),
        description: gt("Send from a scratch folder"),
        icon:
          props.chosenProjectId === null ? (
            <CheckIcon className={ITEM_ICON_CLASS} />
          ) : (
            <FolderXIcon className={ITEM_ICON_CLASS} />
          ),
        run: async () => pick({ kind: "none" }),
      } satisfies CommandPaletteActionItem,
    ]),
    ...entries.map(({ group, targetProject }) => ({
      kind: "action" as const,
      value: `send-target:${targetProject.id}`,
      searchTerms: [group.displayName, targetProject.title, targetProject.workspaceRoot],
      title: group.displayName,
      description: targetProject.workspaceRoot,
      icon:
        props.chosenProjectId === targetProject.id ? (
          <CheckIcon className={ITEM_ICON_CLASS} />
        ) : (
          <ProjectFavicon project={targetProject} className={ITEM_ICON_CLASS} />
        ),
      run: async () =>
        pick({
          kind: "project",
          project: { environmentId: targetProject.environmentId, projectId: targetProject.id },
        }),
    })),
    {
      kind: "action",
      value: NEW_PROJECT_VALUE,
      searchTerms: ["new project", "add project", "create project"],
      title: gt("New project…"),
      description: gt("Add a project, then send there"),
      icon: <FolderPlusIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        props.onClose();
        if (props.onNewProject) {
          props.onNewProject();
          return;
        }
        // The existing add-project flow moves this draft into the project it adds.
        openCommandPalette({
          open: "add-project",
          ...(props.draftId ? { draftId: props.draftId } : {}),
        });
      },
    },
  ];
  const filtered = filterCommandPaletteGroups({
    activeGroups: [{ value: "send-target-projects", label: gt("Send to"), items }],
    query,
    isInSubmenu: true,
    projectSearchItems: [],
    threadSearchItems: [],
  });
  const label = gt("Choose where to send this message");
  return (
    <CommandDialogPopup
      aria-label={label}
      className="overflow-hidden"
      onBackdropPointerDown={props.onClose}
    >
      <CommandPaletteContent
        aria-label={label}
        autoHighlight="always"
        escapeLabel={gt("Close")}
        footerActionLabel={gt("Choose")}
        inputProps={{ placeholder: gt("Send to project…") }}
        mode="none"
        onItemHighlighted={(value) => {
          setHighlightedItemValue(typeof value === "string" ? value : null);
        }}
        onValueChange={(value) => {
          setHighlightedItemValue(null);
          setQuery(value);
        }}
        panelSize="tall-list"
        testId="slub-send-target-picker"
        value={query}
      >
        <CommandPaletteResults
          groups={filtered}
          highlightedItemValue={highlightedItemValue}
          isActionsOnly={false}
          keybindings={keybindings}
          onExecuteItem={(item) => {
            if (item.kind !== "action" || item.disabled) return;
            void item.run();
          }}
          emptyStateMessage={gt("No matching projects.")}
        />
      </CommandPaletteContent>
    </CommandDialogPopup>
  );
}
