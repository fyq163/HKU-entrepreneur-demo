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

const { rawConfig: config } = experimental_readRawConfig({ config: "wrangler.jsonc" });
const isPreview = command === "preview";
const isMigration = command === "d1" && args[0] === "migrations" && args[1] === "apply";

function runWranglerJson(wranglerArgs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [wranglerCli, ...wranglerArgs], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.resume();
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) {
        try { resolve(JSON.parse(stdout)); }
        catch { reject(new Error("Cloudflare returned invalid deployment metadata.")); }
      } else reject(new Error("Could not read the existing D1 binding. Check Worker name, Wrangler login, and Workers Scripts Read/Edit permission."));
    });
  });
}

function activeVersionIds(status) {
  const versions = status?.versions || status?.latestDeployment?.versions;
  if (!Array.isArray(versions) || versions.length === 0) {
    throw new Error("Cloudflare returned no active Worker versions.");
  }
  const active = versions.filter((version) => Number.isFinite(version.percentage) && version.percentage > 0);
  if (active.length === 0 || active.some((version) => !(version.version_id || version.id))) {
    throw new Error("Cloudflare returned invalid active Worker version metadata.");
  }
  return [...new Set(active.map((version) => version.version_id || version.id))];
}

function d1Ids(version) {
  return (version?.resources?.bindings || version?.bindings || [])
    .filter((binding) => binding.type === "d1" || binding.type === "d1_database")
    .map((binding) => binding.database_id || binding.id)
    .filter(Boolean);
}

async function discoverDatabaseId() {
  const status = await runWranglerJson(["deployments", "status", "--name", config.name, "--json"]);
  const ids = new Set();
  for (const versionId of activeVersionIds(status)) {
    const version = await runWranglerJson(["versions", "view", versionId, "--name", config.name, "--json"]);
    const versionIds = new Set(d1Ids(version));
    if (versionIds.size !== 1) {
      throw new Error("Each active Worker version must have exactly one D1 binding.");
    }
    for (const id of versionIds) ids.add(id);
  }
  if (ids.size !== 1) throw new Error("Multiple active D1 databases were found. Keep exactly one D1 binding on active Worker versions before deploying.");
  return [...ids][0];
}

if (isPreview && !databaseId) throw new Error("Preview deployment requires D1_DATABASE_ID.");
const needsDiscovery = command === "deploy" || (isMigration && !databaseId);
const resolvedDatabaseId = needsDiscovery ? await discoverDatabaseId() : databaseId;
if (!resolvedDatabaseId) throw new Error("D1_DATABASE_ID is required.");
const binding = {
  ...(config.d1_databases?.[0] || {}),
  binding: "CONFESSIONS_DB",
  database_id: resolvedDatabaseId,
};
delete binding.database_name;
config.d1_databases = [binding];
config.previews = { ...(config.previews || {}) };
if (isPreview) config.previews.d1_databases = [{ ...binding }];
else delete config.previews.d1_databases;

const configPath = join(process.cwd(), `.wrangler.generated.${randomUUID()}.json`);
await writeFile(configPath, JSON.stringify(config), { flag: "wx" });

const migrationTarget = "CONFESSIONS_DB";
const wranglerArgs = isMigration
  ? [command, "migrations", "apply", migrationTarget, ...args.slice(2), "--config", configPath]
  : [command, ...args, "--config", configPath];
const child = spawn(process.execPath, [wranglerCli, ...wranglerArgs], {
  stdio: "inherit",
});

try {
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Wrangler exited with ${code ?? signal}.`));
    });
  });
} finally {
  await rm(configPath, { force: true });
}
