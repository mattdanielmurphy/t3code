import { useEffect, useState } from "react";
import { useGT } from "gt-react";

import { Badge } from "../web/src/components/ui/badge";
import { type ServedWebStamp, fetchStamp, isAlphaWindow } from "./useWebUpdate";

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
  const built = served?.stamp.split(" · ")[0];
  return (
    <div className="flex px-3 pb-1">
      <Badge size="sm" title={served?.stamp} variant={served?.sameAsStable ? "secondary" : "info"}>
        {served?.sameAsStable
          ? gt("Alpha · same as stable")
          : built
            ? gt("Alpha · {built}", { built })
            : gt("Alpha")}
      </Badge>
    </div>
  );
}
