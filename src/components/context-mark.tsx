import React from "react";
import Image from "next/image";
import { brandMark } from "@/lib/brand-assets";

export function ContextMark({ className }: { className?: string }) {
  return (
    <Image src={brandMark} alt="" width={36} height={36} unoptimized className={className} />
  );
}
