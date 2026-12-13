/* Winsol Klachtenanalyse – één verkoopbron (query P00_VERKOOP, verkoopstatistiek PFSTABO)
 *
 * Alle tabbladen rekenen met dezelfde verkoop, na de productindeling (pf.js):
 *   - een order telt als verkocht als netto stuks > 0 én netto omzet > 0 (per order × artikelgroep), in de maand van de eerste boeking;
 *   - de omzet is die van ALLE orders (ook credit- en correctieorders), zodat het totaal gelijk blijft aan de voorfacturatie;
 *   - geannuleerde orders (netto 0 stuks) en creditorders (omzet ≤ 0) worden apart geteld, om de verschillen te kunnen tonen.
 * Omzet per BOEKINGSMAAND (december 2026): is de query P00_OMZET_MAAND aanwezig, dan wordt de omzet van orders met boekingen in meerdere maanden
 *   verdeeld over de maanden waarin ze geboekt is (netto per maand, zoals WinPro Cijfers › voorfacturatie). Orders, stuks, geannuleerd en credit
 *   blijven in de maand van de eerste boeking (telregel). Zonder P00_OMZET_MAAND geldt de oude regel: alle netto omzet in de eerste boekingsmaand.
 * De vroegere bronnen (BI-voorfacturatie: query 6, 7 en 9) blijven bewaard en worden ernaast getoond (Financieel › Bronnen).
 *
 * Opslag:
 *   999802  { vk: { sp, spp, years, pn, pgn, at } }   verkoop per artikelgroep × maand (en per productiemaand) – admin/user
 *   999801  { vkk: { klant: [...] } }                   verkoop per klant (enkel klanten met klachten) – bron voor de VT-blokken
 *   VT-blokken: veld ksv = de verkoop van de klanten van die VT (ook voor verkopers en directeurs)
 * Rij = [jaar, maand, artikelgroep, productgroep, omzet, stuks, orders, –, –, geannuleerd, credit, product-ID]
 * Klant-rij = [jaar, maand, artikelgroep, productgroep, omzet, orders, geannuleerd, credit, product-ID]
 */
'use strict';

const VK_VT = '999802', VKK_VT = '999801';
const VK_RESERVED = new Set(['999800', VKK_VT, VK_VT]);

