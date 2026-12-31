// A 204 has no body. An empty or malformed JSON body is represented by null;
// a response that requires a body cannot be treated as a successful request.
export async function requestJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
    headers: options.body ? { "Content-Type": "application/json" } : {},
  });
  if (response.status === 204) {
    return { ok: response.ok, status: 204, body: null };
  }
  const body = await response.json().catch(() => null);
  return { ok: response.ok && body !== null, status: response.status, body };
}
