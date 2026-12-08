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
/**
 * Números como se dicen: "$1.500.000" → "1500000 pesos" (sin el punto de miles, que la voz lee como "punto cero cero cero"),
 * "2,5 %" → "2 coma 5 por ciento", "US$ 22,25" → "22 coma 25 dólares".
 */
export function numerosParaVoz(t) {
  const limpio = (n) => n.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(/,(\d+)/, ' coma $1');
  return String(t)
    .replace(/(?:US\$|U\$S|USD)\s?(\d[\d.]*(?:,\d+)?)/gi, (_, n) => `${limpio(n)} dólares`)
    .replace(/\$\s?(-?\d[\d.]*(?:,\d+)?)/g, (_, n) => `${limpio(n)} pesos`)
    .replace(/\b\d{1,3}(?:\.\d{3})+(?:,\d+)?\b/g, (n) => limpio(n))
    .replace(/(\d+),(\d+)/g, '$1 coma $2')
    .replace(/\s?%/g, ' por ciento');
}
function textoPlano(t) { return numerosParaVoz(String(t).replace(/```[\s\S]*?```/g, ' ').replace(/[*#`>_]/g, '').replace(/^\s*[-•]\s+/gm, '')).replace(/\s+/g, ' ').trim(); }
// El navegador carga la lista de voces de a poco: hasta que llega, se espera (como mucho 2 s) para no hablar con la voz por defecto.
function vocesListas() {
  if (speechSynthesis.getVoices().length) return Promise.resolve();
  return new Promise((ok) => {
    const listo = () => { speechSynthesis.removeEventListener?.('voiceschanged', listo); ok(); };
    speechSynthesis.addEventListener?.('voiceschanged', listo);
    setTimeout(listo, 2000);
  });
}

export async function leer(texto, boton) {
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); if (boton?.dataset.hablando) return; }
  await vocesListas();
  const u = new SpeechSynthesisUtterance(textoPlano(texto));
  const voz = vozEspanol();
  // El idioma tiene que ser el de la voz (Sabrina es es-MX): si no coinciden, Chrome y Edge usan la voz por defecto (Raúl).
  if (voz) { u.voice = voz; u.lang = voz.lang; } else u.lang = 'es-AR';
  document.querySelectorAll('[data-hablando]').forEach((b) => { delete b.dataset.hablando; b.textContent = 'Escuchar'; });
  if (boton) { boton.dataset.hablando = '1'; boton.textContent = 'Callar'; }
  u.onend = () => { if (boton) { delete boton.dataset.hablando; boton.textContent = 'Escuchar'; } };
  speechSynthesis.speak(u);
}
