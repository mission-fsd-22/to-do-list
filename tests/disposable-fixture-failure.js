import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { access, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  createDisposableFixture,
  freePort,
} from "./support/disposable-fixture.js";

async function removed(path) {
  await assert.rejects(access(path), { code: "ENOENT" });
}

const normal = await createDisposableFixture({ prefix: "daily-m6-normal-" });
const normalPath = normal.dataDir;
try {
  const [rows] = await normal.root.query("SELECT 1 AS ready");
  assert.equal(rows[0].ready, 1);
} finally {
  await normal.close();
}
await removed(normalPath);
console.log(
  "Disposable fixture normal teardown: MySQL stopped, temporary directory removed",
);

const failed = await createDisposableFixture({
  prefix: "daily-m6-failed-server-",
});
const failedPath = failed.dataDir;
try {
  await assert.rejects(
    failed.startServer(
      { DAILY_PORT: String(await freePort()) },
      { file: "tests/absent-server.js" },
    ),
    /Daily server did not start/,
  );
} finally {
  await failed.close();
}
await removed(failedPath);
console.log(
  "Disposable fixture server-start failure: MySQL and child stopped, temporary directory removed",
);

const failedInitPrefix = `daily-m6-failed-init-${randomBytes(5).toString("hex")}-`;
await assert.rejects(
  createDisposableFixture({
    prefix: failedInitPrefix,
    mysqld: "absent-mysqld-executable",
  }),
  /MySQL initialize/,
);
assert.equal(
  (await readdir(tmpdir())).filter((name) => name.startsWith(failedInitPrefix))
    .length,
  0,
);
console.log(
  "Disposable fixture initialization failure: partial directory removed",
);
