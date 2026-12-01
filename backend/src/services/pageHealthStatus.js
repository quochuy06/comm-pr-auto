// Also embedded in the n8n Code node so the workflow and API use the same rule.
export function classifyPageHealth({ identity, readPosts, messengerGrant }) {
  if (identity !== "OK") return identity;
  for (const status of ["AUTH_REQUIRED", "PERMISSION_REQUIRED", "UNAVAILABLE"]) {
    if (readPosts === status || messengerGrant === status) return status;
  }
  return "OK";
}
