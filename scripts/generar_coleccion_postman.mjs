// Genera la colección de Postman con los casos de prueba de TODOS los endpoints.
// Uso:  node scripts/generar_coleccion_postman.mjs
// Salida: coleccion_postman.json  (importar en Postman: Import > File)
import { writeFileSync } from 'node:fs';

const OUT = new URL('../coleccion_postman.json', import.meta.url);

// ---------------------------------------------------------------- helpers --
let n = 0;
const status = (code) => `pm.test("Status ${code}", function () { pm.response.toHaveStatus(${code}); });`;
const errorIs = (msg) => `pm.test("Devuelve el error esperado", function () { pm.expect(pm.response.json().error).to.eql(${JSON.stringify(msg)}); });`;
const mensajeEs = (msg) => `pm.test("Devuelve el mensaje de éxito", function () { pm.expect(pm.response.json().mensaje).to.eql(${JSON.stringify(msg)}); });`;
const errorMsg = () => `pm.test("Devuelve un mensaje de error", function () { pm.expect(pm.response.json().error).to.be.a("string"); });`;
const conDetalles = () => `pm.test("Detalla los campos inválidos", function () { pm.expect(pm.response.json().detalles).to.be.an("array").that.is.not.empty; });`;

// Error de validación: el mensaje del campo vive en `detalles`, no en `error`
const detalleEs = (campo, msg) => `pm.test("Detalla el campo ${campo}", function () { const d = pm.response.json().detalles.find(x => x.campo === ${JSON.stringify(campo)}); pm.expect(d, "no llegó el detalle de ${campo}").to.exist; pm.expect(d.mensaje).to.eql(${JSON.stringify(msg)}); });`;
const esLista = (msg = 'Devuelve una lista') => `pm.test(${JSON.stringify(msg)}, function () { pm.expect(pm.response.json()).to.be.an("array"); });`;
const esObjeto = (msg = 'Devuelve un objeto') => `pm.test(${JSON.stringify(msg)}, function () { pm.expect(pm.response.json()).to.be.an("object"); });`;
const devuelveId = (campo) => `pm.test("Devuelve el id creado", function () { pm.expect(pm.response.json().${campo}).to.be.a("number"); });`;
const guardaId = (variable, campo) => `pm.collectionVariables.set(${JSON.stringify(variable)}, pm.response.json().${campo});`;

function R(name, method, raw, opts = {}) {
    const { body, desc, tests = [], save = [], sinToken = false, tokenInvalido = null, conToken = 'token' } = opts;
    const url = { raw, host: ['{{baseUrl}}'] };
    const pathPart = raw.replace('{{baseUrl}}', '');
    const [p, q] = pathPart.split('?');
    url.path = p.split('/').filter(Boolean);
    if (q) {
        url.query = q.split('&').map((kv) => {
            const i = kv.indexOf('=');
            return i < 0 ? { key: kv } : { key: kv.slice(0, i), value: kv.slice(i + 1) };
        });
    }
    const request = { method, header: [], url };
    if (desc) request.description = desc;
    if (body !== undefined) {
        request.header.push({ key: 'Content-Type', value: 'application/json' });
        request.body = {
            mode: 'raw',
            raw: typeof body === 'string' ? body : JSON.stringify(body, null, 2),
            options: { raw: { language: 'json' } }
        };
    }
    // [TP5 SEGURIDAD] Si la ruta no es pública, el request lleva el token
    // que guardó el login (carpeta 00). `conToken` elige cuál: 'token' (admin)
    // o 'token_operador' para probar el 403. `sinToken` y `tokenInvalido` son
    // para los casos negativos: sin header y con una firma falsa.
    if (!esPublica(method, pathDe(raw)) && !sinToken) {
        request.header.push({ key: 'Authorization', value: `Bearer ${tokenInvalido ?? `{{${conToken}}}`}` });
    }
    const exec = [...tests, ...save];
    const item = { name: `${String(++n).padStart(3, '0')} · ${name}`, request };
    if (exec.length) item.event = [{ listen: 'test', script: { type: 'text/javascript', exec } }];
    return item;
}

const folder = (name, description, items) => ({ name, description, item: items });

// ---------------------------------------------------------------- auth --
// [TP5 SEGURIDAD] Regla de acceso replicada desde src/app.ts y los routers.
// Si cambia qué ruta es pública, hay que cambiarla acá también: la función
// decide si el request lleva `Authorization: Bearer {{token}}` o no.
//
//   PÚBLICAS (sin token):
//     - GET /api/ping                       (health check)
//     - POST /api/auth/login                (es el que ENTREGA el token)
//     - GET /api/paises|provincias|localidades|productos  (catálogos de lectura)
//     - el 404 de ruta inexistente, que no depende del token
//   PRIVADAS: todo lo demás, incluidas las escrituras de territorio y
//   productos, y GET /api/productos/estadisticas (es información interna).
function esPublica(method, path) {
    if (path === '/api/ping') return true;
    if (path.startsWith('/api/ruta-que-no-existe')) return true;
    if (method === 'POST' && path === '/api/auth/login') return true;
    if (method !== 'GET') return false;
    if (path.startsWith('/api/productos/')) return path === '/api/productos' || !path.endsWith('/estadisticas');
    return /^\/api\/(paises|provincias|localidades)(\/|$)/.test(path);
}

// Extrae la parte del path (sin el {{baseUrl}} ni la query) para esPublica()
function pathDe(raw) {
    return raw.replace('{{baseUrl}}', '').split('?')[0];
}

// ---------------------------------------------------------------- carpetas --

const sanidad = folder(
    '01 · Sanidad',
    'Corré esta carpeta después del login. Si el ping falla, el servidor o la base no están levantados.',
    [
        R('Ping – conexión a MySQL', 'GET', '{{baseUrl}}/api/ping', {
            desc: 'GET /api/ping → 200 con el mensaje de conexión.',
            tests: [
                status(200),
                'pm.test("Mensaje de conexión", function () { pm.expect(pm.response.json().mensaje).to.include("Conexion exitosa"); });'
            ]
        }),
        R('Ruta inexistente → 404 en JSON', 'GET', '{{baseUrl}}/api/ruta-que-no-existe', {
            desc: 'El 404 global responde JSON y no la página HTML de Express.',
            tests: [status(404), errorIs('Ruta no encontrada.')]
        }),
        R('Cuerpo con JSON malformado → 400', 'POST', '{{baseUrl}}/api/clientes', {
            desc: 'express.json() no puede parsear el cuerpo → 400 "JSON inválido en el cuerpo de la petición."',
            body: '{"nombre": "sin cerrar"',
            tests: [status(400), errorIs('JSON inválido en el cuerpo de la petición.')]
        })
    ]
);

