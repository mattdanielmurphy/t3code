# Private Hootie conversation

1. Open a fresh Slub Code draft in the project where you want the conversation. Choose **Start private Hootie conversation**. The button uses the one ChatGPT sign-in already pinned by the mention pilot and creates an empty thread named **Hootie conversation**.
2. Refresh the existing private Slub Code connection in ChatGPT Plugins after the updated server is running. The event and answer tool names and arguments are the same. The event now allows a null `answerBefore` for this conversation, so refresh its metadata with the same sign-in.
3. In the same Hootie Dot, subscribe by webhook to `thread.hootie_addressed` with `{"threadIds":["hootie:conversation"]}`. Keep the pilot subscription independent. For each unique `askId`, answer using `t3_hootie_answer` with the event's thread ID, ask ID and reply token. An unanswered message can be redelivered with the same ask ID.
4. Send two harmless plain-text messages in the new Slub thread. Both should get an inline Hootie reply in order. The thread should have zero agent runs.

The thread accepts up to three unanswered messages at a time and keeps its history. An unanswered message shows **Saved. Waiting for Hootie…** and has no deadline. The server retries failed webhook deliveries. If the callback stays unavailable through all attempts, recreate just the dedicated subscription from the same Dot. Its oldest unanswered message will replay. A Slub restart clears the in-memory webhook subscription, which ChatGPT recreates on its next refresh. Messages stay saved while it reconnects.
