import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { experimental_readRawConfig } from "wrangler";

const command = process.argv[2];
const args = process.argv.slice(3);
const databaseId = process.env.D1_DATABASE_ID;
const wranglerCli = process.env.WRANGLER_BIN || join(process.cwd(), "node_modules/wrangler/bin/wrangler.js");

if (!command) throw new Error("A Wrangler command is required.");
if (!databaseId) throw new Error("D1_DATABASE_ID is required.");

const { rawConfig: config } = experimental_readRawConfig({ config: "wrangler.jsonc" });
const binding = { ...(config.d1_databases?.[0] || {}), binding: "CONFESSIONS_DB", database_id: databaseId };
delete binding.database_name;
config.d1_databases = [binding];
config.previews = { ...(config.previews || {}) };
if (command === "preview") config.previews.d1_databases = [{ ...binding }];
else delete config.previews.d1_databases;

const configPath = join(process.cwd(), `.wrangler.generated.${randomUUID()}.json`);
await writeFile(configPath, JSON.stringify(config), { flag: "wx" });

const isMigration = command === "d1" && args[0] === "migrations" && args[1] === "apply";
const wranglerArgs = isMigration
  ? [command, "migrations", "apply", "CONFESSIONS_DB", ...args.slice(2), "--config", configPath]
  : [command, ...args, "--config", configPath];
const child = spawn(process.execPath, [wranglerCli, ...wranglerArgs], { stdio: "inherit" });

try {
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => code === 0 ? resolve() : reject(new Error(`Wrangler exited with ${code ?? signal}.`)));
  });
} finally {
  await rm(configPath, { force: true });
}
