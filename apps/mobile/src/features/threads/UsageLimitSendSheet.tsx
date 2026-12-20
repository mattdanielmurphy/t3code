import type { ModelSelection, ProjectId, ServerConfig } from "@t3tools/contracts";
import {
  planUsageLimitSend,
  requestUsageLimitChoice,
  usageProviderName,
  type UsageLimitPrompt,
} from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { Sheet } from "../../components/ui/Sheet";

export function useUsageLimitChoice(key: string | null) {
  const [prompt, setPrompt] = useState<UsageLimitPrompt | null>(null);
  const pending = useRef<{ key: string | null; cancel: () => void } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stop the old draft's timer before it can send from another screen
  useLayoutEffect(
    () => () => {
      if (pending.current?.key === key) pending.current.cancel();
    },
    [key],
  );
  const check = (
    selection: ModelSelection,
    config: ServerConfig | null | undefined,
    projectId: ProjectId,
    canSwitch: boolean,
    lastLimitReset?: string | null,
  ) => {
    if (pending.current) return Promise.resolve(null);
    if (!config) return null;
    const plan = planUsageLimitSend({
      selection,
      providers: config.providers,
      settings: config.settings,
      managedPolicy: config.managedPolicy,
      projectId,
      canSwitch,
      lastLimitReset,
      now: Date.now(),
    });
    return (
      plan &&
      requestUsageLimitChoice(plan, (next) => {
        pending.current = next && { key, cancel: next.cancel };
        setPrompt(next);
      })
    );
  };
  return { prompt, check };
}

export function UsageLimitSendSheet({ prompt }: { prompt: UsageLimitPrompt }) {
  const gt = useGT();
  const source = usageProviderName(prompt.provider);
  const { automatic, seconds } = prompt;
  const [picking, setPicking] = useState(!automatic);
  return (
    <Sheet title={gt("{provider} is out of quota", { provider: source })} onClose={prompt.cancel}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" onTouchStart={prompt.pause}>
        {automatic && !picking ? (
          <ListActionRow
            label={gt("Choose model")}
            description={
              seconds === null
                ? gt("Automatic send paused.")
                : gt("Falling back to {provider} · {model} in {seconds}s…", {
                    provider: usageProviderName(automatic.provider),
                    model: automatic.label,
                    seconds,
                  })
            }
            onPress={() => {
              prompt.pause();
              setPicking(true);
            }}
          />
        ) : null}
        <ListActionRow
          label={gt("Wait for {provider}", { provider: source })}
          description={gt("Queue this message until usage resets.")}
          onPress={prompt.wait}
        />
        <ListActionRow label={gt("Cancel")} onPress={prompt.cancel} />
        {picking &&
          prompt.alternatives.map((option) => (
            <ListActionRow
              key={JSON.stringify([option.selection.instanceId, option.selection.model])}
              label={option.label}
              description={usageProviderName(option.provider)}
              onPress={() => prompt.choose(option)}
            />
          ))}
      </ScrollView>
    </Sheet>
  );
}
