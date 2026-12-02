import { createApp } from "./app.js";
import { config } from "./config.js";
import { migrate, openDatabase } from "./db.js";

const db = openDatabase(config.databasePath);
const applied = migrate(db, config.migrationsDir);
if (applied.length) console.log(`Applied migrations: ${applied.join(", ")}`);

const app = createApp({ db, webDistDir: config.webDistDir, allowedHosts: config.allowedHosts });
const server = app.listen(config.port, config.host, () => {
  console.log(`Hourglass listening on http://${config.host}:${config.port}`);
  console.log(`Database: ${config.databasePath}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
