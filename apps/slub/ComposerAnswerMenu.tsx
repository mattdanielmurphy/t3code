import type {
  EnvironmentId,
  ProviderDriverKind,
  ServerProviderSkill,
  ServerProviderSlashCommand,
} from "@t3tools/contracts";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { USAGE_LIMITS_COMMAND } from "@t3tools/shared/usageLimits";
import { useGT, useMessages } from "gt-react";
import { useId, useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ComposerCommandMenu,
  composerSuggestionOptionId,
  type ComposerCommandItem,
} from "~/components/chat/ComposerCommandMenu";
import { resolveComposerMenuActiveItemId } from "~/components/chat/composerMenuHighlight";
import { searchSlashCommandItems } from "~/components/chat/composerSlashCommandSearch";
import { useComposerTriggerState } from "~/components/chat/useComposerTriggerState";
import {
  detectComposerTrigger,
  extendReplacementRangeForTrailingSpace,
  isPathSuggestionCurrent,
} from "~/composer-logic";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { observeResize } from "~/lib/observeResize";
import { basenameOfPath } from "~/pierre-icons";
import { searchProviderSkills } from "~/providerSkillSearch";
import {
  rankSlashCommands,
  slashEdit,
  type SlashCommand,
  type TextAreaMode,
} from "./hudkit/hudTextArea";
import { useComposerPathSearch } from "~/state/queries";

/** What the thread composer offers in its @, $ and / menus, handed to an answer field. */
export type ComposerAnswerMenuSource = {
  /** The folder the @ file search reads: the thread's worktree or project root. */
  readonly cwd: string | null;
  readonly provider: ProviderDriverKind;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly slashCommands: ReadonlyArray<ServerProviderSlashCommand>;
};

/**
 * An answer is text sent back to the agent, so a command in it never runs: `/` only names one of
 * the provider's commands, anywhere in the answer. The composer's own commands (/model, /clear,
 * /side, /usage-limits) act on the composer, so the answer menu leaves them out.
 */
function answerSlashCommands(source: ComposerAnswerMenuSource | undefined) {
  return (source?.slashCommands ?? []).filter(
    (command) => command.name !== USAGE_LIMITS_COMMAND.name,
  );
}

function answerTrigger(
  text: string,
  expandedCursor: number,
  offersCommands: boolean,
  offersMenus: boolean,
) {
  const trigger = detectComposerTrigger(text, expandedCursor);
  if (trigger?.kind === "slash-command") return offersCommands ? trigger : null;
  return offersMenus && (trigger?.kind === "path" || trigger?.kind === "skill") ? trigger : null;
}

const LOCAL_COMMAND = "local-command:";

/**
 * The thread composer's @ file, $ skill and / command menus for a field built on its editor. Picks insert
 * the same text the composer would. The field reports editor changes and keys, and applies the
 * replacement to its own value.
 */
