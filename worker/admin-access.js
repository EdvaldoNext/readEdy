import { parseJson } from "./http.js";

export const PANEL_EMAIL = "edvaldomil@gmail.com";

export function isPanelAdmin(user) {
  if (!user) return false;
  const role = parseJson(user.app_metadata, {}).role === "admin";
  const email = String(user.email || "").trim().toLowerCase();
  return role && email === PANEL_EMAIL;
}
