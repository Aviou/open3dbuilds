"use client";

import { CrashScreen } from "@/components/CrashScreen";

export default function RouteError({ error }: { error: Error & { digest?: string } }) {
  return <CrashScreen error={error} />;
}
