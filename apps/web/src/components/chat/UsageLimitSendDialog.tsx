import { usageProviderName, type UsageLimitPrompt } from "@t3tools/shared/usageLimits";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

export function UsageLimitSendDialog({ prompt }: { prompt: UsageLimitPrompt }) {
  const gt = useGT();
  const { automatic, seconds } = prompt;
  const [picking, setPicking] = useState(!automatic);
  const source = usageProviderName(prompt.provider);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) prompt.cancel();
      }}
    >
      <DialogPopup onPointerDownCapture={prompt.pause} onKeyDownCapture={prompt.pause}>
        <DialogHeader>
          <DialogTitle>{gt("{provider} is out of quota", { provider: source })}</DialogTitle>
          <DialogDescription aria-live="polite">
            {automatic && seconds !== null
              ? gt("Falling back to {provider} · {model} in {seconds}s…", {
                  provider: usageProviderName(automatic.provider),
                  model: automatic.label,
                  seconds,
                })
              : prompt.alternatives.length
                ? gt("Choose a model or wait for {provider}.", { provider: source })
                : gt("No other model is available. You can queue this message until usage resets.")}
          </DialogDescription>
        </DialogHeader>
        {picking && prompt.alternatives.length > 0 && (
          <DialogPanel>
            <div className="flex flex-col gap-1">
              {prompt.alternatives.map((option) => (
                <Button
                  key={JSON.stringify([option.selection.instanceId, option.selection.model])}
                  variant="ghost"
                  className="h-auto justify-start whitespace-normal text-left wrap-anywhere"
                  onClick={() => prompt.choose(option)}
                >
                  {usageProviderName(option.provider)} · {option.label}
                </Button>
              ))}
            </div>
          </DialogPanel>
        )}
        <DialogFooter className="flex-wrap">
          <Button variant="ghost" onClick={prompt.cancel}>
            <T>Cancel</T>
          </Button>
          <Button variant="outline" className="h-auto whitespace-normal" onClick={prompt.wait}>
            {gt("Wait for {provider}", { provider: source })}
          </Button>
          {!picking && (
            <Button
              onClick={() => {
                prompt.pause();
                setPicking(true);
              }}
            >
              <T>Choose model</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
