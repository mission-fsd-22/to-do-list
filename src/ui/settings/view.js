/* global window */
import { settingsResult, settingsResultKind } from "./result.js";
export function settingsMarkup() {
  return `      <section id="settings" class="panel" hidden><h2>Profile</h2>
        <form id="settingsProfile"><label for="username">Name</label><input id="username" autocomplete="name"><label for="job">Job title</label><input id="job" autocomplete="organization-title"><button id="saveProfile" class="primary">Save profile</button></form>
        <p id="settingsMessage" role="status" aria-live="polite"></p>
        <h2>Account</h2><p id="accountEmail"></p><button id="settingsLogout" type="button">Keluar</button>
        <h2>Appearance</h2><button id="theme" type="button">Toggle light / dark</button>
        <h2>Data</h2><button id="clear" class="danger" type="button">Delete all tasks</button>
      </section>`;
}
export function bindSettingsView(get, setState, actions) {
  get("settingsProfile").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = get("username").value.trim();
    const jobTitle = get("job").value.trim();
    if (!name || !jobTitle) {
      setState({
        settingsResult: settingsResult(
          settingsResultKind.VALIDATION_ERROR,
          "Name and job title are required.",
        ),
      });
      return;
    }
    setState({ settingsResult: settingsResult() });
    actions.onSaveProfile?.({ name, jobTitle });
  });
  get("theme").addEventListener("click", () => actions.onToggleTheme?.());
  get("clear").addEventListener("click", () => {
    if (window.confirm("Permanently delete all tasks?"))
      actions.onDeleteAll?.();
  });
}
