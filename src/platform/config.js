import { readFileSync } from "node:fs";

const identifier = /^[A-Za-z][A-Za-z0-9_]*$/;

function port(value, name) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 65535) {
    throw new Error(`${name} must be an integer from 1 to 65535`);
  }
  return number;
}

export function readConfig(env = process.env) {
  for (const key of ["DAILY_DB_NAME", "DAILY_DB_USER", "DAILY_DB_PASSWORD"]) {
    if (!env[key]) throw new Error(`${key} is required`);
  }
  if (!identifier.test(env.DAILY_DB_NAME)) {
    throw new Error("DAILY_DB_NAME must be a simple SQL identifier");
  }
  const bindHost = env.DAILY_BIND_HOST || "127.0.0.1";
  if (bindHost !== "127.0.0.1" && bindHost !== "localhost") {
    throw new Error(
      "LAN binding is unavailable until the HTTPS decision is approved",
    );
  }
  const cookieSecure = env.DAILY_COOKIE_SECURE || "false";
  if (!["true", "false"].includes(cookieSecure)) {
    throw new Error("DAILY_COOKIE_SECURE must be true or false");
  }
  const allowPublicKeyRetrieval =
    env.DAILY_DB_ALLOW_PUBLIC_KEY_RETRIEVAL || "false";
  if (!["true", "false"].includes(allowPublicKeyRetrieval)) {
    throw new Error(
      "DAILY_DB_ALLOW_PUBLIC_KEY_RETRIEVAL must be true or false",
    );
  }
  if (
    allowPublicKeyRetrieval === "true" &&
    !["127.0.0.1", "localhost"].includes(env.DAILY_DB_HOST || "127.0.0.1")
  ) {
    throw new Error(
      "DAILY_DB_ALLOW_PUBLIC_KEY_RETRIEVAL is only available for loopback MySQL hosts",
    );
  }
  return {
    bindHost,
    port: port(env.DAILY_PORT || "3000", "DAILY_PORT"),
    cookieSecure: cookieSecure === "true",
    db: {
      host: env.DAILY_DB_HOST || "127.0.0.1",
      port: port(env.DAILY_DB_PORT || "3306", "DAILY_DB_PORT"),
      database: env.DAILY_DB_NAME,
      user: env.DAILY_DB_USER,
      password: env.DAILY_DB_PASSWORD,
      allowPublicKeyRetrieval: allowPublicKeyRetrieval === "true",
      ...(env.DAILY_DB_SSL_CA_PATH
        ? { ssl: { ca: readFileSync(env.DAILY_DB_SSL_CA_PATH) } }
        : {}),
    },
  };
}
