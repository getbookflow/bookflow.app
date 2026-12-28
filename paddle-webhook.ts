// Fonction Supabase « paddle-webhook » : active ou coupe l'abonnement quand Paddle prévient.
// À déployer SANS vérification JWT (Paddle n'a pas de compte Supabase).
// Secrets : PADDLE_WEBHOOK_SECRET (clé de la « destination » Paddle) et PLAN_PRICES, par exemple :
//   {"pri_01abc":"Starter","pri_01def":"Business","pri_01ghi":"Premium","pri_01jkl":"Équipe"}
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function verify(raw: string, header: string | null, secret: string) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(";").map((p) => p.split("=") as [string, string]));
  if (!parts.ts || !parts.h1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.ts)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(parts.ts + ":" + raw))) === parts.h1;
}

Deno.serve(async (req) => {
  const raw = await req.text();
  if (!(await verify(raw, req.headers.get("Paddle-Signature"), Deno.env.get("PADDLE_WEBHOOK_SECRET")!))) return new Response("signature invalide", { status: 401 });

  const ev = JSON.parse(raw), d = ev.data ?? {};
  const companyId = d.custom_data?.company_id;
  if (!companyId) return new Response("ok");

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const prices = JSON.parse(Deno.env.get("PLAN_PRICES") ?? "{}");

  if (["subscription.created", "subscription.activated", "subscription.updated", "subscription.resumed"].includes(ev.event_type) && ["active", "trialing"].includes(d.status)) {
    const plan = prices[d.items?.[0]?.price?.id];
    if (!plan) return new Response("forfait inconnu", { status: 200 });
    const end = d.current_billing_period?.ends_at ?? d.next_billed_at ?? new Date(Date.now() + 31 * 864e5).toISOString();
    const grace = new Date(new Date(end).getTime() + 2 * 864e5).toISOString(); // 2 jours de marge
    await sb.from("subscriptions").upsert({ company_id: companyId, plan, status: "active", started_at: new Date().toISOString(), expires_at: grace }, { onConflict: "company_id" });
  } else if (ev.event_type === "subscription.canceled") {
    await sb.from("subscriptions").update({ status: "canceled" }).eq("company_id", companyId);
  }
  return new Response("ok");
});
