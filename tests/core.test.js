// Automatické testy doménové logiky – pojmenované podle akceptačních kritérií (AK) ze zadání Ú5.
// Spuštění: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/core.js");

const NOW = C.at(2026, 12, 14, 8, 30); // pondělí
const z = (n, extra = {}) => ({ jmeno: `Zákazník ${n}`, email: `z${n}@example.com`, telefon: `+420 700 100 ${String(n).padStart(3, "0")}`, souhlasZpravy: true, ...extra });
const fresh = () => C.emptyState(NOW);
const book = (st, n, start, extra = {}) => C.requestBooking(st, { zakaznik: z(n), sluzbaId: "S1", barberId: "B1", zacatek: start, kanal: "ONLINE", ...extra });
const msgs = (st, typ) => st.messages.filter((m) => m.typ === typ);
const noShowHistory = (st, n, count) => {
  // vytvoří zákazníkovi n nedostavení se v minulosti
  const cust = C.upsertCustomer(st, z(n));
  for (let i = 0; i < count; i++) {
    st.bookings.push({ id: `H-${n}-${i}`, kod: `H-${n}-${i}`, zakaznikId: cust.id, sluzbaId: "S1", barberId: "B2", zacatek: C.at(2026, 11, 2 + i, 9), konec: C.at(2026, 11, 2 + i, 9, 40), kanal: "ONLINE", stav: "NEDOSTAVIL", cenaKc: 500, zalohaKc: 0, zalohaStav: "NEVYZADOVANA", vytvoreno: C.at(2026, 10, 1), potvrzeno: C.at(2026, 10, 1) });
  }
  return cust;
};

test("AK-01 volný termín → potvrzená rezervace s kódem a potvrzení s odkazem", () => {
  const st = fresh();
  const r = book(st, 1, C.at(2026, 12, 17, 10));
  assert.equal(r.result, "CONFIRMED");
  assert.equal(r.booking.stav, "POTVRZENA");
  assert.match(r.booking.kod, /^R-\d{4}$/);
  const m = msgs(st, "POTVRZENI");
  assert.equal(m.length, 1);
  assert.equal(m[0].cas - r.booking.vytvoreno, 0, "potvrzení odejde okamžitě (≤ 1 min)");
  assert.equal(m[0].akce[0].kind, "manage");
  assert.equal(m[0].akce[0].token, r.booking.token);
});

test("AK-02 termín mimo provoz nebo v minulosti je odmítnut", () => {
  const st = fresh();
  assert.equal(book(st, 1, C.at(2026, 12, 20, 10)).reason, "MIMO_PROVOZ"); // neděle
  assert.equal(book(st, 1, C.at(2026, 12, 14, 18, 40)).reason, "MIMO_PROVOZ"); // 40min služba by končila 19:20
  assert.equal(book(st, 1, C.at(2026, 12, 14, 10, 10)).reason, "MIMO_PROVOZ"); // mimo mřížku 20 min
  assert.equal(book(st, 1, C.at(2026, 12, 11, 10)).reason, "MINULOST");
  assert.equal(st.bookings.length, 0);
});

test("AK-03 žádná dvojitá rezervace u stejného barbera", () => {
  const st = fresh();
  book(st, 1, C.at(2026, 12, 14, 10));
  const av = C.checkAvailability(st, { serviceId: "S1", start: C.at(2026, 12, 14, 10, 20), barberId: "B1" });
  assert.equal(av.ok, false);
  assert.equal(av.reason, "OBSAZENO");
  // „kdokoliv“ dostane druhého barbera
  assert.equal(C.checkAvailability(st, { serviceId: "S1", start: C.at(2026, 12, 14, 10, 20), barberId: null }).barberId, "B2");
});

