import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import * as UpdateEverythingDialog from "../web/src/components/sidebar/UpdateEverythingDialog";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { isElectron } from "../web/src/env";
import { m } from "../web/src/i18n/messages";
import { appAtomRegistry, subscribeAtomChanges } from "../web/src/rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";
import { serverEnvironment } from "../web/src/state/server";
import { environmentShell } from "../web/src/state/shell";
import { onBeforeNewThread } from "./newThreadSignal";
import {
  selfUpdatePresentation,
  type SelfUpdateStatus as InstalledStatus,
} from "./selfUpdateContract.ts";

// Older servers omit the optional ready time and wait reason.
type SelfUpdateStatus = InstalledStatus & { readySince?: number; waitReason?: string };
type Input<Payload = Record<string, never>> = {
  readonly environmentId: EnvironmentId;
  readonly input: Payload;
};
// Commands injected by the overlay are absent from the untransformed upstream types.
const commands = serverEnvironment as unknown as {
  slubSelfUpdateStatus: AtomCommand<Input, SelfUpdateStatus | null, unknown>;
  slubSelfUpdateInstall: AtomCommand<Input<{ readonly idleOnly?: true }>, boolean, unknown>;
};

// Exported by the overlay (the same count the "update everything" dialog warns with).
const runningThreadCountAtom = (
  UpdateEverythingDialog as unknown as {
    runningThreadCountAtom: (environmentIds: string) => Atom.Atom<number>;
  }
).runningThreadCountAtom;

const activeCountAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    get(environmentShell.statusAtom(environmentId)) === "live"
      ? get(runningThreadCountAtom(environmentId))
      : null,
  ),
);
const restartIdleAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => get(activeCountAtom(environmentId)) === 0),
);
const canOfferRestart = (status: SelfUpdateStatus | null) =>
  status?.state === "waiting" &&
  !status.installQueued &&
  status.waitReason !== "unknown" &&
  status.waitReason !== "quit";

/** A window must have been away this long before coming back counts as "returning". */
const AWAY_MS = 60_000;
/** One restart offer per ready update in this long. */
const OFFER_COOLDOWN_MS = 10 * 60_000;
const OFFER_TOAST_MS = 60_000;

export function selfUpdateTooltip(status: SelfUpdateStatus | null): string | null {
  switch (status?.state) {
    case "building":
      return status.installQueued
        ? m(msg("Building an update. Slub Code will restart when all threads finish."))
        : m(msg("Building an update. Click to restart once it’s ready and all threads finish."));
    case "waiting":
      return m(msg("App update ready. Restart when all threads finish."));
    case "updating":
      return m(msg("Restarting Slub Code to update…"));
    case "failed":
      return m(msg("Slub Code update failed. Click to see what happened."));
    default:
      return null;
  }
}

// One poller (mounted in SlubBootstrap) feeds the sidebar pill and the restart offer.
type Snapshot = { environmentId: EnvironmentId; status: SelfUpdateStatus | null } | null;
let snapshot: (NonNullable<Snapshot> & { readyMinutes: number }) | null = null;
const listeners = new Set<() => void>();
const publish = (next: Snapshot) => {
  const since = next?.status?.readySince;
  const readyMinutes = since ? Math.max(0, Math.floor((Date.now() / 1000 - since) / 60)) : 0;
  snapshot = next ? { ...next, readyMinutes } : null;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const readSnapshot = () => snapshot;

/** Installs the ready update, or queues the install for when the build finishes. */
let installing = false;
async function install(environmentId: EnvironmentId, idleOnly = false) {
  const status = snapshot?.environmentId === environmentId ? snapshot.status : null;
  if (installing || (status?.state !== "waiting" && status?.state !== "building")) return;
  if (status.installQueued || (idleOnly && status.state !== "waiting")) return;
  // Even after a visible offer, a new turn may start before the click.
  if (status.state === "waiting" && !appAtomRegistry.get(restartIdleAtom(environmentId))) return;
  installing = true;
  try {
    const result = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateInstall, {
      environmentId,
      input: status.state === "waiting" ? { idleOnly: true } : {},
    });
    if (result._tag !== "Success" || !result.value) throw new Error("Slub Code restart failed");
    publish({
      environmentId,
      status:
        status.state === "building"
          ? { ...status, installQueued: true }
          : { ...status, state: "updating" },
    });
  } catch {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Could not restart Slub Code to update")),
        description: m(msg("Check the Slub Code log: {logPath}", { logPath: status.logPath })),
      }),
    );
  } finally {
    installing = false;
  }
}

/**
 * Polls the local updater and, when an update is ready and nothing is running, offers a
 * one-tap restart when the window returns after being away.
 * Starting a thread asks before opening the draft.
 */
