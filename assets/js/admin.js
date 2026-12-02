(() => {
  const C = window.RUBIE;
  const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseKey);
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (p) => "£" + ((p || 0) / 100).toFixed((p || 0) % 100 ? 2 : 0);
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const thisMonth = new Date().getMonth() + 1;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

  const S = { clients: [], requests: [], payments: [], services: [], reqFilter: "new", cliFilter: "all", search: "", editing: null, sent: new Set(), payLive: null };

  /* ---------- helpers ---------- */
  function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2600);
  }
  const intl = (phone) => { const d = String(phone || "").replace(/\D/g, ""); return d.startsWith("0") ? "44" + d.slice(1) : d; };
  const first = (name) => String(name || "").trim().split(/\s+/)[0] || "there";
  const niceDate = (iso) => iso ? new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";
  function ago(ts) {
    const m = Math.round((Date.now() - new Date(ts)) / 60000);
    if (m < 1) return "just now"; if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h}h ago`;
    const d = Math.round(h / 24); if (d === 1) return "yesterday"; if (d < 7) return `${d} days ago`;
    return niceDate(ts);
  }
  const daysSince = (iso) => iso ? Math.floor((Date.now() - new Date(iso + "T12:00:00")) / 864e5) : null;
  const wa = (phone, text) => `https://wa.me/${intl(phone)}?text=${encodeURIComponent(text)}`;
  const sms = (phone, text) => `sms:${String(phone || "").replace(/\s/g, "")}${isIOS ? "&" : "?"}body=${encodeURIComponent(text)}`;
  const payLink = (id) => `${location.origin}/pay/?r=${id}`;
  const clientById = (id) => S.clients.find((c) => c.id === id);

  const DEPOSIT = {
    none: null,
    due: ["amber", (r) => `${money(r.deposit_pence)} deposit due`],
    paid: ["green", (r) => `${money(r.deposit_pence)} deposit paid`],
    demo_paid: ["green", (r) => `${money(r.deposit_pence)} deposit paid (demo)`],
    cash: ["green", () => "Deposit paid in cash"],
    waived: ["", () => "Deposit waived"],
    refunded: ["red", () => "Deposit refunded"],
  };

  /* ---------- auth ---------- */
  async function boot() {
    const { data } = await sb.auth.getSession();
    if (data.session) await enter(); else showLogin();
  }
  function showLogin() {
    $("#loginView").hidden = false; $("#appView").hidden = true;
    $("#signOutBtn").hidden = true; $("#refreshBtn").hidden = true;
    $("#lEmail").focus();
  }
  async function enter() {
    const { data: ok, error } = await sb.rpc("rubie_is_admin");
    if (error || !ok) {
      await sb.auth.signOut();
      showLogin();
      $("#lMsg").className = "form-msg is-error";
      $("#lMsg").textContent = "This account doesn't have access to the Rubie Nails dashboard.";
      return;
    }
    $("#loginView").hidden = true; $("#appView").hidden = false;
    $("#signOutBtn").hidden = false; $("#refreshBtn").hidden = false;
    await load();
    paymentsMode();
  }
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#lBtn"), msg = $("#lMsg");
    btn.disabled = true; msg.className = "form-msg"; msg.textContent = "";
    const { error } = await sb.auth.signInWithPassword({ email: $("#lEmail").value.trim(), password: $("#lPass").value });
    btn.disabled = false;
    if (error) { msg.className = "form-msg is-error"; msg.textContent = "Email or password not recognised. Try again."; return; }
    $("#lPass").value = "";
    enter();
  });
  $("#signOutBtn").addEventListener("click", async () => { await sb.auth.signOut(); showLogin(); });
  $("#refreshBtn").addEventListener("click", () => load().then(() => toast("Up to date")));

  /* ---------- data ---------- */
  async function load() {
    const [c, r, p, s] = await Promise.all([
      sb.from("rubie_clients").select("*").order("created_at", { ascending: false }).limit(3000),
      sb.from("rubie_requests").select("*, rubie_clients(id, full_name, phone, email), rubie_services(name)").order("created_at", { ascending: false }).limit(800),
      sb.from("rubie_payments").select("*").order("created_at", { ascending: false }).limit(800),
      sb.from("rubie_services").select("*").order("sort"),
    ]);
    const err = c.error || r.error || p.error || s.error;
    if (err) { toast("Couldn't load: " + err.message); if (/JWT|auth/i.test(err.message)) showLogin(); return; }
    S.clients = c.data; S.requests = r.data; S.payments = p.data; S.services = s.data;
    $("#syncTime").textContent = "Updated " + new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    renderAll();
  }
  function renderAll() { renderKpis(); renderRequests(); renderClients(); renderPayments(); renderOffers(); renderSettings(); }

  setInterval(() => { if (document.visibilityState === "visible" && !$("#appView").hidden && !$("#clientSheet").open) load(); }, 60000);

  /* ---------- tabs ---------- */
  function go(tab, filter) {
    $$(".tab").forEach((t) => t.setAttribute("aria-selected", t.dataset.tab === tab));
    $$(".panel").forEach((p) => (p.hidden = p.id !== "p-" + tab));
    if (tab === "clients" && filter) setFilter("cli", filter);
  }
  $$(".tab").forEach((t) => t.addEventListener("click", () => go(t.dataset.tab)));
  $$(".kpi[data-go]").forEach((k) => k.addEventListener("click", () => go(k.dataset.go, k.dataset.filter)));

  function setFilter(kind, f) {
    const box = kind === "req" ? $("#reqFilters") : $("#cliFilters");
    $$(".filter", box).forEach((b) => b.setAttribute("aria-pressed", b.dataset.f === f));
    if (kind === "req") { S.reqFilter = f; renderRequests(); } else { S.cliFilter = f; renderClients(); }
  }
  $$("#reqFilters .filter").forEach((b) => b.addEventListener("click", () => setFilter("req", b.dataset.f)));
  $$("#cliFilters .filter").forEach((b) => b.addEventListener("click", () => setFilter("cli", b.dataset.f)));

  /* ---------- KPIs ---------- */
  function renderKpis() {
    const newReq = S.requests.filter((r) => r.status === "new" && r.kind !== "club").length;
    $("#kNew").textContent = newReq;
    $("#kNew").parentElement.classList.toggle("alert", newReq > 0);
    $("#kDue").textContent = S.requests.filter((r) => r.deposit_status === "due" && !["cancelled", "done", "no_show"].includes(r.status)).length;
    $("#kClub").textContent = S.clients.filter((c) => c.marketing_opt_in).length;
    $("#kBday").textContent = S.clients.filter((c) => c.birthday_month === thisMonth).length;
    const t = $("#tNew"); t.hidden = !newReq; t.textContent = newReq;
  }

  /* ---------- requests ---------- */
  function renderRequests() {
    let rows = S.requests;
    const f = S.reqFilter;
    if (f === "new") rows = rows.filter((r) => r.status === "new" && r.kind !== "club");
    if (f === "upcoming") rows = rows.filter((r) => r.kind === "booking" && r.status === "confirmed").sort((a, b) => String(a.preferred_date).localeCompare(String(b.preferred_date)));
    if (f === "club") rows = rows.filter((r) => r.kind === "club");
    const list = $("#reqList");
    if (!rows.length) {
      list.innerHTML = `<div class="empty">${f === "new" ? "You're all caught up. New booking requests from the website land here." : "Nothing here yet."}</div>`;
      return;
    }
    list.innerHTML = rows.map(reqCard).join("");
  }

  function reqCard(r) {
    const c = r.rubie_clients || {};
    const dep = DEPOSIT[r.deposit_status];
    const svc = r.rubie_services?.name;
    const when = r.kind === "booking" ? [svc, niceDate(r.preferred_date), r.preferred_time].filter(Boolean).join(", ") : r.kind === "club" ? "Joined the Rubie Club" : "Sent a message";
    const confirmText = `Hi ${first(c.full_name)}, it's Rubie Nails. We can fit you in for ${svc || "your appointment"} on ${niceDate(r.preferred_date) || "[day]"} at [time]. Does that work for you?`;
    const depositText = `Hi ${first(c.full_name)}, to hold your Rubie Nails appointment please pay your ${money(r.deposit_pence)} deposit here: ${payLink(r.id)} It comes off your bill on the day.`;
    const welcomeText = `Hi ${first(c.full_name)}, thanks for joining the Rubie Club! We'll message you when we have spare chairs and offers. Reply STOP any time to opt out.`;
    return `
      <article class="item" data-id="${r.id}">
        <div class="item-head">
          <button class="item-title" style="background:none;border:0;padding:0;cursor:pointer;text-align:left" data-open-client="${c.id}">${esc(c.full_name || "Unknown")}</button>
          <span class="item-meta">${esc(r.ref)}, ${ago(r.created_at)}</span>
        </div>
        <div class="item-meta" style="color:var(--plum);font-weight:600">${esc(when)}</div>
        ${r.message ? `<p class="item-msg">${esc(r.message)}</p>` : ""}
        <div class="badges">
          ${c.phone ? `<span class="badge">${esc(c.phone)}</span>` : ""}
          ${dep ? `<span class="badge ${dep[0]}">${esc(dep[1](r))}</span>` : ""}
          ${r.is_sample ? `<span class="badge sample">Sample</span>` : ""}
        </div>
        <div class="item-actions">
          <select class="input" data-req-status aria-label="Request status">
            ${[["new", "New"], ["confirmed", "Confirmed"], ["done", "Done (visited)"], ["cancelled", "Cancelled"], ["no_show", "No-show"]].map(([v, l]) => `<option value="${v}" ${r.status === v ? "selected" : ""}>${l}</option>`).join("")}
          </select>
          ${c.phone ? `<a class="btn btn-quiet btn-sm" href="tel:${esc(c.phone)}">Call</a>` : ""}
          ${c.phone && r.kind === "booking" ? `<a class="btn btn-quiet btn-sm" target="_blank" rel="noopener" href="${esc(wa(c.phone, confirmText))}">WhatsApp to confirm</a>` : ""}
          ${c.phone && r.kind === "club" ? `<a class="btn btn-quiet btn-sm" target="_blank" rel="noopener" href="${esc(wa(c.phone, welcomeText))}">Send welcome</a>` : ""}
          ${r.deposit_status === "due" && c.phone ? `<a class="btn btn-primary btn-sm" target="_blank" rel="noopener" href="${esc(wa(c.phone, depositText))}">Send deposit link</a>` : ""}
          ${r.deposit_status === "due" ? `<button class="btn btn-quiet btn-sm" type="button" data-copy="${esc(payLink(r.id))}">Copy deposit link</button>
            <button class="btn btn-quiet btn-sm" type="button" data-deposit="cash">Paid in cash</button>
            <button class="btn btn-quiet btn-sm" type="button" data-deposit="waived">Waive</button>` : ""}
        </div>
      </article>`;
  }

  $("#reqList").addEventListener("change", async (e) => {
    if (!e.target.matches("[data-req-status]")) return;
    const id = e.target.closest(".item").dataset.id;
    const status = e.target.value;
    const r = S.requests.find((x) => x.id === id);
    const { error } = await sb.from("rubie_requests").update({ status }).eq("id", id);
    if (error) return toast("Couldn't update: " + error.message);
    r.status = status;
    const c = clientById(r.client_id);
    if (c && status === "confirmed" && ["new", "contacted", "lapsed"].includes(c.status)) await updateClient(c.id, { status: "booked" });
    if (c && status === "done") await logVisit(c, r.preferred_date);
    toast(status === "done" ? "Marked as visited and logged on their record" : "Request updated");
    renderAll();
  });
  $("#reqList").addEventListener("click", async (e) => {
    const open = e.target.closest("[data-open-client]");
    if (open) return openClient(open.dataset.openClient);
    const copy = e.target.closest("[data-copy]");
    if (copy) { await navigator.clipboard?.writeText(copy.dataset.copy); return toast("Deposit link copied"); }
    const dep = e.target.closest("[data-deposit]");
    if (dep) {
      const id = dep.closest(".item").dataset.id;
      const { error } = await sb.from("rubie_requests").update({ deposit_status: dep.dataset.deposit }).eq("id", id);
      if (error) return toast("Couldn't update: " + error.message);
      S.requests.find((x) => x.id === id).deposit_status = dep.dataset.deposit;
      toast(dep.dataset.deposit === "cash" ? "Deposit marked as paid in cash" : "Deposit waived");
      renderAll();
    }
  });

  /* ---------- clients ---------- */
  function clientMatches(c) {
    const f = S.cliFilter;
    if (f === "new" && c.status !== "new") return false;
    if (f === "club" && !c.marketing_opt_in) return false;
    if (f === "regular" && !(c.status === "regular" || c.visits >= 3)) return false;
    if (f === "lapsed" && !(c.status === "lapsed" || (daysSince(c.last_visit) ?? 0) > 56)) return false;
    if (f === "birthday" && c.birthday_month !== thisMonth) return false;
    if (S.search) {
      const hay = [c.full_name, c.phone, c.email, ...(c.tags || []), c.notes].join(" ").toLowerCase();
      if (!S.search.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  }
  function renderClients() {
    const rows = S.clients.filter(clientMatches);
    const list = $("#cliList");
    if (!rows.length) {
      list.innerHTML = `<div class="empty">${S.clients.length ? "No clients match. Try another filter." : "No clients yet. They're added automatically when someone books or joins the club, or add a walk-in with Add client."}</div>`;
      return;
    }
    list.innerHTML = rows.map((c) => {
      const since = daysSince(c.last_visit);
      return `
      <article class="item row-click" data-client="${c.id}" tabindex="0">
        <div class="item-head">
          <span class="item-title">${esc(c.full_name)}</span>
          <span class="item-meta">${c.visits ? `${c.visits} visit${c.visits === 1 ? "" : "s"}${c.last_visit ? `, last ${since === 0 ? "today" : since + " days ago"}` : ""}` : "No visits logged"}</span>
        </div>
        <div class="badges">
          ${c.phone ? `<span class="badge">${esc(c.phone)}</span>` : ""}
          <span class="badge">${esc(c.status[0].toUpperCase() + c.status.slice(1))}</span>
          ${c.marketing_opt_in ? `<span class="badge pink">Club</span>` : ""}
          ${c.birthday_month === thisMonth ? `<span class="badge amber">Birthday this month</span>` : ""}
          ${(c.tags || []).map((t) => `<span class="badge">${esc(t)}</span>`).join("")}
          ${c.is_sample ? `<span class="badge sample">Sample</span>` : ""}
        </div>
      </article>`;
    }).join("");
  }
  $("#cSearch").addEventListener("input", (e) => { S.search = e.target.value.trim().toLowerCase(); renderClients(); });
  $("#cliList").addEventListener("click", (e) => { const row = e.target.closest("[data-client]"); if (row) openClient(row.dataset.client); });
  $("#cliList").addEventListener("keydown", (e) => { if (e.key === "Enter") { const row = e.target.closest("[data-client]"); if (row) openClient(row.dataset.client); } });
  $("#addClientBtn").addEventListener("click", () => openClient(null));

  $("#fBday").innerHTML = `<option value="">Not known</option>` + MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join("");

  function openClient(id) {
    const c = id ? clientById(id) : null;
    S.editing = c;
    $("#sheetTitle").textContent = c ? c.full_name : "Add a client";
    $("#fName").value = c?.full_name || "";
    $("#fPhone").value = c?.phone || "";
    $("#fEmail").value = c?.email || "";
    $("#fStatus").value = c?.status || "regular";
    $("#fBday").value = c?.birthday_month || "";
    $("#fTags").value = (c?.tags || []).join(", ");
    $("#fNotes").value = c?.notes || "";
    $("#fOptin").checked = !!c?.marketing_opt_in;
    $("#fMsg").textContent = "";
    $("#fDelete").hidden = !c;
    $("#fVisits").textContent = c ? `Added ${niceDate(c.created_at)} via ${({ booking: "online booking", club: "club sign-up", contact: "website", walk_in: "the salon", manual: "the salon" })[c.source] || c.source}. ${c.visits} visit${c.visits === 1 ? "" : "s"} logged${c.last_visit ? `, last on ${niceDate(c.last_visit)}` : ""}.` : "Add a walk-in or phone client so they're on your list for offers and reminders.";
    $("#fActions").innerHTML = c ? `
      <button class="btn btn-quiet btn-sm" type="button" id="fVisit">Log a visit today</button>
      ${c.phone ? `<a class="btn btn-quiet btn-sm" href="tel:${esc(c.phone)}">Call</a><a class="btn btn-quiet btn-sm" target="_blank" rel="noopener" href="${esc(wa(c.phone, `Hi ${first(c.full_name)}, it's Rubie Nails. `))}">WhatsApp</a>` : ""}
      ${c.email ? `<a class="btn btn-quiet btn-sm" href="mailto:${esc(c.email)}">Email</a>` : ""}` : "";
    const hist = c ? [
      ...S.requests.filter((r) => r.client_id === c.id).map((r) => ({ at: r.created_at, t: `${r.kind === "booking" ? `Booking ${r.ref}: ${r.rubie_services?.name || ""} for ${niceDate(r.preferred_date)} (${r.status.replace("_", "-")})` : r.kind === "club" ? "Joined the Rubie Club" : "Sent a message"}` })),
      ...S.payments.filter((p) => p.client_id === c.id).map((p) => ({ at: p.created_at, t: `${p.kind === "deposit" ? "Deposit" : "Payment"} ${money(p.amount_pence)} (${p.status.replace("_", " ")})` })),
    ].sort((a, b) => new Date(b.at) - new Date(a.at)) : [];
    $("#fHistory").innerHTML = hist.map((h) => `<li><span class="muted">${niceDate(h.at)}</span> ${esc(h.t)}</li>`).join("");
    $("#clientSheet").showModal();
  }

  $("#fActions").addEventListener("click", async (e) => {
    if (e.target.id !== "fVisit" || !S.editing) return;
    await logVisit(S.editing);
    toast("Visit logged");
    renderAll(); openClient(S.editing.id);
  });

  async function updateClient(id, patch) {
    const { data, error } = await sb.from("rubie_clients").update(patch).eq("id", id).select().single();
    if (error) { toast("Couldn't save: " + error.message); return null; }
    const i = S.clients.findIndex((c) => c.id === id); if (i > -1) S.clients[i] = data;
    return data;
  }
  async function logVisit(c, date) {
    const d = date && date <= new Date().toISOString().slice(0, 10) ? date : new Date().toISOString().slice(0, 10);
    const visits = (c.visits || 0) + 1;
    const updated = await updateClient(c.id, { visits, last_visit: d, status: visits >= 3 ? "regular" : c.status === "new" || c.status === "lapsed" ? "booked" : c.status });
    if (updated) S.editing = S.editing && S.editing.id === c.id ? updated : S.editing;
  }

  $("#clientForm").addEventListener("submit", (e) => {
    if (e.submitter?.value === "cancel") return;
    e.preventDefault(); $("#fSave").click();
  });

  $("#fSave").addEventListener("click", async () => {
    const msg = $("#fMsg");
    const name = $("#fName").value.trim();
    if (name.length < 2) { msg.className = "form-msg is-error"; msg.textContent = "Add a name."; return $("#fName").focus(); }
    const phone = $("#fPhone").value.replace(/[^0-9+]/g, "").replace(/^\+44/, "0") || null;
    const optin = $("#fOptin").checked;
    const patch = {
      full_name: name, phone, email: $("#fEmail").value.trim().toLowerCase() || null,
      status: $("#fStatus").value, birthday_month: $("#fBday").value ? +$("#fBday").value : null,
      tags: $("#fTags").value.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 12),
      notes: $("#fNotes").value.trim() || null, marketing_opt_in: optin,
    };
    if (optin && !S.editing?.marketing_opt_in) patch.opt_in_at = new Date().toISOString();
    if (S.editing) {
      if (await updateClient(S.editing.id, patch)) { toast("Client saved"); $("#clientSheet").close(); renderAll(); }
    } else {
      const { data, error } = await sb.from("rubie_clients").insert({ ...patch, source: "walk_in" }).select().single();
      if (error) { msg.className = "form-msg is-error"; msg.textContent = error.message.includes("check") ? "Check the phone number and email." : error.message; return; }
      S.clients.unshift(data); toast("Client added"); $("#clientSheet").close(); renderAll();
    }
  });
  $("#fDelete").addEventListener("click", async () => {
    if (!S.editing || !confirm(`Delete ${S.editing.full_name} and their booking history? This can't be undone.`)) return;
    const { error } = await sb.from("rubie_clients").delete().eq("id", S.editing.id);
    if (error) return toast("Couldn't delete: " + error.message);
    $("#clientSheet").close(); toast("Client deleted"); load();
  });

  /* ---------- payments ---------- */
  async function paymentsMode() {
    try {
      const { data } = await sb.functions.invoke("rubie-pay", { body: { action: "status" } });
      S.payLive = !!data?.live;
    } catch { S.payLive = false; }
    $("#payMode").innerHTML = S.payLive
      ? `<span class="badge green">Live</span> Deposits and counter payments go straight to the salon's Stripe account.`
      : `<span class="badge amber">Preview mode</span> No Stripe account is connected yet, so deposits are simulated and nothing is charged. Once the salon's Stripe key is added, card payments switch on automatically.`;
  }
  function renderPayments() {
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const paidThisMonth = S.payments.filter((p) => p.status === "paid" && new Date(p.paid_at || p.created_at) >= monthStart);
    $("#mMonth").textContent = money(paidThisMonth.reduce((a, p) => a + p.amount_pence, 0));
    $("#mDeposits").textContent = money(paidThisMonth.filter((p) => p.kind === "deposit").reduce((a, p) => a + p.amount_pence, 0));
    $("#mPending").textContent = S.payments.filter((p) => p.status === "pending").length;
    const list = $("#payList");
    if (!S.payments.length) { list.innerHTML = `<div class="empty">No payments yet. Online deposits and counter payments appear here.</div>`; return; }
    const st = { paid: ["green", "Paid"], demo_paid: ["green", "Paid (demo)"], pending: ["amber", "Not finished"], expired: ["", "Expired"], refunded: ["red", "Refunded"] };
    list.innerHTML = S.payments.map((p) => `
      <article class="item">
        <div class="item-head">
          <span class="item-title">${money(p.amount_pence)} ${p.kind === "deposit" ? "deposit" : "at the counter"}</span>
          <span class="item-meta">${niceDate(p.paid_at || p.created_at)}</span>
        </div>
        <div class="badges">
          <span class="badge ${st[p.status]?.[0] || ""}">${st[p.status]?.[1] || esc(p.status)}</span>
          ${p.payer_name ? `<span class="badge">${esc(p.payer_name)}</span>` : ""}
          ${p.note ? `<span class="badge">${esc(p.note)}</span>` : ""}
          ${p.is_sample ? `<span class="badge sample">Sample</span>` : ""}
        </div>
      </article>`).join("");
  }
  $("#syncBtn").addEventListener("click", async (e) => {
    e.target.disabled = true;
    const { data, error } = await sb.functions.invoke("rubie-pay", { body: { action: "sync" } });
    e.target.disabled = false;
    if (error) return toast("Couldn't reach Stripe. Try again.");
    if (!data.live) return toast("Preview mode: no Stripe account connected yet");
    toast(data.paid ? `${data.paid} new payment${data.paid === 1 ? "" : "s"} found` : "No new payments");
    load();
  });
  (function qr() {
    const url = `${location.origin}/pay/`;
    $("#payPageLink").href = url;
    try {
      const q = window.qrcode(0, "M"); q.addData(url); q.make();
      $("#qrBox").innerHTML = q.createImgTag(6, 8, "QR code to pay Rubie Nails");
    } catch { $("#qrBox").textContent = url; }
  })();
  $("#printQr").addEventListener("click", () => window.print());

  /* ---------- offers ---------- */
  const TEMPLATES = {
    quiet: "Hi {name}, it's Rubie Nails. We've got spare chairs tomorrow, so if you fancy fresh nails or a spa pedicure, walk in or reply to book. Reply STOP to opt out.",
    birthday: "Happy birthday month, {name}! Book in at Rubie Nails this month for [your birthday offer]. Reply to book. Reply STOP to opt out.",
    miss: "Hi {name}, we've missed you at Rubie Nails! Fancy a fresh set? Reply to book or call 07455 353194. Reply STOP to opt out.",
    new: "Hi {name}, new designs just landed at Rubie Nails. Have a look on Instagram @rubie.nails_porthmadog and reply to book. Reply STOP to opt out.",
    blank: "",
  };
  $("#oText").value = TEMPLATES.quiet;
  $("#oTemplate").addEventListener("change", (e) => { $("#oText").value = TEMPLATES[e.target.value]; renderOffers(); });
  $("#oAudience").addEventListener("change", (e) => {
    const map = { birthday: "birthday", lapsed: "miss" };
    if (map[e.target.value]) { $("#oTemplate").value = map[e.target.value]; $("#oText").value = TEMPLATES[map[e.target.value]]; }
    renderOffers();
  });
  $("#oText").addEventListener("input", () => renderOffers());

  function audience() {
    const a = $("#oAudience").value;
    return S.clients.filter((c) => c.marketing_opt_in && c.status !== "archived").filter((c) =>
      a === "club" ? true :
      a === "birthday" ? c.birthday_month === thisMonth :
      a === "lapsed" ? (c.status === "lapsed" || (daysSince(c.last_visit) ?? 0) > 56) :
      a === "regular" ? (c.status === "regular" || c.visits >= 3) : true);
  }
  function renderOffers() {
    const people = audience();
    const text = $("#oText").value;
    const emails = people.map((c) => c.email).filter(Boolean);
    $("#oCount").textContent = `${people.length} ${people.length === 1 ? "person" : "people"}`;
    const generic = text.replace(/\{name\}/g, "there");
    $("#oEmail").href = `mailto:${encodeURIComponent(C.salon.email)}?bcc=${encodeURIComponent(emails.join(","))}&subject=${encodeURIComponent("A little something from Rubie Nails")}&body=${encodeURIComponent(generic)}`;
    $("#oEmail").toggleAttribute("aria-disabled", !emails.length);
    $("#oEmail").style.pointerEvents = emails.length ? "" : "none";
    $("#oEmail").style.opacity = emails.length ? "" : ".5";
    $("#oEmail").textContent = `Email ${emails.length} (BCC)`;
    $("#oList").innerHTML = people.length ? people.map((c) => {
      const msg = text.replace(/\{name\}/g, first(c.full_name));
      return `<div class="recipient ${S.sent.has(c.id) ? "sent" : ""}" data-id="${c.id}">
        <span><strong>${esc(c.full_name)}</strong><br><span class="muted small">${esc(c.phone || c.email || "")}</span></span>
        <span class="item-actions">
          ${c.phone ? `<a class="btn btn-quiet btn-sm" data-send target="_blank" rel="noopener" href="${esc(wa(c.phone, msg))}">WhatsApp</a><a class="btn btn-quiet btn-sm" data-send href="${esc(sms(c.phone, msg))}">Text</a>` : ""}
          ${!c.phone && c.email ? `<a class="btn btn-quiet btn-sm" data-send href="mailto:${esc(c.email)}?subject=${encodeURIComponent("A little something from Rubie Nails")}&body=${encodeURIComponent(msg)}">Email</a>` : ""}
        </span></div>`;
    }).join("") : `<div class="empty">Nobody in this group yet. Clients join when they tick "send me offers" on the website, or when you tick it on their record.</div>`;
  }
  $("#oList").addEventListener("click", (e) => {
    const a = e.target.closest("[data-send]"); if (!a) return;
    const row = a.closest(".recipient"); S.sent.add(row.dataset.id); row.classList.add("sent");
  });
  $("#oCopy").addEventListener("click", async () => {
    const emails = audience().map((c) => c.email).filter(Boolean);
    if (!emails.length) return toast("No email addresses in this group");
    await navigator.clipboard?.writeText(emails.join(", "));
    toast(`${emails.length} email address${emails.length === 1 ? "" : "es"} copied`);
  });

  /* ---------- settings ---------- */
  function renderSettings() {
    $("#svcRows").innerHTML = S.services.map((s) => `
      <tr data-slug="${esc(s.slug)}">
        <td>${esc(s.name)}</td>
        <td><input class="input" type="number" min="0" max="100" step="0.5" value="${(s.deposit_pence / 100).toFixed(s.deposit_pence % 100 ? 2 : 0)}" aria-label="Deposit for ${esc(s.name)}"></td>
        <td><input type="checkbox" ${s.active ? "checked" : ""} aria-label="Show ${esc(s.name)} in the booking form" style="width:20px;height:20px;accent-color:var(--magenta)"></td>
      </tr>`).join("");
    const samples = S.clients.filter((c) => c.is_sample).length + S.payments.filter((p) => p.is_sample).length;
    $("#clearSamples").hidden = !samples;
    $("#sampleNote").textContent = samples ? "Sample clients and payments are marked Sample so you can see how it works. Remove them before going live." : "";
  }
  $("#svcSave").addEventListener("click", async () => {
    const rows = $$("#svcRows tr");
    for (const tr of rows) {
      const slug = tr.dataset.slug;
      const pence = Math.max(0, Math.min(10000, Math.round(parseFloat(tr.querySelector("input[type=number]").value || "0") * 100)));
      const active = tr.querySelector("input[type=checkbox]").checked;
      const s = S.services.find((x) => x.slug === slug);
      if (s.deposit_pence !== pence || s.active !== active) {
        const { error } = await sb.from("rubie_services").update({ deposit_pence: pence, active }).eq("slug", slug);
        if (error) return toast("Couldn't save: " + error.message);
        s.deposit_pence = pence; s.active = active;
      }
    }
    toast("Deposits saved. The booking form uses them straight away.");
  });
  $("#exportCsv").addEventListener("click", () => {
    const cols = ["full_name", "phone", "email", "status", "marketing_opt_in", "birthday_month", "visits", "last_visit", "tags", "notes", "source", "created_at"];
    const cell = (v) => { const s = Array.isArray(v) ? v.join("; ") : v ?? ""; return /[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s); };
    const csv = [cols.join(","), ...S.clients.filter((c) => !c.is_sample).map((c) => cols.map((k) => cell(c[k])).join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `rubie-nails-clients-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  });
  $("#clearSamples").addEventListener("click", async () => {
    if (!confirm("Remove all sample clients, requests and payments?")) return;
    const a = await sb.from("rubie_payments").delete().eq("is_sample", true);
    const b = await sb.from("rubie_clients").delete().eq("is_sample", true);
    if (a.error || b.error) return toast("Couldn't remove samples");
    toast("Sample data removed"); load();
  });
  $("#pwForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#pwMsg"), pw = $("#pw1").value;
    if (pw.length < 10) { msg.className = "form-msg is-error"; msg.textContent = "Use at least 10 characters."; return; }
    const { error } = await sb.auth.updateUser({ password: pw });
    msg.className = error ? "form-msg is-error" : "form-msg";
    msg.textContent = error ? error.message : "Password updated.";
    if (!error) $("#pw1").value = "";
  });

  boot();
})();
