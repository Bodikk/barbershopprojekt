/* Uživatelské rozhraní prototypu. Veškerá pravidla procesu jsou v core.js. */
(function () {
  "use strict";
  const C = window.Core;
  const KEY = "barbershop-proto-v1";
  const $view = document.getElementById("view");

  let state = load();
  const ui = {
    tab: "zakaznik",
    custForm: null, custResult: null,
    barberForm: null, barberResult: null,
    manageToken: null, manageResult: null,
    offerId: null,
    day: null, month: null,
    seenMsgs: state.messages.length,
  };

  // ------------------------------------------------------------------ persistence
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.version === 1 && Array.isArray(s.bookings)) return s;
    } catch (e) { /* localStorage nedostupné nebo poškozené */ }
    return C.createSeedState();
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------ helpers
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const badge = (stav) => `<span class="badge b-${esc(stav)}">${esc(C.STATE_LABELS[stav] || stav)}</span>`;
  const svc = (id) => C.service(state, id);
  const brb = (id) => C.barber(state, id);
  const cust = (id) => C.customer(state, id) || {};
  const pct = (v) => (v == null ? "–" : `${v.toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} %`);
  const num = (v, d = 1) => (v == null ? "–" : v.toLocaleString("cs-CZ", { maximumFractionDigits: d }));
  let toastTimer = null;
  function toast(text, isErr) {
    const el = document.getElementById("toast");
    el.innerHTML = `<div class="${isErr ? "err" : ""}">${esc(text)}</div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.innerHTML = ""), isErr ? 6000 : 4500);
  }
  function run(fn) {
    try {
      const msg = fn();
      save();
      if (msg) toast(msg);
    } catch (e) {
      toast(e.userMessage || e.message, true);
      if (!e.userMessage) console.error(e);
    }
    render();
  }
  function zalohaText(b) {
    if (!b.zalohaKc) return "bez zálohy";
    const st = { CEKA: "čeká na úhradu", ZAPLACENA: "zaplacena", VRACENA: "vrácena", PROPADLA: "propadla", NEVYZADOVANA: "" }[b.zalohaStav] || b.zalohaStav;
    return `záloha ${C.fmtKc(b.zalohaKc)} – ${st}`;
  }
  function timeOptions(dayKey, selected) {
    const slots = C.slotsForDay(state, C.parseDayKey(dayKey));
    if (!slots.length) return `<option value="">zavřeno</option>`;
    return slots.map((t) => `<option value="${t}" ${t === selected ? "selected" : ""}>${C.fmtTime(t)}</option>`).join("");
  }
  function defaultTime(dayKey, hour) {
    const slots = C.slotsForDay(state, C.parseDayKey(dayKey));
    const want = C.parseDayKey(dayKey) + hour * C.HOUR;
    return slots.find((t) => t >= want) || slots[0];
  }

  // ------------------------------------------------------------------ booking form (FR-01, FR-02)
  function bookingForm(id, f, withChannel) {
    const day = f.datum;
    return `
    <form id="${id}" data-form="${id}">
      <div class="row">
        <div><label for="${id}-sl">Služba</label>
          <select id="${id}-sl" name="sluzbaId">${state.services.map((s) => `<option value="${s.id}" ${s.id === f.sluzbaId ? "selected" : ""}>${esc(s.nazev)} · ${s.delkaMin} min · ${C.fmtKc(s.cenaKc)}</option>`).join("")}</select></div>
        <div><label for="${id}-br">Barber</label>
          <select id="${id}-br" name="barberId"><option value="">Kdokoliv</option>${state.barbers.map((b) => `<option value="${b.id}" ${b.id === f.barberId ? "selected" : ""}>${esc(b.jmeno)}</option>`).join("")}</select></div>
      </div>
      <div class="row">
        <div><label for="${id}-d">Datum</label><input id="${id}-d" type="date" name="datum" value="${esc(day)}" data-role="date" data-target="${id}-t" required></div>
        <div><label for="${id}-t">Čas</label><select id="${id}-t" name="zacatek">${timeOptions(day, f.zacatek)}</select></div>
        ${withChannel ? `<div><label for="${id}-k">Kanál</label><select id="${id}-k" name="kanal"><option value="TELEFON" ${f.kanal === "TELEFON" ? "selected" : ""}>telefon</option><option value="OSOBNE" ${f.kanal === "OSOBNE" ? "selected" : ""}>osobně</option></select></div>` : ""}
      </div>
      <div class="field"><label for="${id}-j">Jméno a příjmení</label><input id="${id}-j" name="jmeno" value="${esc(f.jmeno)}" autocomplete="name"></div>
      <div class="row">
        <div><label for="${id}-e">E-mail</label><input id="${id}-e" type="email" name="email" value="${esc(f.email)}" autocomplete="email"></div>
        <div><label for="${id}-p">Telefon</label><input id="${id}-p" type="tel" name="telefon" value="${esc(f.telefon)}" autocomplete="tel"></div>
      </div>
      <label class="check"><input type="checkbox" name="souhlasZpravy" ${f.souhlasZpravy ? "checked" : ""}> ${withChannel ? "Zákazník souhlasí" : "Souhlasím"} se zasíláním potvrzení a připomínek (e-mail / SMS).</label>
      <div class="actions"><button class="primary" type="submit">${withChannel ? "Zapsat rezervaci" : "Odeslat rezervaci"}</button></div>
    </form>`;
  }
  function readBookingForm(form) {
    const fd = new FormData(form);
    return {
      sluzbaId: fd.get("sluzbaId"),
      barberId: fd.get("barberId") || null,
      datum: fd.get("datum"),
      zacatek: fd.get("zacatek") ? Number(fd.get("zacatek")) : NaN,
      kanal: fd.get("kanal") || "ONLINE",
      jmeno: fd.get("jmeno") || "",
      email: fd.get("email") || "",
      telefon: fd.get("telefon") || "",
      souhlasZpravy: fd.get("souhlasZpravy") === "on",
    };
  }
  function submitBooking(f) {
    return C.requestBooking(state, { zakaznik: { jmeno: f.jmeno, email: f.email, telefon: f.telefon, souhlasZpravy: f.souhlasZpravy }, sluzbaId: f.sluzbaId, barberId: f.barberId, zacatek: f.zacatek, kanal: f.kanal });
  }
  function storeResult(r) {
    return { result: r.result, bookingId: r.booking && r.booking.id, offerId: r.offer && r.offer.id, message: r.message, podminky: r.podminky, stornoVysledek: r.stornoVysledek, oslovenych: r.oslovenych };
  }

  // ------------------------------------------------------------------ result panels
  function offerPanel(o, context) {
    const valid = o.stav === "AKTIVNI" && state.now < o.platnostDo;
    const s = svc(o.sluzbaId);
    return `<div class="result ${valid ? "info" : "bad"}">
      <h3>${o.zmenaRezervaceId ? "Nový termín je obsazený" : "Požadovaný termín je obsazený"} – nabídka ${esc(o.id)}</h3>
      <p>Požadováno: ${esc(s.nazev)}, ${C.fmtDateTime(o.pozadovanyZacatek)}. ${valid ? `Vyberte jeden z nejbližších volných termínů. Nabídka platí do <b>${C.fmtDateTime(o.platnostDo)}</b>.` : `Nabídka je ve stavu <b>${o.stav === "PRIJATA" ? "přijata" : "vypršela – rezervace nevznikla"}</b>.`}</p>
      <div class="offer-list">${o.terminy.map((t, i) => `<button type="button" ${valid ? "" : "disabled"} data-action="accept-offer" data-offer="${o.id}" data-idx="${i}" data-ctx="${context}"><span><b>${C.fmtDateTime(t.zacatek)}</b></span><span>barber ${esc(brb(t.barberId).jmeno)}</span></button>`).join("")}</div>
      ${valid && !o.zmenaRezervaceId && context === "zakaznik" ? `<div class="actions"><button type="button" data-action="join-waitlist" data-offer="${o.id}">Zapsat se na čekací listinu pro ${C.fmtDate(o.pozadovanyZacatek)}</button></div>` : ""}
      <div class="trace">UC-03 · Task_Nabidka (S-02) · Recv_Vyber · časovač ${state.rules.platnostNabidkyH} h</div>
    </div>`;
  }
  function bookingSummary(b) {
    const s = svc(b.sluzbaId);
    return `<p><b>${esc(b.kod)}</b> · ${esc(s.nazev)} · ${C.fmtDateTime(b.zacatek)}–${C.fmtTime(b.konec)} · barber ${esc(brb(b.barberId).jmeno)} · ${C.fmtKc(b.cenaKc)}</p>`;
  }
  function resultPanel(r, context) {
    if (!r) return "";
    if (r.result === "OFFER") {
      const o = C.offer(state, r.offerId);
      return o ? offerPanel(o, context) : "";
    }
    if (r.result === "REJECTED") return `<div class="result bad"><h3>Rezervaci nelze vytvořit</h3><p>${esc(r.message)}</p><div class="trace">S-01 Ověřit dostupnost (AK-02)</div></div>`;
    if (r.result === "NONE") return `<div class="result bad"><h3>Žádný volný termín</h3><p>V okolí ±7 dní není volno. Zkuste jiný den.</p></div>`;
    const b = C.booking(state, r.bookingId);
    if (!b) return "";
    if (r.result === "CANCELLED") {
      return `<div class="result warn"><h3>Rezervace zrušena</h3>${bookingSummary(b)}<p>${esc(C.STORNO_LABELS[r.stornoVysledek])}. Potvrzení zrušení bylo odesláno.${r.oslovenych ? ` Uvolněný termín byl nabídnut ${r.oslovenych} zájemcům z čekací listiny.` : ""}</p><div class="trace">UC-05 · Task_Storno (DMN) · Task_PotvrditZruseni ∥ Task_Cekaci</div></div>`;
    }
    const kind = b.stav === "CEKA_NA_ZALOHU" ? "warn" : b.stav === "POTVRZENA" ? "ok" : "info";
    const title = r.result === "CHANGED" ? "Termín změněn" : b.stav === "CEKA_NA_ZALOHU" ? "Termín držíme – zaplaťte zálohu" : "Rezervace potvrzena";
    const cond = r.podminky && r.podminky.pravidlo ? `<p class="hint">Pravidla DMN „Podmínky rezervace“: pravidlo ${r.podminky.pravidlo} (${esc(r.podminky.popis)}) → ${r.podminky.zalohaKc ? C.fmtKc(r.podminky.zalohaKc) : "bez zálohy"}.</p>` : "";
    return `<div class="result ${kind}"><h3>${title}</h3>${bookingSummary(b)}<p>Stav: ${badge(b.stav)} · ${esc(zalohaText(b))}${b.stav === "CEKA_NA_ZALOHU" ? ` · lhůta do <b>${C.fmtDateTime(b.lhutaZalohy)}</b>` : ""}</p>${cond}
      <div class="actions">
        ${b.stav === "CEKA_NA_ZALOHU" ? `<button class="accent" type="button" data-action="pay" data-id="${b.id}">Zaplatit zálohu ${C.fmtKc(b.zalohaKc)} (simulace)</button>` : ""}
        ${context === "zakaznik" ? `<button type="button" data-action="manage" data-token="${b.token}">Spravovat rezervaci</button>` : ""}
      </div>
      <div class="trace">${r.result === "CHANGED" ? "UC-05 · Task_Uvolnit (S-10)" : "S-01 → S-03 (DMN) → " + (b.zalohaKc && b.zalohaStav !== "NEVYZADOVANA" ? "S-04 Vyžádat zálohu → " : "") + "S-07 → S-08 Potvrzení"}</div></div>`;
  }

  // ------------------------------------------------------------------ customer view
  function manageView(b) {
    const s = svc(b.sluzbaId);
    const c = cust(b.zakaznikId);
    const hours = (b.zacatek - state.now) / C.HOUR;
    const preview = C.evaluateStorno(state.rules, hours, b.zalohaStav === "ZAPLACENA");
    const changeDay = C.dayKey(b.zacatek);
    let html = `<div class="card"><h2>Správa rezervace ${esc(b.kod)}</h2>
      <p>${esc(c.jmeno)} · ${esc(s.nazev)} · <b>${C.fmtDateTime(b.zacatek)}</b> · barber ${esc(brb(b.barberId).jmeno)}</p>
      <p>Stav: ${badge(b.stav)} · ${esc(zalohaText(b))} · kanál ${esc(C.CHANNEL_LABELS[b.kanal])}${b.stornoVysledek ? ` · ${esc(C.STORNO_LABELS[b.stornoVysledek])}` : ""}</p>`;
    if (b.stav === "ZMENENA" && b.nahrazenaId) {
      const nb = C.booking(state, b.nahrazenaId);
      if (nb) html += `<div class="actions"><button type="button" data-action="manage" data-token="${nb.token}">Otevřít novou rezervaci ${esc(nb.kod)}</button></div>`;
    }
    if (b.stav === "CEKA_NA_ZALOHU") {
      html += `<div class="actions"><button class="accent" type="button" data-action="pay" data-id="${b.id}">Zaplatit zálohu ${C.fmtKc(b.zalohaKc)} (simulace)</button><button class="danger" type="button" data-action="cancel" data-token="${b.token}">Zrušit rezervaci</button></div>`;
    }
    if (b.stav === "POTVRZENA") {
      html += `
      <h3 style="margin-top:14px">Změnit termín</h3>
      <form data-form="change" data-token="${b.token}">
        <div class="row">
          <div><label for="ch-d">Nové datum</label><input id="ch-d" type="date" name="datum" value="${changeDay}" data-role="date" data-target="ch-t"></div>
          <div><label for="ch-t">Čas</label><select id="ch-t" name="zacatek">${timeOptions(changeDay, b.zacatek)}</select></div>
          <div><label for="ch-b">Barber</label><select id="ch-b" name="barberId"><option value="">Kdokoliv</option>${state.barbers.map((x) => `<option value="${x.id}" ${x.id === b.barberId ? "selected" : ""}>${esc(x.jmeno)}</option>`).join("")}</select></div>
        </div>
        <div class="actions"><button class="primary" type="submit">Změnit termín</button></div>
      </form>
      <h3 style="margin-top:14px">Zrušit rezervaci</h3>
      <p class="hint">Zrušíte-li teď (${num(Math.max(0, hours))} h před začátkem): <b>${esc(C.STORNO_LABELS[preview])}</b>. Storno lhůta je ${state.rules.stornoLhutaH} h.</p>
      <div class="actions"><button class="danger" type="button" data-action="cancel" data-token="${b.token}">Zrušit rezervaci</button><button type="button" data-action="ics" data-id="${b.id}">Přidat do kalendáře (.ics)</button></div>`;
    }
    html += `<div class="trace" style="margin-top:10px">UC-05 · Catch_Zmena / Catch_Zruseni · FR-13 až FR-16</div></div>`;
    return html;
  }
  function viewCustomer() {
    const f = ui.custForm || { sluzbaId: "S1", barberId: null, datum: C.dayKey(state.now + C.DAY), kanal: "ONLINE", jmeno: "", email: "", telefon: "", souhlasZpravy: false };
    if (!f.zacatek) f.zacatek = defaultTime(f.datum, 14);
    const left = `<div class="card"><h2>Online rezervace</h2><p class="hint">Krok 1 ze 2: vyberte službu a termín, vyplňte kontakt. Systém termín automaticky ověří.</p>
      ${bookingForm("cust-form", f, false)}
      ${resultPanel(ui.custResult, "zakaznik")}
      <div class="trace" style="margin-top:8px">UC-01 · Start_Online · FR-01, FR-03, FR-06, FR-09, FR-10</div></div>`;
    let right = "";
    if (ui.offerId && C.offer(state, ui.offerId)) right += `<div class="card"><h2>Nabídka termínů</h2>${offerPanel(C.offer(state, ui.offerId), "zakaznik")}</div>`;
    const mb = ui.manageToken && C.bookingByToken(state, ui.manageToken);
    if (mb) right += manageView(mb) + resultPanel(ui.manageResult, "zakaznik");
    right += `<div class="card"><h2>Moje rezervace</h2><p class="hint">V ostrém provozu se správa otevírá odkazem z e-mailu nebo SMS (záložka Systém → zprávy). Zde ji lze najít i podle kódu a kontaktu.</p>
      <form data-form="lookup"><div class="row"><div><label for="lk-k">Kód rezervace</label><input id="lk-k" name="kod" placeholder="R-0001"></div><div><label for="lk-c">E-mail nebo telefon</label><input id="lk-c" name="kontakt"></div></div>
      <div class="actions"><button type="submit">Najít rezervaci</button></div></form></div>`;
    return `<div class="grid-2"><div>${left}</div><div>${right}</div></div>`;
  }

  // ------------------------------------------------------------------ barber view
  function slotCard(b) {
    const c = cust(b.zakaznikId);
    const s = svc(b.sluzbaId);
    let act = "";
    if (b.stav === "POTVRZENA") {
      act = C.canMarkArrival(state, b)
        ? `<div class="actions"><button class="primary" type="button" data-action="arrive" data-id="${b.id}">Označit příchod</button><span class="trace">UC-06 · Task_Prichod</span></div>`
        : `<p class="hint">Příchod lze označit od ${C.fmtTime(b.zacatek - 30 * C.MIN)} do ${C.fmtTime(b.zacatek + state.rules.toleranceMin * C.MIN)}, pak systém sám označí nedostavení se.</p>`;
    } else if (b.stav === "PRITOMEN") {
      const due = C.amountDue(b);
      act = `<form data-form="pay-visit" data-id="${b.id}"><span>Doplatek <b>${C.fmtKc(due)}</b>${b.zalohaStav === "ZAPLACENA" ? ` (cena ${C.fmtKc(b.cenaKc)} − záloha ${C.fmtKc(b.zalohaKc)})` : ""}</span>
        <select name="zpusob" aria-label="Způsob platby"><option value="KARTA">kartou</option><option value="HOTOVE">hotově</option></select>
        <button class="primary" type="submit">Přijmout platbu</button><span class="trace">UC-07 · Task_Platba</span></form>`;
    } else if (b.stav === "ZAPLACENA") {
      act = `<form data-form="close-visit" data-id="${b.id}"><input name="poznamka" placeholder="Poznámka ke službě (nepovinné)" aria-label="Poznámka">
        <button class="primary" type="submit">Uzavřít návštěvu</button><span class="trace">UC-07 · Task_Uzavrit</span></form>`;
    }
    return `<div class="slot s-${b.stav}">
      <div class="slot-head"><span class="slot-time">${C.fmtTime(b.zacatek)}–${C.fmtTime(b.konec)}</span>${badge(b.stav)}</div>
      <div><b>${esc(c.jmeno)}</b> · ${esc(s.nazev)}</div>
      <div class="slot-meta">${esc(b.kod)} · ${esc(C.CHANNEL_LABELS[b.kanal])} · ${esc(c.telefon || c.email || "")} · ${esc(zalohaText(b))}${b.poznamka ? ` · „${esc(b.poznamka)}“` : ""}</div>
      ${act}</div>`;
  }
  function viewBarber() {
    const day = ui.day || C.dayKey(state.now);
    const dayMs = C.parseDayKey(day);
    const list = C.dayBookings(state, dayMs);
    const f = ui.barberForm || { sluzbaId: "S1", barberId: null, datum: C.dayKey(state.now), kanal: "TELEFON", jmeno: "", email: "", telefon: "", souhlasZpravy: false };
    if (!f.zacatek) f.zacatek = defaultTime(f.datum, 11);
    const cols = state.barbers.map((br) => {
      const mine = list.filter((b) => b.barberId === br.id);
      return `<div><h3>${esc(br.jmeno)} <span class="hint">(${mine.filter((b) => C.BLOCKING.includes(b.stav)).length} rezervací)</span></h3>${mine.length ? mine.map(slotCard).join("") : `<p class="hint">Žádné rezervace.</p>`}</div>`;
    }).join("");
    return `<div class="grid-2" style="grid-template-columns:minmax(320px,2fr) minmax(300px,1fr)">
      <div class="card"><h2>Denní rozvrh</h2>
        <div class="daynav"><button type="button" data-action="day" data-delta="-1" aria-label="Předchozí den">◀</button>
          <input type="date" value="${day}" data-role="barber-day" aria-label="Den"><button type="button" data-action="day" data-delta="1" aria-label="Další den">▶</button>
          <button type="button" data-action="day-today">Dnes</button><span class="hint">${C.fmtDate(dayMs)}</span></div>
        <div class="schedule">${cols}</div>
        <div class="trace">FR-17 · UC-06 · UC-07</div></div>
      <div class="card"><h2>Nová rezervace (telefon / osobně)</h2><p class="hint">Zapisujte rovnou sem – žádný sešit (FR-02).</p>
        ${bookingForm("barber-form", f, true)}
        ${resultPanel(ui.barberResult, "barber")}
        <div class="trace" style="margin-top:8px">UC-02 · Task_Zadat (User Task)</div></div>
    </div>`;
  }

  // ------------------------------------------------------------------ operator view
  function monthsWithData() {
    const set = new Set(state.bookings.map((b) => { const d = new Date(b.zacatek); return `${d.getFullYear()}-${d.getMonth() + 1}`; }));
    return [...set].map((k) => k.split("-").map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  }
  const MONTHS = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
  function viewOperator() {
    const months = monthsWithData();
    const nowD = new Date(state.now);
    const sel = ui.month || [nowD.getFullYear(), nowD.getMonth() + 1 === 12 ? 11 : nowD.getMonth() + 1];
    const m = C.metrics(state, sel[0], sel[1]);
    const per100 = m.celkem ? (100 * m.prazdneSloty) / m.celkem : null;
    const rows = [
      ["Podíl nedostavení se", pct(m.podilNedostaveni), "8 %", "≤ 5 %", m.podilNedostaveni != null && m.podilNedostaveni <= 5],
      ["Podíl pozdních zrušení", pct(m.podilPozdnichZruseni), "4 %", "≤ 2,5 %", m.podilPozdnichZruseni != null && m.podilPozdnichZruseni <= 2.5],
      ["Prázdné sloty na 100 rezervací", `${num(per100)} (${m.prazdneSloty} slotů)`, "11,2", "≤ 6", per100 != null && per100 <= 6],
      ["Podíl online rezervací", pct(m.podilOnline), "60 %", "≥ 75 %", m.podilOnline != null && m.podilOnline >= 75],
      ["Doba do potvrzení", m.dobaPotvrzeniMin == null ? "–" : `${num(m.dobaPotvrzeniMin)} min`, "≈ 120 min", "≤ 5 min", m.dobaPotvrzeniMin != null && m.dobaPotvrzeniMin <= 5],
      ["Odpověď po změně a zrušení", pct(m.odpovedPoZmene), "≈ 0 %", "100 %", m.odpovedPoZmene != null && m.odpovedPoZmene >= 100],
    ];
    const R = state.rules;
    const ruleField = (k, label, unit) => `<div><label for="r-${k}">${label} (${unit})</label><input id="r-${k}" name="${k}" type="number" min="0" step="1" value="${R[k]}"></div>`;
    const custRows = state.customers.map((c) => {
      const h = C.customerHistory(state, c.id);
      const d = C.evaluateConditions(R, h.nedostaveni12m, 3);
      return `<tr><td>${esc(c.jmeno)}</td><td>${esc(c.email || c.telefon)}</td><td class="num">${h.nedostaveni12m}</td><td class="num">${h.pozdniZruseni}</td><td class="num">${d.zalohaKc ? C.fmtKc(d.zalohaKc) : "–"}</td></tr>`;
    }).join("");
    return `<div class="grid-2">
      <div>
        <div class="card"><h2>Metriky rezervací</h2>
          <div class="daynav"><label for="op-m" style="margin:0">Měsíc</label><select id="op-m" data-role="month" style="width:auto">${months.map(([y, mo]) => `<option value="${y}-${mo}" ${y === sel[0] && mo === sel[1] ? "selected" : ""}>${MONTHS[mo - 1]} ${y}</option>`).join("")}</select></div>
          <div class="kpis">
            <div class="kpi"><div class="v">${m.celkem}</div><div class="l">rezervací v měsíci</div></div>
            <div class="kpi"><div class="v">${m.nedostaveni}</div><div class="l">nedostavení se</div></div>
            <div class="kpi"><div class="v">${m.pozdniZruseni}</div><div class="l">pozdních zrušení</div></div>
            <div class="kpi"><div class="v">${C.fmtKc(m.trzbaKc)}</div><div class="l">přijaté platby</div></div>
          </div>
          <table><thead><tr><th>Metrika</th><th class="num">Hodnota</th><th class="num">AS-IS (Ú3)</th><th class="num">Cíl TO-BE</th><th></th></tr></thead>
          <tbody>${rows.map((r) => `<tr><td>${r[0]}</td><td class="num"><b>${r[1]}</b></td><td class="num">${r[2]}</td><td class="num">${r[3]}</td><td class="${r[4] ? "met-ok" : "met-bad"}">${r[4] ? "✓" : "✗"}</td></tr>`).join("")}</tbody></table>
          <p class="hint" style="margin-top:8px">Listopad 2026 jsou generovaná ukázková data, ne skutečná měření. Definice metrik: zadání Ú5, kap. 7.3.</p>
          <div class="trace">UC-08 · Task_Metriky (User Task) · FR-22</div></div>
        <div class="card"><h2>Historie zákazníků</h2><p class="hint">Vstup pro pravidla DMN (FR-24). Sloupec záloha = co by DMN určilo při rezervaci s předstihem 3 dny.</p>
          <div style="max-height:320px;overflow:auto"><table><thead><tr><th>Zákazník</th><th>Kontakt</th><th class="num">Nedost. 12 m</th><th class="num">Pozdní zruš.</th><th class="num">Záloha</th></tr></thead><tbody>${custRows}</tbody></table></div></div>
      </div>
      <div>
        <div class="card"><h2>Pravidla</h2><p class="hint">Změna platí pro další rezervace (FR-23). Rozhodovací tabulky: Podmínky rezervace a Storno podmínky.</p>
          <form data-form="rules">
            <div class="row">${ruleField("zalohaNizsi", "Nižší záloha", "Kč")}${ruleField("zalohaVyssi", "Vyšší záloha", "Kč")}</div>
            <div class="row">${ruleField("prahNoShowNizsi", "Práh nedostavení – nižší", "počet")}${ruleField("prahNoShowVyssi", "Práh nedostavení – vyšší", "počet")}</div>
            <div class="row">${ruleField("prahPredstihDny", "Předstih pro zálohu nad", "dny")}${ruleField("stornoLhutaH", "Storno lhůta", "h")}</div>
            <div class="row">${ruleField("toleranceMin", "Tolerance příchodu", "min")}${ruleField("lhutaZalohyH", "Lhůta na zálohu", "h")}</div>
            <div class="row">${ruleField("platnostNabidkyH", "Platnost nabídky", "h")}${ruleField("pripominkaPredH", "Připomínka předem", "h")}</div>
            <div class="actions"><button class="primary" type="submit">Uložit pravidla</button></div>
          </form>
          <div class="trace">UC-08 · Task_Pravidla (User Task)</div></div>
        <div class="card"><h2>Číselníky</h2>
          <table><thead><tr><th>Služba</th><th class="num">Délka</th><th class="num">Cena</th></tr></thead><tbody>${state.services.map((s) => `<tr><td>${esc(s.nazev)}</td><td class="num">${s.delkaMin} min</td><td class="num">${C.fmtKc(s.cenaKc)}</td></tr>`).join("")}</tbody></table>
          <p class="hint" style="margin-top:8px">Barbeři: ${state.barbers.map((b) => esc(b.jmeno)).join(", ")} · otevřeno po–pá 9:00–19:00, so 9:00–13:00 · mřížka ${state.gridMin} min</p></div>
      </div></div>`;
  }

  // ------------------------------------------------------------------ system view
  const TYP_LABELS = { POTVRZENI: "potvrzení", NABIDKA: "nabídka", ZALOHA: "záloha", ZALOHA_PROPADLA: "záloha propadla", PRIPOMINKA: "připomínka", ZMENA: "změna", ZRUSENI: "zrušení", CEKACI_LISTINA: "čekací listina" };
  function viewSystem() {
    const msgs = [...state.messages].reverse();
    const newFrom = ui.seenMsgsAtOpen != null ? ui.seenMsgsAtOpen : state.messages.length;
    const msgHtml = msgs.map((m) => {
      const isNew = state.messages.indexOf(m) >= newFrom;
      const act = m.akce.map((a) => `<button type="button" data-action="msg-${a.kind}" data-msg="${m.id}" data-akce="${m.akce.indexOf(a)}">${esc(a.label)}</button>`).join("");
      return `<div class="msg ${isNew ? "new" : ""}"><div class="msg-head"><span>${C.fmtDateTime(m.cas)}</span><span class="badge">${esc(TYP_LABELS[m.typ] || m.typ)}</span><span>${m.kanal === "SMS" ? "SMS" : "e-mail"} → ${esc(m.prijemce)}</span>${m.bookingId ? `<span>${esc(m.bookingId)}</span>` : ""}</div>
        <div class="msg-subj">${esc(m.predmet)}</div><div class="msg-text">${esc(m.text)}</div>${act ? `<div class="actions">${act}</div>` : ""}</div>`;
    }).join("");
    const ev = [...state.events].reverse().slice(0, 80).map((e) => `<tr><td>${C.fmtDateTime(e.cas)}</td><td>${esc(e.bookingId || "")}</td><td>${e.doStavu && C.STATE_LABELS[e.doStavu] ? badge(e.doStavu) : esc(e.doStavu || "")}</td><td>${esc(e.aktor)}</td><td>${esc(e.text)}</td></tr>`).join("");
    const wl = state.waitlist.map((w) => `<tr><td>${esc(cust(w.zakaznikId).jmeno)}</td><td>${C.fmtDate(C.parseDayKey(w.datum))}</td><td>${esc(svc(w.sluzbaId).nazev)}</td><td>${esc(w.stav)}</td></tr>`).join("");
    return `<div class="grid-2">
      <div class="card"><h2>Odchozí zprávy (${state.messages.length})</h2><p class="hint">Simulace e-mailové a SMS brány (FR-25). Tlačítka představují odkazy, na které by zákazník klikl.</p>${msgHtml || `<p class="hint">Zatím žádné zprávy. Vytvořte rezervaci nebo posuňte čas.</p>`}</div>
      <div><div class="card"><h2>Záznam událostí</h2><p class="hint">Změny stavů a automatické kroky plánovače (FR-27, S-15).</p>
        <div style="max-height:520px;overflow:auto"><table><thead><tr><th>Čas</th><th>Rez.</th><th>Stav</th><th>Aktér</th><th>Událost</th></tr></thead><tbody>${ev}</tbody></table></div></div>
        <div class="card"><h2>Čekací listina</h2><table><thead><tr><th>Zákazník</th><th>Den</th><th>Služba</th><th>Stav</th></tr></thead><tbody>${wl || `<tr><td colspan="4" class="hint">prázdná</td></tr>`}</tbody></table><div class="trace">FR-16 · Task_Cekaci</div></div></div>
    </div>`;
  }

  // ------------------------------------------------------------------ render
  function render() {
    document.getElementById("clock-now").textContent = C.fmtDateTime(state.now);
    const jump = document.getElementById("jump-to");
    if (document.activeElement !== jump) {
      const d = new Date(state.now + C.HOUR);
      jump.value = `${C.dayKey(d.getTime())}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }
    document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === ui.tab)));
    const unseen = state.messages.length - ui.seenMsgs;
    document.getElementById("msg-count").textContent = unseen > 0 ? String(unseen) : "";
    const views = { zakaznik: viewCustomer, barber: viewBarber, provozovatel: viewOperator, system: viewSystem };
    $view.innerHTML = views[ui.tab]();
  }

  function setTab(tab) {
    if (tab === "system") { ui.seenMsgsAtOpen = ui.seenMsgs; ui.seenMsgs = state.messages.length; }
    ui.tab = tab;
    render();
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------------ events
  document.addEventListener("click", (ev) => {
    const tabBtn = ev.target.closest("[data-tab]");
    if (tabBtn) return setTab(tabBtn.dataset.tab);
    const el = ev.target.closest("[data-action]");
    if (!el) return;
    const a = el.dataset.action;
    if (a === "advance") {
      return run(() => {
        const done = C.advanceMinutes(state, Number(el.dataset.min));
        return timerSummary(done);
      });
    }
    if (a === "reset") {
      if (!confirm("Smazat všechna data a načíst ukázková data?")) return;
      state = C.createSeedState();
      Object.assign(ui, { custForm: null, custResult: null, barberForm: null, barberResult: null, manageToken: null, manageResult: null, offerId: null, day: null, month: null, seenMsgs: 0 });
      save();
      toast("Načtena ukázková data, simulovaný čas po 14. 12. 2026 8:30.");
      return render();
    }
    if (a === "accept-offer") {
      return run(() => {
        const r = C.acceptOffer(state, el.dataset.offer, Number(el.dataset.idx));
        const stored = storeResult(r);
        if (el.dataset.ctx === "barber") ui.barberResult = stored;
        else if (r.result === "CHANGED") { ui.manageResult = stored; ui.manageToken = r.booking.token; ui.offerId = null; }
        else { ui.custResult = stored; ui.offerId = null; }
        return r.result === "OFFER" ? "Termín mezitím obsadil někdo jiný – posíláme novou nabídku." : "Termín vybrán.";
      });
    }
    if (a === "join-waitlist") {
      return run(() => {
        const o = C.offer(state, el.dataset.offer);
        C.joinWaitlist(state, { zakaznik: { id: o.zakaznikId }, datum: C.dayKey(o.pozadovanyZacatek), sluzbaId: o.sluzbaId });
        return `Zapsáno na čekací listinu pro ${C.fmtDate(o.pozadovanyZacatek)}. Při uvolnění termínu přijde zpráva.`;
      });
    }
    if (a === "pay") {
      return run(() => {
        const b = C.payDeposit(state, el.dataset.id);
        if (ui.custResult && ui.custResult.bookingId === b.id) ui.custResult = { result: "CONFIRMED", bookingId: b.id };
        return `Záloha zaplacena, rezervace ${b.kod} potvrzena.`;
      });
    }
    if (a === "manage") {
      ui.manageToken = el.dataset.token;
      ui.manageResult = null;
      location.hash = `sprava/${el.dataset.token}`;
      return setTab("zakaznik");
    }
    if (a === "cancel") {
      const b = C.bookingByToken(state, el.dataset.token);
      if (!b || !confirm(`Opravdu zrušit rezervaci ${b.kod}?`)) return;
      return run(() => {
        const r = C.cancelBooking(state, el.dataset.token);
        ui.manageResult = storeResult(r);
        return "Rezervace zrušena.";
      });
    }
    if (a === "ics") {
      const b = C.booking(state, el.dataset.id);
      const blob = new Blob([C.icsFor(state, b)], { type: "text/calendar" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `${b.kod}.ics`;
      link.click();
      return;
    }
    if (a === "arrive") return run(() => `Příchod označen (${C.markArrival(state, el.dataset.id).kod}).`);
    if (a === "day") {
      const cur = C.parseDayKey(ui.day || C.dayKey(state.now));
      ui.day = C.dayKey(cur + Number(el.dataset.delta) * C.DAY + 12 * C.HOUR);
      return render();
    }
    if (a === "day-today") { ui.day = null; return render(); }
    if (a.startsWith("msg-")) {
      const m = state.messages.find((x) => x.id === el.dataset.msg);
      const ak = m && m.akce[Number(el.dataset.akce)];
      if (!ak) return;
      if (ak.kind === "manage") { ui.manageToken = ak.token; ui.manageResult = null; return setTab("zakaznik"); }
      if (ak.kind === "offer") { ui.offerId = ak.offerId; return setTab("zakaznik"); }
      if (ak.kind === "pay") return run(() => `Záloha zaplacena, rezervace ${C.payDeposit(state, ak.bookingId).kod} potvrzena.`);
      if (ak.kind === "book") {
        ui.tab = "zakaznik";
        return run(() => {
          const c = C.customer(state, ak.zakaznikId);
          const r = C.requestBooking(state, { zakaznik: { jmeno: c.jmeno, email: c.email, telefon: c.telefon, souhlasZpravy: true }, sluzbaId: ak.sluzbaId, barberId: ak.barberId, zacatek: ak.zacatek, kanal: "ONLINE", waitlistId: ak.waitlistId });
          ui.custResult = storeResult(r);
          return r.result === "OFFER" ? "Termín už je obsazený, nabízíme jiné." : "Rezervace z čekací listiny vytvořena.";
        });
      }
    }
  });

  document.addEventListener("change", (ev) => {
    const el = ev.target;
    if (el.dataset.role === "date") {
      const sel = document.getElementById(el.dataset.target);
      if (sel && el.value) sel.innerHTML = timeOptions(el.value, null);
    }
    if (el.dataset.role === "barber-day" && el.value) { ui.day = el.value; render(); }
    if (el.dataset.role === "month") { ui.month = el.value.split("-").map(Number); render(); }
  });

  document.addEventListener("submit", (ev) => {
    const form = ev.target;
    ev.preventDefault();
    if (form.id === "jump-form") {
      const v = form.elements.to.value;
      if (!v) return;
      const [d, t] = v.split("T");
      const [hh, mm] = t.split(":").map(Number);
      const target = C.parseDayKey(d) + hh * C.HOUR + mm * C.MIN;
      return run(() => timerSummary(C.advanceTo(state, target)));
    }
    const kind = form.dataset.form;
    if (kind === "cust-form" || kind === "barber-form") {
      const f = readBookingForm(form);
      if (kind === "cust-form") { f.kanal = "ONLINE"; ui.custForm = f; } else ui.barberForm = f;
      return run(() => {
        const r = submitBooking(f);
        const stored = storeResult(r);
        if (kind === "cust-form") {
          ui.custResult = stored;
          // panel správy patří jen k rezervaci z tohoto požadavku (oprava po ověření E2E)
          ui.manageToken = r.booking ? r.booking.token : null;
          ui.manageResult = null;
          ui.offerId = null;
        } else {
          ui.barberResult = stored;
          if (r.booking) ui.day = C.dayKey(r.booking.zacatek);
        }
        return { CONFIRMED: "Rezervace potvrzena, potvrzení odesláno.", DEPOSIT: "Vyžádána záloha, platební odkaz odeslán.", OFFER: "Termín je obsazený – nabídka 3 termínů odeslána.", REJECTED: "Termín nelze rezervovat.", NONE: "Žádný volný termín." }[r.result];
      });
    }
    if (kind === "change") {
      const fd = new FormData(form);
      return run(() => {
        const r = C.changeBooking(state, form.dataset.token, { zacatek: Number(fd.get("zacatek")), barberId: fd.get("barberId") || null });
        ui.manageResult = storeResult(r);
        if (r.result === "CHANGED") ui.manageToken = r.booking.token;
        return r.result === "CHANGED" ? "Termín změněn, nové potvrzení odesláno." : r.result === "OFFER" ? "Nový termín je obsazený – vyberte z nabídky." : r.message;
      });
    }
    if (kind === "lookup") {
      const fd = new FormData(form);
      const kod = String(fd.get("kod") || "").trim().toUpperCase();
      const kontakt = String(fd.get("kontakt") || "").trim().toLowerCase().replace(/\s+/g, "");
      const b = state.bookings.find((x) => x.kod === kod);
      const c = b && cust(b.zakaznikId);
      if (!b || !kontakt || !((c.email || "").toLowerCase() === kontakt || (c.telefon || "").replace(/\s+/g, "") === kontakt)) return toast("Rezervace s tímto kódem a kontaktem nebyla nalezena.", true);
      ui.manageToken = b.token;
      ui.manageResult = null;
      return render();
    }
    if (kind === "pay-visit") {
      const fd = new FormData(form);
      return run(() => `Přijato ${C.fmtKc(C.takePayment(state, form.dataset.id, fd.get("zpusob")).castka)}.`);
    }
    if (kind === "close-visit") {
      const fd = new FormData(form);
      return run(() => `Návštěva ${C.closeVisit(state, form.dataset.id, fd.get("poznamka")).kod} uzavřena.`);
    }
    if (kind === "rules") {
      const fd = new FormData(form);
      return run(() => { C.updateRules(state, Object.fromEntries(fd.entries())); return "Pravidla uložena, platí pro další rezervace."; });
    }
  });

  function timerSummary(done) {
    if (!done.length) return `Čas posunut na ${C.fmtDateTime(state.now)}. Plánovač nic nezpracoval.`;
    const names = { REMINDER: "připomínka", DEPOSIT_TIMEOUT: "záloha nezaplacena → zrušeno", NO_SHOW: "nedostavil se", OFFER_EXPIRED: "nabídka vypršela" };
    return `Plánovač: ${done.map((d) => `${C.fmtTime(d.cas)} ${d.id} ${names[d.kind]}`).join("; ")}.`;
  }

  // ------------------------------------------------------------------ init (odkaz #sprava/<token> nebo #nabidka/<id>)
  const h = location.hash.replace(/^#/, "").split("/");
  if (h[0] === "sprava" && h[1]) ui.manageToken = h[1];
  if (h[0] === "nabidka" && h[1]) ui.offerId = h[1];
  render();
})();
