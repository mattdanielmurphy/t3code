import { createContext, use } from "react";

export const AlphaWorkspaceContext = createContext(false);

export function useMinimalAlphaWorkspace() {
  return use(AlphaWorkspaceContext);
}
