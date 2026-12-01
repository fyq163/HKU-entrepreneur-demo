import assert from "node:assert/strict";
import { access, chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("wrangler commands require one D1 database ID", () => {
  const result = spawnSync(process.execPath, ["scripts/run-wrangler.mjs", "preview"], {
    cwd: process.cwd(), encoding: "utf8", env: { ...process.env, D1_DATABASE_ID: "" },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /D1_DATABASE_ID is required/);
});

test("preview config uses only the supplied D1 ID and cleans up", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hku-wrangler-test-"));
  const script = resolve("scripts/run-wrangler.mjs");
  const fakeCli = join(directory, "wrangler.js");
  const capture = join(directory, "capture.json");
  const configPathCapture = join(directory, "config-path");
  await writeFile(join(directory, "wrangler.jsonc"), `{
    // JSONC remains supported.
    "name":"example", "main":"./src/index.js",
    "d1_databases":[{"binding":"CONFESSIONS_DB","database_name":"old-name"}]
  }`);
  await writeFile(fakeCli, `#!/usr/bin/env node
const fs = require("node:fs");
const path = process.argv[process.argv.indexOf("--config") + 1];
fs.copyFileSync(path, process.env.CAPTURE_PATH);
fs.writeFileSync(process.env.CONFIG_PATH_CAPTURE, path);
`);
  await chmod(fakeCli, 0o755);
  const result = spawnSync(process.execPath, [script, "preview"], {
    cwd: directory, encoding: "utf8",
    env: { ...process.env, WRANGLER_BIN: fakeCli, CAPTURE_PATH: capture,
      CONFIG_PATH_CAPTURE: configPathCapture, D1_DATABASE_ID: "preview-id" },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const config = JSON.parse(await readFile(capture, "utf8"));
  assert.equal(config.d1_databases[0].database_id, "preview-id");
  assert.equal("database_name" in config.d1_databases[0], false);
  assert.deepEqual(config.previews.d1_databases, config.d1_databases);
  await assert.rejects(access(await readFile(configPathCapture, "utf8")));
});

test("remote migration targets the fixed binding", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hku-wrangler-migration-test-"));
  const script = resolve("scripts/run-wrangler.mjs");
  const fakeCli = join(directory, "wrangler.js");
  const argsCapture = join(directory, "args.json");
  await writeFile(join(directory, "wrangler.jsonc"), `{"name":"example","d1_databases":[{}]}`);
  await writeFile(fakeCli, `#!/usr/bin/env node
require("node:fs").writeFileSync(process.env.ARGS_CAPTURE, JSON.stringify(process.argv.slice(2)));
`);
  await chmod(fakeCli, 0o755);
  const result = spawnSync(process.execPath, [script, "d1", "migrations", "apply", "--remote"], {
    cwd: directory, encoding: "utf8",
    env: { ...process.env, WRANGLER_BIN: fakeCli, ARGS_CAPTURE: argsCapture, D1_DATABASE_ID: "remote-id" },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const args = JSON.parse(await readFile(argsCapture, "utf8"));
  assert.deepEqual(args.slice(0, 4), ["d1", "migrations", "apply", "CONFESSIONS_DB"]);
});
