/* Winsol Klachtenanalyse – productindeling (conversietabel PRODUCTFILTER.xlsx)
 *
 * Zet de productcodes uit de AS400 (klachten, verkoop, productdata) om naar de indeling die de app toont:
 *   productgroep → PRODUCT (familie, niveau van de filter "Product") → SUBPRODUCT (type/uitvoering).
 * Tabbladen in PRODUCTFILTER.xlsx (beheer: Gwenn):
 *   PRODUCTGROEPEN   code, naam, tonen J/N
 *   PRODUCTFILTER    per product een rij met SUBPRODUCTCODE = X, daarna de subproducten; kolom WEBSHOP / DIVERSEN / ONDERDEEL
 *   SPECIALE REGELS  SAMENVOEGEN (→ DOEL), SPLITSEN (combi → tabblad SO! COMBI), VIA ORDER (product van het order),
 *                    OVERIG (→ "Overige <productgroep>"), NIET TONEN (telt nergens mee)
 *   SO! COMBI        per combi-order het aantal modules per type, TELLEN J/N
 * Opslag: één datablok onder het gereserveerde nummer 999800, voor alle gebruikers (geen gevoelige gegevens).
 * Zonder dat blok werkt de app zoals voordien (AS400-codes).
 */
'use strict';

const PF_VT = '999800';
const PF_COMBI_CODES = new Set([607, 675, 676, 677, 678, 679, 689, 690, 691, 692, 693, 694, 695, 696, 697, 698]);
let PF = null;          // { v, at, pg:{code:[naam,tonen]}, p:{code:{...}}, r:{code:[actie,doel,wd]}, combi:{order:{t:{code:n}, tel}} }
let PFW = null;         // werklijst (admin)

/* ───────────── Inlezen van PRODUCTFILTER.xlsx (admin) ───────────── */
function pfIsWorkbook(names) { const u = names.map((n) => n.toUpperCase()); return u.includes('PRODUCTFILTER') && u.includes('SPECIALE REGELS'); }
function pfParse(wb, XLSXlib) {
  const sheet = (name) => { const n = wb.SheetNames.find((x) => x.toUpperCase() === name); return n ? XLSXlib.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: true }) : null; };
  const S = (v) => String(v ?? '').trim();
  const code = (v) => { const s = S(v).replace(/\.0$/, ''); return /^\d+$/.test(s) ? String(Number(s)) : s.toUpperCase(); };
  const col = (hdr, re) => hdr.findIndex((h) => re.test(S(h).toUpperCase()));
  const pf = { v: 1, at: new Date().toISOString(), pg: {}, p: {}, r: {}, combi: {}, order: [] };
  // productgroepen
  const g = sheet('PRODUCTGROEPEN');
  if (g) { const h = g[0]; const ic = col(h, /^PRODUCTGROUPCODE|^PGC|^CODE/), inm = col(h, /^PRODUCTGROUP \(|^PRODUCTGROEP$|^PG\b|NAAM/), it = col(h, /^TONEN/);
    for (const r of g.slice(1)) { const c = S(r[ic]); if (!c) continue; pf.pg[c] = [S(r[inm]) || c, S(r[it]).toUpperCase() === 'N' ? 'N' : 'J']; } }
  // productfilter
  const f = sheet('PRODUCTFILTER'); if (!f) throw new Error('Tabblad PRODUCTFILTER ontbreekt.');
  { const h = f[0]; const ipg = col(h, /^PGC/), ipc = col(h, /^PRODUCTCODE/), ipn = col(h, /^PRODUCT$/), isc = col(h, /^SUBPRODUCTCODE/), isn = col(h, /^SUBPRODUCT$/), iwd = col(h, /WEBSHOP/);
    for (const r of f.slice(1)) {
      const pc = code(r[ipc]); if (!pc) continue;
      const sc = code(r[isc]); const pg = S(r[ipg]);
      if (sc === 'X' || !sc) { if (!pf.order.includes(pc)) pf.order.push(pc); const e = pf.p['P' + pc] || (pf.p['P' + pc] = { pg, pc, pn: S(r[ipn]) }); e.wd = S(r[iwd]).toUpperCase() === 'J' ? 1 : 0; continue; }
      pf.p[sc] = { pg, pc, pn: S(r[ipn]), sc, sn: S(r[isn]) };
    }
    for (const k of Object.keys(pf.p)) if (!k.startsWith('P')) { const P = pf.p['P' + pf.p[k].pc]; if (P && P.wd) pf.p[k].wd = 1; }
  }
  // speciale regels
  const s = sheet('SPECIALE REGELS'); if (!s) throw new Error('Tabblad SPECIALE REGELS ontbreekt.');
  { const h = s[0]; const ic = col(h, /^AS400-CODE|^CODE/), ia = col(h, /^ACTIE/), id = col(h, /^DOEL/), iwd = col(h, /WEBSHOP/);
    for (const r of s.slice(1)) { const c = code(r[ic]); if (c === '') continue; const a = S(r[ia]).toUpperCase(); if (!a) continue; pf.r[c] = [a, S(r[id]).toUpperCase().replace(/\.0$/, ''), S(r[iwd]).toUpperCase() === 'J' ? 1 : 0]; } }
  // SO! COMBI
  const cb = sheet('SO! COMBI');
  if (cb) { const h = cb[0]; const io = col(h, /^ORDERNR/), itel = col(h, /^TELLEN/);
    const tcols = h.map((x, i) => [i, (S(x).match(/\((\d+)\)/) || [])[1]]).filter((x) => x[1]);
    for (const r of cb.slice(1)) {
      const o = code(r[io]); if (!/^\d+$/.test(o)) break; // einde van de lijst (daaronder de gekoppelde orders)
      const t = {}; for (const [i, c] of tcols) { const n = Number(r[i]) || 0; if (n > 0) t[c] = n; }
      pf.combi[o] = { t, tel: itel >= 0 && S(r[itel]).toUpperCase() === 'N' ? 0 : 1 };
    } }
  return pf;
}

