# CLAUDE.md – Winsol Klachtenanalyse

Context voor Claude (en voor wie het project op een nieuwe pc oppikt).
**Deze repo is publiek**: zet hier nooit wachtwoorden, peppers, tokens, klantdata, AS400-verbindingsgegevens of SQL.
De volledige (vertrouwelijke) documentatie staat enkel lokaal in de projectmap: `README.md`, `DATA_OPHALEN.md`, `PRODUCTINFO_QUERIES.md` (uitgesloten via `.gitignore`).

Werk en communiceer in het **Nederlands**.

## Wat de app doet

Online tool om de klachten uit WinPro (AS400) te analyseren, met de verkoop ernaast.

- Tabbladen **Klachten** (filters, KPI's, evolutie, top-lijsten, klachtenlijst, Excel- en PDF-export), **Financieel** (NTR-kost tegenover verkochte orders en omzet) en **Producten** (productkenmerken, verkoopmix, klachtratio per kenmerk).
- Filters o.a.: periode, productgroep › product › subproduct (getrapt), TREE, NTR, foutcode, klant, status, VT, regio, actie, vervolg, webshop/diversen (Meetellen / Weglaten / Enkel deze).
- UI in 6 talen (NL/FR/EN/DE/ES/IT). Namen uit de AS400 worden niet vertaald.
- **Alle berekeningen gebeuren in de browser.** De Worker bewaart enkel login, gebruikers en de data als gzip-blokken.
- Rollen: `admin` (alles + opladen), `user` (alles), `sales` (eigen VT-nummers), `dir` (eigen VT + verkopers van dezelfde regio).

## Waar de code staat

| Wat | Waar |
|---|---|
| Code (frontend + worker) | GitHub: <https://github.com/Winsol-Belgie/klachtenanalyse> (branch `main`) |
| Lokale werkmap (git-checkout) | `C:\Users\gwennv\OneDrive - WINSOL\_Gwenn\DOCS\AI\KLACHTEN\APP` |
| Data, Excel-queries, conversietabellen | `...\DOCS\AI\KLACHTEN\TOOL` (OneDrive, **nooit in git**) |
| Live frontend | <https://winsol-belgie.github.io/klachtenanalyse/> |
| Live worker | `https://klachtenanalyse.gwenn-vanthournout.workers.dev/` (staat als `API_URL` bovenaan `app.js`) |

### Bestanden

| Bestand | Rol |
|---|---|
| `index.html`, `styles.css` | pagina en huisstijl (zelfde stijl als Feedbackloop, Presentatievertaler, Meeting Report Generator) |
| `app.js` | inlezen Excel (admin), regels (dossiers, vervolgklachten), filters, grafieken, opladen/ophalen |
| `fin.js` | tab Financieel |
| `prod.js` | productkenmerken + tab Producten; ook het opladen van de productdata |
| `pf.js` | productindeling volgens `PRODUCTFILTER.xlsx` (rauwe AS400-codes → productgroep › product › subproduct) |
| `vk.js` | één verkoopbron (query P00_VERKOOP) voor alle tabbladen |
| `report.js` | PDF-rapport |
| `i18n.js`, `prod-i18n.js`, `info.js`, `info-i18n.js` | teksten en uitleg in 6 talen |
| `lib/` | Chart.js, SheetJS, jsPDF (lokaal meegeleverd) |
| `worker.js`, `wrangler.toml` | Cloudflare Worker (backend) |
| `scripts/hash-password.js` | wachtwoord-hash voor de eerste admin |

## Bouwen en publiceren

Er is geen build-stap: de frontend is statische HTML/JS.

**Nieuwe pc klaarzetten** (PowerShell, in de map `APP`):

```powershell
# Node.js en Git installeren; OneDrive laten synchroniseren
cd "C:\Users\gwennv\OneDrive - WINSOL\_Gwenn\DOCS\AI\KLACHTEN\APP"
git status                 # repo staat al in OneDrive; anders: git clone https://github.com/Winsol-Belgie/klachtenanalyse.git
npm install                # installeert wrangler (v4)
npx wrangler login         # aanmelden met het Cloudflare-account van de Winsol-tools
npx wrangler whoami        # controleren
```

**Frontend publiceren** (GitHub Pages, deploy from branch `main` / root, ±2 minuten):

```powershell
git add . ; git commit -m "beschrijving" ; git push
```

Gewijzigde `.js`- of `.css`-bestanden? Verhoog het versienummer `?v=JJJJMMDDUUMM` bij **alle** `<script>`/`<link>`-regels in `index.html`, anders laden browsers de oude versie.

**Worker publiceren** (Cloudflare, meteen actief): `npx wrangler deploy` (enkel nodig als `worker.js` of `wrangler.toml` wijzigt).

**Omgevingen**

- Productie: GitHub Pages + de Worker `klachtenanalyse` op het Cloudflare-account van de Winsol-tools (gratis plan).
- Lokaal: `npx wrangler dev` (Worker op `http://localhost:8787`) en de pagina via een lokale webserver op `http://localhost:…`; `app.js` schakelt dan automatisch naar localhost.
- Er is geen aparte staging-omgeving.

## Geheimen en instellingen (enkel namen)

| Naam | Soort | Waar |
|---|---|---|
| `PASSWORD_PEPPER` | Worker secret | `npx wrangler secret put PASSWORD_PEPPER`; waarde in de wachtwoordkluis (eigen pepper, niet die van de andere tools) |
| `KLACHTEN_KV` | KV-binding | `wrangler.toml` |
| `ALLOWED_ORIGIN` | Worker var (optioneel) | standaard `https://winsol-belgie.github.io` |
| `.dev.vars` | lokaal bestand voor `wrangler dev` | `PASSWORD_PEPPER`, `ALLOWED_ORIGIN="*"`; staat in `.gitignore` |
| Cloudflare-login | `npx wrangler login` | per pc |
| GitHub-schrijfrechten | Git Credential Manager | per pc |
| AS400 ODBC-DSN | Windows ODBC | nodig om de Excel-queries te verversen (naam in `DATA_OPHALEN.md`, lokaal) |

## Data

- Wekelijks (admin): `TOOL\KLACHTEN_DATA.xlsx` verversen (Gegevens › Alles vernieuwen) en in de tool opladen. Enkel gewijzigde blokken gaan naar KV.
- Productdata: `PRODUCTINFO_DATA.xlsm`, `VERKOOPSTATS.xlsm` (P00_VERKOOP, P00_PRODDATUM), `PRODUCTFILTER.xlsx`, `PRODUCTINFO_MOTOREN.xlsx` in `TOOL`, op te laden via de admin-kaart "Productkenmerken".
- Gereserveerde bloknummers in KV: `999999` sales BI, `999900–999998` productfamilies, `999800` productindeling (voor iedereen leesbaar), `999801` verkoop per klant, `999802` verkoopkubus.
- Marketing (codes 9, 960), binnenzonwering (PG 5) en code 0 worden overal weggelaten ("NIET TONEN" in `PRODUCTFILTER.xlsx`).

## Werkafspraken

- Wachten op een expliciete **GO** vóór grote fases; niets publiceren of versturen zonder akkoord.
- Nooit AS400-wachtwoorden vragen of typen.
- Nooit opladen, committen of uit Excel halen: netwerknamen/paswoorden (Casambi), klantnamen/referenties en vrije-tekstvelden, tenzij expliciet gevraagd; `ALLE_SO!.xlsx` nooit opladen.
- SQL-queries zonder afsluitende `;`.
- Bestanden verwijderen in OneDrive: eerst naar een map `_to_delete\`.
- Testen: Playwright met een gemockte API (`page.route` op `localhost:8787`).

## Waar we gebleven waren (december 2026)

Laatste commits: één verkoopbron P00_VERKOOP voor alle tabbladen, productiedatum uit P00_PRODDATUM, werklijst pas na het laden. Alles staat op GitHub; de Worker is gedeployed.

P00_VERKOOP is gecontroleerd tegen WinPro Cijfers (voorfacturatie): buitenzonwering klopt op ±0,5 %. Ramen (1A, 1B), balustrades (6) en diversen (9) wijken af van BI, waarschijnlijk omdat P00 de volledige omzet van een order in de maand van de eerste boeking zet.

**Openstaand**

1. Beslissen: omzet per boekingsmaand verdelen (query + `vkBuild` in `vk.js`), zodat ramen en balustrades per maand kloppen met WinPro; orders/stuks blijven per order volgens de telregel.
2. Uitzoeken waarom het aantal stuks in P00_VERKOOP vanaf 2024 sterk daalt.
3. Data visueel maken (grafieken/dashboards).
4. Gedetailleerde uitleg van de app met een visueel overzicht van de datastroom.
5. Optioneel: PDF-rapport voor de tab Producten.
6. Firmadekking INDJ nakijken als er verschillen opduiken; werklijst-items van de productindeling opvolgen.
7. Later (AI): TREE retroactief invullen, klacht-op-klacht uit de tekst afleiden, trendanalyse, AI-toggle (WinPro-data vs AI-versie, elke AI-ingreep gevlagd).
8. Later (data): verkoopprijzen hoofdorders, plaatser per klacht, leverancier per component, registratiekwaliteit per behandelaar, wekelijkse signalering, koppeling met productie (JARVIS).
