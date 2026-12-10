import { useEffect, useState } from "react";
import { useGT } from "gt-react";

import { Badge } from "../web/src/components/ui/badge";
import { type ServedWebStamp, fetchStamp, isAlphaWindow } from "./useWebUpdate";
import { webBuildLabel } from "./webLane";

/** Marks the alpha window under the sidebar header with the build it shows. */
export function AlphaTag() {
  const gt = useGT();
  const [served, setServed] = useState<ServedWebStamp | null>(null);
  const alpha = isAlphaWindow();
  useEffect(() => {
    if (!alpha) return;
    let disposed = false;
    void fetchStamp().then((stamp) => {
      if (!disposed && stamp) setServed(stamp);
    });
    return () => {
      disposed = true;
    };
  }, [alpha]);
  if (!alpha) return null;
  const label = served ? webBuildLabel(served) : undefined;
  const built = label?.split(" · ")[0];
  return (
    <div className="flex px-3 pb-1">
      <Badge size="sm" title={label} variant={served?.sameAsStable ? "secondary" : "info"}>
        {served?.sameAsStable
          ? gt("Alpha · same as stable")
          : built
            ? gt("Alpha · {built}", { built })
            : gt("Alpha")}
      </Badge>
    </div>
  );
}
