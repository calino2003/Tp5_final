import { Router } from 'express';
import productoController from '../controllers/productos.controller.js';
import { validar } from '../middlewares/validar.middleware.js';
import { verificarToken } from '../helpers/auth.js';
import { actualizarProducto, actualizarProductoParcial, crearProducto, filtrosProducto } from '../validators/productos.validators.js';

// [TP5 SEGURIDAD] Rutas mixtas: los GET son PÚBLICOS (el catálogo de
// productos es lo que un cliente consulta para armar un pedido) y las
// escrituras son PRIVADAS (alta, modificación y baja de productos).
//
// Capa de validación antes del controller (express-validator), igual que el
// resto del TP. `verificarToken` va antes del validador: primero se mira quién
// es, después se mira qué mandó.
const router = Router();

// --- PÚBLICAS (solo lectura) ---
router.get('/', ...validar(filtrosProducto, 'query'), productoController.obtenerTodos);

// La estadística de productos muestra stock y valorización del inventario:
// no es catálogo, es información interna -> exige token.
// Va ANTES de /:id, si no Express la interpreta como un id.
router.get('/estadisticas', verificarToken, productoController.estadisticas);

router.get('/:id', productoController.obtenerPorId);

// --- PRIVADAS (escrituras) ---
router.post('/', verificarToken, ...validar(crearProducto), productoController.crear);
router.put('/:id', verificarToken, ...validar(actualizarProducto), productoController.actualizar);
router.patch('/:id', verificarToken, ...validar(actualizarProductoParcial), productoController.actualizarParcial);
router.delete('/:id', verificarToken, productoController.eliminar);

export default router;
