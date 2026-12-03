import type { ComponentProps } from "react";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useCopyToClipboard } from "../web/src/hooks/useCopyToClipboard";
import { Button } from "../web/src/components/ui/button";
import { reportMarkdownActionFailure } from "../web/src/components/chat/markdownActionFailure";
import { isRunnableCommandLanguage } from "../web/src/components/chat/MarkdownCodeBlock.logic";

// Inline code alone on its line is how agents hand over a command, so a lowercase program name
// with shell-looking arguments (a flag, quote, path or variable) counts, not just the common CLIs
// the fenced-block check knows. A plain phrase like `a value` stays text.
const STANDALONE_COMMAND = /^(?:~|\.{1,2})?\/?[a-z][\w.@/-]*\s+(?:.*\s)?["'~$./-]/;

export function isStandaloneInlineCommand(text: string): boolean {
  return (
    !text.includes("\n") &&
    (isRunnableCommandLanguage("text", text) || STANDALONE_COMMAND.test(text))
  );
}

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
        className="absolute end-0 bottom-full z-10 rounded bg-secondary opacity-0 select-none group-hover/slub-inline-code:opacity-100 group-focus-within/slub-inline-code:opacity-100"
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
