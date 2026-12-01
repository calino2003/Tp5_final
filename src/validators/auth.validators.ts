import type { Schema } from 'express-validator';
import prisma from '../config/prisma.js';
import { rol_usuario } from '../generated/prisma/client.js';
import { enteroFiltro, textoFiltro, textoObligatorio, textoOpcional } from './helpers.js';

// ============================================================
//  [TP5 SEGURIDAD] Validación de login y de administración de usuarios
//
//  Mismo estilo que el resto de los validators del TP (express-validator +
//  middleware `validar`), que además reemplaza req.body por matchedData:
//  lo que llega al controller son solo los campos del esquema. Con eso ya se
//  cumple la recomendación de "evitar asignación masiva" del material Prisma
//  (§13.2): un cliente no puede meter campos que no están acá.
//
//  OJO: `rol` NO figura en ningún esquema de actualización. Que un operador
//  no pueda mandarse el rol por el body es justamente lo que evita la
//  escalada de privilegios. El rol se cambia solo por su endpoint propio.
// ============================================================

// Catálogo de roles: la misma lista que el ENUM de la BD.
export const ROLES: rol_usuario[] = Object.values(rol_usuario);

// --- Helpers locales -----------------------------------------------------

// Email opcional (solo existe en el alta y en la actualización)
const emailOpcional = {
    optional: { options: { values: 'null' as const } },
    isEmail: { errorMessage: "El campo email debe tener un formato de correo válido." },
    isLength: { options: { max: 100 }, errorMessage: "El campo email no puede superar los 100 caracteres." }
};

// id_empleado opcional: si viene tiene que ser entero positivo Y existir
// en la tabla empleados (mismo criterio que localidadOpcional en empleados.validators)
const empleadoOpcional = {
    optional: { options: { values: 'null' as const } },
    isInt: { options: { min: 1 }, errorMessage: "El campo id_empleado debe ser un número entero positivo." },
    toInt: true,
    custom: {
        options: async (value: number) => {
            const existe = await prisma.empleados.findUnique({ where: { id_empleado: Number(value) } });
            if (!existe) {
                throw new Error(`El empleado con id ${value} no existe.`);
            }
            return true;
        }
    }
};

// Contraseña: el límite de 72 bytes lo impone bcrypt (se trunca más allá de
// eso), por eso el máximo. El mínimo es una política propia del sistema.
const passwordObligatorio = textoObligatorio('password', 72, 8);
const passwordOpcional = {
    optional: true,
    isString: { errorMessage: "El campo 'password' debe ser texto." },
    isLength: { options: { min: 8, max: 72 }, errorMessage: "La contraseña debe tener entre 8 y 72 caracteres." }
};

// --- Login ----------------------------------------------------------------

// POST /api/auth/login  (ruta PÚBLICA)
export const login: Schema = {
    // Se exige username, no email: el modelo tiene username UNIQUE.
    username: textoObligatorio('username', 50, 3),
    // No se valida más que el formato: la verificación real es
    // bcrypt.compare en el controller, contra el hash guardado.
    password: textoObligatorio('password', 72, 1)
};

// --- Alta de usuario -----------------------------------------------------

// POST /api/usuarios  (solo admin)
export const crearUsuario: Schema = {
    username: textoObligatorio('username', 50, 3),
    password: passwordObligatorio,
    email: emailOpcional,
    id_empleado: empleadoOpcional,
    // Rol opcional: si no viene se aplica el default del esquema ('operador').
    // Si viene, tiene que estar en el catálogo. Igual lo decide el servidor.
    rol: {
        optional: true,
        isIn: {
            options: [ROLES],
            errorMessage: `El campo rol debe ser uno de: ${ROLES.join(', ')}.`
        }
    }
};

// --- Actualización -------------------------------------------------------

// PUT /api/usuarios/:id  (solo admin) -> reemplazo
// SIN `rol`: el rol no se cambia por acá. Es deliberado, no un olvido.
export const actualizarUsuario: Schema = {
    username: textoObligatorio('username', 50, 3),
    password: passwordObligatorio,
    email: emailOpcional,
    id_empleado: empleadoOpcional
};

// PATCH /api/usuarios/:id  (solo admin) -> solo lo que llega. Sin `rol`.
// El username lleva el mismo mínimo (3) que el alta, el reemplazo y el login:
// si no, un PATCH podría dejar una cuenta que ya no puede autenticarse.
export const actualizarUsuarioParcial: Schema = {
    username: textoOpcional('username', 50, 3),
    password: passwordOpcional,
    email: emailOpcional,
    id_empleado: empleadoOpcional
};

// PUT /api/usuarios/:id/rol  (solo admin) -> único camino para cambiar el rol
export const cambiarRol: Schema = {
    rol: {
        notEmpty: { errorMessage: "El campo rol es obligatorio." },
        isIn: {
            options: [ROLES],
            errorMessage: `El campo rol debe ser uno de: ${ROLES.join(', ')}.`
        }
    }
};

// --- Filtros -------------------------------------------------------------

// GET /api/usuarios  (solo admin)
export const filtrosUsuario: Schema = {
    username: textoFiltro('username', 50),
    rol: {
        optional: { options: { values: 'falsy' as const } },
        isIn: {
            options: [ROLES],
            errorMessage: `El filtro rol debe ser uno de: ${ROLES.join(', ')}.`
        }
    },
    activo: {
        optional: { options: { values: 'falsy' as const } },
        isIn: {
            options: ['true', 'false'],
            errorMessage: "El filtro activo debe ser 'true' o 'false'."
        }
    },
    id_empleado: enteroFiltro('id_empleado')
};
