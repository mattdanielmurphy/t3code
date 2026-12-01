import { useGT } from "gt-react";

/** What Auto picked for a sent prompt, shown small under the message. */
export function AutoEffortLabel(props: { level: string }) {
  const gt = useGT();
  return (
    <div className="flex justify-end px-1 pb-1 text-[11px] text-muted-foreground">
      {gt("auto · {level}", { level: props.level })}
    </div>
  );
}
