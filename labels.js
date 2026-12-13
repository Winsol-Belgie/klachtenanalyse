/* Winsol Klachtenanalyse – vertaling van de AS400-labels (TREE, NTR, fout, status, productgroepen, producten)
 *
 * Werking (zelfde idee als SO!Crates):
 *  - De admin verzamelt de unieke Nederlandse labels uit de geladen data en laat ze vertalen (knop "Labels vertalen").
 *    De Worker vertaalt enkel wat nog niet vertaald is, met de gedeelde Winsol-woordenlijst, en bewaart het per taal.
 *  - Elke gebruiker haalt de vertalingen van zijn taal op en toont ze via TL(). Ontbreekt een vertaling, dan blijft het Nederlands.
 *  - Filters en cijfers blijven op de Nederlandse waarden werken: enkel de weergave verandert.
 */
'use strict';

const LBL = { lang: 'nl', map: {}, cache: {} };
const LBL_LANGS = ['fr', 'en', 'de', 'es', 'it'];

/* Vertaal één label (of geef het Nederlandse label terug). */
const TL = (s) => { if (s == null || LBL.lang === 'nl') return s; const v = LBL.map[typeof s === 'string' ? s : String(s)]; return v || s; };
/* Pad met ' › ' tussen de niveaus (zoals de filter) en pad met '/' (zoals AS400) */
const TLpath = (p) => (LBL.lang === 'nl' || p == null ? p : String(p).split(' › ').map((x) => TL(x.trim())).join(' › '));
const TLtree = (p, sep = ' › ') => (p == null ? p : String(p).split('/').map((x) => (LBL.lang === 'nl' ? x.trim() : TL(x.trim()))).join(sep));

/* Haalt de vertalingen van de gekozen taal op. true = er is een andere taal/vertaallijst actief geworden. */
async function labelsUse() {
  const lang = currentUiLang();
  let map = {};
  if (lang !== 'nl' && LBL_LANGS.includes(lang)) {
    if (!LBL.cache[lang]) {
      try { const r = await apiRequest({ mode: 'labels_get', lang }); if (r.ok) LBL.cache[lang] = r.data.map || {}; } catch { /* offline: Nederlands */ }
    }
    map = LBL.cache[lang] || {};
  }
  const changed = lang !== LBL.lang || map !== LBL.map;
  LBL.lang = lang; LBL.map = map;
  return changed && lang !== 'nl';
}

/* ───────────── Admin: verzamelen, vertalen, nakijken ───────────── */
function labelsCollect() {
  const set = new Set();
  const add = (x) => { const s = String(x ?? '').trim(); if (s && s.length <= 200 && !/^[\d\s.,\-–/()]+$/.test(s)) set.add(s); };
  if (typeof DATA !== 'undefined' && DATA) {
    for (const r of DATA.rows) {
      add(r.ntrNaam); add(r.foutNaam); add(r.faseNaam); add(r.pgNaam); add(r.prodNaam);
      for (const p of r.tree) {
        for (const seg of p.split('/')) add(seg);
        for (const n of treeNodes(p)) add(n.split(' › ').pop());
      }
    }
  }
  if (typeof PF !== 'undefined' && PF) {
    for (const v of Object.values(PF.pg || {})) add(v[0]);
    for (const e of Object.values(PF.p || {})) { add(e.pn); add(e.sn); }
  }
  // productdata (tab Producten): families, kenmerkwaarden en landen
  if (typeof PI !== 'undefined' && PI) {
    const bin = /^(<|≥)?\s*[\d,]+(–[\d,]+)?\s*m$/;
    for (const f of PI.fams.values()) {
      add(f.label);
      for (const vals of Object.values(f.d || {})) for (const v of vals) if (v !== '?' && !bin.test(String(v))) add(v);
      for (const n of Object.values(f.land || {})) add(n);
    }
  }
  // verkoopnamen (tab Financieel)
  if (typeof DATA !== 'undefined' && DATA && DATA.sales) {
    for (const v of Object.values(DATA.sales.pn || {})) add(v);
    for (const v of Object.values(DATA.sales.pgn || {})) add(v);
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'nl'));
}

async function labelsFetch(lang) {
  const r = await apiRequest({ mode: 'labels_get', lang });
  return r.ok ? r.data.map || {} : {};
}

let labelsBusy = false;
async function labelsStatus() {
  const el = document.getElementById('lblStatus'); if (!el) return;
  if (!DATA) { el.textContent = 'Laad eerst de data.'; return; }
  const all = labelsCollect();
  const parts = [];
  for (const lang of LBL_LANGS) {
    const m = await labelsFetch(lang); LBL.cache[lang] = m;
    const miss = all.filter((l) => !m[l]).length;
    parts.push(`${lang.toUpperCase()}: ${all.length - miss}/${all.length}${miss ? ` (${miss} ontbreken)` : ' ✓'}`);
  }
  el.textContent = `${all.length} unieke labels. ${parts.join(' · ')}`;
}

