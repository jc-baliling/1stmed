"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Pill } from "lucide-react";
import { visibleComingSoonItems, visibleNavItems } from "@/config/nav";
import type { AppRole } from "@/lib/permissions";

export function AppSidebar({ role }: { role: AppRole }) {
  const pathname = usePathname();
  const items = visibleNavItems(role);
  const comingSoon = visibleComingSoonItems(role);
  const activeItem = items.findLast(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`),
  );

  return (
    <aside className="fixed inset-y-0 start-0 z-20 hidden w-[250px] flex-col border-e border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900 lg:flex">
      <Link
        className="flex h-[76px] items-center gap-3 border-b border-gray-200 px-6 dark:border-gray-800"
        href="/dashboard"
      >
        <span className="flex size-10 items-center justify-center rounded-xl bg-brand-500 text-white shadow-theme-sm">
          <Pill aria-hidden="true" className="size-5" />
        </span>
        <span>
          <span className="block font-heading text-base font-semibold tracking-tight text-gray-900 dark:text-white">
            1stmed
          </span>
          <span className="block text-xs text-gray-500 dark:text-gray-400">Pharmacy workspace</span>
        </span>
      </Link>
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-4 py-6">
        <p className="px-3 text-xs font-semibold uppercase tracking-[0.12em] text-gray-400 dark:text-gray-500">
          Workspace
        </p>
        <div className="mt-3 space-y-1">
          {items.map((item) => {
            const active = item === activeItem;
            const Icon = item.icon;
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition ${active ? "bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300" : "text-gray-600 hover:bg-gray-50 dark:text-gray-400 dark:hover:bg-gray-800"}`}
                href={item.href}
                key={item.href}
              >
                <Icon aria-hidden="true" className="size-[18px] shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>
        <p className="mt-8 px-3 text-xs font-semibold uppercase tracking-[0.12em] text-gray-400 dark:text-gray-500">
          Coming soon
        </p>
        <div className="mt-3 space-y-1">
          {comingSoon.map((item) => {
            const Icon = item.icon;
            return (
              <div
                aria-disabled="true"
                className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-gray-400 dark:text-gray-600"
                key={item.href}
              >
                <Icon aria-hidden="true" className="size-[18px] shrink-0" />
                <span>{item.label}</span>
                <span className="ms-auto text-[10px] font-medium uppercase tracking-wide">
                  Soon
                </span>
              </div>
            );
          })}
        </div>
      </nav>
    </aside>
  );
}
