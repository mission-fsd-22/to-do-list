export class AccountValidationError extends Error {
  constructor(field) {
    super(`Invalid ${field}`);
    this.field = field;
  }
}

function objectBody(body) {
  return body && typeof body === "object" && !Array.isArray(body);
}

function requiredText(value, field) {
  if (typeof value !== "string") throw new AccountValidationError(field);
  const text = value.trim();
  if (!text || text.length > 160) throw new AccountValidationError(field);
  return text;
}

export function validateProfileChange(body) {
  if (!objectBody(body)) throw new AccountValidationError("name");
  return {
    name: requiredText(body.name, "name"),
    jobTitle: requiredText(body.jobTitle, "jobTitle"),
  };
}

export function validateThemeChange(body) {
  if (!objectBody(body) || !["light", "dark"].includes(body.theme)) {
    throw new AccountValidationError("theme");
  }
  return body.theme;
}
