"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Wallet } from "lucide-react";
import { useConnect, useConnection, useDisconnect, useSignMessage, useSwitchChain } from "wagmi";
import { WalletProvider } from "@/components/wallet-provider";
import { accountAccessHref, accountReturnTo, type AccountIntent } from "@/lib/account-access";

type Props = { intent: AccountIntent; returnTo?: string; authError?: string; disabled?: boolean };

export function SocialLogin(props: Props) {
  return <WalletProvider><SocialLoginOptions {...props} /></WalletProvider>;
}

function SocialLoginOptions({ intent, returnTo, authError, disabled = false }: Props) {
  const [providers, setProviders] = useState<{ google: boolean; wallet: boolean } | null>(null);
  const [error, setError] = useState(authError);
  const [busy, setBusy] = useState(false);
  const walletPending = useRef(false);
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
      .catch(() => { if (!controller.signal.aborted) setError("provider_load_failed"); });
    return () => controller.abort();
  }, []);

  async function walletLogin(connector?: (typeof connectors)[number]) {
    if (disabled || walletPending.current) return;
    walletPending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const connected = connector ? await connectAsync({ connector }) : null;
      const walletAddress = connected?.accounts[0] ?? address;
      if (!walletAddress) throw new Error("Connect a wallet to continue.");
      if ((connected?.chainId ?? chainId) !== 8453) await switchChainAsync({ chainId: 8453 });
      const challenge = await post("/api/dashboard/auth/wallet/challenge", { address: walletAddress, intent, returnTo });
      if (typeof challenge.message !== "string" || typeof challenge.challengeId !== "string") throw new Error("Invalid wallet challenge. Please retry.");
      const signature = await signMessageAsync({ account: walletAddress, message: challenge.message });
      if (!/^0x[0-9a-f]{130}$/i.test(signature)) throw new WalletAccessError("wallet_signature_not_supported");
      const result = await post("/api/dashboard/auth/wallet/verify", { challengeId: challenge.challengeId, signature });
      const destination = typeof result.returnTo === "string" ? accountReturnTo(result.returnTo, "login") : undefined;
      if (result.ok !== true || !destination) throw new WalletAccessError("wallet_failed");
      try { window.localStorage.removeItem("contextkit_api_key"); } catch { /* Wallet sessions do not depend on local storage. */ }
      window.location.replace(destination);
    } catch (cause) {
      setError(cause instanceof WalletAccessError ? cause.code :
        cause instanceof Error && cause.name === "ProviderNotFoundError" ? "wallet_provider_missing" :
        cause instanceof Error && cause.name === "UserRejectedRequestError" ? "wallet_rejected" : "wallet_failed");
    } finally {
      walletPending.current = false;
      setBusy(false);
    }
  }

  const buttonClass = "ck-button ck-button--secondary ck-button--compact w-full";
  const isSignup = intent === "signup";
  const unavailable = providers && (["google", "wallet"] as const).filter((provider) => !providers[provider]).map((provider) => provider === "google" ? "Google" : "Wallet");
  const optionsHint = [
    unavailable?.length ? `${unavailable.join(" and ")} unavailable.` : "",
    providers?.wallet ? "Wallet signs without payment." : ""
  ].filter(Boolean).join(" ");
  return <div className="space-y-1.5">
    <div className="grid grid-cols-2 gap-2" role="group" aria-label={isSignup ? "Sign up with" : "Sign in with"}>
    <button type="button" aria-label={isSignup ? "Sign up with Google" : "Sign in with Google"} className={buttonClass} disabled={!providers?.google || busy || disabled} onClick={() => {
      const params = new URLSearchParams({ intent });
      if (returnTo) params.set("returnTo", returnTo);
      window.location.assign(`/api/dashboard/auth/google?${params}`);
    }}><GoogleMark /> Google</button>
    <button type="button" aria-label={busy ? "Confirm in your wallet" : isSignup ? "Sign up with wallet" : "Sign in with wallet"} className={buttonClass} disabled={!providers?.wallet || busy || disabled} aria-expanded={!address ? choosingWallet : undefined} aria-controls={!address ? "account-wallet-options" : undefined} onClick={() => address ? void walletLogin() : setChoosingWallet((current) => !current)}>
      {busy ? <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Wallet className="h-4 w-4 text-mint" aria-hidden="true" />}{busy ? "Confirm" : "Wallet"}
    </button>
    </div>
    {optionsHint ? <p role={unavailable?.length ? "status" : undefined} className="text-xs leading-4 text-muted-ink">{optionsHint}</p> : null}
    {address ? <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-ink"><span>{address.slice(0, 6)}…{address.slice(-4)}</span><button type="button" disabled={busy} onClick={() => { disconnect(); setChoosingWallet(true); }} className="min-h-11 rounded-md px-2 text-mint underline underline-offset-4 focus-visible:outline focus-visible:outline-mint">Change wallet</button></div> : null}
    {!address ? <div id="account-wallet-options" hidden={!choosingWallet} className="ck-console space-y-2 p-3">
      {connectors.length ? connectors.map((connector) => <button type="button" key={connector.uid} disabled={busy || disabled} className={buttonClass} onClick={() => void walletLogin(connector)}>{connector.name}</button>) : <p className="text-sm text-muted-ink">Open this page in your wallet browser or install a compatible browser wallet.</p>}
      {connectors.length > 0 ? <p className="text-xs leading-5 text-muted-ink">On a phone, open ContextKit in your wallet&apos;s browser to connect.</p> : null}
    </div> : null}
    {error ? <div role="alert" className="rounded-lg border border-coral/30 bg-coral/10 p-3 text-sm leading-6 text-coral">
      {providerErrorMessage(error)}
      {intent === "login" && error === "social_account_not_found" ? <> <Link className="font-semibold underline underline-offset-4" href={accountAccessHref("signup", returnTo)}>Create an account</Link>.</> : null}
      {intent === "signup" && error === "social_account_exists" ? <> <Link className="font-semibold underline underline-offset-4" href={accountAccessHref("login", returnTo)}>Sign in instead</Link>.</> : null}
    </div> : null}
    {!optionsHint ? <div className="flex items-center gap-2 text-xs text-muted-ink"><span className="h-px flex-1 bg-line" />or use email<span className="h-px flex-1 bg-line" /></div> : null}
  </div>;
}

