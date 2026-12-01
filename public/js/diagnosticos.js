// Diagnósticos de rentabilidad del consultor: uno por entrevista con un prospecto.
import { el, irA, poner, vaciar, sesion, barra, aviso, conBoton, fecha } from './ui.js';
import { api } from './api.js';

const s = await sesion();
if (!s.esSuperadmin) await irA('/inicio');
barra(s, '/diagnosticos');

const app = vaciar(document.getElementById('app'));
const [lista, verticales, orgs] = await Promise.all([api('GET', '/plataforma/diagnosticos'), api('GET', '/verticales'), api('GET', '/organizaciones')]);
const rubro = new Map(verticales.map((v) => [v.codigo, v.nombre]));
const cliente = new Map(orgs.map((o) => [String(o._id), o.nombre]));
const dinero = (n, mon) => (n === null || n === undefined ? '—' : new Intl.NumberFormat('es-AR', { style: 'currency', currency: mon, maximumFractionDigits: 0 }).format(Math.round(n)));

const cuerpo = el('tbody');
function dibujar() {
  poner(vaciar(cuerpo), lista.map((d) => {
    const r = d.resultados || {};
    const borrar = el('button', { type: 'button', class: 'icono', 'aria-label': `Borrar diagnóstico de ${d.prospecto.nombre}` }, 'Borrar');
    borrar.addEventListener('click', () => conBoton(borrar, async () => {
      if (!confirm(`¿Borrar el diagnóstico de "${d.prospecto.nombre}"? No se puede deshacer.`)) return;
      await api('DELETE', `/plataforma/diagnosticos/${d._id}`);
      lista.splice(lista.indexOf(d), 1);
      aviso('Diagnóstico borrado.');
      dibujar();
    }));
    const resultado = r.resultadoActual;
    return el('tr', {},
      el('td', {}, el('a', { href: `/diagnostico?id=${d._id}` }, d.prospecto.nombre),
        el('div', { class: 'suave chico-texto' }, [rubro.get(d.prospecto.rubro), d.prospecto.localidad].filter(Boolean).join(' · '))),
      el('td', {}, fecha(d.updatedAt)),
      el('td', { class: 'num' }, dinero(r.equilibrioMes, d.moneda)),
      el('td', { class: `num${resultado < 0 ? ' alerta' : resultado > 0 ? ' ok-texto' : ''}` }, resultado === null || resultado === undefined ? '—' : `${resultado < 0 ? 'Pierde' : 'Gana'} ${dinero(Math.abs(resultado), d.moneda)}`),
      el('td', {}, d.organizacionId ? el('span', { class: 'etiqueta ok' }, cliente.get(d.organizacionId) || 'Cliente') : el('span', { class: 'etiqueta' }, 'Prospecto')),
      el('td', { class: 'num' }, borrar));
  }));
}
dibujar();

poner(app,
  el('div', { class: 'encabezado' },
    el('div', {}, el('h1', {}, 'Diagnósticos'), el('p', { class: 'sub' }, 'Rentabilidad de cada prospecto, calculada en la entrevista. Privados: el cliente no los ve.')),
    el('div', { class: 'acciones' }, el('a', { class: 'boton', href: '/diagnostico' }, 'Nuevo diagnóstico'))),
  lista.length
    ? el('section', { class: 'seccion' }, el('div', { class: 'tabla-scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Negocio'), el('th', {}, 'Actualizado'), el('th', { class: 'num' }, 'Equilibrio por mes'), el('th', { class: 'num' }, 'Resultado actual'), el('th', {}, 'Estado'), el('th', {}, ''))),
      cuerpo)))
    : el('section', { class: 'seccion' }, el('h2', {}, 'Todavía no hay diagnósticos'),
      el('p', { class: 'sub' }, 'Abrí uno nuevo en la próxima entrevista: con los costos fijos, el ticket promedio y el costo de la mercadería, el sistema calcula cuánto tiene que vender el negocio para no perder y para ganar lo que quiere.'),
      el('div', { class: 'acciones' }, el('a', { class: 'boton', href: '/diagnostico' }, 'Nuevo diagnóstico'))),
);
