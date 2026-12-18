import { useGT } from "gt-react";
import { ChevronDownIcon, MicIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import {
  type BrowserMicrophone,
  listBrowserMicrophones,
  updateMicrophoneOrder,
} from "../web/src/speech/browserMicrophones";
import {
  isSystemDefaultDeviceId,
  microphoneOrder,
  preferMicrophone,
} from "../web/src/speech/microphoneOrder";
import { getClientSettings } from "../web/src/hooks/useSettings";
import { Button } from "../web/src/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../web/src/components/ui/popover";
import { Skeleton } from "../web/src/components/ui/skeleton";
import { cn } from "../web/src/lib/utils";
import { microphoneName, type MicrophoneDevice } from "./microphoneCheck";

type Row = {
  /** Empty for the system default. */
  readonly deviceId: string;
  readonly name: string;
  readonly detail: string | null;
};

/** Inputs as the picker lists them: System default (naming the device it is now), then each device. */
export function microphoneRows(
  devices: ReadonlyArray<BrowserMicrophone>,
  savedOrder: ReadonlyArray<string>,
  systemDefault: string,
): Row[] {
  const defaultDevice = devices.find((device) => device.deviceId === "default");
  const named = devices.filter((device) => !isSystemDefaultDeviceId(device.deviceId));
  // Saved favourites first, in their saved order; the rest as the system lists them.
  const rank = (device: BrowserMicrophone) => {
    const index = savedOrder.indexOf(device.deviceId);
    return index === -1 ? savedOrder.length : index;
  };
  const sorted = named
    .map((device, index) => ({ device, index }))
    .toSorted((a, b) => rank(a.device) - rank(b.device) || a.index - b.index)
    .map(({ device }) => device);
  return [
    {
      deviceId: "",
      name: systemDefault,
      detail: defaultDevice?.label ? microphoneName(defaultDevice.label) : null,
    },
    ...sorted.map((device) => ({
      deviceId: device.deviceId,
      name: microphoneName(device.label),
      detail: null,
    })),
  ];
}

/** Saves the pick as the first microphone, so later recordings start on it too. */
export function rememberMicrophonePick(deviceId: string, label: string): void {
  updateMicrophoneOrder((order) =>
    preferMicrophone(order, deviceId ? { kind: "device", deviceId, label } : { kind: "default" }),
  );
}

function useAudioInputs(enabled: boolean): BrowserMicrophone[] | null {
  const [devices, setDevices] = useState<BrowserMicrophone[] | null>(null);
  // Lists microphones and follows plugging and unplugging while the picker is open.
  useEffect(() => {
    if (!enabled || !navigator.mediaDevices?.enumerateDevices) return;
    let alive = true;
    const refresh = () =>
      void listBrowserMicrophones().then(
        (next) => alive && setDevices(next),
        () => alive && setDevices([]),
      );
    refresh();
    navigator.mediaDevices.addEventListener?.("devicechange", refresh);
    return () => {
      alive = false;
      navigator.mediaDevices.removeEventListener?.("devicechange", refresh);
    };
  }, [enabled]);
  return devices;
}

/**
 * The microphone list dictation shows when nothing is coming in. `required` opens it on its own
 * and keeps it open until a microphone is picked (or the recording is cancelled or finished).
 */
export function MicrophonePicker(props: {
  readonly required: boolean;
  readonly title: string;
  readonly description: ReactNode;
  /** The input that was silent, marked in the list. */
  readonly device: MicrophoneDevice | null;
  /** Says what happened to `device`, e.g. "No sound". */
  readonly deviceNote: string;
  readonly footnote?: string | undefined;
  readonly triggerText: string;
  readonly compact?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly onPick: (deviceId: string) => void;
}) {
  const gt = useGT();
  const [manualOpen, setManualOpen] = useState(false);
  const open = props.required || manualOpen;
  const devices = useAudioInputs(open);
  const savedOrder = microphoneOrder(getClientSettings()).flatMap((entry) =>
    entry.kind === "device" ? [entry.deviceId] : [],
  );
  const rows = devices ? microphoneRows(devices, savedOrder, gt("System default")) : null;
  const silentRow = (row: Row) => props.device !== null && row.deviceId === props.device.deviceId;
  const pick = (row: Row) => {
    rememberMicrophonePick(row.deviceId, row.deviceId ? row.name : "");
    setManualOpen(false);
    props.onPick(row.deviceId);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // A required pick stays on screen; cancelling or finishing the recording closes it.
        if (!next && props.required) return;
        setManualOpen(next);
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            size={props.compact ? "xs" : "sm-pill"}
            variant="outline"
            disabled={props.disabled}
            onPointerDown={(event) => event.preventDefault()}
            // In a narrow pill the button gives way first, so the error beside it stays readable.
            className="ms-auto min-w-0 shrink gap-1 pe-1.5"
          />
        }
      >
        <span className="min-w-0 truncate">{props.triggerText}</span>
        <ChevronDownIcon aria-hidden className="size-3.5 opacity-60" />
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="end"
        width="md"
        padding="compact"
        // Opening on its own must not pull focus out of the draft.
        initialFocus={!props.required}
        finalFocus={false}
        data-slot="microphone-picker"
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1 px-1 pt-1">
            <p role="alert" className="text-sm font-semibold text-foreground">
              {props.title}
            </p>
            <p className="text-sm text-muted-foreground text-pretty">{props.description}</p>
          </div>
          <div role="group" aria-label={gt("Microphones")} className="flex flex-col gap-0.5">
            {rows === null ? (
              <>
                <span className="sr-only">{gt("Finding microphones…")}</span>
                <Skeleton className="h-9 w-full rounded-md" />
                <Skeleton className="h-9 w-full rounded-md" />
              </>
            ) : rows.length === 0 ? (
              <p className="px-1 text-sm text-muted-foreground">{gt("No microphones found.")}</p>
            ) : (
              rows.map((row) => {
                const silent = silentRow(row);
                return (
                  <button
                    key={row.deviceId || "default"}
                    type="button"
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => pick(row)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-start outline-none",
                      "hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
                    )}
                  >
                    <MicIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{row.name}</span>
                      {row.detail ? (
                        <span className="truncate text-xs text-muted-foreground">{row.detail}</span>
                      ) : null}
                    </span>
                    {silent ? (
                      <span className="shrink-0 rounded-full bg-destructive/8 px-2 py-0.5 text-xs font-medium text-destructive">
                        {props.deviceNote}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
          {props.footnote ? (
            <p className="px-1 pb-1 text-xs text-muted-foreground">{props.footnote}</p>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