function vkBuild(sheets, klanten) {
  const S = sheets.P00_VERKOOP; if (!S) return null;
  const H = Object.fromEntries(S.hdr.map((h, i) => [h, i]));
  const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
  // productgroep per artikelgroep/product: PRODUCTEN (opzoeklijsten) of L3_PRODUCTGROEPEN
  const pgOf = {}, pn = {}, pgn = {};
  const rowsOf = (s) => (s ? s.rows.map((r) => Object.fromEntries(s.hdr.map((h, i) => [h, r[i]]))) : []);
  for (const r of rowsOf(sheets.L3_PRODUCTGROEPEN)) { const a = n(r.ARTGROEP); const pg = String(r.PRODUCTGROEP ?? '').trim(); if (a && pg && !pgOf[a]) pgOf[a] = pg; if (pg) pgn[pg] = String(r.PG_NL ?? '').trim(); }
  for (const r of rowsOf(sheets.PRODUCTEN || sheets.L2_PRODUCTEN)) { const c = n(r.PRODUCT_ID); if (!c) continue; pn[c] = String(r.NAAM_NL ?? '').trim(); const pg = String(r.PRODUCTGROEP ?? '').trim(); if (pg) { pgOf[c] = pg; if (r.PRODUCTGROEP_NAAM) pgn[pg] = String(r.PRODUCTGROEP_NAAM).trim(); } }
  // 1. per order × artikelgroep, één firma (W > B > H > A, zoals bij de productdata)
  const PR = { W: 1, B: 2, H: 3, I: 4, A: 5 }; // A = ACDJ (nieuwe firma sinds de split in Business units): laagste voorrang, zodat orders die ook in W/B/H staan niet dubbel tellen
  const best = new Map();
  for (const r of S.rows) {
    const o = n(r[H.ORDERNR]), ag = n(r[H.ARTGROEP]); if (!o || !ag) continue;
    const k = o + '|' + ag, pr = PR[String(r[H.BRON] ?? '').trim()] || 9;
    const cur = best.get(k); if (cur && cur.pr <= pr) continue;
    best.set(k, { pr, r });
  }
  // omzet per boekingsmaand (enkel orders met boekingen in meerdere maanden): sleutel order|artikelgroep|bron -> Map(jjjjmm -> omzet)
  const omm = new Map();
  if (sheets.P00_OMZET_MAAND) {
    const M = sheets.P00_OMZET_MAAND, MH = Object.fromEntries(M.hdr.map((h, i) => [h, i]));
    for (const r of M.rows) {
      const o = n(r[MH.ORDERNR]), a = n(r[MH.ARTGROEP]), ym = n(r[MH.BOEKMAAND]); if (!o || !a || ym < 201901) continue;
      const k = o + '|' + a + '|' + String(r[MH.BRON] ?? '').trim();
      let mp = omm.get(k); if (!mp) omm.set(k, (mp = new Map()));
      mp.set(ym, (mp.get(ym) || 0) + n(r[MH.OMZET]));
    }
  }
  let ommUsed = 0;
  // productiedatum: kolom PRODUCTIEDATUM, of de aparte query P00_PRODDATUM (order → datum)
  const pd = new Map();
  if (H.PRODUCTIEDATUM == null && sheets.P00_PRODDATUM) {
    const D = sheets.P00_PRODDATUM, DH = Object.fromEntries(D.hdr.map((h, i) => [h, i]));
    for (const r of D.rows) { const o = n(r[DH.ORDERNR]), v = n(r[DH.PRODUCTIEDATUM]); if (o && v >= 1010000 && !pd.has(o)) pd.set(o, v); }
  }
  // 2. optellen
  const sp = new Map(), spp = new Map(), kl = {}, years = {};
  const add = (map, key, base, om, st, ok, an, cr) => {
    let e = map.get(key); if (!e) map.set(key, (e = base));
    e[4] += om; if (ok) { e[5] += st; e[6] += 1; } if (an) e[9] += 1; if (cr) e[10] += 1;
  };
  const ymd = (v) => { const x = n(v); return x > 19000101 ? [Math.floor(x / 10000), Math.floor(x / 100) % 100] : null; };
  const dmy = (v) => { const x = Math.round(n(v)); if (x < 1010000) return null; const y = x % 10000, m = Math.floor(x / 10000) % 100; return y > 1990 && m >= 1 && m <= 12 ? [y, m] : null; };
  for (const { r } of best.values()) {
    const ag = n(r[H.ARTGROEP]), pid = n(r[H.PRODUCT_ID]) || ag, st = n(r[H.STUKS_NETTO]), om = Math.round(n(r[H.OMZET_NETTO]) * 100) / 100;
    const d = ymd(r[H.EERSTE_BOEKING]); if (!d) continue;
    const ok = st > 0 && om > 0, an = st <= 0, cr = st > 0 && om <= 0;
    const pg = pgOf[ag] || pgOf[pid] || '';
    const bron = String(r[H.BRON] ?? '').trim();
    // omzet per boekingsmaand: [[jaar, maand, bedrag]]; de eerste boekingsmaand krijgt ook het afrondingsverschil met het ordertotaal
    let parts = [[d[0], d[1], om]];
    const mp = omm.get(n(r[H.ORDERNR]) + '|' + ag + '|' + bron);
    if (mp) {
      ommUsed++;
      const first = d[0] * 100 + d[1]; let sum = 0; parts = [];
      for (const [ym, v] of [...mp.entries()].sort((a, b) => a[0] - b[0])) { const x = Math.round(v * 100) / 100; sum += x; parts.push([Math.floor(ym / 100), ym % 100, x]); }
      const diff = Math.round((om - sum) * 100) / 100;
      const f = parts.find((p) => p[0] * 100 + p[1] === first);
      if (f) f[2] = Math.round((f[2] + diff) * 100) / 100; else parts.unshift([d[0], d[1], diff]);
    }
    for (const [py, pm, pv] of parts) {
      const isFirst = py === d[0] && pm === d[1];
      add(sp, `${py}|${pm}|${ag}|${pid}`, [py, pm, ag, pg, 0, 0, 0, null, null, 0, 0, pid], pv, isFirst ? st : 0, isFirst && ok, isFirst && an, isFirst && cr);
    }
    const p = H.PRODUCTIEDATUM != null ? dmy(r[H.PRODUCTIEDATUM]) : pd.size ? dmy(pd.get(n(r[H.ORDERNR]))) : null;
    if (p) add(spp, `${p[0]}|${p[1]}|${ag}|${pid}`, [p[0], p[1], ag, pg, 0, 0, 0, null, null, 0, 0, pid], om, st, ok, an, cr);
    const y = years[d[0]] || (years[d[0]] = [0, 0, 0, 0, 0]); if (ok) { y[0]++; y[1] += st; } if (an) y[3]++; if (cr) y[4]++;
    for (const [py, , pv] of parts) { const yy = years[py] || (years[py] = [0, 0, 0, 0, 0]); yy[2] += pv; }
    const key = `${bron}-${n(r[H.KLANTNR])}`;
    if (klanten && klanten.has(key)) {
      const m = kl[key] || (kl[key] = new Map());
      for (const [py, pm, pv] of parts) {
        const isFirst = py === d[0] && pm === d[1], kk = `${py}|${pm}|${ag}|${pid}`;
        let e = m.get(kk); if (!e) m.set(kk, (e = [py, pm, ag, pg, 0, 0, 0, 0, pid]));
        e[4] += pv; if (isFirst) { if (ok) e[5] += 1; if (an) e[6] += 1; if (cr) e[7] += 1; }
      }
    }
  }
  const round = (a) => { for (const x of a) x[4] = Math.round(x[4] * 100) / 100; return a; };
  const vkk = {}; for (const [k, m] of Object.entries(kl)) vkk[k] = round([...m.values()]);
  for (const v of Object.values(years)) v[2] = Math.round(v[2]);
  return { vk: { v: 1, at: new Date().toISOString(), sp: round([...sp.values()]), spp: round([...spp.values()]), years, pn, pgn, rows: best.size, omzetMaand: ommUsed > 0, omzetMaandOrders: ommUsed }, vkk };
}