export function useComposerAnswerMenu({
  environmentId,
  source,
  anchor,
  focused,
  readSnapshot,
  applyReplacement,
  localCommands = [],
  mode = "prose",
  onModeChange,
}: {
  environmentId: EnvironmentId;
  /** Without it the field offers no menus. */
  source: ComposerAnswerMenuSource | undefined;
  /** The element the popup sits against. */
  anchor: HTMLElement | null;
  focused: boolean;
  readSnapshot: () => { value: string; expandedCursor: number } | undefined;
  /** Replaces a range of the value; returns the new text and expanded caret, or null if refused. */
  applyReplacement: (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    /** Where the caret goes in the new text; the end of the replacement when left out. */
    caret?: number,
  ) => { text: string; cursor: number } | null;
  /**
   * HUD Kit text area commands that edit this field and send nothing (/code, /date, /plain…).
   * They work without `source`, and come before the provider's commands.
   */
  localCommands?: readonly SlashCommand[];
  mode?: TextAreaMode;
  onModeChange?: (mode: TextAreaMode) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const listId = `${useId()}-answer-suggestions`;
  const slashCommands = answerSlashCommands(source).filter(
    (command) => !localCommands.some((local) => local.name === command.name),
  );
  const detect = (text: string, expandedCursor: number) =>
    source || localCommands.length > 0
      ? answerTrigger(
          text,
          expandedCursor,
          slashCommands.length + localCommands.length > 0,
          source !== undefined,
        )
      : null;
  const { trigger, setTrigger, followCaret, resolveTrigger, dismissTrigger } =
    useComposerTriggerState(() => null);
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(null);
  const [highlightedSearchKey, setHighlightedSearchKey] = useState<string | null>(null);

  const cwd = source?.cwd ?? null;
  const pathSearch = useComposerPathSearch(
    {
      environmentId,
      cwd: trigger?.kind === "path" ? cwd : null,
      query: trigger?.kind === "path" ? trigger.query : null,
    },
    messages,
  );
  const items = ((): ComposerCommandItem[] => {
    if (trigger?.kind === "path") {
      return pathSearch.entries.map((entry) => ({
        id: `path:${entry.kind}:${entry.path}`,
        type: "path",
        path: entry.path,
        pathKind: entry.kind,
        searchTarget: pathSearch.searchedTarget,
        label: basenameOfPath(entry.path).normalize("NFC"),
        description: entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))).normalize("NFC"),
      }));
    }
    if (trigger?.kind === "skill" && source) {
      return searchProviderSkills(source.skills, trigger.query).map((skill) => ({
        id: `skill:${source.provider}:${skill.name}`,
        type: "skill",
        provider: source.provider,
        skill,
        label: formatProviderSkillDisplayName(skill),
        description:
          skill.shortDescription ??
          skill.description ??
          (skill.scope ? gt("{scope} skill", { scope: skill.scope }) : gt("Run provider skill")),
      }));
    }
    if (trigger?.kind === "slash-command") {
      const local = rankSlashCommands(trigger.query.trim(), localCommands).map((command) => ({
        id: `${LOCAL_COMMAND}${command.name}`,
        type: "provider-slash-command" as const,
        provider: source?.provider ?? ("codex" as ProviderDriverKind),
        command: { name: command.name, description: command.description },
        label: `/${command.name}`,
        description: command.description,
      }));
      if (!source) return local;
      return [
        ...local,
        ...searchSlashCommandItems(
          slashCommands.map((command) => ({
            id: `provider-slash-command:${source.provider}:${command.name}`,
            type: "provider-slash-command" as const,
            provider: source.provider,
            command,
            label: `/${command.name}`,
            description: command.description ?? command.input?.hint ?? gt("Run provider command"),
          })),
          trigger.query.trim().toLowerCase(),
        ),
      ];
    }
    return [];
  })();
  const searchKey = trigger ? `${trigger.kind}:${trigger.query.trim().toLowerCase()}` : null;
  const activeItemId = resolveComposerMenuActiveItemId({
    items,
    highlightedItemId,
    currentSearchKey: searchKey,
    highlightedSearchKey,
  });
  const activeItem = items.find((item) => item.id === activeItemId) ?? null;
  const open = focused && trigger !== null;

  const currentTrigger = () => {
    const snapshot = readSnapshot();
    return snapshot
      ? { snapshot, trigger: resolveTrigger(detect(snapshot.value, snapshot.expandedCursor)) }
      : null;
  };

  const select = useStableCallback((item: ComposerCommandItem) => {
    const current = currentTrigger();
    if (!current?.trigger) return;
    const { snapshot, trigger: active } = current;
    let replacement: string;
    const local = item.id.startsWith(LOCAL_COMMAND)
      ? localCommands.find((command) => `${LOCAL_COMMAND}${command.name}` === item.id)
      : undefined;
    if (local && active.kind === "slash-command") {
      // The typed "/query" becomes the command's text, or goes away when it switches the mode.
      const result = slashEdit(
        {
          start: active.rangeStart,
          query: snapshot.value.slice(active.rangeStart + 1, active.rangeEnd),
        },
        local,
        { now: new Date(), mode },
      );
      const next = applyReplacement(
        active.rangeStart,
        active.rangeEnd,
        result.edit.insert,
        result.edit.select.start,
      );
      if (!next) return;
      if (result.mode) onModeChange?.(result.mode);
      setHighlightedItemId(null);
      setTrigger(null);
      return;
    }
    if (item.type === "path") {
      if (!isPathSuggestionCurrent(item.searchTarget, active, environmentId, cwd)) return;
      replacement = `${serializeComposerFileLink(item.path)} `;
    } else if (item.type === "skill" && active.kind === "skill") {
      replacement = `$${item.skill.name} `;
    } else if (item.type === "provider-slash-command" && active.kind === "slash-command") {
      replacement = `/${item.command.name} `;
    } else {
      return;
    }
    const rangeEnd = extendReplacementRangeForTrailingSpace(
      snapshot.value,
      active.rangeEnd,
      replacement,
    );
    const next = applyReplacement(active.rangeStart, rangeEnd, replacement);
    if (!next) return;
    setHighlightedItemId(null);
    setTrigger(detect(next.text, next.cursor));
  });
  const highlight = useStableCallback((itemId: string | null) => {
    setHighlightedItemId(itemId);
    setHighlightedSearchKey(searchKey);
  });

  return {
    open,
    /** Call from the editor's onChange. */
    onEditorChange: (
      text: string,
      expandedCursor: number,
      cursorAdjacentToMention: boolean,
      textChanged: boolean,
    ) => {
      const next = cursorAdjacentToMention ? null : detect(text, expandedCursor);
      if (textChanged) setTrigger(next);
      else followCaret(next);
    },
    /** Call first from the editor's onCommandKeyDown; true means the menu used the key. */
    onKey: (key: string, event: KeyboardEvent): boolean => {
      if (!open || event.isComposing || event.keyCode === 229) return false;
      const current = currentTrigger();
      if (!current?.trigger) return false;
      if (key === "Escape") {
        dismissTrigger(current.trigger);
        return true;
      }
      if (event.shiftKey || event.altKey) return false;
      if ((key === "ArrowDown" || key === "ArrowUp") && items.length > 0) {
        const index = items.findIndex((item) => item.id === activeItemId);
        const step = key === "ArrowDown" ? 1 : -1;
        highlight(items[(index + step + items.length) % items.length]?.id ?? null);
        return true;
      }
      if (key === "Enter" || key === "Tab") {
        const item = activeItem ?? items[0];
        // Enter with nothing to pick still must not send while the menu is open.
        if (item) select(item);
        return true;
      }
      return false;
    },
    editorProps: {
      suggestionListId: open && items.length > 0 ? listId : undefined,
      activeSuggestionId:
        open && activeItem ? composerSuggestionOptionId(listId, activeItem.id) : undefined,
    },
    menu: open ? (
      <AnswerMenuLayer anchor={anchor}>
        <ComposerCommandMenu
          listId={listId}
          items={items}
          resolvedTheme={resolvedTheme}
          isLoading={trigger?.kind === "path" && pathSearch.isPending}
          triggerKind={trigger?.kind ?? null}
          emptyStateText={
            trigger?.kind === "skill"
              ? gt("No matching skills.")
              : trigger?.kind === "slash-command"
                ? gt("No matching command.")
                : (pathSearch.error ?? gt("No matching files or folders."))
          }
          activeItemId={activeItem?.id ?? null}
          onHighlightedItemChange={highlight}
          onSelect={select}
        />
      </AnswerMenuLayer>
    ) : null,
  };
}

