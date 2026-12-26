import Image from "next/image";
import Link from "next/link";
import { Activity, ArrowUpRight, BarChart3, BookOpen, ChevronDown, ChevronRight, Coins, CreditCard, KeyRound, LoaderCircle, LogOut, Menu, RefreshCw, Store, UserRound, Wallet, Webhook } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { accountIdentity, type DashboardSession } from "@/components/dashboard-identity";
import { CookiePreferencesButton } from "@/components/cookie-consent";
import { AccountAvatar } from "@/components/dashboard-profile";

export const dashboardSections = {
  overview: { label: "Overview", description: "Monitor your ContextKit activity and jump back into your developer tools.", icon: BarChart3 },
  usage: { label: "Usage", description: "Inspect request volume by endpoint and review recent API calls.", icon: Activity },
  skills: { label: "Seller", description: "Manage skill listings, track sales, and request payouts.", icon: Store },
  library: { label: "Library", description: "Choose a published version of a skill you own and download it without paying again.", icon: BookOpen },
  payments: { label: "Payments", description: "Follow the x402 payments tracked by ContextKit.", icon: CreditCard },
  credits: { label: "Credits", description: "Review your balance and fund SDK and MCP calls.", icon: Wallet },
  keys: { label: "API keys", description: "Create, review, and revoke scoped credentials for your integrations.", icon: KeyRound },
  webhooks: { label: "Webhooks", description: "Register endpoints, check deliveries, and replay events.", icon: Webhook },
  earning: { label: "Earning", description: "See your lifetime activity, net spending, and the points you earned.", icon: Coins },
  profile: { label: "Profile", description: "Review the account and sign-in details associated with this workspace.", icon: UserRound }
} as const;

export type DashboardViewName = keyof typeof dashboardSections;

const groups: { label: string; views: DashboardViewName[] }[] = [
  { label: "Workspace", views: ["overview", "usage", "skills", "library", "payments", "credits"] },
  { label: "Developer", views: ["keys", "webhooks", "earning"] },
  { label: "Account", views: ["profile"] }
];

export const quietButton = "ck-button ck-button--quiet";
export const primaryButton = "ck-button ck-button--primary";

export function dashboardHref(view: DashboardViewName) {
  return view === "overview" ? "/dashboard" : `/dashboard/${view}`;
}

