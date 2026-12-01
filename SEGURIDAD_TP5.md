# Seguridad del TP5 — Login, roles y permisos

> Documento de **uso**: qué se implementó, qué permiso necesita cada endpoint y
> cómo probarlo. El análisis previo (qué decía el material de la clase y qué
> convendía hacer) quedó en [`CONSIDERACIONES_AUTH.md`](./CONSIDERACIONES_AUTH.md).

---

## 1. Qué se agregó

| Pieza | Archivo | Qué hace |
|---|---|---|
| Helper de auth | `src/helpers/auth.ts` | `hashPassword` / `comparePassword` (bcrypt), `generarToken` (JWT), middlewares `verificarToken` y `permitirRoles(...)` |
| Login | `POST /api/auth/login` | `src/routes/auth.routes.ts` + `auth.controller.ts` |
| CRUD de usuarios | `/api/usuarios` | `src/routes/usuarios.routes.ts` |
| Modelo | `src/models/usuario.model.ts` | Nunca devuelve el hash |
| Validación | `src/validators/auth.validators.ts` | Mismo estilo que el resto del TP |
| Roles como ENUM | `prisma/schema.prisma` | `enum rol_usuario { admin, operador, lectura }` |
| Migración | `prisma/migrations/20261201000000_usuario_seguridad/` | Agrega `activo`, `created_at`, `updated_at` y convierte `rol` a ENUM |
| Secretos | `.env` → `JWT_SECRET` | La API **no arranca** si falta o si tiene menos de 32 caracteres |
| Dependencias | `package.json` | `bcrypt` + `jsonwebtoken` (+ `@types/*`) |

**La tabla `usuario` ya existía** en el TP (con `username` UNIQUE, `password`,
`email`, `rol` y FK 1:1 con `empleados`). No hizo falta crear tablas: el trabajo
fue de código y de decisiones de acceso.

> ⚠️ **Sobre las migraciones:** este TP **no usa `prisma migrate`** — la fuente
> de verdad es `database.sql` (`prisma migrate status` reporta las 4 migraciones
> como pendientes, incluida la `init`, y así venía antes de este cambio). Por eso
> el `ALTER` se aplicó a mano sobre la BD y el archivo de migración queda como
> documentación del cambio. Si algún día se adopta `migrate dev`, habría que
> basarse en `database.sql` y regenerar las migraciones desde cero.

---

## 2. Matriz de accesos

Tipos de ruta (infografía *tipos de rutas* del material):

- **Pública** → no pide token.
- **Privada** → pide token válido → si falta o no es válido: **401**.
- **Restringida** → pide token **y** un rol → si el rol no alcanza: **403**.

| Endpoint | Acceso |
|---|---|
| `GET /api/ping` | 🟢 Público (health check) |
| `POST /api/auth/login` | 🟢 Público (es el que **entrega** el token) |
| `GET /api/paises`, `/api/provincias`, `/api/localidades`, `/api/localidades/:id` | 🟢 Público (catálogo de lectura) |
| `GET /api/productos`, `/api/productos/:id` | 🟢 Público (catálogo de lectura) |
| `POST` / `DELETE /api/localidades` | 🔒 Token |
| `POST` / `PUT` / `PATCH` / `DELETE /api/productos` · `GET /api/productos/estadisticas` | 🔒 Token |
| `GET` / `POST` / `PUT` / `PATCH` / `DELETE` de **proveedores, clientes, empleados, compañías, pedidos, detalles** | 🔒 Token |
| `GET /api/informe`, `GET /api/informe/localidades` | 🛡️ Token **+ rol `admin`** |
| `/api/usuarios` (todo: GET, POST, PUT, PATCH, DELETE, `/rol`, `/reactivar`) | 🛡️ Token **+ rol `admin`** |

Dónde está escrito: la matriz vive en **`src/app.ts`** (los módulos completos se
montan con `verificarToken` / `permitirRoles` al lado) y, para los routers
mixtos (`territorio`, `productos`, `usuarios`), **por ruta adentro** del router.

> No se usa "ruta oculta" como control: la URL desconocida no protege nada.

### Roles

| Rol | Puede |
|---|---|
| `admin` | Todo: lectura, escritura, informe de facturación y administración de usuarios |
| `operador` | Lectura y escritura del negocio (clientes, pedidos, productos…). **No** ve el informe ni la lista de usuarios |
| `lectura` | Reservado: queda en el catálogo para cuando se quiera un rol de solo lectura |

---

## 3. Usuarios de prueba (seed)

| Usuario | Contraseña | Rol |
|---|---|---|
| `cgimenez` | `Distribuidora2026!` | `admin` |
| `vendedor1` | `operador123` | `operador` |

Están en `database.sql` y ya cargados en la BD. **Son credenciales de
desarrollo**: para producción hay que regenerarlas
(`node scripts/generar_hash_seed.mjs "contraseña"`).

---

## 4. Cómo probarlo

### Desde la colección de Postman (recomendado)

```bash
npm run postman:generar   # regenera coleccion_postman.json
npm run postman:correr    # la ejecuta contra localhost:3000
```

- **229 casos / 229 OK**, y se puede re-correr sin problemas (verificado en corridas seguidas).
- La carpeta **`00 · Auth, login y permisos`** corre **primero**: hace el login
  y guarda `{{token}}`. Todas las demás carpetas mandan
  `Authorization: Bearer {{token}}` solas. Ahí adentro están los **55 casos**
  de la capa de seguridad: login, 401, 403, altas, modificaciones (`PUT` y
  `PATCH`), cambio de username, cambio de rol, soft delete y los intentos de
  escalada de privilegios. Para poder re-correrlos, el alta usa un
  `{{sufijo_prueba}}` distinto en cada corrida y así el `username` no choca con
  el anterior.
