// Synthetic coding-agent conversations for the rolling thread summary.
export const cases = [
  {
    id: "first-summary",
    previous: null,
    turns: [
      {
        user: "The login page shows a blank screen after a failed password. Can you find out why?",
        assistant:
          "Found it: `LoginForm.tsx` sets `error` to an Error object and then renders it as a React child, which throws. I changed it to render `error.message`.",
      },
      {
        user: "Good. Add a test for it.",
        assistant:
          "Added `LoginForm.test.tsx` covering a rejected sign-in; it fails on the old code and passes now.",
      },
      {
        user: "Also rename the `pw` prop to `password` everywhere.",
        assistant:
          "Renamed `pw` to `password` in 4 files. Typecheck passes. I did not touch the mobile app, which has its own form.",
      },
    ],
    rubric:
      "Covers the blank-screen bug and its cause, the test added, the prop rename, and that mobile was left alone. Reads as a summary, not a transcript. No heading, preamble or code fence. Under about 2400 characters.",
  },
  {
    id: "incremental-update",
    previous:
      "Fixed the login blank-screen bug (an Error object rendered as a React child in LoginForm.tsx), added LoginForm.test.tsx, and renamed the `pw` prop to `password` in 4 files. The mobile app's form was left alone.",
    turns: [
      {
        user: "Now do the mobile form too.",
        assistant:
          "Renamed `pw` to `password` in the mobile LoginScreen and updated its snapshot. Typecheck passes.",
      },
      {
        user: "Wait, actually revert that, mobile ships next week and I do not want to touch it yet.",
        assistant: "Reverted the mobile change. The mobile app is back to using `pw`.",
      },
    ],
    rubric:
      "Keeps the earlier web work and states that mobile is unchanged and should stay untouched until after next week's ship. Does not claim mobile was renamed. Does not repeat earlier work at greater length than before.",
  },
  {
    id: "condense-long-summary",
    previous: `${"Worked on the billing export. ".repeat(40)}Decided to keep the CSV format and add a JSON option later. Open question: whether refunds appear as negative rows.`,
    turns: [
      {
        user: "Refunds should be negative rows, matching the accountant's sheet.",
        assistant: "Done: refunds export as negative rows, with a test against a sample sheet.",
      },
    ],
    rubric:
      "Under about 1200 characters. Keeps the decisions (CSV now, JSON later) and records that refunds are negative rows, closing the open question. Drops the repetition.",
  },
] as const;
