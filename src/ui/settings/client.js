import { requestJson } from "../shared/json-transport.js";
import { settingsResult, settingsResultKind } from "./result.js";
import { errorMessage, unavailable } from "../auth/client.js";

export function createSettingsClient({
  session,
  getUI,
  getTasks,
  clearSession,
  applyProfile,
}) {
  async function mutation(path, options, onSuccess) {
    if (session.pending || !session.profile) return;
    session.pending = true;
    const current = session.generation;
    getUI().setState({ settingsResult: settingsResult() });
    try {
      const result = await requestJson(path, options);
      if (current !== session.generation) return;
      if (result.status === 401) {
        session.generation++;
        clearSession("Sesi berakhir. Silakan masuk kembali.");
      } else if (result.ok) {
        await onSuccess(result.body);
      } else {
        getUI().setState({
          settingsResult: settingsResult(
            result.status === 400
              ? settingsResultKind.VALIDATION_ERROR
              : settingsResultKind.REQUEST_ERROR,
            errorMessage(result),
          ),
        });
      }
    } catch {
      if (current === session.generation)
        getUI().setState({
          settingsResult: settingsResult(
            settingsResultKind.REQUEST_ERROR,
            unavailable,
          ),
        });
    } finally {
      session.pending = false;
    }
  }

  async function signOut() {
    if (session.pending) return;
    session.pending = true;
    const current = ++session.generation;
    try {
      const result = await requestJson("/api/sessions/current", {
        method: "DELETE",
      });
      if (current !== session.generation) return;
      if (result.ok || result.status === 401) {
        clearSession();
      } else {
        getUI().setState({
          error: errorMessage(result),
          settingsResult: settingsResult(
            settingsResultKind.REQUEST_ERROR,
            errorMessage(result),
          ),
        });
      }
    } catch {
      if (current === session.generation)
        getUI().setState({
          error: unavailable,
          settingsResult: settingsResult(
            settingsResultKind.REQUEST_ERROR,
            unavailable,
          ),
        });
    } finally {
      session.pending = false;
    }
  }

  return {
    signOut,
    saveProfile: (body) =>
      mutation(
        "/api/profile",
        { method: "PATCH", body: JSON.stringify(body) },
        (next) => {
          applyProfile(
            next,
            settingsResult(settingsResultKind.PROFILE_SAVED, "Profile saved."),
          );
          getTasks().updateProfile(next);
        },
      ),
    toggleTheme: () =>
      mutation(
        "/api/profile/theme",
        {
          method: "PATCH",
          body: JSON.stringify({
            theme: session.profile.theme === "dark" ? "light" : "dark",
          }),
        },
        (next) => {
          applyProfile(next, settingsResult(settingsResultKind.THEME_SAVED));
          getTasks().updateProfile(next);
        },
      ),
    deleteAll: () =>
      mutation("/api/tasks", { method: "DELETE" }, async () => {
        const refreshed = await getTasks().clearAll();
        if (!session.profile) return;
        getUI().setState({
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
  };
}
