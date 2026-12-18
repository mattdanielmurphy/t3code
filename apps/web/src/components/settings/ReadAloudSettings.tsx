import { useEffect, useId, useState } from "react";
import { T, useGT } from "gt-react";
import type { EnvironmentId, ServerSettingsPatch } from "@t3tools/contracts";
import { AuthSettingsWriteScope, CloudSpeechApiKey } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { getTextToSpeechKeys, setTextToSpeechKey } from "@t3tools/client-runtime/voice-input";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { persistClientSettingsPatch, useClientSettings } from "../../hooks/useSettings";
import { autoReadPaused, snoozeReadAloud } from "../../readAloud";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../ui/select";
import { SecretInput } from "./SecretInput";

function ReadAloudSnooze() {
  const settings = useClientSettings();
  const [now, setNow] = useState(Date.now);
  const until = settings.readAloudSnoozedUntil;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expires the persisted timed snooze without requiring another interaction
  useEffect(() => {
    if (until === null || until === 0 || until <= Date.now()) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(until - Date.now(), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [until]);
  const paused = autoReadPaused(until, now);
  return (
    <div className="flex flex-wrap gap-2">
      {paused ? (
        <Button size="sm" variant="outline" onClick={() => snoozeReadAloud("resume")}>
          <T>Resume auto-read</T>
        </Button>
      ) : (
        <>
          <Button size="sm" variant="outline" onClick={() => snoozeReadAloud("hour")}>
            <T>Pause auto-read for 1 hour</T>
          </Button>
          <Button size="sm" variant="outline" onClick={() => snoozeReadAloud("forever")}>
            <T>Pause until I turn it back on</T>
          </Button>
        </>
      )}
    </div>
  );
}

const isApiKey = Schema.is(CloudSpeechApiKey);
const voices = [
  { id: "beatrice_32", name: "Beatrice" },
  { id: "marian", name: "Marian" },
  { id: "douglas", name: "Douglas" },
];

export function ReadAloudControls({ environmentId }: { environmentId: EnvironmentId | null }) {
  const gt = useGT();
  const id = useId();
  const client = useClientSettings();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const settings = presentation?.serverConfig?.settings;
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const voice = settings?.readAloudVoiceId ?? "beatrice_32";
  const rate = settings?.readAloudRate ?? 1.15;
  const known = voices.find((entry) => entry.id === voice);
  const [customOpen, setCustomOpen] = useState(false);
  const save = (patch: ServerSettingsPatch) => {
    if (environmentId && canManage) void update({ environmentId, input: { patch } });
  };
  return (
    <>
      <Label htmlFor={`${id}-voice`}>
        <T>Voice</T>
      </Label>
      <Select
        value={voice}
        onValueChange={(value) => {
          setCustomOpen(value === "custom");
          if (value && value !== "custom") save({ readAloudVoiceId: value });
        }}
        disabled={!canManage}
      >
        <SelectTrigger id={`${id}-voice`} size="sm">
          <SelectValue>{known?.name ?? voice}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {voices.map((entry) => (
            <SelectItem key={entry.id} value={entry.id}>
              {entry.name}
            </SelectItem>
          ))}
          <SelectItem value="custom">
            <T>Custom voice ID</T>
          </SelectItem>
        </SelectPopup>
      </Select>
      {(customOpen || !known) && (
        <Input
          key={voice}
          aria-label={gt("Custom voice ID")}
          defaultValue={voice}
          disabled={!canManage}
          maxLength={160}
          onBlur={(event) => {
            const value = event.target.value.trim();
            if (value && value !== voice) save({ readAloudVoiceId: value });
          }}
        />
      )}
      <Label htmlFor={`${id}-rate`}>
        <T>Speed</T>
      </Label>
      <Input
        key={rate}
        id={`${id}-rate`}
        type="number"
        min={0.5}
        max={2}
        step={0.05}
        defaultValue={rate}
        disabled={!canManage}
        onBlur={(event) => {
          const value = Number(event.target.value);
          if (Number.isFinite(value) && value >= 0.5 && value <= 2 && value !== rate)
            save({ readAloudRate: value });
        }}
      />
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`${id}-auto`}>
          <T>Read replies aloud automatically</T>
        </Label>
        <Switch
          id={`${id}-auto`}
          checked={client.readAloudAutomatically}
          onCheckedChange={(value) => {
            void persistClientSettingsPatch({ readAloudAutomatically: value });
          }}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={`${id}-first`}>
          <T>Stop after the first paragraph</T>
        </Label>
        <Switch
          id={`${id}-first`}
          checked={client.readAloudFirstParagraphOnly}
          disabled={!client.readAloudAutomatically}
          onCheckedChange={(value) => {
            void persistClientSettingsPatch({ readAloudFirstParagraphOnly: value });
          }}
        />
      </div>
      <ReadAloudSnooze />
    </>
  );
}

export function ReadAloudSettings({ environmentId }: { environmentId: EnvironmentId | null }) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [configured, setConfigured] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads credential presence from the selected environment without exposing the key
  useEffect(() => {
    const controller = new AbortController();
    if (prepared)
      void runEnvironmentSpeech(getTextToSpeechKeys(prepared), { signal: controller.signal }).then(
        (value) => setConfigured(value.speechify),
        () => {
          if (!controller.signal.aborted) setError(gt("Couldn’t check the Speechify key."));
        },
      );
    return () => controller.abort();
  }, [prepared, gt]);
  const save = async (value: string | null) => {
    if (!prepared || busy || !canManage) return;
    setBusy(true);
    setError("");
    try {
      await runEnvironmentSpeech(setTextToSpeechKey(prepared, value));
      setConfigured(value !== null);
      setKey("");
    } catch {
      setError(gt("Couldn’t save the Speechify key."));
    }
    setBusy(false);
  };
  return (
    <div className="grid max-w-lg gap-3 p-4">
      <p className="text-sm text-muted-foreground">
        <T>
          Reply text is sent to Speechify using the key saved on this environment. Automatic reading
          applies only to replies you request from this device.
        </T>
      </p>
      <Label htmlFor="read-aloud-speechify-key">
        <T>Speechify API key</T>
      </Label>
      <SecretInput
        id="read-aloud-speechify-key"
        value={key}
        configured={configured}
        disabled={!canManage || busy || !prepared}
        maxLength={4096}
        onChange={(event) => setKey(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!prepared || !canManage || busy || !isApiKey(key)}
          onClick={() => void save(key)}
        >
          <T>Save key</T>
        </Button>
        {configured && (
          <Button
            size="sm"
            variant="ghost"
            disabled={!canManage || busy}
            onClick={() => void save(null)}
          >
            <T>Remove key</T>
          </Button>
        )}
        <a
          href="https://platform.speechify.ai/api-keys"
          target="_blank"
          rel="noreferrer"
          className="text-sm underline"
        >
          <T>Get a Speechify API key</T>
        </a>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <ReadAloudControls environmentId={environmentId} />
    </div>
  );
}
