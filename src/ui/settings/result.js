export const settingsResultKind = Object.freeze({
  NONE: "none",
  PROFILE_SAVED: "profile-saved",
  THEME_SAVED: "theme-saved",
  DELETE_SUCCEEDED: "delete-succeeded",
  VALIDATION_ERROR: "validation-error",
  REQUEST_ERROR: "request-error",
  REFRESH_ERROR: "refresh-error",
});

export function settingsResult(kind = settingsResultKind.NONE, message = "") {
  return { kind, message };
}
