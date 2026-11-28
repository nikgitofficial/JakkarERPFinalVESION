"use client";
import { ActivityBar } from "@/components/ActivityBar";
import clsx from "clsx";
import { ChevronDown, ChevronRight, LayoutDashboard, LogOut, Map, Menu, Search, FileBarChart } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { BranchPicker } from "@/components/BranchPicker";
import { Logo } from "@/components/Logo";
import { Input, Modal } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { isSoon, itemHref, navGroups, type NavGroup, type NavItem } from "@/lib/nav";

const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);
/** An item with a query (/reports?report=card) is active only when that query is in the address; one without is active when there is none. */
function matches(path: string, search: URLSearchParams, href: string) {
  const [base, qs] = href.split("?");
  if (!isActive(path, base)) return false;
  if (!qs) return base === "/docs" || !["/reports", "/crm"].includes(base) || ![...search.keys()].length;
  return [...new URLSearchParams(qs)].every(([k, v]) => search.get(k) === v);
}

function Navigator({ groups, onClose }: { groups: { group: NavGroup; items: NavItem[] }[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const router = useRouter();
  const flat = groups.flatMap(({ group, items }) => items.map((i) => ({ group: group.label, item: i })));
  const hits = flat.filter(({ item, group }) => `${group} ${item.label}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Modal title="Navigation" onClose={onClose} wide>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-faint" aria-hidden />
        <Input autoFocus className="pl-9" placeholder="Find a screen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a screen"
          onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { router.push(itemHref(hits[0].item)); onClose(); } }} />
      </div>
      <ul className="max-h-80 divide-y divide-line overflow-y-auto text-sm">
        {hits.map(({ group, item }) => (
          <li key={`${group}-${item.label}`}>
            <Link href={itemHref(item)} onClick={onClose} className="flex items-center justify-between px-2 py-2.5 hover:bg-paper">
              <span className="font-bold">{item.label}</span>
              <span className="text-xs text-ink-soft">{group}{isSoon(item) ? " · soon" : ""}</span>
            </Link>
          </li>
        ))}
        {!hits.length && <li className="px-2 py-6 text-center text-ink-soft">Nothing matches.</li>}
      </ul>
    </Modal>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const search = useSearchParams();
  const { user, logout, can } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false); // drawer on phones, collapse on desktop
  const [navOpen, setNavOpen] = useState(false);
  const groups = useMemo(() => navGroups
    .map((group) => ({ group, items: group.items.filter((i) => !i.roles || can(...i.roles)) }))
    .filter((g) => g.items.length), [can]);
  const activeGroup = groups.find(({ group, items }) => !group.direct && items.some((i) => !isSoon(i) && isActive(path, itemHref(i).split("?")[0])))?.group.key;
  const [open, setOpen] = useState<string | null>(activeGroup ?? null);
  useEffect(() => { if (activeGroup) setOpen(activeGroup); }, [activeGroup]);
  useEffect(() => setMenuOpen(false), [path]);

  return (
    <div className="min-h-screen bg-paper">
      <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-white px-4 shadow-sm">
        <button onClick={() => setMenuOpen((o) => !o)} aria-label="Toggle the menu" aria-expanded={menuOpen} className="rounded-md p-2 text-ink hover:bg-paper">
          <Menu className="h-5 w-5" />
        </button>
        <Link href="/dashboard" aria-label="Jakkar ERP home"><Logo className="text-navy" /></Link>
        <div className="ml-auto flex items-center gap-2">
          <BranchPicker />
          <button onClick={() => setNavOpen(true)} className="hidden items-center gap-2 rounded-full border border-teal px-4 py-1.5 text-sm font-bold text-teal-700 hover:bg-teal-50 sm:flex">
            <Map className="h-4 w-4" aria-hidden />Navigation
          </button>
          <Link href="/reports" className="hidden items-center gap-2 rounded-full border border-teal px-4 py-1.5 text-sm font-bold text-teal-700 hover:bg-teal-50 sm:flex">
            <FileBarChart className="h-4 w-4" aria-hidden />Reports
          </Link>
          <button onClick={() => setNavOpen(true)} aria-label="Navigation" className="rounded-md p-2 text-teal-700 hover:bg-teal-50 sm:hidden"><Search className="h-5 w-5" /></button>
          <div className="ml-2 hidden text-right leading-tight md:block">
            <div className="text-sm font-bold">{user.name}</div>
            <div className="text-xs capitalize text-ink-soft">{user.role}</div>
          </div>
          <button onClick={logout} aria-label="Sign out" title="Sign out" className="rounded-md p-2 text-ink-soft hover:bg-paper hover:text-ink"><LogOut className="h-5 w-5" /></button>
        </div>
      </header>

      <div className="flex">
        {menuOpen && <div className="fixed inset-0 z-30 bg-navy/40 lg:hidden" onClick={() => setMenuOpen(false)} aria-hidden />}
        <aside className={clsx(
          "fixed bottom-0 left-0 top-16 z-40 w-72 overflow-y-auto border-r border-line bg-white px-3 pb-8 pt-4 transition-transform lg:sticky lg:z-auto lg:h-[calc(100vh-4rem)] lg:shrink-0",
          menuOpen ? "translate-x-0 lg:hidden" : "-translate-x-full lg:translate-x-0")}>
          <div className="px-3 pb-2 text-lg tracking-wide text-ink-soft">Content List</div>
          <div className="mx-3 mb-2 border-b border-line" />
          <nav aria-label="Main">
            <Link href="/dashboard" className={clsx("flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-bold",
              isActive(path, "/dashboard") ? "bg-teal-50 text-teal-700" : "text-ink hover:bg-paper")}>
              <LayoutDashboard className="h-5 w-5 text-teal" aria-hidden />Dashboard
            </Link>
            {groups.map(({ group, items }) => {
              const Icon = group.icon; const isOpen = open === group.key;
              if (group.direct) {
                const href = itemHref(items[0]);
                return (
                  <Link key={group.key} href={href} aria-current={isActive(path, href) ? "page" : undefined}
                    className={clsx("flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-bold", isActive(path, href) ? "bg-teal-50 text-teal-700" : "text-ink hover:bg-paper")}>
                    <Icon className={clsx("h-5 w-5", group.tone)} aria-hidden />{group.label}
                  </Link>
                );
              }
              return (
                <div key={group.key}>
                  <button onClick={() => setOpen(isOpen ? null : group.key)} aria-expanded={isOpen}
                    className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-bold text-ink hover:bg-paper">
                    <Icon className={clsx("h-5 w-5", group.tone)} aria-hidden />
                    <span className={clsx("flex-1 text-left", isOpen && "text-logistics")}>{group.label}</span>
                    {isOpen ? <ChevronDown className="h-4 w-4 text-logistics" aria-hidden /> : <ChevronRight className="h-4 w-4 text-ink-faint" aria-hidden />}
                  </button>
                  {isOpen && (
                    <ul className="mx-1 mb-2 rounded-xl bg-paper py-2">
                      {items.map((i, idx) => {
                        const href = itemHref(i); const active = matches(path, search, href);
                        const heading = i.section && i.section !== items[idx - 1]?.section ? i.section : null;
                        return (
                          <li key={i.label}>
                            {heading && <div className="px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wider text-ink-faint">{heading}</div>}
                            <Link href={href} aria-current={active ? "page" : undefined}
                              className={clsx("flex items-center justify-between px-4 py-2 text-sm hover:bg-white",
                                active ? "bg-white font-bold text-teal-700" : isSoon(i) ? "text-ink-faint" : "text-ink")}>
                              {i.label}{isSoon(i) && <span className="ml-2 rounded bg-line px-1.5 text-[10px] font-bold uppercase text-ink-soft">Soon</span>}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </nav>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 lg:py-8">{children}</main>
      <ActivityBar />
      </div>
      {navOpen && <Navigator groups={groups} onClose={() => setNavOpen(false)} />}
    </div>
  );
}