async function labelsTranslateAll() {
  if (labelsBusy) return;
  const el = document.getElementById('lblStatus'), btn = document.getElementById('lblTranslateBtn');
  if (!DATA) { el.textContent = 'Laad eerst de data.'; return; }
  if (currentUiLang() !== 'nl') { el.textContent = 'Zet de taal van de app op Nederlands om te vertalen (de bronlabels zijn Nederlands).'; return; }
  labelsBusy = true; btn.disabled = true;
  try {
    const all = labelsCollect();
    const BATCH = 40;
    let done = 0, failed = 0;
    for (const lang of LBL_LANGS) {
      const m = await labelsFetch(lang);
      const todo = all.filter((l) => !m[l]);
      for (let i = 0; i < todo.length; i += BATCH) {
        el.textContent = `Vertalen naar ${lang.toUpperCase()}: ${Math.min(i + BATCH, todo.length)}/${todo.length}…`;
        const r = await apiRequest({ mode: 'labels_translate', lang, labels: todo.slice(i, i + BATCH) });
        if (!r.ok) { if (handleAuthFailure(r.status)) return; throw new Error(r.data.error || 'Vertalen mislukt (HTTP ' + r.status + ').'); }
        done += r.data.translated || 0; failed += r.data.failed || 0;
      }
      delete LBL.cache[lang];
    }
    await labelsStatus();
    const el2 = document.getElementById('lblStatus');
    el2.textContent += ` — klaar: ${done} vertaald${failed ? `, ${failed} mislukt (opnieuw proberen)` : ''}.`;
  } catch (e) {
    el.textContent = 'Fout: ' + (e && e.message ? e.message : e);
  } finally { labelsBusy = false; btn.disabled = false; }
}

/* Nakijken en corrigeren */
async function labelsReview() {
  const lang = document.getElementById('lblLang').value;
  const q = document.getElementById('lblSearch').value.trim().toLowerCase();
  const out = document.getElementById('lblList');
  const m = await labelsFetch(lang); LBL.cache[lang] = m;
  const keys = Object.keys(m).filter((k) => !q || k.toLowerCase().includes(q) || String(m[k]).toLowerCase().includes(q)).sort((a, b) => a.localeCompare(b, 'nl')).slice(0, 60);
  if (!keys.length) { out.innerHTML = '<div class="empty">Geen labels gevonden.</div>'; return; }
  out.innerHTML = '<table class="lbl-tab"><thead><tr><th>Nederlands</th><th>' + lang.toUpperCase() + '</th></tr></thead><tbody>' +
    keys.map((k) => `<tr><td>${esc(k)}</td><td><input type="text" data-k="${esc(k)}" value="${esc(m[k])}"></td></tr>`).join('') + '</tbody></table>';
  out.querySelectorAll('input[data-k]').forEach((inp) => inp.addEventListener('change', async () => {
    const r = await apiRequest({ mode: 'labels_set', lang, entries: { [inp.dataset.k]: inp.value } });
    inp.style.outline = r.ok ? '2px solid #4caf50' : '2px solid #d32f2f';
    if (r.ok) { LBL.cache[lang][inp.dataset.k] = inp.value.trim(); if (!inp.value.trim()) delete LBL.cache[lang][inp.dataset.k]; }
  }));
}

function labelsInitAdmin() {
  const b = document.getElementById('lblTranslateBtn'); if (!b || b.dataset.bound) return;
  b.dataset.bound = '1';
  b.addEventListener('click', labelsTranslateAll);
  document.getElementById('lblStatusBtn').addEventListener('click', labelsStatus);
  document.getElementById('lblReviewBtn').addEventListener('click', labelsReview);
  document.getElementById('lblSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') labelsReview(); });
}
document.addEventListener('DOMContentLoaded', labelsInitAdmin);

/* ───────────── Vrije tekst vertalen (op aanvraag, per tekstblok) ─────────────
 * De knop "Vertaal" verschijnt bij elk tekstblok in het klachtdetail, enkel als de Worker TEXT_TRANSLATE = "on" heeft.
 * Voor het versturen verwijdert de browser: regels die met "Ref" beginnen, e-mailadressen en lange nummers (telefoon, ordernummer).
 * Klantnaam, klachtnummer en ordernummer van de klacht zelf gaan nooit mee. */
function txRedact(s) {
  return String(s)
    .replace(/^[ \t]*ref(?:erentie|érence|erence)?[ \t]*[:.].*$/gim, '[ref]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[e-mail]')
    .replace(/\+?\d[\d\s./-]{6,}\d/g, (m) => (/^\d{1,2}[-./]\d{1,2}[-./]\d{2,4}$/.test(m.trim()) || m.replace(/\D/g, '').length < 8 ? m : '[nr]'));
}
async function txTranslate(text) {
  const r = await apiRequest({ mode: 'text_translate', lang: currentUiLang(), text: txRedact(text) });
  if (!r.ok) { if (handleAuthFailure(r.status)) return null; throw new Error(r.data.error || 'HTTP ' + r.status); }
  return r.data.text;
}
function txAttach(root) {
  if (!(typeof META !== 'undefined' && META && META.features && META.features.textTranslate)) return;
  root.querySelectorAll('.txt-block').forEach((blk) => {
    const txt = blk.textContent.trim();
    if (!txt || txt === '–') return;
    const wrap = document.createElement('div');
    const btn = document.createElement('button');
    const out = document.createElement('div');
    btn.type = 'button'; btn.className = 'btn-outline'; btn.textContent = t('txBtn'); btn.style.cssText = 'margin:4px 0 8px;padding:2px 10px;font-size:12px';
    btn.addEventListener('click', async () => {
      btn.disabled = true; btn.textContent = t('txBusy'); out.textContent = '';
      try {
        const tr = await txTranslate(txt);
        if (tr == null) return;
        out.innerHTML = `<div class="txt-block" style="background:#eef6ff">${esc(tr)}</div><div style="font-size:11px;color:#6b7280;margin-bottom:8px">${esc(t('txNote'))}</div>`;
        btn.remove();
      } catch (e) { out.textContent = t('txErr', { e: e && e.message ? e.message : String(e) }); btn.disabled = false; btn.textContent = t('txBtn'); }
    });
    wrap.append(btn, out); blk.insertAdjacentElement('afterend', wrap);
  });
}
