import {
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type PreviewAnnotationPoint,
  type PreviewAnnotationRect,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  addStrokePoint,
  ANNOTATION_TOOLS,
  annotationToolForKey,
  normalizeRect,
  openStrokePath,
  startStroke,
  strokeBounds,
  type AnnotationTool,
  type StrokeGeometry,
} from "@t3tools/shared/annotationCanvas";
import {
  HTML_RENDER_COLUMN_WIDTH,
  type readDesignCanvasInput,
  type readHtmlRenderImageRequest,
} from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HandIcon,
  MinusIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { HtmlRenderCanvas } from "./HtmlRenderCanvas";
import { composerFloatingLayerProps } from "./composerEventScope";

type Size = { width: number; height: number };
type Point = PreviewAnnotationPoint;
type Rect = PreviewAnnotationRect;
type ImageRequest = NonNullable<ReturnType<typeof readHtmlRenderImageRequest>>;
type MarkShape =
  | { rect: Rect; kind: "region" | "point" }
  | { rect: Rect; kind: "stroke"; paths: string[]; points: Point[] };
type Mark = MarkShape & { id: number };
type View = { zoom: number; x: number; y: number };
type Drag =
  | { id: number; kind: "pan"; start: Point; view: View }
  | { id: number; kind: "marquee"; start: Point }
  | { id: number; kind: "draw"; geometry: StrokeGeometry; paths: string[] };

const FIT = { zoom: 1, x: 0, y: 0 };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

type CanvasDialogProps = {
  title: string;
  onClose: () => void;
} & (HtmlCanvasProps | DraftCanvasProps);

type HtmlCanvasProps = {
  draftImage?: never;
  src: string;
  htmlHeight: number;
  threadRef: ScopedThreadRef | undefined;
  initialBox: Rect | null;
  disabled: boolean;
  commenting: boolean;
  onComment: (anchor: string) => void;
  onCancelComment: () => void;
  renderComment: (afterSave: () => void, onCancel: () => void) => ReactNode;
};

type DraftCanvasProps = {
  draftImage: { src: string; name: string; mimeType: string };
  draftImageActions?: ReactNode;
  onSaveImage: (file: File) => boolean;
  disabled?: boolean;
  commenting?: false;
};

function annotatedImageBlob(
  image: HTMLImageElement,
  overlay: SVGSVGElement,
  marks: Mark[],
  scale: number,
) {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.drawImage(image, 0, 0);
  context.fillStyle = context.strokeStyle = getComputedStyle(overlay).color;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const mark of marks) {
    const { x, y, width, height } = mark.rect;
    if (mark.kind === "stroke") {
      context.lineWidth = 3 / scale;
      for (const path of mark.paths) context.stroke(new Path2D(path));
    } else if (mark.kind === "point") {
      context.beginPath();
      context.arc(x, y, 5 / scale, 0, 2 * Math.PI);
      context.fill();
    } else {
      context.globalAlpha = 0.1;
      context.fillRect(x, y, width, height);
      context.globalAlpha = 1;
      context.lineWidth = 2 / scale;
      context.strokeRect(x, y, width, height);
    }
  }
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
}

