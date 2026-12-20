// =====================================================================
// Coach-App – Web-App (läuft direkt im Browser, kein Build nötig)
// =====================================================================
import { h, render } from "https://esm.sh/preact@10.24.3";
import { useState, useEffect, useRef, useMemo } from "https://esm.sh/preact@10.24.3/hooks";
import htm from "https://esm.sh/htm@3.1.1";
import { createPortal } from "https://esm.sh/preact@10.24.3/compat";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import Chart from "https://esm.sh/chart.js@4.4.4/auto";
import { marked } from "https://esm.sh/marked@14.1.2";
import DOMPurify from "https://esm.sh/dompurify@3.1.7";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

// Bei jeder Änderung hochzählen – wird in den Einstellungen angezeigt
const APP_VERSION = "1.17";
const APP_STAND = "20.12.2026, 22:00";

const html = htm.bind(h);
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const FUNKTION = `${SUPABASE_URL}/functions/v1/coach`;

Chart.defaults.color = "#9aa3b8";
Chart.defaults.borderColor = "rgba(255,255,255,0.06)";
Chart.defaults.font.family = "-apple-system, BlinkMacSystemFont, sans-serif";
Chart.defaults.interaction = { mode: "index", intersect: false, axis: "x" };
Chart.defaults.elements.point.radius = 3;
Chart.defaults.elements.point.hitRadius = 14;
Chart.defaults.elements.point.hoverRadius = 7;
Chart.defaults.plugins.tooltip.padding = 10;
Chart.defaults.plugins.tooltip.titleFont = { size: 13, weight: "600" };
Chart.defaults.plugins.tooltip.bodyFont = { size: 14 };
Chart.defaults.plugins.tooltip.backgroundColor = "rgba(20,20,36,0.92)";

// ---------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------
const heute = () => new Date().toLocaleDateString("sv-SE");
const plusTage = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const wochentag = (d) => { const w = new Date(d + "T12:00:00Z").getUTCDay(); return w === 0 ? 7 : w; };
const montag = (d) => plusTage(d, 1 - wochentag(d));
const TAGE = ["", "Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const TAGE_LANG = ["", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const datumKurz = (d) => { const [, m, t] = d.split("-"); return `${parseInt(t)}.${parseInt(m)}.`; };
const datumLang = (d) => new Date(d + "T12:00:00").toLocaleDateString("de-CH", { weekday: "long", day: "numeric", month: "long" });
const r1 = (x) => Math.round(x * 10) / 10;
const e1rm = (g, w) => g * (1 + w / 30);
const mittel = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const ALIAS = { "Lat Pulldown (Cable)": "Lat Pulldown (Machine)" };
const kanon = (n) => ALIAS[n] || n;
const farbeScore = (s) => (s >= 75 ? "#4ade80" : s >= 55 ? "#8b7cff" : s >= 40 ? "#fbbf24" : "#f87171");
const labelScore = (s) => (s >= 75 ? "Top-Form" : s >= 55 ? "Normal" : s >= 40 ? "Gedämpft" : "Erholung");
const STATUS = { geplant: ["○", "Geplant", ""], erledigt: ["✓", "Erledigt", "gut"], verpasst: ["✕", "Verpasst", "schlecht"], ausgefallen: ["⏸", "Ausgefallen", "warn"] };
const md = (t) => DOMPurify.sanitize(marked.parse(t || ""));
// Forschungs-/Quellenteil im Wochenbericht einklappen
const mdBericht = (t) => md(String(t || "").replace(/^## *((?:Neues aus der )?Forschung[^\n]*|Recherche[^\n]*|Wissenschaft[^\n]*)\n([\s\S]*?)(?=^## |(?![\s\S]))/m,
  (_, titel, inhalt) => `<details class="aufklapp"><summary>🔬 ${titel.trim()}</summary>\n\n${inhalt.trim()}\n\n</details>\n\n`));

async function alle(baue, seite = 1000) {
  const out = [];
  for (let von = 0; ; von += seite) {
    const { data, error } = await baue().range(von, von + seite - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < seite) break;
  }
  return out;
}

async function api(action, body = {}) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(`${FUNKTION}?action=${action}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session?.access_token}`, apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({ fehler: `Server antwortet nicht (${r.status})` }));
  if (!r.ok) throw new Error(d.fehler || `Fehler ${r.status}`);
  return d;
}

let toastSetzen = () => {};
const toast = (t) => toastSetzen(t);

function useLaden(fn, deps = []) {
  const [daten, setDaten] = useState(null);
  const [laedt, setLaedt] = useState(true);
  const [zaehler, setZaehler] = useState(0);
  useEffect(() => {
    let aktiv = true;
    setLaedt(true);
    fn().then((d) => aktiv && setDaten(d)).catch((e) => { console.error(e); toast("⚠️ " + e.message); }).finally(() => aktiv && setLaedt(false));
    return () => { aktiv = false; };
  }, [...deps, zaehler]);
  return [daten, () => setZaehler((z) => z + 1), laedt];
}

