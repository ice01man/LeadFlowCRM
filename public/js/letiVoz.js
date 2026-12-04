// Voz de Leti: la usan el chat (leer respuestas) y Plataforma → Leti (elegir la voz). La hace el navegador.
// Leer en voz alta: también lo hace el navegador, con la voz en español que tenga instalada.
export const puedeHablar = 'speechSynthesis' in window;
// Voces femeninas conocidas en español (Windows, Edge, Chrome, Android, Apple). Se prefieren en ese orden.
const FEMENINAS = /elena|tomas?a|sabina|helena|laura|paulina|m[oó]nica|dalia|luc[ií]a|elvira|paloma|isabela|marisol|camila|valentina|francisca|catalina|ximena|larissa|google espa[nñ]ol/i;
let vozElegida = '';
export const vozGuardada = () => vozElegida;
export function elegirVoz(nombre) {
  vozElegida = nombre || '';
  try { localStorage.setItem('leti-voz', vozElegida); } catch { /* sin almacenamiento */ }
}
try { vozElegida = localStorage.getItem('leti-voz') || ''; } catch { /* sin almacenamiento */ }
export const vocesEspanol = () => speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('es'));
export function vozEspanol() {
  const voces = vocesEspanol();
  if (vozElegida) { const v = voces.find((x) => x.name === vozElegida); if (v) return v; }
  const sabrina = voces.find((v) => /sabrina/i.test(v.name)); // la voz elegida para Leti (Windows: Microsoft Sabrina)
  if (sabrina) return sabrina;
  const femenina = (lista) => lista.find((v) => FEMENINAS.test(v.name));
  return femenina(voces.filter((v) => v.lang === 'es-AR')) || femenina(voces.filter((v) => /es-(419|US|MX)/.test(v.lang))) || femenina(voces)
    || voces.find((v) => v.lang === 'es-AR') || voces[0];
}
function textoPlano(t) { return String(t).replace(/```[\s\S]*?```/g, ' ').replace(/[*#`>_]/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/\s+/g, ' ').trim(); }
export function leer(texto, boton) {
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); if (boton?.dataset.hablando) return; }
  const u = new SpeechSynthesisUtterance(textoPlano(texto));
  u.lang = 'es-AR';
  const voz = vozEspanol();
  if (voz) u.voice = voz;
  document.querySelectorAll('[data-hablando]').forEach((b) => { delete b.dataset.hablando; b.textContent = 'Escuchar'; });
  if (boton) { boton.dataset.hablando = '1'; boton.textContent = 'Callar'; }
  u.onend = () => { if (boton) { delete boton.dataset.hablando; boton.textContent = 'Escuchar'; } };
  speechSynthesis.speak(u);
}
