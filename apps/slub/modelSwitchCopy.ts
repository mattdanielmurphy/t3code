export const switchTitle = "Switch models in this conversation?";
export const keepModel = "Keep current model";
export const switchModel = "Switch model";

export function switchDetails(differentAccount: boolean) {
  return [
    {
      heading: "What it can cost",
      text: "The new model may need to read earlier messages again to answer you. A longer conversation can take more time and use more of your plan, even for a short question.",
    },
    {
      heading: "How you pay",
      text: "On a subscription, you could reach your limit sooner. If you pay as you go, reading the conversation and writing the reply can both cost money. The exact amount depends on your plan and the model.",
    },
    ...(differentAccount
      ? [
          {
            heading: "Where your messages go",
            text: "You’re changing accounts or services. Parts of this conversation may be sent to the new service when you continue.",
          },
        ]
      : []),
    {
      heading: "What it may miss",
      text: "Your messages stay here, but the new model may get a summary or only part of the conversation. It might miss an earlier decision, so repeat anything essential in your next message.",
    },
  ];
}
