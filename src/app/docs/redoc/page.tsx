import type { Metadata } from "next";
import { OpenApiViewer } from "../openapi-viewer";

export const metadata: Metadata = {
  title: "Redoc API Reference",
  description: "Read the ContextKit OpenAPI specification in Redoc.",
  alternates: { canonical: "/api-reference" },
  robots: { index: false, follow: true },
  openGraph: { url: "/api-reference", title: "ContextKit API Reference" }
};

export default function RedocPage() {
  return <OpenApiViewer viewer="redoc" />;
}
