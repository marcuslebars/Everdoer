import { createContext, useContext } from "react";

import type { AiFieldKind, AiTextAction } from "@/lib/site-ai";

/** The builder's AI writing help, provided by the screen (absent = no AI buttons). */
export interface BuilderAi {
  writeText: (req: { action: AiTextAction; kind: AiFieldKind; text: string; prompt?: string }) => Promise<string>;
}

export const BuilderAiContext = createContext<BuilderAi | null>(null);

export function useBuilderAi(): BuilderAi | null {
  return useContext(BuilderAiContext);
}
