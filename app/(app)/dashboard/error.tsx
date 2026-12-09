"use client";

import { RetryCard } from "./retry-card";

export default function DashboardError({ retry }: { retry: () => void }) {
  return <RetryCard retrySegment={retry} />;
}
