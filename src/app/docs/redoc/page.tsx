import type { Metadata } from "next";
import { OpenApiViewer } from "../openapi-viewer";

export const metadata: Metadata = {
  title: "Redoc API Reference"
};

export default function RedocPage() {
  return <OpenApiViewer viewer="redoc" />;
}
