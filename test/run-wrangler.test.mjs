import assert from "node:assert/strict";
import { access, chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("deployment commands require account-specific D1 settings", () => {
  const result = spawnSync(process.execPath, ["scripts/run-wrangler.mjs", "deploy"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, D1_DATABASE_ID: "", D1_DATABASE_NAME: "" },
  });

  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /D1_DATABASE_ID and D1_DATABASE_NAME are required/);
});

test("deployment commands generate and clean a portable D1 config", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hku-wrangler-test-"));
  const script = resolve("scripts/run-wrangler.mjs");
  const fakeNpx = join(directory, "npx");
  const capture = join(directory, "capture.json");
  const configPathCapture = join(directory, "config-path");
  await writeFile(join(directory, "wrangler.jsonc"), `{
    // Cloudflare's dashboard produces JSONC, including comments.
    "name": "example",
    "main": "./src/index.js",
    "assets": { "directory": "./dist", },
    "vars": { "URL": "https://example.com/a//b" },
    /* The D1 database comes from the build environment. */
    "d1_databases": [{ "binding": "CONFESSIONS_DB", }],
  }`);
  await writeFile(fakeNpx, `#!/usr/bin/env node
const fs = require("node:fs");
const configPath = process.argv[process.argv.indexOf("--config") + 1];
fs.copyFileSync(configPath, process.env.CAPTURE_PATH);
fs.writeFileSync(process.env.CONFIG_PATH_CAPTURE, configPath);
`);
  await chmod(fakeNpx, 0o755);

  const result = spawnSync(process.execPath, [script, "preview"], {
    cwd: directory,
    encoding: "utf8",
    env: {
      ...process.env,
      WRANGLER_BIN: fakeNpx,
      CAPTURE_PATH: capture,
      CONFIG_PATH_CAPTURE: configPathCapture,
      D1_DATABASE_ID: "preview-id",
      D1_DATABASE_NAME: "preview-db",
    },
  });

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const config = JSON.parse(await readFile(capture, "utf8"));
  assert.equal(config.d1_databases[0].binding, "CONFESSIONS_DB");
  assert.equal(config.d1_databases[0].database_id, "preview-id");
  assert.equal(config.d1_databases[0].database_name, "preview-db");
  assert.deepEqual(config.previews.d1_databases, config.d1_databases);
  assert.equal(config.assets.directory, "./dist");
  assert.equal(config.main, "./src/index.js");
  assert.equal(config.vars.URL, "https://example.com/a//b");
  const generatedPath = await readFile(configPathCapture, "utf8");
  await assert.rejects(access(generatedPath));
});
