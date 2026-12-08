// Recomendaciones de Leti sobre las finanzas: se arman por código con los últimos resúmenes de tarjeta
// (uno por tarjeta) y lo cargado en Finanzas. La IA no hace cuentas ni inventa montos.
import * as finanzas from './finanzas.js';
import * as tarjeta from './tarjeta.js';
import { db } from '../store/index.js';

const plata = (n) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(Math.round(n || 0));
const pct = (n) => `${new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n)} %`;
const dia = (f) => new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(new Date(f));
const IVA = 1.21;
const VIGENCIA_DIAS = 75; // un resumen más viejo que esto ya no representa la deuda de hoy

/** Tasa mensual (en fracción) con el IVA de los intereses incluido. */
const tasaMes = (t) => ((Number(t.tasas?.tem) || (Number(t.tasas?.tna) || 0) / 12) / 100) * IVA;

/** El último resumen leído de cada tarjeta (marca + banco), si es reciente. */
export async function tarjetasVigentes(usuario, ahora = new Date()) {
  const todos = await db.plataforma.finanzasResumenes.list({ usuarioId: usuario.id, estado: 'listo' }, { sort: { createdAt: -1 }, limit: 60 });
  const por = new Map();
  for (const r of todos) {
    const clave = `${r.marca || '?'}|${r.banco || '?'}`;
    const fecha = new Date(r.fechas?.cierre || r.createdAt);
    if (ahora - fecha > VIGENCIA_DIAS * 864e5) continue;
    const previo = por.get(clave);
    if (!previo || fecha > new Date(previo.fechas?.cierre || previo.createdAt)) por.set(clave, r);
  }
  return [...por.values()].map((r) => ({
    id: String(r._id),
    nombre: [r.marca || 'Tarjeta', r.banco].filter(Boolean).join(' '),
    total: Number(r.montos?.saldoActual) || 0,
    usd: Number(r.usd?.saldoActual) || 0,
    minimo: Number(r.montos?.pagoMinimo) || 0,
    vence: r.fechas?.vencimiento ? new Date(r.fechas.vencimiento) : null,
    tem: Number(r.tasas?.tem) || (Number(r.tasas?.tna) || 0) / 12,
    mensual: tasaMes(r),
    saldoAnterior: Number(r.montos?.saldoAnterior) || 0,
    pagos: Math.abs(Number(r.montos?.pagos) || 0),
    consumos: Number(r.montos?.consumos) || 0,
    intereses: (Number(r.montos?.interesesFinanciacion) || 0) + (Number(r.montos?.interesesPunitorios) || 0),
    punitorios: Number(r.montos?.interesesPunitorios) || 0,
    costos: tarjeta.costosDe(r.montos),
    comisiones: Number(r.montos?.comisiones) || 0,
    cuotas: Array.isArray(r.cuotasAVencer) ? r.cuotasAVencer : [],
    revisar: (r.revision || []).filter((x) => x.estado === 'revisar'),
  })).sort((a, b) => b.mensual - a.mensual);
}

/**
 * Plan "avalancha": cada mes se paga un mínimo estimado en todas (intereses + 5 % del saldo) y lo que sobra
 * va a la de tasa más alta. Suma las cuotas ya compradas que se van a facturar. No cuenta consumos nuevos.
 */
export function simular(tarjetas, presupuesto, { meses = 60 } = {}) {
  const t = tarjetas.map((x) => ({ nombre: x.nombre, saldo: x.total, tasa: x.mensual, cuotas: x.cuotas.map((c) => c.monto) }));
  let intereses = 0;
  const orden = [];
  for (let mes = 1; mes <= meses; mes++) {
    const interes = t.map((x) => (x.saldo > 0 ? x.saldo * x.tasa : 0));
    const deuda = t.map((x, i) => x.saldo + interes[i]);
    const minimos = deuda.map((d, i) => Math.min(d, interes[i] + t[i].saldo * 0.05));
    const sumaMin = minimos.reduce((a, b) => a + b, 0);
    if (sumaMin > presupuesto + 1) return { alcanza: false, mes, necesario: sumaMin, intereses };
    const pago = [...minimos];
    let resto = presupuesto - sumaMin;
    for (const i of t.map((_, i) => i).sort((a, b) => t[b].tasa - t[a].tasa)) {
      const extra = Math.min(resto, deuda[i] - pago[i]);
      pago[i] += extra; resto -= extra;
    }
    intereses += interes.reduce((a, b) => a + b, 0);
    t.forEach((x, i) => {
      const antes = x.saldo;
      x.saldo = Math.max(0, deuda[i] - pago[i]) + (x.cuotas[mes - 1] || 0);
      if (antes > 0 && deuda[i] - pago[i] <= 0.5 && !(x.cuotas.slice(mes - 1).some((c) => c > 0))) orden.push({ nombre: x.nombre, mes });
    });
    const quedan = t.reduce((a, x) => a + x.saldo, 0) + t.reduce((a, x) => a + x.cuotas.slice(mes).reduce((s, c) => s + c, 0), 0);
    if (quedan <= 1) return { alcanza: true, meses: mes, intereses, orden };
  }
  return { alcanza: true, meses: null, intereses, orden, quedan: t.reduce((a, x) => a + x.saldo, 0) };
}

