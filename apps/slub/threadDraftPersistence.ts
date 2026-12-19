// Managed text is either on its authenticated server or in the owner's local
// pending write. The legacy composer snapshot must never cache a server copy.
export const managedThreadDraftKeys = new Set<string>();
