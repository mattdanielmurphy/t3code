import { Node } from "@tiptap/core";
import { splitBlock } from "@tiptap/pm/commands";
import { Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  ReactRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, CopyPlusIcon, CornerUpRightIcon, FolderInputIcon } from "lucide-react";
import { use, useId, useState, type CSSProperties } from "react";
import { openCommandPalette } from "../web/src/commandPaletteBus";
import { collapseShownMarkdownSource } from "../web/src/composer-markdown-source";
import { inlineMarkdownUnitMarks } from "../web/src/composer-rich-text";
import { splitOrLiftListItem } from "../web/src/composer-rich-text-doc";
import { CommandDialog } from "../web/src/components/ui/command";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../web/src/components/ui/menu";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { Spinner } from "../web/src/components/ui/spinner";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { rememberParagraphRecipient } from "./useProjectTagSend";
import { SendTargetPicker } from "./SlubSendTarget";
import { ProjectFavicon } from "../web/src/components/ProjectFavicon";
import { useNewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import { useTheme } from "../web/src/hooks/useTheme";
import { readProjects, readThreadShells, useProjects } from "../web/src/state/entities";
import { randomUUID } from "../web/src/lib/utils";
import { openTagBlockInNewThread, TagBlockSourceContext } from "./tagBlockThread";
import {
  projectTagQuery,
  projectTagSource,
  searchMultiwordTagProjects,
  searchTagProjects,
  type ProjectTag,
} from "./projectTags";
import { useProjectThreadColors, useThreadIconUrl } from "./threadStyle";
import "./projectTagBlock.css";

const NODE = "composer-project-tag";

const openProjectPicker = openCommandPalette as (detail: {
  readonly open: "add-project";
  readonly onProjectPicked: (project: ScopedProjectRef) => Promise<void>;
}) => void;

function ProjectTagChip({ node, extension, editor, getPos }: NodeViewProps) {
  const gt = useGT();
  const [picking, setPicking] = useState(false);
  const [opening, setOpening] = useState(false);
  const moveLabelId = useId();
  const moveHintId = useId();
  const source = use(TagBlockSourceContext);
  const newThread = useNewThreadHandler();
  const projects = useProjects();
  const project = projects.find(
    (entry) =>
      entry.id === node.attrs.projectId && entry.environmentId === extension.options.environmentId,
  );
  const panelProject = node.attrs.shareThreadId ? null : (project ?? null);
  const { resolvedTheme } = useTheme();
  const colors = useProjectThreadColors(
    panelProject,
    resolvedTheme,
    useThreadIconUrl(panelProject),
  );
  const panelColor = colors
    ? ({ "--slub-project-panel-color": colors.canvas } as CSSProperties)
    : undefined;
  if (node.attrs.continuation) {
    return (
      <NodeViewWrapper
        as="span"
        data-project-tag-continuation-marker=""
        style={panelColor}
        aria-hidden="true"
      />
    );
  }
  const name = String(node.attrs.name);
  const chipBase =
    "inline-flex max-w-full items-center rounded-md border border-border/80 bg-card text-left font-medium";
  const chipClassName = `${chipBase} gap-1.5 px-2 py-1 text-sm leading-5`;
  const label = (
    <>
      {project ? <ProjectFavicon project={project} className="size-4 shrink-0" /> : null}
      <span className="wrap-anywhere">#{name}</span>
    </>
  );
  if (node.attrs.shareThreadId) {
    const hint = gt("Also send this paragraph to {name} in {project}", {
      name,
      project: project?.title ?? "",
    });
    return (
      <NodeViewWrapper
        as="span"
        contentEditable={false}
        className="inline-flex max-w-full select-none align-baseline"
      >
        <SharedTooltipTrigger
          label={hint}
          render={
            <span
              className={`${chipBase} gap-1 px-1.5 py-0.5 text-xs leading-4`}
              data-share-thread=""
              aria-label={hint}
            />
          }
        >
          <CopyPlusIcon className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">
            #{name} · {project?.title}
          </span>
        </SharedTooltipTrigger>
      </NodeViewWrapper>
    );
  }
  if (node.attrs.opened) {
    return (
      <NodeViewWrapper
        as="span"
        data-project-tag-marker=""
        style={panelColor}
        className="inline-flex select-none align-top"
        contentEditable={false}
      >
        <SharedTooltipTrigger
          label={gt(
            "Already open in its own thread. When you send, this part is marked as sent to {name}. Delete the tag to send it as normal text.",
            { name },
          )}
          render={
            <span
              data-project-tag-chip=""
              data-project-tag-opened=""
              aria-label={gt("Open in its own thread: {name}", { name })}
              className={`${chipClassName} text-muted-foreground`}
            />
          }
        >
          {label}
          <CornerUpRightIcon className="size-3 shrink-0" aria-hidden="true" />
        </SharedTooltipTrigger>
      </NodeViewWrapper>
    );
  }
  const changeProject = (projectId: string, name: string) => {
    const pos = getPos();
    if (pos === undefined || !editor.isEditable) return;
    const current = editor.state.doc.nodeAt(pos);
    if (current?.type.name !== NODE || current.attrs.blockId !== node.attrs.blockId) return;
    const blockId = String(current.attrs.blockId);
    const tr = editor.state.tr;
    editor.state.doc.descendants((candidate, offset) => {
      if (candidate.type.name !== NODE || candidate.attrs.blockId !== blockId) return;
      const tag: ProjectTag = {
        blockId,
        projectId,
        name,
        ...(candidate.attrs.continuation ? { continuation: true } : {}),
      };
      tr.setNodeMarkup(offset, undefined, {
        ...candidate.attrs,
        ...tag,
        source: projectTagSource(tag),
      });
    });
    editor.view.dispatch(tr);
  };
  const pickProject = (ref: ScopedProjectRef) => {
    const picked = readProjects().find(
      (project) => project.id === ref.projectId && project.environmentId === ref.environmentId,
    );
    if (picked && picked.environmentId === extension.options.environmentId) {
      changeProject(picked.id, picked.title);
    }
  };
  const focusEditor = () =>
    requestAnimationFrame(() => {
      if (!editor.isDestroyed && editor.isEditable) editor.view.focus();
    });
  const openInNewThread = async (keepCopy: boolean) => {
    const pos = getPos();
    if (!source || opening || pos === undefined) return;
    const fail = (description: string) =>
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not open a new thread"),
          description,
        }),
      );
    if (!project || project.archivedAt != null) {
      fail(gt("This project is no longer available. Your message is unchanged."));
      return;
    }
    // Chips serialize in document order, so the count before this one finds its block in the text.
    let tokenIndex = 0;
    editor.state.doc.descendants((candidate, offset) => {
      if (candidate.type.name === NODE && offset < pos) tokenIndex++;
    });
    setOpening(true);
    try {
      const opened = await openTagBlockInNewThread({
        source,
        tokenIndex,
        blockId: String(node.attrs.blockId),
        project: scopeProjectRef(project.environmentId, project.id),
        keepCopy,
        newThread,
      }).catch(() => false);
      if (!opened) fail(gt("Your message is unchanged. Try again."));
    } finally {
      setOpening(false);
    }
  };
  return (
    <NodeViewWrapper
      as="span"
      data-project-tag-marker=""
      style={panelColor}
      className="inline-flex select-none align-top"
      contentEditable={false}
    >
      <Menu
        onOpenChange={(open, details) => {
          // A chosen item says where focus goes next: the new thread, or the project picker.
          if (!open && details.reason !== "item-press") focusEditor();
        }}
      >
        <SharedTooltipTrigger
          label={
            source
              ? gt("Click to open this part in a new thread, or to change the project")
              : gt("Click to change the project")
          }
          render={
            <MenuTrigger
              render={
                <button
                  type="button"
                  data-project-tag-chip=""
                  aria-label={gt("Project tag: {name}", { name })}
                  aria-busy={opening}
                  disabled={!editor.isEditable || opening}
                  className={`${chipClassName} text-foreground enabled:cursor-pointer enabled:hover:border-foreground/50`}
                  onMouseDown={(event) => event.preventDefault()}
                />
              }
            />
          }
        >
          {label}
          {opening ? <Spinner size="xs" className="shrink-0" aria-hidden="true" /> : null}
        </SharedTooltipTrigger>
        <MenuPopup align="start" width="content">
          {source ? (
            <>
              <MenuItem
                className="items-start"
                aria-labelledby={moveLabelId}
                aria-describedby={moveHintId}
                onClick={() => void openInNewThread(false)}
              >
                <ArrowUpRightIcon className="mt-0.5" />
                <span className="grid">
                  <span id={moveLabelId} className="font-medium">
                    {gt("Move to a new thread")}
                  </span>
                  <span id={moveHintId} className="text-muted-foreground text-xs">
                    {gt("Takes this part out of the message")}
                  </span>
                </span>
              </MenuItem>
              <MenuItem onClick={() => void openInNewThread(true)}>
                <CopyPlusIcon />
                {gt("Open in a new thread, keep a copy here")}
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <MenuItem onClick={() => setPicking(true)}>
            <FolderInputIcon />
            {gt("Change project")}
          </MenuItem>
        </MenuPopup>
      </Menu>
      {picking ? (
        <CommandDialog open onOpenChange={setPicking}>
          <SendTargetPicker
            environmentId={extension.options.environmentId}
            chosenProjectId={String(node.attrs.projectId)}
            leadingItems={[]}
            onPick={(choice) => {
              if (choice.kind === "project") pickProject(choice.project);
            }}
            onNewProject={() =>
              openProjectPicker({
                open: "add-project",
                onProjectPicked: async (ref) => pickProject(ref),
              })
            }
            onClose={() => {
              setPicking(false);
              focusEditor();
            }}
          />
        </CommandDialog>
      ) : null}
    </NodeViewWrapper>
  );
}

type TagProject = ReturnType<typeof readProjects>[number] & {
  recipient?: { id: string; title: string };
};
function ProjectTagMenu({
  projects,
  selected,
  choose,
}: {
  projects: ReadonlyArray<TagProject>;
  selected: number;
  choose: (project: TagProject) => void;
}) {
  const gt = useGT();
  return (
    <div
      role="listbox"
      aria-label={projects[0]?.recipient ? gt("Share this paragraph") : gt("Projects")}
      className="max-h-64 min-w-52 overflow-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
    >
      {projects.map((project, index) => (
        <div
          key={project.recipient?.id ?? project.id}
          role="option"
          aria-selected={index === selected}
          className={`flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm ${index === selected ? "bg-accent text-accent-foreground" : ""}`}
          onMouseDown={(event) => {
            event.preventDefault();
            choose(project);
          }}
        >
          <ProjectFavicon project={project} className="size-4" />
          {project.recipient ? (
            <span className="max-w-80 truncate">
              {gt("Also send to {name} in {project}", {
                name: project.recipient.title,
                project: project.title,
              })}
            </span>
          ) : (
            <span className="truncate">{project.title}</span>
          )}
        </div>
      ))}
    </div>
  );
}

function lineTag(view: EditorView) {
  const { $from } = view.state.selection;
  if ($from.parent.type.name !== "paragraph" && $from.parent.type.name !== "heading") return null;
  let offset = 0;
  for (let index = 0; index < $from.parent.childCount; index++) {
    const node = $from.parent.child(index);
    if (node.type.name === NODE && !node.attrs.shareThreadId)
      return {
        tag: {
          blockId: String(node.attrs.blockId),
          projectId: String(node.attrs.projectId),
          name: String(node.attrs.name),
          ...(node.attrs.opened ? { opened: true as const } : {}),
        },
        offset,
      };
    offset += node.nodeSize;
  }
  return null;
}

function activeProjectTagQuery(view: EditorView) {
  const { $from, empty } = view.state.selection;
  const { parent, parentOffset } = $from;
  if (
    !empty ||
    parent.type.name !== "paragraph" ||
    parent.content.content.some((child) => child.type.name === NODE)
  )
    return null;
  const before = parent.textBetween(0, parentOffset, "", "\ufffc");
  const query = projectTagQuery(before, true);
  if (!query) return null;
  const start = parentOffset - query.length;
  const code = view.state.schema.marks.code;
  if (code && parent.rangeHasMark(start, parentOffset, code)) return null;
  // The editor shows literal Markdown inside styled text while its caret is there.
  if (before.includes("`")) {
    const source = before + parent.textBetween(parentOffset, parent.content.size, "", "\ufffc");
    if (
      inlineMarkdownUnitMarks(source)[start]?.includes("code") ||
      inlineMarkdownUnitMarks(before + "`")[start]?.includes("code")
    )
      return null;
  }
  return query;
}

function continueProjectBlock(tr: Transaction, tag: ProjectTag) {
  const { $from } = tr.selection;
  if ($from.parent.firstChild?.type.name === NODE) return;
  const start = $from.start();
  const nextTag: ProjectTag = { ...tag, continuation: true };
  tr.insert(
    start,
    tr.doc.type.schema.nodes[NODE]!.create({
      ...nextTag,
      source: projectTagSource(nextTag),
    }),
  );
  tr.setSelection(TextSelection.create(tr.doc, start + 1));
}

export const ProjectTagExtension = Node.create<{
  environmentId: EnvironmentId | null;
  onEnter?: (event: KeyboardEvent, isListItem: boolean) => boolean;
}>({
  name: NODE,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addOptions: () => ({ environmentId: null }),
  addAttributes: () => ({
    blockId: { default: "" },
    projectId: { default: "" },
    name: { default: "" },
    source: { default: "" },
    continuation: { default: false },
    opened: { default: false },
    shareThreadId: { default: null },
  }),
  parseHTML: () => [{ tag: "span[data-project-tag]" }],
  renderHTML: ({ node }) => [
    "span",
    { "data-project-tag": "" },
    node.attrs.continuation ? "" : `#${String(node.attrs.name)}`,
  ],
  renderText: ({ node }) => String(node.attrs.source),
  addNodeView: () => ReactNodeViewRenderer(ProjectTagChip),
  addProseMirrorPlugins() {
    const editor = this.editor;
    const { environmentId, onEnter } = this.options;
    if (!environmentId) return [];
    let renderer: ReactRenderer | null = null;
    let projects: TagProject[] = [];
    let selected = 0;
    let dismissed = "";
    let activeQuery = "";
    const close = () => {
      renderer?.element.remove();
      renderer?.destroy();
      renderer = null;
      projects = [];
    };
    const choose = (view: EditorView, project: TagProject) => {
      const { $from } = view.state.selection;
      const query = activeProjectTagQuery(view);
      if (!query) return;
      const tag = {
        blockId: randomUUID(),
        projectId: project.id,
        name: project.recipient?.title ?? project.title,
        ...(project.recipient ? { shareThreadId: project.recipient.id } : {}),
      };
      if (project.recipient) rememberParagraphRecipient(environmentId, tag);
      const node = view.state.schema.nodes[NODE]!.create({ ...tag, source: projectTagSource(tag) });
      const start = project.recipient ? $from.pos - query.length : $from.start();
      // The editor pairs the opening parenthesis while the picker is open.
      const paired = project.recipient && $from.nodeAfter?.text?.startsWith(")");
      const tr = view.state.tr
        .delete($from.pos - query.length, $from.pos + (paired ? 1 : 0))
        .insert(start, node);
      tr.setSelection(
        TextSelection.create(tr.doc, Math.max(start + 1, $from.pos - query.length + 1)),
      );
      close();
      view.dispatch(tr);
      view.focus();
    };
    return [
      new Plugin({
        props: {
          decorations: (state) => {
            const tagged: Array<{
              line: number;
              pos: number;
              end: number;
              blockId: string;
              continuation: boolean;
            }> = [];
            let line = 0;
            state.doc.descendants((node, position) => {
              if (!node.isTextblock) return;
              line++;
              for (let index = 0; index < node.childCount; index++) {
                const child = node.child(index);
                if (child.type.name === NODE && !child.attrs.shareThreadId) {
                  tagged.push({
                    line,
                    pos: position,
                    end: position + node.nodeSize,
                    blockId: String(child.attrs.blockId),
                    continuation: Boolean(child.attrs.continuation),
                  });
                  return false;
                }
              }
              return false;
            });
            const decorations = tagged.map((entry, index) => {
              const previous = tagged[index - 1];
              const next = tagged[index + 1];
              const continuesPrevious =
                previous !== undefined &&
                previous.line + 1 === entry.line &&
                previous.blockId === entry.blockId &&
                entry.continuation;
              const continuesNext =
                next !== undefined &&
                entry.line + 1 === next.line &&
                entry.blockId === next.blockId &&
                next.continuation;
              return Decoration.node(entry.pos, entry.end, {
                "data-project-tag-block": "",
                ...(entry.continuation ? { "data-project-tag-continuation": "" } : {}),
                ...(!continuesPrevious ? { "data-project-tag-block-start": "" } : {}),
                ...(!continuesNext ? { "data-project-tag-block-end": "" } : {}),
              });
            });
            return DecorationSet.create(state.doc, decorations);
          },
          handleDOMEvents: {
            keydown: (view, event) => {
              if (event.isComposing || event.keyCode === 229) return false;
              if (event.metaKey || event.ctrlKey || event.altKey) return false;
              if (renderer && projects.length) {
                if (event.key === "Escape") {
                  dismissed = activeQuery;
                  close();
                  event.preventDefault();
                  return true;
                }
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  selected =
                    (selected + (event.key === "ArrowDown" ? 1 : -1) + projects.length) %
                    projects.length;
                  renderer.updateProps({ selected });
                  renderer.element
                    .querySelector('[aria-selected="true"]')
                    ?.scrollIntoView({ block: "nearest" });
                  event.preventDefault();
                  return true;
                }
                if (!event.shiftKey && (event.key === "Enter" || event.key === "Tab")) {
                  event.preventDefault();
                  event.stopPropagation();
                  choose(view, projects[selected]!);
                  return true;
                }
                if (event.shiftKey && event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  close();
                  return splitBlock(view.state, (tr) => view.dispatch(tr.scrollIntoView()));
                }
              }
              const tag = lineTag(view);
              if (!tag || event.key !== "Enter") return false;
              const { $from } = view.state.selection;
              const parentType = $from.node(-1).type.name;
              const isListItem = parentType === "listItem" || parentType === "taskItem";
              if (!event.shiftKey && onEnter?.(event, isListItem)) {
                event.preventDefault();
                event.stopPropagation();
                return true;
              }
              event.preventDefault();
              event.stopPropagation();
              if ($from.parent.textContent.trim() === "" && $from.parent.childCount === 1) {
                const from = $from.start() + tag.offset;
                if (isListItem || parentType === "blockquote") {
                  const chain = editor.chain();
                  (isListItem ? chain.liftListItem(parentType) : chain.lift(parentType))
                    .command(({ tr }) => {
                      const liftedTagPosition = tr.selection.$from.start() + tag.offset;
                      tr.delete(liftedTagPosition, liftedTagPosition + 1);
                      return true;
                    })
                    .run();
                } else view.dispatch(view.state.tr.delete(from, from + 1));
                return true;
              }
              const finish = ({ tr }: { tr: Transaction }) => {
                continueProjectBlock(tr, tag.tag);
                return true;
              };
              return isListItem
                ? splitOrLiftListItem(editor, collapseShownMarkdownSource, finish)
                : editor
                    .chain()
                    .command(collapseShownMarkdownSource)
                    .splitBlock()
                    .command(finish)
                    .scrollIntoView()
                    .run();
            },
          },
        },
        view: () => ({
          update: (view) => {
            const { $from } = view.state.selection;
            const query = activeProjectTagQuery(view);
            if (!query || !view.hasFocus()) {
              close();
              activeQuery = "";
              dismissed = "";
              return;
            }
            if (query.query === dismissed) return;
            if (query.query !== activeQuery) selected = 0;
            activeQuery = query.query;
            const available = new Map(
              readProjects()
                .filter((p) => p.environmentId === environmentId && !p.archivedAt)
                .map((p) => [p.id, p]),
            );
            const threads = readThreadShells().filter(
              (t) =>
                t.environmentId === environmentId && !t.deletedAt && available.has(t.projectId),
            );
            if (query.share) {
              const matches = threads
                .filter((t) => !t.archivedAt)
                .map((t) => ({ recipient: t, title: t.title, lastUsed: t.updatedAt }));
              projects = searchTagProjects(matches, query.query)
                .slice(0, 10)
                .map(({ recipient }) => ({ ...available.get(recipient.projectId)!, recipient }));
            } else {
              const recency = new Map<string, string>();
              for (const thread of threads)
                if ((recency.get(thread.projectId) ?? "") < thread.updatedAt)
                  recency.set(thread.projectId, thread.updatedAt);
              projects = searchMultiwordTagProjects(
                [...available.values()].map((p) => ({ ...p, lastUsed: recency.get(p.id) ?? "" })),
                query.query,
              );
            }
            if (!projects.length) {
              close();
              return;
            }
            selected = Math.min(selected, projects.length - 1);
            const props = {
              projects,
              selected,
              choose: (project: TagProject) => choose(view, project),
            };
            if (renderer) renderer.updateProps(props);
            else {
              renderer = new ReactRenderer(ProjectTagMenu, { editor, props });
              renderer.element.className = "fixed z-50";
              document.body.append(renderer.element);
            }
            const coords = view.coordsAtPos($from.pos);
            renderer.element.style.left = `${Math.max(8, Math.min(coords.left, window.innerWidth - renderer.element.offsetWidth - 8))}px`;
            renderer.element.style.top = `${Math.max(8, coords.top - renderer.element.offsetHeight - 8)}px`;
          },
          destroy: close,
        }),
      }),
    ];
  },
});
