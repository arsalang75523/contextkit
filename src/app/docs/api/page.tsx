import type { Metadata } from "next";
import { OpenApiViewer } from "../openapi-viewer";

export const metadata: Metadata = {
  title: "Swagger API Docs"
};

export default function SwaggerDocsPage() {
  return <OpenApiViewer viewer="swagger" />;
}
