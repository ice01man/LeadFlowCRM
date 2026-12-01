// Lector mínimo de archivos .xlsx en el navegador, sin librerías.
// Un .xlsx es un zip con XML adentro: se lee el índice del zip, se descomprime cada parte con
// DecompressionStream y se interpretan las hojas con DOMParser. Devuelve los valores ya calculados
// que guardó Excel (no evalúa fórmulas).

const texto = new TextDecoder();

async function inflar(bytes) {
  const flujo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(flujo).arrayBuffer());
}

/** Índice del zip: nombre → { metodo, inicio, tamano }. */
function indiceZip(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (v.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new Error('El archivo no es un Excel (.xlsx) válido.');
  const cantidad = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  const entradas = new Map();
  for (let k = 0; k < cantidad; k += 1) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('El índice del archivo está dañado.');
    const metodo = v.getUint16(p + 10, true);
    const comprimido = v.getUint32(p + 20, true);
    const largoNombre = v.getUint16(p + 28, true);
    const largoExtra = v.getUint16(p + 30, true);
    const largoComentario = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const nombre = texto.decode(buf.subarray(p + 46, p + 46 + largoNombre));
    entradas.set(nombre, { metodo, comprimido, local });
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return { entradas, v };
}

async function leerEntrada(buf, zip, nombre) {
  const e = zip.entradas.get(nombre);
  if (!e) return null;
  const { v } = zip;
  const inicio = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
  const datos = buf.subarray(inicio, inicio + e.comprimido);
  if (e.metodo === 0) return texto.decode(datos);
  if (e.metodo === 8) return texto.decode(await inflar(datos));
  throw new Error('El archivo usa una compresión que no se puede leer.');
}

const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
const columna = (ref) => {
  let n = 0;
  for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Lee el archivo y devuelve Map(nombre de hoja → filas), cada fila un array de valores (número, texto, booleano o null). */
export async function leerXlsx(archivo) {
  const buf = new Uint8Array(await archivo.arrayBuffer());
  const zip = indiceZip(buf);
  const libro = await leerEntrada(buf, zip, 'xl/workbook.xml');
  if (!libro) throw new Error('El archivo no es un Excel (.xlsx) válido.');
  const relaciones = xml(await leerEntrada(buf, zip, 'xl/_rels/workbook.xml.rels') || '<x/>');
  const destino = new Map([...relaciones.getElementsByTagName('Relationship')].map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const compartidosXml = await leerEntrada(buf, zip, 'xl/sharedStrings.xml');
  const compartidos = compartidosXml
    ? [...xml(compartidosXml).getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join(''))
    : [];

  const hojas = new Map();
  for (const hoja of xml(libro).getElementsByTagName('sheet')) {
    const nombre = hoja.getAttribute('name');
    let ruta = destino.get(hoja.getAttribute('r:id')) || '';
    ruta = ruta.startsWith('/') ? ruta.slice(1) : `xl/${ruta}`;
    const contenido = await leerEntrada(buf, zip, ruta);
    if (!contenido) continue;
    const filas = [];
    for (const fila of xml(contenido).getElementsByTagName('row')) {
      const r = Number(fila.getAttribute('r')) - 1;
      const valores = [];
      for (const c of fila.getElementsByTagName('c')) {
        const tipo = c.getAttribute('t');
        const vNodo = c.getElementsByTagName('v')[0];
        let valor = null;
        if (tipo === 's') valor = vNodo ? compartidos[Number(vNodo.textContent)] ?? null : null;
        else if (tipo === 'inlineStr') valor = [...c.getElementsByTagName('t')].map((t) => t.textContent).join('');
        else if (tipo === 'str') valor = vNodo ? vNodo.textContent : null;
        else if (tipo === 'b') valor = vNodo ? vNodo.textContent === '1' : null;
        else if (tipo === 'e') valor = null;
        else if (vNodo && vNodo.textContent !== '') valor = Number(vNodo.textContent);
        valores[columna(c.getAttribute('r'))] = valor;
      }
      filas[r] = Array.from(valores, (x) => (x === undefined ? null : x));
    }
    hojas.set(nombre, Array.from(filas, (x) => x || []));
  }
  return hojas;
}
