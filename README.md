# Barbershop – rezervační systém (prototyp TO-BE)

Spustitelný prototyp k úloze **Ú6** předmětu OMO1. Aplikace podporuje cílový proces
„Rezervace a obsluha zákazníka v barbershopu“ (model TO-BE) a je postavená podle
analytického zadání z **Ú5** (`docs/Zadani_aplikace_U5.pdf`).

**Autoři:** Bohdan Jakubyšyn, Vojtěch Kocourek

## Spuštění

- **Online:** GitHub Pages (odkaz v popisu repozitáře).
- **Lokálně:** stačí otevřít `index.html` v Chrome, Edge nebo Firefoxu. Nic se neinstaluje a nepotřebuje to server.

Data se ukládají jen v prohlížeči (`localStorage`). Tlačítko **Obnovit ukázková data**
vrátí výchozí stav: simulovaný čas **po 14. 12. 2026 8:30**, dva barbeři, tři služby,
ukázková historie za listopad 2026 a rezervace na 14.–16. 12.

E-mail, SMS a platební brána jsou **simulované**: odeslané zprávy jsou v záložce **Systém**
a jejich tlačítka představují odkazy, na které by klikl zákazník. Časovače procesu
(připomínka 24 h, lhůta zálohy 2 h, tolerance 15 min, platnost nabídky 24 h) se spouští
posunem **simulovaného času** v horní liště.

## Demo scénář (cca 4 minuty)

**Happy path**
1. *Zákazník* → online rezervace: Střih, Kdokoliv, 14. 12. 2026, 9:40, jméno a e-mail, souhlas → **Rezervace potvrzena** (DMN: bez zálohy).
2. *Systém* → zpráva „Rezervace potvrzena“ s odkazem pro správu.
3. **+1 h** → plánovač pošle připomínku rezervaci na zítřek.
4. *Barber* → u rezervace 9:40 **Označit příchod** → **Přijmout platbu** → **Uzavřít návštěvu** → stav *Dokončena*.

**Výjimky**
- *Obsazený termín:* rezervace na 15. 12. 10:00 (Kdokoliv) → nabídka **3 nejbližších termínů** → výběr → potvrzeno.
- *Záloha a nedostavení se:* rezervace pro `jan.dvorak@example.com` (2× nedostavení) na dnešek 10:00 → DMN vyžádá **zálohu 200 Kč** → zaplatit (simulace) → **+1 h** → v 10:15 systém sám nastaví **Nedostavil se**, záloha propadá.
- *Pozdní zrušení:* Moje rezervace → kód `R-0154` + `petr.vesely@example.com` → Zrušit → výsledek DMN *pozdní zrušení*, potvrzení zákazníkovi a zpráva zájemci z čekací listiny.

## Vazba na model TO-BE

| Úkol v TO-BE | Kde v aplikaci | Zadání Ú5 |
|---|---|---|
| Online požadavek na rezervaci | Zákazník → Online rezervace | UC-01, FR-01 |
| Zadat rezervaci přímo do aplikace *(User Task)* | Barber → Nová rezervace | UC-02, FR-02 |
| Automaticky ověřit dostupnost | `checkAvailability` (S-01) | FR-03 |
| Automaticky nabídnout 3 nejbližší termíny / Čekat na výběr | `findAlternatives`, `acceptOffer` (S-02) | UC-03, FR-04–05 |
| Určit podmínky rezervace (DMN) | `evaluateConditions` (S-03) | FR-06 |
| Vyžádat zálohu / Čekat na úhradu / Uvolnit slot | `payDeposit`, plánovač (S-04–S-06) | UC-04, FR-07–08 |
| Zablokovat slot, Odeslat potvrzení | `createBookingFromSlot`, `confirmBooking` (S-07–S-08) | FR-09–10 |
| Připomínka 24 h před termínem | plánovač (S-09) | FR-12 |
| Žádost o změnu / Uvolnit původní slot | `changeBooking` (S-10) | UC-05, FR-13 |
| Žádost o zrušení / Storno (DMN) / Potvrdit zrušení ∥ čekací listina | `cancelBooking` (S-11–S-13) | UC-05, FR-14–16 |
| Označit příchod *(User Task)* / Tolerance 15 min | Barber → Označit příchod, plánovač (S-14) | UC-06, FR-18–19 |
| Přijmout platbu, Uzavřít návštěvu *(User Tasky)* | Barber → Přijmout platbu, Uzavřít návštěvu | UC-07, FR-20–21 |
| Vyhodnotit metriky, Upravit pravidla *(User Tasky)* | Provozovatel | UC-08, FR-22–23 |

V rozhraní je u každé části drobně uvedeno ID úkolu nebo případu užití.

## Struktura

```
index.html          rozhraní (4 role v záložkách)
css/style.css       vzhled
js/core.js          doménová logika: stavy, DMN, plánovač časovačů, metriky (bez UI)
js/app.js           uživatelské rozhraní
tests/core.test.js  24 automatických testů pojmenovaných podle akceptačních kritérií AK-01…AK-22
docs/               zadání Ú5, model TO-BE (.bpmn, .dmn)
```

## Testy

Vyžaduje Node.js 18 nebo novější:

```
npm test
```

## Nasazení na GitHub Pages

1. Nahrajte obsah složky do nového repozitáře na GitHubu (např. `barbershop-rezervace`).
2. *Settings → Pages → Build and deployment → Source: Deploy from a branch*, větev `main`, složka `/ (root)` → **Save**.
3. Za 1–2 minuty bude aplikace na adrese `https://<uživatel>.github.io/barbershop-rezervace/`.

## Omezení prototypu

- Bez serveru a přihlašování: role se přepínají záložkami, token pro správu rezervace má 8 znaků (v zadání je pro produkci ≥ 128 bit, NFR-04).
- Externí brány jsou simulované, data jsou jen v jednom prohlížeči.
- Číselníky (služby, barbeři, otevírací doba) jsou jen ke čtení.

Prototyp vznikl s pomocí AI (Claude, Anthropic). Postup ověření popisuje protokol k Ú6.
