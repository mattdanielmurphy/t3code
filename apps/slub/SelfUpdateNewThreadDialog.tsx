import { T } from "gt-react";
import { useRef } from "react";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../web/src/components/ui/alert-dialog";
import { Button } from "../web/src/components/ui/button";
import type { useSelfUpdatePoll } from "./useSelfUpdate";

export function SelfUpdateNewThreadDialog({
  decide,
}: {
  readonly decide: ReturnType<typeof useSelfUpdatePoll>;
}) {
  const startAnywayRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      open={decide !== null}
      onOpenChange={(open) => {
        if (!open) decide?.("cancel");
      }}
    >
      <AlertDialogPopup initialFocus={startAnywayRef}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Restart before starting a thread?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>A Slub Code update is ready to install.</T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button ref={startAnywayRef} variant="outline" onClick={() => decide?.("start")}>
            <T>Start anyway</T>
          </Button>
          <Button onClick={() => decide?.("restart")}>
            <T>Restart</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
