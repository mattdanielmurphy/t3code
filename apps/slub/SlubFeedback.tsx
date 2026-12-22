import { EnvironmentId, PRIMARY_LOCAL_ENVIRONMENT_ID } from "@t3tools/contracts";
import { useParams } from "@tanstack/react-router";
import { ChevronDownIcon, ImagePlusIcon, MessageSquarePlusIcon, XIcon } from "lucide-react";
import {
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { APP_VERSION } from "../web/src/branding";
import { SettingResetButton, SettingsRow } from "../web/src/components/settings/settingsLayout";
import { useSearchableSetting } from "../web/src/components/settings/settingsSearch";
import { Button } from "../web/src/components/ui/button";
import { Kbd } from "../web/src/components/ui/kbd";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../web/src/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../web/src/components/ui/popover";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { toastManager } from "../web/src/components/ui/toast";
import { Toggle } from "../web/src/components/ui/toggle";
import { contextMenuSourceOf } from "../web/src/contextMenuSource";
import { isElectron } from "../web/src/env";
import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../web/src/hooks/useSettings";
import { readLocalApi } from "../web/src/localApi";
import { readPrimaryEnvironmentId } from "../web/src/state/environments";
import { resolveThreadRouteTarget } from "../web/src/threadRoutes";
import { SlubTextArea, useTextAreaSubmit } from "./TextArea";
import { openAsanaSetup } from "./AsanaBoard";
import type { SlubFeedbackImage } from "./asanaContract.ts";
import { asanaCall } from "./asanaStore.ts";
import {
  TOOLBAR_ITEMS,
  isDefaultToolbar,
  resolveToolbarVisibility,
  setToolbarItem,
  type ToolbarItemId,
  type ToolbarSettings,
  type ToolbarVisibility,
} from "./toolbarItems.ts";

// ── Toolbar visibility ──────────────────────────────────────────────────────────────────────

// The setting is added to the client settings schema by the overlay at build time, so the
// unmodified source this file typechecks against does not know it yet.
const readToolbar = (settings: unknown) => resolveToolbarVisibility(settings as ToolbarSettings);

export function useSlubToolbarVisibility(): ToolbarVisibility {
  return useClientSettings(readToolbar);
}

function showToolbarItem(id: ToolbarItemId, visible: boolean): void {
  const next = setToolbarItem(getClientSettings() as unknown as ToolbarSettings, id, visible);
  void updateClientSettings({ slubToolbarItems: next } as never);
}

function resetToolbar(): void {
  void updateClientSettings({ slubToolbarItems: {} } as never);
}

/**
 * Right-clicking the toolbar lists its icons with checkmarks, like a macOS toolbar. The web build
 * has no native menu, so there the Settings row is the way in.
 */
export function openToolbarContextMenu(event: ReactMouseEvent): void {
  const api = readLocalApi();
  if (!api) return;
  event.preventDefault();
  const visibility = resolveToolbarVisibility(getClientSettings() as unknown as ToolbarSettings);
  void api.contextMenu
    .show(
      [
        { id: "header", label: "Show in toolbar", header: true, disabled: true },
        ...TOOLBAR_ITEMS.map((item) => ({
          id: item.id,
          label: item.label,
          checked: visibility[item.id],
        })),
        {
          id: "reset",
          label: "Reset to default",
          separatorBefore: true,
          disabled: isDefaultToolbar(visibility),
        },
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    )
    .then((action) => {
      if (action === null || action === undefined || action === "header") return;
      if (action === "reset") return resetToolbar();
      const item = TOOLBAR_ITEMS.find((candidate) => candidate.id === action);
      if (item !== undefined) showToolbarItem(item.id, !visibility[item.id]);
    });
}

/** The Settings → Display row that picks the toolbar's icons. */
export function SlubToolbarSetting() {
  const searchableSetting = useSearchableSetting() as (id: string) => { id: string; title: string };
  const visibility = useSlubToolbarVisibility();
  const enabled = TOOLBAR_ITEMS.filter((item) => visibility[item.id]).length;
  return (
    <SettingsRow
      // The overlay adds this row to settings search, which the unmodified source does not know.
      {...searchableSetting("slub-toolbar")}
      description={`Choose which icons the top-right toolbar shows.${isElectron ? " You can also right-click the toolbar." : ""} Hidden panels still open with their shortcuts.`}
      resetAction={
        isDefaultToolbar(visibility) ? null : (
          <SettingResetButton ariaLabel="Reset toolbar to default" onClick={resetToolbar} />
        )
      }
      control={
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between sm:w-40"
                aria-label={`Toolbar: ${enabled} of ${TOOLBAR_ITEMS.length} shown`}
              />
            }
          >
            {enabled} of {TOOLBAR_ITEMS.length} shown
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>Show in toolbar</MenuGroupLabel>
              {TOOLBAR_ITEMS.map((item) => (
                <MenuCheckboxItem
                  key={item.id}
                  checked={visibility[item.id]}
                  onCheckedChange={(checked) => showToolbarItem(item.id, Boolean(checked))}
                >
                  {item.label}
                </MenuCheckboxItem>
              ))}
            </MenuGroup>
            <MenuSeparator />
            <MenuItem disabled={isDefaultToolbar(visibility)} onClick={resetToolbar}>
              Reset to default
            </MenuItem>
          </MenuPopup>
        </Menu>
      }
    />
  );
}

// ── Feedback ────────────────────────────────────────────────────────────────────────────────

type PendingImage = SlubFeedbackImage & { readonly previewUrl: string };

/** Big retina screenshots shrink to this width so the upload stays small. */
const MAX_IMAGE_WIDTH = 2400;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** Reads an image file, shrinking a very wide one. Null when it is not an image. */
async function readImage(file: File): Promise<PendingImage | null> {
  if (!file.type.startsWith("image/")) return null;
  let blob: Blob = file;
  let mimeType = file.type;
  try {
    const bitmap = await createImageBitmap(file);
    if (bitmap.width > MAX_IMAGE_WIDTH) {
      const scale = MAX_IMAGE_WIDTH / bitmap.width;
      const canvas = new OffscreenCanvas(MAX_IMAGE_WIDTH, Math.round(bitmap.height * scale));
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      blob = await canvas.convertToBlob({ type: "image/png" });
      mimeType = "image/png";
    }
    bitmap.close();
  } catch {
    // An image the browser cannot decode still uploads as it is.
  }
  if (blob.size > MAX_IMAGE_BYTES) return null;
  const extension = mimeType.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return {
    name: file.name && file.name !== "image.png" ? file.name : `screenshot-${stamp}.${extension}`,
    mimeType,
    base64: await blobToBase64(blob),
    previewUrl: URL.createObjectURL(blob),
  };
}

function firstImageFile(items: DataTransferItemList | null | undefined): File | null {
  for (const item of items ?? []) {
    if (item.kind === "file" && item.type.startsWith("image/")) return item.getAsFile();
  }
  return null;
}

type FeedbackTarget =
  | { readonly status: "checking" }
  | { readonly status: "ready" }
  | { readonly status: "setup"; readonly message: string };

/**
 * The toolbar's Feedback button: a small box that files a note, and a pasted or dropped
 * screenshot, as a card on the Asana feedback board. The text stays if the box closes unsent.
 */
export function SlubFeedbackButton() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [image, setImage] = useState<PendingImage | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<FeedbackTarget>({ status: "checking" });
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const route = resolveThreadRouteTarget(useParams({ strict: false }));

  const checkTarget = async () => {
    const environmentId = readPrimaryEnvironmentId();
    if (environmentId === null) {
      return setTarget({ status: "setup", message: "Slub Code is not connected to its server." });
    }
    const outcome = await asanaCall(environmentId, { action: "state" });
    if (!outcome.ok) return setTarget({ status: "setup", message: outcome.message });
    const { connected, tokenRejected, feedbackBoardUrl } = outcome.result;
    if (!connected || tokenRejected) {
      return setTarget({ status: "setup", message: "Connect Asana to send feedback." });
    }
    if (feedbackBoardUrl === null) {
      return setTarget({ status: "setup", message: "Pick the Asana board feedback goes to." });
    }
    setTarget({ status: "ready" });
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setError(null);
      void checkTarget();
    }
  };

  const attach = async (file: File | null) => {
    if (file === null) return;
    const read = await readImage(file);
    if (read === null) return setError("That file is not an image, or it is over 10 MB.");
    if (image !== null) URL.revokeObjectURL(image.previewUrl);
    setImage(read);
    setError(null);
  };

  const clearImage = () => {
    if (image !== null) URL.revokeObjectURL(image.previewUrl);
    setImage(null);
  };

  const { handleRef, submit: send } = useTextAreaSubmit(async (final) => {
    const environmentId = readPrimaryEnvironmentId();
    if (environmentId === null || target.status !== "ready" || final.trim() === "" || sending)
      return;
    setSending(true);
    setError(null);
    const threadId =
      route?.kind === "server" && route.threadRef.environmentId === environmentId
        ? route.threadRef.threadId
        : undefined;
    const outcome = await asanaCall(environmentId, {
      action: "feedback",
      text: final,
      context: `Slub Code ${APP_VERSION} · ${isElectron ? "desktop" : "web"} · ${window.innerWidth}×${window.innerHeight}`,
      ...(threadId === undefined ? {} : { threadId }),
      ...(image === null
        ? {}
        : { image: { name: image.name, mimeType: image.mimeType, base64: image.base64 } }),
    });
    setSending(false);
    if (!outcome.ok) return setError(outcome.message);
    const card = outcome.result.card;
    setText("");
    clearImage();
    setOpen(false);
    toastManager.add({
      type: "success",
      title: "Sent to Asana",
      ...(card === null ? {} : { description: card.name }),
      ...(card === null
        ? {}
        : {
            actionProps: {
              children: "Open card",
              onClick: () => {
                const api = readLocalApi();
                if (api) void api.shell.openExternal(card.url);
                else window.open(card.url, "_blank", "noopener,noreferrer");
              },
            },
          }),
    });
  });

  const onPaste = (event: ReactClipboardEvent) => {
    const file = firstImageFile(event.clipboardData?.items);
    if (file === null) return;
    event.preventDefault();
    event.stopPropagation();
    void attach(file);
  };

  const onDrop = (event: ReactDragEvent) => {
    setDragging(false);
    const file = firstImageFile(event.dataTransfer?.items);
    if (file === null) return;
    event.preventDefault();
    event.stopPropagation();
    void attach(file);
  };

  const trigger = (
    <Toggle
      className="shrink-0 [-webkit-app-region:no-drag]"
      pressed={open}
      aria-label="Send feedback"
      data-slub-feedback-button
      variant="ghost"
      size="sm"
    >
      <MessageSquarePlusIcon className="size-4" />
    </Toggle>
  );

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label="Send feedback or an idea to Asana"
        side="bottom"
      >
        <PopoverTrigger render={trigger} />
      </SharedTooltipTrigger>
      <PopoverPopup align="end" width="lg" padding="compact">
        <div
          className="flex flex-col gap-2"
          data-slub-feedback
          onDragOver={(event) => {
            if (firstImageFile(event.dataTransfer?.items) === null) return;
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDropCapture={onDrop}
          onPasteCapture={onPaste}
        >
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-medium text-sm">Feedback</p>
            <p className="text-muted-foreground text-xs">Goes to Asana as a card</p>
          </div>
          {target.status === "setup" ? (
            <div className="flex items-center justify-between gap-2 rounded-md bg-muted/60 px-2.5 py-2 text-sm">
              <span className="text-muted-foreground">{target.message}</span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  openAsanaSetup(null, null);
                }}
              >
                Set up
              </Button>
            </div>
          ) : null}
          <SlubTextArea
            autoFocus
            variant="comment"
            editorTestId="slub-feedback"
            ariaLabel="Feedback"
            placeholder="An idea, a bug, anything. Paste or drop a screenshot too."
            environmentId={
              readPrimaryEnvironmentId() ?? EnvironmentId.make(PRIMARY_LOCAL_ENVIRONMENT_ID)
            }
            ownerKey="slub-feedback"
            predictionHistory={() => ""}
            className={dragging ? "rounded-lg ring-[3px] ring-ring/24" : undefined}
            value={text}
            disabled={sending}
            onChange={setText}
            handleRef={handleRef}
            enter="submit"
            onSubmit={send}
            onCancel={() => setOpen(false)}
          />
          {image === null ? null : (
            <div className="relative self-start">
              <img
                src={image.previewUrl}
                alt="Screenshot to attach"
                className="max-h-28 max-w-full rounded-md border object-contain"
              />
              <Button
                size="icon-xs"
                variant="secondary"
                aria-label="Remove screenshot"
                className="absolute top-1 right-1"
                onClick={clearImage}
              >
                <XIcon />
              </Button>
            </div>
          )}
          {error === null ? null : (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => fileInputRef.current?.click()}
              disabled={sending}
            >
              <ImagePlusIcon />
              {image === null ? "Add screenshot" : "Replace screenshot"}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                void attach(event.currentTarget.files?.[0] ?? null);
                event.currentTarget.value = "";
              }}
            />
            <div className="flex items-center gap-2">
              <span className="hidden text-muted-foreground text-xs sm:inline">
                <Kbd>↩</Kbd> send · <Kbd>⇧↩</Kbd> new line
              </span>
              <Button
                size="xs"
                onClick={send}
                disabled={sending || text.trim() === "" || target.status !== "ready"}
              >
                {sending ? "Sending…" : "Send"}
              </Button>
            </div>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