test("AK-04 obsazený termín → nabídka přesně 3 nejbližších volných termínů", () => {
  const st = fresh();
  book(st, 1, C.at(2026, 12, 15, 10), { barberId: "B1" });
  C.requestBooking(st, { zakaznik: z(2), sluzbaId: "S2", barberId: "B2", zacatek: C.at(2026, 12, 15, 10), kanal: "ONLINE" });
  const req = C.at(2026, 12, 15, 10);
  const r = book(st, 3, req, { barberId: null });
  assert.equal(r.result, "OFFER");
  const t = r.offer.terminy;
  assert.equal(t.length, 3);
  const diffs = t.map((x) => Math.abs(x.zacatek - req));
  assert.deepEqual([...diffs].sort((a, b) => a - b), diffs, "seřazeno podle blízkosti");
  t.forEach((x) => assert.ok(C.checkAvailability(st, { serviceId: "S1", start: x.zacatek, barberId: x.barberId }).ok));
  assert.deepEqual(t.map((x) => C.fmtTime(x.zacatek)), ["9:20", "10:40", "9:00"]);
  assert.equal(msgs(st, "NABIDKA").length, 1);
});

test("AK-05 výběr z nabídky vytvoří rezervaci a nabídka je přijata", () => {
  const st = fresh();
  book(st, 1, C.at(2026, 12, 15, 10));
  const r = book(st, 2, C.at(2026, 12, 15, 10));
  const chosen = r.offer.terminy[1];
  const a = C.acceptOffer(st, r.offer.id, 1);
  assert.equal(a.result, "CONFIRMED");
  assert.equal(a.booking.zacatek, chosen.zacatek);
  assert.equal(r.offer.stav, "PRIJATA");
});

test("AK-06 nabídka bez výběru vyprší po 24 h a rezervace nevznikne", () => {
  const st = fresh();
  book(st, 1, C.at(2026, 12, 15, 10));
  const r = book(st, 2, C.at(2026, 12, 15, 10));
  C.advanceMinutes(st, 24 * 60);
  assert.equal(r.offer.stav, "VYPRSELA");
  assert.throws(() => C.acceptOffer(st, r.offer.id, 0), /neplatí/);
  assert.equal(st.bookings.filter((b) => b.zakaznikId === r.offer.zakaznikId).length, 0);
});

test("AK-07 rozhodovací tabulka Podmínky rezervace", () => {
  const R = C.DEFAULT_RULES;
  assert.equal(C.evaluateConditions(R, 2, 3).zalohaKc, 200);
  assert.equal(C.evaluateConditions(R, 1, 3).zalohaKc, 100);
  assert.equal(C.evaluateConditions(R, 0, 20).zalohaKc, 100);
  assert.equal(C.evaluateConditions(R, 0, 3).zalohaKc, 0);
  // a v celém toku podle historie zákazníka
  const st = fresh();
  noShowHistory(st, 9, 2);
  const r = book(st, 9, C.at(2026, 12, 16, 10));
  assert.equal(r.result, "DEPOSIT");
  assert.equal(r.booking.zalohaKc, 200);
});

test("AK-08 zaplacená záloha → potvrzeno, platba ZALOHA, potvrzení", () => {
  const st = fresh();
  noShowHistory(st, 9, 1);
  const r = book(st, 9, C.at(2026, 12, 16, 10));
  assert.equal(r.booking.stav, "CEKA_NA_ZALOHU");
  C.advanceMinutes(st, 60);
  C.payDeposit(st, r.booking.id);
  assert.equal(r.booking.stav, "POTVRZENA");
  assert.equal(r.booking.zalohaStav, "ZAPLACENA");
  assert.equal(st.payments.filter((p) => p.typ === "ZALOHA" && p.castkaKc === 100).length, 1);
  assert.equal(msgs(st, "POTVRZENI").length, 1);
});

test("AK-09 nezaplacená záloha po 2 h → zrušeno, slot volný, zákazník informován", () => {
  const st = fresh();
  noShowHistory(st, 9, 2);
  const start = C.at(2026, 12, 16, 10);
  const r = book(st, 9, start);
  assert.equal(C.checkAvailability(st, { serviceId: "S1", start, barberId: "B1" }).ok, false, "slot je během čekání držen");
  C.advanceMinutes(st, 120);
  assert.equal(r.booking.stav, "ZRUSENA_ZALOHA");
  assert.equal(C.checkAvailability(st, { serviceId: "S1", start, barberId: "B1" }).ok, true);
  assert.equal(msgs(st, "ZALOHA_PROPADLA").length, 1);
});

