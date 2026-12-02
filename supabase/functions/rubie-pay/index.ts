// Rubie Nails payments: online deposits and "pay at the counter" card payments via Stripe Checkout.
// Needs one secret: STRIPE_SECRET_KEY (the salon's own Stripe key). Without it the function runs in demo mode.
import { createClient } from "npm:@supabase/supabase-js@2";

const STRIPE_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const LIVE = STRIPE_KEY.startsWith("sk_") || STRIPE_KEY.startsWith("rk_");
const DEFAULT_SITE = Deno.env.get("SITE_URL") ?? "https://rubynails.vercel.app";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function siteOrigin(req: Request): string {
  const o = req.headers.get("origin") ?? "";
  const ok = /^https:\/\/([a-z0-9-]+\.)*(aiengineered\.co\.uk|rubienails\.co\.uk|rubienails\.com)$/i.test(o) ||
    /^https:\/\/[a-z0-9-]*(rubynails|rubienails|rubie)[a-z0-9-]*\.vercel\.app$/i.test(o) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o);
  return ok ? o : DEFAULT_SITE;
}

async function stripe(path: string, method: "GET" | "POST", params?: Record<string, string>) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${STRIPE_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: method === "POST" && params ? new URLSearchParams(params) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? "Stripe request failed");
  return data;
}

async function createCheckout(opts: {
  origin: string; amount: number; name: string; description: string;
  kind: "deposit" | "counter"; requestId?: string; email?: string | null; cancelPath: string;
}) {
  const p: Record<string, string> = {
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "gbp",
    "line_items[0][price_data][unit_amount]": String(opts.amount),
    "line_items[0][price_data][product_data][name]": opts.name,
    "line_items[0][price_data][product_data][description]": opts.description,
    success_url: `${opts.origin}/pay/?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${opts.origin}${opts.cancelPath}`,
    "metadata[kind]": opts.kind,
    "payment_intent_data[description]": `Rubie Nails ${opts.kind}: ${opts.name}`,
  };
  if (opts.requestId) {
    p.client_reference_id = opts.requestId;
    p["metadata[request_id]"] = opts.requestId;
  }
  if (opts.email) p.customer_email = opts.email;
  return await stripe("checkout/sessions", "POST", p);
}

async function getRequest(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await db
    .from("rubie_requests")
    .select("id, ref, kind, deposit_pence, deposit_status, preferred_date, preferred_time, client_id, rubie_services(name), rubie_clients(full_name, email)")
    .eq("id", id)
    .maybeSingle();
  return data as any;
}

async function markPaid(sessionId: string, live: boolean) {
  const { data: pay } = await db.from("rubie_payments").select("*").eq("stripe_session_id", sessionId).maybeSingle();
  if (!pay) return null;
  if (pay.status !== "paid") {
    await db.from("rubie_payments").update({ status: live ? "paid" : "demo_paid", paid_at: new Date().toISOString() }).eq("id", pay.id);
  }
  if (pay.request_id) {
    await db.from("rubie_requests").update({ deposit_status: live ? "paid" : "demo_paid" }).eq("id", pay.request_id);
  }
  return pay;
}

async function syncSession(sessionId: string) {
  const s = await stripe(`checkout/sessions/${encodeURIComponent(sessionId)}`, "GET");
  if (s.payment_status === "paid") {
    await markPaid(s.id, true);
    return "paid";
  }
  if (s.status === "expired") {
    await db.from("rubie_payments").update({ status: "expired" }).eq("stripe_session_id", s.id).eq("status", "pending");
    return "expired";
  }
  return "pending";
}

