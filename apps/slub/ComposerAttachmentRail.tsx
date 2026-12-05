import type { ReactNode } from "react";

export function ComposerAttachmentRail(props: {
  readonly action: ReactNode;
  readonly queued: ReactNode;
  readonly media: ReactNode;
  readonly files: ReactNode;
}) {
  return (
    <>
      {props.action !== null ? (
        <div className="absolute start-2 top-2.5 z-1 flex flex-col rounded-lg border border-border/60 bg-background/50 @min-[62rem]/slub-composer-lane:top-auto @min-[62rem]/slub-composer-lane:bottom-2">
          {props.action}
        </div>
      ) : null}
      {props.queued !== null || props.media !== null || props.files !== null ? (
        <div
          data-slub-composer-attachments="true"
          className="mb-2 max-h-24 min-w-0 overflow-y-auto overscroll-contain rounded-xl border border-border/60 bg-card p-2 [&>*:last-child]:mb-0 @min-[62rem]/slub-composer-lane:absolute @min-[62rem]/slub-composer-lane:end-full @min-[62rem]/slub-composer-lane:bottom-0 @min-[62rem]/slub-composer-lane:me-2 @min-[62rem]/slub-composer-lane:mb-0 @min-[62rem]/slub-composer-lane:max-h-[min(13rem,30vh)] @min-[62rem]/slub-composer-lane:w-max @min-[62rem]/slub-composer-lane:max-w-48 @min-[62rem]/slub-composer-lane:shadow-xs"
        >
          {props.queued}
          {props.media}
          {props.files}
        </div>
      ) : null}
    </>
  );
}
