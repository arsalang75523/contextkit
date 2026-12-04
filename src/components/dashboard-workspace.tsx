import Link from "next/link";
import { Activity, ArrowUpRight, BarChart3, ChevronDown, ChevronRight, CircleGauge, CreditCard, KeyRound, LayoutGrid, Menu, RefreshCw, Store, UserRound, Wallet, Webhook } from "lucide-react";
import type { ReactNode } from "react";
import { accountIdentity, type DashboardSession } from "@/components/dashboard-identity";
import { AccountAvatar } from "@/components/dashboard-profile";

export const dashboardSections = {
  overview: { label: "Overview", description: "Monitor your ContextKit activity and jump back into your developer tools.", icon: BarChart3 },
  usage: { label: "Usage", description: "Inspect request volume by endpoint and review recent API calls.", icon: Activity },
  skills: { label: "Seller", description: "Manage skill listings, track sales, and request payouts.", icon: Store },
  payments: { label: "Payments", description: "Follow the x402 payments tracked by ContextKit.", icon: CreditCard },
  credits: { label: "Credits", description: "Review your balance and fund SDK and MCP calls.", icon: Wallet },
  keys: { label: "API keys", description: "Create, review, and revoke scoped credentials for your integrations.", icon: KeyRound },
  webhooks: { label: "Webhooks", description: "Register endpoints, check deliveries, and replay events.", icon: Webhook },
  readiness: { label: "Readiness", description: "Review the public launch gates and their supporting evidence.", icon: CircleGauge },
  profile: { label: "Profile", description: "Review the account and sign-in details associated with this workspace.", icon: UserRound }
} as const;

export type DashboardViewName = keyof typeof dashboardSections;

const groups: { label: string; views: DashboardViewName[] }[] = [
  { label: "Workspace", views: ["overview", "usage", "skills", "payments", "credits"] },
  { label: "Developer", views: ["keys", "webhooks", "readiness"] },
  { label: "Account", views: ["profile"] }
];

export const quietButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-line bg-ink/40 px-3.5 text-sm font-medium text-white/80 transition hover:border-mint/40 hover:text-mint disabled:opacity-50";
export const primaryButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-mint px-4 text-sm font-semibold text-ink transition hover:bg-white disabled:opacity-50";

export function dashboardHref(view: DashboardViewName) {
  return view === "overview" ? "/dashboard" : `/dashboard/${view}`;
}