/* ───────────── Omzetten ───────────── */
const pfPgName = (pg) => (PF && PF.pg[pg] ? PF.pg[pg][0] : pg);
const pfOv = (pg) => ({ pg, prod: 'OV-' + pg, prodNaam: t('pfOverig', { pg: pfPgName(pg) }), sub: null, wd: 0 });
// Resultaat: { pg, prod, prodNaam, sub, wd } of { hide } of { via, pg } (via order) of { combi } ; unmapped = niet ingedeeld
function pfResolve(c, depth = 0) {
  c = String(c ?? '').trim(); if (!PF || depth > 5) return null;
  const R = PF.r[c];
  if (R) {
    const [a, d, wd] = R;
    if (a === 'NIET TONEN') return { hide: 1 };
    if (a === 'OVERIG') return { ...pfOv(d), wd };
    if (a === 'VIA ORDER') return { via: 1, pg: d, wd: 1 };
    if (a === 'SPLITSEN') { const fam = pfResolve('586', depth + 1) || pfOv('4S'); return { ...fam, sub: null, combi: 1, wd: fam.wd || wd }; }
    if (a === 'SAMENVOEGEN') { const x = pfResolve(d, depth + 1); return x ? { ...x, wd: x.wd || wd } : null; }
  }
  const s = PF.p[c]; if (s) { const P = PF.p['P' + s.pc] || {}; return { pg: s.pg, prod: s.pc, prodNaam: P.pn || s.pn, sub: s.sc, wd: s.wd || 0 }; }
  const p = PF.p['P' + c]; if (p) return { pg: p.pg, prod: p.pc, prodNaam: p.pn, sub: null, wd: p.wd || 0 };
  return null;
}
const pfSubName = (sc) => { const s = PF && PF.p[sc]; return s ? s.sn : String(sc); };
const PF_TYPE = { 586: 'CLASSIC', 606: 'CLIMATE', 605: 'COCOON', 626: 'CRYSTAL', 627: 'ORIGIN' };
function pfCombiSubs(order) { const c = PF && PF.combi[String(order)]; return c ? Object.keys(c.t) : null; }

