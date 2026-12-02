(() => {
  const C = window.RUBIE;
  const view = document.getElementById("view");
  const q = new URLSearchParams(location.search);
  const H = { apikey: C.supabaseKey, "Content-Type": "application/json" };
  const money = (p) => "£" + (p / 100).toFixed(p % 100 ? 2 : 0);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  if (C.preview) document.getElementById("previewBar").hidden = false;

  const call = async (body) => {
    const r = await fetch(`${C.supabaseUrl}/functions/v1/rubie-pay`, { method: "POST", headers: H, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok && !d.url) throw new Error(d.error || "Something went wrong. Call 07455 353194.");
    return d;
  };
  const niceDate = (iso) => iso ? new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : "To be confirmed";

  function done(title, text) {
    view.innerHTML = `<div class="form"><div class="ok-mark" aria-hidden="true">✓</div><h1 class="h2">${esc(title)}</h1><p class="lede">${text}</p><div><a class="btn btn-primary" href="/">Back to Rubie Nails</a></div></div>`;
  }
  function fail(msg) {
    view.innerHTML = `<div class="form"><h1 class="h2">Payment not started</h1><p class="lede">${esc(msg)}</p><div class="hero-actions"><a class="btn btn-primary" href="tel:07455353194">Call 07455 353194</a><a class="btn btn-ghost" href="/">Back to site</a></div></div>`;
  }

  async function verify(sessionId) {
    view.innerHTML = "<p>Checking your payment…</p>";
    try {
      const d = await call({ action: "verify", session_id: sessionId });
      if (d.status === "paid") {
        done("Payment received", d.kind === "deposit"
          ? `Thank you. Your ${money(d.amount)} deposit${d.ref ? ` for booking <span class="ref" style="background:var(--ice-soft)">${esc(d.ref)}</span>` : ""} is paid and comes off your bill on the day. We'll text you to confirm your time.`
          : `Thank you. We've received your payment of ${money(d.amount)}. You can show this screen at the counter.`);
      } else {
        fail("Your payment hasn't gone through yet. If you were charged, show this screen in the salon and we'll sort it out.");
      }
    } catch (e) { fail(e.message); }
  }

  async function deposit(requestId) {
    try {
      const d = await call({ action: "info", request_id: requestId });
      if (d.status !== "due") {
        const label = { paid: "already paid", demo_paid: "already paid (demo)", cash: "paid in the salon", waived: "not needed on this booking", refunded: "refunded", none: "not needed on this booking" }[d.status] || "sorted";
        done("Nothing to pay", `The deposit for booking <span class="ref" style="background:var(--ice-soft)">${esc(d.ref)}</span> is ${label}.`);
        return;
      }
      view.innerHTML = `
        <div class="form">
          <h1 class="h2">Pay your deposit</h1>
          ${q.get("cancelled") ? `<p class="form-msg is-error">Payment cancelled. Nothing was taken. You can try again below.</p>` : ""}
          <div class="pay-amount">${money(d.amount)}</div>
          <ul class="summary">
            <li><span>Treatment</span><strong>${esc(d.service)}</strong></li>
            <li><span>Preferred day</span><strong>${esc(niceDate(d.date))}${d.time ? `, ${esc(d.time.toLowerCase())}` : ""}</strong></li>
            <li><span>Reference</span><strong>${esc(d.ref)}</strong></li>
          </ul>
          <p class="pay-trust">${esc(C.depositPolicy)}</p>
          ${d.live ? "" : `<p class="demo-note">Preview mode: card payments switch on once the salon connects its Stripe account. This button simulates a paid deposit and no money is taken.</p>`}
          <div><button class="btn btn-primary" id="go">${d.live ? `Pay ${money(d.amount)} by card` : `Simulate ${money(d.amount)} deposit`}</button></div>
          <p class="form-msg" id="msg" role="status"></p>
        </div>`;
      document.getElementById("go").addEventListener("click", async (e) => {
        e.target.disabled = true;
        try {
          const r = await call({ action: "deposit", request_id: requestId, simulate: !d.live });
          if (r.url) { location.href = r.url; return; }
          if (r.paid) done("Deposit marked as paid", `Demo only, no money was taken. Booking <span class="ref" style="background:var(--ice-soft)">${esc(r.ref)}</span> now shows the deposit as paid in the salon dashboard.`);
        } catch (ex) {
          const m = document.getElementById("msg"); m.className = "form-msg is-error"; m.textContent = ex.message; e.target.disabled = false;
        }
      });
    } catch (e) { fail(e.message); }
  }

  async function counter() {
    let live = false;
    try { live = !!(await call({ action: "status" })).live; } catch {}
    view.innerHTML = `
      <form class="form" id="f" novalidate>
        <h1 class="h2">Pay Rubie Nails</h1>
        ${q.get("cancelled") ? `<p class="form-msg is-error">Payment cancelled. Nothing was taken.</p>` : ""}
        <p class="lede">Paying in the salon? Enter the amount your nail tech gives you and pay by card or phone.</p>
        <div class="field">
          <label for="amt">Amount</label>
          <div class="amount-field"><span>£</span><input class="input" id="amt" inputmode="decimal" autocomplete="off" placeholder="0.00" required></div>
        </div>
        <div class="row-2">
          <div class="field"><label for="nm">Your name <small>(optional)</small></label><input class="input" id="nm" maxlength="80" autocomplete="name"></div>
          <div class="field"><label for="nt">What for? <small>(optional)</small></label><input class="input" id="nt" maxlength="200" placeholder="e.g. BIAB infill"></div>
        </div>
        ${live ? "" : `<p class="demo-note">Preview mode: card payments switch on once the salon connects its Stripe account. No money can be taken yet.</p>`}
        <div><button class="btn btn-primary" id="go" type="submit">Continue to payment</button></div>
        <p class="form-msg" id="msg" role="status"></p>
      </form>`;
    const amt = document.getElementById("amt"), msg = document.getElementById("msg"), go = document.getElementById("go");
    amt.addEventListener("input", () => {
      const v = parseFloat(amt.value.replace(/[^0-9.]/g, ""));
      go.textContent = v > 0 ? `Pay £${v.toFixed(2)}` : "Continue to payment";
    });
    document.getElementById("f").addEventListener("submit", async (e) => {
      e.preventDefault();
      msg.className = "form-msg"; msg.textContent = "";
      const pence = Math.round(parseFloat(amt.value.replace(/[^0-9.]/g, "")) * 100);
      if (!(pence >= 100 && pence <= 30000)) { msg.className = "form-msg is-error"; msg.textContent = "Enter an amount between £1 and £300."; amt.focus(); return; }
      go.disabled = true;
      try {
        const r = await call({ action: "counter", amount_pence: pence, name: document.getElementById("nm").value, note: document.getElementById("nt").value });
        if (r.url) { location.href = r.url; return; }
        if (r.demo) { msg.textContent = `Preview mode: this would open a secure Stripe checkout for £${(pence / 100).toFixed(2)}.`; }
      } catch (ex) { msg.className = "form-msg is-error"; msg.textContent = ex.message; }
      go.disabled = false;
    });
  }

  const sid = q.get("session_id"), rid = q.get("r");
  if (sid) verify(sid); else if (rid) deposit(rid); else counter();
})();
