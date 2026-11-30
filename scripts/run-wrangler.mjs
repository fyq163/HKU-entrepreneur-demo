import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { experimental_readRawConfig } from "wrangler";

const command = process.argv[2];
const args = process.argv.slice(3);
const databaseId = process.env.D1_DATABASE_ID;
const databaseName = process.env.D1_DATABASE_NAME;

if (!command) throw new Error("A Wrangler command is required.");
if (!databaseId || !databaseName) {
  throw new Error("D1_DATABASE_ID and D1_DATABASE_NAME are required.");
}

const { rawConfig: config } = experimental_readRawConfig({ config: "wrangler.jsonc" });
const binding = {
  ...(config.d1_databases?.[0] || {}),
  binding: "CONFESSIONS_DB",
  database_name: databaseName,
  database_id: databaseId,
};
config.d1_databases = [binding];
config.previews = { ...(config.previews || {}), d1_databases: [{ ...binding }] };

const configPath = join(process.cwd(), `.wrangler.generated.${randomUUID()}.json`);
await writeFile(configPath, JSON.stringify(config), { flag: "wx" });

const wranglerArgs = command === "d1" && args[0] === "migrations" && args[1] === "apply"
  ? ["wrangler", command, "migrations", "apply", databaseName, ...args.slice(2), "--config", configPath]
  : ["wrangler", command, ...args, "--config", configPath];
const wranglerCli = process.env.WRANGLER_BIN || join(process.cwd(), "node_modules/wrangler/bin/wrangler.js");
const child = spawn(process.execPath, [wranglerCli, ...wranglerArgs.slice(1)], {
  stdio: "inherit",
});

try {
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Wrangler exited with ${code ?? signal}.`));
    });
  });
} finally {
  await rm(configPath, { force: true });
}
