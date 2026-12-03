import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

type ButtonProps = ComponentProps<typeof Link> & {
  variant?: "primary" | "secondary";
};

export function Button({ className, variant = "primary", ...props }: ButtonProps) {
  return (
    <Link
      className={cn(
        "inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-md px-4 py-2.5 text-center text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint sm:px-5",
        variant === "primary"
          ? "bg-mint text-ink hover:bg-aqua"
          : "border border-line bg-white/[0.03] text-white hover:border-mint/50",
        className
      )}
      {...props}
    />
  );
}