export function useSelfUpdatePoll() {
  const environmentId = usePrimaryEnvironmentId();
  const [newThreadDecision, setNewThreadDecision] = useState<
    ((choice: "restart" | "start" | "cancel") => void) | null
  >(null);
  useEffect(() => {
    if (!environmentId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const status = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateStatus, {
          environmentId,
          input: {},
        });
        if (!cancelled)
          publish({ environmentId, status: status._tag === "Success" ? status.value : null });
      } catch {
        if (!cancelled) publish(null);
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 3000);
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [environmentId]);

  useEffect(() => {
    if (!isElectron || environmentId === null) return;
    const idleAtom = restartIdleAtom(environmentId);
    const readStatus = () => (snapshot?.environmentId === environmentId ? snapshot.status : null);
    let toastId: ReturnType<typeof toastManager.add> | undefined;
    let lastOfferAt = -Infinity;
    const dismiss = () => {
      if (toastId !== undefined) toastManager.close(toastId);
      toastId = undefined;
    };
    const refreshOffer = () => {
      const status = readStatus();
      if (status?.state !== "waiting") lastOfferAt = -Infinity;
      if (!canOfferRestart(status) || !appAtomRegistry.get(idleAtom)) {
        dismiss();
      }
    };
    const offerRestart = () => {
      const status = readStatus();
      if (!canOfferRestart(status) || !appAtomRegistry.get(idleAtom)) {
        return;
      }
      const now = Date.now();
      if (now - lastOfferAt < OFFER_COOLDOWN_MS) return;
      lastOfferAt = now;
      toastId = toastManager.add(
        stackedThreadToast({
          type: "info",
          title: m(msg("Slub Code update ready")),
          description: m(msg("Restarting takes about 15 seconds.")),
          timeout: OFFER_TOAST_MS,
          actionProps: {
            children: m(msg("Restart now")),
            onClick: () => void install(environmentId, true),
          },
        }),
      );
    };
    const stopStatus = subscribe(refreshOffer);
    const stopIdle = subscribeAtomChanges(idleAtom, refreshOffer);

    let awaySince: number | null = document.hidden || !document.hasFocus() ? Date.now() : null;
    const away = () => {
      awaySince ??= Date.now();
    };
    const back = () => {
      if (document.hidden) return;
      const since = awaySince;
      awaySince = null;
      if (since !== null && Date.now() - since >= AWAY_MS) offerRestart();
    };
    const onVisibility = () => (document.hidden ? away() : back());
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", away);
    window.addEventListener("focus", back);
    let decide: typeof newThreadDecision = null;
    const stopNewThread = onBeforeNewThread(() => {
      const status = readStatus();
      if (decide) return Promise.resolve(false);
      if (!canOfferRestart(status) || !appAtomRegistry.get(idleAtom)) {
        return undefined;
      }
      dismiss();
      return new Promise<boolean>((resolve) => {
        decide = (choice) => {
          if (!decide) return;
          decide = null;
          setNewThreadDecision(null);
          resolve(choice === "start");
          if (choice === "restart") void install(environmentId, true);
        };
        setNewThreadDecision(() => decide);
      });
    });
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", away);
      window.removeEventListener("focus", back);
      stopNewThread();
      decide?.("cancel");
      stopStatus();
      stopIdle();
      dismiss();
    };
  }, [environmentId]);
  return newThreadDecision;
}

export function useSelfUpdate() {
  const environmentId = usePrimaryEnvironmentId();
  const current = useSyncExternalStore(subscribe, readSnapshot);
  const status = current?.environmentId === environmentId ? current.status : null;
  const activeCount = useSyncExternalStore(
    (notify) =>
      environmentId ? subscribeAtomChanges(activeCountAtom(environmentId), notify) : () => {},
    () => (environmentId ? appAtomRegistry.get(activeCountAtom(environmentId)) : null),
  );
  const ready = status?.state === "waiting";
  const blocked = ready && (activeCount !== 0 || !canOfferRestart(status));
  return {
    status,
    activeCount,
    readyMinutes: current?.readyMinutes ?? 0,
    presentation: blocked
      ? ({ icon: "downloaded", disabled: true } as const)
      : selfUpdatePresentation(status),
    tooltip: selfUpdateTooltip(status),
    failed: status?.state === "failed",
    install: async () => {
      if (status?.state === "failed") {
        requestSelfUpdateFailure();
        return;
      }
      if (environmentId && !blocked) await install(environmentId);
    },
  };
}

export function requestSelfUpdateFailure() {
  window.dispatchEvent(new Event("slub-update-failure"));
}