class WalletAccessError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const raw: unknown = await response.json().catch(() => ({}));
  const payload = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const error = payload.error as { code?: string } | undefined;
  if (!response.ok) throw new WalletAccessError(error?.code ?? (response.status === 429 ? "auth_rate_limited" : "wallet_failed"));
  return payload;
}

function providerErrorMessage(error: string) {
  switch (error) {
    case "google_verify_password_account": return "Verify your ContextKit email account first, then sign in with Google to connect it.";
    case "google_workspace_conflict": return "These sign-in methods could not be connected. Use the original sign-in method for this workspace.";
    case "google_confirmation_limited": return "Wait before requesting another confirmation code.";
    case "google_confirmation_unavailable": return "We could not send the confirmation email. Try again later.";
    case "social_account_not_found": return "There’s no ContextKit account for this Google or wallet identity yet.";
    case "social_account_exists": return "This Google or wallet identity already has a ContextKit account.";
    case "google_authorization_denied": return "Google authorization was cancelled. You can start again.";
    case "google_exchange_failed": return "Google couldn’t complete authentication. Start again or use another sign-in method.";
    case "invalid_challenge":
    case "challenge_used": return "This sign-in request expired or was already used. Start a new one.";
    case "provider_load_failed": return "Sign-in options couldn’t be loaded. Refresh to retry.";
    case "wallet_provider_missing": return "Open ContextKit from your wallet’s browser, then try again.";
    case "wallet_rejected": return "The wallet request was cancelled. Try again when ready.";
    case "invalid_wallet_signature": return "The signature did not match the selected wallet. Start again with the intended account.";
    case "wallet_signature_not_supported": return "Choose a standard wallet account. Smart-contract wallet signatures are not supported for sign-in.";
    case "auth_rate_limited": return "Too many attempts. Wait a few minutes before trying again.";
    case "auth_unavailable":
    case "auth_storage_not_configured": return "Authentication is temporarily unavailable. Please try again in a few minutes.";
    case "wallet_failed": return "Couldn’t connect or verify your wallet. Please try again.";
    default: return "Authentication couldn’t be completed. Please start again.";
  }
}

function GoogleMark() {
  return <svg viewBox="0 0 48 48" className="h-4 w-4" aria-hidden="true">
    <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5h6.6c3.9-3.6 6.1-8.8 6.1-14.9z" />
    <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5a12.3 12.3 0 0 1-18.3-6.5H5.8v5.2A20 20 0 0 0 24 44z" />
    <path fill="#FBBC05" d="M12.6 27.6a12 12 0 0 1 0-7.2v-5.2H5.8a20 20 0 0 0 0 17.6l6.8-5.2z" />
    <path fill="#EA4335" d="M24 12c3 0 5.6 1 7.7 3l5.8-5.7A19.3 19.3 0 0 0 24 4 20 20 0 0 0 5.8 15.2l6.8 5.2C14.2 15.5 18.7 12 24 12z" />
  </svg>;
}
