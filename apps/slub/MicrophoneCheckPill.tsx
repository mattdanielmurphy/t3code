import { useGT } from "gt-react";
import { MicOffIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Spinner } from "../web/src/components/ui/spinner";
import { useMicrophoneCheck } from "./microphoneCheck";
import { MicrophonePicker } from "./MicrophonePicker";

/**
 * The recording pill's middle while the microphone check has a problem: a restart in progress, or
 * a flat input and the microphone list. Otherwise it shows `children` (the timer and waveform).
 */
export function MicrophoneCheckStatus(props: {
  readonly recording: boolean;
  readonly compact: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { check, device, switchTo } = useMicrophoneCheck();
  if (!props.recording || !check) return props.children;
  const name = check.device?.label || device?.label || "";
  if (check.state === "fixing") {
    return (
      <>
        <Spinner aria-hidden size="sm" tone="muted" className="ms-1 shrink-0" />
        <span className="min-w-0 truncate text-sm text-muted-foreground">
          {check.device && !check.device.label
            ? gt("Switching microphone…")
            : gt("No sound yet, restarting the mic…")}
        </span>
      </>
    );
  }
  return (
    <>
      <MicOffIcon aria-hidden className="ms-1 size-3.5 shrink-0 text-destructive" />
      <span className="shrink-0 text-sm font-medium whitespace-nowrap text-destructive">
        {gt("No sound")}
      </span>
      <MicrophonePicker
        required
        compact={props.compact}
        title={gt("No sound is coming in")}
        description={
          name
            ? gt(
                "Nothing is coming in from {name}. Pick the microphone you’re speaking into; recording carries on with it.",
                { name },
              )
            : gt("Pick the microphone you’re speaking into; recording carries on with it.")
        }
        device={check.device ?? device}
        deviceNote={gt("Silent")}
        footnote={gt("The recording so far is kept.")}
        triggerText={gt("Pick a mic")}
        onPick={(deviceId) => switchTo?.(deviceId)}
      />
    </>
  );
}

/**
 * The error pill's action after a recording heard nothing: the microphone list, open on its own
 * for "No speech", where picking saves the microphone and records again on it.
 */
export function EndedMicrophonePicker(props: {
  readonly required: boolean;
  readonly compact: boolean;
  readonly disabled: boolean;
  readonly title: string;
  readonly onRecordAgain: () => void;
}) {
  const gt = useGT();
  const { device } = useMicrophoneCheck();
  const name = device?.label ?? "";
  return (
    <MicrophonePicker
      required={props.required}
      compact={props.compact}
      disabled={props.disabled}
      title={props.title}
      description={
        name
          ? gt(
              "Nothing was heard from {name}. Pick the microphone you’re speaking into, and recording starts again on it.",
              { name },
            )
          : gt("Pick the microphone you’re speaking into, and recording starts again on it.")
      }
      device={device}
      deviceNote={gt("Nothing heard")}
      triggerText={gt("Record again")}
      onPick={() => props.onRecordAgain()}
    />
  );
}
