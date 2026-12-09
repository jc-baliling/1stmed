"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function RetryCard({ retrySegment }: { retrySegment?: () => void }) {
  const router = useRouter();
  const [pending, retry] = useTransition();
  return (
    <Card role="alert" className="max-w-lg">
      <CardHeader>
        <CardTitle>
          <h1>Could not load the overview</h1>
        </CardTitle>
        <CardDescription>Try again or reset the date and branch filters.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        <Button
          className="min-h-11"
          disabled={pending}
          onClick={() =>
            retry(() => {
              if (retrySegment) retrySegment();
              else router.refresh();
            })
          }
        >
          Retry
        </Button>
        <Link
          href="/dashboard"
          className="inline-flex min-h-11 items-center text-sm text-primary hover:underline"
        >
          Reset filters
        </Link>
      </CardContent>
    </Card>
  );
}
