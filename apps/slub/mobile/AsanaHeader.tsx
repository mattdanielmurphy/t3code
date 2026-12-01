import type { AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useState } from "react";
import { Linking } from "react-native";
import type { AppBarAction } from "../components/ui/AppBar.types";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";

type AsanaView = {
  readonly connected: boolean;
  readonly boardUrl: string | null;
  readonly link: { readonly url: string; readonly name: string } | null;
};

type StateCall = {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly action: "state";
    readonly projectId: string;
    readonly threadId: string;
  };
};

// Added to `serverEnvironment` by the overlay's client-runtime edit, so the source this file is
// written against does not declare it.
const asanaCommands = serverEnvironment as unknown as {
  readonly slubAsanaState: AtomCommand<StateCall, AsanaView, unknown>;
};

const openUrl = (url: string) => {
  // Asana's app takes https links to its pages when it is installed; otherwise the browser does.
  if (url.startsWith("https://")) void Linking.openURL(url).catch(() => {});
};

/**
 * The thread header's Board and card buttons. Read once when the thread opens, from the thread's
 * own server, and empty until Asana is connected there.
 */
export function useAsanaHeaderActions(
  target: {
    readonly environmentId: string;
    readonly threadId: string;
    readonly projectId: string;
  } | null,
): AppBarAction[] {
  const run = useAtomCommand(asanaCommands.slubAsanaState, {
    reportFailure: false,
    reportDefect: false,
  });
  const [view, setView] = useState<AsanaView | null>(null);
  const environmentId = target?.environmentId ?? null;
  const threadId = target?.threadId ?? null;
  const projectId = target?.projectId ?? null;

  useEffect(() => {
    if (environmentId === null || threadId === null || projectId === null) return;
    let current = true;
    void run({
      environmentId: environmentId as EnvironmentId,
      input: { action: "state", projectId, threadId },
    }).then((result) => {
      if (current) setView(result._tag === "Success" ? result.value : null);
    });
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `run` is a new function every render; the thread and project are what trigger a read
  }, [environmentId, threadId, projectId]);

  if (view === null || !view.connected) return [];
  const actions: AppBarAction[] = [];
  const { boardUrl, link } = view;
  if (boardUrl !== null) {
    actions.push({
      accessibilityLabel: "Open Asana board",
      icon: "square.grid.2x2",
      separateBackground: false,
      onPress: () => openUrl(boardUrl),
    });
  }
  if (link !== null) {
    actions.push({
      accessibilityLabel: "Open Asana card",
      subtitle: link.name,
      icon: "ticket",
      separateBackground: false,
      onPress: () => openUrl(link.url),
    });
  }
  return actions;
}