- Qué es público o privado lo decide `esPublica()` en
  `scripts/generar_coleccion_postman.mjs` (hay que mantenerla sincronizada con
  `src/app.ts`).
- **La carpeta Auth deja 2 usuarios de prueba desactivados por corrida**
  (`test_*`, `modificado_*`, `renombrado_*`). Es esperable: el
  `DELETE /api/usuarios` es *soft delete* (por diseño, igual que empleados),
  así que la API no permite el borrado físico. No aparecen en los listados,
  pero si querés dejar la BD impecable:
  ```sql
  DELETE FROM usuario
  WHERE activo = 0
    AND (username LIKE 'test_%' OR username LIKE 'modificado_%'
         OR username LIKE 'renombrado_%'
         OR username IN ('nuevo_admin','sin_rol_de_prueba'));
  ```

### A mano (curl / Postman)

```bash
# 1) Login -> guarda el token
curl -X POST http://localhost:3000/api/auth/login \
     -H "Content-Type: application/json" \
     -d '{"username":"cgimenez","password":"Distribuidora2026!"}'

# 2) Usarlo en una ruta privada
curl http://localhost:3000/api/clientes \
     -H "Authorization: Bearer <TOKEN>"

# 3) Casos que tienen que fallar
curl http://localhost:3000/api/clientes                                  # 401 sin token
curl http://localhost:3000/api/clientes -H "Authorization: Bearer malo"   # 401 token inválido
curl http://localhost:3000/api/informe -H "Authorization: Bearer <TOKEN_OPERADOR>"   # 403 rol insuficiente
```

---

## 5. Decisiones de diseño (por qué está así)

1. **401 vs 403.** `401` = falta el token o no es válido (cualquiera). `403` =
   el token es **válido** pero el rol no alcanza. No se usan como sinónimos.
2. **El rol no está en el `PUT`/`PATCH` de usuario.** Es deliberado: si
   `rol` entrara por el body, cualquier operador podría autonombrarse admin
   (escalada de privilegios). El único camino es `PUT /api/usuarios/:id/rol`,
   reservado a admin. Está cubierto por los tests 014–016 de la colección.
3. **Login con respuesta genérica.** Usuario inexistente y contraseña mala
   devuelven **el mismo** `401 "Credenciales inválidas."`, y cuando la cuenta no
   existe se iguala el tiempo con un `bcrypt.compare` contra un hash basura.
   Así no se puede enumerar usuarios.
4. **`activo` se chequea después de validar la contraseña.** Si se avisara
   antes, revelaría que la cuenta existe.
5. **Payload mínimo.** El JWT lleva `sub` (id) y `rol`: la firma **no cifra**,
   cualquiera decodifica el payload. Sin datos personales ni contraseñas.
6. **Algoritmo fijado.** `verify` recibe `algorithms: ['HS256']` + `issuer` +
   `audience`; no se confía en el `alg` que trae el token.
7. **`rol` como ENUM, no `VARCHAR` libre.** Antes cualquier string era un rol
   válido; ahora también lo rechaza la BD.
8. **Soft delete.** Desactivar un usuario no borra su historial, igual que en
   `empleados`. Ojo: `DELETE /api/usuarios/:id` es lógico; si algún día se hace
   borrado físico chocaría con la FK `Restrict` de `usuario → empleados`.
9. **bcrypt asincrónico.** Sin `hashSync`/`compareSync`: bloquean el event loop
   y en un login se convierten en un cuello de botella.
10. **`matchedData` hace de red.** La validación reemplaza `req.body` por los
    campos del esquema, así que un campo desconocido (como `rol`) ni llega al
    controller.

---

## 6. Límites conocidos (no implementado a propósito)

- **Sin refresh token ni logout.** El access token dura **1 hora**; no hay
  revocación (borrar el token en el cliente no lo invalida en el servidor).
- **Sin rate limiting en el login.** bcrypt consume CPU, así que un límite de
  frecuencia es lo recomendable; queda como pendiente.
- **Sin recuperación de contraseña.**
- **Sin comprobación de propiedad (IDOR).** Un `operador` autenticado puede
  acceder a cualquier `:id` de su rol. Si se exige eso, hay que verificar que
  el registro le pertenezca; hoy queda como limitación documentada.
- **CORS `origin: '*'`** sigue abierto.
- **`lectura`** está en el catálogo pero no se usa en ninguna ruta todavía.

---

## 7. Checklist de cierre

- [x] Solo se persiste el hash completo, jamás la contraseña en claro.
- [x] Verificación con `bcrypt.compare` (no se comparan hashes a mano).
- [x] Coste de bcrypt fijado en `COSTE_BCRYPT = 10` (`src/helpers/auth.ts`).
- [x] API asincrónica (sin `hashSync`/`compareSync`).
- [x] Política de longitud 8–72 caracteres (límite de bytes de bcrypt).
- [x] Login con respuesta genérica, sin enumerar cuentas.
- [x] `JWT_SECRET` fuera del repo, con chequeo de longitud al arrancar.
- [x] `algorithms` / `issuer` / `audience` fijados en `verify`.
- [x] Payload mínimo: sin contraseñas ni datos sensibles.
- [x] 401 vs 403 usados correctamente; denegación por defecto.
- [x] Ningún schema de validación acepta `rol` ni `id_usuario` desde el cliente.
- [x] Matriz de accesos documentada (sección 2) y en el código (`app.ts`).
- [x] Casos de prueba: sin token, token basura, rol insuficiente, escalada.
- [x] El hash del seed era inválido (`$2b$10$hashDeEjemploSoloEstructura`) → regenerado.
- [ ] Límite de frecuencia en el login (pendiente, ver sección 6).
