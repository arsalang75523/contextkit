import type { Metadata } from "next";
import { ArrowUpRight, BadgeCheck, Fingerprint, MessageCircle, Radio, Send } from "lucide-react";

export const metadata: Metadata = {
  title: "Contact the ContextKit Developer",
  description: "Talk with the ContextKit builder about agent memory, x402 payments, MCP integrations, and evidence-backed skill marketplaces.",
  alternates: { canonical: "/contact-dev" },
  openGraph: {
    title: "Contact ContextKit Dev",
    description: "Bring a difficult agent workflow and build a sharper system with ContextKit.",
    url: "/contact-dev"
  }
};

const telegramHref = "https://t.me/Arsalang75";

const contacts = [
  { index: "01", label: "ContextKit dispatch", value: "@contextkitpro", href: "https://x.com/contextkitpro", description: "Product releases, demos, and public build signals.", icon: Radio, tone: "mint" },
  { index: "02", label: "Founder signal", value: "@ArsalanG75523", href: "https://x.com/ArsalanG75523", description: "Build notes, sharp takes, and direct project conversation.", icon: Fingerprint, tone: "aqua" },
  { index: "03", label: "Onchain frequency", value: "arsalang.eth", href: "https://farcaster.xyz/arsalang.eth", description: "Bankr, Base, and autonomous-agent ecosystem threads.", icon: BadgeCheck, tone: "amber" },
  { index: "04", label: "Fast lane", value: "@Arsalang75", href: telegramHref, description: "Direct integration questions and urgent collaboration.", icon: MessageCircle, tone: "coral" }
] as const;