/** Texto de recomendaciones. Con presupuesto (lo que puede pagar por mes), suma el plan de pagos. */
export async function recomendar(usuario, { presupuesto = null } = {}, ahora = new Date()) {
  const tarjetas = await tarjetasVigentes(usuario, ahora);
  if (!tarjetas.length) return 'Para recomendarte algo necesito tus resúmenes de tarjeta. Subilos en Finanzas → Resúmenes de tarjeta (el PDF de cada una) y pedime de nuevo "recomendaciones para mis finanzas".';
  const total = tarjetas.reduce((a, x) => a + x.total, 0);
  const minimos = tarjetas.reduce((a, x) => a + x.minimo, 0);
  const costos = tarjetas.reduce((a, x) => a + x.costos, 0);
  const intereses = tarjetas.reduce((a, x) => a + x.intereses, 0);

  const l = ['**Tus tarjetas** (último resumen de cada una):'];
  for (const x of tarjetas) l.push(`- ${x.nombre}: total ${plata(x.total)}${x.usd ? ` + US$ ${String(x.usd).replace('.', ',')}` : ''}, mínimo ${plata(x.minimo)}${x.vence ? `, vence el ${dia(x.vence)}` : ''} · tasa ${pct(x.tem)} por mes`);
  l.push(`- **Total: ${plata(total)}** · mínimos ${plata(minimos)} · este mes te costaron ${plata(costos)} en intereses, IVA e impuestos.`);

  const c = [];
  // 1. Vencimientos
  const hoy = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate(), 12));
  const vencidas = []; const proximas = [];
  for (const x of tarjetas.filter((x) => x.vence)) {
    const d = Math.round((x.vence - hoy) / 864e5);
    if (d < 0 && d >= -30) vencidas.push(`${x.nombre} venció el ${dia(x.vence)} (mínimo ${plata(x.minimo)})`);
    else if (d >= 0 && d <= 7) proximas.push(`${x.nombre} ${d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`} (${dia(x.vence)})`);
  }
  if (vencidas.length) c.push(`**${vencidas.join('; ')}.** Si no la pagaste, pagá al menos el mínimo cuanto antes: desde el vencimiento corren intereses punitorios y te pueden informar como moroso.`);
  if (proximas.length) c.push(`**Vencen pronto: ${proximas.join(', ')}.** Pagá antes del vencimiento para no sumar punitorios.`);
  // 2. Pago anterior casi nulo (débito automático que no pasó, por ejemplo)
  const casiNulo = (x) => x.saldoAnterior > 10000 && x.pagos < x.saldoAnterior * 0.01;
  for (const x of tarjetas.filter(casiNulo)) {
    c.push(`En ${x.nombre} el pago del mes anterior fue de apenas ${plata(x.pagos)} sobre ${plata(x.saldoAnterior)}. Si tenés débito automático, revisá que haya saldo en la cuenta el día del vencimiento: ese pago faltante te generó ${plata(x.intereses)} de intereses.`);
  }
  for (const x of tarjetas.filter((x) => x.punitorios > 0)) c.push(`En ${x.nombre} pagaste ${plata(x.punitorios)} de punitorios: se cobran por pagar tarde o menos del mínimo.`);
  // 3. Prioridad: la de tasa más alta con deuda grande
  const conDeuda = tarjetas.filter((x) => x.total > 0);
  const cara = conDeuda[0];
  if (cara) {
    const porCien = 100000 * cara.mensual;
    c.push(`**Prioridad: ${cara.nombre}** (la tasa más alta, ${pct(cara.tem)} por mes + IVA). Pagá el mínimo en las demás y todo lo que puedas de más en esta: cada ${plata(100000)} extra te ahorra unos ${plata(porCien)} de intereses por mes.`);
  }
  const barata = conDeuda.at(-1);
  if (cara && barata && cara !== barata && cara.tem - barata.tem >= 0.5) {
    c.push(`Si vas a financiar algo, que sea en ${barata.nombre} (${pct(barata.tem)} por mes) y no en ${cara.nombre} (${pct(cara.tem)}).`);
  }
  // 4. Lo que cuesta financiar
  if (intereses > 0) c.push(`Este mes se fueron ${plata(costos)} solo en costos de las tarjetas. A este ritmo son unos ${plata(costos * 12)} por año que no compran nada.`);
  // 5. Deuda que crece
  for (const x of tarjetas.filter((x) => !casiNulo(x) && x.consumos > x.pagos && x.saldoAnterior > 0 && x.total > x.saldoAnterior)) {
    c.push(`En ${x.nombre} los consumos nuevos (${plata(x.consumos)}) superaron lo que pagaste (${plata(x.pagos)}): la deuda subió ${plata(x.total - x.saldoAnterior)} en el mes. Mientras estés financiando, frená las compras nuevas en esa tarjeta.`);
  }
  // 6. Cuotas ya comprometidas
  const porMes = new Map();
  for (const x of tarjetas) for (const q of x.cuotas) porMes.set(q.mes, (porMes.get(q.mes) || 0) + q.monto);
  const proximos = [...porMes].sort(([a], [b]) => a.localeCompare(b)).slice(0, 4);
  if (proximos.length) {
    const nombre = (m) => new Intl.DateTimeFormat('es-AR', { month: 'long', timeZone: 'UTC' }).format(new Date(`${m}-15T12:00:00Z`));
    c.push(`Ya tenés cuotas compradas que se van a facturar: ${proximos.map(([m, v]) => `${nombre(m)} ${plata(v)}`).join(', ')}. Eso entra en el resumen aunque no compres nada más; evitá sumar cuotas nuevas hasta que bajen.`);
  }
  // 7. Comisiones y cosas para revisar
  for (const x of tarjetas.filter((x) => x.comisiones > 0)) c.push(`${x.nombre} te cobró ${plata(x.comisiones)} de comisiones: pedí que te las bonifiquen (muchos bancos lo hacen si lo pedís).`);
  for (const x of tarjetas.filter((x) => x.revisar.length)) c.push(`En ${x.nombre} hay ${x.revisar.length === 1 ? 'algo' : `${x.revisar.length} cosas`} para revisar en las cuentas del resumen: ${x.revisar.map((r) => r.titulo.toLowerCase()).join(', ')} (lo ves en Finanzas → Resúmenes).`);
  // 8. Con los ingresos cargados en Finanzas
  const r = await finanzas.resumen(usuario);
  const p = r.monedas.find((m) => m.moneda === 'ARS');
  if (p?.ingresos > 0) {
    const peso = (minimos / p.ingresos) * 100;
    c.push(`Los mínimos de las tarjetas son el ${Math.round(peso)} % de lo que entró este mes (${plata(p.ingresos)}).${peso > 30 ? ' Es mucho: conviene bajar la deuda antes de sumar gastos.' : ''}`);
  } else {
    c.push('Cargá tus ingresos en Finanzas (o decime "cobré … de …") y te digo qué parte de lo que entra se llevan las tarjetas.');
  }

  l.push('', '**Recomendaciones**', ...c.map((x, i) => `${i + 1}. ${x}`));

  // Plan de pagos
  if (presupuesto > 0) {
    const s = simular(tarjetas, presupuesto);
    const conMin = simular(tarjetas, minimos);
    l.push('', `**Plan pagando ${plata(presupuesto)} por mes** (sin compras nuevas):`);
    if (!s.alcanza) l.push(`- No alcanza: solo los intereses y mínimos estimados ya piden unos ${plata(s.necesario)} por mes. Hay que subir el monto o bajar gastos.`);
    else {
      l.push(s.meses ? `- Terminás de pagar todo en **${s.meses} ${s.meses === 1 ? 'mes' : 'meses'}**, con unos ${plata(s.intereses)} de intereses en total.` : `- En 5 años todavía quedarían ${plata(s.quedan)}: el monto no alcanza para bajar la deuda.`);
      if (s.orden.length) l.push(`- Orden en que se cancelan: ${s.orden.map((o) => `${o.nombre} (mes ${o.mes})`).join(', ')}.`);
      if (conMin.alcanza && s.meses && (!conMin.meses || conMin.meses > s.meses)) l.push(`- Pagando solo los mínimos de hoy (${plata(minimos)}) tardarías ${conMin.meses ? `${conMin.meses} meses` : 'más de 5 años'} y pagarías unos ${plata(conMin.intereses)} de intereses.`);
    }
  } else {
    l.push('', 'Si me decís cuánto podés pagar por mes ("plan de pagos con 1.500.000 por mes"), te armo el plan y cuánto tardás en salir.');
  }
  l.push('', '_Son cuentas hechas con tus resúmenes (tasas de cada tarjeta, IVA incluido). No es asesoramiento financiero._');
  return l.join('\n');
}

/** Resumen corto de las tarjetas para cuando la IA responde una pregunta abierta de plata. */
export async function contextoTarjetas(usuario) {
  const t = await tarjetasVigentes(usuario);
  if (!t.length) return '';
  return `Tarjetas (últimos resúmenes, datos reales): ${t.map((x) => `${x.nombre}: total ${plata(x.total)}, mínimo ${plata(x.minimo)}, tasa ${pct(x.tem)} mensual`).join('; ')}. Total ${plata(t.reduce((a, x) => a + x.total, 0))}.`;
}
