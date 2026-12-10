/*
 * Doménová logika prototypu „Rezervační systém barbershopu“.
 * Odpovídá analytickému zadání Ú5: požadavky FR-xx, automatické kroky S-xx,
 * rozhodovací tabulky DMN (kap. 8.3) a stavy rezervace (kap. 7.2).
 * Soubor funguje v prohlížeči (window.Core) i v Node.js (require) kvůli testům.
 */
(function (root) {
  "use strict";

  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  // Stavy, které drží slot (kap. 7.2)
  const BLOCKING = ["CEKA_NA_ZALOHU", "POTVRZENA", "PRITOMEN", "ZAPLACENA", "DOKONCENA"];

  const STATE_LABELS = {
    CEKA_NA_ZALOHU: "Čeká na zálohu",
    POTVRZENA: "Potvrzena",
    PRITOMEN: "Zákazník přítomen",
    ZAPLACENA: "Zaplaceno",
    DOKONCENA: "Dokončena",
    NEDOSTAVIL: "Nedostavil se",
    ZRUSENA: "Zrušena zákazníkem",
    ZRUSENA_ZALOHA: "Zrušena – záloha nezaplacena",
    ZMENENA: "Změněna (nahrazena)",
  };
  const STORNO_LABELS = {
    VCAS: "Zrušeno včas – záloha se vrací",
    POZDE_PROPADA: "Pozdní zrušení – záloha propadá",
    POZDE_HISTORIE: "Pozdní zrušení – zapsáno do historie",
  };
  const CHANNEL_LABELS = { ONLINE: "online", TELEFON: "telefon", OSOBNE: "osobně" };

  const DEFAULT_RULES = {
    zalohaNizsi: 100,
    zalohaVyssi: 200,
    prahNoShowNizsi: 1,
    prahNoShowVyssi: 2,
    prahPredstihDny: 14,
    stornoLhutaH: 3,
    toleranceMin: 15,
    lhutaZalohyH: 2,
    platnostNabidkyH: 24,
    pripominkaPredH: 24,
  };

  // ------------------------------------------------------------------ helpers
  function at(y, m, d, h = 0, mi = 0) {
    return new Date(y, m - 1, d, h, mi, 0, 0).getTime();
  }
  function startOfDay(ms) {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }
  function dayKey(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function parseDayKey(key) {
    const [y, m, d] = key.split("-").map(Number);
    return at(y, m, d);
  }
  const DOW = ["ne", "po", "út", "st", "čt", "pá", "so"];
  function fmtDate(ms) {
    const d = new Date(ms);
    return `${DOW[d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
  }
  function fmtTime(ms) {
    const d = new Date(ms);
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  function fmtDateTime(ms) {
    return `${fmtDate(ms)} ${fmtTime(ms)}`;
  }
  function fmtKc(n) {
    return `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
  }
  function nextId(state, prefix) {
    state.seq[prefix] = (state.seq[prefix] || 0) + 1;
    return `${prefix}-${String(state.seq[prefix]).padStart(4, "0")}`;
  }
  function randomToken() {
    const chars = "abcdefghijkmnpqrstuvwxyz23456789";
    let t = "";
    for (let i = 0; i < 8; i++) t += chars[Math.floor(Math.random() * chars.length)];
    return t;
  }
  function err(msg) {
    const e = new Error(msg);
    e.userMessage = msg;
    return e;
  }

  // ------------------------------------------------------------------ lookups
  const service = (state, id) => state.services.find((s) => s.id === id);
  const barber = (state, id) => state.barbers.find((b) => b.id === id);
  const customer = (state, id) => state.customers.find((c) => c.id === id);
  const booking = (state, id) => state.bookings.find((b) => b.id === id);
  const bookingByToken = (state, token) => state.bookings.find((b) => b.token === token);
  const offer = (state, id) => state.offers.find((o) => o.id === id);

  function addEvent(state, bookingId, from, to, actor, text) {
    state.events.push({ id: nextId(state, "E"), bookingId, cas: state.now, zStavu: from, doStavu: to, aktor: actor, text });
  }
  function setState(state, b, to, actor, text) {
    const from = b.stav;
    b.stav = to;
    addEvent(state, b.id, from, to, actor, text || `${STATE_LABELS[from] || "nový"} → ${STATE_LABELS[to]}`);
  }

  // FR-25: evidence odchozích zpráv (simulace e-mailové a SMS brány)
  function sendMessage(state, { typ, customerId, bookingId, offerId, predmet, text, akce, preferSms }) {
    const c = customer(state, customerId);
    let kanal = "EMAIL";
    let prijemce = c && c.email;
    if ((preferSms && c && c.telefon) || !prijemce) {
      kanal = "SMS";
      prijemce = c && c.telefon;
    }
    const m = { id: nextId(state, "M"), typ, kanal, prijemce, customerId, bookingId: bookingId || null, offerId: offerId || null, predmet, text, akce: akce || [], cas: state.now };
    state.messages.push(m);
    return m;
  }

  // ------------------------------------------------------------------ customers (FR-24)
  function normEmail(e) {
    return (e || "").trim().toLowerCase();
  }
  function normPhone(p) {
    return (p || "").replace(/\s+/g, "");
  }
  function findCustomer(state, { email, telefon }) {
    const e = normEmail(email);
    const p = normPhone(telefon);
    if (e) {
      const c = state.customers.find((x) => normEmail(x.email) === e);
      if (c) return c;
    }
    if (p) return state.customers.find((x) => normPhone(x.telefon) === p) || null;
    return null;
  }
  function upsertCustomer(state, data) {
    const jmeno = (data.jmeno || "").trim();
    const email = normEmail(data.email);
    const telefon = (data.telefon || "").trim();
    if (!jmeno) throw err("Vyplňte jméno.");
    if (!email && !telefon) throw err("Vyplňte e-mail nebo telefon.");
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw err("E-mail nemá platný tvar.");
    if (!data.souhlasZpravy) throw err("Bez souhlasu se zasíláním zpráv nelze rezervaci potvrdit.");
    let c = findCustomer(state, { email, telefon });
    if (c) {
      c.jmeno = jmeno;
      if (email) c.email = email;
      if (telefon) c.telefon = telefon;
      c.souhlasZpravy = true;
      return c;
    }
    c = { id: nextId(state, "Z"), jmeno, email, telefon, souhlasZpravy: true, vytvoreno: state.now };
    state.customers.push(c);
    return c;
  }
  function customerHistory(state, customerId) {
    const from = state.now - 365 * DAY;
    const mine = state.bookings.filter((b) => b.zakaznikId === customerId && b.zacatek >= from && b.zacatek <= state.now + 365 * DAY);
    return {
      nedostaveni12m: mine.filter((b) => b.stav === "NEDOSTAVIL").length,
      pozdniZruseni: mine.filter((b) => b.stav === "ZRUSENA" && /^POZDE/.test(b.stornoVysledek || "")).length,
    };
  }

  // ------------------------------------------------------------------ DMN (kap. 8.3)
  // S-03 Podmínky rezervace, hit policy FIRST
  function evaluateConditions(rules, nedostaveni12m, predstihDny) {
    if (nedostaveni12m >= rules.prahNoShowVyssi) return { zalohaKc: rules.zalohaVyssi, pravidlo: 1, popis: `${nedostaveni12m}× nedostavení se za 12 měsíců` };
    if (nedostaveni12m >= rules.prahNoShowNizsi) return { zalohaKc: rules.zalohaNizsi, pravidlo: 2, popis: `${nedostaveni12m}× nedostavení se za 12 měsíců` };
    if (predstihDny > rules.prahPredstihDny) return { zalohaKc: rules.zalohaNizsi, pravidlo: 3, popis: `rezervace s předstihem ${Math.floor(predstihDny)} dní` };
    return { zalohaKc: 0, pravidlo: 4, popis: "spolehlivý zákazník, krátký předstih" };
  }
  // S-11 Storno podmínky, hit policy FIRST
  function evaluateStorno(rules, hodinDoZacatku, zalohaZaplacena) {
    if (hodinDoZacatku >= rules.stornoLhutaH) return "VCAS";
    if (zalohaZaplacena) return "POZDE_PROPADA";
    return "POZDE_HISTORIE";
  }

  // ------------------------------------------------------------------ availability (S-01)
  function openingFor(state, ms) {
    const h = state.hours[new Date(ms).getDay()];
    if (!h) return null;
    const d0 = startOfDay(ms);
    return { open: d0 + h[0] * HOUR, close: d0 + h[1] * HOUR };
  }
  function overlaps(aStart, aEnd, bStart, bEnd) {
    return aStart < bEnd && bStart < aEnd;
  }
  function barberFree(state, barberId, start, end, excludeId) {
    return !state.bookings.some((b) => b.barberId === barberId && b.id !== excludeId && BLOCKING.includes(b.stav) && overlaps(start, end, b.zacatek, b.konec));
  }
  function checkAvailability(state, { serviceId, start, barberId, excludeBookingId }) {
    const s = service(state, serviceId);
    if (!s) throw err("Neznámá služba.");
    const end = start + s.delkaMin * MIN;
    const oh = openingFor(state, start);
    if (!oh || start < oh.open || end > oh.close || ((start - oh.open) / MIN) % state.gridMin !== 0) {
      return { ok: false, reason: "MIMO_PROVOZ" };
    }
    if (start <= state.now) return { ok: false, reason: "MINULOST" };
    const candidates = barberId ? [barberId] : state.barbers.filter((b) => b.aktivni).map((b) => b.id);
    for (const bid of candidates) {
      if (barberFree(state, bid, start, end, excludeBookingId)) return { ok: true, barberId: bid };
    }
    return { ok: false, reason: "OBSAZENO" };
  }
  const REASON_LABELS = {
    MIMO_PROVOZ: "Termín je mimo otevírací dobu nebo mimo mřížku 20 minut.",
    MINULOST: "Termín je v minulosti.",
    OBSAZENO: "Termín je obsazený.",
  };

  // S-02 najít nejbližší volné termíny
  function findAlternatives(state, { serviceId, start, barberId, excludeBookingId, n = 3 }) {
    const found = [];
    const seen = new Set();
    const d0 = startOfDay(start);
    for (let d = -7; d <= 7; d++) {
      const day = d0 + d * DAY + 12 * HOUR; // poledne kvůli přechodu času
      const oh = openingFor(state, day);
      if (!oh) continue;
      for (let t = oh.open; t < oh.close; t += state.gridMin * MIN) {
        if (t === start || seen.has(t)) continue;
        const av = checkAvailability(state, { serviceId, start: t, barberId, excludeBookingId });
        if (av.ok) {
          seen.add(t);
          found.push({ zacatek: t, barberId: av.barberId });
        }
      }
    }
    found.sort((a, b) => Math.abs(a.zacatek - start) - Math.abs(b.zacatek - start) || a.zacatek - b.zacatek);
    return found.slice(0, n);
  }

  // ------------------------------------------------------------------ booking flow
  function describe(state, b) {
    const s = service(state, b.sluzbaId);
    const br = barber(state, b.barberId);
    return `${s.nazev}, ${fmtDateTime(b.zacatek)}, barber ${br.jmeno}`;
  }

  // S-07 + S-08: potvrzení rezervace
  function confirmBooking(state, b, actor, typ = "POTVRZENI") {
    setState(state, b, "POTVRZENA", actor);
    b.potvrzeno = state.now;
    const s = service(state, b.sluzbaId);
    const zal = b.zalohaKc > 0 ? ` Záloha ${fmtKc(b.zalohaKc)} (${b.zalohaStav === "ZAPLACENA" ? "zaplacena" : "nezaplacena"}), doplatek na místě ${fmtKc(Math.max(0, b.cenaKc - (b.zalohaStav === "ZAPLACENA" ? b.zalohaKc : 0)))}.` : " Bez zálohy, platíte na místě.";
    sendMessage(state, {
      typ,
      customerId: b.zakaznikId,
      bookingId: b.id,
      predmet: typ === "ZMENA" ? `Změna rezervace potvrzena – ${b.kod}` : `Rezervace potvrzena – ${b.kod}`,
      text: `${describe(state, b)}. Cena ${fmtKc(s.cenaKc)}.${zal} Rezervaci můžete změnit nebo zrušit přes odkaz.`,
      akce: [{ kind: "manage", token: b.token, label: "Spravovat rezervaci" }],
    });
  }

  // S-03 až S-08 pro volný slot
  function createBookingFromSlot(state, { cust, serviceId, start, barberId, kanal, actor, puvodni }) {
    const s = service(state, serviceId);
    const hist = customerHistory(state, cust.id);
    const predstihDny = (start - state.now) / DAY;
    const cond = puvodni ? { zalohaKc: puvodni.zalohaKc, pravidlo: 0, popis: "záloha převzata z původní rezervace" } : evaluateConditions(state.rules, hist.nedostaveni12m, predstihDny);
    const id = nextId(state, "R");
    const b = {
      id,
      kod: id,
      zakaznikId: cust.id,
      sluzbaId: serviceId,
      barberId,
      zacatek: start,
      konec: start + s.delkaMin * MIN,
      kanal,
      stav: null,
      cenaKc: s.cenaKc,
      zalohaKc: cond.zalohaKc,
      zalohaStav: puvodni ? puvodni.zalohaStav : cond.zalohaKc > 0 ? "CEKA" : "NEVYZADOVANA",
      lhutaZalohy: null,
      token: randomToken(),
      vytvoreno: state.now,
      potvrzeno: null,
      pripominkaOdeslana: false,
      prichod: null,
      stornoVysledek: null,
      puvodniId: puvodni ? puvodni.id : null,
      nahrazenaId: null,
      odpovedOdeslana: false,
      poznamka: "",
      podminky: cond,
    };
    state.bookings.push(b);
    if (!puvodni && cond.zalohaKc > 0) {
      // S-04 předběžná rezervace, slot držen
      b.lhutaZalohy = Math.min(state.now + state.rules.lhutaZalohyH * HOUR, start);
      setState(state, b, "CEKA_NA_ZALOHU", actor, `Vyžádána záloha ${fmtKc(b.zalohaKc)} (pravidlo ${cond.pravidlo})`);
      sendMessage(state, {
        typ: "ZALOHA",
        customerId: cust.id,
        bookingId: b.id,
        preferSms: kanal !== "ONLINE",
        predmet: `Zaplaťte zálohu ${fmtKc(b.zalohaKc)} – ${b.kod}`,
        text: `${describe(state, b)}. Termín držíme do ${fmtDateTime(b.lhutaZalohy)}. Důvod zálohy: ${cond.popis}.`,
        akce: [{ kind: "pay", bookingId: b.id, label: "Zaplatit zálohu (simulace)" }, { kind: "manage", token: b.token, label: "Spravovat rezervaci" }],
      });
      return { result: "DEPOSIT", booking: b, podminky: cond };
    }
    confirmBooking(state, b, actor, puvodni ? "ZMENA" : "POTVRZENI");
    return { result: "CONFIRMED", booking: b, podminky: cond };
  }

  // S-02: vytvoření nabídky
  function createOffer(state, { cust, serviceId, start, barberId, changeBookingId }) {
    const terms = findAlternatives(state, { serviceId, start, barberId, excludeBookingId: changeBookingId });
    if (!terms.length) {
      sendMessage(state, { typ: "NABIDKA", customerId: cust.id, predmet: "Žádný volný termín", text: "V okolí požadovaného termínu není volno. Zkuste jiný den.", akce: [] });
      return { result: "NONE" };
    }
    const o = {
      id: nextId(state, "N"),
      zakaznikId: cust.id,
      sluzbaId: serviceId,
      barberPozadavek: barberId || null,
      pozadovanyZacatek: start,
      terminy: terms,
      platnostDo: state.now + state.rules.platnostNabidkyH * HOUR,
      stav: "AKTIVNI",
      zmenaRezervaceId: changeBookingId || null,
      vytvoreno: state.now,
    };
    state.offers.push(o);
    sendMessage(state, {
      typ: "NABIDKA",
      customerId: cust.id,
      offerId: o.id,
      predmet: "Požadovaný termín je obsazený – vyberte jiný",
      text: `Nabízíme: ${terms.map((t) => `${fmtDateTime(t.zacatek)} (${barber(state, t.barberId).jmeno})`).join("; ")}. Nabídka platí do ${fmtDateTime(o.platnostDo)}.`,
      akce: [{ kind: "offer", offerId: o.id, label: "Vybrat termín" }],
    });
    return { result: "OFFER", offer: o };
  }

  /**
   * UC-01 / UC-02: požadavek na rezervaci (FR-01 až FR-10).
   * req = { zakaznik: {jmeno,email,telefon,souhlasZpravy}, sluzbaId, barberId|null, zacatek, kanal, aktor }
   */
  function requestBooking(state, req) {
    if (!service(state, req.sluzbaId)) throw err("Vyberte službu.");
    if (!Number.isFinite(req.zacatek)) throw err("Vyberte datum a čas.");
    const kanal = req.kanal || "ONLINE";
    const cust = upsertCustomer(state, req.zakaznik);
    const av = checkAvailability(state, { serviceId: req.sluzbaId, start: req.zacatek, barberId: req.barberId || null });
    if (!av.ok) {
      if (av.reason === "OBSAZENO") return createOffer(state, { cust, serviceId: req.sluzbaId, start: req.zacatek, barberId: req.barberId || null });
      return { result: "REJECTED", reason: av.reason, message: REASON_LABELS[av.reason] };
    }
    const r = createBookingFromSlot(state, { cust, serviceId: req.sluzbaId, start: req.zacatek, barberId: av.barberId, kanal, actor: kanal === "ONLINE" ? "ZAKAZNIK" : "BARBER" });
    if (req.waitlistId) {
      const w = state.waitlist.find((x) => x.id === req.waitlistId);
      if (w) w.stav = "VYRIZEN";
    }
    return r;
  }

  // S-10 dokončení změny termínu
  function finalizeChange(state, orig, start, barberId) {
    const cust = customer(state, orig.zakaznikId);
    const r = createBookingFromSlot(state, { cust, serviceId: orig.sluzbaId, start, barberId, kanal: orig.kanal, actor: "ZAKAZNIK", puvodni: orig });
    orig.nahrazenaId = r.booking.id;
    orig.odpovedOdeslana = true;
    setState(state, orig, "ZMENENA", "ZAKAZNIK", `Nahrazena rezervací ${r.booking.kod}`);
    return { result: "CHANGED", booking: r.booking, original: orig };
  }

  // UC-03: výběr z nabídky (FR-05)
  function acceptOffer(state, offerId, index) {
    const o = offer(state, offerId);
    if (!o) throw err("Nabídka neexistuje.");
    if (o.stav !== "AKTIVNI" || state.now >= o.platnostDo) throw err("Nabídka už neplatí.");
    const t = o.terminy[index];
    if (!t) throw err("Neplatný termín.");
    const cust = customer(state, o.zakaznikId);
    if (o.zmenaRezervaceId) {
      const orig = booking(state, o.zmenaRezervaceId);
      if (!orig || orig.stav !== "POTVRZENA") throw err("Původní rezervaci už nelze změnit.");
      const av = checkAvailability(state, { serviceId: o.sluzbaId, start: t.zacatek, barberId: t.barberId, excludeBookingId: orig.id });
      o.stav = "PRIJATA";
      if (!av.ok) return createOffer(state, { cust, serviceId: o.sluzbaId, start: t.zacatek, barberId: o.barberPozadavek, changeBookingId: orig.id });
      return finalizeChange(state, orig, t.zacatek, av.barberId);
    }
    const av = checkAvailability(state, { serviceId: o.sluzbaId, start: t.zacatek, barberId: t.barberId });
    o.stav = "PRIJATA";
    if (!av.ok) return createOffer(state, { cust, serviceId: o.sluzbaId, start: t.zacatek, barberId: o.barberPozadavek });
    return createBookingFromSlot(state, { cust, serviceId: o.sluzbaId, start: t.zacatek, barberId: av.barberId, kanal: "ONLINE", actor: "ZAKAZNIK" });
  }

  // UC-04 / S-05: úhrada zálohy (FR-08)
  function payDeposit(state, bookingId) {
    const b = booking(state, bookingId);
    if (!b || b.stav !== "CEKA_NA_ZALOHU") throw err("Rezervace nečeká na zálohu.");
    if (state.now >= b.lhutaZalohy) throw err("Lhůta pro zaplacení zálohy uplynula.");
    state.payments.push({ id: nextId(state, "P"), rezervaceId: b.id, typ: "ZALOHA", castkaKc: b.zalohaKc, zpusob: "ONLINE", cas: state.now });
    b.zalohaStav = "ZAPLACENA";
    confirmBooking(state, b, "ZAKAZNIK");
    return b;
  }

  // UC-05: změna termínu (FR-13)
  function changeBooking(state, token, { zacatek, barberId }) {
    const orig = bookingByToken(state, token);
    if (!orig) throw err("Rezervace nenalezena.");
    if (orig.stav !== "POTVRZENA") throw err("Změnit lze jen potvrzenou rezervaci.");
    const av = checkAvailability(state, { serviceId: orig.sluzbaId, start: zacatek, barberId: barberId || null, excludeBookingId: orig.id });
    if (!av.ok) {
      if (av.reason === "OBSAZENO") return createOffer(state, { cust: customer(state, orig.zakaznikId), serviceId: orig.sluzbaId, start: zacatek, barberId: barberId || null, changeBookingId: orig.id });
      return { result: "REJECTED", reason: av.reason, message: REASON_LABELS[av.reason] };
    }
    return finalizeChange(state, orig, zacatek, av.barberId);
  }

  // UC-05: zrušení (FR-14, FR-15, FR-16)
  function cancelBooking(state, token) {
    const b = bookingByToken(state, token);
    if (!b) throw err("Rezervace nenalezena.");
    if (!["POTVRZENA", "CEKA_NA_ZALOHU"].includes(b.stav)) throw err("Tuto rezervaci už nelze zrušit.");
    const hodin = (b.zacatek - state.now) / HOUR;
    const zaplaceno = b.zalohaStav === "ZAPLACENA";
    const vysledek = evaluateStorno(state.rules, hodin, zaplaceno);
    b.stornoVysledek = vysledek;
    if (vysledek === "VCAS" && zaplaceno) {
      state.payments.push({ id: nextId(state, "P"), rezervaceId: b.id, typ: "VRATKA", castkaKc: -b.zalohaKc, zpusob: "ONLINE", cas: state.now });
      b.zalohaStav = "VRACENA";
    }
    if (vysledek === "POZDE_PROPADA") b.zalohaStav = "PROPADLA";
    setState(state, b, "ZRUSENA", "ZAKAZNIK", STORNO_LABELS[vysledek]);
    // paralelní větev 1: S-12 potvrzení zrušení
    b.odpovedOdeslana = true;
    const zalText = vysledek === "VCAS" && zaplaceno ? ` Záloha ${fmtKc(b.zalohaKc)} vám bude vrácena.` : vysledek === "POZDE_PROPADA" ? ` Záloha ${fmtKc(b.zalohaKc)} propadá (zrušení méně než ${state.rules.stornoLhutaH} h předem).` : "";
    sendMessage(state, { typ: "ZRUSENI", customerId: b.zakaznikId, bookingId: b.id, predmet: `Rezervace zrušena – ${b.kod}`, text: `${describe(state, b)}. ${STORNO_LABELS[vysledek]}.${zalText}` });
    // paralelní větev 2: S-13 čekací listina
    const oslovenych = offerToWaitlist(state, b);
    return { result: "CANCELLED", booking: b, stornoVysledek: vysledek, oslovenych };
  }

  // S-13
  function offerToWaitlist(state, b) {
    const key = dayKey(b.zacatek);
    const entries = state.waitlist.filter((w) => w.datum === key && w.stav === "AKTIVNI" && w.zakaznikId !== b.zakaznikId);
    entries.forEach((w) => {
      w.stav = "OSLOVEN";
      sendMessage(state, {
        typ: "CEKACI_LISTINA",
        customerId: w.zakaznikId,
        predmet: `Uvolnil se termín ${fmtDateTime(b.zacatek)}`,
        text: `Barber ${barber(state, b.barberId).jmeno}. Kdo rezervuje první, termín získá.`,
        akce: [{ kind: "book", label: "Rezervovat tento termín", sluzbaId: w.sluzbaId, zacatek: b.zacatek, barberId: b.barberId, zakaznikId: w.zakaznikId, waitlistId: w.id }],
      });
    });
    return entries.length;
  }

  // FR-16 zápis na čekací listinu
  function joinWaitlist(state, { zakaznik, datum, sluzbaId }) {
    const cust = zakaznik.id ? customer(state, zakaznik.id) : upsertCustomer(state, zakaznik);
    if (!service(state, sluzbaId)) throw err("Vyberte službu.");
    const existing = state.waitlist.find((w) => w.zakaznikId === cust.id && w.datum === datum && w.stav === "AKTIVNI");
    if (existing) return existing;
    const w = { id: nextId(state, "W"), zakaznikId: cust.id, datum, sluzbaId, stav: "AKTIVNI", vytvoreno: state.now };
    state.waitlist.push(w);
    return w;
  }

  // UC-06: příchod (FR-18)
  function canMarkArrival(state, b) {
    return b.stav === "POTVRZENA" && state.now >= b.zacatek - 30 * MIN && state.now < b.zacatek + state.rules.toleranceMin * MIN;
  }
  function markArrival(state, bookingId) {
    const b = booking(state, bookingId);
    if (!b || !canMarkArrival(state, b)) throw err("Příchod lze označit jen u potvrzené rezervace od 30 min před začátkem do konce tolerance.");
    b.prichod = state.now;
    setState(state, b, "PRITOMEN", "BARBER");
    return b;
  }

  // UC-07: platba a uzavření (FR-20, FR-21)
  function amountDue(b) {
    return Math.max(0, b.cenaKc - (b.zalohaStav === "ZAPLACENA" ? b.zalohaKc : 0));
  }
  function takePayment(state, bookingId, zpusob) {
    const b = booking(state, bookingId);
    if (!b || b.stav !== "PRITOMEN") throw err("Platbu lze přijmout jen u přítomného zákazníka.");
    if (!["HOTOVE", "KARTA"].includes(zpusob)) throw err("Zvolte způsob platby.");
    const castka = amountDue(b);
    state.payments.push({ id: nextId(state, "P"), rezervaceId: b.id, typ: "DOPLATEK", castkaKc: castka, zpusob, cas: state.now });
    setState(state, b, "ZAPLACENA", "BARBER", `Doplatek ${fmtKc(castka)} (${zpusob === "KARTA" ? "kartou" : "hotově"})`);
    return { booking: b, castka };
  }
  function closeVisit(state, bookingId, poznamka) {
    const b = booking(state, bookingId);
    if (!b || b.stav !== "ZAPLACENA") throw err("Uzavřít lze jen zaplacenou návštěvu.");
    b.poznamka = (poznamka || "").trim();
    b.uzavreno = state.now;
    setState(state, b, "DOKONCENA", "BARBER");
    return b;
  }

  // ------------------------------------------------------------------ timers (S-15)
  function dueItems(state) {
    const r = state.rules;
    const items = [];
    for (const b of state.bookings) {
      if (b.stav === "POTVRZENA") {
        const remindAt = b.zacatek - r.pripominkaPredH * HOUR;
        if (!b.pripominkaOdeslana && b.vytvoreno <= remindAt) items.push({ due: remindAt, kind: "REMINDER", ref: b, order: 1 });
        items.push({ due: b.zacatek + r.toleranceMin * MIN, kind: "NO_SHOW", ref: b, order: 3 });
      }
      if (b.stav === "CEKA_NA_ZALOHU") items.push({ due: b.lhutaZalohy, kind: "DEPOSIT_TIMEOUT", ref: b, order: 2 });
    }
    for (const o of state.offers) if (o.stav === "AKTIVNI") items.push({ due: o.platnostDo, kind: "OFFER_EXPIRED", ref: o, order: 4 });
    return items;
  }
  function applyItem(state, it) {
    const b = it.ref;
    switch (it.kind) {
      case "REMINDER": // S-09
        b.pripominkaOdeslana = true;
        sendMessage(state, { typ: "PRIPOMINKA", customerId: b.zakaznikId, bookingId: b.id, preferSms: true, predmet: `Připomínka: zítra ${fmtTime(b.zacatek)}`, text: `${describe(state, b)}. Nemůžete přijít? Změňte nebo zrušte rezervaci přes odkaz.`, akce: [{ kind: "manage", token: b.token, label: "Změnit nebo zrušit" }] });
        addEvent(state, b.id, b.stav, b.stav, "SYSTEM", "Odeslána připomínka");
        break;
      case "DEPOSIT_TIMEOUT": // S-06
        setState(state, b, "ZRUSENA_ZALOHA", "SYSTEM", "Záloha nezaplacena v lhůtě – slot uvolněn");
        sendMessage(state, { typ: "ZALOHA_PROPADLA", customerId: b.zakaznikId, bookingId: b.id, predmet: `Rezervace zrušena – ${b.kod}`, text: `${describe(state, b)}. Záloha nebyla zaplacena do ${fmtDateTime(b.lhutaZalohy)}, termín jsme uvolnili.` });
        break;
      case "NO_SHOW": // S-14
        if (b.zalohaStav === "ZAPLACENA") b.zalohaStav = "PROPADLA";
        setState(state, b, "NEDOSTAVIL", "SYSTEM", `Bez příchodu ${state.rules.toleranceMin} min po začátku${b.zalohaStav === "PROPADLA" ? ", záloha propadla" : ""}`);
        break;
      case "OFFER_EXPIRED":
        b.stav = "VYPRSELA";
        state.events.push({ id: nextId(state, "E"), bookingId: null, cas: state.now, zStavu: "AKTIVNI", doStavu: "VYPRSELA", aktor: "SYSTEM", text: `Nabídka ${b.id} vypršela – rezervace nevznikla` });
        break;
    }
  }
  function advanceTo(state, target) {
    if (target < state.now) throw err("Simulovaný čas nelze vracet zpět.");
    const done = [];
    for (let guard = 0; guard < 10000; guard++) {
      const items = dueItems(state).filter((i) => i.due <= target);
      if (!items.length) break;
      items.sort((a, b) => a.due - b.due || a.order - b.order);
      const it = items[0];
      state.now = Math.max(state.now, it.due);
      applyItem(state, it);
      done.push({ kind: it.kind, id: it.ref.id, cas: state.now });
    }
    state.now = target;
    return done;
  }
  function advanceMinutes(state, minutes) {
    return advanceTo(state, state.now + minutes * MIN);
  }

  // ------------------------------------------------------------------ rules (FR-23)
  function updateRules(state, patch) {
    const next = { ...state.rules };
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in DEFAULT_RULES)) continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw err(`Neplatná hodnota pro „${k}“.`);
      next[k] = n;
    }
    if (next.prahNoShowVyssi < next.prahNoShowNizsi) throw err("Vyšší práh nedostavení se nesmí být menší než nižší.");
    state.rules = next;
    state.events.push({ id: nextId(state, "E"), bookingId: null, cas: state.now, zStavu: null, doStavu: null, aktor: "PROVOZOVATEL", text: "Pravidla upravena" });
    return next;
  }

  // ------------------------------------------------------------------ metrics (FR-22, kap. 7.3)
  function metrics(state, year, month) {
    const from = at(year, month, 1);
    const to = month === 12 ? at(year + 1, 1, 1) : at(year, month + 1, 1);
    const inMonth = state.bookings.filter((b) => b.zacatek >= from && b.zacatek < to);
    const counted = inMonth.filter((b) => !["ZMENENA", "ZRUSENA_ZALOHA"].includes(b.stav));
    const happened = counted.filter((b) => ["DOKONCENA", "ZAPLACENA", "PRITOMEN", "NEDOSTAVIL"].includes(b.stav));
    const noShows = counted.filter((b) => b.stav === "NEDOSTAVIL");
    const late = counted.filter((b) => b.stav === "ZRUSENA" && /^POZDE/.test(b.stornoVysledek || ""));
    const lateUnsold = late.filter((b) => !state.bookings.some((o) => o.id !== b.id && o.barberId === b.barberId && ["DOKONCENA", "ZAPLACENA", "PRITOMEN", "POTVRZENA", "CEKA_NA_ZALOHU"].includes(o.stav) && overlaps(o.zacatek, o.konec, b.zacatek, b.konec)));
    const confirmed = counted.filter((b) => b.potvrzeno != null);
    const changesCancels = inMonth.filter((b) => b.stav === "ZMENENA" || b.stav === "ZRUSENA");
    const pct = (a, b) => (b ? (100 * a) / b : null);
    return {
      celkem: counted.length,
      probehlo: happened.length,
      nedostaveni: noShows.length,
      podilNedostaveni: pct(noShows.length, happened.length),
      pozdniZruseni: late.length,
      podilPozdnichZruseni: pct(late.length, counted.length),
      prazdneSloty: noShows.length + lateUnsold.length,
      podilOnline: pct(counted.filter((b) => b.kanal === "ONLINE").length, counted.length),
      dobaPotvrzeniMin: confirmed.length ? confirmed.reduce((s, b) => s + (b.potvrzeno - b.vytvoreno) / MIN, 0) / confirmed.length : null,
      odpovedPoZmene: pct(changesCancels.filter((b) => b.odpovedOdeslana).length, changesCancels.length),
      zmenZruseni: changesCancels.length,
      trzbaKc: state.payments.filter((p) => { const b = booking(state, p.rezervaceId); return b && b.zacatek >= from && b.zacatek < to; }).reduce((s, p) => s + p.castkaKc, 0),
    };
  }

  // ------------------------------------------------------------------ queries
  function dayBookings(state, dayMs) {
    const d0 = startOfDay(dayMs);
    return state.bookings.filter((b) => b.zacatek >= d0 && b.zacatek < d0 + DAY && b.stav !== "ZMENENA").sort((a, b) => a.zacatek - b.zacatek || a.barberId.localeCompare(b.barberId));
  }
  function slotsForDay(state, dayMs) {
    const oh = openingFor(state, startOfDay(dayMs) + 12 * HOUR);
    if (!oh) return [];
    const out = [];
    for (let t = oh.open; t < oh.close; t += state.gridMin * MIN) out.push(t);
    return out;
  }

  // FR-11: kalendářní pozvánka (.ics)
  function icsFor(state, b) {
    const f = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const s = service(state, b.sluzbaId);
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Barbershop prototyp//CS", "BEGIN:VEVENT", `UID:${b.kod}@barbershop-prototyp`, `DTSTAMP:${f(state.now)}`, `DTSTART:${f(b.zacatek)}`, `DTEND:${f(b.konec)}`, `SUMMARY:${s.nazev} – barbershop`, `DESCRIPTION:Rezervace ${b.kod}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  }

  // ------------------------------------------------------------------ seed data
  function emptyState(now) {
    return {
      version: 1,
      now,
      seq: {},
      rules: { ...DEFAULT_RULES },
      gridMin: 20,
      hours: { 0: null, 1: [9, 19], 2: [9, 19], 3: [9, 19], 4: [9, 19], 5: [9, 19], 6: [9, 13] },
      services: [
        { id: "S1", nazev: "Střih", delkaMin: 40, cenaKc: 500 },
        { id: "S2", nazev: "Střih + úprava vousů", delkaMin: 60, cenaKc: 700 },
        { id: "S3", nazev: "Úprava vousů", delkaMin: 20, cenaKc: 300 },
      ],
      barbers: [
        { id: "B1", jmeno: "Lukáš", aktivni: true },
        { id: "B2", jmeno: "Marek", aktivni: true },
      ],
      customers: [],
      bookings: [],
      offers: [],
      payments: [],
      messages: [],
      waitlist: [],
      events: [],
    };
  }

  const SEED_CUSTOMERS = [
    ["Jan Dvořák", "jan.dvorak@example.com", "+420 700 000 101"],
    ["Martin Novák", "martin.novak@example.com", "+420 700 000 102"],
    ["Ondřej Svoboda", "ondrej.svoboda@example.com", "+420 700 000 103"],
    ["Petr Veselý", "petr.vesely@example.com", "+420 700 000 104"],
    ["Filip Horák", "filip.horak@example.com", "+420 700 000 105"],
    ["David Kučera", "david.kucera@example.com", "+420 700 000 106"],
    ["Michal Pokorný", "michal.pokorny@example.com", "+420 700 000 107"],
    ["Daniel Beneš", "daniel.benes@example.com", "+420 700 000 108"],
    ["Matěj Fiala", "matej.fiala@example.com", "+420 700 000 109"],
    ["Roman Šimek", "roman.simek@example.com", "+420 700 000 110"],
    ["Karel Urban", "", "+420 700 000 111"],
    ["Josef Doležal", "josef.dolezal@example.com", "+420 700 000 112"],
    ["Vít Kolář", "vit.kolar@example.com", "+420 700 000 113"],
    ["Patrik Krejčí", "patrik.krejci@example.com", "+420 700 000 114"],
    ["Šimon Zeman", "simon.zeman@example.com", "+420 700 000 115"],
    ["Tadeáš Holub", "tadeas.holub@example.com", "+420 700 000 116"],
  ];

  function seedBooking(state, { cust, sluzbaId, barberId, zacatek, kanal, stav, vytvoreno, stornoVysledek, zalohaKc = 0, zalohaStav = "NEVYZADOVANA", pripominkaOdeslana = true, potvrzenoPo = 0 }) {
    const s = service(state, sluzbaId);
    const id = nextId(state, "R");
    const b = {
      id, kod: id, zakaznikId: cust.id, sluzbaId, barberId, zacatek, konec: zacatek + s.delkaMin * MIN, kanal, stav,
      cenaKc: s.cenaKc, zalohaKc, zalohaStav, lhutaZalohy: null, token: randomToken(), vytvoreno, potvrzeno: vytvoreno + potvrzenoPo * MIN,
      pripominkaOdeslana, prichod: stav === "DOKONCENA" ? zacatek - 5 * MIN : null, stornoVysledek: stornoVysledek || null,
      puvodniId: null, nahrazenaId: null, odpovedOdeslana: stav === "ZRUSENA" || stav === "ZMENENA", poznamka: "", podminky: null, ukazkova: true,
    };
    state.bookings.push(b);
    if (stav === "DOKONCENA") state.payments.push({ id: nextId(state, "P"), rezervaceId: id, typ: "DOPLATEK", castkaKc: s.cenaKc, zpusob: id.endsWith("3") ? "HOTOVE" : "KARTA", cas: zacatek + s.delkaMin * MIN });
    return b;
  }

  function createSeedState() {
    const st = emptyState(at(2026, 12, 14, 8, 30));
    SEED_CUSTOMERS.forEach(([jmeno, email, telefon]) => st.customers.push({ id: nextId(st, "Z"), jmeno, email, telefon, souhlasZpravy: true, vytvoreno: at(2026, 10, 1) }));
    const C = (i) => st.customers[i];
    // Listopad 2026 – ukázková historie pro metriky (pilotní měsíc TO-BE)
    const slotsWeek = [["B1", 9, 0], ["B2", 10, 0], ["B1", 11, 0], ["B2", 13, 0], ["B1", 14, 0], ["B2", 15, 0], ["B1", 16, 0]];
    const slotsSat = [["B1", 9, 0], ["B2", 9, 0], ["B1", 10, 20]];
    const svcPattern = ["S1", "S1", "S2", "S1", "S3"];
    let i = 0;
    let noShowNo = 0;
    for (let d = 1; d <= 30; d++) {
      const dayMs = at(2026, 11, d, 12);
      const dow = new Date(dayMs).getDay();
      if (dow === 0 || d === 17) continue; // neděle, 17. 11. státní svátek
      const slots = dow === 6 ? slotsSat : slotsWeek;
      for (const [bid, h, mi] of slots) {
        i++;
        const zacatek = at(2026, 11, d, h, mi);
        const kanal = i % 4 === 1 ? "TELEFON" : i % 9 === 4 ? "OSOBNE" : "ONLINE";
        let stav = "DOKONCENA";
        let storno = null;
        let custIdx = 3 + (i % 13);
        if (i % 19 === 7) {
          stav = "NEDOSTAVIL";
          noShowNo++;
          custIdx = noShowNo <= 2 ? 0 : noShowNo === 3 ? 1 : custIdx;
        } else if (i % 41 === 20) {
          stav = "ZRUSENA";
          storno = "POZDE_HISTORIE";
        } else if (i % 29 === 3) {
          stav = "ZRUSENA";
          storno = "VCAS";
        } else if (i % 53 === 10) {
          stav = "ZMENENA";
        }
        if (custIdx === 0 && stav !== "NEDOSTAVIL") custIdx = 4;
        if (custIdx === 1 && stav !== "NEDOSTAVIL") custIdx = 5;
        const deposit = i % 23 === 5;
        seedBooking(st, { cust: C(custIdx), sluzbaId: svcPattern[i % 5], barberId: bid, zacatek, kanal, stav, vytvoreno: zacatek - (2 + (i % 8)) * DAY, stornoVysledek: storno, zalohaKc: deposit ? 100 : 0, zalohaStav: deposit ? (stav === "NEDOSTAVIL" ? "PROPADLA" : "ZAPLACENA") : "NEVYZADOVANA", potvrzenoPo: deposit ? 35 : kanal === "ONLINE" ? 0 : 1 });
        if (i === 20) {
          // pozdně zrušený slot znovu obsazen zákazníkem z čekací listiny
          seedBooking(st, { cust: C(14), sluzbaId: "S1", barberId: bid, zacatek, kanal: "ONLINE", stav: "DOKONCENA", vytvoreno: zacatek - 2 * HOUR });
        }
      }
    }
    // Prosinec – aktuální rezervace (dnes je po 14. 12. 2026, 8:30)
    const dec = [
      [3, "S1", "B1", at(2026, 12, 14, 12, 0), "ONLINE"],
      [4, "S2", "B2", at(2026, 12, 14, 13, 0), "TELEFON"],
      [5, "S3", "B1", at(2026, 12, 14, 15, 0), "ONLINE"],
      [6, "S1", "B2", at(2026, 12, 14, 16, 0), "ONLINE"],
      [7, "S1", "B1", at(2026, 12, 15, 9, 0), "ONLINE"],
      [8, "S1", "B1", at(2026, 12, 15, 10, 0), "ONLINE"],
      [9, "S2", "B2", at(2026, 12, 15, 10, 0), "OSOBNE"],
      [10, "S2", "B1", at(2026, 12, 15, 13, 0), "TELEFON"],
      [11, "S1", "B2", at(2026, 12, 16, 11, 0), "ONLINE"],
    ];
    dec.forEach(([ci, sid, bid, z, k]) => seedBooking(st, { cust: C(ci), sluzbaId: sid, barberId: bid, zacatek: z, kanal: k, stav: "POTVRZENA", vytvoreno: at(2026, 12, 5, 18), pripominkaOdeslana: z - DAY <= st.now }));
    // Čekací listina na dnešek
    st.waitlist.push({ id: nextId(st, "W"), zakaznikId: C(2).id, datum: "2026-12-14", sluzbaId: "S1", stav: "AKTIVNI", vytvoreno: at(2026, 12, 13, 20) });
    st.events.push({ id: nextId(st, "E"), bookingId: null, cas: st.now, zStavu: null, doStavu: null, aktor: "SYSTEM", text: "Načtena ukázková data (listopad 2026 a prosinec 2026)" });
    return st;
  }

  const api = {
    MIN, HOUR, DAY, BLOCKING, STATE_LABELS, STORNO_LABELS, CHANNEL_LABELS, REASON_LABELS, DEFAULT_RULES,
    at, startOfDay, dayKey, parseDayKey, fmtDate, fmtTime, fmtDateTime, fmtKc,
    service, barber, customer, booking, bookingByToken, offer,
    findCustomer, upsertCustomer, customerHistory,
    evaluateConditions, evaluateStorno,
    checkAvailability, findAlternatives,
    requestBooking, acceptOffer, payDeposit, changeBooking, cancelBooking, joinWaitlist,
    canMarkArrival, markArrival, amountDue, takePayment, closeVisit,
    advanceTo, advanceMinutes, dueItems,
    updateRules, metrics, dayBookings, slotsForDay, icsFor,
    emptyState, createSeedState,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window !== "undefined" ? window : globalThis);