type LayerPosition = {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
};

const MENU_GAP = 4;
const VIEWPORT_MARGIN = 8;
const MIN_WIDTH = 320;
const PREFERRED_HEIGHT = 288;

/** Floats over the page, so a scrolling question card cannot clip it; above the field when it fits. */
function AnswerMenuLayer({
  anchor,
  children,
}: {
  anchor: HTMLElement | null;
  children: ReactNode;
}) {
  const [position, setPosition] = useState<LayerPosition | null>(null);

  // Positions the popup from the field's rect, following window resize, scroll and ancestor resizes.
  useLayoutEffect(() => {
    if (!anchor) return;
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(
        Math.max(rect.width, MIN_WIDTH),
        window.innerWidth - 2 * VIEWPORT_MARGIN,
      );
      const left = Math.max(
        VIEWPORT_MARGIN,
        Math.min(rect.left, window.innerWidth - VIEWPORT_MARGIN - width),
      );
      const above = rect.top - MENU_GAP - VIEWPORT_MARGIN;
      const below = window.innerHeight - rect.bottom - MENU_GAP - VIEWPORT_MARGIN;
      const next: LayerPosition =
        above >= Math.min(PREFERRED_HEIGHT, below)
          ? { left, width, maxHeight: above, bottom: window.innerHeight - rect.top + MENU_GAP }
          : { left, width, maxHeight: below, top: rect.bottom + MENU_GAP };
      setPosition((current) =>
        current &&
        current.left === next.left &&
        current.width === next.width &&
        current.maxHeight === next.maxHeight &&
        current.top === next.top &&
        current.bottom === next.bottom
          ? current
          : next,
      );
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const observed: Element[] = [];
    for (let element: Element | null = anchor; element; element = element.parentElement) {
      observed.push(element);
    }
    const stopObserving = observeResize(observed, update);
    return () => {
      stopObserving();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor]);

  if (!anchor || !position) return null;
  return createPortal(
    <div
      data-slub-answer-menu
      // The composer's menu surface tucks its bottom under the composer; here it floats, so
      // round and show the whole surface.
      className="pointer-events-auto fixed z-50 flex flex-col [&_[data-composer-banner-surface]]:[--chat-composer-attachment-overlap:0px] [&_[data-composer-banner-surface]]:before:rounded-2xl [&_[data-composer-banner-surface]]:before:mask-none"
      style={position}
    >
      {children}
    </div>,
    document.body,
  );
}
