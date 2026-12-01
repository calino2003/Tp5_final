import type { Prisma, rol_usuario } from '../generated/prisma/client.js';
import prisma from '../config/prisma.js';

// ============================================================
//  [TP5 SEGURIDAD] Modelo de usuarios (login + roles)
//
//  Regla de oro: el hash de la contraseña NUNCA sale de esta capa.
//  Todas las consultas que devuelven usuarios pasan por `sinPassword`.
// ============================================================

// Quita el hash antes de que el dato llegue al controller y a la respuesta.
// Las queries ya usan `camposSeguros` (que no incluye `password`), así que
// esto actúa como red de seguridad: si alguien agrega un select que lo
// traiga, igual no sale el hash.
function sinPassword<T>(usuario: T): Omit<T, 'password'> {
    const copia = { ...(usuario as Record<string, unknown>) };
    delete copia.password;
    return copia as Omit<T, 'password'>;
}

// Campos que se devuelven en listados y detalle: sin el hash.
const camposSeguros = {
    id_usuario: true,
    id_empleado: true,
    username: true,
    email: true,
    rol: true,
    activo: true,
    created_at: true,
    updated_at: true
} satisfies Prisma.usuarioSelect;

class UsuarioModel {
    // Para el login: única query que SÍ necesita el hash.
    async buscarPorUsername(username: string) {
        return prisma.usuario.findUnique({ where: { username } });
    }

    // Devuelve el usuario con el hash (solo lo usa el login).
    async buscarPorIdConHash(id: number) {
        return prisma.usuario.findUnique({ where: { id_usuario: id } });
    }

    async crear(usuario: {
        username: string;
        password: string;   // ya hasheada por el controller
        email?: string | null;
        id_empleado?: number | null;
        rol?: rol_usuario;
    }) {
        const creado = await prisma.usuario.create({
            data: {
                username: usuario.username,
                password: usuario.password,
                email: usuario.email ?? null,
                id_empleado: usuario.id_empleado ?? null,
                // Si no se mandó rol, aplica el default del esquema ('operador').
                // Es el servidor quien decide, nunca el cliente: así se evita
                // la asignación masiva (material Prisma, §13.2).
                ...(usuario.rol ? { rol: usuario.rol } : {})
            },
            select: camposSeguros
        });
        return creado;
    }

    async obtenerTodos(filtros: Record<string, any> = {}) {
        const where: Prisma.usuarioWhereInput = {};
        // Por defecto no se listan los dados de baja (mismo criterio que empleados)
        if (filtros.activo !== undefined) {
            where.activo = filtros.activo === true || filtros.activo === 'true';
        } else {
            where.activo = true;
        }
        if (filtros.username) where.username = { contains: String(filtros.username) };
        if (filtros.rol) where.rol = filtros.rol as rol_usuario;
        if (filtros.id_empleado) where.id_empleado = Number(filtros.id_empleado);

        return prisma.usuario.findMany({ where, select: camposSeguros });
    }

    async obtenerPorId(id: number) {
        return prisma.usuario.findFirst({
            where: { id_usuario: id, activo: true },
            select: camposSeguros
        });
    }

    // Reemplazo completo. `rol` solo se toca si vino en los datos: el endpoint
    // de creación es el único que puede fijar el rol inicial.
    async actualizar(id: number, datos: Record<string, any>) {
        const { username, password, email, id_empleado, rol } = datos;
        const actualizado = await prisma.usuario.update({
            where: { id_usuario: id },
            data: {
                ...(username !== undefined ? { username } : {}),
                ...(password !== undefined ? { password } : {}),
                ...(email !== undefined ? { email: email || null } : {}),
                ...(id_empleado !== undefined ? { id_empleado: id_empleado ?? null } : {}),
                ...(rol !== undefined ? { rol: rol as rol_usuario } : {})
            },
            select: camposSeguros
        });
        return sinPassword(actualizado);
    }

    async actualizarParcial(id: number, datos: Record<string, any>) {
        const permitidas = ['username', 'password', 'email', 'id_empleado'];
        const data: Record<string, any> = {};

        for (const campo of permitidas) {
            if (datos[campo] !== undefined) {
                data[campo] = datos[campo] === '' ? null : datos[campo];
            }
        }

        if (Object.keys(data).length === 0) return null;
        const actualizado = await prisma.usuario.update({ where: { id_usuario: id }, data, select: camposSeguros });
        return sinPassword(actualizado);
    }

    // Cambio de rol: operación aparte, reservada a admin (ver la ruta).
    // Nunca se accede desde el PUT/PATCH general.
    async cambiarRol(id: number, rol: rol_usuario) {
        const actualizado = await prisma.usuario.update({
            where: { id_usuario: id },
            data: { rol },
            select: camposSeguros
        });
        return sinPassword(actualizado);
    }

    // [TP5 SOFT DELETE] No se borra: se desactiva, para conservar la
    // trazabilidad. Si el id no existe, Prisma tira P2025 y el errorHandler
    // global contesta 404.
    async eliminar(id: number) {
        return prisma.usuario.update({
            where: { id_usuario: id },
            data: { activo: false },
            select: camposSeguros
        });
    }

    async reactivar(id: number) {
        return prisma.usuario.update({
            where: { id_usuario: id },
            data: { activo: true },
            select: camposSeguros
        });
    }
}

export default new UsuarioModel();
