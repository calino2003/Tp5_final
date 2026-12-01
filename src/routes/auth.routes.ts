import { Router } from 'express';
import authController from '../controllers/auth.controller.js';
import { validar } from '../middlewares/validar.middleware.js';
import { login } from '../validators/auth.validators.js';

// [TP5 SEGURIDAD] Rutas de autenticación.
// Hoy solo vive acá el login, que es PÚBLICO: no lleva verificarToken
// porque justamente es el endpoint que entrega el token.
const router = Router();

// POST /api/auth/login -> devuelve el JWT
router.post('/login', ...validar(login), authController.login);

export default router;