// ------------------------------------------------------------------ auth --
const auth = folder(
    '00 · Auth, login y permisos',
    'Corré esta carpeta PRIMERO: es la que entrega el token que usan todas las demás.\n\n' +
    'Usuarios del seed:\n' +
    '  - cgimenez  / Distribuidora2026!  -> rol admin\n' +
    '  - vendedor1 / operador123         -> rol operador\n\n' +
    'Se prueban los 401 (sin token, token inválido, credenciales malas) y' +
    ' los 403 (token válido pero rol insuficiente), que son la distinción' +
    ' central del material de JWT.',
    [
        // ---------------------------------------------------------- login --
        R('Login admin → guarda {{token}}', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'POST /api/auth/login → 200 con el JWT. Ruta PÚBLICA: no pide token, es el que lo entrega.',
            body: { username: 'cgimenez', password: 'Distribuidora2026!' },
            tests: [
                status(200),
                'pm.test("Devuelve un JWT con puntos", function () { pm.expect(pm.response.json().token).to.be.a("string").that.include("."); });',
                'pm.test("El rol es admin", function () { pm.expect(pm.response.json().usuario.rol).to.eql("admin"); });',
                'pm.test("No devuelve el hash de la contraseña", function () { pm.expect(pm.response.json().usuario).to.not.have.property("password"); });'
            ],
            save: [
                'pm.collectionVariables.set("token", pm.response.json().token);',
                // Sufijo único por corrida: así el POST /api/usuarios de más
                // abajo siempre crea algo nuevo y se puede re-correr sin que
                // el username choque con el de la pasada anterior (409).
                'pm.collectionVariables.set("sufijo_prueba", String(Date.now()));'
            ]
        }),
        R('Login operador → guarda {{token_operador}}', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'Sirve para probar el 403: este token es VÁLIDO pero su rol no alcanza en las rutas admin.',
            body: { username: 'vendedor1', password: 'operador123' },
            tests: [
                status(200),
                'pm.test("El rol es operador", function () { pm.expect(pm.response.json().usuario.rol).to.eql("operador"); });',
                'pm.test("Devuelve el id del usuario", function () { pm.expect(pm.response.json().usuario.id_usuario).to.be.a("number"); });'
            ],
            save: [
                'pm.collectionVariables.set("token_operador", pm.response.json().token);',
                'pm.collectionVariables.set("id_usuario_operador", pm.response.json().usuario.id_usuario);'
            ]
        }),

        // ------------------------------------------- credenciales inválidas --
        R('Login con usuario inexistente → 401', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'Guarda el mensaje para compararlo con el del caso siguiente: tiene que ser IDÉNTICO, así no se puede averiguar qué usuarios existen.',
            body: { username: 'usuario-que-no-existe-999', password: 'cualquiera1' },
            tests: [status(401), errorIs('Credenciales inválidas.')],
            save: ['pm.collectionVariables.set("error_credenciales", pm.response.json().error);']
        }),
        R('Login con contraseña mala → 401 (mismo mensaje)', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'Respuesta y tiempo de respuesta indistinguibles del caso anterior: anti-enumeración de cuentas.',
            body: { username: 'cgimenez', password: 'contrasena-mala1' },
            tests: [
                status(401),
                'pm.test("Mismo mensaje que con usuario inexistente", function () { pm.expect(pm.response.json().error).to.eql(pm.collectionVariables.get("error_credenciales")); });'
            ]
        }),
        R('Login sin password → 400 (capa de validación)', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'La validación corta ANTES de llegar a bcrypt: 400 con detalles campo por campo.',
            body: { username: 'cgimenez' },
            tests: [status(400), conDetalles()]
        }),

        // ------------------------------------------------- 401 vs 403 --
        R('Ruta privada SIN token → 401', 'GET', '{{baseUrl}}/api/clientes', {
            desc: '401 = no hay token (o no es válido).',
            sinToken: true,
            tests: [status(401), errorIs('Falta el token de autenticación.')]
        }),
        R('Ruta privada con token BASURA → 401', 'GET', '{{baseUrl}}/api/clientes', {
            desc: 'Firma incorrecta: el verify de JWT lo rechaza sin explicar el motivo.',
            tokenInvalido: 'esto-no-es-un-jwt',
            tests: [status(401), errorIs('Token inválido o expirado.')]
        }),
        R('Rol insuficiente en /api/informe → 403', 'GET', '{{baseUrl}}/api/informe', {
            desc: '403 = el token es VÁLIDO pero el rol no alcanza. Se usa el token del operador.',
            conToken: 'token_operador',
            tests: [
                status(403),
                errorIs('No tenés permiso para realizar esta operación.')
            ]
        }),
        R('Rol insuficiente en /api/usuarios → 403', 'GET', '{{baseUrl}}/api/usuarios', {
            desc: 'La lista de cuentas (con emails y roles) es solo admin.',
            conToken: 'token_operador',
            tests: [status(403), errorIs('No tenés permiso para realizar esta operación.')]
        }),
        R('Escritura de catálogo SIN token → 401', 'POST', '{{baseUrl}}/api/localidades', {
            desc: 'Los GET de territorio son públicos, pero crear una localidad es una escritura: pide token.',
            body: { id_provincia: 1, nombre: 'Localidad Sin Token' },
            sinToken: true,
            tests: [status(401), errorIs('Falta el token de autenticación.')]
        }),

        // ------------------------------------------------- accesos válidos --
        R('Admin ve /api/informe → 200', 'GET', '{{baseUrl}}/api/informe', {
            desc: 'Mismo endpoint que devolvió 403 con el operador.',
            tests: [status(200), esObjeto('Devuelve el informe de facturación')]
        }),
        R('Admin lista usuarios → 200 y sin hash', 'GET', '{{baseUrl}}/api/usuarios', {
            desc: 'Ninguna respuesta incluye el campo password.',
            tests: [
                status(200),
                esLista('Devuelve la lista de usuarios'),
                'pm.test("Ningún usuario expone el hash", function () { pm.expect(pm.response.json().some(function (u) { return u.hasOwnProperty("password"); })).to.be.false; });',
                'pm.test("Incluye al usuario operador", function () { pm.expect(pm.response.json().some(function (u) { return u.username === "vendedor1"; })).to.be.true; });'
            ]
        }),
        R('Catálogo público sin token → 200', 'GET', '{{baseUrl}}/api/paises', {
            desc: 'Los catálogos de solo lectura siguen siendo públicos.',
            sinToken: true,
            tests: [status(200), esLista('Devuelve la lista de países')]
        }),

        // --------------------------------------- escalada de privilegios --
        R('PUT /api/usuarios/:id con "rol" en el body', 'PUT', '{{baseUrl}}/api/usuarios/{{id_usuario_operador}}', {
            desc: 'Intento de escalada: se manda rol=admin en una edición normal. El esquema NO incluye rol, matchedData lo descarta.',
            body: { username: 'vendedor1', password: 'operador123', rol: 'admin' },
            tests: [status(200), mensajeEs('Usuario actualizado exitosamente')]
        }),
        R('…el rol sigue siendo operador', 'GET', '{{baseUrl}}/api/usuarios/{{id_usuario_operador}}', {
            desc: 'Prueba del punto anterior: el rol no cambió por el body. Solo el endpoint /rol puede cambiarlo.',
            tests: [
                status(200),
                'pm.test("El rol NO se modificó", function () { pm.expect(pm.response.json().rol).to.eql("operador"); });'
            ]
        }),
        R('PUT /api/usuarios/:id/rol con token de operador → 403', 'PUT', '{{baseUrl}}/api/usuarios/{{id_usuario_operador}}/rol', {
            desc: 'El cambio de rol es solo admin, incluso usando el endpoint correcto.',
            conToken: 'token_operador',
            body: { rol: 'admin' },
            tests: [status(403), errorIs('No tenés permiso para realizar esta operación.')]
        }),
        R('PUT /api/usuarios/:id/rol con rol fuera del catálogo → 400', 'PUT', '{{baseUrl}}/api/usuarios/{{id_usuario_operador}}/rol', {
            desc: 'El ENUM de la BD y la validación de la API comparten el mismo catálogo de roles.',
            body: { rol: 'superusuario' },
            tests: [status(400), conDetalles()]
        }),

        // --------------------------------------- soft delete + login 403 --
        // Bloque al final para no dejar al usuario desactivado si algo falla.
        R('Desactivar el usuario operador (soft delete)', 'DELETE', '{{baseUrl}}/api/usuarios/{{id_usuario_operador}}', {
            desc: 'Como en empleados, no se borra: se pone activo=false. El registro queda para el historial.',
            tests: [status(200), mensajeEs('Usuario desactivado exitosamente (no se borra para conservar su historial)')]
        }),
        R('Login con cuenta desactivada → 403', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'La contraseña es CORRECTA pero la cuenta está desactivada. Se comprueba recién después de verificarla, así no revela nada a quien no la tiene.',
            body: { username: 'vendedor1', password: 'operador123' },
            tests: [
                status(403),
                'pm.test("Avisa que la cuenta está desactivada", function () { pm.expect(pm.response.json().error).to.include("desactivada"); });'
            ]
        }),
        R('Listado: el desactivado ya no aparece', 'GET', '{{baseUrl}}/api/usuarios', {
            desc: 'Por defecto solo se listan los activos (mismo criterio que empleados).',
            tests: [
                status(200),
                'pm.test("No incluye al usuario desactivado", function () { pm.expect(pm.response.json().some(function (u) { return u.username === "vendedor1"; })).to.be.false; });'
            ]
        }),
        R('Reactivar el usuario operador', 'PUT', '{{baseUrl}}/api/usuarios/{{id_usuario_operador}}/reactivar', {
            desc: 'Se repone para dejar la base como estaba y poder re-correr la colección.',
            tests: [status(200), mensajeEs('Usuario reactivado exitosamente')]
        }),
        R('Login tras reactivar → 200', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'Verifica que el soft delete/reactivación no rompió las credenciales.',
            body: { username: 'vendedor1', password: 'operador123' },
            tests: [status(200), 'pm.test("Vuelve a autenticar", function () { pm.expect(pm.response.json().token).to.be.a("string").that.include("."); });'],
            save: ['pm.collectionVariables.set("token_operador", pm.response.json().token);']
        }),

        // ------------------------------------------- alta de usuarios --
        // `{{sufijo_prueba}}` lo generó el login del principio: deja un
        // username distinto en cada corrida para poder re-correr la colección.
        R('POST /api/usuarios – crear admin', 'POST', '{{baseUrl}}/api/usuarios', {
            desc: 'Alta con rol explícito. Solo admin puede llegar acá.',
            body: { username: 'test_admin_{{sufijo_prueba}}', password: 'Admin12345', email: 'test.admin@distribuidora.com', rol: 'admin' },
            tests: [status(201), devuelveId('id_usuario')],
            save: [guardaId('id_usuario_admin_prueba', 'id_usuario')]
        }),
        R('GET /api/usuarios/:id – el recién creado', 'GET', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'Detalle sin el hash y con el rol que pedimos.',
            tests: [
                status(200),
                'pm.test("Quedó con rol admin", function () { pm.expect(pm.response.json().rol).to.eql("admin"); });',
                'pm.test("Está activo", function () { pm.expect(pm.response.json().activo).to.be.true; });',
                'pm.test("No expone el hash", function () { pm.expect(pm.response.json()).to.not.have.property("password"); });'
            ]
        }),
        R('Login con el nuevo admin recién creado', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'La contraseña se guardó hasheada y sirve para autenticar.',
            body: { username: 'test_admin_{{sufijo_prueba}}', password: 'Admin12345' },
            tests: [
                status(200),
                'pm.test("Su rol es admin", function () { pm.expect(pm.response.json().usuario.rol).to.eql("admin"); });'
            ]
        }),
        R('POST /api/usuarios – sin rol queda operador', 'POST', '{{baseUrl}}/api/usuarios', {
            desc: 'Si el cliente no manda rol, aplica el default del esquema: lo decide el servidor, no el request.',
            body: { username: 'test_sinrol_{{sufijo_prueba}}', password: 'Prueba12345' },
            tests: [status(201), devuelveId('id_usuario')],
            save: [guardaId('id_usuario_sinrol_prueba', 'id_usuario')]
        }),
        R('GET del usuario sin rol → operador', 'GET', '{{baseUrl}}/api/usuarios/{{id_usuario_sinrol_prueba}}', {
            tests: [
                status(200),
                'pm.test("Quedó con el rol por defecto", function () { pm.expect(pm.response.json().rol).to.eql("operador"); });'
            ]
        }),
        R('POST /api/usuarios – username duplicado → 409', 'POST', '{{baseUrl}}/api/usuarios', {
            desc: 'UNIQUE en username → P2002 → 409 (mismo manejo que DNI y CUIT).',
            body: { username: 'cgimenez', password: 'Cualquiera1234', rol: 'admin' },
            tests: [status(409), errorIs('Ya existe un registro con ese valor (dato duplicado).')]
        }),
        R('POST /api/usuarios con contraseña corta → 400', 'POST', '{{baseUrl}}/api/usuarios', {
            desc: 'La validación corta antes de bcrypt: mínimo 8 caracteres.',
            body: { username: 'test_corto_{{sufijo_prueba}}', password: '123', rol: 'admin' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/usuarios con rol fuera del catálogo → 400', 'POST', '{{baseUrl}}/api/usuarios', {
            desc: 'La validación y el ENUM de la BD comparten el mismo catálogo.',
            body: { username: 'test_rol_{{sufijo_prueba}}', password: 'Prueba12345', rol: 'superusuario' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/usuarios con id_empleado inexistente → 400', 'POST', '{{baseUrl}}/api/usuarios', {
            desc: 'La validación custom consulta la tabla empleados antes de tocar la BD.',
            body: { username: 'test_emp_{{sufijo_prueba}}', password: 'Prueba12345', id_empleado: 999999 },
            tests: [status(400), conDetalles()]
        }),
        R('Operador intenta crear usuario → 403', 'POST', '{{baseUrl}}/api/usuarios', {
            desc: 'La administración de cuentas es solo admin.',
            conToken: 'token_operador',
            body: { username: 'test_403_{{sufijo_prueba}}', password: 'Prueba12345', rol: 'admin' },
            tests: [status(403), errorIs('No tenés permiso para realizar esta operación.')]
        }),

        // ------------------------------------ modificación de usuarios --
        // Se usa el admin de prueba creado arriba como sujeto.
        R('PATCH /api/usuarios/:id – solo el email', 'PATCH', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'Modificación parcial: solo toca lo que llega, el resto queda igual.',
            body: { email: 'despues@distribuidora.com' },
            tests: [status(200), mensajeEs('Usuario actualizado parcialmente')]
        }),
        R('PATCH – el username no se tocó', 'GET', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            tests: [
                status(200),
                'pm.test("El username siguió igual", function () { pm.expect(pm.response.json().username).to.eql("test_admin_" + pm.collectionVariables.get("sufijo_prueba")); });',
                'pm.test("El email sí cambió", function () { pm.expect(pm.response.json().email).to.eql("despues@distribuidora.com"); });'
            ]
        }),
        R('PATCH sin campos válidos → 400', 'PATCH', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'matchedData deja el body vacío -> no hay nada que modificar.',
            body: { campo_inexistente: 'x' },
            tests: [status(400), errorIs('Debe enviar al menos un campo válido a modificar.')]
        }),
        R('PATCH con "rol" en el body → lo ignora', 'PATCH', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'Segunda prueba de anti-escalada, ahora por PATCH. El esquema no incluye rol.',
            body: { email: 'otro@distribuidora.com', rol: 'operador' },
            tests: [status(200), mensajeEs('Usuario actualizado parcialmente')]
        }),
        R('…el rol no cambió', 'GET', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            tests: [
                status(200),
                'pm.test("Sigue siendo admin", function () { pm.expect(pm.response.json().rol).to.eql("admin"); });',
                'pm.test("El email del PATCH anterior sí se aplicó", function () { pm.expect(pm.response.json().email).to.eql("otro@distribuidora.com"); });'
            ]
        }),

        // --------------------------------------- cambio de username --
        // El username es la clave de login, así que un cambio tiene efecto
        // inmediato sobre quién puede autenticarse: por eso se verifica de
        // los dos lados (el nombre viejo deja de servir, el nuevo sirve).
        R('PATCH /api/usuarios/:id – cambiar el username', 'PATCH', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'El username es único y es lo que se usa para loguearse.',
            body: { username: 'renombrado_{{sufijo_prueba}}' },
            tests: [status(200), mensajeEs('Usuario actualizado parcialmente')]
        }),
        R('…quedó con el username nuevo', 'GET', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            tests: [
                status(200),
                'pm.test("El username cambió", function () { pm.expect(pm.response.json().username).to.eql("renombrado_" + pm.collectionVariables.get("sufijo_prueba")); });'
            ]
        }),
        R('Login con el username VIEJO → 401', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'El nombre anterior deja de existir: la contraseña no lo rescatan.',
            body: { username: 'test_admin_{{sufijo_prueba}}', password: 'Admin12345' },
            tests: [status(401), errorIs('Credenciales inválidas.')]
        }),
        R('Login con el username NUEVO → 200', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'La cuenta sigue siendo la misma: misma contraseña, mismo rol, otro nombre.',
            body: { username: 'renombrado_{{sufijo_prueba}}', password: 'Admin12345' },
            tests: [
                status(200),
                'pm.test("Conserva el rol admin", function () { pm.expect(pm.response.json().usuario.rol).to.eql("admin"); });'
            ]
        }),
        R('PATCH con username ya usado → 409', 'PATCH', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'El UNIQUE de username aplica igual que en el alta.',
            body: { username: 'vendedor1' },
            tests: [status(409), errorIs('Ya existe un registro con ese valor (dato duplicado).')]
        }),
        R('PATCH con username de 2 caracteres → 400', 'PATCH', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'Regresión: el mínimo del PATCH tiene que ser el mismo que el del login (3), si no se podría crear una cuenta que ya no puede autenticarse.',
            body: { username: 'ab' },
            tests: [status(400), conDetalles(), detalleEs('username', "El campo 'username' debe tener entre 3 y 50 caracteres.")]
        }),
        R('…el username no se rompió', 'GET', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'Los dos PATCH anteriores fallaron, así que el nombre debió quedar intacto.',
            tests: [
                status(200),
                'pm.test("Sigue con el username bueno", function () { pm.expect(pm.response.json().username).to.eql("renombrado_" + pm.collectionVariables.get("sufijo_prueba")); });'
            ]
        }),
        R('PUT /api/usuarios/:id – reemplazo completo', 'PUT', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'Cambia username, password y email de una. SIN rol: el PUT no lo acepta.',
            body: { username: 'modificado_{{sufijo_prueba}}', password: 'NuevaClave1234', email: 'reemplazado@distribuidora.com' },
            tests: [status(200), mensajeEs('Usuario actualizado exitosamente')]
        }),
        R('Login con la contraseña que cambió el PUT', 'POST', '{{baseUrl}}/api/auth/login', {
            desc: 'Comprueba que el PUT hasheó la contraseña nueva y que sirve para autenticar.',
            body: { username: 'modificado_{{sufijo_prueba}}', password: 'NuevaClave1234' },
            tests: [status(200), 'pm.test("Autentica con la clave nueva", function () { pm.expect(pm.response.json().usuario.rol).to.eql("admin"); });']
        }),
        R('PUT /api/usuarios/:id/rol – cambio exitoso', 'PUT', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}/rol', {
            desc: 'Único camino para cambiar el rol. Acá con admin y un valor del catálogo.',
            body: { rol: 'lectura' },
            tests: [status(200), mensajeEs("Rol actualizado a 'lectura' exitosamente")]
        }),
        R('…el rol quedó en lectura', 'GET', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            tests: [status(200), 'pm.test("Rol cambiado", function () { pm.expect(pm.response.json().rol).to.eql("lectura"); });']
        }),
        R('PATCH /api/usuarios/:id inválido → 400', 'PATCH', '{{baseUrl}}/api/usuarios/abc', {
            desc: 'leerId() exige un entero positivo.',
            body: { email: 'algo@ejemplo.com' },
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('PATCH /api/usuarios/:id inexistente → 404', 'PATCH', '{{baseUrl}}/api/usuarios/999999', {
            desc: 'Ojo con el orden: la validación del body corre ANTES de buscar el registro.',
            body: { email: 'algo@ejemplo.com' },
            tests: [status(404), errorIs('Registro no encontrado.')]
        }),
        R('GET /api/usuarios/:id inexistente → 404', 'GET', '{{baseUrl}}/api/usuarios/999999', {
            tests: [status(404), errorIs('Usuario no encontrado.')]
        }),
        R('PUT /api/usuarios/999999/reactivar → 404', 'PUT', '{{baseUrl}}/api/usuarios/999999/reactivar', {
            tests: [status(404), errorIs('Registro no encontrado.')]
        }),
        R('Operador intenta modificar un usuario → 403', 'PATCH', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'Cualquier escritura sobre cuentas es solo admin.',
            conToken: 'token_operador',
            body: { email: 'hackeador@distribuidora.com' },
            tests: [status(403), errorIs('No tenés permiso para realizar esta operación.')]
        }),

        // --------------------------------- limpieza (soft delete) --
        R('DELETE /api/usuarios/:id – el admin de prueba', 'DELETE', '{{baseUrl}}/api/usuarios/{{id_usuario_admin_prueba}}', {
            desc: 'Baja lógica: queda activo=false para conservar el historial.',
            tests: [status(200), mensajeEs('Usuario desactivado exitosamente (no se borra para conservar su historial)')]
        }),
        R('DELETE /api/usuarios/:id – el sin-rol de prueba', 'DELETE', '{{baseUrl}}/api/usuarios/{{id_usuario_sinrol_prueba}}', {
            tests: [status(200)]
        })
    ]
);

