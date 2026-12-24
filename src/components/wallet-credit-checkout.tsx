"use client";

import { Check, ExternalLink, LoaderCircle, LogOut, ShieldCheck, Wallet, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { BaseError, erc20Abi, type Address, type Hash, type Hex, isAddress } from "viem";
import { useConnect, useConnection, useDisconnect, usePublicClient, useSignMessage, useSwitchChain, useWriteContract } from "wagmi";
import {
  dashboardTopUpChainConfig,
  dashboardTopUpDisplayName,
  dashboardTopUpExplorerTxUrl,
  type DashboardTopUpChain
} from "@/lib/dashboard-credit-topup";

export type CreditInvoicePayload = {
  invoice: {
    id: string;
    amountUsdc: string;
    amountUnits: string;
    payTo: string;
    tokenContract: string;
    network?: DashboardTopUpChain;
    asset?: "USDC" | "USDG";
    chainId?: number;
  };
};
export type PrepareCreditInvoice = (payer: Address, chain: DashboardTopUpChain, sign: (message: string) => Promise<Hex>) => Promise<CreditInvoicePayload>;

type CheckoutChainOption = {
  chain: DashboardTopUpChain;
  chainId: number;
  network: string;
  asset: string;
  available: boolean;
};

type PaymentState =
  | { phase: "idle" }
  | { phase: "preparing" }
  | { phase: "authorizing" }
  | { phase: "signing" }
  | { phase: "confirming"; hash: Hash; invoiceId: string; chain: DashboardTopUpChain }
  | { phase: "verifying"; hash: Hash; invoiceId: string; chain: DashboardTopUpChain }
  | { phase: "complete"; hash: Hash; chain: DashboardTopUpChain }
  | { phase: "error"; message: string; hash?: Hash; invoiceId?: string; chain?: DashboardTopUpChain };

const defaultChains: CheckoutChainOption[] = [
  { chain: "robinhood", chainId: 4663, network: "Robinhood Chain", asset: "USDG", available: true },
  { chain: "base", chainId: 8453, network: "Base", asset: "USDC", available: true }
];

export function WalletCreditCheckout({
  amount,
  onAmountChange,
  onCreateInvoice,
  onVerifyPayment
}: {
  amount: string;
  onAmountChange: (value: string) => void;
  onCreateInvoice: PrepareCreditInvoice;
  onVerifyPayment: (invoiceId: string, txHash: Hash) => Promise<void>;
}) {
  const { address, chainId, isConnected } = useConnection();
  const { connectors, connectAsync, error: connectError, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const { signMessageAsync } = useSignMessage();
  const { writeContractAsync } = useWriteContract();
  const [selectedChain, setSelectedChain] = useState<DashboardTopUpChain>("robinhood");
  const [chainOptions, setChainOptions] = useState<CheckoutChainOption[]>(defaultChains);
  const selected = chainOptions.find((option) => option.chain === selectedChain) ?? defaultChains[0];
  const publicClient = usePublicClient({ chainId: selected.chainId });
  const [payment, setPayment] = useState<PaymentState>({ phase: "idle" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/dashboard/credits/checkout", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const payload = await response.json() as { defaultChain?: DashboardTopUpChain; chains?: CheckoutChainOption[] };
        if (!Array.isArray(payload.chains) || !payload.chains.length) return;
        setChainOptions(payload.chains);
        const preferred = payload.chains.find((option) => option.chain === (payload.defaultChain ?? "robinhood") && option.available)
          ?? payload.chains.find((option) => option.available)
          ?? payload.chains[0];
        if (preferred) setSelectedChain(preferred.chain);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const numericAmount = Number(amount);
  const busy = ["preparing", "authorizing", "signing", "confirming", "verifying"].includes(payment.phase);
  const awaitingVerification = payment.phase === "error" && Boolean(payment.hash);
  const onSelectedChain = chainId === selected.chainId;
  const walletConnector = connectors.find((connector) => connector.type === "injected") ?? connectors[0];
  const selectedConfig = dashboardTopUpChainConfig(selected.chain);

  async function verify(invoiceId: string, hash: Hash, chain: DashboardTopUpChain) {
    setPayment({ phase: "verifying", invoiceId, hash, chain });
    try {
      await onVerifyPayment(invoiceId, hash);
      setPayment({ phase: "complete", hash, chain });
    } catch (error) {
      setPayment({ phase: "error", message: errorMessage(error), invoiceId, hash, chain });
    }
  }

  async function pay() {
    if (!isConnected || !address) return;
    if (!selected.available) {
      setPayment({ phase: "error", message: `${selected.network} checkout is not configured.` });
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount < 1) {
      setPayment({ phase: "error", message: `Minimum credit purchase is 1 ${selected.asset}.` });
      return;
    }

    let submitted: { hash: Hash; invoiceId: string; chain: DashboardTopUpChain } | undefined;
    try {
      setPayment({ phase: "preparing" });
      if (!onSelectedChain) await switchChainAsync({ chainId: selected.chainId });
      if (!publicClient) throw new Error(`${selected.network} RPC is unavailable. Retry in a moment.`);

      const payload = await onCreateInvoice(address, selected.chain, (message) => {
        setPayment({ phase: "authorizing" });
        return signMessageAsync({ account: address, message });
      });
      const invoice = payload.invoice;
      if (!invoice?.id || !isAddress(invoice.payTo) || !isAddress(invoice.tokenContract) || !/^\d+$/.test(invoice.amountUnits)) {
        throw new Error("The payment invoice returned invalid onchain details.");
      }
      const invoiceChain = invoice.network === "robinhood" ? "robinhood" : selected.chain;
      const invoiceChainId = invoice.chainId ?? dashboardTopUpChainConfig(invoiceChain).chainId;
      if (invoiceChainId !== selected.chainId) throw new Error("The invoice network does not match the selected checkout chain.");

      setPayment({ phase: "signing" });
      const hash = await writeContractAsync({
        abi: erc20Abi,
        account: address,
        address: invoice.tokenContract as Address,
        functionName: "transfer",
        args: [invoice.payTo as Address, BigInt(invoice.amountUnits)],
        chainId: invoiceChainId
      });

      submitted = { invoiceId: invoice.id, hash, chain: invoiceChain };
      setPayment({ phase: "confirming", ...submitted });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
      if (receipt.status !== "success") throw new Error(`The ${invoice.asset ?? selected.asset} transfer reverted on ${dashboardTopUpDisplayName(invoiceChain)}.`);
      await verify(invoice.id, hash, invoiceChain);
    } catch (error) {
      setPayment({ phase: "error", message: errorMessage(error), ...submitted });
    }
  }

  if (!isConnected) {
    return (
      <div className="relative min-w-0 overflow-hidden rounded-2xl border border-mint/25 bg-carbon p-4 [overflow-wrap:anywhere] sm:p-6">
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:gap-4">
            <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-mint/30 bg-mint/10 text-mint sm:h-12 sm:w-12">
              <Wallet className="h-5 w-5" />
            </span>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-mint">Direct wallet checkout</p>
              <h2 className="mt-2 text-xl font-semibold text-white">Connect wallet. Pay USDC or USDG. Credits activate automatically.</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-ink">Sign a message to authorize your wallet, then confirm the exact transfer on Base or Robinhood Chain. ContextKit verifies the receipt before adding credits.</p>
            </div>
          </div>
          <div className="flex shrink-0">
            <button
              type="button"
              disabled={isConnecting || !walletConnector}
              onClick={() => walletConnector && void connectAsync({ connector: walletConnector }).catch(() => undefined)}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-mint px-4 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto sm:px-5"
            >
              {isConnecting ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" /> : <Wallet className="h-4 w-4 shrink-0" />}
              Connect wallet
            </button>
          </div>
        </div>
        {connectError ? <p role="alert" className="relative mt-4 text-sm text-coral">{errorMessage(connectError)}</p> : null}
      </div>
    );
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-mint/25 bg-carbon/85 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-mint/[0.055] px-4 py-3 sm:px-5 sm:py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-mint/30 bg-mint/10 text-mint">
            <Wallet className="h-4 w-4" />
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-carbon bg-mint" />
          </span>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink">Connected wallet</p>
            <p className="mt-1 font-mono text-sm text-white">{shortAddress(address)}</p>
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <span className={`rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] ${onSelectedChain ? "border-mint/25 bg-mint/10 text-mint" : "border-amber-400/25 bg-amber-400/10 text-amber-300"}`}>
            {onSelectedChain ? `${selected.network} / ready` : "Wrong network"}
          </span>
          <button type="button" onClick={() => disconnect()} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-line text-muted-ink transition hover:border-coral/40 hover:text-coral" aria-label="Disconnect wallet">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 p-4 sm:gap-6 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.78fr)] lg:p-6">
        <div>
          <fieldset className="min-w-0">
            <legend className="font-mono text-[10px] uppercase tracking-[0.16em] text-aqua">Choose network</legend>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {chainOptions.map((option) => (
                <button
                  key={option.chain}
                  type="button"
                  aria-pressed={selectedChain === option.chain}
                  disabled={busy || !option.available}
                  onClick={() => setSelectedChain(option.chain)}
                  className={`min-h-11 rounded-lg border px-3 text-left font-mono text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${selectedChain === option.chain ? "border-mint/50 bg-mint/10 text-mint" : "border-line bg-ink/50 text-muted-ink hover:border-white/20 hover:text-white"}`}
                >
                  {option.network} · {option.asset}{option.available ? "" : " · unavailable"}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="mt-4 min-w-0">
            <legend className="font-mono text-[10px] uppercase tracking-[0.16em] text-aqua">Choose credit amount</legend>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[5, 10, 25, 50].map((value) => (
                <button key={value} type="button" aria-pressed={numericAmount === value} disabled={busy} onClick={() => onAmountChange(String(value))} className={`min-h-11 rounded-lg border font-mono text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${numericAmount === value ? "border-mint/50 bg-mint/10 text-mint" : "border-line bg-ink/50 text-muted-ink hover:border-white/20 hover:text-white"}`}>
                  ${value}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="mt-4 block">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink">Custom amount / {selected.asset}</span>
            <span className="mt-2 flex h-12 items-center rounded-xl border border-line bg-ink/70 px-3 focus-within:border-mint/50 sm:px-4">
              <span aria-hidden="true" className="shrink-0 font-mono text-sm text-mint">$</span>
              <input type="number" min="1" step="0.01" inputMode="decimal" disabled={busy} value={amount} onChange={(event) => onAmountChange(event.target.value)} className="h-full min-w-0 flex-1 bg-transparent px-2 text-lg font-semibold text-white outline-none disabled:opacity-50" />
              <span aria-hidden="true" className="shrink-0 font-mono text-xs text-muted-ink">{selected.asset}</span>
            </span>
          </label>
          <button type="button" disabled={busy || awaitingVerification || numericAmount < 1 || !selected.available} onClick={() => void pay()} className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-mint px-3 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-55 sm:px-5">
            {busy ? <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" /> : <Zap className="h-4 w-4 shrink-0" />}
            <span>{paymentLabel(payment, numericAmount, onSelectedChain, selected)}</span>
          </button>
        </div>

        <div className="rounded-xl border border-line bg-ink/55 p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-ink">Settlement path</p>
          <div className="mt-4 space-y-3">
            <CheckoutStep done={isConnected} label="Wallet connected" />
            <CheckoutStep done={onSelectedChain} label={`${selected.network} selected`} />
            <CheckoutStep done={payment.phase === "complete"} active={["signing", "confirming", "verifying"].includes(payment.phase)} label={`${selected.asset} verified onchain`} />
          </div>
          <div className="mt-5 rounded-lg border border-aqua/20 bg-aqua/[0.06] p-3 text-xs leading-5 text-muted-ink">
            <span className="inline-flex items-center gap-1.5 font-semibold text-aqua"><ShieldCheck className="h-3.5 w-3.5" /> Non-custodial</span>
            <p className="mt-1">ContextKit never receives your wallet key and grants credits only after the {selected.network} {selected.asset} Transfer event is confirmed. Token {selectedConfig.asset}.</p>
          </div>
        </div>
      </div>

      {payment.phase === "complete" ? (
        <PaymentNotice hash={payment.hash} chain={payment.chain} text="Payment verified. Your ContextKit credit balance is active." />
      ) : null}
      {payment.phase === "error" ? (
        <div className="border-t border-coral/20 bg-coral/[0.06] px-4 py-4 text-sm text-coral sm:px-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p role="alert" className="min-w-0">{payment.message}</p>
            {payment.hash && payment.invoiceId && payment.chain ? (
              <button type="button" onClick={() => void verify(payment.invoiceId!, payment.hash!, payment.chain!)} className="min-h-11 shrink-0 rounded-lg border border-coral/35 px-3 text-sm font-semibold transition hover:bg-coral/10">Retry verification</button>
            ) : null}
          </div>
          {payment.hash ? <TransactionLink hash={payment.hash} chain={payment.chain ?? selected.chain} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function CheckoutStep({ done, active = false, label }: { done: boolean; active?: boolean; label: string }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border ${done ? "border-mint/35 bg-mint/10 text-mint" : active ? "border-aqua/35 bg-aqua/10 text-aqua" : "border-line text-muted-ink"}`}>
        {done ? <Check className="h-3.5 w-3.5" /> : active ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      </span>
      <span className={done ? "text-white/75" : active ? "text-aqua" : "text-muted-ink"}>{label}</span>
    </div>
  );
}

function PaymentNotice({ hash, chain, text }: { hash: Hash; chain: DashboardTopUpChain; text: string }) {
  return (
    <div className="border-t border-mint/20 bg-mint/[0.07] px-4 py-4 text-sm text-mint sm:px-5">
      <p role="status" className="flex items-center gap-2 font-semibold"><Check className="h-4 w-4 shrink-0" /> {text}</p>
      <TransactionLink hash={hash} chain={chain} />
    </div>
  );
}

function TransactionLink({ hash, chain }: { hash: Hash; chain: DashboardTopUpChain }) {
  return <a href={dashboardTopUpExplorerTxUrl(chain, hash)} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1.5 font-mono text-xs text-aqua hover:text-white">View transaction <ExternalLink className="h-3 w-3 shrink-0" /></a>;
}

function paymentLabel(payment: PaymentState, amount: number, onSelectedChain: boolean, selected: CheckoutChainOption) {
  if (payment.phase === "preparing") return "Preparing secure invoice";
  if (payment.phase === "authorizing") return "Authorize wallet in your wallet app";
  if (payment.phase === "error" && payment.hash) return "Verify existing transfer";
  if (payment.phase === "signing") return "Confirm in wallet";
  if (payment.phase === "confirming") return `Confirming on ${selected.network}`;
  if (payment.phase === "verifying") return "Activating credits";
  if (!onSelectedChain) return `Switch to ${selected.network} and pay`;
  return `Pay ${Number.isFinite(amount) ? amount.toFixed(2) : "0.00"} ${selected.asset}`;
}

function shortAddress(address?: Address) {
  if (!address) return "Not connected";
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function errorMessage(error: unknown) {
  if (error instanceof BaseError) return error.shortMessage;
  if (error instanceof Error) return error.message;
  return "Wallet payment could not be completed.";
}
