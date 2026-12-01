import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, symlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("Workers Builds generate a redirect config from one D1 ID", async () => {
  const sourceRoot = resolve(".");
  const directory = await mkdtemp(join(tmpdir(), "hku-build-test-"));
  await mkdir(join(directory, "scripts"));
  await cp(join(sourceRoot, "scripts/build-worker-site.mjs"), join(directory, "scripts", "build-worker-site.mjs"));
  await cp(join(sourceRoot, "wrangler.jsonc"), join(directory, "wrangler.jsonc"));
  await cp(join(sourceRoot, "index.html"), join(directory, "index.html"));
  await cp(join(sourceRoot, "index.md"), join(directory, "index.md"));
  for (const path of ["assets", "css", "pages"]) await cp(join(sourceRoot, path), join(directory, path), { recursive: true });
  await symlink(join(sourceRoot, "node_modules"), join(directory, "node_modules"), "dir");

  const build = (id) => spawnSync(process.execPath, ["scripts/build-worker-site.mjs"], {
    cwd: directory, encoding: "utf8", env: { ...process.env, WORKERS_CI: "1", D1_DATABASE_ID: id },
  });
  const result = build("test-d1-id");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const config = JSON.parse(await readFile(join(directory, ".wrangler.generated.json"), "utf8"));
  assert.equal(config.d1_databases[0].database_id, "test-d1-id");
  assert.equal(JSON.parse(await readFile(join(directory, ".wrangler", "deploy", "config.json"))).configPath, "../../.wrangler.generated.json");

  const missing = spawnSync(process.execPath, ["scripts/build-worker-site.mjs"], {
    cwd: directory, encoding: "utf8", env: { ...process.env, WORKERS_CI: "1", D1_DATABASE_ID: "" },
  });
  assert.notEqual(missing.status, 0);
  assert.match(`${missing.stdout}\n${missing.stderr}`, /D1_DATABASE_ID is required/);
});
