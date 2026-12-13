import { useAuth } from "@clerk/react";
import { T } from "gt-react";
import { LogInIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Alert, AlertDescription } from "../web/src/components/ui/alert";
import { Button } from "../web/src/components/ui/button";
import { useT3ConnectAuthPrompt } from "../web/src/components/clerk/useT3ConnectAuthPrompt";
import { hasCloudPublicConfig } from "../web/src/cloud/publicConfig";
import { submitServerAuthCredential } from "../web/src/environments/primary";
import { reactAction } from "./mobile/hudAction";

/**
 * Pairing screen shortcut: signing in with the Slub account that owns this environment pairs the
 * browser session, no token needed. The server checks the account match.
 */
export function SlubAccountPair({
  disabled,
  onPaired,
}: {
  disabled: boolean;
  onPaired: () => void;
}) {
  if (!hasCloudPublicConfig()) return null;
  return <ConfiguredSlubAccountPair disabled={disabled} onPaired={onPaired} />;
}

function ConfiguredSlubAccountPair({
  disabled,
  onPaired,
}: {
  disabled: boolean;
  onPaired: () => void;
}) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);
  const attempted = useRef(false);

  const pair = async () => {
    setBusy(true);
    setRefused(false);
    const paired = await getToken().then(
      (token) =>
        token
          ? submitServerAuthCredential(token).then(
              () => true,
              () => false,
            )
          : false,
      () => false,
    );
    setBusy(false);
    if (paired) onPaired();
    else setRefused(true);
  };

  const autoPair = useEffectEvent(() => void pair());

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      attempted.current = false;
      return;
    }
    if (attempted.current) return;
    attempted.current = true;
    autoPair();
  }, [isLoaded, isSignedIn]);

  return (
    <div className="mt-6 space-y-3">
      <Button
        className="w-full"
        {...reactAction({
          busy,
          disabled: !isLoaded || disabled,
          onActivate: () => (isSignedIn ? void pair() : openAuthPrompt()),
        })}
      >
        <LogInIcon />
        {busy ? <T>Signing in...</T> : <T>Sign in with Slub account</T>}
      </Button>
      {refused ? (
        <Alert variant="error">
          <AlertDescription>
            <T>
              This Slub account doesn't own this environment, or the environment isn't linked to an
              account yet. Sign in with the owner's account, or use a pairing token below.
            </T>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
