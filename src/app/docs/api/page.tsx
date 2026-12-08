import type { Metadata } from "next";
import { OpenApiViewer } from "../openapi-viewer";

export const metadata: Metadata = {
  title: "Swagger API Docs",
  description: "Explore the ContextKit OpenAPI specification in Swagger UI.",
  alternates: { canonical: "/api-reference" },
  robots: { index: false, follow: true },
  openGraph: { url: "/api-reference", title: "ContextKit API Reference" }
};

export default function SwaggerDocsPage() {
  return <OpenApiViewer viewer="swagger" />;
}
