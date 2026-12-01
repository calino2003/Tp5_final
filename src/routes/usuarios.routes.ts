import { Router } from 'express';
import authController from '../controllers/auth.controller.js';
import { validar } from '../middlewares/validar.middleware.js';
import { verificarToken, permitirRoles } from '../helpers/auth.js';
import {
    cambiarRol,
    crearUsuario,
    actualizarUsuario,
    actualizarUsuarioParcial,
    filtrosUsuario
} from '../validators/auth.validators.js';

// [TP5 SEGURIDAD] Administración de usuarios.
// TODA esta ruta es privada y además exige rol admin: es la lista de cuentas
// (con emails y roles), no puede quedar abierta.
//
// Se protege por ruta (no global) para que se vea en un solo lugar qué
// permiso necesita cada operación - mismo criterio que la infografía
// "tipos de rutas" del material.
const router = Router();

// Se encadenan los dos middlewares: primero se valida el token (401 si falta
// o está mal) y recién después se mira el rol (403 si no alcanza).
router.get('/', verificarToken, permitirRoles('admin'), ...validar(filtrosUsuario, 'query'), authController.obtenerTodos);
router.get('/:id', verificarToken, permitirRoles('admin'), authController.obtenerPorId);
router.post('/', verificarToken, permitirRoles('admin'), ...validar(crearUsuario), authController.crear);
router.put('/:id', verificarToken, permitirRoles('admin'), ...validar(actualizarUsuario), authController.actualizar);
router.patch('/:id', verificarToken, permitirRoles('admin'), ...validar(actualizarUsuarioParcial), authController.actualizarParcial);

// Cambio de rol: operación aparte y explícita. No está en el PUT/PATCH a
// propósito, así nadie puede mandarse el rol por el body de una edición común.
router.put('/:id/rol', verificarToken, permitirRoles('admin'), ...validar(cambiarRol), authController.cambiarRol);

// Van después de los GET para que /:id no se los coma.
router.put('/:id/reactivar', verificarToken, permitirRoles('admin'), authController.reactivar);
router.delete('/:id', verificarToken, permitirRoles('admin'), authController.eliminar);

export default router;
