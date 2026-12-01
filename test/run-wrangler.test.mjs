import assert from "node:assert/strict";
import { access, chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("preview commands require account-specific D1 settings", () => {
  const result = spawnSync(process.execPath, ["scripts/run-wrangler.mjs", "preview"], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, D1_DATABASE_ID: "", D1_DATABASE_NAME: "" },
  });

  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /Preview deployment requires D1_DATABASE_ID/);
});

test("production deploy discovers the active dashboard D1 binding", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hku-wrangler-discovery-test-"));
  const script = resolve("scripts/run-wrangler.mjs");
  const fakeCli = join(directory, "wrangler.js");
  const capture = join(directory, "capture.json");
  await writeFile(join(directory, "wrangler.jsonc"), `{
    "name": "example",
    "main": "./src/index.js",
    "assets": { "directory": "./dist" },
    "d1_databases": [{ "binding": "CONFESSIONS_DB" }]
  }`);
  await writeFile(fakeCli, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "deployments" && args[1] === "status") {
  process.stdout.write(JSON.stringify({ versions: [{ version_id: "version-1", percentage: 100 }] }));
} else if (args[0] === "versions" && args[1] === "view") {
  process.stdout.write(JSON.stringify({ resources: { bindings: [{ type: "d1", name: "D1_DATABASE", database_id: "dashboard-id" }] } }));
} else {
  const configPath = args[args.indexOf("--config") + 1];
  fs.copyFileSync(configPath, process.env.CAPTURE_PATH);
}
`);
  await chmod(fakeCli, 0o755);

  const result = spawnSync(process.execPath, [script, "deploy"], {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_BIN: fakeCli, CAPTURE_PATH: capture, D1_DATABASE_ID: "stale-id", D1_DATABASE_NAME: "stale-name" },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const config = JSON.parse(await readFile(capture, "utf8"));
  assert.equal(config.d1_databases[0].binding, "CONFESSIONS_DB");
  assert.equal(config.d1_databases[0].database_id, "dashboard-id");
  assert.equal("database_name" in config.d1_databases[0], false);
  assert.equal("d1_databases" in config.previews, false);
});

test("production deploy rejects multiple active D1 databases", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hku-wrangler-ambiguous-test-"));
  const script = resolve("scripts/run-wrangler.mjs");
  const fakeCli = join(directory, "wrangler.js");
  await writeFile(join(directory, "wrangler.jsonc"), `{"name":"example","main":"./src/index.js","d1_databases":[{}]}`);
  await writeFile(fakeCli, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "deployments") process.stdout.write(JSON.stringify({ versions: [
  { version_id: "one", percentage: 50 }, { version_id: "two", percentage: 50 }
] }));
else process.stdout.write(JSON.stringify({ resources: { bindings: [{ type: "d1", database_id: args.includes("one") ? "db-one" : "db-two" }] } }));
`);
  await chmod(fakeCli, 0o755);
  const result = spawnSync(process.execPath, [script, "deploy"], {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_BIN: fakeCli, D1_DATABASE_ID: "", D1_DATABASE_NAME: "" },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /Multiple active D1 databases/);
});

test("production deploy rejects an active version without D1", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hku-wrangler-missing-d1-test-"));
  const script = resolve("scripts/run-wrangler.mjs");
  const fakeCli = join(directory, "wrangler.js");
  await writeFile(join(directory, "wrangler.jsonc"), `{"name":"example","main":"./src/index.js","d1_databases":[{}]}`);
  await writeFile(fakeCli, `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "deployments") process.stdout.write(JSON.stringify({ versions: [{ version_id: "one", percentage: 100 }] }));
else process.stdout.write(JSON.stringify({ resources: { bindings: [] } }));
`);
  await chmod(fakeCli, 0o755);
  const result = spawnSync(process.execPath, [script, "deploy"], {
    cwd: directory, encoding: "utf8",
    env: { ...process.env, WRANGLER_BIN: fakeCli, D1_DATABASE_ID: "", D1_DATABASE_NAME: "" },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /exactly one D1 binding/);
});

test("production deploy reports dashboard lookup authentication failures", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hku-wrangler-auth-test-"));
  const script = resolve("scripts/run-wrangler.mjs");
  const fakeCli = join(directory, "wrangler.js");
  await writeFile(join(directory, "wrangler.jsonc"), `{"name":"example","main":"./src/index.js","d1_databases":[{}]}`);
  await writeFile(fakeCli, `#!/usr/bin/env node
process.stderr.write("Authentication error");
process.exit(1);
`);
  await chmod(fakeCli, 0o755);
  const result = spawnSync(process.execPath, [script, "deploy"], {
    cwd: directory, encoding: "utf8",
    env: { ...process.env, WRANGLER_BIN: fakeCli, D1_DATABASE_ID: "", D1_DATABASE_NAME: "" },
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /Could not read the existing D1 binding/);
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
    "d1_databases": [{ "binding": "CONFESSIONS_DB", "database_name": "local-message-board", }],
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
      D1_DATABASE_NAME: "",
    },
  });

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const config = JSON.parse(await readFile(capture, "utf8"));
  assert.equal(config.d1_databases[0].binding, "CONFESSIONS_DB");
  assert.equal(config.d1_databases[0].database_id, "preview-id");
  assert.equal("database_name" in config.d1_databases[0], false);
  assert.deepEqual(config.previews.d1_databases, config.d1_databases);
  assert.equal(config.assets.directory, "./dist");
  assert.equal(config.main, "./src/index.js");
  assert.equal(config.vars.URL, "https://example.com/a//b");
  const generatedPath = await readFile(configPathCapture, "utf8");
  await assert.rejects(access(generatedPath));
});

test("remote migration targets the fixed binding when no name is set", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hku-wrangler-migration-test-"));
  const script = resolve("scripts/run-wrangler.mjs");
  const fakeCli = join(directory, "wrangler.js");
  const argsCapture = join(directory, "args.json");
  await writeFile(join(directory, "wrangler.jsonc"), `{"name":"example","main":"./src/index.js","d1_databases":[{"binding":"CONFESSIONS_DB","database_name":"local-message-board"}]}`);
  await writeFile(fakeCli, `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(process.env.ARGS_CAPTURE, JSON.stringify(process.argv.slice(2)));
`);
  await chmod(fakeCli, 0o755);
  const result = spawnSync(process.execPath, [script, "d1", "migrations", "apply", "--remote"], {
    cwd: directory, encoding: "utf8",
    env: { ...process.env, WRANGLER_BIN: fakeCli, ARGS_CAPTURE: argsCapture, D1_DATABASE_ID: "remote-id", D1_DATABASE_NAME: "" },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const args = JSON.parse(await readFile(argsCapture, "utf8"));
  assert.equal(args[0], "d1");
  assert.equal(args[1], "migrations");
  assert.equal(args[2], "apply");
  assert.equal(args[3], "CONFESSIONS_DB");
});
