import { Router } from 'express';
import territorioController from '../controllers/territorio.controller.js';
import { validar } from '../middlewares/validar.middleware.js';
import { verificarToken } from '../helpers/auth.js';
import { crearLocalidad, filtrosLocalidades, filtrosProvincias } from '../validators/territorio.validators.js';

// [TP5 SEGURIDAD] Rutas mixtas: los GET son catálogos PÚBLICOS (países,
// provincias y localidades son datos de referencia que necesita cualquier
// cliente para armar una dirección), mientras que crear y borrar localidades
// son escrituras PRIVADAS.
//
// Se protege por ruta y no con un bloque global, para que se vea en un solo
// lugar qué operación requiere token. Si mañana un GET pasa a privado, se
// agrega `verificarToken` ahí mismo.
const router = Router();

// --- PÚBLICAS (solo lectura) ---
router.get('/paises', territorioController.obtenerPaises);
router.get('/provincias', ...validar(filtrosProvincias, 'query'), territorioController.obtenerProvincias);
router.get('/localidades', ...validar(filtrosLocalidades, 'query'), territorioController.obtenerLocalidades);
router.get('/localidades/:id', territorioController.obtenerLocalidadPorId);

// --- PRIVADAS (escrituras) ---
router.post('/localidades', verificarToken, ...validar(crearLocalidad), territorioController.crearLocalidad);
router.delete('/localidades/:id', verificarToken, territorioController.eliminarLocalidad);

export default router;
