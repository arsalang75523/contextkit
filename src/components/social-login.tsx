"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Wallet } from "lucide-react";
import { useConnect, useConnection, useDisconnect, useSignMessage, useSwitchChain } from "wagmi";
import { WalletProvider } from "@/components/wallet-provider";

export function SocialLogin() {
  return <WalletProvider><SocialLoginOptions /></WalletProvider>;
}

function SocialLoginOptions() {
  const [providers, setProviders] = useState<{ google: boolean; wallet: boolean } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [choosingWallet, setChoosingWallet] = useState(false);
  const { address, chainId } = useConnection();
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const { connectors, connectAsync } = useConnect();
  const { signMessageAsync } = useSignMessage();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/dashboard/auth/providers", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Sign-in options could not be loaded. Refresh to retry.");
        setProviders(await response.json());
      })
      .catch(() => { if (!controller.signal.aborted) setError("Sign-in options could not be loaded. Refresh to retry."); });
    const reason = new URLSearchParams(window.location.search).get("error");
    if (reason) setError("Google sign-in could not be completed. Please try again.");
    return () => controller.abort();
  }, []);

  async function walletLogin(connector?: (typeof connectors)[number]) {
    setBusy(true);
    setError("");
    try {
      const connected = connector ? await connectAsync({ connector }) : null;
      const walletAddress = connected?.accounts[0] ?? address;
      if (!walletAddress) throw new Error("Connect a wallet to continue.");
      if ((connected?.chainId ?? chainId) !== 8453) await switchChainAsync({ chainId: 8453 });
      const challenge = await post("/api/dashboard/auth/wallet/challenge", { address: walletAddress });
      if (typeof challenge.message !== "string" || typeof challenge.challengeId !== "string") throw new Error("Invalid wallet challenge. Please retry.");
      const signature = await signMessageAsync({ account: walletAddress, message: challenge.message });
      await post("/api/dashboard/auth/wallet/verify", { challengeId: challenge.challengeId, signature });
      const returnTo = new URLSearchParams(window.location.search).get("returnTo");
      window.location.assign(returnTo?.startsWith("/oauth/authorize?") ? returnTo : "/dashboard");
    } catch (cause) {
      setError(cause instanceof Error && cause.name === "ProviderNotFoundError"
        ? "Open ContextKit from your wallet's browser, then try again."
        : cause instanceof Error ? cause.message : "Wallet sign-in failed. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  const buttonClass = "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-line bg-ink/55 px-4 text-sm font-medium text-white transition hover:border-mint/50 hover:bg-mint/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mint disabled:cursor-not-allowed disabled:opacity-50";
  return <div className="mt-4 space-y-2.5 sm:mt-6">
    <button type="button" className={buttonClass} disabled={!providers?.google || busy} onClick={() => {
      const returnTo = new URLSearchParams(window.location.search).get("returnTo");
      window.location.assign(`/api/dashboard/auth/google${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`);
    }}><span className="font-semibold" aria-hidden="true">G</span> Continue with Google</button>
    {providers && !providers.google ? <p className="text-xs leading-5 text-white/60">Google sign-in is unavailable.</p> : null}
    <button type="button" className={buttonClass} disabled={!providers?.wallet || busy} aria-expanded={!address ? choosingWallet : undefined} onClick={() => address ? void walletLogin() : setChoosingWallet((current) => !current)}>
      {busy ? <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Wallet className="h-4 w-4" aria-hidden="true" />}{busy ? "Confirm in your wallet…" : "Continue with wallet"}
    </button>
    {address ? <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-white/65"><span>{address.slice(0, 6)}…{address.slice(-4)}</span><button type="button" disabled={busy} onClick={() => { disconnect(); setChoosingWallet(true); }} className="min-h-11 rounded-md px-2 text-mint underline underline-offset-4 focus-visible:outline focus-visible:outline-mint">Change wallet</button></div> : null}
    {choosingWallet && !address ? <div className="space-y-2 rounded-xl border border-line p-3">
      {connectors.length ? connectors.map((connector) => <button type="button" key={connector.uid} disabled={busy} className={buttonClass} onClick={() => void walletLogin(connector)}>{connector.name}</button>) : <p className="text-sm text-white/60">Open this page in your wallet browser or install a compatible browser wallet.</p>}
      {connectors.length > 0 ? <p className="text-xs leading-5 text-white/65">On a phone, open ContextKit in your wallet&apos;s browser to connect.</p> : null}
    </div> : null}
    <p className="text-xs leading-5 text-white/45">Wallet sign-in uses a message signature. No transaction or payment is requested.</p>
    {error ? <p role="alert" className="text-sm text-coral [overflow-wrap:anywhere]">{error}</p> : null}
    <div className="flex items-center gap-3 pt-3 text-xs text-white/35"><span className="h-px flex-1 bg-line" />or use email<span className="h-px flex-1 bg-line" /></div>
  </div>;
}

async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const raw: unknown = await response.json().catch(() => ({}));
  const payload = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const error = payload.error as { message?: string } | undefined;
  if (!response.ok) throw new Error(typeof error?.message === "string" ? error.message : "Sign-in failed. Please retry.");
  return payload;
}
