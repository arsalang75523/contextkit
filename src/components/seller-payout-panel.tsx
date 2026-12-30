"use client";

import { Check, ExternalLink, LoaderCircle, LogOut, ShieldCheck, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { useConnect, useConnection, useDisconnect, useSignMessage } from "wagmi";
import { PayoutConfirmationButton } from "@/components/payout-confirmation-button";
import { WalletProvider } from "@/components/wallet-provider";
import { positiveUsdcMicros, usdcQuantum } from "@/lib/pricing";

type PayoutRequest = {
  id?: string;
  amountUsd?: number;
  status?: string;
  destination?: string;
  createdAt?: string;
  txHash?: string;
  automatic?: { phase: string };
  nativeSettlement?: { chain: "base" | "robinhood" };
  note?: string;
};

type PayoutData = {
  availableUsd?: number;
  reservedUsd?: number;
  paidOutUsd?: number;
  maximumPayoutUsd?: number;
  payoutMode?: "automatic" | "manual";
  settlement?: string;
  networkOptions?: Array<{ chain: "base" | "robinhood"; symbol: string; network: string }>;
  historicalReviewUsd?: number;
  wallet?: {
    address?: string;
    verifiedAt?: string;
  } | null;
  requests?: PayoutRequest[];
};

type ChallengePayload = {
  message?: string;
  error?: { message?: string };
};

export function SellerPayoutPanel({
  payout,
  onRefresh
}: {
  payout: PayoutData;
  onRefresh: () => Promise<void>;
}) {
  return (
    <WalletProvider>
      <SellerPayoutPanelInner payout={payout} onRefresh={onRefresh} />
    </WalletProvider>
  );
}

function SellerPayoutPanelInner({
  payout,
  onRefresh
}: {
  payout: PayoutData;
  onRefresh: () => Promise<void>;
}) {
  const { address, isConnected } = useConnection();
  const { connectors, connectAsync, error: connectError, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { signMessageAsync } = useSignMessage();
  const availableUsd = Number(payout.availableUsd ?? 0);
  const automatic = payout.payoutMode === "automatic";
  const native = payout.networkOptions !== undefined;
  const [selectedChain, setSelectedChain] = useState<"base" | "robinhood">("base");
  const offeredChain = payout.networkOptions?.find(option => option.chain === selectedChain) ?? payout.networkOptions?.[0];
  const chain = native ? offeredChain?.chain ?? "base" : "base";
  const asset = chain === "robinhood" ? "USDG" : "USDC";
  const networkLabel = chain === "robinhood" ? "Robinhood Chain" : "Base";
  const networkReady = !native || Boolean(offeredChain);
  const claimable = Math.min(availableUsd, payout.maximumPayoutUsd ?? availableUsd);
  const verifiedAddress = payout.wallet?.address;
  const [amount, setAmount] = useState(claimable ? String(claimable) : "");
  const [phase, setPhase] = useState<"idle" | "challenging" | "signing" | "verifying" | "requesting">("idle");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const walletConnector = connectors.find((connector) => connector.type === "injected") ?? connectors[0];
  const busy = phase !== "idle";
  const walletMatches = Boolean(
    address && verifiedAddress && address.toLowerCase() === verifiedAddress.toLowerCase()
  );
  const inFlight = payout.requests?.some(r => r.status === "approved" && r.automatic && ["queued", "sending", "confirming"].includes(r.automatic.phase));
  const refreshPayout = useRef(onRefresh);
  useEffect(() => { refreshPayout.current = onRefresh; }, [onRefresh]);
  useEffect(() => {
    if (!inFlight) return;
    let refreshing = false;
    const timer = window.setInterval(async () => {
      if (refreshing || document.visibilityState !== "visible") return;
      refreshing = true;
      try { await refreshPayout.current(); } catch { /* Leave the last ledger visible and retry on the next poll. */ }
      finally { refreshing = false; }
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [inFlight]);

  useEffect(() => {
    setAmount(claimable > 0 ? String(claimable) : "");
  }, [claimable]);

  const amountUsd = Number(amount);
  const validAmount = /^\d+(?:\.\d{1,6})?$/.test(amount)
    && positiveUsdcMicros(amountUsd) !== null && amountUsd <= claimable && networkReady;

  async function verifyPayoutWallet() {
    if (!address) return;
    setError("");
    setMessage("");
    try {
      setPhase("challenging");
      const challengeResponse = await fetch("/api/dashboard/payout/wallet/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address })
      });
      const challenge = await challengeResponse.json() as ChallengePayload;
      if (!challengeResponse.ok || !challenge.message) {
        throw new Error(challenge.error?.message ?? "Could not create the wallet verification challenge.");
      }

      setPhase("signing");
      const signature = await signMessageAsync({ message: challenge.message });
      setPhase("verifying");
      const verifyResponse = await fetch("/api/dashboard/payout/wallet/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, signature })
      });
      const verified = await verifyResponse.json() as ChallengePayload;
      if (!verifyResponse.ok) {
        throw new Error(verified.error?.message ?? "Wallet signature verification failed.");
      }

      setMessage("Payout wallet verified. No transaction or token approval was requested.");
      await onRefresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPhase("idle");
    }
  }

  async function requestPayout() {
    if (!verifiedAddress || busy) return;
    if (!validAmount) {
      setError(networkReady ? `Enter a positive amount up to ${formatAmount(claimable)} ${asset}, using at most six decimal places.` : "No payout network is currently available.");
      return;
    }
    setError("");
    setMessage("");
    setPhase("requesting");
    try {
      const intentKey = `ck-claim:${verifiedAddress.toLowerCase()}:${amountUsd}${native ? `:${chain}` : ""}`;
      const claimId = sessionStorage.getItem(intentKey) ?? crypto.randomUUID();
      sessionStorage.setItem(intentKey, claimId);
      const response = await fetch("/api/dashboard/payout/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountUsd, expectedDestination: verifiedAddress, claimId, ...(native && { chain }) })
      });
      const payload = await response.json() as ChallengePayload & { payout?: PayoutRequest };
      if (!response.ok) throw new Error(payload.error?.message ?? "Payout request failed.");
      sessionStorage.removeItem(intentKey);
      setMessage(payload.payout?.status === "paid" ? "This claim is already paid. See the transaction below."
        : payload.payout?.automatic ? "Claim recorded. Track the transfer to your verified wallet below. Do not submit a second claim."
        : "Amount reserved for manual approval. No transfer has been sent yet.");
      await onRefresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPhase("idle");
    }
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-[1.25rem] border border-amber/20 bg-amber/[0.035] [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between gap-3 border-b border-amber/15 px-4 py-4 sm:px-5">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-amber">Settlement ledger</p>
          <h3 className="mt-1 text-xl font-semibold text-white">{native ? "Stablecoin payouts" : "USDC payouts on Base"}</h3>
        </div>
        <BanknoteMark />
      </div>

      <div className="p-4 sm:p-5">
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-amber/15 bg-amber/15 sm:grid-cols-3">
          <PayoutMetric label="Available" value={`$${formatAmount(availableUsd)}`} />
          <PayoutMetric label="Reserved" value={`$${formatAmount(Number(payout.reservedUsd ?? 0))}`} />
          <PayoutMetric label="Paid" value={`$${formatAmount(Number(payout.paidOutUsd ?? 0))}`} />
        </dl>
        {native && Boolean(payout.historicalReviewUsd) && <p className="mt-3 text-xs leading-5 text-muted-ink">${formatAmount(payout.historicalReviewUsd!)} of historical earnings are awaiting separate settlement review.</p>}

        {!isConnected ? (
          <div className="mt-4 rounded-xl border border-line bg-ink/60 p-3 sm:mt-5 sm:p-4">
            <div className="flex gap-3">
              <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-amber/25 bg-amber/10 text-amber sm:h-10 sm:w-10">
                <Wallet className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="font-medium text-white">{verifiedAddress ? "Connect a wallet to change the receiver." : "Connect the wallet that should receive seller payouts."}</p>
                <p className="mt-1 text-xs leading-5 text-muted-ink">Verification signs a human-readable message only. ContextKit never requests custody, approval, or spending access.</p>
              </div>
            </div>
            <button
              type="button"
              disabled={isConnecting || !walletConnector}
              onClick={() => walletConnector && void connectAsync({ connector: walletConnector }).catch(() => undefined)}
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-mint px-3 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isConnecting ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" /> : <Wallet className="h-4 w-4 shrink-0" />}
              Connect payout wallet
            </button>
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-line bg-ink/60 p-3 sm:mt-5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-ink">Connected wallet</p>
                <p className="mt-1 font-mono text-sm text-white">{shortAddress(address)}</p>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] ${walletMatches ? "border-mint/25 bg-mint/10 text-mint" : "border-amber/25 bg-amber/10 text-amber"}`}>
                  {walletMatches ? "verified receiver" : "signature required"}
                </span>
                <button type="button" onClick={() => disconnect()} aria-label="Disconnect payout wallet" className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-line text-muted-ink transition hover:border-coral/40 hover:text-coral">
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {!walletMatches ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void verifyPayoutWallet()}
                className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-amber/35 bg-amber/[0.08] px-3 py-2 text-sm font-semibold text-amber transition hover:bg-amber/15 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {busy ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" /> : <ShieldCheck className="h-4 w-4 shrink-0" />}
                {verificationLabel(phase)}
              </button>
            ) : null}
          </div>
        )}

        {verifiedAddress ? (
          <div className="mt-4 rounded-xl border border-line bg-ink/60 p-3 sm:mt-5 sm:p-4">
            {native && <label className="mb-3 block">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-ink">Payout network</span>
              <select value={networkReady ? chain : ""} disabled={busy || !networkReady}
                onChange={event => setSelectedChain(event.target.value as "base" | "robinhood")}
                className="mt-2 min-h-11 w-full rounded-lg border border-line bg-carbon px-3 text-sm text-white focus-visible:outline focus-visible:outline-amber">
                {!networkReady && <option value="">Temporarily unavailable</option>}
                {payout.networkOptions?.map(option => <option key={option.chain} value={option.chain}>{option.chain === "base" ? "Base" : "Robinhood Chain"} · {option.symbol}</option>)}
              </select>
            </label>}
            <label className="block">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-ink">Payout amount ({asset})</span>
              <span className="mt-2 flex h-12 items-center rounded-lg border border-line bg-carbon/70 px-3 focus-within:border-amber/45">
                <input
                  type="number"
                  min={usdcQuantum}
                  max={claimable}
                  step={usdcQuantum}
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  disabled={busy}
                  aria-describedby="payout-preview payout-receiver"
                  className="h-full min-w-0 flex-1 bg-transparent pr-2 text-base tabular-nums text-white outline-none"
                />
                <span aria-hidden="true" className="shrink-0 font-mono text-xs text-muted-ink">{asset}</span>
              </span>
            </label>
            <p id="payout-preview" className="mt-3 text-xs leading-5 text-muted-ink">
              {!networkReady ? "No payout network is currently available." : validAmount
                ? `Requested payout: ${formatAmount(amountUsd)} ${asset} on ${networkLabel} (≈ $${formatAmount(amountUsd)}). ${automatic ? "Historical Base payout." : "Subject to manual approval."}`
                : claimable > 0 ? `Enter a positive amount up to ${formatAmount(claimable)} ${asset} (up to six decimal places).`
                : "No funds are available to claim right now."}
            </p>
            <p id="payout-receiver" className="mt-2 text-xs leading-5 text-muted-ink">
              Receiver: <span className="block font-mono text-white/80">{verifiedAddress}</span>
            </p>
            {automatic && <p className="mt-2 text-xs leading-5 text-muted-ink">Only confirmed sales are claimable. {payout.maximumPayoutUsd === 0 ? "Automatic payouts are temporarily unavailable." : `Limit per claim: ${formatAmount(payout.maximumPayoutUsd ?? claimable)} USDC.`}</p>}
            <PayoutConfirmationButton
              disabled={busy || !validAmount}
              amountUsd={amountUsd}
              destination={verifiedAddress}
              chain={chain}
              onConfirm={requestPayout}
              className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-mint px-3 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {phase === "requesting" ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" /> : <Check className="h-4 w-4 shrink-0" />}
              {automatic ? "Claim USDC" : `Request ${asset} payout`}
            </PayoutConfirmationButton>
          </div>
        ) : null}
        {connectError ? <p role="alert" className="mt-3 text-sm text-coral">{errorMessage(connectError)}</p> : null}
        {error ? <p role="alert" className="mt-3 rounded-lg border border-coral/20 bg-coral/[0.06] p-3 text-sm text-coral">{error}</p> : null}
        {message ? <p role="status" className="mt-3 rounded-lg border border-mint/20 bg-mint/[0.06] p-3 text-sm text-mint">{message}</p> : null}

        <PayoutHistory requests={Array.isArray(payout.requests) ? payout.requests : []} />
      </div>
    </div>
  );
}

function PayoutMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-3 bg-carbon/85 p-3 sm:block">
      <dt className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-ink">{label}</dt>
      <dd className="text-right font-mono text-sm tabular-nums text-white sm:mt-1 sm:text-left">{value}</dd>
    </div>
  );
}

function PayoutHistory({ requests }: { requests: PayoutRequest[] }) {
  if (!requests.length) {
    return <p className="mt-4 border-t border-amber/10 pt-4 text-xs leading-5 text-muted-ink">No payout requests yet. Earned funds stay available until you submit one.</p>;
  }

  return (
    <div className="mt-5 border-t border-amber/10 pt-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-ink">Recent payout requests</p>
      <div className="mt-3 grid gap-2">
        {requests.slice(0, 4).map((request, index) => (
          <div key={request.id ?? index} className="rounded-lg border border-line bg-carbon/65 px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 font-mono tabular-nums text-white">{formatAmount(Number(request.amountUsd ?? 0))} {request.nativeSettlement?.chain === "robinhood" ? "USDG" : "USDC"}</span>
              <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] ${request.status === "paid" ? "border-mint/25 text-mint" : request.status === "rejected" ? "border-coral/25 text-coral" : "border-amber/25 text-amber"}`}>
                {request.automatic && request.status === "approved" ? request.automatic.phase : request.status ?? "requested"}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
              <span className="text-muted-ink">{request.createdAt ? new Date(request.createdAt).toLocaleDateString() : "Pending"}</span>
              {request.txHash && /^0x[0-9a-f]{64}$/i.test(request.txHash) ? (
                <a href={`${request.nativeSettlement?.chain === "robinhood" ? "https://robinhoodchain.blockscout.com" : "https://basescan.org"}/tx/${request.txHash}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-aqua hover:underline">
                  View transaction <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ) : null}
            </div>
            {request.automatic && request.note && <p className="mt-1 text-muted-ink">{request.note}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

function formatAmount(value: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

function BanknoteMark() {
  return (
    <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-amber/25 bg-amber/10 text-amber">
      <Wallet className="h-4 w-4" />
    </span>
  );
}

function verificationLabel(phase: string) {
  if (phase === "challenging") return "Creating verification message";
  if (phase === "signing") return "Sign message in wallet";
  if (phase === "verifying") return "Verifying signature";
  return "Verify as payout wallet";
}

function shortAddress(address?: Address | string) {
  if (!address) return "Not configured";
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return "The payout wallet action could not be completed.";
}
