"use client";

import { CommerceWorkspace } from "@/components/commerce/workspace";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";

export const CanvasApp = () => (
  <ThemeProvider>
    <TooltipProvider>
      <CommerceWorkspace />
    </TooltipProvider>
  </ThemeProvider>
);
