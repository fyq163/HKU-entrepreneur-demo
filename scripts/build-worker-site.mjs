import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const root = dirname(scriptDirectory);
const output = join(root, "dist");
const deployDirectory = join(root, ".wrangler", "deploy");
const deployRedirect = join(deployDirectory, "config.json");
const generatedConfig = join(root, ".wrangler.generated.json");
const sitePaths = ["index.html", "index.md", "assets", "css", "pages"];

if (process.env.WORKERS_CI === "1" && !process.env.D1_DATABASE_ID) {
  throw new Error("D1_DATABASE_ID is required for Cloudflare Workers Builds.");
}

await rm(output, { recursive: true, force: true });
await rm(deployRedirect, { force: true });
await rm(generatedConfig, { force: true });
await mkdir(output, { recursive: true });

for (const path of sitePaths) {
  await cp(join(root, path), join(output, path), { recursive: true });
}

if (process.env.D1_DATABASE_ID) {
  const { rawConfig } = await import("wrangler").then(({ experimental_readRawConfig }) =>
    experimental_readRawConfig({ config: "wrangler.jsonc" }));
  rawConfig.d1_databases = (rawConfig.d1_databases || []).map((database, index) =>
    index === 0
      ? { ...database, database_id: process.env.D1_DATABASE_ID }
      : database,
  );
  delete rawConfig.d1_databases[0].database_name;
  await writeFile(generatedConfig, JSON.stringify(rawConfig));
  await mkdir(deployDirectory, { recursive: true });
  await writeFile(deployRedirect, JSON.stringify({ configPath: "../../.wrangler.generated.json" }));
}

console.log(`Built Workers static assets in ${output}`);