function useRoute() {
  const [hash, setHash] = useState(location.hash || "#/heute");
  useEffect(() => {
    const f = () => setHash(location.hash || "#/heute");
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  const [pfad, query] = hash.slice(1).split("?");
  return { pfad: pfad || "/heute", query: new URLSearchParams(query || "") };
}

function kopieren(text) {
  navigator.clipboard?.writeText(text).then(() => toast("📋 Kopiert")).catch(() => toast("Kopieren nicht möglich – Text markieren und kopieren"));
}

function herunterladen(name, inhalt, typ = "text/csv") {
  const blob = new Blob([inhalt], { type: typ + ";charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const csv = (zeilen) => {
  if (!zeilen.length) return "";
  const k = Object.keys(zeilen[0]);
  const esc = (v) => { const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return "﻿" + [k.join(";"), ...zeilen.map((z) => k.map((x) => esc(z[x])).join(";"))].join("\n");
};

function serie(plan) {
  let n = 0;
  for (const p of [...plan].sort((a, b) => b.datum.localeCompare(a.datum))) {
    if (p.status === "erledigt") n++;
    else if (p.status === "verpasst") break;
  }
  return n;
}

// ---------------------------------------------------------------------
// Bausteine
// ---------------------------------------------------------------------
function Ring({ wert, groesse = 190, dicke = 14, unter }) {
  const r = (groesse - dicke) / 2;
  const u = 2 * Math.PI * r;
  const w = Math.max(0, Math.min(100, wert ?? 0));
  const farbe = farbeScore(w);
  return html`<div class="ring-wrap">
    <svg width=${groesse} height=${groesse} viewBox="0 0 ${groesse} ${groesse}">
      <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color=${farbe} /><stop offset="100%" stop-color="#3fd0c9" /></linearGradient></defs>
      <circle cx=${groesse / 2} cy=${groesse / 2} r=${r} fill="none" stroke="rgba(255,255,255,0.08)" stroke-width=${dicke} />
      <circle cx=${groesse / 2} cy=${groesse / 2} r=${r} fill="none" stroke="url(#rg)" stroke-width=${dicke} stroke-linecap="round"
        stroke-dasharray=${u} stroke-dashoffset=${u * (1 - w / 100)} transform="rotate(-90 ${groesse / 2} ${groesse / 2})"
        style="transition: stroke-dashoffset 0.9s ease; filter: drop-shadow(0 0 10px ${farbe}66)" />
      <text x="50%" y="47%" text-anchor="middle" dominant-baseline="middle" fill="#eef1fa" font-size="46" font-weight="780">${wert ?? "–"}</text>
      <text x="50%" y="66%" text-anchor="middle" fill="#9aa3b8" font-size="14" font-weight="600">${unter ?? (wert !== null && wert !== undefined ? labelScore(w) : "keine Daten")}</text>
    </svg>
  </div>`;
}

function Balken({ wert, max, farbe }) {
  const p = max > 0 ? Math.min(100, (wert / max) * 100) : 0;
  return html`<div class="balken"><div style="width:${p}%;${farbe ? `background:${farbe}` : ""}"></div></div>`;
}

function Diagramm({ config, hoehe = 210 }) {
  const ref = useRef();
  useEffect(() => {
    if (!ref.current) return;
    const c = new Chart(ref.current, { ...config, options: { responsive: true, maintainAspectRatio: false, ...config.options } });
    return () => c.destroy();
  }, [JSON.stringify(config.data)]);
  return html`<div style="height:${hoehe}px;position:relative"><canvas ref=${ref}></canvas></div>`;
}

function Modal({ titel, zu, children }) {
  // Über der ganzen App anzeigen (Glas-Karten würden das Fenster sonst einschliessen)
  return createPortal(html`<div class="modal-hg" onClick=${(e) => e.target === e.currentTarget && zu()}>
    <div class="modal">
      <div class="zeile zwischen" style="margin-bottom:12px"><h3 style="margin:0">${titel}</h3><button class="knopf rund" onClick=${zu}>✕</button></div>
      ${children}
    </div>
  </div>`, document.body);
}

function Kopf({ titel, unter, children }) {
  return html`<div class="kopf"><div><h1>${titel}</h1>${unter && html`<div class="unter">${unter}</div>`}</div><div class="kopf-aktionen">${children}</div></div>`;
}

const ICONS = {
  heute: html`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2.5"/></svg>`,
  woche: html`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`,
  fortschritt: html`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19h16"/><path d="M5 15l4.5-4.5 3.5 3.5L19 7"/><path d="M15 7h4v4"/></svg>`,
  coach: html`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12.5a7.5 7.5 0 0 1-11 6.6L4.5 20l1-4A7.5 7.5 0 1 1 20 12.5z"/><path d="M9 11h6M9 14h4"/></svg>`,
  ziele: html`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="0.8" fill="currentColor"/></svg>`,
};

function Laden() { return html`<div class="mitte gedimmt abstand"><span class="laden"></span></div>`; }

function UebungZeile({ u }) {
  const ziel = u.dauer_min && !u.saetze ? `${u.dauer_min} Min`
    : `${u.saetze}× ${u.ziel_wdh ? `${u.ziel_wdh}${u.ziel_wdh < u.wdh_max ? "+" : ""}` : u.wdh_min === u.wdh_max ? u.wdh_min : `${u.wdh_min}–${u.wdh_max}`}${u.einheit ? " " + u.einheit : ""}${u.gewicht !== null && u.gewicht !== undefined ? ` · ${u.gewicht} kg` : ""}`;
  return html`<div class="uebung">
    <div><div class="fett" style="font-size:15px">${u.name}${u.haupt ? " ⭐" : ""}</div>
      <div class="gedimmt sehrklein">${[u.wdh_min !== undefined && u.saetze ? `Bereich ${u.wdh_min}–${u.wdh_max}` : null, u.rir ? `RIR ${u.rir}` : null, u.letztes_mal ? `zuletzt ${u.letztes_mal}` : null].filter(Boolean).join(" · ")}</div>
      ${u.hinweis && html`<div class="sehrklein" style="color:#c4bbff">${u.hinweis}</div>`}
      ${u.notiz && html`<div class="sehrklein gedimmt">${u.notiz}</div>`}
    </div>
    <div class="ziel">${ziel}</div>
  </div>`;
}

function EinheitKarte({ p, sportFarbe, onStatus, onAendern, offen = true }) {
  const entfernen = async () => {
    if (!confirm(`«${p.titel}» entfernen? Der Plan rundherum wird wieder normal.`)) return;
    try { await api("einheit_entfernen", { id: p.id }); toast("🗑 Entfernt – Plan aktualisiert"); onAendern && onAendern(); } catch (e) { toast("⚠️ " + e.message); }
  };
  const [auf, setAuf] = useState(offen);
  const [edit, setEdit] = useState(null);
  const [ausfall, setAusfall] = useState(null);
  const GRUENDE = [["Verletzung", "🤕 Verletzung"], ["Krank", "🤒 Krank"], ["Keine Zeit", "⏰ Keine Zeit"], ["Anderes", "Anderes"]];
  const ausfallSpeichern = async () => {
    const text = `⏸ Fällt aus – ${ausfall.grund}${ausfall.detail.trim() ? `: ${ausfall.detail.trim()}` : ""}`;
    const { error } = await sb.from("geplante_einheiten").update({ status: "ausgefallen", verschoben_grund: text }).eq("id", p.id);
    if (error) return toast("⚠️ " + error.message);
    toast("⏸ Fällt aus – " + ausfall.grund);
    setAusfall(null);
    onAendern ? onAendern() : onStatus && onStatus(p, "ausgefallen");
  };
  const dochNicht = async () => {
    const { error } = await sb.from("geplante_einheiten").update({ status: "geplant", verschoben_grund: null }).eq("id", p.id);
    if (error) return toast("⚠️ " + error.message);
    toast("↺ Wieder geplant");
    onAendern ? onAendern() : onStatus && onStatus(p, "geplant");
  };
  const speichern = async () => {
    const start = edit.start.length === 5 ? edit.start + ":00" : edit.start;
    const felder = { start, start_bevorzugt: start, dauer_min: Math.max(10, parseInt(edit.dauer) || p.dauer_min || 60), verschoben_grund: null };
    const { error } = await sb.from("geplante_einheiten").update(felder).eq("id", p.id);
    if (error) return toast("⚠️ " + error.message);
    setEdit({ ...edit, gespeichert: true });
    onAendern && onAendern();
  };
  const [gymLaeuft, setGymLaeuft] = useState(false);
  const gymWahl = p.gym || ([0, 6].includes(new Date(p.datum + "T12:00:00").getDay()) ? "espenmoos" : "stadtpark");
  const gymAendern = async (g) => {
    if (g === gymWahl && p.gym) return;
    setGymLaeuft(true);
    try {
      const r = await api("plan_gym", { id: p.id, gym: g });
      toast(`📍 ${g === "espenmoos" ? "Espenmoos" : "Stadtpark"}${r.geaendert ? " – Kabelzug-Gewichte und Hevy angepasst" : ""}`);
      onAendern ? onAendern() : onStatus && onStatus(p, p.status);
    } catch (e) { toast("⚠️ " + e.message); }
    setGymLaeuft(false);
  };
  const [sym, txt, kl] = STATUS[p.status] || STATUS.geplant;
  return html`<div class="einheit">
    <div class="zeile zwischen" onClick=${() => setAuf(!auf)} style="cursor:pointer">
      <div class="zeile"><span class="punkt" style="background:${sportFarbe || "#8b7cff"}"></span>
        <div><div class="fett">${p.titel}${p.deload ? " · Deload" : ""}</div><div class="gedimmt sehrklein">${String(p.start || "").slice(0, 5)} · ${p.dauer_min || "?"} Min</div></div>
      </div>
      <span class="chip ${kl}">${sym} ${txt}</span>
    </div>
    ${p.notiz && html`<div class="sehrklein abstand" style="color:#93c5fd">ℹ️ ${p.notiz}</div>`}
    ${["kraft", "athletik"].includes(p.typ) && p.status === "geplant" && p.datum >= heute() && html`<div class="zeile abstand" style="gap:6px;align-items:center">
      <span class="sehrklein gedimmt">📍 Gym:</span>
      ${[["stadtpark", "Stadtpark"], ["espenmoos", "Espenmoos"]].map(([g, t]) => html`<button class=${"knopf klein" + (gymWahl === g ? " primaer" : "")} disabled=${gymLaeuft} onClick=${() => gymAendern(g)}>${t}</button>`)}
      ${gymLaeuft && html`<span class="laden"></span>`}
    </div>`}
    ${p.gym === "espenmoos" && ["kraft", "athletik"].includes(p.typ) && html`<div class="sehrklein gedimmt">Kabelzug-Gewichte sind für das Espenmoos umgerechnet.</div>`}
    ${p.form_anpassung && html`<div class="sehrklein abstand" style="color:#fbbf24">🔋 ${p.form_anpassung} Hevy ist angepasst.</div>`}
    ${p.verschoben_grund && html`<div class="sehrklein abstand" style="color:${p.verschoben_grund.startsWith("Konflikt") ? "#f87171" : "#fbbf24"}">${p.verschoben_grund.startsWith("⏸") ? "" : "🗓️ "}${p.verschoben_grund}</div>`}
    ${auf && (p.uebungen || []).length > 0 && html`<div class="abstand">${p.uebungen.map((u) => html`<${UebungZeile} u=${u} />`)}</div>`}
    ${p.verschoben_grund && p.verschoben_grund.startsWith("Konflikt") && p.status === "geplant" && html`<a class="knopf klein abstand" href="shortcuts://run-shortcut?name=Coach%20Termine" style="text-decoration:none">🗓️ Termine neu prüfen</a>`}
    ${onStatus && p.status !== "erledigt" && html`<div class="zeile abstand" style="flex-wrap:wrap">
      ${["kraft", "athletik", "ausdauer", "event"].includes(p.typ) && p.status === "verpasst" && html`<button class="knopf klein" onClick=${() => onStatus(p, "erledigt")}>✓ Doch trainiert</button>`}
      ${["kraft", "athletik", "ausdauer", "event"].includes(p.typ) && p.status === "geplant" && p.datum <= heute() && html`<button class="knopf klein" onClick=${() => onStatus(p, "erledigt")}>✓ Erledigt</button>`}
      ${p.status !== "ausgefallen" && html`<button class="knopf klein" onClick=${() => setAusfall({ grund: "Verletzung", detail: "" })}>⏸ Fällt aus</button>`}
      ${p.status === "ausgefallen" && html`<button class="knopf klein" onClick=${dochNicht}>↺ Doch nicht</button>`}
      ${p.status === "geplant" && p.datum >= heute() && html`<button class="knopf klein" onClick=${() => setEdit({ start: String(p.start || "18:00").slice(0, 5), dauer: p.dauer_min || 60 })}>🕐 Zeit ändern</button>`}
      ${p.manuell && html`<button class="knopf klein gefahr" onClick=${entfernen}>🗑 Entfernen</button>`}
    </div>`}
    ${ausfall && html`<${Modal} titel=${`${p.titel.split(" –")[0]} fällt aus`} zu=${() => setAusfall(null)}>
      <p class="gedimmt klein" style="margin-top:0">${datumKurz(p.datum)} · Nur diese eine Einheit. Bei Verletzung oder Krankheit zählt sie nicht gegen dich.</p>
      <label class="feld">Warum?</label>
      <div class="raster2">${GRUENDE.map(([w, t]) => html`<button class=${"knopf klein" + (ausfall.grund === w ? " primaer" : "")} onClick=${() => setAusfall({ ...ausfall, grund: w })}>${t}</button>`)}</div>
      <label class="feld">Details (optional)</label><input class="eingabe" placeholder="z. B. Finger" value=${ausfall.detail} onInput=${(e) => setAusfall({ ...ausfall, detail: e.target.value })} />
      <button class="knopf primaer voll abstand" onClick=${ausfallSpeichern}>Ausfallen lassen</button>
    </${Modal}>`}
    ${edit && html`<${Modal} titel=${`${p.titel.split(" –")[0]} · ${datumKurz(p.datum)}`} zu=${() => setEdit(null)}>
      <p class="gedimmt klein" style="margin-top:0">Gilt nur für diesen einen Termin. Dein normaler Wochenplan bleibt gleich.</p>
      <div class="raster2">
        <div><label class="feld">Start</label><input class="eingabe" type="time" value=${edit.start} onInput=${(e) => setEdit({ ...edit, start: e.target.value })} /></div>
        <div><label class="feld">Dauer (Min)</label><input class="eingabe" inputmode="numeric" value=${edit.dauer} onInput=${(e) => setEdit({ ...edit, dauer: e.target.value })} /></div>
      </div>
      <div class="zeile abstand">${[60, 75, 90, 120].map((m) => html`<button class="knopf klein" onClick=${() => setEdit({ ...edit, dauer: m })}>${m}′</button>`)}</div>
      ${edit.gespeichert ? html`<div class="einheit abstand" style="border-color:rgba(74,222,128,0.4)">
          <div class="fett klein">✓ Gespeichert – nur für diesen Termin</div>
          <div class="gedimmt sehrklein" style="margin:4px 0 10px">Das iPhone holt den Kalender selbst ca. alle 15 Min. Sofort geht's so: Kalender öffnen → unten «Kalender» → in der Liste nach unten ziehen.</div>
          <div class="zeile"><a class="knopf klein primaer" href="calshow://" style="text-decoration:none">📅 Kalender öffnen</a><button class="knopf klein" onClick=${() => setEdit(null)}>Fertig</button></div>
        </div>`
      : html`<button class="knopf primaer voll abstand" onClick=${speichern}>Speichern</button>`}
    </${Modal}>`}
  </div>`;
}

function TagesformErklaerung({ det }) {
  const teile = det.teile || [];
  const finde = (n) => teile.find((t) => t.name === n);
  const zeile = (titel, teil, text) => html`<div style="padding:8px 0;border-top:1px solid rgba(255,255,255,0.06)">
    <div class="zeile zwischen"><span class="fett klein">${titel}</span><span class="chip ${teil ? (teil.wert >= 70 ? "gut" : teil.wert >= 45 ? "akzent" : "schlecht") : ""}">${teil ? teil.wert + "/100" : "fehlt"}</span></div>
    <div class="gedimmt sehrklein">${text}</div></div>`;
  const hrv = finde("HRV"), rp = finde("Ruhepuls"), sl = finde("Schlaf"), be = finde("Belastung");
  return html`<div class="abstand">
    <p class="sehrklein gedimmt" style="margin:0 0 6px">Die Tagesform vergleicht deine heutigen Werte mit deinem eigenen Schnitt der letzten 28 Tage. 50–60 heisst «normal für dich».</p>
    ${zeile("HRV (35 %)", hrv, hrv ? `Heute ${det.hrv} ms, dein Schnitt ${det.hrv_basis} ms. Höher als sonst = erholter.` : "Braucht mindestens 5 Nächte mit Apple-Watch-Daten.")}
    ${zeile("Ruhepuls (20 %)", rp, rp ? `Heute ${det.ruhepuls}, dein Schnitt ${det.ruhepuls_basis}. Tiefer als sonst = erholter.` : "Braucht mindestens 5 Tage mit Apple-Watch-Daten.")}
    ${zeile("Schlaf (30 %)", sl, sl ? `${r1(det.schlaf_h)} h von 8 h. Jede fehlende Stunde kostet 14 Punkte.` : "Keine Schlafdaten von letzter Nacht.")}
    ${zeile("Belastung gestern (15 %)", be, `Gestern ${Math.round(det.belastung_gestern || 0)} Punkte. Mehr als dein Tagesschnitt drückt den Wert. Belastungs-Verhältnis der Woche: ${det.acwr ?? "–"}.`)}
    ${det.wenigDaten && html`<p class="sehrklein" style="color:#fbbf24;margin-bottom:0">Noch zu wenig Uhr-Daten: Der Wert wird vorsichtig Richtung 50 gezogen. Nach ca. einer Woche mit Apple Health wird er aussagekräftig.</p>`}
  </div>`;
}

// ---------------------------------------------------------------------
// Anmeldung
// ---------------------------------------------------------------------
function Anmeldung() {
  const [email, setEmail] = useState("luc.aeby00@gmail.com");
  const [pw, setPw] = useState("");
  const [laedt, setLaedt] = useState(false);
  const los = async (e) => {
    e.preventDefault();
    setLaedt(true);
    const { error } = await sb.auth.signInWithPassword({ email, password: pw });
    setLaedt(false);
    if (error) toast("⚠️ " + (error.message === "Invalid login credentials" ? "E-Mail oder Passwort falsch" : error.message));
  };
  return html`<div class="app" style="padding-top:calc(var(--safe-top) + 80px)">
    <div class="mitte"><img src="icon-192.png" alt="" width="84" height="84" style="border-radius:22px;box-shadow:0 10px 40px rgba(124,58,237,0.35)" /></div>
    <h1 class="mitte" style="margin:8px 0 4px">Coach</h1>
    <p class="mitte gedimmt">Dein persönlicher Trainer</p>
    <form class="karte abstand" onSubmit=${los}>
      <label class="feld">E-Mail</label><input class="eingabe" type="email" value=${email} onInput=${(e) => setEmail(e.target.value)} autocomplete="username" />
      <label class="feld">Passwort</label><input class="eingabe" type="password" value=${pw} onInput=${(e) => setPw(e.target.value)} autocomplete="current-password" />
      <button class="knopf primaer voll abstand" disabled=${laedt}>${laedt ? html`<span class="laden"></span>` : "Anmelden"}</button>
    </form>
  </div>`;
}

// ---------------------------------------------------------------------
// HEUTE
// ---------------------------------------------------------------------
function Heute({ sportarten }) {
  const h = heute();
  const [schulter, setSchulter] = useState(false);
  const [staerke, setStaerke] = useState(4);
  const [syncLaeuft, setSyncLaeuft] = useState(false);
  const [warum, setWarum] = useState(false);
  const [d, neu] = useLaden(async () => {
    const [plan, woche, verpasst, form, ges, ein, nachr, vergangen] = await Promise.all([
      sb.from("geplante_einheiten").select("*").eq("datum", h).order("start"),
      sb.from("geplante_einheiten").select("*").eq("woche", montag(h)),
      sb.from("geplante_einheiten").select("*").eq("status", "verpasst").gte("datum", plusTage(h, -7)).order("datum"),
      sb.from("tagesform").select("*").eq("datum", h).maybeSingle(),
      sb.from("gesundheit_tag").select("*").eq("datum", h).maybeSingle(),
      sb.from("einstellungen").select("kcal_ziel, protein_ziel, einrichtung").eq("id", 1).single(),
      sb.from("nachrichten").select("*").not("typ", "in", "(chat_user,chat_coach)").order("zeit", { ascending: false }).limit(4),
      sb.from("geplante_einheiten").select("datum, status").in("typ", ["kraft", "athletik", "ausdauer"]).lt("datum", h).order("datum", { ascending: false }).limit(60),
    ]);
    const { data: pausen } = await sb.from("pausen").select("*").lte("von", h).gte("bis", h);
    const { data: gymOffen } = await sb.from("einheiten").select("id, datum, titel, gym").eq("gym_offen", true).gte("datum", plusTage(h, -4)).order("datum", { ascending: false });
    const { data: naechste } = await sb.from("geplante_einheiten").select("*").gt("datum", h).in("typ", ["kraft", "athletik", "ausdauer"]).eq("status", "geplant").order("datum").order("start").limit(1);
    let tf = form.data;
    if (!tf) { try { tf = await api("tagesform"); } catch (_) { tf = null; } }
    return { plan: plan.data || [], woche: woche.data || [], verpasst: verpasst.data || [], form: tf, ges: ges.data, ein: ein.data, nachr: nachr.data || [], serie: serie(vergangen.data || []), naechste: (naechste || [])[0] || null, pausen: pausen || [], gymOffen: gymOffen || [] };
  }, []);

  const statusSetzen = async (p, status) => {
    const { error } = await sb.from("geplante_einheiten").update({ status }).eq("id", p.id);
    if (error) return toast("⚠️ " + error.message);
    toast(status === "erledigt" ? "✓ Als erledigt markiert" : status === "ausgefallen" ? "⏸ Als ausgefallen markiert" : "↺ Wieder geplant");
    neu();
  };
  const synchronisieren = async () => {
    setSyncLaeuft(true);
    try {
      const r = await api("sync");
      toast(`🔄 ${r.neu || 0} neue Einheiten${r.rekorde?.length ? ` · ${r.rekorde.length} Rekord(e)!` : ""}`);
      neu();
    } catch (e) { toast("⚠️ " + e.message); }
    setSyncLaeuft(false);
  };
  const schulterMelden = async () => {
    const { error } = await sb.from("schmerz").insert({ staerke, region: "Schulter rechts", datum: h });
    setSchulter(false);
    toast(error ? "⚠️ " + error.message : "Notiert. Ich passe den Plan beim nächsten Wochen-Check an.");
  };

  if (!d) return html`<${Kopf} titel="Heute" /><${Laden} />`;
  const farbe = (p) => sportarten.find((s) => s.name === (p.typ === "kraft" ? "Gym" : p.typ === "athletik" ? "Athletik" : p.titel.split(" ")[0]))?.farbe;
  const wochenTraining = d.woche.filter((p) => ["kraft", "athletik", "ausdauer"].includes(p.typ) && p.status !== "ausgefallen");
  const erledigt = wochenTraining.filter((p) => p.status === "erledigt").length;
  const det = d.form?.details || {};
  const einrichtungFehlt = !d.ein?.einrichtung?.fertig;

  return html`
    <${Kopf} titel="Hoi Luc" unter=${datumLang(h)}>
      <a class="knopf rund" href="shortcuts://run-shortcut?name=Coach%20Termine" title="Apple Health & Termine senden" style="text-decoration:none">⌚︎</a>
      <button class="knopf rund" onClick=${synchronisieren} title="Synchronisieren">${syncLaeuft ? html`<span class="laden"></span>` : "↻"}</button>
      <a class="knopf rund" href="#/einstellungen" style="text-decoration:none">⚙︎</a>
    </${Kopf}>

    ${einrichtungFehlt && html`<a href="#/einrichtung" style="text-decoration:none;color:inherit"><div class="karte" style="border-color:rgba(139,124,255,0.5)">
      <div class="zeile zwischen"><div><div class="fett">🚀 Einrichtung abschliessen</div><div class="gedimmt klein">Strava, Push, Apple Health und Kalender verbinden</div></div><span>›</span></div>
    </div></a>`}

    ${d.pausen.map((pz) => html`<a href="#/woche" style="text-decoration:none;color:inherit"><div class="karte" style="border-color:rgba(251,191,36,0.5)">
      <div class="fett">${pz.art === "krank" ? "🤒 Krank" : pz.art === "ferien" ? "🏖️ Ferien" : "🤕 Pause"} bis ${datumKurz(pz.bis)}${pz.grund ? ` – ${pz.grund}` : ""}</div>
      <div class="gedimmt klein">${{ gym: "Gym", training: "Gym, Athletik und Ausdauer", sport: "Badminton & Junioren", alles: "Alles Training" }[pz.umfang] || "Training"} fällt aus.${pz.art === "ferien" ? "" : " Gute Besserung!"} Ändern oder beenden unter «Woche».</div>
    </div></a>`)}

    <div class="karte">
      <h2>Tagesform</h2>
      <div onClick=${() => setWarum(!warum)} style="cursor:pointer"><${Ring} wert=${d.form?.score} /></div>
      <p class="mitte klein" style="margin:6px 0 12px">${det.empfehlung || "Noch keine Daten. Sobald Apple Health Daten schickt, berechne ich deine Form automatisch."}</p>
      ${det.vortag && html`<p class="mitte sehrklein gedimmt" style="margin:-6px 0 10px">Werte von gestern – der Schlaf von letzter Nacht ist noch nicht synchronisiert.</p>`}
      <div class="raster3">
        <div class="mitte"><div class="gedimmt sehrklein">HRV</div><div class="fett">${det.hrv ?? "–"}<span class="gedimmt sehrklein"> ms</span></div><div class="gedimmt sehrklein">Ø ${det.hrv_basis ?? "–"}</div></div>
        <div class="mitte"><div class="gedimmt sehrklein">Ruhepuls</div><div class="fett">${det.ruhepuls ?? "–"}</div><div class="gedimmt sehrklein">Ø ${det.ruhepuls_basis ?? "–"}</div></div>
        <div class="mitte"><div class="gedimmt sehrklein">Schlaf</div><div class="fett">${det.schlaf_h ? r1(det.schlaf_h) + " h" : "–"}</div><div class="gedimmt sehrklein">Ziel 8 h</div></div>
      </div>
      ${d.form?.score !== undefined && d.form?.score !== null && html`<div class="mitte abstand"><button class="link-klein" onClick=${() => setWarum(!warum)}>${warum ? "Erklärung ausblenden" : `Warum ${d.form?.score}?`}</button></div>`}
      ${warum && html`<${TagesformErklaerung} det=${det} />`}
    </div>

    <div class="karte">
      <div class="zeile zwischen"><h2 style="margin:0">Wochenziel</h2><span class="chip akzent">🔥 ${d.serie} am Stück</span></div>
      <div class="zeile zwischen abstand"><span class="fett" style="font-size:22px">${erledigt} / ${wochenTraining.length}</span><span class="gedimmt klein">Einheiten erledigt</span></div>
      <div class="abstand"><${Balken} wert=${erledigt} max=${wochenTraining.length} /></div>
    </div>

    ${d.gymOffen.map((e) => html`<div class="karte" style="border-color:rgba(139,124,255,0.5)">
      <div class="fett">📍 Wo hast du trainiert?</div>
      <div class="gedimmt klein" style="margin:2px 0 10px">${e.titel} · ${datumKurz(e.datum)} – wichtig für die Kabelzug-Gewichte. Vermutet: ${e.gym === "espenmoos" ? "Espenmoos" : "Stadtpark"}.</div>
      <div class="raster2">${[["stadtpark", "Stadtpark"], ["espenmoos", "Espenmoos"]].map(([g, t]) => html`<button class=${"knopf" + (e.gym === g ? " primaer" : "")} onClick=${async () => {
        try { const r = await api("gym_setzen", { id: e.id, gym: g }); toast(`✓ ${t}${r.geaendert ? " – Werte umgerechnet" : ""}`); neu(); } catch (err) { toast("⚠️ " + err.message); }
      }}>${t}</button>`)}</div>
    </div>`)}

    ${d.verpasst.length > 0 && html`<div class="karte" style="border-color:rgba(248,113,113,0.4)">
      <h2>Verpasst?</h2>
      <p class="klein gedimmt" style="margin-top:0">Nicht in Hevy aufgetaucht. Falls du trainiert und nur das Eintragen vergessen hast: «Doch trainiert».</p>
      ${d.verpasst.map((p) => html`<${EinheitKarte} p=${p} sportFarbe=${farbe(p)} onStatus=${statusSetzen} onAendern=${neu} offen=${false} />`)}
    </div>`}

    <div class="karte">
      <h2>Programm heute</h2>
      ${d.plan.length === 0 && html`<p class="gedimmt">Heute nichts geplant. Erholung ist auch Training.</p>`}
      ${d.naechste && !d.plan.some((p) => ["kraft", "athletik", "ausdauer"].includes(p.typ) && p.status === "geplant") && html`<div class="zeile zwischen klein" style="margin-top:8px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.06)">
        <span class="gedimmt">Nächstes Training</span><span class="fett">${TAGE[wochentag(d.naechste.datum)]} ${datumKurz(d.naechste.datum)} · ${String(d.naechste.start || "").slice(0, 5)} · ${d.naechste.titel.split(" –")[0]}</span></div>`}
      ${d.plan.map((p) => html`<${EinheitKarte} p=${p} sportFarbe=${farbe(p)} onStatus=${statusSetzen} onAendern=${neu} offen=${p.typ !== "sport"} />`)}
    </div>

    ${d.ein?.kcal_ziel && html`<div class="karte">
      <h2>Ernährung heute (Yazio)</h2>
      <div class="zeile zwischen klein"><span>Kalorien</span><span class="fett">${Math.round(d.ges?.kcal || 0)} / ${d.ein.kcal_ziel} kcal</span></div>
      <div style="margin:6px 0 12px"><${Balken} wert=${d.ges?.kcal || 0} max=${d.ein.kcal_ziel} farbe=${(d.ges?.kcal || 0) > d.ein.kcal_ziel * 1.05 ? "#f87171" : null} /></div>
      <div class="zeile zwischen klein"><span>Protein</span><span class="fett">${Math.round(d.ges?.protein || 0)} / ${d.ein.protein_ziel} g</span></div>
      <div style="margin-top:6px"><${Balken} wert=${d.ges?.protein || 0} max=${d.ein.protein_ziel} farbe="linear-gradient(90deg,#4ade80,#3fd0c9)" /></div>
    </div>`}

    ${d.nachr.length > 0 && html`<div class="karte">
      <h2>Coach</h2>
      ${d.nachr.map((n) => html`<div style="margin-bottom:10px"><div class="fett klein">${n.titel || ""}</div><div class="klein" style="white-space:pre-line">${String(n.text).replace(/\*\*/g, "")}</div>
        <div class="gedimmt sehrklein">${new Date(n.zeit).toLocaleString("de-CH", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</div></div>`)}
    </div>`}

    <div class="mitte" style="margin:6px 0 4px"><button class="link-klein" onClick=${() => setSchulter(true)}>Schulter meldet sich?</button></div>

    ${schulter && html`<${Modal} titel="Schulter rechts" zu=${() => setSchulter(false)}>
      <p class="gedimmt klein">Wie stark? (1 = kaum, 10 = sehr stark). Kommt das 2× in 2 Wochen vor, tausche ich Drückübungen gegen schonendere.</p>
      <div class="zeile"><input type="range" min="1" max="10" value=${staerke} onInput=${(e) => setStaerke(+e.target.value)} style="flex:1" /><span class="fett" style="width:30px;text-align:right">${staerke}</span></div>
      <button class="knopf primaer voll abstand" onClick=${schulterMelden}>Speichern</button>
    </${Modal}>`}
  `;
}

// ---------------------------------------------------------------------
// WOCHE
// ---------------------------------------------------------------------
function Woche({ sportarten }) {
  // Sonntagabend: gleich die kommende Woche zeigen
  const [start, setStart] = useState(wochentag(heute()) === 7 && new Date().getHours() >= 18 ? plusTage(montag(heute()), 7) : montag(heute()));
  const [detail, setDetail] = useState(null);
  const [kal, setKal] = useState(null);
  const [neu, setNeu] = useState(null);
  const [speichert, setSpeichert] = useState(false);
  const [pause, setPause] = useState(null);
  const pauseSpeichern = async () => {
    if (pause.bis < pause.von) return toast("«Bis» liegt vor «Von»");
    setSpeichert(true);
    try {
      const r = await api(pause.id ? "pause_aendern" : "pause_speichern", pause);
      toast(`⏸ Pause ${pause.id ? "geändert" : "eingetragen"}${r.einheiten ? ` · ${r.einheiten} Einheit${r.einheiten > 1 ? "en" : ""} fallen aus` : ""}`);
      setPause(null); neuLaden();
    } catch (e) { toast("⚠️ " + e.message); }
    setSpeichert(false);
  };
  const pauseEntfernen = async (pz) => {
    if (!confirm(`Pause${pz.grund ? ` «${pz.grund}»` : ""} beenden? Ab heute wird wieder normal geplant.`)) return;
    try { await api("pause_entfernen", { id: pz.id }); toast("✓ Pause beendet – Plan wieder aktiv"); neuLaden(); } catch (e) { toast("⚠️ " + e.message); }
  };
  const neuSpeichern = async () => {
    if (!neu.titel.trim()) return toast("Bitte einen Titel eingeben");
    setSpeichert(true);
    try {
      const r = await api("einheit_hinzufuegen", neu);
      const n = (r.aenderungen || []).filter((a) => !a.startsWith("Eigene Einheit")).length;
      toast(`✓ Eingeplant${n ? ` · ${n} Anpassung${n > 1 ? "en" : ""} rundherum` : ""}`);
      setNeu(null); setStart(montag(neu.datum)); neuLaden();
    } catch (e) { toast("⚠️ " + e.message); }
    setSpeichert(false);
  };
  const [d, neuLaden] = useLaden(async () => {
    const ende = plusTage(start, 6);
    const [plan, einheiten, slots, ges, pausen] = await Promise.all([
      sb.from("geplante_einheiten").select("*").eq("woche", start).order("start"),
      sb.from("einheiten").select("*, sportarten(name, farbe)").gte("datum", start).lte("datum", ende),
      sb.from("wochenslots").select("*"),
      sb.from("gesundheit_tag").select("datum, aktiv_kcal").gte("datum", start).lte("datum", ende),
      sb.from("pausen").select("*").gte("bis", plusTage(heute(), -1)).order("von"),
    ]);
    return { plan: plan.data || [], einheiten: einheiten.data || [], slots: slots.data || [], ges: ges.data || [], pausen: pausen.data || [] };
  }, [start]);

  const kalender = async () => {
    try { const s = await api("status"); setKal(s.kalender_url); } catch (e) { toast("⚠️ " + e.message); }
  };
  const farbeVon = (p) => p.typ === "event" ? (sportarten.find((s) => s.name === p.uebungen?.[0]?.sportart)?.farbe || "#ff7a59") : sportarten.find((s) => s.name === (p.typ === "kraft" ? "Gym" : p.typ === "athletik" ? "Athletik" : p.titel.split(" ")[0]))?.farbe || "#8b7cff";

  const tage = [...Array(7)].map((_, i) => plusTage(start, i));
  const tagWerte = (tag) => {
    const kcal = Number(d.ges.find((g) => g.datum === tag)?.aktiv_kcal || 0);
    let min = d.einheiten.filter((e) => e.datum === tag).reduce((s, e) => s + Number(e.dauer_min || 0), 0);
    let geplant = 0;
    for (const p of d.plan.filter((x) => x.datum === tag && x.status !== "ausgefallen")) {
      const slot = d.slots.find((s) => s.id === p.slot_id);
      const echt = p.einheit_id || d.einheiten.some((e) => e.datum === tag && e.sportart_id === slot?.sportart_id);
      if (echt) continue;
      if (tag > heute() || p.status === "geplant" && p.typ !== "sport" && tag === heute()) geplant += p.dauer_min || 0;
      else if (p.typ === "sport") min += p.dauer_min || 0;
    }
    return { kcal, min: Math.round(min), geplant: Math.round(geplant) };
  };
  const maxKcal = d ? Math.max(800, ...tage.map((t) => tagWerte(t).kcal)) : 800;
  return html`
    <${Kopf} titel="Woche" unter=${`${datumKurz(start)} – ${datumKurz(plusTage(start, 6))}`}>
      <button class="knopf rund" onClick=${() => setPause({ art: "verletzung", grund: "", von: heute(), bis: plusTage(heute(), 6), umfang: "gym" })} title="Pause eintragen (Verletzung, krank)">🤕</button>
      <button class="knopf rund" onClick=${() => setNeu({ titel: "", sportart: "Laufen", datum: plusTage(start, 6) >= heute() && start > heute() ? start : heute(), start: "10:00", dauer_min: 60, rpe: 6, wettkampf: false })} title="Einheit eintragen">＋</button>
      <button class="knopf rund" onClick=${() => setStart(plusTage(start, -7))}>‹</button>
      <button class="knopf rund" onClick=${() => setStart(plusTage(start, 7))}>›</button>
    </${Kopf}>
    ${!d ? html`<${Laden} />` : html`
      <div class="karte">
        ${tage.map((tag) => {
          const items = d.plan.filter((p) => p.datum === tag);
          const extra = d.einheiten.filter((e) => e.datum === tag && !d.plan.some((p) => p.einheit_id === e.id) && !["Gym", "Athletik"].includes(e.sportarten?.name));
          const w = tagWerte(tag);
          return html`<div class="woche-tag ${tag === heute() ? "heute" : ""}">
            <div><div class="tagname">${TAGE[wochentag(tag)]}</div><div class="gedimmt sehrklein">${datumKurz(tag)}</div></div>
            <div>
              ${items.length === 0 && extra.length === 0 && html`<div class="gedimmt klein" style="padding:6px 0">Ruhetag</div>`}
              ${items.map((p) => html`<div class="mini-einheit" onClick=${() => setDetail(p)}>
                <span class="punkt" style="width:8px;height:8px;border-radius:50%;background:${farbeVon(p)}"></span>
                <span style="flex:1">${p.titel}</span><span class="gedimmt sehrklein">${String(p.start || "").slice(0, 5)}</span><span>${STATUS[p.status]?.[0]}</span>
              </div>`)}
              ${extra.map((e) => html`<div class="mini-einheit"><span class="punkt" style="width:8px;height:8px;border-radius:50%;background:${e.sportarten?.farbe || "#8a94a6"}"></span>
                <span style="flex:1">${e.titel}</span><span class="gedimmt sehrklein">${Math.round(e.dauer_min || 0)} Min</span><span>✓</span></div>`)}
              ${tag <= heute() ? html`<div class="zeile" style="margin-top:4px"><div style="flex:1"><${Balken} wert=${w.kcal} max=${maxKcal} /></div><span class="gedimmt sehrklein" style="min-width:104px;text-align:right">${w.kcal ? Math.round(w.kcal) + " kcal" : "– kcal"} · ${w.min} Min</span></div>`
                : w.geplant > 0 && html`<div class="gedimmt sehrklein" style="margin-top:2px">geplant ${w.geplant} Min Training</div>`}
            </div>
          </div>`;
        })}
        <p class="gedimmt sehrklein" style="margin-bottom:0">Balken = aktive Kalorien laut Apple Watch. Minuten = Trainingszeit (Badminton ohne Aufzeichnung nach Plan).</p>
      </div>

      <button class="knopf voll" onClick=${kalender}>📅 Im iPhone-Kalender anzeigen</button>
      ${kal && html`<div class="karte abstand"><p class="klein" style="margin-top:0">Tippe auf den Link und bestätige «Abonnieren». Der Kalender aktualisiert sich danach selbst.</p>
        <a class="knopf primaer voll" href=${kal}>Kalender abonnieren</a>
        <div class="code abstand">${kal}</div><button class="knopf klein abstand" onClick=${() => kopieren(kal)}>Link kopieren</button></div>`}
    `}
    ${d?.pausen?.length > 0 && html`<div class="karte">
      ${d.pausen.map((pz) => html`<div class="zeile zwischen" style="gap:10px;margin:4px 0">
        <div><div class="fett">${pz.art === "krank" ? "🤒 Krank" : pz.art === "ferien" ? "🏖️ Ferien" : "🤕 Pause"}${pz.grund ? ` – ${pz.grund}` : ""}</div><div class="gedimmt sehrklein">${datumKurz(pz.von)} – ${datumKurz(pz.bis)} · ${{ gym: "nur Gym", training: "Gym, Athletik, Ausdauer", sport: "Badminton & Junioren", alles: "alles" }[pz.umfang] || pz.umfang} fällt aus</div></div>
        <div class="zeile" style="gap:6px"><button class="knopf klein" onClick=${() => setPause({ id: pz.id, art: pz.art || "verletzung", grund: pz.grund || "", von: pz.von, bis: pz.bis, umfang: pz.umfang })}>Ändern</button><button class="knopf klein" onClick=${() => pauseEntfernen(pz)}>Beenden</button></div>
      </div>`)}
    </div>`}
    ${pause && html`<${Modal} titel=${pause.id ? "Pause ändern" : "Pause eintragen"} zu=${() => setPause(null)}>
      <p class="gedimmt klein" style="margin-top:0">Für Verletzung, Krankheit oder Ferien. Die Einheiten fallen aus, zählen aber nicht als verpasst, und der Wochenbericht kritisiert dich nicht dafür. «Training» = Gym, Athletik und Ausdauer.</p>
      <div class="segment" style="margin-bottom:6px">${[["verletzung", "🤕 Verletzt"], ["krank", "🤒 Krank"], ["ferien", "🏖️ Ferien"]].map(([w, t]) => html`<button class=${pause.art === w ? "aktiv" : ""} onClick=${() => setPause({ ...pause, art: w })}>${t}</button>`)}</div>
      <label class="feld">Details (optional)</label><input class="eingabe" placeholder=${pause.art === "krank" ? "z. B. Grippe" : "z. B. Finger"} value=${pause.grund} onInput=${(e) => setPause({ ...pause, grund: e.target.value })} />
      <div class="raster2">
        <div><label class="feld">Von</label><input class="eingabe" type="date" value=${pause.von} onInput=${(e) => setPause({ ...pause, von: e.target.value })} /></div>
        <div><label class="feld">Bis</label><input class="eingabe" type="date" value=${pause.bis} onInput=${(e) => setPause({ ...pause, bis: e.target.value })} /></div>
      </div>
      <label class="feld">Was fällt aus?</label>
      <div class="segment" style="margin-bottom:6px">${[["gym", "Gym"], ["training", "Training"], ["sport", "Badminton"], ["alles", "Alles"]].map(([w, t]) => html`<button class=${pause.umfang === w ? "aktiv" : ""} onClick=${() => setPause({ ...pause, umfang: w })}>${t}</button>`)}</div>
      <p class="gedimmt sehrklein">Weisst du noch nicht, wie lange? Wähl einfach ein paar Tage und beende die Pause früher oder trag eine neue ein.</p>
      <button class="knopf primaer voll abstand" onClick=${pauseSpeichern} disabled=${speichert}>${speichert ? html`<span class="laden"></span>` : pause.id ? "Änderung speichern" : "Pause eintragen"}</button>
    </${Modal}>`}
    ${neu && html`<${Modal} titel="Einheit eintragen" zu=${() => setNeu(null)}>
      <p class="gedimmt klein" style="margin-top:0">Für einmalige Sachen wie einen Lauf, ein Turnier oder eine Velotour. Der Plan passt sich rundherum an (z. B. keine Sprünge am Vortag).</p>
      <label class="feld">Titel</label><input class="eingabe" placeholder="z. B. Zürcher Silvesterlauf (9 km)" value=${neu.titel} onInput=${(e) => setNeu({ ...neu, titel: e.target.value })} />
      <div class="raster2">
        <div><label class="feld">Datum</label><input class="eingabe" type="date" value=${neu.datum} onInput=${(e) => setNeu({ ...neu, datum: e.target.value })} /></div>
        <div><label class="feld">Sportart</label><select class="eingabe" value=${neu.sportart} onChange=${(e) => setNeu({ ...neu, sportart: e.target.value })}>${sportarten.map((x) => html`<option value=${x.name}>${x.name}</option>`)}</select></div>
        <div><label class="feld">Start</label><input class="eingabe" type="time" value=${neu.start} onInput=${(e) => setNeu({ ...neu, start: e.target.value })} /></div>
        <div><label class="feld">Dauer (Min)</label><input class="eingabe" inputmode="numeric" value=${neu.dauer_min} onInput=${(e) => setNeu({ ...neu, dauer_min: e.target.value })} /></div>
      </div>
      <label class="feld">Wie hart?</label>
      <div class="segment" style="margin-bottom:6px">${[[4, "Locker"], [6, "Mittel"], [9, "Hart"]].map(([w, t]) => html`<button class=${Number(neu.rpe) === w ? "aktiv" : ""} onClick=${() => setNeu({ ...neu, rpe: w })}>${t}</button>`)}</div>
      <label class="zeile abstand"><input type="checkbox" checked=${neu.wettkampf} onChange=${(e) => setNeu({ ...neu, wettkampf: e.target.checked, rpe: e.target.checked ? 9 : neu.rpe })} /> Wettkampf 🏁</label>
      <button class="knopf primaer voll abstand" onClick=${neuSpeichern} disabled=${speichert}>${speichert ? html`<span class="laden"></span>` : "Eintragen"}</button>
    </${Modal}>`}
    ${detail && html`<${Modal} titel=${`${TAGE_LANG[wochentag(detail.datum)]}, ${datumKurz(detail.datum)}`} zu=${() => setDetail(null)}>
      <${EinheitKarte} p=${detail} sportFarbe=${farbeVon(detail)}
        onStatus=${async (p, status) => { await sb.from("geplante_einheiten").update({ status }).eq("id", p.id); setDetail(null); neuLaden(); }}
        onAendern=${() => { setDetail(null); neuLaden(); }} />
    </${Modal}>`}
  `;
}

// ---------------------------------------------------------------------
// FORTSCHRITT
// ---------------------------------------------------------------------
function Fortschritt() {
  const [tab, setTab] = useState("kraft");
  return html`
    <${Kopf} titel="Fortschritt" />
    <div class="segment">
      ${[["kraft", "Kraft"], ["koerper", "Körper"], ["gesundheit", "Erholung"], ["export", "Export"]].map(([k, t]) => html`<button class=${tab === k ? "aktiv" : ""} onClick=${() => setTab(k)}>${t}</button>`)}
    </div>
    ${tab === "kraft" && html`<${Kraft} />`}
    ${tab === "koerper" && html`<${Koerper} />`}
    ${tab === "gesundheit" && html`<${Erholung} />`}
    ${tab === "export" && html`<${Export} />`}
  `;
}

function Kraft() {
  const [wahl, setWahl] = useState(null);
  const [d] = useLaden(async () => {
    const saetze = await alle(() => sb.from("saetze").select("uebung, gewicht, wdh, typ, einheit_id, einheiten!inner(datum)").neq("typ", "warmup").order("id"));
    const { data: rek } = await sb.from("rekorde").select("*").order("datum", { ascending: false });
    const proUebung = {};
    for (const s of saetze) {
      const n = kanon(s.uebung);
      ((proUebung[n] ??= {})[s.einheit_id] ??= { datum: s.einheiten.datum, saetze: [] }).saetze.push(s);
    }
    const liste = Object.entries(proUebung).map(([name, ein]) => {
      const sessions = Object.values(ein).sort((a, b) => a.datum.localeCompare(b.datum)).map((x) => {
        const w = x.saetze.filter((s) => s.typ !== "drop" && s.gewicht > 0 && s.wdh > 0 && s.wdh <= 20);
        return { ...x, e1rm: w.length ? r1(Math.max(...w.map((s) => e1rm(s.gewicht, s.wdh)))) : null };
      });
      return { name, sessions, letzte: sessions[sessions.length - 1]?.datum };
    }).sort((a, b) => (b.letzte || "").localeCompare(a.letzte || ""));
    return { liste, rek: rek || [] };
  }, []);
  if (!d) return html`<${Laden} />`;
  if (!d.liste.length) return html`<div class="karte gedimmt">Noch keine Sätze. Sobald Strava verbunden ist, erscheinen hier deine Hevy-Daten.</div>`;
  const u = d.liste.find((x) => x.name === wahl) || d.liste[0];
  const mitWert = u.sessions.filter((s) => s.e1rm !== null);
  const assistiert = /assisted/i.test(u.name);
  return html`
    <div class="karte">
      <select class="eingabe" value=${u.name} onChange=${(e) => setWahl(e.target.value)}>${d.liste.map((x) => html`<option value=${x.name}>${x.name}</option>`)}</select>
      ${!assistiert && mitWert.length > 1 && html`<div class="abstand"><${Diagramm} config=${{
        type: "line",
        data: { labels: mitWert.map((s) => datumKurz(s.datum)), datasets: [{ label: "geschätztes 1RM (kg)", data: mitWert.map((s) => s.e1rm), borderColor: "#8b7cff", backgroundColor: "rgba(139,124,255,0.15)", fill: true, tension: 0.3, cubicInterpolationMode: "monotone", pointRadius: 3 }] },
        options: { plugins: { legend: { display: false } } },
      }} /></div>`}
      ${assistiert && html`<p class="gedimmt klein">Assistierte Übung: weniger Gewicht = mehr Kraft.</p>`}
      <div class="abstand">
        ${[...u.sessions].reverse().slice(0, 8).map((s) => html`<div class="zeile zwischen klein" style="padding:5px 0;border-top:1px solid rgba(255,255,255,0.06)">
          <span class="gedimmt">${datumKurz(s.datum)}</span><span>${s.saetze.filter((x) => x.typ !== "drop").map((x) => `${x.gewicht ?? ""}×${x.wdh ?? ""}`).join("  ")}</span><span class="fett">${s.e1rm ?? ""}</span>
        </div>`)}
      </div>
    </div>`;
}

function Koerper() {
  const [form, setForm] = useState(null);
  const [d, neu] = useLaden(async () => {
    const [ges, umf, ein] = await Promise.all([
      sb.from("gesundheit_tag").select("datum, gewicht").not("gewicht", "is", null).gte("datum", plusTage(heute(), -180)).order("datum"),
      sb.from("umfaenge").select("*").order("datum", { ascending: false }),
      sb.from("einstellungen").select("profil").eq("id", 1).single(),
    ]);
    return { gewicht: ges.data || [], umf: umf.data || [], profil: ein.data?.profil || {} };
  }, []);

  const umfSpeichern = async () => {
    const z = { datum: form.datum || heute() };
    for (const k of ["arm_links", "arm_rechts", "brust", "taille", "huefte", "oberschenkel"]) if (form[k]) z[k] = parseFloat(String(form[k]).replace(",", "."));
    const { error } = await sb.from("umfaenge").insert(z);
    if (error) return toast("⚠️ " + error.message);
    setForm(null); toast("✓ Gespeichert"); neu();
  };
  if (!d) return html`<${Laden} />`;
  const g = d.gewicht;
  const schnitt = g.map((x, i) => { const fenster = g.filter((y) => y.datum <= x.datum && y.datum > plusTage(x.datum, -7)).map((y) => Number(y.gewicht)); return r1(mittel(fenster)); });
  const zielLinie = g.map((x) => {
    const start = Number(d.profil.gewicht_start ?? 90), ziel = Number(d.profil.ziel_gewicht ?? 80);
    const t0 = g[0]?.datum, t1 = d.profil.ziel_datum || "2027-06-30";
    const ges = (new Date(t1) - new Date(t0)) / 86400000, jetzt = (new Date(x.datum) - new Date(t0)) / 86400000;
    return r1(start + (ziel - start) * Math.min(1, jetzt / ges));
  });
  const felder = [["arm_links", "Arm links"], ["arm_rechts", "Arm rechts"], ["brust", "Brust"], ["taille", "Taille"], ["huefte", "Hüfte"], ["oberschenkel", "Oberschenkel"]];
  return html`
    <div class="karte">
      <h2>Körpergewicht</h2>
      ${g.length < 2 ? html`<p class="gedimmt klein">Noch zu wenig Daten. Wäg dich in Yazio, das kommt automatisch hierher.</p>` : html`
        <div class="zeile zwischen"><span class="fett" style="font-size:26px">${schnitt[schnitt.length - 1]} kg</span><span class="gedimmt klein">7-Tage-Schnitt · Ziel ${d.profil.ziel_gewicht} kg</span></div>
        <${Diagramm} config=${{
          type: "line",
          data: { labels: g.map((x) => datumKurz(x.datum)), datasets: [
            { label: "Waage", data: g.map((x) => Number(x.gewicht)), borderColor: "rgba(255,255,255,0.25)", pointRadius: 2, showLine: false },
            { label: "7-Tage-Schnitt", data: schnitt, borderColor: "#3fd0c9", tension: 0.3, cubicInterpolationMode: "monotone", pointRadius: 0, borderWidth: 3 },
            { label: "Ziel-Linie", data: zielLinie, borderColor: "#8b7cff", borderDash: [6, 6], pointRadius: 0 },
          ] },
          options: { plugins: { legend: { labels: { boxWidth: 10 } } } },
        }} />`}
    </div>
    <div class="karte">
      <div class="zeile zwischen"><h2 style="margin:0">Umfänge (cm)</h2><button class="knopf klein" onClick=${() => setForm({ datum: heute() })}>+ Messen</button></div>
      ${d.umf.length === 0 && html`<p class="gedimmt klein">1× im Monat morgens messen, immer an derselben Stelle.</p>`}
      ${d.umf.length > 0 && html`<div class="raster2 abstand">${felder.map(([k, t]) => {
        const werte = d.umf.filter((u) => u[k] !== null && u[k] !== undefined);
        if (!werte.length) return null;
        const jetzt = Number(werte[0][k]), start = Number(werte[werte.length - 1][k]);
        const diff = r1(jetzt - start);
        const gutRichtung = k === "taille" || k === "huefte" ? diff < 0 : diff > 0;
        return html`<div class="einheit" style="margin:0"><div class="gedimmt sehrklein">${t}</div><div class="fett" style="font-size:20px">${jetzt} cm</div>
          <div class="sehrklein" style="color:${diff === 0 ? "#9aa3b8" : gutRichtung ? "#4ade80" : "#fbbf24"}">${werte.length > 1 ? `${diff > 0 ? "+" : ""}${diff} cm seit ${datumKurz(werte[werte.length - 1].datum)}` : "erste Messung"}</div></div>`;
      })}</div>
      <p class="gedimmt sehrklein" style="margin-bottom:0">Grün = gute Richtung (Arme/Brust grösser, Taille kleiner). Letzte Messung: ${datumKurz(d.umf[0].datum)}.</p>`}
    </div>
    ${form && html`<${Modal} titel="Umfänge messen" zu=${() => setForm(null)}>
      <label class="feld">Datum</label><input class="eingabe" type="date" value=${form.datum} onInput=${(e) => setForm({ ...form, datum: e.target.value })} />
      <div class="raster2">${felder.map(([k, t]) => html`<div><label class="feld">${t}</label><input class="eingabe" inputmode="decimal" value=${form[k] || ""} onInput=${(e) => setForm({ ...form, [k]: e.target.value })} /></div>`)}</div>
      <button class="knopf primaer voll abstand" onClick=${umfSpeichern}>Speichern</button>
    </${Modal}>`}
  `;
}

function Erholung() {
  const [d] = useLaden(async () => {
    const [g, t] = await Promise.all([
      sb.from("gesundheit_tag").select("*").gte("datum", plusTage(heute(), -45)).order("datum"),
      sb.from("tagesform").select("datum, score").gte("datum", plusTage(heute(), -45)).order("datum"),
    ]);
    return { g: g.data || [], t: t.data || [] };
  }, []);
  if (!d) return html`<${Laden} />`;
  if (!d.g.length && !d.t.length) return html`<div class="karte gedimmt">Noch keine Apple-Health-Daten. Richte «Health Auto Export» in der Einrichtung ein.</div>`;
  const linie = (titel, feld, farbe, einheit) => {
    const pkt = d.g.filter((x) => x[feld] !== null && x[feld] !== undefined);
    if (pkt.length < 2) return null;
    return html`<div class="karte"><div class="zeile zwischen"><h2 style="margin:0">${titel}</h2><span class="fett">${r1(Number(pkt[pkt.length - 1][feld]))} ${einheit}</span></div>
      <${Diagramm} hoehe=${150} config=${{ type: "line", data: { labels: pkt.map((x) => datumKurz(x.datum)), datasets: [{ label: titel, data: pkt.map((x) => r1(Number(x[feld]))), borderColor: farbe, backgroundColor: farbe + "22", pointBackgroundColor: farbe, fill: true, tension: 0.3, cubicInterpolationMode: "monotone", pointRadius: 3, borderWidth: 2 }] }, options: { plugins: { legend: { display: false } } } }} /></div>`;
  };
  return html`
    ${d.t.length > 1 && html`<div class="karte"><h2>Tagesform</h2><${Diagramm} hoehe=${150} config=${{ type: "bar", data: { labels: d.t.map((x) => datumKurz(x.datum)), datasets: [{ data: d.t.map((x) => x.score), backgroundColor: d.t.map((x) => farbeScore(x.score)), borderRadius: 4 }] }, options: { plugins: { legend: { display: false } }, scales: { y: { min: 0, max: 100 } } } }} /></div>`}
    ${linie("Schlaf", "schlaf_h", "#8b7cff", "h")}
    ${linie("HRV", "hrv", "#3fd0c9", "ms")}
    ${linie("Ruhepuls", "ruhepuls", "#f87171", "bpm")}
    ${linie("Kalorien (Yazio)", "kcal", "#fbbf24", "kcal")}
    ${linie("Protein (Yazio)", "protein", "#4ade80", "g")}
    ${linie("Schritte", "schritte", "#9aa3b8", "")}
  `;
}

function Export() {
  const [laedt, setLaedt] = useState("");
  const exp = async (name, baue) => {
    setLaedt(name);
    try { const z = await alle(baue); herunterladen(`coach-${name}-${heute()}.csv`, csv(z)); } catch (e) { toast("⚠️ " + e.message); }
    setLaedt("");
  };
  return html`<div class="karte">
    <h2>Daten exportieren (CSV)</h2>
    <p class="gedimmt klein" style="margin-top:0">Öffnet sich in Numbers oder Excel. Spalten getrennt mit Semikolon.</p>
    <div class="spalte">
      <button class="knopf" onClick=${() => exp("saetze", () => sb.from("saetze").select("uebung, satz_nr, gewicht, wdh, typ, rpe, einheiten!inner(datum, titel)").order("id"))}>${laedt === "saetze" ? html`<span class="laden"></span>` : "🏋️ Alle Sätze"}</button>
      <button class="knopf" onClick=${() => exp("einheiten", () => sb.from("einheiten").select("datum, titel, quelle, dauer_min, rpe, belastung, puls_avg, kcal, distanz_km").order("datum"))}>${laedt === "einheiten" ? html`<span class="laden"></span>` : "📅 Alle Einheiten"}</button>
      <button class="knopf" onClick=${() => exp("gesundheit", () => sb.from("gesundheit_tag").select("datum, schlaf_h, tiefschlaf_h, rem_h, hrv, ruhepuls, schritte, aktiv_kcal, kcal, protein, kh, fett, gewicht, koerperfett").order("datum"))}>${laedt === "gesundheit" ? html`<span class="laden"></span>` : "❤️ Gesundheit & Ernährung"}</button>
      <button class="knopf" onClick=${() => exp("umfaenge", () => sb.from("umfaenge").select("*").order("datum"))}>${laedt === "umfaenge" ? html`<span class="laden"></span>` : "📏 Umfänge"}</button>
    </div>
    <p class="gedimmt klein">Den Wochenbericht als PDF bekommst du unter Coach → Berichte → «Als PDF».</p>
  </div>`;
}

// ---------------------------------------------------------------------
// COACH
// ---------------------------------------------------------------------
function Coach() {
  const [tab, setTab] = useState("berichte");
  return html`
    <${Kopf} titel="Coach" />
    <div class="segment nicht-drucken">
      ${[["berichte", "Berichte"], ["chat", "Chat"], ["meldungen", "Meldungen"]].map(([k, t]) => html`<button class=${tab === k ? "aktiv" : ""} onClick=${() => setTab(k)}>${t}</button>`)}
    </div>
    ${tab === "berichte" && html`<${Berichte} />`}
    ${tab === "chat" && html`<${ChatAnsicht} />`}
    ${tab === "meldungen" && html`<${Meldungen} />`}
  `;
}

function Berichte() {
  const [offen, setOffen] = useState(null);
  const [laeuft, setLaeuft] = useState(false);
  const [d, neu] = useLaden(async () => (await sb.from("wochenberichte").select("*").order("woche", { ascending: false }).limit(20)).data || [], []);
  const erstellen = async () => {
    if (!confirm("Wochenbericht jetzt erstellen? Das plant die nächste Woche neu und kostet ca. 0.05–0.30 $.")) return;
    setLaeuft(true);
    try { const r = await api("review"); toast(`📊 Bericht fertig · ${r.bericht?.kosten?.toFixed(3) ?? "?"} $`); neu(); } catch (e) { toast("⚠️ " + e.message); }
    setLaeuft(false);
  };
  if (!d) return html`<${Laden} />`;
  const b = offen ? d.find((x) => x.woche === offen) : d.find((x) => x.bericht_md);
  return html`
    <div class="nicht-drucken"><button class="knopf primaer voll" onClick=${erstellen} disabled=${laeuft}>${laeuft ? html`<span class="laden"></span> Coach analysiert und recherchiert…` : "📊 Wochenbericht jetzt erstellen"}</button>
    <p class="gedimmt sehrklein mitte">Kommt automatisch jeden Sonntagabend.</p></div>
    ${b && b.bericht_md && html`<div class="karte">
      <div class="zeile zwischen nicht-drucken"><span class="chip akzent">Woche ab ${datumKurz(b.woche)}</span><button class="knopf klein" onClick=${() => print()}>Als PDF</button></div>
      <h2 class="nur-druck">Wochenbericht – Woche ab ${datumKurz(b.woche)}</h2>
      <div class="bericht" dangerouslySetInnerHTML=${{ __html: mdBericht(b.bericht_md) }}></div>
      ${(b.quellen || []).length > 0 && html`<details class="aufklapp klein"><summary>📚 Quellen (${b.quellen.length})</summary>${b.quellen.map((q) => html`<div><a href=${q.url} target="_blank" rel="noopener">${q.titel}</a></div>`)}</details>`}
      <div class="gedimmt sehrklein abstand">KI-Kosten dieses Berichts: ${Number(b.kosten_usd || 0).toFixed(3)} $</div>
    </div>`}
    ${!d.some((x) => x.bericht_md) && html`<div class="karte gedimmt">Noch kein Bericht. Der erste kommt am Sonntagabend – oder erstelle ihn oben.</div>`}
    ${d.filter((x) => x.bericht_md).length > 1 && html`<div class="karte nicht-drucken"><h2>Ältere Berichte</h2>
      ${d.filter((x) => x.bericht_md).map((x) => html`<button class="knopf klein" style="margin:0 6px 6px 0" onClick=${() => { setOffen(x.woche); scrollTo(0, 0); }}>${datumKurz(x.woche)}</button>`)}</div>`}
  `;
}

function ChatAnsicht() {
  const [text, setText] = useState("");
  const [sendet, setSendet] = useState(false);
  const [kosten, setKosten] = useState(null);
  const ende = useRef();
  const [d, neu] = useLaden(async () => ((await sb.from("nachrichten").select("*").in("typ", ["chat_user", "chat_coach"]).order("zeit", { ascending: false }).limit(40)).data || []).reverse(), []);
  useEffect(() => { ende.current?.scrollIntoView({ behavior: "smooth" }); }, [d, sendet]);
  const senden = async () => {
    if (!text.trim()) return;
    const t = text; setText(""); setSendet(true);
    try { const r = await api("chat", { text: t }); setKosten({ diese: r.kosten, monat: r.monat }); neu(); } catch (e) { toast("⚠️ " + e.message); setText(t); }
    setSendet(false);
  };
  if (!d) return html`<${Laden} />`;
  return html`
    <div class="chat">
      ${d.length === 0 && html`<div class="karte gedimmt klein">Frag mich alles zu Training, Ernährung, Badminton oder Triathlon. Ich kenne deinen Plan und deine Daten. Jede Antwort kostet ca. 0.01–0.05 $.</div>`}
      ${d.map((m) => html`<div class="blase ${m.typ === "chat_user" ? "ich" : "coach"}" dangerouslySetInnerHTML=${{ __html: md(m.text) }}></div>`)}
      ${sendet && html`<div class="blase coach"><span class="laden"></span></div>`}
      <div ref=${ende}></div>
    </div>
    ${kosten && html`<p class="gedimmt sehrklein mitte">Letzte Antwort: ${kosten.diese.toFixed(3)} $ · diesen Monat: ${kosten.monat.toFixed(2)} $</p>`}
    <div class="zeile abstand" style="position:sticky;bottom:calc(var(--safe-bottom) + 84px)">
      <textarea class="eingabe" rows="1" placeholder="Frag deinen Coach…" value=${text} onInput=${(e) => setText(e.target.value)} style="resize:none"></textarea>
      <button class="knopf primaer" onClick=${senden} disabled=${sendet}>➤</button>
    </div>`;
}

function Meldungen() {
  const [d] = useLaden(async () => (await sb.from("nachrichten").select("*").not("typ", "in", "(chat_user,chat_coach)").order("zeit", { ascending: false }).limit(50)).data || [], []);
  if (!d) return html`<${Laden} />`;
  if (!d.length) return html`<div class="karte gedimmt">Noch keine Meldungen.</div>`;
  return html`<div class="karte">${d.map((n) => html`<div style="padding:9px 0;border-top:1px solid rgba(255,255,255,0.06)">
    <div class="zeile zwischen"><span class="fett klein">${n.titel || n.typ}</span><span class="gedimmt sehrklein">${new Date(n.zeit).toLocaleString("de-CH", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</span></div>
    <div class="klein" style="white-space:pre-line">${String(n.text).replace(/\*\*/g, "")}</div></div>`)}</div>`;
}

// ---------------------------------------------------------------------
// ZIELE
// ---------------------------------------------------------------------
function Ziele() {
  const [bearbeiten, setBearbeiten] = useState(null);
  const [d, neu] = useLaden(async () => {
    const [ziele, ges, rep, bericht, rek] = await Promise.all([
      sb.from("ziele").select("*").order("id"),
      sb.from("gesundheit_tag").select("datum, gewicht").not("gewicht", "is", null).gte("datum", plusTage(heute(), -7)),
      alle(() => sb.from("saetze").select("uebung, gewicht, wdh, typ, einheiten!inner(datum)").neq("typ", "warmup").gte("einheiten.datum", plusTage(heute(), -28))),
      sb.from("wochenberichte").select("statistik").order("woche", { ascending: false }).limit(1).maybeSingle(),
      sb.from("geplante_einheiten").select("datum, status").in("typ", ["kraft", "athletik", "ausdauer"]).lt("datum", heute()).order("datum", { ascending: false }).limit(60),
    ]);
    const bestes = {};
    for (const s of rep) if (s.gewicht > 0 && s.wdh > 0 && s.wdh <= 20 && s.typ !== "drop") { const n = kanon(s.uebung); bestes[n] = Math.max(bestes[n] || 0, e1rm(s.gewicht, s.wdh)); }
    const gw = (ges.data || []).map((x) => Number(x.gewicht));
    return { ziele: ziele.data || [], gewicht: gw.length ? r1(mittel(gw)) : null, bestes, stat: bericht.data?.statistik || {}, serie: serie(rek.data || []) };
  }, []);

  const speichern = async () => {
    const z = { ...bearbeiten };
    for (const k of ["startwert", "zielwert"]) z[k] = z[k] === "" || z[k] === null || z[k] === undefined ? null : parseFloat(String(z[k]).replace(",", "."));
    if (!z.zieldatum) z.zieldatum = null;
    const { error } = z.id ? await sb.from("ziele").update(z).eq("id", z.id) : await sb.from("ziele").insert(z);
    if (error) return toast("⚠️ " + error.message);
    if (z.typ === "gewicht") {
      const { data: e } = await sb.from("einstellungen").select("profil").eq("id", 1).single();
      await sb.from("einstellungen").update({ profil: { ...e.profil, ziel_gewicht: z.zielwert, ziel_datum: z.zieldatum } }).eq("id", 1);
    }
    setBearbeiten(null); toast("✓ Ziel gespeichert"); neu();
  };
  const loeschen = async () => {
    if (!confirm("Ziel wirklich löschen?")) return;
    await sb.from("ziele").delete().eq("id", bearbeiten.id);
    setBearbeiten(null); neu();
  };

  if (!d) return html`<${Kopf} titel="Ziele" /><${Laden} />`;
  const prognose = (titel) => (d.stat.prognosen || []).find((p) => p.ziel === titel);
  return html`
    <${Kopf} titel="Ziele"><button class="knopf rund" onClick=${() => setBearbeiten({ titel: "", typ: "kraft", uebung: "", startwert: "", zielwert: "", einheit: "kg e1RM", zieldatum: "" })}>＋</button></${Kopf}>
    <div class="raster2">
      <div class="karte mitte"><div style="font-size:28px">🔥</div><div class="fett" style="font-size:22px">${d.serie}</div><div class="gedimmt sehrklein">Einheiten am Stück</div></div>
      <div class="karte mitte"><div style="font-size:28px">⚖️</div><div class="fett" style="font-size:22px">${d.gewicht ?? "–"} kg</div><div class="gedimmt sehrklein">7-Tage-Schnitt</div></div>
    </div>
    ${d.stat.ziel_vorschlag && html`<div class="karte" style="border-color:rgba(251,191,36,0.45)"><div class="fett">💡 Vorschlag vom Coach</div><p class="klein">${d.stat.ziel_vorschlag}</p></div>`}
    ${d.ziele.filter((z) => z.aktiv).map((z) => {
      let aktuell = null, fortschritt = null, text = "";
      if (z.typ === "gewicht") { aktuell = d.gewicht; if (aktuell !== null && z.startwert) fortschritt = (z.startwert - aktuell) / (z.startwert - z.zielwert); }
      if (z.typ === "kraft" && z.uebung) { aktuell = d.bestes[z.uebung] ? r1(d.bestes[z.uebung]) : null; if (aktuell !== null && z.startwert) fortschritt = (aktuell - z.startwert) / (z.zielwert - z.startwert); }
      const tage = z.zieldatum ? Math.round((new Date(z.zieldatum) - new Date(heute())) / 86400000) : null;
      const p = prognose(z.titel);
      if (p?.wochen_bis_ziel) text = `Prognose: Ziel in ca. ${p.wochen_bis_ziel} Wochen (${p.pro_woche > 0 ? "+" : ""}${p.pro_woche} pro Woche)`;
      else if (p) text = "Prognose: aktueller Trend reicht noch nicht – dranbleiben.";
      return html`<div class="karte" onClick=${() => setBearbeiten({ ...z, zieldatum: z.zieldatum || "" })} style="cursor:pointer">
        <div class="zeile zwischen"><h3>${z.titel}</h3>${tage !== null && html`<span class="chip">${tage >= 0 ? `noch ${tage} Tage` : "abgelaufen"}</span>`}</div>
        ${z.typ !== "rennen" && html`<div class="zeile zwischen klein abstand"><span class="gedimmt">Start ${z.startwert ?? "–"}</span><span class="fett">${aktuell ?? "–"} ${z.einheit || ""}</span><span class="gedimmt">Ziel ${z.zielwert ?? "–"}</span></div>
          <div style="margin-top:8px"><${Balken} wert=${Math.max(0, Math.min(1, fortschritt ?? 0))} max=${1} /></div>`}
        ${z.typ === "rennen" && html`<p class="gedimmt klein" style="margin-bottom:0">Ausdauer startet im Frühling. Der Coach baut dann gezielt darauf hin.</p>`}
        ${text && html`<div class="gedimmt sehrklein abstand">${text}</div>`}
      </div>`;
    })}
    ${bearbeiten && html`<${Modal} titel=${bearbeiten.id ? "Ziel bearbeiten" : "Neues Ziel"} zu=${() => setBearbeiten(null)}>
      <label class="feld">Titel</label><input class="eingabe" value=${bearbeiten.titel} onInput=${(e) => setBearbeiten({ ...bearbeiten, titel: e.target.value })} />
      <label class="feld">Art</label><select class="eingabe" value=${bearbeiten.typ} onChange=${(e) => setBearbeiten({ ...bearbeiten, typ: e.target.value })}>
        <option value="gewicht">Körpergewicht</option><option value="kraft">Kraft (Übung)</option><option value="rennen">Rennen</option><option value="sonstiges">Sonstiges</option></select>
      ${bearbeiten.typ === "kraft" && html`<label class="feld">Übung (genau wie in Hevy)</label><input class="eingabe" value=${bearbeiten.uebung || ""} onInput=${(e) => setBearbeiten({ ...bearbeiten, uebung: e.target.value })} />`}
      <div class="raster2">
        <div><label class="feld">Startwert</label><input class="eingabe" inputmode="decimal" value=${bearbeiten.startwert ?? ""} onInput=${(e) => setBearbeiten({ ...bearbeiten, startwert: e.target.value })} /></div>
        <div><label class="feld">Zielwert</label><input class="eingabe" inputmode="decimal" value=${bearbeiten.zielwert ?? ""} onInput=${(e) => setBearbeiten({ ...bearbeiten, zielwert: e.target.value })} /></div>
      </div>
      <label class="feld">Zieldatum (kann jederzeit verschoben werden)</label><input class="eingabe" type="date" value=${bearbeiten.zieldatum} onInput=${(e) => setBearbeiten({ ...bearbeiten, zieldatum: e.target.value })} />
      <button class="knopf primaer voll abstand" onClick=${speichern}>Speichern</button>
      ${bearbeiten.id && html`<button class="knopf gefahr voll abstand" onClick=${loeschen}>Löschen</button>`}
    </${Modal}>`}
  `;
}

// ---------------------------------------------------------------------
// EINSTELLUNGEN
// ---------------------------------------------------------------------
function Einstellungen({ sportarten, sportartenNeu }) {
  const [slotEdit, setSlotEdit] = useState(null);
  const [sportEdit, setSportEdit] = useState(null);
  const [laeuft, setLaeuft] = useState("");
  const [d, neu] = useLaden(async () => {
    const [ein, slots, prot] = await Promise.all([
      sb.from("einstellungen").select("*").eq("id", 1).single(),
      sb.from("wochenslots").select("*").order("wochentag").order("start"),
      sb.from("protokoll").select("*").order("zeit", { ascending: false }).limit(15),
    ]);
    let status = null;
    try { status = await api("status"); } catch (e) { status = { fehler: e.message }; }
    return { ein: ein.data, slots: slots.data || [], prot: prot.data || [], status };
  }, []);

  const einAendern = async (felder, meldung) => {
    const { error } = await sb.from("einstellungen").update(felder).eq("id", 1);
    toast(error ? "⚠️ " + error.message : meldung || "✓ Gespeichert");
    neu();
  };
  const aktion = async (name, fn) => { setLaeuft(name); try { await fn(); } catch (e) { toast("⚠️ " + e.message); } setLaeuft(""); };
  const [pushStatus, setPushStatus] = useState(typeof Notification !== "undefined" ? Notification.permission : "nicht");
  const pushAn = () => aktion("push", async () => {
    if (!("Notification" in window) || !("PushManager" in window) || !("serviceWorker" in navigator)) {
      throw new Error("Geht nur in der App vom Homescreen (iOS 16.4 oder neuer).");
    }
    const erlaubt = await Notification.requestPermission();
    setPushStatus(erlaubt);
    if (erlaubt !== "granted") throw new Error("Nicht erlaubt. iPhone-Einstellungen → Mitteilungen → Coach → erlauben.");
    const reg = await navigator.serviceWorker.ready;
    const { key } = await api("push_key");
    if (!key) throw new Error("Server hat noch keinen Push-Schlüssel");
    const roh = atob(key.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (key.length % 4)) % 4));
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(roh, (c) => c.charCodeAt(0)) }));
    const j = sub.toJSON();
    const { error } = await sb.from("push_abos").upsert({ endpoint: j.endpoint, keys: j.keys, geraet: navigator.userAgent.slice(0, 120) }, { onConflict: "endpoint" });
    if (error) throw error;
    const r = await api("push_test");
    toast(r.gesendet ? "🔔 Eingeschaltet – Test-Mitteilung ist unterwegs" : "⚠️ Gespeichert, aber Test kam nicht an");
  });
  const slotSpeichern = async () => {
    const s = { ...slotEdit, wochentag: +slotEdit.wochentag, dauer_min: +slotEdit.dauer_min, sportart_id: +slotEdit.sportart_id, rpe: slotEdit.rpe === "" ? null : +slotEdit.rpe, vorlage_key: slotEdit.vorlage_key || null, verschiebbar_min: +slotEdit.verschiebbar_min || 0, fenster_von: slotEdit.flexibel ? slotEdit.fenster_von : null, fenster_bis: slotEdit.flexibel ? slotEdit.fenster_bis : null };
    const { error } = s.id ? await sb.from("wochenslots").update(s).eq("id", s.id) : await sb.from("wochenslots").insert(s);
    if (error) return toast("⚠️ " + error.message);
    setSlotEdit(null); toast("✓ Gespeichert – wirkt ab der nächsten Planung"); neu();
  };
  const sportSpeichern = async () => {
    const s = { ...sportEdit, rpe_standard: +sportEdit.rpe_standard, strava_typen: String(sportEdit.strava_typen || "").split(",").map((x) => x.trim()).filter(Boolean), health_namen: String(sportEdit.health_namen || "").split(",").map((x) => x.trim()).filter(Boolean) };
    const { error } = s.id ? await sb.from("sportarten").update(s).eq("id", s.id) : await sb.from("sportarten").insert(s);
    if (error) return toast("⚠️ " + error.message);
    setSportEdit(null); toast("✓ Sportart gespeichert"); sportartenNeu();
  };

  if (!d) return html`<${Kopf} titel="Einstellungen" /><${Laden} />`;
  const st = d.status || {};
  const naechsterMo = plusTage(montag(heute()), 7);
  const sportName = (id) => sportarten.find((s) => s.id === id)?.name || "?";
  return html`
    <${Kopf} titel="Einstellungen"><a class="knopf klein" href="#/einrichtung" style="text-decoration:none">🚀 Einrichtung</a></${Kopf}>

    <div class="karte">
      <h2>Verbindungen</h2>
      ${st.fehler && html`<p class="klein" style="color:var(--bad)">Server nicht erreichbar: ${st.fehler}</p>`}
      <div class="zeile zwischen klein" style="padding:5px 0"><span>Strava</span><span class=${st.strava_verbunden ? "chip gut" : "chip schlecht"}>${st.strava_verbunden ? `✓ ${st.strava_letzter_sync ? "Sync " + new Date(st.strava_letzter_sync).toLocaleString("de-CH", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "verbunden"}` : "nicht verbunden"}</span></div>
      <div class="zeile zwischen klein" style="padding:5px 0"><span>Apple Health</span><span class=${st.health_letzte ? "chip gut" : "chip warn"}>${st.health_letzte ? "✓ " + new Date(st.health_letzte).toLocaleString("de-CH", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "noch keine Daten"}</span></div>
      <div class="zeile zwischen klein" style="padding:5px 0"><span>Termine (Kurzbefehl)</span><span class=${st.termine_letzte ? "chip gut" : "chip warn"}>${st.termine_letzte ? "✓ " + new Date(st.termine_letzte).toLocaleString("de-CH", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "noch keine"}</span></div>
      <div class="zeile zwischen klein" style="padding:5px 0"><span>Hevy-Routinen</span><span class=${st.hevy_key ? "chip gut" : "chip warn"}>${st.hevy_key ? "✓ automatisch" : "kein Hevy-Key"}</span></div>
      <div class="zeile zwischen klein" style="padding:5px 0"><span>Claude (KI)</span><span class=${st.anthropic_key ? "chip gut" : "chip schlecht"}>${st.anthropic_key ? "✓ " + st.modell : "Schlüssel fehlt"}</span></div>
      <div class="zeile zwischen klein" style="padding:5px 0"><span>KI-Kosten</span><span class="fett">Woche ${st.kosten?.woche?.toFixed(2) ?? "–"} $ · Monat ${st.kosten?.monat?.toFixed(2) ?? "–"} $</span></div>
      <div class="zeile abstand" style="flex-wrap:wrap">
        <a class="knopf klein" href="shortcuts://run-shortcut?name=Coach%20Termine" style="text-decoration:none">⌚︎ Health & Termine senden</a>
        <a class="knopf klein" href="calshow://" style="text-decoration:none">📅 Kalender öffnen</a>
        <button class="knopf klein" onClick=${pushAn}>${laeuft === "push" ? html`<span class="laden"></span>` : pushStatus === "granted" ? "🔔 Mitteilungen testen" : "🔔 Mitteilungen einschalten"}</button>
        <button class="knopf klein" onClick=${() => aktion("sync", async () => { const r = await api("sync"); toast(`🔄 ${r.neu || 0} neu, ${r.saetze || 0} Sätze`); neu(); })}>${laeuft === "sync" ? html`<span class="laden"></span>` : "Jetzt synchronisieren"}</button>
        <button class="knopf klein" onClick=${() => aktion("hevy", async () => { const r = await api("hevy_sync"); toast(r.aktiv ? `🏋️ Hevy: ${(r.ergebnis || []).filter((x) => x.ok).length} Routinen aktualisiert` : "⚠️ " + r.hinweis); neu(); })}>${laeuft === "hevy" ? html`<span class="laden"></span>` : "Hevy aktualisieren"}</button>
        <button class="knopf klein" onClick=${() => aktion("plan", async () => { await api("plan"); toast("📅 Plan dieser Woche neu erstellt"); })}>${laeuft === "plan" ? html`<span class="laden"></span>` : "Plan neu erstellen"}</button>
      </div>
    </div>

    <div class="karte">
      <h2>Training steuern</h2>
      <div class="zeile zwischen" style="padding:6px 0"><div><div class="fett klein">Deload nächste Woche</div><div class="gedimmt sehrklein">z. B. für IPA-Wochen, Ferien oder wenn du platt bist</div></div>
        <button class="knopf klein" onClick=${() => einAendern({ deload_woche: d.ein.deload_woche === naechsterMo ? null : naechsterMo }, d.ein.deload_woche === naechsterMo ? "Deload entfernt" : "✓ Nächste Woche wird Deload")}>${d.ein.deload_woche === naechsterMo ? "✓ Aktiv" : "Aktivieren"}</button></div>
      <div class="zeile zwischen" style="padding:6px 0"><div><div class="fett klein">Kabelzug Espenmoos</div><div class="gedimmt sehrklein">Vorschlag: Wochenende Espenmoos, sonst Stadtpark – pro Training änderbar, nach dem Training wirst du gefragt. Espenmoos ist so viel strenger (Faktor).</div></div>
        <select class="eingabe" style="width:auto;min-width:84px" value=${String(d.ein.kabel_faktor ?? 2)} onChange=${(e) => einAendern({ kabel_faktor: Number(e.target.value) }, "✓ Faktor gespeichert")}>
          ${["1", "1.25", "1.5", "1.75", "2", "2.25", "2.5"].map((f) => html`<option value=${f}>× ${f}</option>`)}
        </select></div>
      <div class="zeile zwischen" style="padding:6px 0"><div><div class="fett klein">Ausdauer-Phase (Triathlon)</div><div class="gedimmt sehrklein">${d.ein.ausdauer_aktiv ? `seit ${datumKurz(d.ein.ausdauer_start || heute())}` : "Rad + Schwimmen am Wochenende, später Laufen"}</div></div>
        <button class="knopf klein" onClick=${() => einAendern({ ausdauer_aktiv: !d.ein.ausdauer_aktiv, ausdauer_start: d.ein.ausdauer_aktiv ? d.ein.ausdauer_start : montag(heute()) })}>${d.ein.ausdauer_aktiv ? "✓ An" : "Aus"}</button></div>
      <div class="zeile zwischen" style="padding:6px 0"><div><div class="fett klein">Schulsport-Rhythmus</div><div class="gedimmt sehrklein">${d.ein.schulsport_referenz ? `Referenz: Woche vom ${datumKurz(montag(d.ein.schulsport_referenz))}` : "noch nicht gesetzt"}</div></div>
        <button class="knopf klein" onClick=${() => einAendern({ schulsport_referenz: plusTage(montag(heute()), 2) }, "✓ Diese Woche = Schulsport-Woche")}>Diese Woche ja</button></div>
      <div class="trenner"></div>
      <div class="zeile zwischen klein"><span>Kalorienziel</span><span class="fett">${d.ein.kcal_ziel ?? "–"} kcal</span></div>
      <div class="zeile zwischen klein"><span>Proteinziel</span><span class="fett">${d.ein.protein_ziel ?? "–"} g</span></div>
      <div class="zeile zwischen klein"><span>Block</span><span class="fett">${d.ein.block_nr} (seit ${datumKurz(d.ein.block_start)}, ${d.ein.block_wochen} Wochen)</span></div>
    </div>

    <div class="karte">
      <div class="zeile zwischen"><h2 style="margin:0">Wochenplan (fixe Termine)</h2><button class="knopf klein" onClick=${() => setSlotEdit({ wochentag: 1, start: "18:00", dauer_min: 60, sportart_id: sportarten[0]?.id, titel: "", vorlage_key: "", rpe: 6, rhythmus: "woechentlich", aktiv: true, im_kalender: true, flexibel: false, fenster_von: "12:00", fenster_bis: "19:00", verschiebbar_min: 0 })}>＋</button></div>
      ${d.slots.map((s) => html`<div class="mini-einheit abstand" style="opacity:${s.aktiv ? 1 : 0.4}" onClick=${() => setSlotEdit({ ...s, vorlage_key: s.vorlage_key || "", start: String(s.start).slice(0, 5), fenster_von: String(s.fenster_von || "12:00").slice(0, 5), fenster_bis: String(s.fenster_bis || "19:00").slice(0, 5) })}>
        <span class="fett" style="width:26px">${TAGE[s.wochentag]}</span><span class="gedimmt sehrklein" style="width:40px">${String(s.start).slice(0, 5)}</span><span style="flex:1">${s.titel}</span><span class="gedimmt sehrklein">${s.dauer_min}′${s.flexibel ? " · flexibel" : s.verschiebbar_min ? ` · ±${s.verschiebbar_min}′` : ""}${s.rhythmus === "zweiwoechentlich" ? " · 2-wö." : ""}${s.im_kalender === false ? " · ohne Kal." : ""}</span></div>`)}
    </div>

    <div class="karte">
      <div class="zeile zwischen"><h2 style="margin:0">Sportarten</h2><button class="knopf klein" onClick=${() => setSportEdit({ name: "", kategorie: "sonstiges", rpe_standard: 6, strava_typen: "", health_namen: "", farbe: "#7c9cff", aktiv: true })}>＋</button></div>
      <p class="gedimmt sehrklein">Neue Sportart = neuer Eintrag. Strava-Typen z. B. «Ride, Run, Swim, Badminton».</p>
      ${sportarten.map((s) => html`<div class="mini-einheit" onClick=${() => setSportEdit({ ...s, strava_typen: (s.strava_typen || []).join(", "), health_namen: (s.health_namen || []).join(", ") })}>
        <span style="width:10px;height:10px;border-radius:50%;background:${s.farbe}"></span><span style="flex:1">${s.name}</span><span class="gedimmt sehrklein">${s.kategorie} · RPE ${s.rpe_standard}</span></div>`)}
    </div>

    <div class="karte">
      <h2>Protokoll</h2>
      ${d.prot.map((p) => html`<div class="sehrklein" style="padding:3px 0"><span class="gedimmt">${new Date(p.zeit).toLocaleString("de-CH", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</span> ${p.ereignis} <span class="gedimmt">${JSON.stringify(p.details).slice(0, 120)}</span></div>`)}
    </div>

    <${VersionKarte} />

    <button class="knopf gefahr voll" onClick=${() => sb.auth.signOut()}>Abmelden</button>

    ${slotEdit && html`<${Modal} titel=${slotEdit.id ? "Termin bearbeiten" : "Neuer Termin"} zu=${() => setSlotEdit(null)}>
      <label class="feld">Titel</label><input class="eingabe" value=${slotEdit.titel} onInput=${(e) => setSlotEdit({ ...slotEdit, titel: e.target.value })} />
      <div class="raster2">
        <div><label class="feld">Tag</label><select class="eingabe" value=${slotEdit.wochentag} onChange=${(e) => setSlotEdit({ ...slotEdit, wochentag: e.target.value })}>${[1, 2, 3, 4, 5, 6, 7].map((t) => html`<option value=${t}>${TAGE_LANG[t]}</option>`)}</select></div>
        <div><label class="feld">Start</label><input class="eingabe" type="time" value=${slotEdit.start} onInput=${(e) => setSlotEdit({ ...slotEdit, start: e.target.value })} /></div>
        <div><label class="feld">Dauer (Min)</label><input class="eingabe" inputmode="numeric" value=${slotEdit.dauer_min} onInput=${(e) => setSlotEdit({ ...slotEdit, dauer_min: e.target.value })} /></div>
        <div><label class="feld">Anstrengung (1–10)</label><input class="eingabe" inputmode="decimal" value=${slotEdit.rpe ?? ""} onInput=${(e) => setSlotEdit({ ...slotEdit, rpe: e.target.value })} /></div>
      </div>
      <label class="feld">Sportart</label><select class="eingabe" value=${slotEdit.sportart_id} onChange=${(e) => setSlotEdit({ ...slotEdit, sportart_id: e.target.value })}>${sportarten.map((s) => html`<option value=${s.id}>${s.name}</option>`)}</select>
      <label class="feld">Trainingsvorlage (nur Gym/Athletik)</label><select class="eingabe" value=${slotEdit.vorlage_key} onChange=${(e) => setSlotEdit({ ...slotEdit, vorlage_key: e.target.value })}>
        <option value="">– keine –</option>${["push_a", "pull_a", "push_b", "athletik", "pull_b"].map((k) => html`<option value=${k}>${k}</option>`)}</select>
      <label class="feld">Rhythmus</label><select class="eingabe" value=${slotEdit.rhythmus} onChange=${(e) => setSlotEdit({ ...slotEdit, rhythmus: e.target.value })}><option value="woechentlich">jede Woche</option><option value="zweiwoechentlich">alle 2 Wochen</option></select>
      <label class="zeile abstand"><input type="checkbox" checked=${slotEdit.flexibel} onChange=${(e) => setSlotEdit({ ...slotEdit, flexibel: e.target.checked })} /> Flexibel: Zeit passt sich deinen Terminen im Fenster an</label>
      ${slotEdit.flexibel ? html`<div class="raster2">
        <div><label class="feld">Frühester Start</label><input class="eingabe" type="time" value=${slotEdit.fenster_von} onInput=${(e) => setSlotEdit({ ...slotEdit, fenster_von: e.target.value })} /></div>
        <div><label class="feld">Spätestes Ende</label><input class="eingabe" type="time" value=${slotEdit.fenster_bis} onInput=${(e) => setSlotEdit({ ...slotEdit, fenster_bis: e.target.value })} /></div></div>`
      : html`<label class="feld">Bei Termin-Konflikt verschieben um max. (Minuten, 0 = fix)</label><input class="eingabe" inputmode="numeric" value=${slotEdit.verschiebbar_min} onInput=${(e) => setSlotEdit({ ...slotEdit, verschiebbar_min: e.target.value })} />`}
      <label class="zeile abstand"><input type="checkbox" checked=${slotEdit.im_kalender !== false} onChange=${(e) => setSlotEdit({ ...slotEdit, im_kalender: e.target.checked })} /> Im iPhone-Kalender anzeigen</label>
      <label class="zeile abstand"><input type="checkbox" checked=${slotEdit.aktiv} onChange=${(e) => setSlotEdit({ ...slotEdit, aktiv: e.target.checked })} /> aktiv</label>
      <button class="knopf primaer voll abstand" onClick=${slotSpeichern}>Speichern</button>
    </${Modal}>`}

    ${sportEdit && html`<${Modal} titel=${sportEdit.id ? "Sportart bearbeiten" : "Neue Sportart"} zu=${() => setSportEdit(null)}>
      <label class="feld">Name</label><input class="eingabe" value=${sportEdit.name} onInput=${(e) => setSportEdit({ ...sportEdit, name: e.target.value })} />
      <div class="raster2">
        <div><label class="feld">Kategorie</label><select class="eingabe" value=${sportEdit.kategorie} onChange=${(e) => setSportEdit({ ...sportEdit, kategorie: e.target.value })}>${["kraft", "athletik", "schlag", "ausdauer", "sonstiges"].map((k) => html`<option value=${k}>${k}</option>`)}</select></div>
        <div><label class="feld">Anstrengung (1–10)</label><input class="eingabe" inputmode="decimal" value=${sportEdit.rpe_standard} onInput=${(e) => setSportEdit({ ...sportEdit, rpe_standard: e.target.value })} /></div>
      </div>
      <label class="feld">Strava-Typen (Komma-getrennt)</label><input class="eingabe" value=${sportEdit.strava_typen} onInput=${(e) => setSportEdit({ ...sportEdit, strava_typen: e.target.value })} />
      <label class="feld">Apple-Health-Namen (Komma-getrennt)</label><input class="eingabe" value=${sportEdit.health_namen} onInput=${(e) => setSportEdit({ ...sportEdit, health_namen: e.target.value })} />
      <label class="feld">Farbe</label><input class="eingabe" type="color" value=${sportEdit.farbe} onInput=${(e) => setSportEdit({ ...sportEdit, farbe: e.target.value })} style="height:44px" />
      <button class="knopf primaer voll abstand" onClick=${sportSpeichern}>Speichern</button>
    </${Modal}>`}
  `;
}

// ---------------------------------------------------------------------
// EINRICHTUNG (einmaliger Einrichtungs-Assistent)
// ---------------------------------------------------------------------
// Zeigt die installierte Version und prüft, ob auf GitHub schon eine neuere liegt
function VersionKarte() {
  const [neueste, setNeueste] = useState(null);
  useEffect(() => {
    fetch(`./app.js?v=${Date.now()}`, { cache: "no-store" }).then((r) => r.text())
      .then((t) => setNeueste((t.match(/APP_VERSION = "([^"]+)"/) || [])[1] || "?")).catch(() => setNeueste("?"));
  }, []);
  const aktuell = neueste === APP_VERSION;
  return html`<div class="karte">
    <h2>Version</h2>
    <div class="zeile zwischen klein" style="padding:5px 0"><span>Installiert</span><span class="fett">${APP_VERSION} · ${APP_STAND}</span></div>
    <div class="zeile zwischen klein" style="padding:5px 0"><span>Neueste</span>
      <span class=${neueste === null ? "chip" : aktuell ? "chip gut" : neueste === "?" ? "chip warn" : "chip schlecht"}>${neueste === null ? "prüfe…" : aktuell ? "✓ aktuell" : neueste === "?" ? "nicht prüfbar" : `${neueste} verfügbar`}</span></div>
    ${neueste && neueste !== "?" && !aktuell && html`<button class="knopf primaer voll abstand" onClick=${() => location.reload()}>Neu laden</button>
      <p class="gedimmt sehrklein">Hilft «Neu laden» nicht: App ganz schliessen (hochwischen) und neu öffnen.</p>`}
  </div>`;
}

function Einrichtung({ query }) {
  const [laeuft, setLaeuft] = useState("");
  const [d, neu] = useLaden(async () => {
    const { data: ein } = await sb.from("einstellungen").select("einrichtung, schulsport_referenz").eq("id", 1).single();
    let st = null;
    try { st = await api("status"); } catch (e) { st = { fehler: e.message }; }
    return { ein, st };
  }, []);

  useEffect(() => {
    if (query.get("strava") === "ok") {
      toast("✓ Strava verbunden – lade deine Trainings…");
      api("sync").then((r) => { toast(`🔄 ${r.neu} Einheiten, ${r.saetze} Sätze importiert`); neu(); }).catch((e) => toast("⚠️ " + e.message));
      history.replaceState(null, "", "#/einrichtung");
    } else if (query.get("strava") === "fehler") toast("⚠️ Strava: " + (query.get("info") || "Verbindung fehlgeschlagen"));
  }, []);

  const markieren = async (schluessel, wert = true) => {
    const ein = { ...(d.ein.einrichtung || {}), [schluessel]: wert };
    await sb.from("einstellungen").update({ einrichtung: ein }).eq("id", 1);
    neu();
  };
  const aktion = async (name, fn) => { setLaeuft(name); try { await fn(); } catch (e) { toast("⚠️ " + e.message); } setLaeuft(""); };

  if (!d) return html`<${Kopf} titel="Einrichtung" /><${Laden} />`;
  const st = d.st || {};
  const e = d.ein.einrichtung || {};
  const schritte = [
    {
      titel: "Server verbunden", ok: !st.fehler && st.anthropic_key && st.strava_keys && st.app_url,
      inhalt: st.fehler ? html`<p class="klein" style="color:var(--bad)">${st.fehler}. Prüfe Schritt 4 der Anleitung (Funktion «coach», «Verify JWT» aus).</p>`
        : html`<p class="klein">${st.anthropic_key ? "✓" : "✕"} Claude-Schlüssel · ${st.strava_keys ? "✓" : "✕"} Strava-Schlüssel · ${st.app_url ? "✓" : "✕"} APP_URL</p>
          ${!(st.anthropic_key && st.strava_keys && st.app_url) && html`<p class="gedimmt klein">Fehlende Werte in Supabase unter Edge Functions → Secrets eintragen (Anleitung Schritt 4).</p>`}`,
    },
    {
      titel: "Automatische Zeitpläne", ok: e.cron,
      inhalt: html`<p class="klein">Kopiere diesen Code, füge ihn in Supabase im <b>SQL Editor</b> ein und tippe auf <b>Run</b>. Danach läuft der Sync jeden Morgen und Abend, und der Wochenbericht kommt sonntags um ca. 22 Uhr.</p>
        <div class="code">${st.cron_sql || ""}</div>
        <div class="zeile abstand"><button class="knopf klein" onClick=${() => kopieren(st.cron_sql)}>Code kopieren</button><button class="knopf klein" onClick=${() => markieren("cron")}>✓ Erledigt</button></div>`,
    },
    {
      titel: "Strava verbinden", ok: st.strava_verbunden,
      inhalt: html`<p class="klein">Darüber kommen deine Hevy-Sätze und später Rad, Laufen und Schwimmen automatisch rein.</p>
        <button class="knopf primaer" onClick=${() => aktion("strava", async () => { const r = await api("strava_url"); location.href = r.url; })}>${laeuft === "strava" ? html`<span class="laden"></span>` : st.strava_verbunden ? "Neu verbinden" : "Mit Strava verbinden"}</button>`,
    },
    {
      titel: "Push-Nachrichten (ntfy)", ok: e.ntfy,
      inhalt: html`<ol class="klein" style="padding-left:18px;margin:0">
          <li>Lade im App Store die App <b>ntfy</b> (gratis).</li>
          <li>In ntfy: <b>＋</b> → «Subscribe to topic» → diesen Namen einfügen → «Subscribe».</li>
          <li>Erlaube Mitteilungen, wenn das iPhone fragt.</li></ol>
        <div class="code abstand">${st.ntfy_topic}</div>
        <div class="zeile abstand" style="flex-wrap:wrap"><button class="knopf klein" onClick=${() => kopieren(st.ntfy_topic)}>Namen kopieren</button>
          <button class="knopf klein" onClick=${() => aktion("ntfy", async () => { await api("ntfy_test"); toast("📲 Test gesendet – angekommen?"); })}>${laeuft === "ntfy" ? html`<span class="laden"></span>` : "Test senden"}</button>
          <button class="knopf klein" onClick=${() => markieren("ntfy")}>✓ Push ist angekommen</button></div>`,
    },
    {
      titel: "Apple Health (Schlaf, HRV, Yazio)", ok: !!st.health_letzte,
      inhalt: html`<ol class="klein" style="padding-left:18px;margin:0">
          <li>App <b>Health Auto Export – JSON+CSV</b> laden und den Zugriff auf alle Health-Daten erlauben. Für Automationen braucht es das Premium-Abo.</li>
          <li>In der App: <b>Automations</b> → <b>＋</b> → Typ <b>REST API</b>.</li>
          <li>URL: den Link unten einfügen. Format <b>JSON</b>, Version <b>2</b>.</li>
          <li>Datentyp <b>Health Metrics</b>: alle wählen. Zusätzlich <b>Workouts</b> einschalten.</li>
          <li><b>Aggregate Data / Summarize</b>: an, Intervall <b>Days</b>. Zeitraum: <b>Last 7 Days</b> (oder «Default»).</li>
          <li>Sync-Intervall: <b>stündlich</b>. Speichern, dann einmal «Manual Export» antippen.</li></ol>
        <div class="code abstand">${st.ingest_url}</div>
        <div class="zeile abstand"><button class="knopf klein" onClick=${() => kopieren(st.ingest_url)}>Link kopieren</button><button class="knopf klein" onClick=${neu}>Prüfen</button></div>
        <p class="gedimmt sehrklein">Wäg dich in Yazio – das Gewicht kommt über Apple Health automatisch hierher.</p>`,
    },
    {
      titel: "iPhone-Kalender", ok: e.kalender,
      inhalt: html`<p class="klein">Alle Trainings erscheinen in deinem Kalender und aktualisieren sich selbst.</p>
        <div class="zeile" style="flex-wrap:wrap"><a class="knopf primaer klein" href=${st.kalender_url} onClick=${() => markieren("kalender")}>Kalender abonnieren</a><button class="knopf klein" onClick=${() => kopieren(st.kalender_url)}>Link kopieren</button></div>`,
    },
    {
      titel: "Termine erkennen (Kurzbefehl)", ok: !!st.termine_letzte,
      inhalt: html`<p class="klein">Damit sich das Training deinen Terminen anpasst (z. B. Zahnarzt), schickt ein Kurzbefehl deine Termine der nächsten 8 Tage an die App. Die genaue Bau-Anleitung steht in der ANLEITUNG, Schritt 7. Diesen Link brauchst du dort:</p>
        <div class="code">${st.ingest_url}</div>
        <div class="zeile abstand"><button class="knopf klein" onClick=${() => kopieren(st.ingest_url)}>Link kopieren</button><button class="knopf klein" onClick=${neu}>Prüfen</button></div>`,
    },
    {
      titel: "Schulsport-Rhythmus", ok: !!d.ein.schulsport_referenz,
      inhalt: html`<p class="klein">Hast du in dieser Woche (Mittwoch) Schulsport?</p>
        <div class="zeile"><button class="knopf klein" onClick=${async () => { await sb.from("einstellungen").update({ schulsport_referenz: plusTage(montag(heute()), 2) }).eq("id", 1); neu(); }}>Ja, diese Woche</button>
          <button class="knopf klein" onClick=${async () => { await sb.from("einstellungen").update({ schulsport_referenz: plusTage(montag(heute()), 9) }).eq("id", 1); neu(); }}>Nein, nächste Woche</button></div>`,
    },
    {
      titel: "Startwerte (optional)", ok: e.startwerte,
      inhalt: html`<p class="klein">Miss einmal deine Umfänge (Arme entspannt, Brust, Taille, Hüfte, Oberschenkel). Das dauert 3 Minuten und zeigt dir später, was sich verändert hat.</p>
        <div class="zeile"><a class="knopf klein" href="#/fortschritt" style="text-decoration:none">Zu Fortschritt → Körper</a><button class="knopf klein" onClick=${() => markieren("startwerte")}>✓ Erledigt / später</button></div>`,
    },
    {
      titel: "Ersten Plan erstellen", ok: e.fertig,
      inhalt: html`<p class="klein">Lädt deine Trainings, berechnet die Tagesform und erstellt den Plan.</p>
        <button class="knopf primaer" onClick=${() => aktion("plan", async () => {
          await api("sync").catch(() => null);
          await api("plan");
          if (wochentag(heute()) >= 5) await api("plan", { woche: plusTage(montag(heute()), 7) });
          await markieren("fertig");
          toast("🎉 Fertig eingerichtet!");
          location.hash = "#/heute";
        })}>${laeuft === "plan" ? html`<span class="laden"></span>` : "Los geht's"}</button>`,
    },
  ];
  const fertig = schritte.filter((s) => s.ok).length;
  return html`
    <${Kopf} titel="Einrichtung" unter=${`${fertig} von ${schritte.length} erledigt`} />
    <div style="margin-bottom:14px"><${Balken} wert=${fertig} max=${schritte.length} /></div>
    ${schritte.map((s, i) => html`<div class="karte"><div class="schritt"><div class="nr ${s.ok ? "ok" : ""}">${s.ok ? "✓" : i + 1}</div>
      <div><h3 style="margin-bottom:8px">${s.titel}</h3>${s.inhalt}</div></div></div>`)}
  `;
}

// ---------------------------------------------------------------------
// App-Rahmen
// ---------------------------------------------------------------------
function App() {
  const [session, setSession] = useState(undefined);
  const [t, setT] = useState(null);
  const [sportarten, setSportarten] = useState([]);
  const [sz, setSz] = useState(0);
  const { pfad, query } = useRoute();
  const [frisch, setFrisch] = useState(0);
  useEffect(() => {
    let weg = Date.now();
    const f = () => { if (document.visibilityState === "hidden") weg = Date.now(); else if (Date.now() - weg > 60000) setFrisch((x) => x + 1); };
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, []);
  toastSetzen = (x) => { setT(x); clearTimeout(window.__tt); window.__tt = setTimeout(() => setT(null), 3200); };

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (session) sb.from("sportarten").select("*").order("id").then(({ data }) => setSportarten(data || []));
  }, [session, sz]);

  if (session === undefined) return html`<div class="app"><${Laden} /></div>`;
  const toastEl = t && html`<div class="toast">${t}</div>`;
  if (!session) return html`${toastEl}<${Anmeldung} />`;

  const tabs = [["/heute", ICONS.heute, "Heute"], ["/woche", ICONS.woche, "Woche"], ["/fortschritt", ICONS.fortschritt, "Fortschritt"], ["/coach", ICONS.coach, "Coach"], ["/ziele", ICONS.ziele, "Ziele"]];
  let seite;
  switch (pfad) {
    case "/woche": seite = html`<${Woche} sportarten=${sportarten} />`; break;
    case "/fortschritt": seite = html`<${Fortschritt} />`; break;
    case "/coach": seite = html`<${Coach} />`; break;
    case "/ziele": seite = html`<${Ziele} />`; break;
    case "/einstellungen": seite = html`<${Einstellungen} sportarten=${sportarten} sportartenNeu=${() => setSz(sz + 1)} />`; break;
    case "/einrichtung": seite = html`<${Einrichtung} query=${query} />`; break;
    default: seite = html`<${Heute} sportarten=${sportarten} />`;
  }
  return html`
    ${toastEl}
    <div class="app" key=${pfad + frisch}>${seite}</div>
    <nav class="nav">${tabs.map(([p, ico, txt]) => html`<a href=${"#" + p} class=${pfad === p || (p === "/heute" && !tabs.some((x) => x[0] === pfad) && !["/einstellungen", "/einrichtung"].includes(pfad)) ? "aktiv" : ""}><span class="ico">${ico}</span>${txt}</a>`)}</nav>
  `;
}

render(html`<${App} />`, document.getElementById("app"));

if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
