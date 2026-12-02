import fs from "node:fs";
import path from "node:path";
import express, { type ErrorRequestHandler } from "express";
import type { DB } from "./db.js";
import { HttpError } from "./errors.js";
import { hostHeaderValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { mcpHandler } from "./mcp.js";
import { apiRouter } from "./routes/api.js";

export interface AppOptions {
  db: DB;
  /** Directory with the built web app. Skipped when missing (dev / tests). */
  webDistDir?: string;
  /** Clock, injectable for tests. */
  now?: () => number;
  /** Accepted Host header hostnames (without port). */
  allowedHosts?: string[];
}

export const DEFAULT_ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export function createApp({ db, webDistDir, now = Date.now, allowedHosts = DEFAULT_ALLOWED_HOSTS }: AppOptions) {
  const app = express();
  app.disable("x-powered-by");
  // DNS-rebinding protection: there is no auth, so only accept local Host headers.
  // Runs before the body parser so rejected requests are not read.
  app.use(hostHeaderValidation(allowedHosts));
  app.use(express.json({ limit: "1mb" }));

  app.use("/api", apiRouter(db, now));

  app.post("/mcp", mcpHandler(db, now));
  app.all("/mcp", (_req, res) => {
    res.status(405).set("Allow", "POST").json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed" },
      id: null,
    });
  });

  if (webDistDir && fs.existsSync(path.join(webDistDir, "index.html"))) {
    app.use(express.static(webDistDir, { index: false }));
    // SPA fallback for client-side routes.
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(webDistDir, "index.html"));
    });
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    // Malformed JSON body from express.json().
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: "Invalid JSON body" });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  };
  app.use(onError);

  return app;
}
