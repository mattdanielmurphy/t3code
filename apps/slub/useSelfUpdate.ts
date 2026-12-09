import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";
import * as UpdateEverythingDialog from "../web/src/components/sidebar/UpdateEverythingDialog";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { isElectron } from "../web/src/env";
import { m } from "../web/src/i18n/messages";
import { ensureLocalApi } from "../web/src/localApi";
import { appAtomRegistry, subscribeAtomChanges } from "../web/src/rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";
import { serverEnvironment } from "../web/src/state/server";
import { environmentShell } from "../web/src/state/shell";
import { onNewThread } from "./newThreadSignal";
import { selfUpdatePresentation, type SelfUpdateStatus } from "./selfUpdateContract.ts";

type Input = { readonly environmentId: EnvironmentId; readonly input: Record<string, never> };
// Commands injected by the overlay are absent from the untransformed upstream types.
const commands = serverEnvironment as unknown as {
  slubSelfUpdateStatus: AtomCommand<Input, SelfUpdateStatus | null, unknown>;
  slubSelfUpdateInstall: AtomCommand<Input, boolean, unknown>;
};

// Exported by the overlay (the same count the "update everything" dialog warns with).
const runningThreadCountAtom = (
  UpdateEverythingDialog as unknown as {
    runningThreadCountAtom: (environmentIds: string) => Atom.Atom<number>;
  }
).runningThreadCountAtom;

const restartIdleAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentShell.statusAtom(environmentId)) === "live" &&
      get(runningThreadCountAtom(environmentId)) === 0,
  ),
);

/** A window must have been away this long before coming back counts as "returning". */
const AWAY_MS = 60_000;
/** One restart offer per ready update in this long. */
const OFFER_COOLDOWN_MS = 10 * 60_000;
const OFFER_TOAST_MS = 60_000;

export function selfUpdateTooltip(status: SelfUpdateStatus | null): string | null {
  switch (status?.state) {
    case "building":
      return status.installQueued
        ? m(msg("Building a Slub Code update… It restarts as soon as it's ready."))
        : m(msg("Building a Slub Code update… Click to restart as soon as it's ready."));
    case "waiting":
      return m(
        msg(
          "Slub Code update ready. It installs by itself once no threads are running and Slub Code is in the background. Click to restart now to update Slub Code.",
        ),
      );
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
let snapshot: Snapshot = null;
const listeners = new Set<() => void>();
const publish = (next: Snapshot) => {
  snapshot = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const readSnapshot = () => snapshot;

/** Installs the ready update, or queues the install for when the build finishes. */
let installing = false;
async function install(environmentId: EnvironmentId) {
  const status = snapshot?.environmentId === environmentId ? snapshot.status : null;
  if (installing || (status?.state !== "waiting" && status?.state !== "building")) return;
  if (status.installQueued) {
    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: m(msg("Slub Code is already restarting to update")),
        description: m(msg("It reopens by itself in a moment.")),
      }),
    );
    return;
  }
  installing = true;
  try {
    if (
      !appAtomRegistry.get(restartIdleAtom(environmentId)) &&
      !(await ensureLocalApi().dialogs.confirm(
        m(
          msg(
            "Restart now to update Slub Code? Any running threads will be interrupted. Slub Code will close and reopen to install the update.",
          ),
        ),
        { initialFocus: "cancel" },
      ))
    )
      return;
    const result = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateInstall, {
      environmentId,
      input: {},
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
 * one-tap restart when the window returns after being away or a new thread is started.
 */
export function useSelfUpdatePoll() {
  const environmentId = usePrimaryEnvironmentId();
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
      if (status?.state !== "waiting" || status.installQueued || !appAtomRegistry.get(idleAtom)) {
        dismiss();
      }
    };
    const offerRestart = () => {
      const status = readStatus();
      if (status?.state !== "waiting" || status.installQueued || !appAtomRegistry.get(idleAtom)) {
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
            onClick: () => void install(environmentId),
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
    const stopNewThread = onNewThread(offerRestart);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", away);
      window.removeEventListener("focus", back);
      stopNewThread();
      stopStatus();
      stopIdle();
      dismiss();
    };
  }, [environmentId]);
}

export function useSelfUpdate() {
  const environmentId = usePrimaryEnvironmentId();
  const current = useSyncExternalStore(subscribe, readSnapshot);
  const status = current?.environmentId === environmentId ? current.status : null;
  return {
    presentation: selfUpdatePresentation(status),
    tooltip: selfUpdateTooltip(status),
    failed: status?.state === "failed",
    install: async () => {
      if (status?.state === "failed") {
        requestSelfUpdateFailure();
        return;
      }
      if (environmentId) await install(environmentId);
    },
  };
}

export function requestSelfUpdateFailure() {
  window.dispatchEvent(new Event("slub-update-failure"));
}