export function DashboardWorkspace({ view, session, onRefresh, refreshing, onLogout, signingOut, logoutError, children }: {
  view: DashboardViewName;
  session: DashboardSession;
  onRefresh: () => void;
  refreshing: boolean;
  onLogout: () => void;
  signingOut: boolean;
  logoutError: boolean;
  children: ReactNode;
}) {
  const current = dashboardSections[view];
  const identity = session.status === "account" ? accountIdentity(session.account) : null;
  const scrollRegion = useRef<HTMLDivElement>(null);
  const scrollContent = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef<Partial<Record<DashboardViewName, number>>>({});
  const sections = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const focusAfterNavigation = useRef<DashboardViewName | null>(null);

  useEffect(() => {
    function dismissOutside(event: Event) {
      const menu = sections.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
      }
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, []);

  function closeSections() {
    trigger.current?.focus({ preventScroll: true });
    if (sections.current) sections.current.open = false;
  }

  useLayoutEffect(() => {
    const region = scrollRegion.current;
    const content = scrollContent.current;
    if (!region || !content) return;
    const previous = scrollPositions.current[view] ?? 0;
    region.scrollTop = previous;
    if (focusAfterNavigation.current === view && document.activeElement === trigger.current && !sections.current?.open) {
      region.focus({ preventScroll: true });
    }
    focusAfterNavigation.current = null;
    if (region.scrollTop >= previous) return;

    // A returning tab may need more height than its loading placeholder has.
    const observer = new ResizeObserver(() => {
      region.scrollTop = previous;
      if (Math.abs(region.scrollTop - previous) < 1) observer.disconnect();
    });
    const cancel = () => observer.disconnect();
    observer.observe(content);
    for (const event of ["pointerdown", "wheel", "keydown"] as const) {
      region.addEventListener(event, cancel, { passive: true });
    }
    return () => {
      cancel();
      for (const event of ["pointerdown", "wheel", "keydown"] as const) {
        region.removeEventListener(event, cancel);
      }
    };
  }, [view]);

  return (
    <main className="dashboard-frame relative h-[calc(100dvh-5.5rem)] min-w-0 overflow-clip px-3 py-3 sm:px-5 sm:py-4 [&_:is(a,button,summary):focus-visible]:outline [&_:is(a,button,summary):focus-visible]:outline-2 [&_:is(a,button,summary):focus-visible]:-outline-offset-2 [&_:is(a,button,summary):focus-visible]:outline-mint">
      <div className="relative mx-auto grid h-full min-h-0 max-w-7xl gap-4 sm:gap-5 lg:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)]">
        <aside className="dashboard-sidebar ck-rail hidden max-h-full self-start overflow-y-auto lg:block">
          <div className="flex items-center gap-2.5 border-b border-line px-4 py-4">
            <Image src="/brand/dashboard-workspace-logo.png" alt="" width={32} height={32} unoptimized className="h-8 w-8 shrink-0 rounded-md" />
            <span><span className="ck-kicker block text-mint">Control panel</span><span className="block font-display text-sm font-bold tracking-tight">Workspace</span></span>
          </div>
          <DashboardNavigation view={view} />
          <DashboardMenuFooter />
        </aside>

        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="ck-rail relative z-10 flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-4">
            <div className="hidden min-w-0 items-center gap-2 text-sm text-muted-ink lg:flex">
              <span className="ck-kicker">Workspace</span><ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-mint" /><span className="font-semibold text-white">{current.label}</span>
            </div>
            <div className="contents lg:hidden">
              <details ref={sections} className="group relative z-10" onKeyDown={(event) => {
                if (event.key === "Escape" && event.currentTarget.open) {
                  event.preventDefault();
                  closeSections();
                }
              }}>
                <summary ref={trigger} className="ck-button ck-button--secondary ck-button--compact cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                  <Menu aria-hidden="true" className="h-4 w-4 text-mint" /> Sections <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted-ink group-open:rotate-180" />
                </summary>
                <div className="ck-surface absolute left-0 top-full mt-2 max-h-[65dvh] w-56 max-w-[calc(100vw-3rem)] overflow-y-auto">
                  <DashboardNavigation view={view} onNavigate={(item) => {
                    closeSections();
                    focusAfterNavigation.current = item === view ? null : item;
                    if (item === view) scrollRegion.current?.focus({ preventScroll: true });
                  }} />
                  <DashboardMenuFooter />
                </div>
              </details>
            </div>
            {identity || session.status === "api-key" ? (
              <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1 sm:flex-none sm:gap-2">
                <Link href="/dashboard/profile" scroll={false} aria-label={identity ? `Signed in as ${identity.label}` : undefined} aria-current={view === "profile" ? "page" : undefined} className="flex min-h-11 min-w-0 items-center justify-end gap-1.5 rounded-xl px-1 text-right transition hover:bg-mint/[0.06] sm:gap-2 sm:px-1.5">
                  <div className="min-w-0">
                    {identity ? <span className="hidden text-[11px] text-muted-ink min-[385px]:block">Signed in as</span> : null}
                    <span className="block max-w-[18rem] truncate text-xs font-semibold leading-tight text-white sm:text-sm">{identity?.label ?? "API key session"}</span>
                  </div>
                  {identity ? <AccountAvatar isWallet={identity.isWallet} /> : null}
                </Link>
                <button type="button" onClick={onLogout} disabled={signingOut} aria-label={signingOut ? "Logging out…" : "Log out"} title="Log out" className={`${quietButton} ck-button--compact min-w-[2.75rem] shrink-0 hover:!border-coral/55 hover:!bg-coral/[0.06]`}>
                  {signingOut ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin text-coral motion-reduce:animate-none" /> : <LogOut aria-hidden="true" className="h-4 w-4 text-coral" />}
                  <span className="hidden min-[440px]:inline">{signingOut ? "Logging out…" : "Log out"}</span>
                </button>
              </div>
            ) : session.status === "signed-out" ? (
              <Link href="/dashboard/login" className={quietButton}>Sign in</Link>
            ) : (
              <span className="px-2 text-xs text-muted-ink" role="status">{session.status === "loading" ? "Checking session…" : "Session unavailable"}</span>
            )}
            {logoutError ? <p role="alert" className="basis-full border-t border-coral/25 pt-2 text-xs text-coral">Couldn’t log out. Please try again.</p> : null}
          </div>

          <div
            ref={scrollRegion}
            role="region"
            aria-labelledby="dashboard-view-title"
            tabIndex={0}
            onScroll={(event) => { scrollPositions.current[view] = event.currentTarget.scrollTop; }}
            className="dashboard-scroll min-h-0 flex-1 overflow-y-auto overscroll-y-contain rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mint"
          >
            <div ref={scrollContent} className="grid min-w-0 grid-cols-1 items-start gap-3 pb-5 pt-2.5 sm:gap-4 sm:pt-4">
              <header className={`ck-heading-frame dashboard-intro relative isolate${view === "earning" ? " dashboard-intro--compact" : ""}`}>
                <div className="flex min-w-0 items-center gap-2.5">
                  <current.icon aria-hidden="true" className="h-4 w-4 shrink-0 text-cobalt sm:h-5 sm:w-5" />
                  <h1 id="dashboard-view-title" className={`min-w-0 font-bold leading-none tracking-[-0.045em] text-white ${view === "earning" ? "text-xl sm:text-2xl" : "text-[clamp(1.6rem,4vw,2.85rem)]"}`}>{current.label}</h1>
                </div>
                {view !== "profile" ? (
                  <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh data" className={`${quietButton} ck-button--compact shrink-0`}>
                    <RefreshCw aria-hidden="true" className={`h-4 w-4 ${refreshing ? "motion-safe:animate-spin" : ""}`} /> {refreshing ? "Refreshing…" : "Refresh"}
                  </button>
                ) : null}
                <p className={view === "earning" ? "sr-only" : "col-span-full max-w-xl text-sm leading-5 text-white/70"}>{current.description}</p>
              </header>
              {children}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

function DashboardMenuFooter() {
  return <div className="border-t border-line px-4 pb-3">
    <Link href="/docs" className="flex min-h-11 items-center justify-between text-sm text-muted-ink transition hover:text-mint">Documentation <ArrowUpRight aria-hidden="true" className="h-4 w-4" /></Link>
    <CookiePreferencesButton />
  </div>;
}

function DashboardNavigation({ view, onNavigate }: {
  view: DashboardViewName;
  onNavigate?: (item: DashboardViewName) => void;
}) {
  return (
    <nav aria-label="Dashboard sections" className="ck-route-tabs grid gap-3 p-2.5">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="ck-kicker mb-1 px-2 text-muted-ink">{group.label}</p>
          <ul className="grid gap-0.5">
            {group.views.map((item) => {
              const { label, icon: Icon } = dashboardSections[item];
              const active = item === view;
              return (
                <li key={item}>
                  <Link href={dashboardHref(item)} scroll={false} onNavigate={() => onNavigate?.(item)} aria-current={active ? "page" : undefined} className="ck-tab w-full !justify-start text-sm font-medium">
                    <Icon aria-hidden="true" className="h-4 w-4 shrink-0" /> {label}
                    {active ? <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5" /> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
