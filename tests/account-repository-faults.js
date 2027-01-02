import assert from "node:assert/strict";
import { changeProfile, createAccount } from "../src/account/repository.js";

const account = {
  email: "alice@example.test",
  name: "Alice",
  jobTitle: "Designer",
};
const expected = { id: "7", ...account, theme: "light" };

for (const [operation, run] of [
  ["create", (pool) => createAccount(pool, account, "test-hash")],
  ["update", (pool) => changeProfile(pool, "7", account)],
]) {
  for (const failure of [null, "begin", "work", "commit", "rollback"]) {
    const events = [];
    const original = new Error(`${operation}:${failure}`);
    let executions = 0;
    const connection = {
      async beginTransaction() {
        events.push("begin");
        if (failure === "begin") throw original;
      },
      async execute() {
        events.push("execute");
        if (failure === "work" && executions === 0) throw original;
        executions++;
        return executions === 2
          ? [
              [
                {
                  id: 7,
                  email: account.email,
                  name: account.name,
                  jobTitle: account.jobTitle,
                  theme: "light",
                },
              ],
            ]
          : [{ affectedRows: 1 }];
      },
      async commit() {
        events.push("commit");
        if (failure === "commit") throw original;
      },
      async rollback() {
        events.push("rollback");
        if (failure === "rollback") throw new Error("rollback failed");
      },
      destroy() {
        events.push("destroy");
      },
      release() {
        events.push("release");
      },
    };
    const pool = {
      async getConnection() {
        events.push("acquire");
        return connection;
      },
    };
    if (failure === "rollback") {
      // A work failure triggers the rollback path being tested.
      connection.execute = async () => {
        events.push("execute");
        throw original;
      };
    }
    if (failure) {
      await assert.rejects(run(pool), (error) => error === original);
      assert.ok(
        events.includes("rollback"),
        `${operation}/${failure}: rollback`,
      );
      assert.equal(events.includes("commit"), failure === "commit");
      assert.equal(events.includes("destroy"), failure === "rollback");
      assert.equal(events.includes("release"), failure !== "rollback");
    } else {
      const result = await run(pool);
      if (operation === "create") {
        assert.match(
          result.id,
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
        assert.deepEqual({ ...result, id: "7" }, expected);
      } else assert.deepEqual(result, expected);
      assert.deepEqual(events, [
        "acquire",
        "begin",
        "execute",
        ...(operation === "update" ? ["execute"] : []),
        "commit",
        "release",
      ]);
    }
  }
}

console.log(
  "Account transaction begin/work/commit/rollback faults and connection lifecycle passed",
);
