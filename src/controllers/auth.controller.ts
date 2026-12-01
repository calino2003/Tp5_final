import type { NextFunction, Request, Response } from 'express';
import usuarioModel from '../models/usuario.model.js';
import { comparePassword, DURACION_TOKEN, generarToken, hashPassword } from '../helpers/auth.js';
import { leerId, ID_INVALIDO } from '../utils/params.js';

// ============================================================
//  [TP5 SEGURIDAD] Login + administración de usuarios
//
//  Material: "Bcrypt Conceptos Generales" (§4 ciclo de registro/autenticación,
//  §6.4 no enumerar cuentas) y "Rutas públicas, privadas y JWT" (401 vs 403).
// ============================================================

// Hash bcrypt real que NO corresponde a ninguna cuenta. Se usa para que un
// login con usuario inexistente tarde lo mismo que uno con contraseña mala:
// sin esto, responder "al instante" delata que el usuario no existe
// (ataque de enumeración de usuarios / diferenciación de tiempo).
// Generado con: node scripts/generar_hash_seed.mjs "..."
const HASH_PARA_IGUALAR_TIEMPO = '$2b$10$zjDwvsm4FbunI79UhlAFo.9I3NPIvKwx5YUnEpN3aKA.DF5OYGRTG';

// Respuesta idéntica para "usuario inexistente" y "contraseña incorrecta":
// un atacante no puede averiguar qué usernames existen.
const CREDENCIALES_INVALIDAS = { error: "Credenciales inválidas." };

class AuthController {
    // POST /api/auth/login  (ruta PÚBLICA)
    async login(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const { username, password } = req.body;

            const usuario = await usuarioModel.buscarPorUsername(username);

            if (!usuario) {
                // Mismo trabajo criptográfico que si existiera, para que el
                // tiempo de respuesta sea indistinguible.
                await comparePassword(password, HASH_PARA_IGUALAR_TIEMPO);
                res.status(401).json(CREDENCIALES_INVALIDAS);
                return;
            }

            const coincide = await comparePassword(password, usuario.password);
            if (!coincide) {
                res.status(401).json(CREDENCIALES_INVALIDAS);
                return;
            }

            // Recién acá (con la contraseña ya verificada) se revisa si la
            // cuenta está activa. Como exige la contraseña correcta, no
            // aporta información a quien no la tiene.
            if (!usuario.activo) {
                res.status(403).json({ error: "La cuenta está desactivada. Consultá al administrador." });
                return;
            }

            const token = generarToken({ id_usuario: usuario.id_usuario, rol: usuario.rol });

            // Nunca se devuelve el hash.
            const { password: _omitida, ...usuarioSeguro } = usuario;

            res.status(200).json({
                mensaje: "Autenticación exitosa.",
                token,
                token_type: "Bearer",
                expira_en: DURACION_TOKEN,
                usuario: usuarioSeguro
            });
        } catch (error) {
            next(error);
        }
    }

    // POST /api/usuarios  (solo admin)
    async crear(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            // La contraseña llega en texto plano desde la validación y acá se
            // hashea: nunca se persiste ni se loguea en claro.
            const hash = await hashPassword(req.body.password);
            const usuario = await usuarioModel.crear({ ...req.body, password: hash });

            res.status(201).json({ mensaje: "Usuario creado exitosamente", id_usuario: usuario.id_usuario });
        } catch (error) {
            next(error);
        }
    }

    // GET /api/usuarios  (solo admin)
    async obtenerTodos(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const usuarios = await usuarioModel.obtenerTodos(req.query);
            res.status(200).json(usuarios);
        } catch (error) {
            next(error);
        }
    }

    // GET /api/usuarios/:id  (solo admin)
    async obtenerPorId(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = leerId(req.params.id);
            if (id === null) {
                res.status(400).json(ID_INVALIDO);
                return;
            }
            const usuario = await usuarioModel.obtenerPorId(id);
            if (!usuario) {
                res.status(404).json({ error: "Usuario no encontrado." });
                return;
            }
            res.status(200).json(usuario);
        } catch (error) {
            next(error);
        }
    }

    // PUT /api/usuarios/:id  (solo admin)
    // OJO: acá NO se cambia el rol. Si el body trae `rol`, matchedData lo
    // descarta (el esquema no lo incluye) -> no hay escalada de privilegios.
    async actualizar(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = leerId(req.params.id);
            if (id === null) {
                res.status(400).json(ID_INVALIDO);
                return;
            }
            const datos: Record<string, any> = { ...req.body };
            if (datos.password) {
                datos.password = await hashPassword(datos.password);
            }
            await usuarioModel.actualizar(id, datos);
            res.status(200).json({ mensaje: "Usuario actualizado exitosamente" });
        } catch (error) {
            next(error);
        }
    }

    // PATCH /api/usuarios/:id  (solo admin) - mismo criterio: sin rol
    async actualizarParcial(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = leerId(req.params.id);
            if (id === null) {
                res.status(400).json(ID_INVALIDO);
                return;
            }
            const datos: Record<string, any> = { ...req.body };
            if (datos.password) {
                datos.password = await hashPassword(datos.password);
            }
            const resultado = await usuarioModel.actualizarParcial(id, datos);
            if (!resultado) {
                res.status(400).json({ error: "Debe enviar al menos un campo válido a modificar." });
                return;
            }
            res.status(200).json({ mensaje: "Usuario actualizado parcialmente" });
        } catch (error) {
            next(error);
        }
    }

    // PUT /api/usuarios/:id/rol  (solo admin)
    // Único camino para cambiar el rol: explícito, auditado y reservado a admin.
    async cambiarRol(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = leerId(req.params.id);
            if (id === null) {
                res.status(400).json(ID_INVALIDO);
                return;
            }
            await usuarioModel.cambiarRol(id, req.body.rol);
            res.status(200).json({ mensaje: `Rol actualizado a '${req.body.rol}' exitosamente` });
        } catch (error) {
            next(error);
        }
    }

    // DELETE /api/usuarios/:id  (solo admin) - soft delete, igual que empleados
    async eliminar(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = leerId(req.params.id);
            if (id === null) {
                res.status(400).json(ID_INVALIDO);
                return;
            }
            await usuarioModel.eliminar(id);
            res.status(200).json({ mensaje: "Usuario desactivado exitosamente (no se borra para conservar su historial)" });
        } catch (error) {
            next(error);
        }
    }

    // PUT /api/usuarios/:id/reactivar  (solo admin)
    async reactivar(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const id = leerId(req.params.id);
            if (id === null) {
                res.status(400).json(ID_INVALIDO);
                return;
            }
            await usuarioModel.reactivar(id);
            res.status(200).json({ mensaje: "Usuario reactivado exitosamente" });
        } catch (error) {
            next(error);
        }
    }
}

export default new AuthController();
