import type { ComponentProps } from "react";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useCopyToClipboard } from "../web/src/hooks/useCopyToClipboard";
import { Button } from "../web/src/components/ui/button";
import { reportMarkdownActionFailure } from "../web/src/components/chat/markdownActionFailure";

export function InlineCode({
  children,
  text,
  ...props
}: ComponentProps<"code"> & { text: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1200,
    onError: (cause) => reportMarkdownActionFailure({ operation: "copy-inline-code" }, cause),
  });
  const label = isCopied ? gt("Copied") : gt("Copy code");
  return (
    <span className="group/slub-inline-code relative">
      <code {...props}>{children}</code>
      <span
        data-markdown-copy=""
        className="absolute end-0 top-1/2 z-10 -translate-y-1/2 rounded bg-secondary opacity-0 select-none group-hover/slub-inline-code:opacity-100 group-focus-within/slub-inline-code:opacity-100"
      >
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={label}
          onClick={() => copyToClipboard(text)}
        >
          {isCopied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
        </Button>
      </span>
    </span>
  );
}
