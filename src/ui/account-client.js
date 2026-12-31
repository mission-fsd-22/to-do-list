/* global document */
import { createDailyUI } from "./daily.js";
import { createTaskWorkspace } from "./task-client.js";
import { requestJson } from "./json-transport.js";
import { settingsResult, settingsResultKind } from "./settings-result.js";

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
let activeProfile = null;

export function getTaskSelection() {
  return tasks.getSelection();
}

function clearSession(error = null) {
  activeProfile = null;
  tasks.reset();
  ui.setState({ view: "welcome", profile: null, error });
}

function applyProfile(next, result = settingsResult()) {
  activeProfile = next;
  ui.setState({
    view: "workspace",
    profile: next,
    error: null,
    settingsResult: result,
    date: new Date(),
  });
}

function errorMessage(result) {
  return messages[result?.body?.error] || unavailable;
}

async function profile() {
  const current = ++generation;
  try {
    const result = await requestJson("/api/profile");
    if (current !== generation) return;
    if (result.ok) {
      applyProfile(result.body);
      tasks.setProfile(result.body);
    } else if (result.status === 401) {
      clearSession();
    } else {
      clearSession(unavailable);
    }
  } catch {
    if (current === generation) {
      clearSession(unavailable);
    }
  }
}

async function settingsMutation(path, options, onSuccess) {
  if (pending || !activeProfile) return;
  pending = true;
  const current = generation;
  ui.setState({ settingsResult: settingsResult() });
  try {
    const result = await requestJson(path, options);
    if (current !== generation) return;
    if (result.status === 401) {
      generation++;
      clearSession("Sesi berakhir. Silakan masuk kembali.");
    } else if (result.ok) {
      await onSuccess(result.body);
    } else {
      ui.setState({
        settingsResult: settingsResult(
          result.status === 400
            ? settingsResultKind.VALIDATION_ERROR
            : settingsResultKind.REQUEST_ERROR,
          errorMessage(result),
        ),
      });
    }
  } catch {
    if (current === generation)
      ui.setState({
        settingsResult: settingsResult(
          settingsResultKind.REQUEST_ERROR,
          unavailable,
        ),
      });
  } finally {
    pending = false;
  }
}

async function submit(path, body, onSuccess) {
  if (pending) return;
  pending = true;
  const current = ++generation;
  try {
    const result = await requestJson(path, {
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
    activeProfile = null;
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
  onNavigate: (page) => tasks.navigatePage(page),
  onSignOut: async () => {
    if (pending) return;
    pending = true;
    const current = ++generation;
    try {
      const result = await requestJson("/api/sessions/current", {
        method: "DELETE",
      });
      if (current !== generation) return;
      if (result.ok || result.status === 401) {
        clearSession();
      } else {
        ui.setState({
          error: errorMessage(result),
          settingsResult: settingsResult(
            settingsResultKind.REQUEST_ERROR,
            errorMessage(result),
          ),
        });
      }
    } catch {
      if (current === generation)
        ui.setState({
          error: unavailable,
          settingsResult: settingsResult(
            settingsResultKind.REQUEST_ERROR,
            unavailable,
          ),
        });
    } finally {
      pending = false;
    }
  },
  onSaveProfile: (body) =>
    settingsMutation(
      "/api/profile",
      { method: "PATCH", body: JSON.stringify(body) },
      (next) => {
        applyProfile(
          next,
          settingsResult(settingsResultKind.PROFILE_SAVED, "Profile saved."),
        );
        tasks.updateProfile(next);
      },
    ),
  onToggleTheme: () =>
    settingsMutation(
      "/api/profile/theme",
      {
        method: "PATCH",
        body: JSON.stringify({
          theme: activeProfile.theme === "dark" ? "light" : "dark",
        }),
      },
      (next) => {
        applyProfile(next, settingsResult(settingsResultKind.THEME_SAVED));
        tasks.updateProfile(next);
      },
    ),
  onDeleteAll: () =>
    settingsMutation("/api/tasks", { method: "DELETE" }, async () => {
      const refreshed = await tasks.clearAll();
      if (!activeProfile) return;
      ui.setState({
        settingsResult: refreshed
          ? settingsResult(
              settingsResultKind.DELETE_SUCCEEDED,
              "All tasks deleted.",
            )
          : settingsResult(
              settingsResultKind.REFRESH_ERROR,
              "Tasks were deleted, but the list could not be refreshed.",
            ),
      });
    }),
});
tasks = createTaskWorkspace(document.querySelector("#app"), {
  onRouteChange: ({ route, page }) => ui.setState({ route, page }),
  onSessionLost: () => {
    generation++;
    clearSession("Sesi berakhir. Silakan masuk kembali.");
  },
});

void profile();
