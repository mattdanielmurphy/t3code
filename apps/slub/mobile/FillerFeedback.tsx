import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";
import { applyFiller, observeFiller, type MobileCue } from "../../../slub/mobileFillerContract";
import type { ComposerEditorSelection } from "../components/ComposerEditor";
import { Button } from "../components/ui/Button";
import { mobilePreferencesAtom } from "../state/preferences";

export function useFillerFeedback(input: {
  ownerKey: string;
  text: string;
  selection: ComposerEditorSelection;
  read: () => string | null;
  write: (value: string) => void;
  select: (selection: ComposerEditorSelection) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const enabled = AsyncResult.isSuccess(preferences) && preferences.value.flagIThink === true;
  const [cue, setCue] = useState<MobileCue | null>(null);
  // Two transcript writes can land before React renders the first.
  const pending = useRef<MobileCue | null>(null);
  const show = (next: MobileCue | null) => {
    if (pending.current === next) return;
    pending.current = next;
    setCue(next);
  };
  const [owner, setOwner] = useState(input.ownerKey);
  if (owner !== input.ownerKey) setOwner(input.ownerKey);
  if (cue && (!enabled || owner !== input.ownerKey || cue.text !== input.text)) setCue(null);

  // Invalidate actions retained by native press handlers after a reset or navigation.
  useLayoutEffect(() => {
    pending.current = cue;
    return () => {
      pending.current = null;
    };
  }, [cue]);

  const onTextChange = (before: string, text: string) => {
    if (!enabled || input.disabled || before === text) return;
    const change = observeFiller(before, text, pending.current);
    show(change.cue);
    if (change.tap) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };
  const apply = () => {
    if (!enabled || input.disabled || !cue || pending.current !== cue) return;
    const next = applyFiller(cue, input.read(), input.selection);
    show(next?.cue ?? null);
    if (!next) return;
    input.write(next.text);
    input.select(next.selection);
  };
  const controls =
    cue && !input.disabled ? (
      <View className="flex-row flex-wrap items-center">
        <Button
          size="compact"
          tone="text"
          label={cue.kind === "offer" ? gt("Remove “I think”") : gt("Undo removal")}
          onPress={apply}
        />
        <Button
          size="compact"
          tone="text"
          label={cue.kind === "offer" ? gt("Keep") : gt("Dismiss")}
          onPress={() => show(null)}
        />
      </View>
    ) : null;
  return { onTextChange, controls };
}
