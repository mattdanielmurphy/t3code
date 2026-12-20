import { useGT } from "gt-react";
import { useRef, useState } from "react";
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
import { Textarea } from "../ui/textarea";

export function SentMessageCorrectionDialog({
  originalText,
  onSend,
  onClose,
}: {
  originalText: string;
  onSend: (text: string) => Promise<void>;
  onClose: () => void;
}) {
  const gt = useGT();
  const [text, setText] = useState(originalText);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const changed = text.trim() !== "" && text.trim() !== originalText.trim();
  const send = async () => {
    if (inFlight.current || !changed) return;
    inFlight.current = true;
    setSending(true);
    setError(false);
    try {
      await onSend(text.trim());
      onClose();
    } catch {
      setError(true);
    }
    inFlight.current = false;
    setSending(false);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !inFlight.current) onClose();
      }}
    >
      <DialogPopup showCloseButton={false} initialFocus={input}>
        <DialogHeader>
          <DialogTitle>{gt("Edit message")}</DialogTitle>
          <DialogDescription>
            {gt("Your correction will be sent as a follow-up in this thread.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Textarea
            ref={input}
            rows={5}
            aria-label={gt("Corrected message")}
            value={text}
            readOnly={sending}
            onChange={(event) => setText(event.target.value)}
          />
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {gt("Could not send the correction. Try again.")}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
            {gt("Cancel")}
          </Button>
          <Button type="button" disabled={sending || !changed} onClick={() => void send()}>
            {gt("Send correction")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