test("AK-10 připomínka přesně jednou 24 h předem; ne u rezervace vytvořené méně než 24 h předem", () => {
  const st = fresh();
  const a = book(st, 1, C.at(2026, 12, 17, 10)).booking; // 3 dny předem
  const b = book(st, 2, C.at(2026, 12, 14, 13, 20)).booking; // 5 h předem
  C.advanceTo(st, C.at(2026, 12, 16, 9, 59));
  assert.equal(msgs(st, "PRIPOMINKA").length, 0);
  C.advanceTo(st, C.at(2026, 12, 16, 10, 30));
  const rem = msgs(st, "PRIPOMINKA");
  assert.equal(rem.length, 1);
  assert.equal(rem[0].bookingId, a.id);
  assert.equal(rem[0].cas, C.at(2026, 12, 16, 10));
  assert.equal(rem[0].kanal, "SMS");
  assert.ok(!rem.some((m) => m.bookingId === b.id));
});

test("AK-11 změna na volný termín převezme zálohu, původní je Změněna", () => {
  const st = fresh();
  noShowHistory(st, 9, 1);
  const r = book(st, 9, C.at(2026, 12, 16, 10));
  C.payDeposit(st, r.booking.id);
  const ch = C.changeBooking(st, r.booking.token, { zacatek: C.at(2026, 12, 18, 14), barberId: null });
  assert.equal(ch.result, "CHANGED");
  assert.equal(r.booking.stav, "ZMENENA");
  assert.equal(ch.booking.stav, "POTVRZENA");
  assert.equal(ch.booking.zalohaStav, "ZAPLACENA");
  assert.equal(ch.booking.zalohaKc, 100);
  assert.equal(msgs(st, "ZMENA").length, 1);
  assert.equal(C.checkAvailability(st, { serviceId: "S1", start: C.at(2026, 12, 16, 10), barberId: "B1" }).ok, true, "původní slot uvolněn");
});

test("AK-12 změna na obsazený termín → nabídka, původní rezervace zůstává", () => {
  const st = fresh();
  const mine = book(st, 1, C.at(2026, 12, 16, 10)).booking;
  book(st, 2, C.at(2026, 12, 17, 10), { barberId: "B1" });
  const ch = C.changeBooking(st, mine.token, { zacatek: C.at(2026, 12, 17, 10), barberId: "B1" });
  assert.equal(ch.result, "OFFER");
  assert.equal(mine.stav, "POTVRZENA");
  const done = C.acceptOffer(st, ch.offer.id, 0);
  assert.equal(done.result, "CHANGED");
  assert.equal(mine.stav, "ZMENENA");
});

test("AK-13 zrušení včas se zaplacenou zálohou → vratka a potvrzení zrušení", () => {
  const st = fresh();
  noShowHistory(st, 9, 1);
  const r = book(st, 9, C.at(2026, 12, 14, 14));
  C.payDeposit(st, r.booking.id);
  C.advanceTo(st, C.at(2026, 12, 14, 9));
  const c = C.cancelBooking(st, r.booking.token);
  assert.equal(c.stornoVysledek, "VCAS");
  assert.equal(r.booking.stav, "ZRUSENA");
  assert.equal(r.booking.zalohaStav, "VRACENA");
  assert.equal(st.payments.filter((p) => p.typ === "VRATKA").length, 1);
  assert.equal(msgs(st, "ZRUSENI").length, 1);
});

