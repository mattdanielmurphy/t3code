import { useAuth } from "@clerk/react";
import { useEffect, useRef } from "react";
import { hasCloudPublicConfig } from "../web/src/cloud/publicConfig";
import { useCloudLinkController } from "../web/src/cloud/useCloudLinkController";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";

/** Signing in to the Slub account is the whole setup: it links this computer so the iPhone sees it. */
export function SlubAutoLink() {
  if (!hasCloudPublicConfig()) return null;
  return <SignedInAutoLink />;
}

function SignedInAutoLink() {
  const { isSignedIn, userId } = useAuth();
  const environmentId = usePrimaryEnvironmentId();
  const { linkState, linked, reconcileCloudState } = useCloudLinkController(environmentId);
  const attempted = useRef<string | null>(null);
  const ready =
    isSignedIn === true &&
    linkState.target !== null &&
    linkState.data !== null &&
    !linkState.isPending;
  const key = `${userId}:${environmentId}`;
  // Link state lives on the server and relay: link once per account and computer per launch.
  useEffect(() => {
    if (!ready || linked || attempted.current === key) return;
    attempted.current = key;
    void reconcileCloudState({ managedTunnel: true, publish: true });
  }, [ready, linked, key, reconcileCloudState]);
  return null;
}
