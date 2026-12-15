import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { environmentCatalog } from "../connection/catalog";
import { environmentShell } from "../state/shell";
import { workspaceConnections } from "../state/workspace";
import { connectionSummary, displayPhase } from "./macStatus";

// Only status transitions matter here. Incoming messages must not rebuild the settings list.
const shellStatus = Atom.family((id: EnvironmentId) =>
  environmentShell.stateValueAtom(id).pipe(Atom.map((shell) => shell.status)),
);
const checkingHost = Atom.family((id: EnvironmentId) =>
  environmentCatalog
    .stateAtom(id)
    .pipe(
      Atom.map(
        (result) => !AsyncResult.isSuccess(result) || result.value.checkingReachability === true,
      ),
    ),
);

const macConnections = Atom.make((get) => {
  const loading = !get(workspaceConnections.isReadyAtom);
  const network = get(environmentCatalog.networkStatusValueAtom);
  const computers = get(workspaceConnections.environmentsAtom).map((computer) => {
    const id = computer.environmentId;
    const connected = computer.isEnabled && computer.connectionState === "connected";
    const phase = displayPhase(
      computer,
      network,
      connected ? get(shellStatus(id)) : "empty",
      loading || (connected && get(checkingHost(id))),
    );
    return phase === computer.connectionState ? computer : { ...computer, connectionState: phase };
  });
  return { computers, network, loading, ...connectionSummary(computers, loading) };
});

export function useMacConnections() {
  return useAtomValue(macConnections);
}