test("AK-14 pozdní zrušení: se zálohou propadá, bez zálohy zápis do historie", () => {
  const st = fresh();
  noShowHistory(st, 9, 1);
  const withDep = book(st, 9, C.at(2026, 12, 14, 10)).booking;
  C.payDeposit(st, withDep.id);
  const noDep = book(st, 1, C.at(2026, 12, 14, 10), { barberId: "B2" }).booking;
  C.advanceTo(st, C.at(2026, 12, 14, 9));
  assert.equal(C.cancelBooking(st, withDep.token).stornoVysledek, "POZDE_PROPADA");
  assert.equal(withDep.zalohaStav, "PROPADLA");
  assert.equal(C.cancelBooking(st, noDep.token).stornoVysledek, "POZDE_HISTORIE");
  assert.equal(C.customerHistory(st, noDep.zakaznikId).pozdniZruseni, 1);
});

test("AK-15 po zrušení dostanou zprávu všichni zájemci z čekací listiny", () => {
  const st = fresh();
  const b = book(st, 1, C.at(2026, 12, 15, 11)).booking;
  C.joinWaitlist(st, { zakaznik: z(2), datum: "2026-12-15", sluzbaId: "S1" });
  C.joinWaitlist(st, { zakaznik: z(3), datum: "2026-12-15", sluzbaId: "S3" });
  C.joinWaitlist(st, { zakaznik: z(4), datum: "2026-12-16", sluzbaId: "S1" });
  const c = C.cancelBooking(st, b.token);
  assert.equal(c.oslovenych, 2);
  assert.equal(msgs(st, "CEKACI_LISTINA").length, 2);
  assert.equal(st.waitlist.filter((w) => w.stav === "OSLOVEN").length, 2);
});

test("AK-16 příchod lze označit do konce tolerance 15 min", () => {
  const st = fresh();
  const b = book(st, 1, C.at(2026, 12, 14, 10)).booking;
  C.advanceTo(st, C.at(2026, 12, 14, 10, 10));
  C.markArrival(st, b.id);
  assert.equal(b.stav, "PRITOMEN");
  const b2 = book(st, 2, C.at(2026, 12, 14, 11)).booking;
  C.advanceTo(st, C.at(2026, 12, 14, 11, 16));
  assert.throws(() => C.markArrival(st, b2.id));
});

test("AK-17 bez příchodu → Nedostavil se, záloha propadá, DMN to u další rezervace započte", () => {
  const st = fresh();
  noShowHistory(st, 9, 1);
  const r = book(st, 9, C.at(2026, 12, 14, 10));
  C.payDeposit(st, r.booking.id);
  C.advanceTo(st, C.at(2026, 12, 14, 10, 14));
  assert.equal(r.booking.stav, "POTVRZENA");
  C.advanceTo(st, C.at(2026, 12, 14, 10, 15));
  assert.equal(r.booking.stav, "NEDOSTAVIL");
  assert.equal(r.booking.zalohaStav, "PROPADLA");
  const next = book(st, 9, C.at(2026, 12, 16, 10));
  assert.equal(next.booking.zalohaKc, 200, "nyní 2 nedostavení → vyšší záloha");
});

test("AK-18 doplatek = cena − záloha, uzavření uloží záznam", () => {
  const st = fresh();
  noShowHistory(st, 9, 2);
  const r = C.requestBooking(st, { zakaznik: z(9), sluzbaId: "S2", barberId: "B1", zacatek: C.at(2026, 12, 14, 10), kanal: "ONLINE" });
  C.payDeposit(st, r.booking.id);
  C.advanceTo(st, C.at(2026, 12, 14, 9, 55));
  C.markArrival(st, r.booking.id);
  assert.equal(C.amountDue(r.booking), 500);
  const p = C.takePayment(st, r.booking.id, "KARTA");
  assert.equal(p.castka, 500);
  C.closeVisit(st, r.booking.id, "fade + vousy");
  assert.equal(r.booking.stav, "DOKONCENA");
  assert.equal(r.booking.poznamka, "fade + vousy");
  assert.deepEqual(st.payments.filter((x) => x.rezervaceId === r.booking.id).map((x) => x.typ), ["ZALOHA", "DOPLATEK"]);
});

