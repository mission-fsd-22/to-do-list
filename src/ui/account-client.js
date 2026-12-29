/* global document */
import { createDailyUI } from "./daily.js";
import { createTaskWorkspace } from "./task-client.js";

const messages = {
  validation_error: "Periksa kembali data yang diisi.",
  email_taken: "Email sudah terdaftar. Silakan masuk.",
  invalid_credentials: "Email atau password tidak cocok.",
  too_many_attempts: "Terlalu banyak percobaan masuk. Coba lagi nanti.",
  service_unavailable: "Layanan sedang tidak tersedia. Coba lagi nanti.",
};

const unavailable = messages.service_unavailable;
let pending = false;
let generation = 0;
let ui;
let tasks;

async function request(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: options.body ? { "Content-Type": "application/json" } : {},
  });
  if (response.status === 204) return { ok: true, status: 204 };
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, body };
}

function errorMessage(result) {
  return messages[result?.body?.error] || unavailable;
}

async function profile() {
  const current = ++generation;
  try {
    const result = await request("/api/profile");
    if (current !== generation) return;
    if (result.ok) {
      ui.setState({
        view: "workspace",
        profile: result.body,
        error: null,
        date: new Date(),
      });
      tasks.setProfile(result.body);
    } else if (result.status === 401) {
      tasks.reset();
      ui.setState({ view: "welcome", profile: null, error: null });
    } else {
      tasks.reset();
      ui.setState({ view: "welcome", profile: null, error: unavailable });
    }
  } catch {
    if (current === generation) {
      tasks.reset();
      ui.setState({ view: "welcome", profile: null, error: unavailable });
    }
  }
}

async function submit(path, body, onSuccess) {
  if (pending) return;
  pending = true;
  const current = ++generation;
  try {
    const result = await request(path, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (current !== generation) return;
    if (result.ok) await onSuccess();
    else ui.setState({ error: errorMessage(result) });
  } catch {
    if (current === generation) ui.setState({ error: unavailable });
  } finally {
    pending = false;
  }
}

ui = createDailyUI(document.querySelector("#app"), {
  onSelectView: () => {
    generation++;
    tasks?.reset();
  },
  onSubmitRegister: (body) =>
    submit("/api/accounts", { ...body, confirmation: body.password }, () => {
      ui.selectView("login");
      ui.setState({ error: "Akun berhasil dibuat. Silakan masuk." });
    }),
  onSubmitLogin: (body) =>
    submit("/api/sessions", body, async () => {
      await profile();
    }),
  onSignOut: async () => {
    if (pending) return;
    pending = true;
    const current = ++generation;
    try {
      const result = await request("/api/sessions/current", {
        method: "DELETE",
      });
      if (current !== generation) return;
      if (result.ok || result.status === 401) {
        tasks.reset();
        ui.setState({ view: "welcome", profile: null, error: null });
      } else {
        ui.setState({ error: errorMessage(result) });
      }
    } catch {
      if (current === generation) ui.setState({ error: unavailable });
    } finally {
      pending = false;
    }
  },
});
tasks = createTaskWorkspace(document.querySelector("#app"), {
  onSessionLost: () => {
    generation++;
    ui.setState({
      view: "welcome",
      profile: null,
      error: "Sesi berakhir. Silakan masuk kembali.",
    });
  },
});

void profile();
