import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { FolderIcon, LoaderCircleIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useState } from "react";
import {
  filterCommandPaletteGroups,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "../web/src/components/CommandPalette.logic";
import { CommandPaletteContent } from "../web/src/components/CommandPaletteContent";
import { CommandPaletteResults } from "../web/src/components/CommandPaletteResults";
import { CommandDialog, CommandDialogPopup } from "../web/src/components/ui/command";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { showThreadUndoNotice } from "../web/src/hooks/showThreadUndoNotice";
import { useScratchProject } from "../web/src/hooks/useScratchProject";
import { formatEnvironmentQueryError } from "../web/src/state/query";
import { useProjects } from "../web/src/state/entities";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../web/src/state/server";
import { projectDisplayName } from "./projectDisplayName.ts";
import {
  closeMoveThreadDialog,
  moveThread,
  undoThreadMove,
  useMoveThreadTarget,
  type MoveThreadTarget,
} from "./threadMoveStore.ts";

type Gt = ReturnType<typeof useGT>;

/** Moves a thread after its picker row is chosen; the row shows progress until the server answers. */
async function runMove(gt: Gt, target: MoveThreadTarget, projectId: string, projectTitle: string) {
  const result = await moveThread(target.threadRef, projectId);
  if (result._tag !== "Success") {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt("Could not move the thread"),
        description:
          result._tag === "Failure"
            ? formatEnvironmentQueryError(result.cause)
            : gt("An error occurred."),
      }),
    );
    return false;
  }
  showThreadUndoNotice({
    action: "Moved",
    detail: projectTitle,
    claim: ThreadUndo.begin("move", scopedThreadKey(target.threadRef)),
    failureTitle: gt("Could not move the thread back"),
    undo: () => undoThreadMove(target.threadRef),
  } as unknown as Parameters<typeof showThreadUndoNotice>[0]);
  return true;
}

/** "Move to project…": a fuzzy project picker for the thread the sidebar menu opened it for. */
export function MoveThreadDialog() {
  const target = useMoveThreadTarget();
  return (
    <CommandDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) closeMoveThreadDialog();
      }}
    >
      {target ? <MoveThreadPicker key={scopedThreadKey(target.threadRef)} target={target} /> : null}
    </CommandDialog>
  );
}

function MoveThreadPicker({ target }: { readonly target: MoveThreadTarget }) {
  const gt = useGT();
  const projects = useProjects();
  const { scratchWorkspaceRootFor } = useScratchProject();
  // Read once per open; shortcuts do not change while the picker is up.
  const keybindings = appAtomRegistry.get(primaryServerKeybindingsAtom);
  const [query, setQuery] = useState("");
  const [highlightedItemValue, setHighlightedItemValue] = useState<string | null>(null);
  const [pendingValue, setPendingValue] = useState<string | null>(null);
  const environmentId = target.threadRef.environmentId;
  const scratchRoot = scratchWorkspaceRootFor(environmentId);

  const items: CommandPaletteActionItem[] = projects
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        project.id !== target.projectId &&
        project.archivedAt == null &&
        !isScratchProject(project, scratchRoot),
    )
    .map((project) => {
      const title = projectDisplayName(project.title);
      const value = `move-thread:${project.id}`;
      const pending = pendingValue === value;
      return {
        kind: "action" as const,
        value,
        searchTerms: [title, project.title, project.workspaceRoot],
        title,
        description: pending ? gt("Moving…") : project.workspaceRoot,
        icon: pending ? (
          <LoaderCircleIcon className={`${ITEM_ICON_CLASS} animate-spin`} />
        ) : (
          <FolderIcon className={ITEM_ICON_CLASS} />
        ),
        ...(pendingValue !== null && !pending ? { disabled: true } : {}),
        run: async () => {
          if (pendingValue !== null) return;
          setPendingValue(value);
          const moved = await runMove(gt, target, project.id, title);
          if (moved) closeMoveThreadDialog();
          else setPendingValue(null);
        },
      };
    });
  const groups = filterCommandPaletteGroups({
    activeGroups: [{ value: "move-thread-projects", label: gt("Projects"), items }],
    query,
    isInSubmenu: true,
    projectSearchItems: [],
    threadSearchItems: [],
  });
  const label = gt("Move “{title}” to a project", { title: target.threadTitle });

  return (
    <CommandDialogPopup
      aria-label={label}
      className="overflow-hidden"
      onBackdropPointerDown={closeMoveThreadDialog}
    >
      <CommandPaletteContent
        aria-label={label}
        autoHighlight="always"
        escapeLabel={gt("Close")}
        footerActionLabel={gt("Move here")}
        inputProps={{ placeholder: gt("Move thread to project…") }}
        mode="none"
        onItemHighlighted={(value) => {
          setHighlightedItemValue(typeof value === "string" ? value : null);
        }}
        onValueChange={(value) => {
          setHighlightedItemValue(null);
          setQuery(value);
        }}
        panelSize="tall-list"
        testId="slub-move-thread-picker"
        value={query}
      >
        <CommandPaletteResults
          groups={groups}
          highlightedItemValue={highlightedItemValue}
          isActionsOnly={false}
          keybindings={keybindings}
          onExecuteItem={(item) => {
            if (item.kind !== "action" || item.disabled) return;
            void item.run();
          }}
          emptyStateMessage={
            query.trim() ? gt("No matching projects.") : gt("There is no other project to move to.")
          }
        />
      </CommandPaletteContent>
    </CommandDialogPopup>
  );
}
