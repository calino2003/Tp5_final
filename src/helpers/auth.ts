import 'dotenv/config';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { rol_usuario } from '../generated/prisma/client.js';

// ============================================================
//  [TP5 SEGURIDAD] Autenticación (bcrypt + JWT) y autorización (RBAC)
//
//  Material de la clase:
//    - bcrypt  -> "Bcrypt Conceptos Generales": hash con sal y coste,
//                 ciclo de registro/autenticación, límites y buenas prácticas.
//    - JWT     -> "Rutas públicas, privadas y ocultas + JWT": claims,
//                 middleware de autenticación/autorización, 401 vs 403.
//
//  Reglas que se respetan acá:
//    - Nunca se guarda ni se compara la contraseña en texto plano: solo el
//      hash completo. Se usa bcrypt.compare, jamás comparar hashes a mano.
//    - API asincrónica (hash/compare): no se usa hashSync/compareSync porque
//      bloquean el event loop. En un login eso es un cuello de botella.
//    - El login responde de la misma forma sea cual sea el motivo (usuario
//      inexistente o contraseña mala): no se enumera cuentas.
//    - El payload del JWT NO está cifrado, solo firmado: por eso lleva
//      apenas `sub` (id_usuario) y `rol`, nada más.
// ============================================================

// --- Configuración -------------------------------------------------------
// Se exige al arrancar: sin secreto no se enciende la API. Es una
// recomendación explícita del material (no arrancar con secretos por defecto).
const secreto = process.env.JWT_SECRET;
if (!secreto) {
    throw new Error('Falta la variable JWT_SECRET en el archivo .env. Generala con: openssl rand -hex 32');
}
if (secreto.length < 32) {
    throw new Error('JWT_SECRET demasiado corto: usá al menos 32 caracteres (ej: openssl rand -hex 32).');
}

// Coste de bcrypt. No hay un valor óptimo universal: hay que medirlo en el
// server real. 10 es lo habitual para este tipo de TP.
export const COSTE_BCRYPT = 10;

// Duración corta del access token (en segundos). Sin mecanismo de revocación,
// la expiración corta es la mitigación mínima. Si no se hace refresh token,
// conviene dejarlo aclarado en la documentación.
export const DURACION_TOKEN = 60 * 60; // 1 hora

// Se fija el algoritmo y el emisor/audiencia: el material insiste en NO
// confiar en el `alg` que trae el token. Si alguien manda un token con
// otro algoritmo, verify lo rechaza.
const ALGORITMOS = ['HS256'] as const;
const ISSUER = 'distribuidora-api';
const AUDIENCE = 'distribuidora-clientes';

// --- Contraseñas ----------------------------------------------------------

// Devuelve el hash completo (con su sal). bcrypt ya genera la sal sola.
export function hashPassword(contrasena: string): Promise<string> {
    return bcrypt.hash(contrasena, COSTE_BCRYPT);
}

// Verifica una contraseña contra el hash almacenado. Devuelve false si no
// coincide (nunca lanza por contraseña incorrecta).
export function comparePassword(contrasena: string, hash: string): Promise<boolean> {
    return bcrypt.compare(contrasena, hash);
}

// --- Token ----------------------------------------------------------------

// Lo mínimo que viaja dentro del token. `sub` (el id) va como claim estándar,
// no dentro del payload a mano.
export interface DatosToken {
    id_usuario: number;
    rol: rol_usuario;
}

// Firma un nuevo token.
export function generarToken(datos: DatosToken): string {
    return jwt.sign(
        { rol: datos.rol },                    // payload mínimo: sin datos sensibles
        secreto!,
        {
            subject: String(datos.id_usuario), // claim `sub`
            issuer: ISSUER,
            audience: AUDIENCE,
            expiresIn: DURACION_TOKEN,
            algorithm: 'HS256'
        }
    );
}

// --- Middlewares ----------------------------------------------------------

// 401 = no hay token, o está malformado/vencido/firmado con otra clave.
// 403 = el token es válido pero el rol no alcanza (ver permitirRoles).
export const verificarToken: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const cabecera = req.headers.authorization;

    if (!cabecera || !cabecera.startsWith('Bearer ')) {
        res.status(401).json({ error: "Falta el token de autenticación." });
        return;
    }

    try {
        const payload = jwt.verify(cabecera.slice(7), secreto!, {
            algorithms: [...ALGORITMOS],
            issuer: ISSUER,
            audience: AUDIENCE
        }) as jwt.JwtPayload;

        const id = Number(payload.sub);
        // El req.usuario se arma SOLO con claims verificados por el servidor,
        // nunca con datos que mandó el cliente.
        if (!Number.isInteger(id) || id <= 0 || typeof payload.rol !== 'string') {
            res.status(401).json({ error: "Token inválido." });
            return;
        }

        req.usuario = { id_usuario: id, rol: payload.rol as rol_usuario };
        next();
    } catch {
        // No se explica el motivo real (vencido, firma incorrecta, etc.):
        // respuesta genérica para no dar información a un atacante.
        res.status(401).json({ error: "Token inválido o expirado." });
    }
};

// Autorización por rol (RBAC). Se encadena después de verificarToken:
//     router.delete('/:id', verificarToken, permitirRoles('admin'), ctrl.eliminar)
export function permitirRoles(...roles: rol_usuario[]): RequestHandler {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.usuario) {
            // Sin usuario en la request el middleware se usó mal (sin verificarToken antes)
            res.status(401).json({ error: "Falta el token de autenticación." });
            return;
        }
        if (!roles.includes(req.usuario.rol)) {
            // 403, no 401: el token es válido, lo que falta es permiso.
            res.status(403).json({ error: "No tenés permiso para realizar esta operación." });
            return;
        }
        next();
    };
}

// --- Tipos ----------------------------------------------------------------

// Agrega `req.usuario` a las requests de Express.
// Si no existe, significa que la ruta no pasó por verificarToken.
declare global {
    namespace Express {
        interface Request {
            usuario?: { id_usuario: number; rol: rol_usuario };
        }
    }
}
