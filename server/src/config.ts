import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from both src/ (tsx) and dist/ (compiled): both sit one level below server/.
const serverRoot = path.resolve(here, "..");

export const config = {
  port: Number(process.env.PORT ?? 4500),
  host: process.env.HOST ?? "127.0.0.1",
  databasePath:
    process.env.DATABASE_PATH ?? path.resolve(serverRoot, "..", "data", "hourglass.db"),
  migrationsDir: process.env.MIGRATIONS_DIR ?? path.resolve(serverRoot, "migrations"),
  webDistDir: process.env.WEB_DIST_DIR ?? path.resolve(serverRoot, "..", "web", "dist"),
  /** Comma-separated Host header hostnames to accept (DNS-rebinding protection). */
  allowedHosts: process.env.ALLOWED_HOSTS?.split(",").map((h) => h.trim()).filter(Boolean),
};
