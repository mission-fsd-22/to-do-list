/* global document */
export function createTaskConfirmation(host) {
  const dialog = document.createElement("dialog");
  dialog.className = "task-confirmation";
  dialog.setAttribute("aria-labelledby", "task-confirm-title");
  dialog.innerHTML = `<h2 id="task-confirm-title"></h2><p id="task-confirm-body"></p><p id="task-confirm-error" class="danger" role="alert"></p><div class="task-confirm-actions"><button type="button" data-confirm="cancel"></button><button type="button" data-confirm="accept"></button></div>`;
  host.append(dialog);
  const title = dialog.querySelector("#task-confirm-title");
  const body = dialog.querySelector("#task-confirm-body");
  const error = dialog.querySelector("#task-confirm-error");
  const cancel = dialog.querySelector('[data-confirm="cancel"]');
  const accept = dialog.querySelector('[data-confirm="accept"]');
  let finish = null;
  let trigger = null;
  let pending = false;
  let action = null;
  let kind = null;
  function settle(value) {
    if (!finish || pending) return;
    const resolve = finish;
    finish = null;
    dialog.close();
    if (trigger?.isConnected) trigger.focus();
    resolve(value);
  }
  cancel.addEventListener("click", () => settle("cancelled"));
  accept.addEventListener("click", async () => {
    if (pending) return;
    if (kind !== "delete" || !action) return settle("confirmed");
    pending = true;
    cancel.disabled = true;
    accept.disabled = true;
    try {
      const result = await action();
      if (result?.error) error.textContent = result.error;
      else {
        pending = false;
        settle("confirmed");
      }
    } catch {
      error.textContent = "Tasks could not be deleted. Try again.";
    } finally {
      pending = false;
      cancel.disabled = false;
      accept.disabled = false;
    }
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    settle("cancelled");
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) settle("cancelled");
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    if (event.shiftKey && document.activeElement === cancel) {
      event.preventDefault();
      accept.focus();
    } else if (!event.shiftKey && document.activeElement === accept) {
      event.preventDefault();
      cancel.focus();
    }
  });
  return {
    async ask({ kind: requestedKind, count = 1, trigger: opener, intent }) {
      if (finish) return "cancelled";
      kind = requestedKind;
      action = requestedKind === "delete" ? intent : null;
      trigger = opener || document.activeElement;
      error.textContent = "";
      if (kind === "dirty") {
        title.textContent = "Unsaved changes";
        body.textContent =
          "Data yang belum disimpan akan hilang jika kembali. Yakin ingin kembali?";
        cancel.textContent = "Tetap di sini";
        accept.textContent = "Keluar tanpa menyimpan";
        accept.className = "primary";
      } else {
        title.textContent = "Delete tasks";
        body.textContent = `Yakin untuk menghapus ${count} Tasks?`;
        cancel.textContent = "Cancel";
        accept.textContent = "Delete";
        accept.className = "danger";
      }
      dialog.showModal();
      cancel.focus();
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    setPending(value) {
      pending = value;
      cancel.disabled = value;
      accept.disabled = value;
    },
    setError(message) {
      error.textContent = message;
    },
    close() {
      pending = false;
      if (finish) settle("cancelled");
    },
    dialog,
  };
}
