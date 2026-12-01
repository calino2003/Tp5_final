import morgan from 'morgan';
import express, { type NextFunction, type Request, type Response } from 'express';
import prisma from './config/prisma.js';
import errorHandler from './middlewares/errorHandler.middleware.js';
import { permitirRoles, verificarToken } from './helpers/auth.js';
import cors from 'cors';
import authRoutes from './routes/auth.routes.js';
import usuariosRoutes from './routes/usuarios.routes.js';
import proveedoresRoutes from './routes/proveedores.routes.js';
import productosRoutes from './routes/productos.routes.js';
import clientesRoutes from './routes/clientes.routes.js';
import empleadosRoutes from './routes/empleados.routes.js';
import companiasRoutes from './routes/companias.routes.js';
import pedidosRoutes from './routes/pedidos.routes.js';
import detallesPedidoRoutes from './routes/detalles_pedido.routes.js';
import informeRoutes from './routes/informe.routes.js';
import territorioRoutes from './routes/territorio.routes.js';

const app = express();

app.use(morgan('combined')); // morgan loguea cada request en la consola
app.use(express.json());
app.use(cors({ origin: '*' })); // habilita CORS para cualquier origen

// ============================================================
//  [TP5 SEGURIDAD] Matriz de accesos de la API
//
//  Tipos de ruta (infografía "tipos de rutas" del material):
//    - PÚBLICA   : no pide token. Acá solo el health check, el login y los
//                  catálogos de lectura (territorio y productos).
//    - PRIVADA   : exige token verificado (401 si falta o no es válido).
//    - RESTRINGIDA: exige token Y un rol específico (403 si el rol no alcanza).
//
//  No se usa "ruta oculta" como control de seguridad: la URL desconocida no
//  protege nada, lo que protege es este middleware.
//
//  Nota: `verificarToken` y `permitirRoles` van en el punto de montaje para
//  que se lea de un vistazo qué permiso necesita cada módulo. Los routers
//  mixtos (territorio, productos, usuarios) los declaran por ruta adentro.
// ============================================================

// --- RUTAS PÚBLICAS ------------------------------------------------------

// Health check: tiene que seguir público, es lo que usan los tests para
// saber si el servidor y la BD están arriba.
app.get('/api/ping', async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await prisma.$queryRaw<{ mensaje: string }[]>`SELECT 'Conexion exitosa a MySQL Distribuidora' AS mensaje`;
        res.status(200).json(result[0]);
    } catch (error) {
        next(error);
    }
});

// Login: es el endpoint que ENTREGA el token, no puede pedir uno.
app.use('/api/auth', authRoutes);

// Catálogos: los GET son públicos (datos de referencia para armar direcciones
// y pedidos); las escrituras van con verificarToken dentro del router.
app.use('/api', territorioRoutes);
app.use('/api/productos', productosRoutes);

// --- RUTAS PRIVADAS (token obligatorio) ----------------------------------
// A partir de acá, todo lo que no esté montado arriba pide autenticación.

app.use('/api/proveedores', verificarToken, proveedoresRoutes);
app.use('/api/clientes', verificarToken, clientesRoutes);
app.use('/api/empleados', verificarToken, empleadosRoutes);
app.use('/api/companias', verificarToken, companiasRoutes);
app.use('/api/pedidos', verificarToken, pedidosRoutes);
app.use('/api/detalles', verificarToken, detallesPedidoRoutes);

// --- RUTAS RESTRINGIDAS POR ROL -----------------------------------------

// Informe de facturación: solo admin. Un operador autenticado igual no puede
// ver la caja total (403, no 401: su token es válido, le falta el permiso).
app.use('/api/informe', verificarToken, permitirRoles('admin'), informeRoutes);

// Administración de usuarios: también solo admin. Lleva sus middlewares
// declarados por ruta, adentro del router.
app.use('/api/usuarios', usuariosRoutes);

// Cualquier ruta que no existe responde JSON, no HTML - Leo
// Sin esto Express devuelve una página HTML con "Cannot GET /..." y eso no es correcto
app.use((_req, res) => {
    res.status(404).json({ error: "Ruta no encontrada." });
});

// El errorHandler SIEMPRE va al final, después de todas las rutas
// Si lo ponés antes no captura los errores - Juan
app.use(errorHandler.manejar);

export default app;