async function isAdmin(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || token.startsWith("sb_")) return false;
  const { data } = await db.auth.getUser(token);
  if (!data?.user) return false;
  const { data: row } = await db.from("rubie_admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  return !!row;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: "Send JSON" }, 400); }
  const origin = siteOrigin(req);

  try {
    switch (body.action) {
      case "status":
        return json({ live: LIVE });

      case "info": {
        const r = await getRequest(String(body.request_id ?? ""));
        if (!r || r.kind !== "booking") return json({ error: "We could not find that booking. Call 07455 353194." }, 404);
        return json({
          ref: r.ref,
          service: r.rubie_services?.name ?? "Your appointment",
          date: r.preferred_date,
          time: r.preferred_time,
          amount: r.deposit_pence,
          status: r.deposit_status,
          live: LIVE,
        });
      }

      case "deposit": {
        const r = await getRequest(String(body.request_id ?? ""));
        if (!r || r.kind !== "booking") return json({ error: "We could not find that booking. Call 07455 353194." }, 404);
        if (r.deposit_status !== "due" || r.deposit_pence < 50) return json({ error: "There is no deposit to pay on this booking.", status: r.deposit_status }, 409);
        const service = r.rubie_services?.name ?? "Appointment";
        if (!LIVE) {
          if (body.simulate === true) {
            await db.from("rubie_payments").insert({ request_id: r.id, client_id: r.client_id, kind: "deposit", amount_pence: r.deposit_pence, status: "demo_paid", payer_name: r.rubie_clients?.full_name ?? null, note: "Demo payment, no money taken", paid_at: new Date().toISOString() });
            await db.from("rubie_requests").update({ deposit_status: "demo_paid" }).eq("id", r.id);
            return json({ demo: true, paid: true, ref: r.ref, amount: r.deposit_pence });
          }
          return json({ demo: true, amount: r.deposit_pence, ref: r.ref });
        }
        const s = await createCheckout({
          origin, amount: r.deposit_pence, kind: "deposit", requestId: r.id,
          name: `Deposit: ${service}`,
          description: `Booking ref ${r.ref}. Comes off your bill at Rubie Nails, 125 High Street, Porthmadog.`,
          email: r.rubie_clients?.email, cancelPath: `/pay/?r=${r.id}&cancelled=1`,
        });
        await db.from("rubie_payments").insert({ request_id: r.id, client_id: r.client_id, kind: "deposit", amount_pence: r.deposit_pence, status: "pending", payer_name: r.rubie_clients?.full_name ?? null, stripe_session_id: s.id });
        return json({ url: s.url });
      }

      case "counter": {
        const amount = Math.round(Number(body.amount_pence));
        if (!Number.isFinite(amount) || amount < 100 || amount > 30000) return json({ error: "Enter an amount between £1 and £300." }, 400);
        const name = String(body.name ?? "").trim().slice(0, 80) || null;
        const note = String(body.note ?? "").trim().slice(0, 200) || null;
        if (!LIVE) return json({ demo: true, amount });
        const recent = new Date(Date.now() - 10 * 60 * 1000).toISOString();
        const { count } = await db.from("rubie_payments").select("id", { count: "exact", head: true }).eq("kind", "counter").gte("created_at", recent);
        if ((count ?? 0) > 30) return json({ error: "Too many payments started just now. Try again in a few minutes." }, 429);
        const s = await createCheckout({
          origin, amount, kind: "counter",
          name: "Rubie Nails treatment",
          description: note ? `Payment at the salon: ${note}` : "Payment at the salon, 125 High Street, Porthmadog.",
          cancelPath: "/pay/?cancelled=1",
        });
        await db.from("rubie_payments").insert({ kind: "counter", amount_pence: amount, status: "pending", payer_name: name, note, stripe_session_id: s.id });
        return json({ url: s.url });
      }

      case "verify": {
        const sid = String(body.session_id ?? "");
        if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sid)) return json({ error: "That payment link is not valid." }, 400);
        if (!LIVE) return json({ error: "Payments are not switched on yet." }, 409);
        const status = await syncSession(sid);
        const { data: pay } = await db.from("rubie_payments").select("kind, amount_pence, request_id, rubie_requests(ref)").eq("stripe_session_id", sid).maybeSingle();
        return json({ status, kind: pay?.kind, amount: pay?.amount_pence, ref: (pay as any)?.rubie_requests?.ref ?? null });
      }

      case "sync": {
        if (!(await isAdmin(req))) return json({ error: "Sign in as a salon admin first." }, 401);
        if (!LIVE) return json({ live: false, checked: 0, paid: 0 });
        const since = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
        const { data: pending } = await db.from("rubie_payments").select("stripe_session_id").eq("status", "pending").gte("created_at", since).not("stripe_session_id", "is", null).limit(50);
        let paid = 0;
        for (const p of pending ?? []) {
          if ((await syncSession(p.stripe_session_id)) === "paid") paid++;
        }
        return json({ live: true, checked: pending?.length ?? 0, paid });
      }

      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "Payment could not be started. Call the salon on 07455 353194." }, 500);
  }
});
