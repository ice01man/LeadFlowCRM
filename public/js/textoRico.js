// Muestra el texto de un modelo de IA con un formato mínimo (párrafos, listas, títulos, negrita, código),
// armado con nodos del DOM: nunca se interpreta HTML, así que no hay riesgo de inyección.
import { el } from './ui.js';

/** **negrita** y `código` dentro de una línea. */
function enLinea(texto) {
  const partes = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let ultimo = 0;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    if (m.index > ultimo) partes.push(texto.slice(ultimo, m.index));
    partes.push(m[1] !== undefined ? el('strong', {}, m[1]) : el('code', {}, m[2]));
    ultimo = re.lastIndex;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}

export function textoRico(texto = '') {
  const bloques = [];
  const lineas = String(texto).replace(/\r/g, '').split('\n');
  let parrafo = [];
  let lista = null;
  const cerrarParrafo = () => {
    if (parrafo.length) bloques.push(el('p', {}, parrafo.flatMap((t, i) => (i ? [el('br'), ...enLinea(t)] : enLinea(t)))));
    parrafo = [];
  };
  const cerrarLista = () => { if (lista) bloques.push(lista); lista = null; };

  for (let i = 0; i < lineas.length; i += 1) {
    const l = lineas[i];
    if (/^\s*```/.test(l)) { // bloque de código
      cerrarParrafo(); cerrarLista();
      const codigo = [];
      for (i += 1; i < lineas.length && !/^\s*```/.test(lineas[i]); i += 1) codigo.push(lineas[i]);
      bloques.push(el('pre', {}, el('code', {}, codigo.join('\n'))));
      continue;
    }
    const vineta = /^\s*[-*•]\s+(.*)$/.exec(l);
    const numero = /^\s*(\d+)[.)]\s+(.*)$/.exec(l);
    const titulo = /^\s*#{1,4}\s+(.*)$/.exec(l);
    if (vineta || numero) {
      cerrarParrafo();
      const tipo = vineta ? 'ul' : 'ol';
      if (!lista || lista.tagName.toLowerCase() !== tipo) { cerrarLista(); lista = el(tipo, numero && numero[1] !== '1' ? { start: numero[1] } : {}); }
      lista.append(el('li', {}, enLinea(vineta ? vineta[1] : numero[2])));
    } else if (titulo) {
      cerrarParrafo(); cerrarLista();
      bloques.push(el('p', { class: 'leti-titulo' }, enLinea(titulo[1].replace(/\*\*/g, ''))));
    } else if (!l.trim()) {
      cerrarParrafo(); cerrarLista();
    } else {
      cerrarLista();
      parrafo.push(l.trim());
    }
  }
  cerrarParrafo(); cerrarLista();
  return bloques;
}
