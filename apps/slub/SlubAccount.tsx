import { useAuth, useClerk } from "@clerk/react";
import { T, useGT } from "gt-react";
import { LogInIcon, LogOutIcon, RefreshCwIcon, SmartphoneIcon, UserRoundIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  hasCloudPublicConfig,
  resolveCloudPublicConfig,
  resolveRelayClerkTokenOptions,
} from "../web/src/cloud/publicConfig";
import { useT3ConnectAuthPrompt } from "../web/src/components/clerk/useT3ConnectAuthPrompt";
import { Button } from "../web/src/components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from "../web/src/components/ui/dialog";
import { QRCodeSvg } from "../web/src/components/ui/qr-code";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../web/src/components/ui/sidebar";
import { isHostedStaticApp } from "../web/src/hostedPairing";
import { phoneSignInSecondsLeft, phoneSignInUrl } from "./phoneSignIn";
import { shouldOfferSlubAccount } from "./firstRun";

export function SlubAccountSettingsItem() {
  const [open, setOpen] = useState(false);
  if (!hasCloudPublicConfig()) return null;
  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton onClick={() => setOpen(true)}>
            <UserRoundIcon />
            <span>
              <T>Slub account</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <SlubAccountDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function SlubAccountFirstRun() {
  if (isHostedStaticApp() || !hasCloudPublicConfig()) return null;
  return <ConfiguredFirstRun />;
}

function ConfiguredFirstRun() {
  const { isLoaded, isSignedIn } = useAuth();
  const [dismissed, setDismissed] = useState(false);
  const show = isLoaded && shouldOfferSlubAccount(window.localStorage, !!isSignedIn) && !dismissed;
  return (
    <SlubAccountDialog
      open={show}
      onClose={() => {
        window.localStorage.setItem("slub.accountOnboarding.v1", "done");
        setDismissed(true);
      }}
      firstRun
    />
  );
}

function SlubAccountDialog({
  open,
  onClose,
  firstRun = false,
}: {
  open: boolean;
  onClose: () => void;
  firstRun?: boolean;
}) {
  const { isLoaded, isSignedIn } = useAuth();
  const { signOut } = useClerk();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Slub account</T>
          </DialogTitle>
          <DialogDescription>
            <T>Sign in to sync your machines and connect your iPhone.</T>
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 p-6 pt-0">
          {isSignedIn ? (
            <>
              {open ? <PhoneSignIn /> : null}
              <Button
                variant="outline"
                onClick={() => {
                  onClose();
                  void signOut();
                }}
              >
                <LogOutIcon />
                <T>Sign out</T>
              </Button>
            </>
          ) : (
            <Button
              disabled={!isLoaded}
              onClick={() => {
                onClose();
                openAuthPrompt();
              }}
            >
              <LogInIcon />
              <T>Sign in to your Slub account</T>
            </Button>
          )}
          {firstRun ? (
            <Button variant="ghost" onClick={onClose}>
              <T>Skip for now</T>
            </Button>
          ) : null}
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function PhoneSignIn() {
  const gt = useGT();
  const { getToken } = useAuth();
  const [ticket, setTicket] = useState<{ token: string; expiresAt: string } | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [started, setStarted] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  // Dispose the secret-bearing request when the account dialog closes.
  useEffect(() => () => activeRequest.current?.abort(), []);
  // The visible countdown tracks the ticket's wall-clock expiry.
  useEffect(() => {
    if (!ticket) return;
    const update = () => {
      const left = phoneSignInSecondsLeft(ticket.expiresAt);
      setSeconds(left);
      if (!left) setTicket(null);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [ticket]);
  const generate = async () => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setBusy(true);
    setStarted(true);
    setFailed(false);
    setTicket(null);
    try {
      const bearer = await getToken(resolveRelayClerkTokenOptions());
      if (!bearer || controller.signal.aborted) throw new Error("Unavailable");
      const { relayUrl } = resolveCloudPublicConfig();
      if (!relayUrl) throw new Error("Unavailable");
      const response = await fetch(new URL("/v1/slub/phone-sign-in", relayUrl), {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}` },
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Unavailable");
      const value: unknown = await response.json();
      if (
        !value ||
        typeof value !== "object" ||
        !("token" in value) ||
        typeof value.token !== "string" ||
        !value.token ||
        !("expiresAt" in value) ||
        typeof value.expiresAt !== "string" ||
        !Number.isFinite(Date.parse(value.expiresAt)) ||
        phoneSignInSecondsLeft(value.expiresAt) <= 0
      )
        throw new Error("Unavailable");
      if (!controller.signal.aborted) {
        setSeconds(phoneSignInSecondsLeft(value.expiresAt));
        setTicket({ token: value.token, expiresAt: value.expiresAt });
      }
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
          void generate();
        }}
      >
        <SmartphoneIcon />
        <T>Sign in on iPhone</T>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            activeRequest.current?.abort();
            setTicket(null);
            setStarted(false);
            setBusy(false);
          }
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              <T>Sign in on iPhone</T>
            </DialogTitle>
            <DialogDescription>
              <T>Scan with the Slub Code app on your iPhone. Works once, for 2 minutes.</T>
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3 p-6 pt-0">
            {busy ? (
              <p role="status">
                <RefreshCwIcon className="size-4" />
                <T>Creating code…</T>
              </p>
            ) : null}
            {ticket ? (
              <>
                <div className="rounded-lg bg-white p-3">
                  <QRCodeSvg
                    value={phoneSignInUrl(ticket.token)}
                    size={224}
                    marginSize={4}
                    level="M"
                    title={gt("iPhone sign-in code")}
                  />
                </div>
                <p className="text-sm tabular-nums" role="timer">
                  {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
                </p>
              </>
            ) : started && !busy ? (
              <Button variant="outline" onClick={() => void generate()}>
                <RefreshCwIcon />
                <T>New code</T>
              </Button>
            ) : null}
            {failed ? (
              <p role="alert" className="text-sm text-destructive">
                <T>Couldn't create a sign-in code. Try again.</T>
              </p>
            ) : null}
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