export function DashboardWorkspace({ view, session, onRefresh, refreshing, children }: {
  view: DashboardViewName;
  session: DashboardSession;
  onRefresh: () => void;
  refreshing: boolean;
  children: ReactNode;
}) {
  const current = dashboardSections[view];
  const identity = session.status === "account" ? accountIdentity(session.account) : null;

  return (
    <main className="relative min-h-[80vh] min-w-0 px-3 py-4 sm:px-5 sm:py-7 [&_:is(a,button,summary):focus-visible]:outline [&_:is(a,button,summary):focus-visible]:outline-2 [&_:is(a,button,summary):focus-visible]:-outline-offset-2 [&_:is(a,button,summary):focus-visible]:outline-mint">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="agent-grid absolute inset-0 opacity-45" />
        <div className="absolute -top-36 right-[-6rem] h-[30rem] w-[40rem] rounded-full bg-mint/[0.07] blur-[125px]" />
      </div>
      <div className="relative mx-auto grid max-w-7xl gap-4 sm:gap-5 lg:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)]">
        <aside className="sticky top-[5.5rem] hidden self-start overflow-hidden rounded-2xl border border-line bg-carbon/90 lg:block">
          <div className="flex items-center gap-2.5 border-b border-line px-4 py-4">
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-mint/20 bg-mint/10 text-mint"><LayoutGrid aria-hidden="true" className="h-4 w-4" /></span>
            <span className="text-sm font-semibold tracking-tight">Developer workspace</span>
          </div>
          <DashboardNavigation view={view} />
          <Link href="/docs" className="flex min-h-11 items-center justify-between border-t border-line px-4 text-sm text-white/65 transition hover:text-mint">Documentation <ArrowUpRight aria-hidden="true" className="h-4 w-4" /></Link>
        </aside>

        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-line bg-carbon/85 px-3 py-2.5 sm:px-4">
            <div className="hidden min-w-0 items-center gap-2 text-sm text-white/65 lg:flex">
              <span>Workspace</span><ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-mint/60" /><span className="font-medium text-white">{current.label}</span>
            </div>
            <div className="contents lg:hidden">
              <details className="group relative z-10">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-white/90 hover:bg-white/[0.04] [&::-webkit-details-marker]:hidden">
                  <Menu aria-hidden="true" className="h-4 w-4 text-mint" /> Sections <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-white/55 group-open:rotate-180" />
                </summary>
                <div className="absolute left-0 top-full mt-2 max-h-[65dvh] w-56 max-w-[calc(100vw-3rem)] overflow-y-auto rounded-2xl border border-line bg-carbon shadow-[0_16px_48px_rgba(0,0,0,0.65)]">
                  <DashboardNavigation view={view} onNavigate={(event) => event.currentTarget.closest("details")?.removeAttribute("open")} />
                </div>
              </details>
            </div>
            {identity ? (
              <Link href="/dashboard/profile" aria-current={view === "profile" ? "page" : undefined} className="flex min-h-11 min-w-0 max-w-full flex-1 items-center justify-end gap-2 rounded-xl px-1.5 text-right transition hover:bg-mint/[0.06] sm:flex-none">
                <div className="min-w-0">
                  <span className="block text-[11px] text-white/65">Signed in as</span>
                  <span className="block max-w-[18rem] truncate text-sm font-semibold text-white">{identity.label}</span>
                </div>
                <AccountAvatar identity={identity} />
              </Link>
            ) : session.status === "signed-out" || session.status === "api-key" ? (
              <Link href={session.status === "api-key" && view !== "profile" ? "/dashboard/profile" : "/dashboard/login"} className={quietButton}>
                {session.status === "api-key" && view !== "profile" ? "API key session" : "Sign in"}
              </Link>
            ) : (
              <span className="px-2 text-xs text-white/65" role="status">{session.status === "loading" ? "Checking session…" : "Session unavailable"}</span>
            )}
          </div>

          <header className="relative isolate my-4 overflow-hidden rounded-2xl border border-mint/20 bg-carbon/80 p-4 sm:my-5 sm:p-6">
            <div aria-hidden="true" className="agent-grid pointer-events-none absolute inset-0 -z-10 opacity-50" />
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,_rgba(115,243,195,0.13),_transparent_70%)]" />
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-mint"><current.icon aria-hidden="true" className="h-4 w-4" /> {view === "profile" ? "Account" : "Developer workspace"}</p>
                <h1 className="mt-2 text-3xl font-semibold tracking-[-0.055em] text-white sm:text-4xl">{current.label}</h1>
                <p className="mt-2 max-w-xl text-sm leading-6 text-white/70">{current.description}</p>
              </div>
              {view !== "profile" ? (
                <button type="button" onClick={onRefresh} disabled={refreshing} className={quietButton}>
                  <RefreshCw aria-hidden="true" className={`h-4 w-4 ${refreshing ? "motion-safe:animate-spin" : ""}`} /> {refreshing ? "Refreshing…" : "Refresh data"}
                </button>
              ) : null}
            </div>
          </header>

          {children}
        </div>
      </div>
    </main>
  );
}

function DashboardNavigation({ view, onNavigate }: {
  view: DashboardViewName;
  onNavigate?: React.MouseEventHandler<HTMLAnchorElement>;
}) {
  return (
    <nav aria-label="Dashboard sections" className="grid gap-4 p-3">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="mb-1 px-2 font-mono text-[10px] uppercase tracking-[0.13em] text-white/60">{group.label}</p>
          <ul className="grid gap-0.5">
            {group.views.map((item) => {
              const { label, icon: Icon } = dashboardSections[item];
              const active = item === view;
              return (
                <li key={item}>
                  <Link href={dashboardHref(item)} onClick={onNavigate} aria-current={active ? "page" : undefined} className={`flex min-h-11 items-center gap-2.5 rounded-lg border px-2 text-sm transition ${active ? "border-mint/25 bg-mint/10 font-semibold text-mint" : "border-transparent text-white/70 hover:bg-white/[0.05] hover:text-white"}`}>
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
