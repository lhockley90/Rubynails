(() => {
  const C = window.RUBIE;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const API = C.supabaseUrl;
  const H = { apikey: C.supabaseKey, "Content-Type": "application/json" };
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const money = (p) => "£" + (p / 100).toFixed(p % 100 ? 2 : 0);

  /* Preview bar */
  if (C.preview) $("#previewBar").hidden = false;

  /* Links */
  $("#fbLink").href = C.salon.facebook;
  $("#mapsLink").href = C.salon.maps;
  $("#depositPolicy").textContent = C.depositPolicy;

  /* Mobile menu */
  const toggle = $(".menu-toggle"), links = $("#navLinks");
  toggle.addEventListener("click", () => {
    const open = links.classList.toggle("open");
    toggle.setAttribute("aria-expanded", open);
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  });
  $$("a", links).forEach((a) => a.addEventListener("click", () => { links.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); }));

  /* UK time helpers */
  function ukNow() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
    return { day, mins: (+parts.hour % 24) * 60 + +parts.minute, iso: `${parts.year}-${parts.month}-${parts.day}` };
  }
  const toMins = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  const fmt = (t) => { const [h, m] = t.split(":").map(Number); const hh = h % 12 || 12; return m ? `${hh}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"}` : `${hh}${h < 12 ? "am" : "pm"}`; };

  /* Open / closed status */
  (function status() {
    const now = ukNow();
    const today = C.hours[now.day];
    const el = $("#status"), txt = $("#statusText");
    if (today && now.mins >= toMins(today[0]) && now.mins < toMins(today[1])) {
      el.classList.add("is-open");
      txt.textContent = `Open now, until ${fmt(today[1])} today`;
      return;
    }
    if (today && now.mins < toMins(today[0])) { txt.textContent = `Closed now, opens ${fmt(today[0])} today`; return; }
    for (let i = 1; i <= 7; i++) {
      const d = (now.day + i) % 7, h = C.hours[d];
      if (h) { txt.textContent = `Closed now, opens ${fmt(h[0])} ${i === 1 ? "tomorrow" : DAYS[d]}`; return; }
    }
  })();

  /* Hours table */
  (function hours() {
    const now = ukNow();
    const order = [1, 2, 3, 4, 5, 6, 0];
    $("#hoursTable").innerHTML = "<tbody>" + order.map((d) => {
      const h = C.hours[d];
      return `<tr class="${d === now.day ? "today" : ""}"><th scope="row">${DAYS[d]}${d === now.day ? " (today)" : ""}</th><td>${h ? `${fmt(h[0])} to ${fmt(h[1])}` : "Closed"}</td></tr>`;
    }).join("") + "</tbody>";
  })();

  /* Gloss follows the pointer across the swatch rack */
  const rack = $("#rack");
  if (rack && matchMedia("(hover: hover)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    rack.addEventListener("pointermove", (e) => {
      const r = rack.getBoundingClientRect();
      rack.style.setProperty("--gx", `${((e.clientX - r.left) / r.width) * 100}%`);
      rack.style.setProperty("--gy", `${((e.clientY - r.top) / r.height) * 100}%`);
    });
    rack.addEventListener("pointerleave", () => { rack.style.setProperty("--gx", "30%"); rack.style.setProperty("--gy", "22%"); });
  }

  /* Birthday month selects */
  $$("#bBday, #cBday").forEach((s) => {
    s.innerHTML = `<option value="">Choose a month</option>` + MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join("");
  });
  $("#bOptin").addEventListener("change", (e) => { $("#bBdayWrap").hidden = !e.target.checked; });

  /* Date limits */
  const today = ukNow().iso;
  const max = new Date(Date.now() + 120 * 864e5).toISOString().slice(0, 10);
  $("#bDate").min = today; $("#bDate").max = max;

  /* Services (deposits come from the salon dashboard) */
  const FALLBACK = [
    ["acrylic-full-set", "Acrylic full set"], ["acrylic-infill", "Acrylic infill"], ["biab", "BIAB gel"],
    ["shellac-hands", "Shellac, hands"], ["shellac-toes", "Shellac, toes"], ["nail-art", "Nail art and design"],
    ["manicure", "Manicure"], ["pedicure", "Pedicure"], ["full-spa-pedicure", "Full spa pedicure"], ["not-sure", "Not sure yet, help me choose"],
  ].map(([slug, name]) => ({ slug, name, deposit_pence: null }));
  let services = FALLBACK;
  let pendingService = null;

  function renderChips() {
    $("#serviceChips").innerHTML = services.map((s) => `
      <label class="chip">
        <input type="radio" name="service" value="${s.slug}" required>
        <span>${escapeHtml(s.name)}<small>${s.deposit_pence == null ? "" : s.deposit_pence > 0 ? `${money(s.deposit_pence)} deposit` : "No deposit"}</small></span>
      </label>`).join("");
    if (pendingService) selectService(pendingService);
  }
  function selectService(slug) {
    const input = $(`#serviceChips input[value="${slug}"]`);
    if (input) { input.checked = true; pendingService = null; } else { pendingService = slug; }
  }
  renderChips();
  fetch(`${API}/rest/v1/rubie_services?select=slug,name,deposit_pence&active=eq.true&order=sort`, { headers: H })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((rows) => { if (rows.length) { const keep = $("#serviceChips input:checked")?.value; services = rows; renderChips(); if (keep) selectService(keep); } })
    .catch(() => {});

  $$("[data-service]").forEach((a) => a.addEventListener("click", () => selectService(a.dataset.service)));

  /* Payment mode (live Stripe or preview demo) */
  let payLive = null;
  const payStatus = () => payLive !== null ? Promise.resolve(payLive) :
    fetch(`${API}/functions/v1/rubie-pay`, { method: "POST", headers: H, body: JSON.stringify({ action: "status" }) })
      .then((r) => r.json()).then((d) => (payLive = !!d.live)).catch(() => (payLive = false));

  async function rpc(params) {
    const res = await fetch(`${API}/rest/v1/rpc/rubie_capture`, { method: "POST", headers: H, body: JSON.stringify(params) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "That didn't send. Check your details or call 07455 353194.");
    return data;
  }

  /* Booking form */
  const bForm = $("#bookingForm"), bOut = $("#bMsgOut");
  let last = null;

  bForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    bOut.className = "form-msg"; bOut.textContent = "";
    const f = new FormData(bForm);
    const service = f.get("service");
    const err = (m, el) => { bOut.className = "form-msg is-error"; bOut.textContent = m; el?.focus(); };
    if (!service) return err("Choose a treatment first.", $("#serviceChips input"));
    if (!f.get("date")) return err("Pick a preferred day.", $("#bDate"));
    if (String(f.get("name")).trim().length < 2) return err("Add your name.", $("#bName"));
    if (String(f.get("phone")).replace(/\D/g, "").length < 10) return err("Add a mobile number so we can confirm your time.", $("#bPhone"));

    const btn = $("#bSubmit"); btn.disabled = true; btn.textContent = "Sending…";
    try {
      const data = await rpc({
        p_kind: "booking", p_name: f.get("name"), p_phone: f.get("phone"), p_email: f.get("email") || null,
        p_service: service, p_date: f.get("date"), p_time: f.get("time"), p_message: f.get("message") || null,
        p_opt_in: !!f.get("optin"), p_birthday_month: f.get("birthday") ? +f.get("birthday") : null, p_hp: f.get("company") || null,
      });
      const svc = services.find((s) => s.slug === service)?.name || "your treatment";
      last = { ...data, service: svc, date: f.get("date"), time: f.get("time"), name: String(f.get("name")).trim() };
      showResult();
    } catch (ex) {
      err(ex.message);
    } finally {
      btn.disabled = false; btn.textContent = "Send booking request";
    }
  });

  function niceDate(iso) {
    return new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  }

  async function showResult() {
    bForm.hidden = true;
    const res = $("#bookingResult"); res.hidden = false;
    $("#rText").innerHTML = `Thanks ${escapeHtml(last.name.split(" ")[0])}. We've got your request for <strong>${escapeHtml(last.service)}</strong> on ${niceDate(last.date)} (${escapeHtml(last.time.toLowerCase())}). Your reference is <span class="ref">${last.ref || "sent"}</span>. We'll text you to confirm a time.`;
    const wa = `Hi Rubie Nails, I've just sent a booking request${last.ref ? ` (ref ${last.ref})` : ""} for ${last.service} on ${niceDate(last.date)}, ${last.time.toLowerCase()}. Name: ${last.name}.`;
    $("#rWhatsApp").href = `https://wa.me/${C.salon.phoneIntl}?text=${encodeURIComponent(wa)}`;

    const dep = $("#rDeposit");
    dep.hidden = !(last.deposit_pence > 0 && last.request_id);
    if (!dep.hidden) {
      $("#rAmount").textContent = money(last.deposit_pence);
      const live = await payStatus();
      $("#rDemo").hidden = live;
      $("#rPay").textContent = live ? `Pay ${money(last.deposit_pence)} deposit` : `Simulate ${money(last.deposit_pence)} deposit`;
    }
    res.focus({ preventScroll: true });
    res.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  $("#rPay").addEventListener("click", async () => {
    const btn = $("#rPay"), out = $("#rPayMsg");
    btn.disabled = true; out.className = "form-msg"; out.textContent = "";
    try {
      const live = await payStatus();
      const r = await fetch(`${API}/functions/v1/rubie-pay`, { method: "POST", headers: H, body: JSON.stringify({ action: "deposit", request_id: last.request_id, simulate: !live }) });
      const d = await r.json();
      if (d.url) { location.href = d.url; return; }
      if (d.paid) { out.textContent = `Deposit marked as paid (demo). It now shows in the salon dashboard.`; btn.hidden = true; return; }
      throw new Error(d.error || "The deposit couldn't start. Call 07455 353194.");
    } catch (ex) {
      out.className = "form-msg is-error"; out.textContent = ex.message; btn.disabled = false;
    }
  });

  $("#rAgain").addEventListener("click", () => {
    bForm.reset(); $("#bBdayWrap").hidden = true; $("#rPay").hidden = false; $("#rPay").disabled = false; $("#rPayMsg").textContent = "";
    $("#bookingResult").hidden = true; bForm.hidden = false; $("#serviceChips input")?.focus();
  });

  /* Club form */
  const cForm = $("#clubForm"), cOut = $("#cMsgOut");
  cForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    cOut.className = "form-msg"; cOut.textContent = "";
    const f = new FormData(cForm);
    const err = (m, el) => { cOut.className = "form-msg is-error"; cOut.textContent = m; el?.focus(); };
    if (String(f.get("name")).trim().length < 2) return err("Add your name.", $("#cName"));
    if (!f.get("phone") && !f.get("email")) return err("Add a mobile number or an email address.", $("#cPhone"));
    if (!f.get("consent")) return err("Tick the box so we're allowed to send you offers.", $("#cConsent"));
    const btn = $("#cSubmit"); btn.disabled = true; btn.textContent = "Joining…";
    try {
      await rpc({
        p_kind: "club", p_name: f.get("name"), p_phone: f.get("phone") || null, p_email: f.get("email") || null,
        p_opt_in: true, p_birthday_month: f.get("birthday") ? +f.get("birthday") : null, p_hp: f.get("company") || null,
      });
      cForm.reset();
      cOut.textContent = "You're in. Look out for your first message from us.";
    } catch (ex) { err(ex.message); }
    finally { btn.disabled = false; btn.textContent = "Join the club"; }
  });

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
})();
