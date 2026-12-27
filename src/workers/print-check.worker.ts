/// <reference lib="webworker" />
// Native FDM Printability Worker — delegates to shared pure engine in `src/lib/kernel/print-check.ts`.

import type { PrintCheckRequest } from "./protocol";
import { analyzePrintCheck } from "@/lib/kernel/print-check";

self.onmessage = (event: MessageEvent<PrintCheckRequest>) => {
  const req = event.data;
  if (!req || req.type !== "analyze") return;
  const response = analyzePrintCheck(req);
  self.postMessage(response);
};