// Verkoop van de klanten in een lijst klachten (voor het blok van één VT)
function vkKlantSubset(vkk, rows) {
  if (!vkk) return null; const out = {};
  for (const r of rows) if (vkk[r.klant] && !out[r.klant]) out[r.klant] = vkk[r.klant];
  return out;
}

// Een datablok ophalen zoals het online staat (eerst uit de browseropslag)
async function vkGetChunk(vt) {
  const c = META && META.chunks && META.chunks[vt]; if (!c) return null;
  const cached = await DB.get('c:' + vt);
  if (cached && cached.h === c.h) return cached.rows;
  const res = await apiBinary('chunk_get', { vt });
  const payload = JSON.parse(await gunzip(await res.arrayBuffer()));
  DB.set('c:' + vt, { h: c.h, rows: payload });
  return payload;
}

// Vergelijking van de bronnen (Financieel): orders en omzet volgens de telregel en volgens de BI-voorfacturatie
function vkSum(arr, R, match) {
  const s = { orders: 0, omzet: 0, annul: 0, credit: 0, n: 0 };
  if (!arr) return s;
  for (const x of arr) {
    const mi = x[0] * 12 + (x[1] - 1); if (mi < R.m0 || mi > R.m1 || !match(x)) continue;
    s.orders += x[6] || 0; s.omzet += x[4] || 0; s.annul += x[9] || 0; s.credit += x[10] || 0; s.n++;
  }
  return s;
}