export default function ContactDevPage() {
  return (
    <main className="contact-stage relative px-4 pb-10 pt-4 sm:px-5 sm:py-8 md:py-10">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-clip">
        <div className="contact-grid absolute inset-0" />
        <div className="contact-sun absolute -right-28 top-12 h-[31rem] w-[31rem] rounded-full" />
      </div>
      <div className="relative mx-auto max-w-7xl">
        <section className="contact-hero overflow-hidden rounded-[1.75rem] border border-white/[0.14]">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-white/10 px-4 py-3 font-mono text-[10px] uppercase tracking-[0.14em] text-white/45 sm:px-7 sm:tracking-[0.18em]">
            <span className="flex items-center gap-2 max-[479px]:basis-full"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-mint motion-safe:animate-pulse" /> Builder signal / open</span><span>Tehran · internet-native</span><span className="text-mint">ContextKit / 01</span>
          </div>
          <div className="grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            <div className="min-w-0 p-5 sm:p-10 xl:p-14">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-mint">Contact the developer</p>
              <h1 className="contact-title mt-4 max-w-4xl text-balance text-[clamp(2.25rem,10vw,3.75rem)] font-semibold leading-[0.94] tracking-[-0.07em] text-white sm:mt-6 sm:text-7xl lg:text-[clamp(4rem,7.4vw,7rem)] lg:leading-[0.82] lg:tracking-[-0.085em]">Build agents<br /><span className="text-mint">that remember.</span></h1>
              <p className="mt-5 max-w-xl text-base leading-7 text-white/65 sm:mt-8 sm:text-lg sm:leading-8">I build sharp infrastructure for autonomous systems: x402 payments, durable context, evidence-backed skill registries, and agent workflows that keep moving when the conversation ends.</p>
              <a href={telegramHref} target="_blank" rel="noreferrer" className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-mint/30 bg-mint/[0.09] px-3 py-2 text-center text-sm text-mint transition hover:border-mint hover:bg-mint/15 focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-mint sm:mt-7 sm:w-auto sm:px-4">
                <Send className="h-4 w-4 shrink-0" /> Fastest response: Telegram
              </a>
              <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2 font-mono text-[10px] uppercase tracking-[0.15em] text-white/45 sm:mt-8 sm:gap-x-6 sm:gap-y-3 sm:tracking-[0.17em]"><span>Independent builder</span><span className="text-mint">ContextKit founder</span><span>Bankr native</span></div>
            </div>
            <div className="contact-monogram relative flex min-w-0 flex-col justify-between gap-6 overflow-hidden border-t border-white/10 p-5 sm:min-h-[360px] sm:p-7 lg:border-l lg:border-t-0 lg:p-10">
              <div aria-hidden="true" className="contact-rings pointer-events-none absolute inset-0" />
              <div className="relative flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.17em] text-white/48"><span>Operator profile</span><span>AG / 2026</span></div>
              <div aria-hidden="true" className="contact-mark relative select-none text-[clamp(5.5rem,24vw,9rem)] font-semibold leading-[0.68] tracking-[-0.14em] text-white sm:text-[clamp(9rem,22vw,13rem)] lg:text-[clamp(9rem,20vw,17rem)]">AG</div>
              <div className="relative max-w-xs border-l border-mint/50 pl-4 text-sm leading-6 text-white/65">I care about the moment an agent stops being a chat window and starts becoming an operator.</div>
            </div>
          </div>
          <div className="contact-ticker border-t border-white/10 py-2.5 font-mono text-[10px] uppercase tracking-[0.22em] text-white/45 sm:py-3 sm:tracking-[0.28em]"><div className="contact-ticker-track"><span>agent memory</span><span>verified skills</span><span>x402 payments</span><span>context architecture</span><span aria-hidden="true">agent memory</span><span aria-hidden="true">verified skills</span><span aria-hidden="true">x402 payments</span><span aria-hidden="true">context architecture</span></div></div>
        </section>

        <section className="mt-8 grid gap-5 sm:mt-14 sm:gap-8 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
          <div className="min-w-0 lg:pt-5">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-mint">Choose a channel</p>
            <h2 className="mt-3 max-w-sm text-balance text-3xl font-semibold leading-[1.02] tracking-[-0.045em] text-white sm:mt-4 md:text-4xl">Bring a difficult workflow. Leave with a sharper system.</h2>
            <p className="mt-4 max-w-sm leading-7 text-white/58 sm:mt-5">SDK integrations, Bankr-hosted x402, API credit flows, MCP connections, or a strange agent problem worth solving.</p>
          </div>
          <div className="min-w-0 divide-y divide-line border-y border-line">
            {contacts.map((contact) => {
              const Icon = contact.icon;
              const accent = contact.tone === "mint" ? "text-mint" : contact.tone === "aqua" ? "text-aqua" : contact.tone === "amber" ? "text-amber" : "text-coral";
              return (
                <a key={contact.href} href={contact.href} target="_blank" rel="noreferrer" className="contact-channel group grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-2.5 py-4 focus-visible:outline focus-visible:outline-offset-2 focus-visible:outline-mint max-sm:before:hidden max-sm:hover:!pl-0 sm:grid-cols-[44px_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:py-6">
                  <span className={`pt-0.5 font-mono text-xs ${accent}`}>{contact.index}</span>
                  <div className="min-w-0">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/42">{contact.label}</p>
                    <h3 className="mt-1.5 text-xl font-medium tracking-[-0.03em] text-white transition [overflow-wrap:anywhere] group-hover:text-mint sm:mt-2 sm:text-2xl">{contact.value}</h3>
                    <p className="mt-1.5 text-sm leading-6 text-white/55 sm:mt-2">{contact.description}</p>
                  </div>
                  <span aria-hidden="true" className={`relative grid h-10 w-10 place-items-center self-center rounded-full border border-white/15 bg-white/[0.025] ${accent} transition duration-300 group-hover:border-current group-hover:bg-white/[0.08] sm:h-11 sm:w-11 motion-safe:sm:group-hover:scale-110`}>
                    <Icon className="h-4 w-4" />
                    <ArrowUpRight className="absolute right-1 top-1 h-2.5 w-2.5 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100" />
                  </span>
                </a>
              );
            })}
          </div>
        </section>

        <section className="mt-8 grid gap-5 border-t border-line pt-5 sm:mt-14 sm:gap-4 sm:pt-6 md:grid-cols-3"><Manifesto number="01" title="No generic AI wrappers" text="Systems should have an opinion about memory, payment, and failure states." /><Manifesto number="02" title="Payable primitives" text="Agents need infrastructure they can call, settle, and trust on their own." /><Manifesto number="03" title="Context is a product surface" text="The right memory changes what the next agent is capable of doing." /></section>
      </div>
    </main>
  );
}

function Manifesto({ number, title, text }: { number: string; title: string; text: string }) {
  return <article className="border-l border-white/12 pl-4"><p className="font-mono text-[10px] text-mint">{number}</p><h3 className="mt-3 text-lg font-semibold text-white">{title}</h3><p className="mt-2 text-sm leading-6 text-white/55">{text}</p></article>;
}
