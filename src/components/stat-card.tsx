import type { ReactNode } from "react";
import Link from "next/link";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/src/components/reui/badge";

const tones = {
  up: "bg-success-50 text-success-700 dark:bg-success-500/15 dark:text-success-300",
  down: "bg-error-50 text-error-700 dark:bg-error-500/15 dark:text-error-300",
  neutral: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
};

export function StatCard({
  label,
  value,
  delta,
  deltaTone = "neutral",
  hint,
  loading,
  href,
  icon,
}: {
  label: string;
  value?: ReactNode;
  delta?: string;
  deltaTone?: keyof typeof tones;
  hint?: string;
  loading?: boolean;
  href?: string;
  icon?: ReactNode;
}) {
  return (
    <Card aria-busy={loading || undefined} className="min-w-0">
      <CardHeader>
        <CardTitle className="text-sm text-gray-600 dark:text-gray-400">
          {href ? (
            <Link className="inline-flex min-h-11 items-center hover:underline" href={href}>
              {label}
            </Link>
          ) : (
            label
          )}
        </CardTitle>
        {icon && (
          <CardAction className="rounded-lg bg-brand-50 p-2 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            {icon}
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {loading ? (
          <div
            aria-hidden="true"
            className="h-12 w-3/4 animate-pulse rounded-md bg-gray-100 dark:bg-gray-800"
          />
        ) : (
          <>
            <p className="break-words font-heading text-3xl font-semibold tabular-nums">{value}</p>
            {delta && (
              <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge radius="full" className={`px-2 py-1 font-medium ${tones[deltaTone]}`}>
                  {delta}
                </Badge>
                {hint}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
