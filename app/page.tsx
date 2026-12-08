import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getUserAccess } from "@/lib/auth/access";

function HomeFallback() {
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950" aria-label="Loading workspace" />
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<HomeFallback />}>
      <HomeRedirect />
    </Suspense>
  );
}

async function HomeRedirect() {
  const access = await getUserAccess();
  return redirect(access ? "/dashboard" : "/login");
}