export function DesignCanvasDialog(props: CanvasDialogProps) {
  const gt = useGT();
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportNode, setViewportNode] = useState<HTMLDivElement | null>(null);
  const attachViewport = useStableCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    setViewportNode(node);
  });
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState(FIT);
  const [tool, setTool] = useState<AnnotationTool | "pan">("pan");
  const [space, setSpace] = useState(false);
  const drag = useRef<Drag | null>(null);
  const nextMarkId = useRef(1);
  const [draft, setDraft] = useState<MarkShape | null>(null);
  const [gallery, setGallery] = useState<ImageRequest | null>(null);
  const [imageSize, setImageSize] = useState<Size | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const htmlSize = {
    width: HTML_RENDER_COLUMN_WIDTH,
    height: props.draftImage ? 0 : props.htmlHeight,
  };
  const image = props.draftImage ?? gallery?.images[gallery.index];
  const size = image ? imageSize : htmlSize;
  const surfaceKey = gallery ? String(gallery.index) : "html";
  const [marks, setMarks] = useState<Record<string, Mark[]>>(() => {
    const box = props.draftImage ? null : props.initialBox;
    return box
      ? {
          html: [
            {
              kind: "region",
              id: 0,
              rect: {
                x: box.x * htmlSize.width,
                y: box.y * htmlSize.height,
                width: box.width * htmlSize.width,
                height: box.height * htmlSize.height,
              },
            },
          ],
        }
      : {};
  });
  const shown = marks[surfaceKey] ?? [];
  const setShown = (next: Mark[]) => setMarks((current) => ({ ...current, [surfaceKey]: next }));
  const addMark = (mark: MarkShape) => setShown([...shown, { ...mark, id: nextMarkId.current++ }]);
  const fit = size ? Math.min(viewport.width / size.width, viewport.height / size.height) : 0;
  const scale = fit * view.zoom;
  const selectingHtml = !image && tool === "select" && !space;
  const pan = tool === "pan" || space;
  const canAnnotate = !props.disabled && !props.commenting && !saving;

  const bounded = (next: View, bounds = viewport): View => {
    if (!size) return FIT;
    const nextScale = Math.min(bounds.width / size.width, bounds.height / size.height) * next.zoom;
    const maxX = Math.max(0, (bounds.width + size.width * nextScale) / 2 - 32);
    const maxY = Math.max(0, (bounds.height + size.height * nextScale) / 2 - 32);
    return { zoom: next.zoom, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
  };
  const zoomBy = (factor: number, anchor: Point = { x: 0, y: 0 }) => {
    setView((current) => {
      const zoom = clamp(current.zoom * factor, 0.25, 16);
      const ratio = zoom / current.zoom;
      return bounded({
        zoom,
        x: anchor.x + (current.x - anchor.x) * ratio,
        y: anchor.y + (current.y - anchor.y) * ratio,
      });
    });
  };
  const handleWheel = (
    event: Pick<WheelEvent, "clientX" | "clientY" | "deltaX" | "deltaY" | "deltaMode" | "ctrlKey">,
    bounds: DOMRect,
  ) => {
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
    if (event.ctrlKey) {
      zoomBy(Math.exp(-event.deltaY * unit * 0.01), {
        x: event.clientX - bounds.left - bounds.width / 2,
        y: event.clientY - bounds.top - bounds.height / 2,
      });
    } else {
      setView((current) =>
        bounded({
          ...current,
          x: current.x - event.deltaX * unit,
          y: current.y - event.deltaY * unit,
        }),
      );
    }
  };
  const wheelViewport = useEffectEvent(handleWheel);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the viewport and installs a non-passive wheel listener for pinch and pan
  useLayoutEffect(() => {
    const element = viewportNode;
    if (!element) return;
    const measure = (width: number, height: number) =>
      setViewport((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
    measure(element.clientWidth, element.clientHeight);
    const stop = observeResize(element, ([entry]) => {
      if (entry) measure(entry.contentRect.width, entry.contentRect.height);
    });
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      wheelViewport(event, element.getBoundingClientRect());
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      stop();
      element.removeEventListener("wheel", wheel);
    };
  }, [viewportNode]);
  const pointAt = (client: Point, constrained: boolean) => {
    const bounds = surfaceRef.current?.getBoundingClientRect();
    if (!bounds || !size || !bounds.width || !bounds.height) return null;
    const x = ((client.x - bounds.left) * size.width) / bounds.width;
    const y = ((client.y - bounds.top) * size.height) / bounds.height;
    if (!constrained && (x < 0 || y < 0 || x > size.width || y > size.height)) return null;
    return { x: clamp(x, 0, size.width), y: clamp(y, 0, size.height) };
  };
  const clearDrag = () => {
    drag.current = null;
    setDraft(null);
  };
  const changeTool = (next: typeof tool) => {
    clearDrag();
    setTool(next);
    viewportRef.current?.focus({ preventScroll: true });
  };
  const handleKey = (key: string) => {
    const next = annotationToolForKey(key);
    if (next && !props.commenting && (next === "select" || canAnnotate)) changeTool(next);
    else if (key === " ") setSpace(true);
    else if (key === "0") setView(FIT);
    else if (key === "+" || key === "=") zoomBy(1.25);
    else if (key === "-") zoomBy(0.8);
    else if (key.startsWith("Arrow")) {
      const x = key === "ArrowLeft" ? 40 : key === "ArrowRight" ? -40 : 0;
      const y = key === "ArrowUp" ? 40 : key === "ArrowDown" ? -40 : 0;
      setView((current) => bounded({ ...current, x: current.x + x, y: current.y + y }));
    } else return false;
    return true;
  };
  const handleFrameInput = (
    input: NonNullable<ReturnType<typeof readDesignCanvasInput>>,
    frame: HTMLIFrameElement,
  ) => {
    const bounds = viewportRef.current?.getBoundingClientRect();
    if (!selectingHtml || !bounds) return;
    if (input.kind === "key") {
      handleKey(input.key);
    } else {
      const rect = frame.getBoundingClientRect();
      handleWheel(
        {
          ...input,
          clientX: rect.left + input.clientX * scale,
          clientY: rect.top + input.clientY * scale,
        },
        bounds,
      );
    }
  };
  const openImage = (request: ImageRequest) => {
    if (!request.images[request.index]) return;
    setGallery(request);
    setImageSize(null);
    setImageFailed(false);
    setView(FIT);
    changeTool("pan");
  };
  const close = () => {
    flushSync(props.onClose);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const wasCommenting = useRef(props.commenting);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- return focus to the canvas after the comment field unmounts
  useLayoutEffect(() => {
    if (wasCommenting.current && !props.commenting) {
      viewportRef.current?.focus({ preventScroll: true });
    }
    wasCommenting.current = props.commenting;
  }, [props.commenting]);
  const comment = () => {
    if (props.draftImage || props.disabled || props.commenting || !size) return;
    const parts: string[] = [];
    if (gallery && image)
      parts.push(
        `Image ${gallery.index + 1} (${JSON.stringify(image.name)}), ${size.width} × ${size.height} px`,
      );
    for (const mark of shown) {
      const { x, y, width, height } = mark.rect;
      if (!image && mark.kind === "region") {
        parts.push(
          `Box (fractions of the option): ${JSON.stringify({ x: x / size.width, y: y / size.height, width: width / size.width, height: height / size.height })}`,
        );
      } else {
        parts.push(
          `${mark.kind === "region" ? "Box" : mark.kind === "point" ? "Point" : "Drawing"} (${image ? "image pixels" : "HTML canvas CSS pixels"}): ${JSON.stringify(mark.kind === "stroke" ? mark.points : mark.kind === "point" ? { x, y } : mark.rect)}`,
        );
      }
    }
    props.onComment(parts.join("\n"));
  };
  const saveImage = async () => {
    const surface = surfaceRef.current;
    const picture = surface?.querySelector("img");
    const overlay = surface?.querySelector("svg");
    if (!props.draftImage || !picture || !overlay || saving || shown.length === 0) return;
    setSaving(true);
    setSaveError(null);
    try {
      const blob = await annotatedImageBlob(picture, overlay, shown, scale);
      if (!surface?.isConnected) return;
      if (!blob) throw new Error("Unable to encode image");
      if (blob.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
        setSaveError(gt("The annotated image exceeds the attachment size limit."));
        return;
      }
      const name = props.draftImage.name.replace(/\.[^.]+$/, "").slice(0, 251) + ".png";
      if (!props.onSaveImage(new File([blob], name, { type: blob.type }))) {
        setSaveError(gt("This draft image changed. Open it again to save markup."));
        return;
      }
      close();
    } catch {
      setSaveError(gt("The annotated image could not be saved."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (props.commenting && details.reason === "escape-key") {
          details.cancel();
          props.onCancelComment();
        } else close();
      }}
    >
      <DialogPopup
        {...(props.draftImage ? composerFloatingLayerProps : {})}
        variant="media"
        showCloseButton={false}
        bottomStickOnMobile={false}
        initialFocus={viewportRef}
        className="fixed inset-0 row-start-1 h-dvh max-h-none w-full max-w-none translate-none scale-none overflow-hidden"
        style={{ paddingTop: "var(--media-dialog-titlebar-height, 0px)" }}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey ||
            !(event.target instanceof HTMLElement) ||
            event.target.closest(
              'input, textarea, select, iframe, [contenteditable], [role="textbox"]',
            ) ||
            (event.key === " " && event.target !== viewportRef.current)
          )
            return;
          if (!handleKey(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <DialogTitle className="sr-only">
          {props.draftImage
            ? gt("Mark up {title}", { title: props.title })
            : gt("Expanded {title} preview", { title: props.title })}
        </DialogTitle>
        <div
          ref={attachViewport}
          role="region"
          aria-label={gt("Design canvas")}
          aria-description={
            props.draftImage
              ? gt(
                  "Pinch to zoom, scroll or Space-drag to pan. Press R for a region, D to draw, E to erase, or 0 to fit.",
                )
              : gt(
                  "Pinch to zoom, scroll or Space-drag to pan. Press R for a region, D to draw, E to erase, or 0 to fit. Select lets you open images in the mockup.",
                )
          }
          tabIndex={0}
          className="relative min-h-0 flex-1 touch-none overflow-hidden outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          style={{ cursor: pan ? "grab" : selectingHtml ? undefined : "crosshair" }}
          onBlur={() => setSpace(false)}
          onKeyUp={(event) => {
            if (event.key === " ") setSpace(false);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current || event.target instanceof HTMLIFrameElement)
              return;
            const start = { x: event.clientX, y: event.clientY };
            const point = pointAt(start, false);
            event.currentTarget.focus({ preventScroll: true });
            if (pan) drag.current = { id: event.pointerId, kind: "pan", start, view };
            else if (!point || !canAnnotate) return;
            else if (tool === "marquee")
              drag.current = { id: event.pointerId, kind: tool, start: point };
            else if (tool === "draw")
              drag.current = {
                id: event.pointerId,
                kind: tool,
                geometry: startStroke(point),
                paths: [],
              };
            else if (tool === "select")
              addMark({ kind: "point", rect: { ...point, width: 0, height: 0 } });
            else if (tool === "erase") {
              const tolerance = 8 / scale;
              const index = shown.findLastIndex(
                ({ rect }) =>
                  point.x >= rect.x - tolerance &&
                  point.x <= rect.x + rect.width + tolerance &&
                  point.y >= rect.y - tolerance &&
                  point.y <= rect.y + rect.height + tolerance,
              );
              if (index !== -1) setShown(shown.filter((_, at) => at !== index));
            }
            if (drag.current) event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
          }}
          onPointerMove={(event) => {
            const active = drag.current;
            if (!active || active.id !== event.pointerId) return;
            if (active.kind === "pan") {
              setView(
                bounded({
                  ...active.view,
                  x: active.view.x + event.clientX - active.start.x,
                  y: active.view.y + event.clientY - active.start.y,
                }),
              );
              return;
            }
            const point = pointAt({ x: event.clientX, y: event.clientY }, true);
            if (!point) return;
            if (active.kind === "marquee") {
              setDraft({
                kind: "region",
                rect: normalizeRect(active.start.x, active.start.y, point.x, point.y),
              });
            } else {
              const path = addStrokePoint(active.geometry, point);
              if (path) active.paths.push(path);
              setDraft({
                kind: "stroke",
                rect: strokeBounds(active.geometry, 4 / scale),
                paths: [...active.paths, openStrokePath(active.geometry)],
                points: active.geometry.points,
              });
            }
          }}
          onPointerUp={(event) => {
            const active = drag.current;
            if (!active || active.id !== event.pointerId) return;
            const point = pointAt({ x: event.clientX, y: event.clientY }, true);
            if (point && active.kind === "marquee") {
              const rect = normalizeRect(active.start.x, active.start.y, point.x, point.y);
              if (rect.width * scale >= 3 && rect.height * scale >= 3)
                addMark({ kind: "region", rect });
            } else if (draft?.kind === "stroke") addMark(draft);
            clearDrag();
          }}
          onLostPointerCapture={clearDrag}
        >
          {size && scale > 0 ? (
            <div
              ref={surfaceRef}
              data-design-canvas=""
              className="absolute isolate"
              style={{
                width: size.width * scale,
                height: size.height * scale,
                left: `calc(50% + ${view.x}px)`,
                top: `calc(50% + ${view.y}px)`,
                transform: "translate(-50%, -50%)",
              }}
            >
              {image ? (
                <AttachmentImage
                  src={image.src}
                  name={image.name}
                  mimeType={props.draftImage?.mimeType}
                  alt={image.name}
                  draggable={false}
                  className="pointer-events-none block size-full select-none"
                />
              ) : !props.draftImage ? (
                <HtmlRenderCanvas height={size.height} scale={scale}>
                  <HtmlRenderDocument
                    src={props.src}
                    title={props.title}
                    threadRef={props.threadRef}
                    className={
                      selectingHtml ? "block size-full" : "pointer-events-none block size-full"
                    }
                    tabIndex={selectingHtml ? 0 : -1}
                    onCanvasInput={handleFrameInput}
                    onOpenImage={openImage}
                  />
                </HtmlRenderCanvas>
              ) : null}
              <svg
                className="pointer-events-none absolute inset-0 size-full text-primary"
                viewBox={`0 0 ${size.width} ${size.height}`}
                aria-hidden="true"
              >
                {[...shown, ...(draft ? [{ ...draft, id: -1 }] : [])].map((mark) =>
                  mark.kind === "stroke" ? (
                    <g
                      key={mark.id}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      {mark.paths.map((d, at) => (
                        // oxlint-disable-next-line react/no-array-index-key -- paths occupy fixed segments of this stroke
                        <path key={at} d={d} vectorEffect="non-scaling-stroke" />
                      ))}
                    </g>
                  ) : mark.kind === "point" ? (
                    <circle
                      key={mark.id}
                      cx={mark.rect.x}
                      cy={mark.rect.y}
                      r={5 / scale}
                      fill="currentColor"
                    />
                  ) : (
                    <rect
                      key={mark.id}
                      data-design-region=""
                      {...mark.rect}
                      fill="currentColor"
                      fillOpacity={0.1}
                      stroke="currentColor"
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                    />
                  ),
                )}
              </svg>
            </div>
          ) : image && !imageFailed ? (
            <AttachmentImage
              src={image.src}
              name={image.name}
              mimeType={props.draftImage?.mimeType}
              alt=""
              className="invisible absolute size-px"
              onLoad={(event) =>
                setImageSize({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
              onError={() => setImageFailed(true)}
            />
          ) : imageFailed ? (
            <p role="alert" className="p-4 text-white">
              {gt("This image could not be loaded.")}
            </p>
          ) : null}
        </div>
        {saveError && (
          <p role="alert" className="px-2 text-center text-white">
            {saveError}
          </p>
        )}
        <div
          className="flex shrink-0 flex-wrap items-center justify-center gap-1 px-2 py-1.5 text-white"
          aria-label={gt("Canvas controls")}
          role="group"
        >
          {gallery && (
            <Button
              variant="overlay"
              size="icon-sm"
              aria-label={gt("Back to mockup")}
              disabled={props.commenting}
              onClick={() => {
                setGallery(null);
                setView(FIT);
                changeTool("pan");
              }}
            >
              <ArrowLeftIcon />
            </Button>
          )}
          {gallery && gallery.images.length > 1 && (
            <>
              <Button
                variant="overlay"
                size="icon-sm"
                aria-label={gt("Previous image")}
                disabled={props.commenting || gallery.index === 0}
                onClick={() => openImage({ ...gallery, index: gallery.index - 1 })}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                variant="overlay"
                size="icon-sm"
                aria-label={gt("Next image")}
                disabled={props.commenting || gallery.index + 1 === gallery.images.length}
                onClick={() => openImage({ ...gallery, index: gallery.index + 1 })}
              >
                <ChevronRightIcon />
              </Button>
            </>
          )}
          <Button
            variant="overlay"
            size="icon-sm"
            aria-label={gt("Pan")}
            aria-pressed={tool === "pan"}
            onClick={() => changeTool("pan")}
          >
            <HandIcon />
          </Button>
          {ANNOTATION_TOOLS.map(({ id, label, key, title }) => (
            <Button
              key={id}
              variant={tool === id ? "default" : "overlay"}
              size="xs"
              aria-pressed={tool === id}
              aria-keyshortcuts={key.toUpperCase()}
              title={
                id === "select"
                  ? image
                    ? gt("Mark a point (V)")
                    : gt("Interact with the mockup and open images (V)")
                  : title
              }
              disabled={props.commenting || saving || (props.disabled && id !== "select")}
              onClick={() => changeTool(id)}
            >
              {label}
            </Button>
          ))}
          <Button
            variant="overlay"
            size="icon-sm"
            aria-label={gt("Zoom out")}
            onClick={() => zoomBy(0.8)}
          >
            <MinusIcon />
          </Button>
          <Button
            variant="overlay"
            size="xs"
            aria-label={gt("Reset zoom")}
            onClick={() => setView(FIT)}
          >
            {Math.round(scale * 100)}%
          </Button>
          <Button
            variant="overlay"
            size="icon-sm"
            aria-label={gt("Zoom in")}
            onClick={() => zoomBy(1.25)}
          >
            <PlusIcon />
          </Button>
          {props.draftImage ? (
            <>
              {props.draftImageActions}
              <Button variant="overlay" size="xs" onClick={close}>
                {gt("Cancel")}
              </Button>
              <Button
                size="xs"
                disabled={props.disabled || saving || !size || shown.length === 0}
                onClick={() => void saveImage()}
              >
                {gt("Save markup")}
              </Button>
            </>
          ) : (
            !props.commenting && (
              <Button
                variant="overlay"
                size="xs"
                disabled={props.disabled || !size}
                onClick={comment}
              >
                {gt("Comment")}
                {shown.length ? ` (${shown.length})` : ""}
              </Button>
            )
          )}
          {!props.draftImage && (
            <Button variant="media-close" size="icon-xs" aria-label={gt("Close")} onClick={close}>
              <XIcon />
            </Button>
          )}
        </div>
        {props.commenting && (
          <div className="mx-auto max-h-[40%] w-full max-w-xl shrink-0 overflow-auto rounded-t-lg bg-background p-2">
            {props.renderComment(() => setShown([]), props.onCancelComment)}
          </div>
        )}
      </DialogPopup>
    </Dialog>
  );
}