test("AK-19 metriky odpovídají definicím (ukázková data listopad 2026)", () => {
  const st = C.createSeedState();
  const m = C.metrics(st, 2026, 11);
  const nov = st.bookings.filter((b) => b.zacatek >= C.at(2026, 11, 1) && b.zacatek < C.at(2026, 12, 1));
  const counted = nov.filter((b) => !["ZMENENA", "ZRUSENA_ZALOHA"].includes(b.stav));
  const happened = counted.filter((b) => ["DOKONCENA", "ZAPLACENA", "PRITOMEN", "NEDOSTAVIL"].includes(b.stav));
  assert.equal(m.celkem, counted.length);
  assert.equal(m.nedostaveni, counted.filter((b) => b.stav === "NEDOSTAVIL").length);
  assert.ok(Math.abs(m.podilNedostaveni - (100 * m.nedostaveni) / happened.length) < 1e-9);
  assert.ok(m.prazdneSloty < m.nedostaveni + m.pozdniZruseni, "znovu obsazený pozdně zrušený slot se nepočítá");
  assert.ok(m.podilOnline > 50 && m.podilOnline < 90);
  assert.equal(m.odpovedPoZmene, 100);
});

test("AK-20 změna pravidel platí pro další rezervaci; záporná hodnota se neuloží", () => {
  const st = fresh();
  noShowHistory(st, 9, 2);
  C.updateRules(st, { zalohaVyssi: 250 });
  assert.equal(book(st, 9, C.at(2026, 12, 16, 10)).booking.zalohaKc, 250);
  assert.throws(() => C.updateRules(st, { stornoLhutaH: -1 }));
  assert.equal(st.rules.stornoLhutaH, 3);
});

test("AK-21 rezervace barberem má kanál TELEFON a prochází stejnými kontrolami", () => {
  const st = fresh();
  const r = C.requestBooking(st, { zakaznik: { jmeno: "Telefonický zákazník", telefon: "+420 700 200 001", souhlasZpravy: true }, sluzbaId: "S3", barberId: null, zacatek: C.at(2026, 12, 14, 11), kanal: "TELEFON" });
  assert.equal(r.booking.kanal, "TELEFON");
  assert.equal(msgs(st, "POTVRZENI")[0].kanal, "SMS", "bez e-mailu jde potvrzení SMS");
  assert.equal(C.requestBooking(st, { zakaznik: { jmeno: "X", telefon: "+420 700 200 002", souhlasZpravy: true }, sluzbaId: "S1", barberId: null, zacatek: C.at(2026, 12, 13, 11), kanal: "TELEFON" }).reason, "MIMO_PROVOZ");
});

test("Validace formuláře: chybí kontakt nebo souhlas", () => {
  const st = fresh();
  assert.throws(() => C.requestBooking(st, { zakaznik: { jmeno: "Bez kontaktu", souhlasZpravy: true }, sluzbaId: "S1", zacatek: C.at(2026, 12, 15, 10) }), /e-mail nebo telefon/);
  assert.throws(() => C.requestBooking(st, { zakaznik: z(1, { souhlasZpravy: false }), sluzbaId: "S1", zacatek: C.at(2026, 12, 15, 10) }), /souhlasu/);
});

test("Plánovač je idempotentní a čas nejde vrátit", () => {
  const st = fresh();
  book(st, 1, C.at(2026, 12, 16, 10));
  C.advanceTo(st, C.at(2026, 12, 15, 12));
  const before = st.messages.length;
  C.advanceTo(st, C.at(2026, 12, 15, 12));
  assert.equal(st.messages.length, before);
  assert.throws(() => C.advanceTo(st, C.at(2026, 12, 15, 11)));
});

test("Ukázková data: Jan Dvořák má 2 nedostavení, Martin Novák 1", () => {
  const st = C.createSeedState();
  const jan = C.findCustomer(st, { email: "jan.dvorak@example.com" });
  const martin = C.findCustomer(st, { email: "martin.novak@example.com" });
  assert.equal(C.customerHistory(st, jan.id).nedostaveni12m, 2);
  assert.equal(C.customerHistory(st, martin.id).nedostaveni12m, 1);
});