// Subproduct(en) van het order van een klacht, via de verkoopstatistiek (productdata) en de lijst SO! COMBI
function pfSubsFromOrder(r, prod) {
  for (const o of [r.rootOrder, r.order, r.ntrOrder]) {
    if (!o) continue;
    const so = pfResolve('586');
    const cs = so && String(so.prod) === String(prod) ? pfCombiSubs(o) : null; if (cs && cs.length) return cs; // combi-lijst enkel voor SO!
    if (typeof PI === 'undefined' || !PI) continue;
    const l = PI.byOrder.get(Number(o)); if (!l) continue;
    for (const [, row] of l) {
      const x = pfResolve(row[4]) || pfResolve(row[3]);
      if (x && x.prod === prod) { if (x.combi) return ['COMBI']; if (x.sub) return [x.sub]; }
    }
  }
  return null;
}

// Wordt aangeroepen in applyData (na het laden, vóór de filters): klachten en verkoop omzetten.
function pfApply(data) {
  PFW = null;
  if (!PF || !data) return;
  const W = { codes: new Map(), combi: new Map(), mismatch: [] };
  // Familiecodes: artikelgroepen die in de verkoopstatistiek vooral andere types bevatten (bv. 586 SO!, 338 Solfix).
  // Een klacht op zo'n code zonder bruikbaar order krijgt geen subproduct (type onbekend).
  PF.fam = new Set(['338']);
  if (typeof PI !== 'undefined' && PI) {
    const c = new Map(); for (const f of PI.fams.values()) for (const row of f.u) { const e = c.get(row[3]) || [0, 0]; e[0]++; if (Number(row[4]) !== Number(row[3])) e[1]++; c.set(row[3], e); }
    for (const [ag, [n, other]] of c) if (other > n / 2) PF.fam.add(String(ag));
  }
  const miss = (c, naam, pg, what, n = 1, omzet = 0) => { const k = String(c); const e = W.codes.get(k) || { code: k, naam: naam || '', pg: pg || '', klachten: 0, verkoop: 0, omzet: 0 }; e[what] += n; e.omzet += omzet; W.codes.set(k, e); };
  // 1. klachten
  const keep = [];
  for (const r of data.rows) {
    if (r.pgA === undefined) Object.assign(r, { pgA: r.pg, pgNaamA: r.pgNaam, prodA: r.prod, prodNaamA: r.prodNaam });
    const code = r.prodK != null ? r.prodK : r.prodA;
    let x = pfResolve(code);
    if (!x) { miss(code, r.prodKNaam || r.prodNaamA, r.pgK || r.pgA, 'klachten'); x = { ...pfOv(r.pgA), nm: 1 }; }
    if (x.hide) continue;
    let wd = x.wd || 0;
    if (x.via) {
      const y = r.aVia === 'order' ? pfResolve(r.prodA) : null;
      x = y && !y.hide && !y.via ? y : pfOv(x.pg); wd = 1;
      if (y && y.hide) continue;
    }
    if (PF.pg[x.pg] && PF.pg[x.pg][1] === 'N') continue;
    let subs = x.combi ? (pfSubsFromOrder(r, x.prod) || ['COMBI']) : null;
    if (!subs) { const fo = pfSubsFromOrder(r, x.prod); subs = fo || (x.sub && !PF.fam.has(String(code)) ? [x.sub] : []); }
    r.pg = x.pg; r.pgNaam = pfPgName(x.pg); r.prod = String(x.prod); r.prodNaam = x.prodNaam; r.pfSubs = subs; r.pfWd = wd ? 1 : 0;
    keep.push(r);
  }
  data.rows = keep;
  // 2. verkoop: [jaar, maand, product, pg, omzet, aantal, orders] → product/pg omgezet, [7] = subproduct, [8] = webshop/diversen
  const S = data.sales;
  if (S) {
    const conv = (arr, count) => {
      if (!arr) return arr; const out = [];
      for (const x0 of arr) {
        // P00_VERKOOP: [2] = artikelgroep, [11] = product-ID (type); het type telt als het bij hetzelfde product hoort
        const x = x0.slice(); let y = pfResolve(x[2]);
        if (x[11] != null && Number(x[11]) !== Number(x[2])) { const yp = pfResolve(x[11]); if (yp && y && !yp.hide && !yp.via && !y.hide && !y.via && String(yp.prod) === String(y.prod)) y = yp; }
        if (!y) { if (count) miss(x[2], S.pn && S.pn[x[2]], x[3], 'verkoop', x[6] || 0, x[4] || 0); y = pfOv(x[3]); }
        if (y.hide) continue;
        if (y.via) y = { ...pfOv(y.pg), wd: 1 };
        if (PF.pg[y.pg] && PF.pg[y.pg][1] === 'N') continue;
        x[2] = String(y.prod); x[3] = y.pg; x[7] = y.combi ? 'COMBI' : y.sub || null; x[8] = y.wd ? 1 : 0;
        out.push(x);
      }
      return out;
    };
    S.prod = conv(S.prod, true); S.prodP = conv(S.prodP, false);
    if (S.klantP) for (const k of Object.keys(S.klantP)) S.klantP[k] = conv(S.klantP[k], false);
    if (S.bi && S.bi !== S) { // BI-voorfacturatie (vergelijking): zelfde indeling
      S.bi.prod = conv(S.bi.prod, false); S.bi.prodP = conv(S.bi.prodP, false);
      if (S.bi.klantP) for (const k of Object.keys(S.bi.klantP)) S.bi.klantP[k] = conv(S.bi.klantP[k], false);
    }
    S.pn = Object.assign({}, S.pn || {}); S.pgn = Object.assign({}, S.pgn || {});
    for (const k of Object.keys(PF.p)) { const e = PF.p[k]; S.pn[String(e.pc)] = (PF.p['P' + e.pc] || e).pn; }
    for (const pg of Object.keys(PF.pg)) { S.pgn[pg] = PF.pg[pg][0]; S.pn['OV-' + pg] = t('pfOverig', { pg: PF.pg[pg][0] }); }
  }
  // 3. werklijst (enkel admin): combi-orders uit de verkoopstatistiek die niet in de lijst staan
  if (typeof PI !== 'undefined' && PI) {
    for (const f of PI.fams.values()) for (const row of f.u) {
      const pid = Number(row[4]);
      if (!PF_COMBI_CODES.has(pid) && !(PF.r[String(pid)] && PF.r[String(pid)][0] === 'SPLITSEN')) continue;
      const o = String(row[0]); const c = PF.combi[o];
      if (!c) { const e = W.combi.get(o) || { order: o, jm: row[1], code: pid, stuks: 0 }; e.stuks += row[2]; W.combi.set(o, e); }
    }
    for (const [o, c] of Object.entries(PF.combi)) {
      if (!c.tel) continue; const l = PI.byOrder.get(Number(o)); if (!l) continue;
      const st = l.reduce((s, x) => s + x[1][2], 0), n = Object.values(c.t).reduce((s, v) => s + v, 0);
      if (st && n !== st) W.mismatch.push({ order: o, modules: n, stuks: st });
    }
  }
  PFW = { codes: [...W.codes.values()].sort((a, b) => b.klachten + b.verkoop - (a.klachten + a.verkoop)), combi: [...W.combi.values()].sort((a, b) => b.jm - a.jm), mismatch: W.mismatch };
  if (typeof ME !== 'undefined' && ME && ME.role === 'admin') pfRenderAdmin();
}

