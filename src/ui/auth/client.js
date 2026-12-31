import { requestJson } from "../shared/json-transport.js";

const messages = {
  validation_error: "Periksa kembali data yang diisi.",
  email_taken: "Email sudah terdaftar. Silakan masuk.",
  invalid_credentials: "Email atau password tidak cocok.",
  too_many_attempts: "Terlalu banyak percobaan masuk. Coba lagi nanti.",
  service_unavailable: "Layanan sedang tidak tersedia. Coba lagi nanti.",
};

export const unavailable = messages.service_unavailable;
export const errorMessage = (result) =>
  messages[result?.body?.error] || unavailable;

export function createAuthClient({
  session,
  getUI,
  getTasks,
  clearSession,
  applyProfile,
}) {
  async function profile() {
    const current = ++session.generation;
    try {
      const result = await requestJson("/api/profile");
      if (current !== session.generation) return;
      if (result.ok) {
        applyProfile(result.body);
        getTasks().setProfile(result.body);
      } else if (result.status === 401) {
        clearSession();
      } else {
        clearSession(unavailable);
      }
    } catch {
      if (current === session.generation) clearSession(unavailable);
    }
  }

  async function submit(path, body, onSuccess) {
    if (session.pending) return;
    session.pending = true;
    const current = ++session.generation;
    try {
      const result = await requestJson(path, {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (current !== session.generation) return;
      if (result.ok) await onSuccess();
      else getUI().setState({ error: errorMessage(result) });
    } catch {
      if (current === session.generation)
        getUI().setState({ error: unavailable });
    } finally {
      session.pending = false;
    }
  }

  return {
    profile,
    register: (body) =>
      submit("/api/accounts", { ...body, confirmation: body.password }, () => {
        getUI().selectView("login");
        getUI().setState({ error: "Akun berhasil dibuat. Silakan masuk." });
      }),
    login: (body) => submit("/api/sessions", body, profile),
  };
}
