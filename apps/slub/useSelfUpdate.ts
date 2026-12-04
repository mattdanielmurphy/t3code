import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { msg } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";
import * as UpdateEverythingDialog from "../web/src/components/sidebar/UpdateEverythingDialog";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { isElectron } from "../web/src/env";
import { m } from "../web/src/i18n/messages";
import { ensureLocalApi } from "../web/src/localApi";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";
import { serverEnvironment } from "../web/src/state/server";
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
    const running = appAtomRegistry.get(runningThreadCountAtom(environmentId));
    if (
      running > 0 &&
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

// Set while an update is ready, nothing is running and this is the desktop app.
let offerFor: EnvironmentId | null = null;
let lastOfferAt = 0;
function offerRestart() {
  const environmentId = offerFor;
  const status = snapshot?.status;
  if (!environmentId || status?.state !== "waiting" || status.installQueued) return;
  if (Date.now() - lastOfferAt < OFFER_COOLDOWN_MS) return;
  lastOfferAt = Date.now();
  toastManager.add(
    stackedThreadToast({
      type: "info",
      title: m(msg("Slub Code update ready")),
      description: m(msg("Nothing is running, so now is a good time. It takes about 15 seconds.")),
      timeout: OFFER_TOAST_MS,
      actionProps: { children: m(msg("Restart now")), onClick: () => void install(environmentId) },
    }),
  );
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

  const current = useSyncExternalStore(subscribe, readSnapshot);
  const state = current?.environmentId === environmentId ? current.status?.state : undefined;
  const runningAtom = runningThreadCountAtom(environmentId ?? "");
  const running = useSyncExternalStore(
    (listener) => appAtomRegistry.subscribe(runningAtom, listener),
    () => appAtomRegistry.get(runningAtom),
  );
  const eligible = isElectron && state === "waiting" && running === 0 ? environmentId : null;

  useEffect(() => {
    offerFor = eligible;
    // Once the update is no longer waiting, the next one starts a fresh cooldown.
    if (state !== "waiting") lastOfferAt = 0;
  }, [eligible, state]);

  useEffect(() => {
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
    };
  }, []);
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