// Combi-orders in de productdata splitsen in één eenheid per type (wordt aangeroepen in setPiData)
function pfSplitUnits(rows) {
  if (!PF) return rows;
  const out = [];
  for (const row of rows) {
    const c = PF.combi[String(row[0])];
    const pid = Number(row[4]);
    const isCombi = c || PF_COMBI_CODES.has(pid);
    if (!isCombi) { out.push(row); continue; }
    if (c && !c.tel) continue;                       // TELLEN = N (demo-order, herstelling)
    if (!c || !Object.keys(c.t).length) { out.push(row); continue; }
    if (out.some((x) => x[0] === row[0] && x.pfSplit)) continue; // order al gesplitst (meerdere artikelgroepen)
    for (const [code, n] of Object.entries(c.t)) { const x = row.slice(); x[2] = n; x[4] = Number(code); x.pfSplit = 1; out.push(x); }
  }
  return out;
}
// Subproduct van een eenheid (productdata) en product van een artikelgroep
function pfUnitSub(row) { if (!PF) return null; const x = pfResolve(row[4]); return x ? (x.combi ? 'COMBI' : x.sub) : null; }
function pfAgProd(ag) { if (!PF) return String(ag); const x = pfResolve(ag); return x && x.prod != null && !x.hide && !x.via ? String(x.prod) : String(ag); }
function pfAgPg(ag) { if (!PF) return null; const x = pfResolve(ag); return x && !x.hide && !x.via ? x.pg : null; }