const territorio = folder(
    '02 · Territorio (países, provincias, localidades)',
    'Sin parámetros obligatorios de otras entidades. Creá la localidad, probá el duplicado y el borrado.',
    [
        R('GET /api/paises', 'GET', '{{baseUrl}}/api/paises', {
            desc: 'Lista solo los países activos.',
            tests: [status(200), esLista('Devuelve la lista de países')]
        }),
        R('GET /api/provincias – filtro por país', 'GET', '{{baseUrl}}/api/provincias?id_pais=1', {
            desc: 'Filtro id_pais (entero ≥ 1).',
            tests: [status(200), esLista()]
        }),
        R('GET /api/provincias – filtro por nombre', 'GET', '{{baseUrl}}/api/provincias?nombre=Buenos', {
            desc: 'Filtro nombre (búsqueda "contains").',
            tests: [status(200), esLista()]
        }),
        R('GET /api/provincias – filtro inválido → 400', 'GET', '{{baseUrl}}/api/provincias?id_pais=abc', {
            desc: 'id_pais debe ser entero → 400 con detalles[].',
            tests: [status(400), conDetalles()]
        }),
        R('GET /api/localidades – filtros', 'GET', '{{baseUrl}}/api/localidades?id_pais=1&nombre=Bariloche', {
            desc: 'Filtros id_pais / id_provincia / nombre.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/localidades/:id', 'GET', '{{baseUrl}}/api/localidades/1', {
            desc: 'Incluye el _count de clientes, proveedores y empleados.',
            tests: [status(200), esObjeto()]
        }),
        R('GET /api/localidades/:id inexistente → 404', 'GET', '{{baseUrl}}/api/localidades/999999', {
            tests: [status(404), errorIs('Localidad no encontrada.')]
        }),
        R('GET /api/localidades/:id inválido → 400', 'GET', '{{baseUrl}}/api/localidades/abc', {
            desc: 'leerId() exige un entero positivo.',
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('POST /api/localidades – crear OK', 'POST', '{{baseUrl}}/api/localidades', {
            desc: '201 + id_localidad, que se guarda en la variable id_localidad_nueva.',
            body: { nombre: 'Villa Casilla de Pruebas', codigo_postal: '8400', id_provincia: 16 },
            tests: [status(201), devuelveId('id_localidad')],
            save: [guardaId('id_localidad_nueva', 'id_localidad')]
        }),
        R('POST /api/localidades – duplicada → 409', 'POST', '{{baseUrl}}/api/localidades', {
            desc: 'UNIQUE (id_provincia, nombre) → P2002 → 409.',
            body: { nombre: 'Villa Casilla de Pruebas', id_provincia: 16 },
            tests: [status(409), errorIs('Ya existe un registro con ese valor (dato duplicado).')]
        }),
        R('POST /api/localidades – sin id_provincia → 400', 'POST', '{{baseUrl}}/api/localidades', {
            body: { nombre: 'Sin Provincia' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/localidades – provincia inexistente → 400', 'POST', '{{baseUrl}}/api/localidades', {
            desc: 'La validación custom consulta la tabla provincias antes de tocar la BD.',
            body: { nombre: 'Provincia Fantasma', id_provincia: 9999 },
            tests: [status(400), conDetalles()]
        }),
        R('DELETE /api/localidades/:id – recién creada', 'DELETE', '{{baseUrl}}/api/localidades/{{id_localidad_nueva}}', {
            tests: [status(200), mensajeEs('Localidad eliminada exitosamente')]
        }),
        R('DELETE /api/localidades/1 → 409', 'DELETE', '{{baseUrl}}/api/localidades/1', {
            desc: 'Tiene clientes y pedidos asociados (FK en RESTRICT) → 409.',
            tests: [status(409), errorIs('No se puede eliminar: el registro tiene datos asociados.')]
        }),
        R('DELETE /api/localidades/999999 → 404', 'DELETE', '{{baseUrl}}/api/localidades/999999', {
            tests: [status(404), errorIs('Registro no encontrado.')]
        })
    ]
);

const proveedores = folder(
    '03 · Proveedores',
    'CRUD completo + estadísticas. Al final solo se borra el proveedor creado por la colección.',
    [
        R('GET /api/proveedores', 'GET', '{{baseUrl}}/api/proveedores', { tests: [status(200), esLista()] }),
        R('GET /api/proveedores – filtros', 'GET', '{{baseUrl}}/api/proveedores?razon_social=Mayorista&id_localidad=1', {
            desc: 'Filtros: razon_social (contains), cuit, email, id_localidad.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/proveedores – filtro inválido → 400', 'GET', '{{baseUrl}}/api/proveedores?id_localidad=abc', {
            tests: [status(400), conDetalles()]
        }),
        R('GET /api/proveedores/estadisticas', 'GET', '{{baseUrl}}/api/proveedores/estadisticas', {
            desc: 'Devuelve por proveedor: productos y stock_total.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/proveedores/:id', 'GET', '{{baseUrl}}/api/proveedores/1', { tests: [status(200), esObjeto()] }),
        R('GET /api/proveedores/:id inexistente → 404', 'GET', '{{baseUrl}}/api/proveedores/999999', {
            tests: [status(404), errorIs('Proveedor no encontrado.')]
        }),
        R('GET /api/proveedores/:id inválido → 400', 'GET', '{{baseUrl}}/api/proveedores/abc', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('POST /api/proveedores – crear OK', 'POST', '{{baseUrl}}/api/proveedores', {
            body: {
                razon_social: 'Distribuidora Casilla de Pruebas',
                cuit: '30-99887766-1',
                telefono: '2944-000111',
                email: 'contacto@casilladepuebas.com',
                id_localidad: 1
            },
            tests: [status(201), devuelveId('id_proveedor')],
            save: [guardaId('id_proveedor_nuevo', 'id_proveedor')]
        }),
        R('POST /api/proveedores – CUIT duplicado → 409', 'POST', '{{baseUrl}}/api/proveedores', {
            body: { razon_social: 'Otra Razón Social', cuit: '30-87654321-0' },
            tests: [status(409), errorIs('Ya existe un registro con ese valor (dato duplicado).')]
        }),
        R('POST /api/proveedores – razón social muy corta → 400', 'POST', '{{baseUrl}}/api/proveedores', {
            body: { razon_social: 'X', cuit: '30-11111111-1' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/proveedores – email inválido → 400', 'POST', '{{baseUrl}}/api/proveedores', {
            body: { razon_social: 'Email Malo SA', cuit: '30-22222222-2', email: 'no-es-un-email' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/proveedores – localidad inexistente → 400', 'POST', '{{baseUrl}}/api/proveedores', {
            desc: 'La validación custom consulta la tabla localidades.',
            body: { razon_social: 'Sin Localidad SA', cuit: '30-33333333-3', id_localidad: 9999 },
            tests: [status(400), conDetalles()]
        }),
        R('PUT /api/proveedores/:id – reemplazo completo', 'PUT', '{{baseUrl}}/api/proveedores/{{id_proveedor_nuevo}}', {
            body: {
                razon_social: 'Distribuidora Casilla de Pruebas (actualizada)',
                cuit: '30-99887766-1',
                telefono: '2944-222333',
                email: 'ventas@casilladepuebas.com',
                id_localidad: 2
            },
            tests: [status(200), mensajeEs('Proveedor actualizado exitosamente')]
        }),
        R('PATCH /api/proveedores/:id – parcial', 'PATCH', '{{baseUrl}}/api/proveedores/{{id_proveedor_nuevo}}', {
            body: { telefono: '2944-444555' },
            tests: [status(200), mensajeEs('Proveedor actualizado parcialmente')]
        }),
        R('PATCH /api/proveedores/:id – sin campos válidos → 400', 'PATCH', '{{baseUrl}}/api/proveedores/{{id_proveedor_nuevo}}', {
            desc: 'Los campos desconocidos se descartan en la capa de validación.',
            body: { campo_inexistente: 'x' },
            tests: [status(400), errorIs('Debe enviar al menos un campo válido a modificar.')]
        }),
        R('DELETE /api/proveedores/:id – recién creado', 'DELETE', '{{baseUrl}}/api/proveedores/{{id_proveedor_nuevo}}', {
            tests: [status(200), mensajeEs('Proveedor eliminado exitosamente')]
        }),
        R('DELETE /api/proveedores/1 → 409', 'DELETE', '{{baseUrl}}/api/proveedores/1', {
            desc: 'Tiene productos asociados (FK RESTRICT) → 409.',
            tests: [status(409), errorIs('No se puede eliminar: el registro tiene datos asociados.')]
        }),
        R('DELETE /api/proveedores/999999 → 404', 'DELETE', '{{baseUrl}}/api/proveedores/999999', {
            tests: [status(404), errorIs('Registro no encontrado.')]
        })
    ]
);

const productos = folder(
    '04 · Productos',
    'Los filtros combinados se aplican con AND. El precio y el stock los valida express-validator.',
    [
        R('GET /api/productos', 'GET', '{{baseUrl}}/api/productos', { tests: [status(200), esLista()] }),
        R('GET /api/productos – filtros combinados', 'GET', '{{baseUrl}}/api/productos?nombre=coca&proveedor=2&stock_min=10&precio_min=1000', {
            desc: 'Filtros: nombre (contains), proveedor, stock_min, stock_max, precio_min.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/productos – filtro inválido → 400', 'GET', '{{baseUrl}}/api/productos?stock_min=abc', {
            tests: [status(400), conDetalles()]
        }),
        R('GET /api/productos/estadisticas', 'GET', '{{baseUrl}}/api/productos/estadisticas', {
            desc: 'cantidad, stock_total, precio_promedio, precio_maximo, precio_minimo.',
            tests: [status(200), 'pm.test("Trae la cantidad", function () { pm.expect(pm.response.json().cantidad).to.be.a("number"); });']
        }),
        R('GET /api/productos/:id', 'GET', '{{baseUrl}}/api/productos/1', {
            desc: 'OJO: precio_unitario llega como string (Decimal de Prisma).',
            tests: [status(200), esObjeto()]
        }),
        R('GET /api/productos/:id inexistente → 404', 'GET', '{{baseUrl}}/api/productos/999999', {
            tests: [status(404), errorIs('Producto no encontrado.')]
        }),
        R('GET /api/productos/:id inválido → 400', 'GET', '{{baseUrl}}/api/productos/abc', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('POST /api/productos – crear OK', 'POST', '{{baseUrl}}/api/productos', {
            body: { nombre: 'Producto Casilla de Pruebas', descripcion: 'Creado por la colección de Postman', precio_unitario: 999.99, stock: 5, id_proveedor: 1 },
            tests: [status(201), devuelveId('id_producto')],
            save: [guardaId('id_producto_nuevo', 'id_producto')]
        }),
        R('POST /api/productos – sin precio_unitario → 400', 'POST', '{{baseUrl}}/api/productos', {
            body: { nombre: 'Sin Precio' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/productos – precio negativo → 400', 'POST', '{{baseUrl}}/api/productos', {
            body: { nombre: 'Precio Negativo', precio_unitario: -5 },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/productos – stock negativo → 400', 'POST', '{{baseUrl}}/api/productos', {
            body: { nombre: 'Stock Negativo', precio_unitario: 100, stock: -1 },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/productos – proveedor inexistente → 400', 'POST', '{{baseUrl}}/api/productos', {
            desc: 'id_proveedor no se valida en express-validator: llega a Prisma y devuelve P2003 → 400.',
            body: { nombre: 'Sin Proveedor', precio_unitario: 100, id_proveedor: 9999 },
            tests: [status(400), errorIs('Referencia inexistente: el ID indicado no existe.')]
        }),
        R('PUT /api/productos/:id – reemplazo', 'PUT', '{{baseUrl}}/api/productos/{{id_producto_nuevo}}', {
            body: { nombre: 'Producto Casilla de Pruebas v2', descripcion: 'Reemplazado por PUT', precio_unitario: 1250.5, stock: 20, id_proveedor: 2 },
            tests: [status(200), mensajeEs('Producto actualizado exitosamente')]
        }),
        R('PATCH /api/productos/:id – parcial', 'PATCH', '{{baseUrl}}/api/productos/{{id_producto_nuevo}}', {
            body: { stock: 10 },
            tests: [status(200), mensajeEs('Producto actualizado parcialmente')]
        }),
        R('PATCH /api/productos/:id – sin campos válidos → 400', 'PATCH', '{{baseUrl}}/api/productos/{{id_producto_nuevo}}', {
            body: { cualquier_cosa: 'x' },
            tests: [status(400), errorIs('Debe enviar al menos un campo válido a modificar.')]
        }),
        R('DELETE /api/productos/:id – recién creado', 'DELETE', '{{baseUrl}}/api/productos/{{id_producto_nuevo}}', {
            tests: [status(200), mensajeEs('Producto eliminado exitosamente')]
        }),
        R('DELETE /api/productos/1 → 409', 'DELETE', '{{baseUrl}}/api/productos/1', {
            desc: 'Tiene detalles de pedido asociados (FK RESTRICT) → 409.',
            tests: [status(409), errorIs('No se puede eliminar: el registro tiene datos asociados.')]
        })
    ]
);

const clientes = folder(
    '05 · Clientes',
    'DNI es único: el caso de duplicado devuelve 409. El DELETE de un cliente con pedidos, 409.',
    [
        R('GET /api/clientes', 'GET', '{{baseUrl}}/api/clientes', { tests: [status(200), esLista()] }),
        R('GET /api/clientes – filtro por DNI exacto', 'GET', '{{baseUrl}}/api/clientes?dni=30123456', {
            tests: [status(200), esLista()]
        }),
        R('GET /api/clientes – filtros combinados', 'GET', '{{baseUrl}}/api/clientes?nombre=Juan&apellido=Del&id_localidad=1', {
            desc: 'Filtros: dni, numero_documento, nombre/apellido (contains), id_localidad.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/clientes – filtro inválido → 400', 'GET', '{{baseUrl}}/api/clientes?id_localidad=abc', {
            tests: [status(400), conDetalles()]
        }),
        R('GET /api/clientes/estadisticas', 'GET', '{{baseUrl}}/api/clientes/estadisticas', {
            desc: 'cantidad y con_telefono (COUNT).',
            tests: [status(200), 'pm.test("Trae la cantidad", function () { pm.expect(pm.response.json().cantidad).to.be.a("number"); });']
        }),
        R('GET /api/clientes/:id', 'GET', '{{baseUrl}}/api/clientes/1', { tests: [status(200), esObjeto()] }),
        R('GET /api/clientes/:id inexistente → 404', 'GET', '{{baseUrl}}/api/clientes/999999', {
            tests: [status(404), errorIs('Cliente no encontrado.')]
        }),
        R('GET /api/clientes/:id inválido → 400', 'GET', '{{baseUrl}}/api/clientes/abc', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('POST /api/clientes – crear OK', 'POST', '{{baseUrl}}/api/clientes', {
            body: {
                nombre: 'Laura',
                apellido: 'Casilla de Pruebas',
                dni: '41000001',
                id_tipo_documento: 1,
                numero_documento: '41000001',
                id_pais_emisor: 1,
                id_localidad: 1,
                direccion: 'Av. San Martín 100',
                telefono: '2944-000001'
            },
            tests: [status(201), devuelveId('id_cliente')],
            save: [guardaId('id_cliente_nuevo', 'id_cliente')]
        }),
        R('POST /api/clientes – DNI duplicado → 409', 'POST', '{{baseUrl}}/api/clientes', {
            body: { nombre: 'Otro', apellido: 'Cliente', dni: '30123456' },
            tests: [status(409), errorIs('Ya existe un registro con ese valor (dato duplicado).')]
        }),
        R('POST /api/clientes – faltan campos obligatorios → 400', 'POST', '{{baseUrl}}/api/clientes', {
            body: { nombre: 'Laura' },
            tests: [status(400), 'pm.test("Devuelve error y detalles", function () { const j = pm.response.json(); pm.expect(j.error).to.eql("Datos inválidos en la petición."); pm.expect(j.detalles).to.be.an("array").that.is.not.empty; });']
        }),
        R('POST /api/clientes – DNI con letras → 400', 'POST', '{{baseUrl}}/api/clientes', {
            body: { nombre: 'DNI', apellido: 'Invalido', dni: 'ABC12345' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/clientes – localidad inexistente → 400', 'POST', '{{baseUrl}}/api/clientes', {
            body: { nombre: 'Sin', apellido: 'Localidad', dni: '41000002', id_localidad: 9999 },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/clientes – tipo de documento inexistente → 400', 'POST', '{{baseUrl}}/api/clientes', {
            body: { nombre: 'Sin', apellido: 'Tipo Doc', dni: '41000003', id_tipo_documento: 9999 },
            tests: [status(400), conDetalles()]
        }),
        R('PUT /api/clientes/:id – reemplazo', 'PUT', '{{baseUrl}}/api/clientes/{{id_cliente_nuevo}}', {
            body: {
                nombre: 'Laura',
                apellido: 'Casilla de Pruebas',
                dni: '41000001',
                id_localidad: 2,
                direccion: 'Ruta 40 km 1',
                telefono: '2944-999999'
            },
            tests: [status(200), mensajeEs('Cliente actualizado exitosamente')]
        }),
        R('PATCH /api/clientes/:id – parcial', 'PATCH', '{{baseUrl}}/api/clientes/{{id_cliente_nuevo}}', {
            body: { telefono: '2944-111111' },
            tests: [status(200), mensajeEs('Cliente actualizado parcialmente')]
        }),
        R('PATCH /api/clientes/:id – sin campos válidos → 400', 'PATCH', '{{baseUrl}}/api/clientes/{{id_cliente_nuevo}}', {
            body: { otro_campo: 'x' },
            tests: [status(400), errorIs('Debe enviar al menos un campo válido a modificar.')]
        }),
        R('PATCH /api/clientes/:id – DNI corto → 400', 'PATCH', '{{baseUrl}}/api/clientes/{{id_cliente_nuevo}}', {
            body: { dni: '12' },
            tests: [status(400), conDetalles()]
        }),
        R('DELETE /api/clientes/:id – recién creado', 'DELETE', '{{baseUrl}}/api/clientes/{{id_cliente_nuevo}}', {
            tests: [status(200), mensajeEs('Cliente eliminado exitosamente')]
        }),
        R('DELETE /api/clientes/1 → 409', 'DELETE', '{{baseUrl}}/api/clientes/1', {
            desc: 'Tiene pedidos asociados (FK RESTRICT) → 409.',
            tests: [status(409), errorIs('No se puede eliminar: el registro tiene datos asociados.')]
        })
    ]
);

const empleados = folder(
    '06 · Empleados (soft delete)',
    'El DELETE no borra: pone activo=false. Por eso el GET posterior devuelve 404 y PUT /:id/reactivar lo devuelve a 200.',
    [
        R('GET /api/empleados', 'GET', '{{baseUrl}}/api/empleados', {
            desc: 'Devuelve solo los activos, con edad y anios_antiguedad calculados.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/empleados – filtros', 'GET', '{{baseUrl}}/api/empleados?nombre=Carlos&apellido=Giménez', {
            desc: 'Filtros: nombre, apellido, cargo (contains), id_localidad.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/empleados – filtro inválido → 400', 'GET', '{{baseUrl}}/api/empleados?id_localidad=abc', {
            tests: [status(400), conDetalles()]
        }),
        R('GET /api/empleados/estadisticas', 'GET', '{{baseUrl}}/api/empleados/estadisticas', {
            desc: 'Incluye también los inactivos: pedidos y total_vendido.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/empleados/:id', 'GET', '{{baseUrl}}/api/empleados/1', { tests: [status(200), esObjeto()] }),
        R('GET /api/empleados/:id inexistente → 404', 'GET', '{{baseUrl}}/api/empleados/999999', {
            tests: [status(404), errorIs('Empleado no encontrado.')]
        }),
        R('GET /api/empleados/:id inválido → 400', 'GET', '{{baseUrl}}/api/empleados/abc', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('POST /api/empleados – crear OK', 'POST', '{{baseUrl}}/api/empleados', {
            body: {
                nombre: 'Prueba',
                apellido: 'Casilla de Pruebas',
                cargo: 'Vendedor/a de prueba',
                fecha_nacimiento: '1990-05-14',
                fecha_ingreso: '2024-01-10',
                id_localidad: 1
            },
            tests: [status(201), devuelveId('id_empleado')],
            save: [guardaId('id_empleado_nuevo', 'id_empleado')]
        }),
        R('POST /api/empleados – sin apellido → 400', 'POST', '{{baseUrl}}/api/empleados', {
            body: { nombre: 'Sin' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/empleados – fecha en mal formato → 400', 'POST', '{{baseUrl}}/api/empleados', {
            desc: 'isISO8601 strict: acepta AAAA-MM-DD, no 14/05/1990.',
            body: { nombre: 'Fecha', apellido: 'Invalida', fecha_ingreso: '14/05/1990' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/empleados – localidad inexistente → 400', 'POST', '{{baseUrl}}/api/empleados', {
            body: { nombre: 'Sin', apellido: 'Localidad', id_localidad: 9999 },
            tests: [status(400), conDetalles()]
        }),
        R('PUT /api/empleados/:id – reemplazo', 'PUT', '{{baseUrl}}/api/empleados/{{id_empleado_nuevo}}', {
            body: {
                nombre: 'Prueba',
                apellido: 'Casilla de Pruebas',
                cargo: 'Coordinación de prueba',
                fecha_ingreso: '2024-01-10',
                id_localidad: 2
            },
            tests: [status(200), mensajeEs('Empleado actualizado exitosamente')]
        }),
        R('PATCH /api/empleados/:id – parcial', 'PATCH', '{{baseUrl}}/api/empleados/{{id_empleado_nuevo}}', {
            body: { cargo: 'Analista de prueba' },
            tests: [status(200), mensajeEs('Empleado actualizado parcialmente')]
        }),
        R('PATCH /api/empleados/:id – sin campos válidos → 400', 'PATCH', '{{baseUrl}}/api/empleados/{{id_empleado_nuevo}}', {
            body: { sueldo: 999999 },
            tests: [status(400), errorIs('Debe enviar al menos un campo válido a modificar.')]
        }),
        R('DELETE /api/empleados/:id – baja lógica', 'DELETE', '{{baseUrl}}/api/empleados/{{id_empleado_nuevo}}', {
            desc: 'Soft delete: responde 200 pero pone activo = false.',
            tests: [status(200), mensajeEs('Empleado desactivado exitosamente (no se borra para conservar su historial de ventas)')]
        }),
        R('GET /api/empleados/:id – dado de baja → 404', 'GET', '{{baseUrl}}/api/empleados/{{id_empleado_nuevo}}', {
            desc: 'Los GET solo devuelven los activos.',
            tests: [status(404), errorIs('Empleado no encontrado.')]
        }),
        R('PUT /api/empleados/:id/reactivar', 'PUT', '{{baseUrl}}/api/empleados/{{id_empleado_nuevo}}/reactivar', {
            tests: [status(200), mensajeEs('Empleado reactivado exitosamente')]
        }),
        R('GET /api/empleados/:id – reactivado → 200', 'GET', '{{baseUrl}}/api/empleados/{{id_empleado_nuevo}}', {
            tests: [status(200), esObjeto()]
        }),
        R('PUT /api/empleados/999999/reactivar → 404', 'PUT', '{{baseUrl}}/api/empleados/999999/reactivar', {
            tests: [status(404), errorIs('Registro no encontrado.')]
        }),
        R('PUT /api/empleados/abc/reactivar → 400', 'PUT', '{{baseUrl}}/api/empleados/abc/reactivar', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        })
    ]
);

const companias = folder(
    '07 · Compañías de envío + cobertura por localidad',
    'Además del CRUD, tiene las rutas anidadas de cobertura: GET/POST/DELETE .../:id/localidades.',
    [
        R('GET /api/companias', 'GET', '{{baseUrl}}/api/companias', {
            desc: 'Filtros disponibles: nombre (contains) y telefono.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/companias – filtro por nombre', 'GET', '{{baseUrl}}/api/companias?nombre=OCA', {
            tests: [status(200), esLista()]
        }),
        R('GET /api/companias/estadisticas', 'GET', '{{baseUrl}}/api/companias/estadisticas', {
            desc: 'Devuelve por compañía la cantidad de pedidos.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/companias/:id/localidades', 'GET', '{{baseUrl}}/api/companias/1/localidades', {
            desc: 'Trae la cobertura con costo_envio y dias_entrega por localidad.',
            tests: [status(200), esObjeto()]
        }),
        R('GET /api/companias/999999/localidades → 404', 'GET', '{{baseUrl}}/api/companias/999999/localidades', {
            tests: [status(404), errorIs('Compañía de envío no encontrada.')]
        }),
        R('GET /api/companias/abc/localidades → 400', 'GET', '{{baseUrl}}/api/companias/abc/localidades', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('POST /api/companias – crear OK', 'POST', '{{baseUrl}}/api/companias', {
            body: { nombre: 'Compañía Casilla de Pruebas', telefono: '0800-000-0000' },
            tests: [status(201), devuelveId('id_compania')],
            save: [guardaId('id_compania_nueva', 'id_compania')]
        }),
        R('POST /api/companias – sin nombre → 400', 'POST', '{{baseUrl}}/api/companias', {
            body: { telefono: '0800-111-1111' },
            tests: [status(400), conDetalles()]
        }),
        R('PUT /api/companias/:id – reemplazo', 'PUT', '{{baseUrl}}/api/companias/{{id_compania_nueva}}', {
            body: { nombre: 'Compañía Casilla de Pruebas v2', telefono: '0800-222-2222' },
            tests: [status(200), mensajeEs('Compañía de envío actualizada exitosamente')]
        }),
        R('PATCH /api/companias/:id – parcial', 'PATCH', '{{baseUrl}}/api/companias/{{id_compania_nueva}}', {
            body: { telefono: '0800-333-3333' },
            tests: [status(200), mensajeEs('Compañía de envío actualizada parcialmente')]
        }),
        R('PATCH /api/companias/:id – sin campos válidos → 400', 'PATCH', '{{baseUrl}}/api/companias/{{id_compania_nueva}}', {
            body: {descripcion: 'no es un campo del esquema'},
            tests: [status(400), errorIs('Debe enviar al menos un campo válido a modificar.')]
        }),
        R('POST /api/companias/:id/localidades – agregar cobertura', 'POST', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades', {
            desc: 'Esta ruta no usa express-validator: valida a mano id_localidad, costo_envio y dias_entrega.',
            body: { id_localidad: 2, costo_envio: 1500.5, dias_entrega: 3 },
            tests: [status(201), mensajeEs('Cobertura agregada exitosamente')]
        }),
        R('POST .../localidades – repetida → 409', 'POST', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades', {
            desc: 'La clave compuesta (id_compania, id_localidad) ya existe → P2002 → 409.',
            body: { id_localidad: 2 },
            tests: [status(409), errorIs('Ya existe un registro con ese valor (dato duplicado).')]
        }),
        R('POST .../localidades – sin id_localidad → 400', 'POST', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades', {
            body: { costo_envio: 100 },
            tests: [status(400), errorIs("El campo 'id_localidad' es obligatorio y debe ser un entero positivo.")]
        }),
        R('POST .../localidades – localidad inexistente → 400', 'POST', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades', {
            body: { id_localidad: 9999 },
            tests: [status(400), errorIs('Referencia inexistente: el ID indicado no existe.')]
        }),
        R('POST .../localidades – costo de envío negativo → 400', 'POST', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades', {
            body: { id_localidad: 3, costo_envio: -10 },
            tests: [status(400), errorIs("El campo 'costo_envio' debe ser un número mayor o igual a 0.")]
        }),
        R('GET .../localidades – cobertura cargada', 'GET', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades', {
            tests: [status(200), 'pm.test("Tiene una cobertura", function () { pm.expect(pm.response.json().cobertura).to.be.an("array").that.has.lengthOf(1); });']
        }),
        R('DELETE .../localidades/:idLocalidad – quitar cobertura', 'DELETE', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades/2', {
            tests: [status(200), mensajeEs('Cobertura eliminada exitosamente')]
        }),
        R('DELETE .../localidades/:idLocalidad – ya borrada → 404', 'DELETE', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades/2', {
            tests: [status(404), errorIs('Registro no encontrado.')]
        }),
        R('DELETE .../localidades/:idLocalidad inválido → 400', 'DELETE', '{{baseUrl}}/api/companias/{{id_compania_nueva}}/localidades/abc', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('DELETE /api/companias/:id – recién creada', 'DELETE', '{{baseUrl}}/api/companias/{{id_compania_nueva}}', {
            tests: [status(200), mensajeEs('Compañía de envío eliminada exitosamente')]
        }),
        R('DELETE /api/companias/1 → 409', 'DELETE', '{{baseUrl}}/api/companias/1', {
            desc: 'Tiene pedidos asociados (FK RESTRICT) → 409.',
            tests: [status(409), errorIs('No se puede eliminar: el registro tiene datos asociados.')]
        })
    ]
);

const pedidos = folder(
    '08 · Pedidos',
    'El total lo recalcula el servidor: aunque mandes total, se guarda 0 hasta que agregues detalles. ' +
    'Si no mandás dirección de envío, se congela la del cliente (patrón instantánea).',
    [
        R('GET /api/pedidos', 'GET', '{{baseUrl}}/api/pedidos', { tests: [status(200), esLista()] }),
        R('GET /api/pedidos – filtro por cliente', 'GET', '{{baseUrl}}/api/pedidos?cliente=Juan', {
            desc: 'cliente y empleado buscan "contains" en el nombre.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/pedidos – filtro por empleado', 'GET', '{{baseUrl}}/api/pedidos?empleado=Martín', {
            tests: [status(200), esLista()]
        }),
        R('GET /api/pedidos – filtro por estado', 'GET', '{{baseUrl}}/api/pedidos?estado=pendiente', {
            desc: 'estado debe ser pendiente | enviado | entregado | cancelado.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/pedidos – filtro por rango de fechas', 'GET', '{{baseUrl}}/api/pedidos?desde=2026-09-01&hasta=2026-10-01', {
            desc: 'desde inclusive, hasta exclusive; formato AAAA-MM-DD.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/pedidos – filtro por localidad de envío', 'GET', '{{baseUrl}}/api/pedidos?id_localidad=1', {
            tests: [status(200), esLista()]
        }),
        R('GET /api/pedidos – estado inválido → 400', 'GET', '{{baseUrl}}/api/pedidos?estado=borrador', {
            tests: [status(400), conDetalles()]
        }),
        R('GET /api/pedidos – fecha inválida → 400', 'GET', '{{baseUrl}}/api/pedidos?desde=01-09-2026', {
            tests: [status(400), conDetalles()]
        }),
        R('GET /api/pedidos/estadisticas', 'GET', '{{baseUrl}}/api/pedidos/estadisticas', {
            desc: 'cantidad, total, promedio, maximo, minimo.',
            tests: [status(200), 'pm.test("Trae la cantidad", function () { pm.expect(pm.response.json().cantidad).to.be.a("number"); });']
        }),
        R('GET /api/pedidos/totales-por-cliente', 'GET', '{{baseUrl}}/api/pedidos/totales-por-cliente', {
            desc: 'Ordenado por total_gastado de mayor a menor.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/pedidos/:id', 'GET', '{{baseUrl}}/api/pedidos/1', {
            desc: 'Devuelve cliente, empleado, compañía y localidad de envío aplanados.',
            tests: [status(200), esObjeto()]
        }),
        R('GET /api/pedidos/:id inexistente → 404', 'GET', '{{baseUrl}}/api/pedidos/999999', {
            tests: [status(404), errorIs('Pedido no encontrado.')]
        }),
        R('GET /api/pedidos/:id inválido → 400', 'GET', '{{baseUrl}}/api/pedidos/abc', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('POST /api/pedidos – crear OK', 'POST', '{{baseUrl}}/api/pedidos', {
            desc: 'No manda id_localidad_envio ni direccion_envio: se congela la dirección del cliente 1. ' +
                'Manda total=999999 a propósito: el servidor lo ignora.',
            body: { id_cliente: 1, id_empleado: 1, id_compania: 1, estado: 'pendiente', moneda: 'ARS', total: 999999 },
            tests: [status(201), devuelveId('id_pedido')],
            save: [guardaId('id_pedido_nuevo', 'id_pedido')]
        }),
        R('GET /api/pedidos/:id – total en 0 e instantánea de dirección', 'GET', '{{baseUrl}}/api/pedidos/{{id_pedido_nuevo}}', {
            desc: 'El total se recalculará cuando se agreguen detalles; la dirección viene del cliente.',
            tests: [
                status(200),
                'pm.test("El total lo calcula el servidor (0 sin detalles)", function () { pm.expect(Number(pm.response.json().total)).to.eql(0); });',
                'pm.test("Congela la dirección del cliente", function () { pm.expect(pm.response.json().direccion_envio).to.eql("San Carlos de Bariloche"); });'
            ]
        }),
        R('POST /api/pedidos – sin id_empleado → 400', 'POST', '{{baseUrl}}/api/pedidos', {
            body: { id_cliente: 1 },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/pedidos – cliente inexistente → 400', 'POST', '{{baseUrl}}/api/pedidos', {
            desc: 'id_cliente llega a Prisma → P2003 → 400.',
            body: { id_cliente: 99999, id_empleado: 1 },
            tests: [status(400), errorIs('Referencia inexistente: el ID indicado no existe.')]
        }),
        R('POST /api/pedidos – estado fuera del catálogo → 400', 'POST', '{{baseUrl}}/api/pedidos', {
            body: { id_cliente: 1, id_empleado: 1, estado: 'borrador' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/pedidos – moneda que no es de 3 letras → 400', 'POST', '{{baseUrl}}/api/pedidos', {
            body: { id_cliente: 1, id_empleado: 1, moneda: 'PESOS' },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/pedidos – tipo_cambio en cero → 400', 'POST', '{{baseUrl}}/api/pedidos', {
            body: { id_cliente: 1, id_empleado: 1, tipo_cambio: 0 },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/pedidos – id_estado inexistente → 400', 'POST', '{{baseUrl}}/api/pedidos', {
            body: { id_cliente: 1, id_empleado: 1, id_estado: 9999 },
            tests: [status(400), conDetalles()]
        }),
        R('PUT /api/pedidos/:id – reemplazo', 'PUT', '{{baseUrl}}/api/pedidos/{{id_pedido_nuevo}}', {
            body: {
                id_cliente: 2,
                id_empleado: 2,
                id_compania: 2,
                estado: 'enviado',
                moneda: 'USD',
                tipo_cambio: 1050.5,
                id_localidad_envio: 2,
                direccion_envio: 'Mitre 450, Bariloche'
            },
            tests: [status(200), mensajeEs('Pedido actualizado exitosamente')]
        }),
        R('PATCH /api/pedidos/:id – cambiar estado', 'PATCH', '{{baseUrl}}/api/pedidos/{{id_pedido_nuevo}}', {
            body: { estado: 'entregado' },
            tests: [status(200), mensajeEs('Pedido actualizado parcialmente')]
        }),
        R('PATCH /api/pedidos/:id – solo total (lo ignora el servidor) → 400', 'PATCH', '{{baseUrl}}/api/pedidos/{{id_pedido_nuevo}}', {
            desc: 'El total no es modificable por el cliente: no entra en el update y se responde 400.',
            body: { total: 123456 },
            tests: [status(400), errorIs('Debe enviar al menos un campo válido a modificar.')]
        }),
        R('DELETE /api/pedidos/:id – recién creado', 'DELETE', '{{baseUrl}}/api/pedidos/{{id_pedido_nuevo}}', {
            desc: 'Los detalles se borran en cascada.',
            tests: [status(200), mensajeEs('Pedido eliminado exitosamente')]
        }),
        R('GET /api/pedidos/:id – borrado → 404', 'GET', '{{baseUrl}}/api/pedidos/{{id_pedido_nuevo}}', {
            tests: [status(404), errorIs('Pedido no encontrado.')]
        })
    ]
);

const detalles = folder(
    '09 · Detalles de pedido (clave compuesta)',
    'Un detalle se identifica por la pareja (id_pedido, id_producto): /api/detalles/1/3. ' +
    'Ni el precio_unitario de venta ni el subtotal se mandan en el POST: los calcula el servidor y ' +
    'al mismo tiempo recalcula el total del pedido. Esta carpeta crea su propio producto y pedido y los borra al final.',
    [
        R('GET /api/detalles', 'GET', '{{baseUrl}}/api/detalles', {
            desc: 'Filtro disponible: ?producto=<id>.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/detalles – filtro por producto', 'GET', '{{baseUrl}}/api/detalles?producto=1', {
            tests: [status(200), esLista()]
        }),
        R('GET /api/detalles – filtro inválido → 400', 'GET', '{{baseUrl}}/api/detalles?producto=abc', {
            tests: [status(400), conDetalles()]
        }),
        R('GET /api/detalles/pedido/:id_pedido', 'GET', '{{baseUrl}}/api/detalles/pedido/1', {
            tests: [status(200), esLista()]
        }),
        R('GET /api/detalles/pedido/:id_pedido – con filtro de producto', 'GET', '{{baseUrl}}/api/detalles/pedido/1?producto=3', {
            desc: 'El seed tiene el detalle (pedido 1, producto 3).',
            tests: [
                status(200),
                'pm.test("Trae un solo detalle", function () { pm.expect(pm.response.json()).to.be.an("array").that.has.lengthOf(1); });'
            ]
        }),
        R('GET /api/detalles/pedido/:id_pedido inválido → 400', 'GET', '{{baseUrl}}/api/detalles/pedido/abc', {
            tests: [status(400), errorIs('El ID debe ser un número entero positivo.')]
        }),
        R('GET /api/detalles/mas-vendidos', 'GET', '{{baseUrl}}/api/detalles/mas-vendidos', {
            desc: 'unidades_vendidas y facturado agrupados por producto.',
            tests: [status(200), esLista()]
        }),
        R('GET /api/detalles/:id_pedido/:id_producto', 'GET', '{{baseUrl}}/api/detalles/1/3', {
            desc: 'Dos parámetros de path validados como enteros.',
            tests: [status(200), esObjeto()]
        }),
        R('GET /api/detalles/:id_pedido/:id_producto inexistente → 404', 'GET', '{{baseUrl}}/api/detalles/999999/999999', {
            tests: [status(404), errorIs('Detalle no encontrado.')]
        }),
        R('GET /api/detalles/:id_pedido/:id_producto inválido → 400', 'GET', '{{baseUrl}}/api/detalles/abc/3', {
            tests: [status(400), conDetalles()]
        }),

        R('SETUP – crear producto', 'POST', '{{baseUrl}}/api/productos', {
            desc: 'Se usa como producto del detalle y se borra al final de la carpeta.',
            body: { nombre: 'Producto para Detalle TP5', precio_unitario: 250, stock: 3, id_proveedor: 1 },
            tests: [status(201), devuelveId('id_producto')],
            save: [guardaId('id_producto_detalle', 'id_producto')]
        }),
        R('SETUP – crear pedido', 'POST', '{{baseUrl}}/api/pedidos', {
            body: { id_cliente: 1, id_empleado: 1, id_compania: 1, estado: 'pendiente', id_localidad_envio: 1, direccion_envio: 'San Carlos de Bariloche' },
            tests: [status(201), devuelveId('id_pedido')],
            save: [guardaId('id_pedido_detalle', 'id_pedido')]
        }),
        R('POST /api/detalles – agregar producto al pedido', 'POST', '{{baseUrl}}/api/detalles', {
            desc: 'Solo manda ids y cantidad: el precio sale del producto y el subtotal lo calcula el servidor (3 x 250 = 750).',
            body: { id_pedido: '{{id_pedido_detalle}}', id_producto: '{{id_producto_detalle}}', cantidad: 3 },
            tests: [
                status(201),
                'pm.test("Subtotal calculado por el servidor", function () { pm.expect(Number(pm.response.json().subtotal)).to.eql(750); });'
            ]
        }),
        R('POST /api/detalles – repetido → 409', 'POST', '{{baseUrl}}/api/detalles', {
            desc: 'La pareja (id_pedido, id_producto) es la clave primaria.',
            body: { id_pedido: '{{id_pedido_detalle}}', id_producto: '{{id_producto_detalle}}', cantidad: 1 },
            tests: [status(409), errorIs('Ya existe un registro con ese valor (dato duplicado).')]
        }),
        R('POST /api/detalles – cantidad en cero → 400', 'POST', '{{baseUrl}}/api/detalles', {
            body: { id_pedido: '{{id_pedido_detalle}}', id_producto: '{{id_producto_detalle}}', cantidad: 0 },
            tests: [status(400), conDetalles()]
        }),
        R('POST /api/detalles – producto inexistente → 404', 'POST', '{{baseUrl}}/api/detalles', {
            body: { id_pedido: '{{id_pedido_detalle}}', id_producto: 999999, cantidad: 1 },
            tests: [status(404), errorIs('Producto no encontrado.')]
        }),
        R('POST /api/detalles – pedido inexistente → 400', 'POST', '{{baseUrl}}/api/detalles', {
            body: { id_pedido: 999999, id_producto: '{{id_producto_detalle}}', cantidad: 1 },
            tests: [status(400), errorIs('Referencia inexistente: el ID indicado no existe.')]
        }),
        R('GET /api/detalles/pedido/:id – el que acabamos de crear', 'GET', '{{baseUrl}}/api/detalles/pedido/{{id_pedido_detalle}}', {
            tests: [
                status(200),
                'pm.test("Tiene un detalle", function () { pm.expect(pm.response.json()).to.be.an("array").that.has.lengthOf(1); });'
            ]
        }),
        R('GET /api/pedidos/:id – total recalculado', 'GET', '{{baseUrl}}/api/pedidos/{{id_pedido_detalle}}', {
            desc: 'total = SUM(subtotal) de los detalles = 750.',
            tests: [status(200), 'pm.test("Total = 750", function () { pm.expect(Number(pm.response.json().total)).to.eql(750); });']
        }),
        R('PUT /api/detalles/:id_pedido/:id_producto – reemplazar', 'PUT', '{{baseUrl}}/api/detalles/{{id_pedido_detalle}}/{{id_producto_detalle}}', {
            desc: 'Pone cantidad 2 y precio 300 → el servidor recalcula subtotal (600) y total.',
            body: { cantidad: 2, precio_unitario: 300 },
            tests: [status(200), mensajeEs('Detalle actualizado exitosamente')]
        }),
        R('GET /api/pedidos/:id – total tras el PUT', 'GET', '{{baseUrl}}/api/pedidos/{{id_pedido_detalle}}', {
            tests: [status(200), 'pm.test("Total = 600", function () { pm.expect(Number(pm.response.json().total)).to.eql(600); });']
        }),
        R('PUT /api/detalles – sin campos obligatorios → 400', 'PUT', '{{baseUrl}}/api/detalles/{{id_pedido_detalle}}/{{id_producto_detalle}}', {
            body: {},
            tests: [status(400), conDetalles()]
        }),
        R('PATCH /api/detalles/:id_pedido/:id_producto – parcial', 'PATCH', '{{baseUrl}}/api/detalles/{{id_pedido_detalle}}/{{id_producto_detalle}}', {
            body: { cantidad: 4 },
            tests: [status(200), mensajeEs('Detalle actualizado parcialmente')]
        }),
        R('GET /api/pedidos/:id – total tras el PATCH', 'GET', '{{baseUrl}}/api/pedidos/{{id_pedido_detalle}}', {
            tests: [status(200), 'pm.test("Total = 1200", function () { pm.expect(Number(pm.response.json().total)).to.eql(1200); });']
        }),
        R('PATCH /api/detalles – el subtotal no se manda → 400', 'PATCH', '{{baseUrl}}/api/detalles/{{id_pedido_detalle}}/{{id_producto_detalle}}', {
            desc: 'subtotal no está en el esquema: se descarta y queda sin campos válidos.',
            body: { subtotal: 999999 },
            tests: [status(400), errorIs('Debe enviar al menos un campo válido a modificar.')]
        }),
        R('PATCH /api/detalles – precio negativo → 400', 'PATCH', '{{baseUrl}}/api/detalles/{{id_pedido_detalle}}/{{id_producto_detalle}}', {
            body: { precio_unitario: -1 },
            tests: [status(400), conDetalles()]
        }),
        R('DELETE /api/detalles/:id_pedido/:id_producto', 'DELETE', '{{baseUrl}}/api/detalles/{{id_pedido_detalle}}/{{id_producto_detalle}}', {
            tests: [status(200), mensajeEs('Detalle eliminado exitosamente')]
        }),
        R('DELETE /api/detalles/:id_pedido/:id_producto – ya borrado → 404', 'DELETE', '{{baseUrl}}/api/detalles/{{id_pedido_detalle}}/{{id_producto_detalle}}', {
            tests: [status(404), errorIs('Registro no encontrado.')]
        }),
        R('GET /api/pedidos/:id – total en cero sin detalles', 'GET', '{{baseUrl}}/api/pedidos/{{id_pedido_detalle}}', {
            tests: [status(200), 'pm.test("Total = 0", function () { pm.expect(Number(pm.response.json().total)).to.eql(0); });']
        }),
        R('TEARDOWN – borrar el pedido', 'DELETE', '{{baseUrl}}/api/pedidos/{{id_pedido_detalle}}', {
            tests: [status(200), mensajeEs('Pedido eliminado exitosamente')]
        }),
        R('TEARDOWN – borrar el producto', 'DELETE', '{{baseUrl}}/api/productos/{{id_producto_detalle}}', {
            desc: 'Ya no tiene detalles: recién ahora el borrado da 200.',
            tests: [status(200), mensajeEs('Producto eliminado exitosamente')]
        })
    ]
);

const informes = folder(
    '10 · Informes',
    'Endpoints de solo lectura con SQL crudo ($queryRaw). No reciben parámetros.',
    [
        R('GET /api/informe – informe general', 'GET', '{{baseUrl}}/api/informe', {
            desc: 'resumen_general, top_5_clientes_por_facturacion, productos_con_stock_bajo, rendimiento_empleados y resumen_por_localidad.',
            tests: [
                status(200),
                'pm.test("Trae el título", function () { pm.expect(pm.response.json().titulo).to.be.a("string"); });'
            ]
        }),
        R('GET /api/informe/localidades – informe territorial', 'GET', '{{baseUrl}}/api/informe/localidades', {
            desc: 'Por localidad: cantidad_clientes, cantidad_pedidos y facturacion_total.',
            tests: [
                status(200),
                'pm.test("Trae la lista de localidades", function () { pm.expect(pm.response.json().localidades).to.be.an("array"); });'
            ]
        })
    ]
);

// ------------------------------------------------------------- colección --
const collection = {
    info: {
        name: 'TP5 Distribuidora IPAP – Casos de prueba (todos los endpoints)',
        description:
            'Cobertura de los **64 endpoints** de la API (Express 5 + Prisma/MySQL), ordenada para poder ' +
            'correrla de arriba hacia abajo con **Run collection**.\n\n' +
            '### Cómo usarla\n' +
            '1. Importar `database.sql` en MySQL para recrear la base con el seed.\n' +
            '2. `npm install` · `npx prisma generate` · `npm run dev` (servidor en `http://localhost:3000`).\n' +
            '3. Postman → Import → `coleccion_postman.json`.\n' +
            '4. Verificá la variable `baseUrl` (Settings → Variables) y tocá **Run**.\n\n' +
            '### Qué se prueba\n' +
            '- **Todos los métodos**: GET, POST, PUT, PATCH y DELETE en los 9 recursos + ping e informes.\n' +
            '- **Casos felices** (200/201) y **casos de error**: 400 de validación (`error` + `detalles[]`), ' +
            '404 de registro inexistente o ID inválido, 409 por duplicado o por FK en RESTRICT, 404 de ruta y 400 de JSON malformado.\n' +
            '- **Reglas de negocio**: el total del pedido lo recalcula el servidor, el subtotal = cantidad × precio, ' +
            'el soft delete de empleados con su reactivación, la instantánea de dirección al crear un pedido y ' +
            'la clave compuesta (id_pedido, id_producto) de los detalles.\n\n' +
            '### Autenticación (TP5)\n' +
            '- La carpeta **00 · Auth, login y permisos** hace el login y guarda el `token`; las demás carpetas ' +
            'lo mandan solas en `Authorization: Bearer {{token}}`. **Correlas en orden.**\n' +
            '- Rutas **públicas** (sin token): `GET /api/ping`, `POST /api/auth/login` y los catálogos de ' +
            'lectura (países, provincias, localidades y productos). El generador decide el header con ' +
            '`esPublica()` en `scripts/generar_coleccion_postman.mjs`.\n' +
            '- Se prueban los **401** (sin token, token inválido, credenciales malas) y los **403** ' +
            '(token válido pero rol insuficiente), más el intento de escalada de privilegios enviando `rol` ' +
            'en un PUT común.\n\n' +
            '### Ojo\n' +
            '- Correrla **en orden**: casi todos los DELETE borran registros creados por la colección; los 409 apuntan a datos del seed.\n' +
            '- Se puede re-correr sin problemas (cada pasada crea y borra sus propios datos), salvo que cambies a mano datos del seed, por ejemplo la dirección del cliente 1.\n' +
            '- Usuarios del seed: `cgimenez` / `Distribuidora2026!` (admin) y `vendedor1` / `operador123` (operador).',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
    },
    item: [auth, sanidad, territorio, proveedores, productos, clientes, empleados, companias, pedidos, detalles, informes],
    variable: [
        { key: 'baseUrl', value: 'http://localhost:3000' },
        // [TP5 SEGURIDAD] Los llena el login de la carpeta 01. Las carpetas
        // siguientes las usan en el header Authorization: Bearer {{token}}.
        { key: 'token', value: '' },
        { key: 'token_operador', value: '' },
        { key: 'id_usuario_operador', value: '2' },
        { key: 'id_localidad_nueva', value: '999999' },
        { key: 'id_proveedor_nuevo', value: '999999' },
        { key: 'id_producto_nuevo', value: '999999' },
        { key: 'id_cliente_nuevo', value: '999999' },
        { key: 'id_empleado_nuevo', value: '999999' },
        { key: 'id_compania_nueva', value: '999999' },
        { key: 'id_pedido_nuevo', value: '999999' },
        { key: 'id_pedido_detalle', value: '999999' },
        { key: 'id_producto_detalle', value: '999999' }
    ]
};

// Renumeramos según el orden FINAL de carpetas: así el 001 es el primer
// request que se ejecuta, no el primero que se escribió en el archivo.
// (La carpeta de auth se define después de la de sanidad en el código, pero
// se ejecuta antes, y la numeración tendría que reflejar eso.)
let indice = 0;
for (const carpeta of collection.item) {
    for (const item of carpeta.item) {
        item.name = `${String(++indice).padStart(3, '0')} · ${item.name.replace(/^\d{3} · /, '')}`;
    }
}

writeFileSync(OUT, JSON.stringify(collection, null, 2), 'utf8');

const reqs = collection.item.reduce((acc, f) => acc + f.item.length, 0);
console.log(`Colección escrita: ${collection.item.length} carpetas, ${reqs} requests, ${indice} casos numerados.`);
