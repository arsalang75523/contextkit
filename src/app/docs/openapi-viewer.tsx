"use client";

import Link from "next/link";
import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { brandPalette } from "@/lib/brand-palette";
import "./openapi-theme.css";

const specUrl = "/openapi.json";
const swaggerAssets = "https://unpkg.com/swagger-ui-dist@5.36.0";
const viewers = {
  swagger: { name: "Swagger UI", hostId: "swagger-ui", script: `${swaggerAssets}/swagger-ui-bundle.js`, path: "/docs/api" },
  redoc: { name: "Redoc", hostId: "redoc-container", script: "https://cdn.redoc.ly/redoc/v2.5.3/bundles/redoc.standalone.js", path: "/docs/redoc" }
} as const;

type Viewer = keyof typeof viewers;
type Status = "loading" | "ready" | "failed";
type ViewerGlobals = Window & {
  SwaggerUIBundle?: (options: {
    spec: object;
    domNode: HTMLElement;
    deepLinking: boolean;
    persistAuthorization: boolean;
    validatorUrl: null;
    onComplete: () => void;
  }) => void;
  Redoc?: {
    init: (url: string, options: {
      hideLoading: boolean;
      scrollYOffset: string;
      theme: {
        breakpoints: { small: string; medium: string };
        spacing: { sectionHorizontal: number };
        colors: { primary: { main: string }; text: { primary: string; secondary: string } };
        sidebar: { backgroundColor: string; textColor: string; activeTextColor: string };
        rightPanel: { backgroundColor: string; textColor: string };
        codeBlock: { backgroundColor: string };
      };
    }, element: HTMLElement, onLoaded: (error?: Error) => void) => void;
  };
};

const viewerSurface = "mx-auto max-w-[100rem] min-w-0 overflow-x-clip border-y border-line bg-carbon text-white [overflow-wrap:anywhere] [&_pre]:max-w-full [&_pre]:overflow-x-auto";
const swaggerSurface = "openapi-swagger max-sm:[&_.swagger-ui_.wrapper]:px-3 max-sm:[&_.swagger-ui_.opblock-section-header]:flex-wrap max-sm:[&_.swagger-ui_.opblock-section-header]:gap-2 max-sm:[&_.swagger-ui_.parameters-container]:overflow-x-auto max-sm:[&_.swagger-ui_.responses-inner]:overflow-x-auto max-sm:[&_.swagger-ui_.responses-inner]:px-3";
const linkStyle = "inline-flex min-h-11 items-center rounded-lg border border-line bg-ink/50 px-3 text-sm text-white/80 transition hover:border-mint/40 hover:text-mint focus-visible:outline focus-visible:outline-2 focus-visible:outline-mint";

export function OpenApiViewer({ viewer }: { viewer: Viewer }) {
  const current = viewers[viewer];
  const alternate = viewers[viewer === "swagger" ? "redoc" : "swagger"];
  const host = useRef<HTMLDivElement>(null);
  const [scriptReady, setScriptReady] = useState(false);
  const [stylesReady, setStylesReady] = useState(viewer === "redoc");
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    if (viewer !== "swagger") return;

    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = `${swaggerAssets}/swagger-ui.css`;
    stylesheet.onload = () => setStylesReady(true);
    stylesheet.onerror = () => setStatus("failed");
    document.head.appendChild(stylesheet);
    return () => {
      stylesheet.onload = null;
      stylesheet.onerror = null;
      stylesheet.remove();
    };
  }, [viewer]);

  useEffect(() => {
    if (status !== "loading") return;
    const timer = window.setTimeout(() => setStatus("failed"), 15000);
    return () => window.clearTimeout(timer);
  }, [status]);

  useEffect(() => {
    const element = host.current;
    if (!element || !scriptReady || !stylesReady) return;

    const controller = new AbortController();
    const { signal } = controller;
    const complete = (result: "ready" | "failed") => {
      if (!signal.aborted) setStatus(result);
    };

    async function renderViewer(container: HTMLElement) {
      const { SwaggerUIBundle, Redoc } = window as ViewerGlobals;
      if (viewer === "redoc") {
        if (!Redoc?.init) throw new Error("Redoc script unavailable");
        Redoc.init(specUrl, {
          hideLoading: true,
          scrollYOffset: "body > header",
          theme: {
            breakpoints: { small: "64rem", medium: "85rem" },
            spacing: { sectionHorizontal: 20 },
            colors: { primary: { main: brandPalette.accent }, text: { primary: brandPalette.foreground, secondary: brandPalette.muted } },
            sidebar: { backgroundColor: brandPalette.raised, textColor: brandPalette.muted, activeTextColor: brandPalette.accent },
            rightPanel: { backgroundColor: brandPalette.surface, textColor: brandPalette.foreground },
            codeBlock: { backgroundColor: brandPalette.raised }
          }
        }, container, (error) => complete(error ? "failed" : "ready"));
        return;
      }

      if (!SwaggerUIBundle) throw new Error("Swagger UI script unavailable");
      const response = await fetch(specUrl, { signal });
      if (!response.ok) throw new Error("OpenAPI description unavailable");
      const spec: unknown = await response.json();
      if (!spec || typeof spec !== "object" || !("openapi" in spec)) throw new Error("Invalid OpenAPI description");
      if (!signal.aborted) {
        SwaggerUIBundle({ spec, domNode: container, deepLinking: true, persistAuthorization: true, validatorUrl: null, onComplete: () => complete("ready") });
      }
    }

    void renderViewer(element).catch(() => complete("failed"));
    return () => controller.abort();
  }, [scriptReady, stylesReady, viewer]);

  return (
    <main className="min-h-screen pb-8 sm:pb-12">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-5 sm:py-8">
        <p className="ck-index-mark font-mono text-xs uppercase tracking-[0.16em]">OpenAPI reference</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-[-0.035em] text-white sm:text-4xl">{current.name}</h1>
        <nav aria-label="API documentation formats" className="mt-4 flex flex-wrap gap-2">
          <Link href="/api-reference" className={linkStyle}>Read API reference</Link>
          <a href={specUrl} className={linkStyle}><span className="text-cobalt">Open OpenAPI JSON</span></a>
          <Link href={alternate.path} className={linkStyle}>Open {alternate.name}</Link>
        </nav>
        <div role="status" className="text-sm leading-6 text-white/70">
          {status === "loading" ? <p className="mt-4">The interactive viewer loads with JavaScript.</p> : null}
          {status === "failed" ? <p className="mt-4 rounded-lg border border-amber/20 bg-amber/[0.07] p-3">The interactive viewer could not load. The API reference and raw OpenAPI file are still available above.</p> : null}
        </div>
      </div>

      <div className={status === "failed" ? "hidden" : `${viewerSurface} ${viewer === "swagger" ? swaggerSurface : ""}`}>
        <div id={current.hostId} ref={host} />
      </div>

      <Script
        src={current.script}
        onReady={() => setScriptReady(true)}
        onLoad={() => setScriptReady(true)}
        onError={() => setStatus("failed")}
      />
    </main>
  );
}
