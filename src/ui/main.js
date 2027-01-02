/* global document */
import { createDailyUI } from "./shell/view.js";
import { createTaskWorkspace } from "./tasks/workspace.js";
import { settingsResult } from "./settings/result.js";
import { createAuthClient } from "./auth/client.js";
import { createSettingsClient } from "./settings/client.js";

const session = { pending: false, generation: 0, profile: null };
let ui;
let tasks;

function clearSession(error = null) {
  session.profile = null;
  tasks.reset();
  ui.setState({ view: "welcome", profile: null, error });
}

function applyProfile(next, result = settingsResult()) {
  session.profile = next;
  ui.setState({
    view: "workspace",
    profile: next,
    error: null,
    settingsResult: result,
    date: new Date(),
  });
}

const clients = {
  session,
  getUI: () => ui,
  getTasks: () => tasks,
  clearSession,
  applyProfile,
};
const auth = createAuthClient(clients);
const settings = createSettingsClient(clients);

ui = createDailyUI(document.querySelector("#app"), {
  onSelectView: () => {
    session.generation++;
    session.profile = null;
    tasks?.reset();
  },
  onSubmitRegister: auth.register,
  onSubmitLogin: auth.login,
  onNavigate: (page) => tasks.navigatePage(page),
  onSignOut: settings.signOut,
  onSaveProfile: settings.saveProfile,
  onToggleTheme: settings.toggleTheme,
  onDeleteAll: settings.deleteAll,
});
tasks = createTaskWorkspace(document.querySelector("#app"), {
  onRouteChange: ({ route, page }) => ui.setState({ route, page }),
  onSessionLost: () => {
    session.generation++;
    clearSession("Sesi berakhir. Silakan masuk kembali.");
  },
});

void auth.profile();
