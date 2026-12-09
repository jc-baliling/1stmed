"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Menu, PanelLeftClose, PanelLeftOpen, Pill, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { visibleNavItems } from "@/config/nav";
import { hasPermission, type AppRole } from "@/lib/permissions";

export function AppSidebar({
  role,
  name,
  branches,
}: {
  role: AppRole;
  name: string;
  branches: { id: string; name: string }[];
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const mobile = useRef<HTMLDialogElement>(null);
  const mobileId = useId();
  const canViewOverview = hasPermission(role, "report.view");
  const home = canViewOverview
    ? "/dashboard"
    : hasPermission(role, "pos.sell")
      ? "/pos"
      : "/inventory";
  const items = visibleNavItems(role).filter(
    (item) => item.href !== "/dashboard" || canViewOverview,
  );
  const active = items.findLast(
    (item) => pathname === item.href || pathname?.startsWith(`${item.href}/`),
  );
  const selected = search.get("branch");
  const selectedBranch = branches.find((item) => item.id === selected)?.id ?? "all";

  function contents(compact: boolean, onNavigate?: () => void) {
    return (
      <>
        <div
          className={`flex min-h-16 items-center border-b border-gray-200 dark:border-gray-800 ${compact ? "justify-center" : "gap-3 px-4"}`}
        >
          <Link
            href={home}
            onClick={onNavigate}
            className="flex min-h-11 min-w-11 items-center gap-2 font-heading font-semibold"
            aria-label="1stmed workspace"
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-500 text-white">
              <Pill aria-hidden="true" className="size-5" />
            </span>
            {!compact && <span>1stmed</span>}
          </Link>
          {onNavigate && (
            <button
              type="button"
              className="ms-auto grid size-11 place-items-center rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800"
              aria-label="Close navigation"
              onClick={onNavigate}
            >
              <X className="size-5" />
            </button>
          )}
        </div>
        {!compact && role === "owner" && pathname === "/dashboard" && (
          <label className="mx-4 mt-4 grid gap-1 text-xs text-muted-foreground">
            Overview branch
            <select
              className="min-h-11 min-w-0 rounded-lg border border-gray-200 bg-background px-2 text-sm dark:border-gray-700"
              value={selectedBranch}
              onChange={(event) => {
                const params = new URLSearchParams(search.toString());
                params.set("branch", event.target.value);
                onNavigate?.();
                router.push(`/dashboard?${params}`);
              }}
            >
              <option value="all">All branches</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={item === active ? "page" : undefined}
                title={compact ? item.label : undefined}
                aria-label={compact ? item.label : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm ${compact ? "justify-center" : ""} ${
                  item === active
                    ? "bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
                    : "text-gray-600 hover:bg-gray-50 dark:text-gray-400 dark:hover:bg-gray-800"
                }`}
              >
                <Icon aria-hidden="true" className="size-[18px] shrink-0" />
                {!compact && item.label}
              </Link>
            );
          })}
        </nav>
        {!compact && (
          <div className="mx-3 mb-3 break-words rounded-lg border border-gray-200 p-3 text-sm dark:border-gray-800">
            <p className="font-medium">{name}</p>
            <p className="text-xs capitalize text-muted-foreground">{role.replaceAll("_", " ")}</p>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <aside
        data-collapsed={collapsed}
        className={`peer fixed inset-y-0 start-0 z-20 hidden flex-col border-e border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 lg:flex ${collapsed ? "w-[90px]" : "w-64"}`}
      >
        {contents(collapsed)}
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="mx-3 mb-3 flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm hover:bg-gray-100 dark:hover:bg-gray-800"
        >
          {collapsed ? (
            <PanelLeftOpen aria-hidden="true" className="size-5" />
          ) : (
            <>
              <PanelLeftClose aria-hidden="true" className="size-5" /> Collapse
            </>
          )}
        </button>
      </aside>
      <button
        type="button"
        className="fixed start-3 top-2.5 z-20 grid size-11 place-items-center rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 lg:hidden"
        aria-label="Open navigation"
        onClick={() => mobile.current?.showModal()}
      >
        <Menu className="size-5" />
      </button>
      <dialog
        ref={mobile}
        id={mobileId}
        aria-label="Workspace navigation"
        className="fixed inset-y-0 start-0 m-0 h-dvh max-h-none w-[min(20rem,85vw)] max-w-none bg-card text-card-foreground backdrop:bg-gray-950/50 lg:hidden"
      >
        <div className="flex h-full flex-col">
          {contents(false, () => {
            const dialog = document.getElementById(mobileId);
            if (dialog instanceof HTMLDialogElement) dialog.close();
          })}
        </div>
      </dialog>
    </>
  );
}