/* ───────────── Filters ───────────── */
function pfMatch(r, skip) {
  if (!PF) return true;
  if (skip !== 'wd' && F.wd === 'excl' && r.pfWd) return false;
  if (skip !== 'wd' && F.wd === 'only' && !r.pfWd) return false;
  if (skip !== 'sub' && F.sub.size && !(r.pfSubs || []).some((s) => F.sub.has(String(s)))) return false;
  return true;
}
function pfSalesMatch(x) {
  if (!PF) return true;
  if (F.wd === 'excl' && x[8]) return false;
  if (F.wd === 'only' && !x[8]) return false;
  if (F.sub.size && !F.sub.has(String(x[7]))) return false;
  return true;
}
// Kost: ook bij "Weglaten" tellen de webshop-/diversen-klachten mee in de kost (kost van de klacht).
function pfCostRows(rows) {
  if (!PF || F.wd !== 'excl') return { rows, extra: 0 };
  const extra = DATA.rows.filter((r) => r.pfWd && matches(r, 'wd'));
  return { rows: rows.concat(extra), extra: extra.reduce((s, r) => s + r.cost, 0) };
}
const pfSubLabel = (s) => (s === 'COMBI' ? t('pfCombi') : (typeof TL === 'function' ? TL(pfSubName(s)) : pfSubName(s)));

/* ───────────── Werklijst (admin) ───────────── */
function pfRenderAdmin() {
  const el = document.getElementById('pfStatus'); if (!el) return;
  if (!PF) { el.innerHTML = esc(t('pfNone')); return; }
  if (!PFW) { el.innerHTML = esc(t('pfLoaded', { date: new Date(PF.at).toLocaleString(currentUiLang() + '-BE'), p: PF.order.length, r: Object.keys(PF.r).length, c: Object.keys(PF.combi).length })); return; } // werklijst volgt na het laden
  const w = PFW;
  const n = w.codes.length + w.combi.length + w.mismatch.length;
  el.innerHTML = esc(t('pfLoaded', { date: new Date(PF.at).toLocaleString(currentUiLang() + '-BE'), p: PF.order.length, r: Object.keys(PF.r).length, c: Object.keys(PF.combi).length })) + '<br>' +
    (n ? `<b>${esc(t('pfWork', { codes: w.codes.length, combi: w.combi.length, mis: w.mismatch.length }))}</b> <button type="button" class="btn-outline" id="pfWorkBtn">${esc(t('pfWorkBtn'))}</button>` : esc(t('pfWorkNone')));
  const b = document.getElementById('pfWorkBtn');
  if (b) b.addEventListener('click', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(w.codes.map((c) => ({ 'AS400-CODE': c.code, 'AS400-NAAM': c.naam, 'AS400-PG': c.pg, KLACHTEN: c.klachten, 'VERKOCHTE ORDERS': c.verkoop, OMZET: Math.round(c.omzet) }))), 'Niet ingedeeld');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(w.combi.map((c) => ({ ORDERNR: Number(c.order), 'JAAR-MAAND': c.jm, COMBICODE: c.code, STUKS: c.stuks }))), 'Nieuwe combi-orders');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(w.mismatch.map((c) => ({ ORDERNR: Number(c.order), 'MODULES IN SO! COMBI': c.modules, 'STUKS IN DE VERKOOP': c.stuks }))), 'Modules ≠ stuks');
    XLSX.writeFile(wb, 'WERKLIJST_PRODUCTFILTER_' + new Date().toISOString().slice(0, 10) + '.xlsx');
  });
}
