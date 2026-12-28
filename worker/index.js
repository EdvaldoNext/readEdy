import { handleAdminDeleteAccount, handleAuth } from "./auth.js";
import { handleAdminStorage, handleBilling, handleVisit, purgeOldVisits } from "./billing.js";
import { applyCors, json } from "./http.js";
import { handleAdminConceal, handleAdminReveal } from "./admin-reveal.js";
import { handleQuery } from "./query.js";
import { handleStorage } from "./storage.js";
import { handlePrivacyContact } from "./privacy.js";
import { handleTts } from "./tts.js";

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return applyCors(request, env, new Response(null, { status: 204 }));
    }
    const url = new URL(request.url);
    try {
      const path = url.pathname.replace(/\/+$/, "") || "/";
      let response;
      if (path === "/health") {
        await purgeOldVisits(env).catch(() => {});
        response = json({ ok: true, service: "readedy-api" });
      } else if (path.startsWith("/auth/")) response = await handleAuth(request, env, url);
      else if (path === "/v1/query") response = await handleQuery(request, env);
      else if (path === "/v1/admin/reveal") response = await handleAdminReveal(request, env);
      else if (path === "/v1/admin/conceal") response = await handleAdminConceal(request, env);
      else if (path === "/v1/admin/delete-account") response = await handleAdminDeleteAccount(request, env);
      else if (path.startsWith("/storage/")) response = await handleStorage(request, env, url);
      else if (path === "/functions/v1/create-subscription") response = await handleBilling(request, env, "create");
      else if (path === "/functions/v1/link-subscription") response = await handleBilling(request, env, "link");
      else if (path === "/functions/v1/mercadopago-webhook") response = await handleBilling(request, env, "webhook");
      else if (path === "/functions/v1/track-visit") response = await handleVisit(request, env);
      else if (path === "/functions/v1/privacy-contact") response = await handlePrivacyContact(request, env);
      else if (path === "/functions/v1/admin-storage-stats") response = await handleAdminStorage(request, env);
      else if (path === "/functions/v1/tts-proxy") response = await handleTts(request, env, url);
      else response = json({ error: "Not found" }, 404);
      return applyCors(request, env, response);
    } catch (error) {
      const status = error.status || 500;
      if (status >= 500) console.error("[readedy-api]", error);
      return applyCors(request, env, json({ error: error.message || "Erro interno" }, status));
    }
  },
};
