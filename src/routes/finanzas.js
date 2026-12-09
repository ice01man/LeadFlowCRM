// Finanzas propias del consultor (superadmin): /api/plataforma/finanzas/...
import * as finanzas from '../services/finanzas.js';
import * as resumenes from '../services/finanzasTarjeta.js';
import * as excel from '../services/finanzasExcel.js';

export function montarFinanzas(plataforma) {
  plataforma.get('/finanzas', async (req, res) => res.json(await finanzas.resumen(req.usuario, req.query.mes || finanzas.mesActual())));
  plataforma.get('/finanzas/anual', async (req, res) => res.json(await finanzas.anual(req.usuario, req.query.anio || finanzas.mesActual().slice(0, 4))));
  plataforma.post('/finanzas/movimientos', async (req, res) => res.status(201).json(await finanzas.crearMovimiento(req.usuario, req.body || {})));
  plataforma.put('/finanzas/movimientos/:id', async (req, res) => res.json(await finanzas.actualizarMovimiento(req.usuario, req.params.id, req.body || {})));
  plataforma.delete('/finanzas/movimientos/:id', async (req, res) => res.json(await finanzas.borrarMovimiento(req.usuario, req.params.id)));
  plataforma.post('/finanzas/fijos', async (req, res) => res.status(201).json(await finanzas.crearFijo(req.usuario, req.body || {})));
  plataforma.put('/finanzas/fijos/:id', async (req, res) => res.json(await finanzas.actualizarFijo(req.usuario, req.params.id, req.body || {})));
  plataforma.delete('/finanzas/fijos/:id', async (req, res) => res.json(await finanzas.borrarFijo(req.usuario, req.params.id)));
  // Historial desde una planilla de Excel: primero la vista previa, después la importación
  plataforma.post('/finanzas/importar/vista', async (req, res) => res.json(await excel.vistaPrevia(req.usuario, req.body || {})));
  plataforma.post('/finanzas/importar', async (req, res) => res.json(await excel.importar(req.usuario, req.body || {})));
  // Resúmenes de tarjeta
  plataforma.get('/finanzas/resumenes', async (req, res) => res.json(await resumenes.listar(req.usuario)));
  plataforma.post('/finanzas/resumenes', async (req, res) => res.status(201).json(await resumenes.crear(req.usuario, req.body || {})));
  plataforma.get('/finanzas/resumenes/:id', async (req, res) => res.json(await resumenes.obtener(req.usuario, req.params.id)));
  plataforma.put('/finanzas/resumenes/:id', async (req, res) => res.json(await resumenes.corregir(req.usuario, req.params.id, req.body || {})));
  plataforma.post('/finanzas/resumenes/:id/cargar', async (req, res) => res.json(await resumenes.cargarEnFinanzas(req.usuario, req.params.id, req.body || {})));
  plataforma.delete('/finanzas/resumenes/:id', async (req, res) => res.json(await resumenes.borrar(req.usuario, req.params.id)));
}
