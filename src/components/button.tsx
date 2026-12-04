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
        "ck-button",
        variant === "primary" ? "ck-button--primary" : "ck-button--secondary",
        className
      )}
      {...props}
    />
  );
}
