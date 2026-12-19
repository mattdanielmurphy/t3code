import {
  HOOTIE_ASK_TTL_MS,
  type ScopedThreadRef,
  type ThreadHootieExchange,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";

import { useDeadlinePassed } from "~/hooks/useDeadline";
import { cn } from "~/lib/utils";
import { useQuietThreadProjection } from "~/state/entities";
import ChatMarkdown from "../ChatMarkdown";

/**
 * What the owner asked @Hootie in this thread and what Hootie answered, at the end of the
 * timeline. The thread's agent never sees these.
 */
export function HootieExchanges({
  threadRef,
  cwd,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
}) {
  const gt = useGT();
  const hootie = useQuietThreadProjection(threadRef)?.projection.thread.hootie;
  const exchanges = hootie?.exchanges ?? [];
  if (exchanges.length === 0) return null;
  return (
    <ol
      className="chat-content-lane flex flex-col gap-4 pb-4"
      aria-label={gt("Messages with Hootie")}
      aria-live="polite"
    >
      {exchanges.map((exchange) => (
        <HootieExchangeRow
          key={exchange.id}
          exchange={exchange}
          threadRef={threadRef}
          cwd={cwd}
          conversation={hootie?.conversation === true}
        />
      ))}
    </ol>
  );
}

function HootieExchangeRow({
  exchange,
  conversation,
  threadRef,
  cwd,
}: {
  readonly exchange: ThreadHootieExchange;
  readonly conversation: boolean;
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
}) {
  const lapsesAt = Date.parse(exchange.askedAt) + HOOTIE_ASK_TTL_MS;
  const lapsed = useDeadlinePassed(
    !conversation && exchange.answer === undefined ? lapsesAt : null,
  );
  return (
    <li className="flex flex-col gap-3" data-hootie-ask={exchange.id}>
      <div className="flex flex-col items-end gap-1">
        <p className="me-1 text-2xs text-muted-foreground">
          <T>To Hootie</T>
        </p>
        <div className="min-w-0 max-w-[80%] rounded-2xl bg-message px-3 py-2 text-message-foreground">
          <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {exchange.text}
          </p>
        </div>
      </div>
      <div className="flex flex-col items-start gap-1" data-hootie-answer={exchange.id}>
        <p className="ms-1 text-2xs font-medium text-muted-foreground">
          <T>Hootie</T>
        </p>
        {exchange.answer !== undefined ? (
          <div className="min-w-0 max-w-full">
            <ChatMarkdown
              text={exchange.answer.text}
              cwd={cwd}
              environmentId={threadRef.environmentId}
              threadRef={threadRef}
              isStreaming={false}
            />
          </div>
        ) : (
          <p
            className={cn(
              "ms-1 text-sm text-muted-foreground",
              !lapsed && "motion-safe:animate-pulse",
            )}
          >
            {conversation ? (
              <T>Saved. Waiting for Hootie…</T>
            ) : lapsed ? (
              <T>Hootie didn't answer in time.</T>
            ) : (
              <T>Waiting for Hootie…</T>
            )}
          </p>
        )}
      </div>
    </li>
  );
}
