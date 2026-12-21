import { keepModel, switchDetails, switchModel, switchTitle } from "./modelSwitchCopy";
import { Button } from "../web/src/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../web/src/components/ui/dialog";

export type ModelSwitchPrompt = {
  from: string;
  to: string;
  differentAccount: boolean;
  confirm: () => void;
  cancel: () => void;
};

export function ModelSwitchDialog({ prompt }: { prompt: ModelSwitchPrompt }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) prompt.cancel();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{switchTitle}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            You’re switching from {prompt.from} to {prompt.to}. This changes which model answers
            next.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3 text-sm">
          {switchDetails(prompt.differentAccount).map(({ heading, text }) => (
            <p key={heading}>
              <strong>{heading}. </strong>
              {text}
            </p>
          ))}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={prompt.cancel}>
            {keepModel}
          </Button>
          <Button onClick={prompt.confirm}>{switchModel}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
