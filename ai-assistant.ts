// Fonction Supabase « ai-assistant » : l'assistant IA des entreprises BookFlow.
// Secrets à créer dans Supabase : ANTHROPIC_API_KEY (obligatoire), AI_MODEL (facultatif).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "content-type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: u } = await sb.auth.getUser();
    if (!u.user) return json({ error: "Connexion requise." }, 401);

    const { data: co } = await sb.from("companies").select("id,name,sector").eq("owner_id", u.user.id).maybeSingle();
    if (!co) return json({ error: "L’assistant est réservé aux entreprises." }, 403);

    const { data: sub } = await sb.from("subscriptions").select("plan,status,expires_at").eq("company_id", co.id).maybeSingle();
    const active = sub && sub.status === "active" && (!sub.expires_at || new Date(sub.expires_at) > new Date());
    if (!active) return json({ error: "Un abonnement actif est nécessaire." }, 403);

    const since = new Date(); since.setHours(0, 0, 0, 0);
    const { count } = await sb.from("bf_ai_usage").select("id", { count: "exact", head: true }).eq("company_id", co.id).gte("created_at", since.toISOString());
    const limit = ({ Starter: 5, Business: 20 } as Record<string, number>)[sub!.plan] ?? 50;
    if ((count ?? 0) >= limit) return json({ error: "Limite du jour atteinte (" + limit + " questions avec votre forfait). Revenez demain." }, 429);

    const body = await req.json();
    const messages = (body.messages ?? []).slice(-10).map((m: { role: string; content: unknown }) => ({
      role: m.role === "assistant" ? "assistant" : "user", content: String(m.content).slice(0, 2000),
    }));
    if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "Message vide." }, 400);

    const { data: sv } = await sb.from("company_services").select("name,price,duration_minutes").eq("company_id", co.id).limit(20);
    const { data: rv } = await sb.from("bf_reviews").select("stars").eq("company_id", co.id);
    const note = rv && rv.length ? (rv.reduce((a: number, r: { stars: number }) => a + r.stars, 0) / rv.length).toFixed(1) + "/5 (" + rv.length + " avis)" : "pas encore d’avis";
    const system =
      "Tu es l’assistant IA de BookFlow, une application de réservation pour petites entreprises (hôtels, médecins, barbiers, aide sociale…). " +
      "Tu aides le patron de l’entreprise : rédiger des publicités courtes (140 caractères maximum), répondre aux clients et aux avis, proposer des services, conseiller pour avoir plus de rendez-vous. " +
      "Réponds en français, simplement, de façon courte et concrète. N’invente aucun chiffre ni aucune information sur l’entreprise. Ne donne pas de conseil médical, juridique ou financier précis. " +
      "Contexte : entreprise « " + co.name + " », branche : " + (co.sector ?? "non précisée") + ", forfait " + sub!.plan + ", note : " + note + ". " +
      "Services : " + ((sv ?? []).map((s: { name: string; price: number; duration_minutes: number }) => s.name + " (" + s.price + ", " + s.duration_minutes + " min)").join("; ") || "aucun pour l’instant") + ".";

    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: Deno.env.get("AI_MODEL") ?? "claude-haiku-5-5", max_tokens: 600, system, messages }),
    });
    const out = await r.json();
    if (!r.ok) { console.error(JSON.stringify(out)); return json({ error: "L’assistant est indisponible pour le moment." }, 502); }

    await sb.from("bf_ai_usage").insert({ company_id: co.id });
    const reply = (out.content ?? []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n");
    return json({ reply });
  } catch (e) {
    console.error(e);
    return json({ error: "Erreur du service." }, 500);
  }
});
