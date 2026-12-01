# Ampliación del TP con usuarios, login y permisos — Consideraciones y recomendaciones

> **✅ ESTE ANÁLISIS YA SE IMPLEMENTÓ.** La capa de login + roles + permisos quedó
> aplicada al TP. Para ver **cómo funciona y cómo probarlo**, ir a
> [`SEGURIDAD_TP5.md`](./SEGURIDAD_TP5.md). Este documento se conserva como
> registro del razonamiento previo (qué decía el material y qué decisiones se
> tomaron antes de tocar código).

> **Alcance de este documento:** análisis *sin implementar*. Es una guía de decisión para
> armar el alcance de la ampliación (login + roles + permisos) a partir del material de las
> últimas clases, cruzado con el estado real del proyecto.
>
> Material evaluado (unidad final):
>
> | Archivo | Contenido real |
> |---|---|
> | `0.RutasPrivadasPublicas.pdf` | Infografía: **tipos de rutas en un backend Express** → públicas, privadas (JWT), restringidas por roles (RBAC), estáticas (`express.static`) |
> | `1.ORM_relacionales_Backend.pdf` | *ORM relacionales: fundamentos, arquitectura y prácticas avanzadas* (26 secciones: relaciones 1:1/1:N/N:M, migraciones, transacciones, N+1, seguridad, soft delete y auditoría) |
> | `2.ORM_relacionales_Backend.pdf` | *Prisma ORM en Backend con Express.js* (capas, validación, asignación masiva, autorización por recurso, manejo de errores de Prisma, pruebas) |
> | `3.BcryptConceptosGrales.pdf` | *bcrypt: funcionamiento, fundamentos y aplicación segura* (hash, sal, coste, ciclo registro/login, límites) |
> | `4.JwtConceptosGrales.pdf` | *Rutas públicas, privadas y ocultas + JWT* (clasificación de rutas, claims, middleware de autenticación y autorización, expiración, 401/403, matriz de permisos) |
>
> Nota: los nombres de los archivos están intercambiados con respecto a su contenido
> (`4.Jwt...` es el documento de **rutas públicas/privadas + JWT** y `0.Rutas...` es la
> infografía). Si alguien busca "el video/PDF de la última unidad", es este conjunto.

---

## 1. Estado real del proyecto hoy (verificado en el código)

| Punto | Situación | Dónde |
|---|---|---|
| Tabla de usuarios | **Ya existe**, con `username` UNIQUE, `password VARCHAR(255)`, `email`, `rol VARCHAR(30) DEFAULT 'operador'` y `id_empleado` **UNIQUE** | `prisma/schema.prisma:252-260`, `database.sql:205-217` |
| Relación usuario ↔ empleado | Es **1:1** (FK con UNIQUE), tal como plantea el material (`1.ORM...` §7.1: "FK UNIQUE" para Usuario–Perfil) | `schema.prisma:254` |
| Uso de la tabla | **Cero.** No hay ningún endpoint, modelo, validator ni middleware que toque `usuario` | grep en `src/` → sin coincidencias |
| Login / JWT / bcrypt | **No existen.** `package.json` no tiene `bcrypt` ni `jsonwebtoken`; no hay `JWT_SECRET` (`.env` solo tiene `DATABASE_URL`) | `package.json`, `.env` |
| Estado de las rutas | **Todas son públicas.** El montaje es directo en `app.ts`, sin middlewares de auth | `src/app.ts:33-41` |
| Seed de usuario | Existe un usuario de ejemplo, pero su "hash" es un **placeholder inválido** (`$2b$10$hashDeEjemploSoloEstructura`) → `bcrypt.compare` no va a poder verificarlo nunca | `database.sql:385-386` |
| Validación de entrada | Ya está resuelta con `express-validator` + middleware `validar` que **reemplaza `req.body` por `matchedData`** | `src/middlewares/validar.middleware.ts` |
| Errores | Ya está el `errorHandler` con P2002 → 409, P2025 → 404, P2003 → 400/409 | `src/middlewares/errorHandler.middleware.ts` |
| CORS | `origin: '*'` | `src/app.ts:20` |
| Auditoría / soft delete | Ya implementados en TP5 (campos `created_at`/`updated_at`, `empleados.activo`) | `GUIA_CAMBIOS_TP5.md` §2 |
| Tests | Colección `coleccion_postman.json` con **174 casos**, ninguno envía `Authorization` | repo raíz |

**Conclusión de la parte 1:** el "esqueleto" (tabla, roles, capas, validación, errores,
auditoría) ya está. Lo que falta es la **capa de autenticación/autorización**, que es
exactamente lo que plantean los PDFs de bcrypt y JWT.

---

## 2. Qué dice el material (y cómo aplica a este TP)

### 2.1 Tipos de ruta (infografía `0.Rutas...` + `4.Jwt...` §2)

| Tipo | Definición | Candidatos en este TP |
|---|---|---|
| **Pública** | No exige token; igual puede requerir validación, límites y antiabuso | `GET /api/ping`, `POST /api/auth/login`, catálogos (`/api/paises`, `/api/provincias`, `/api/localidades`, `/api/productos`) |
| **Privada / protegida** | Exige token verificado en el servidor | Casi todo el CRUD (clientes, proveedores, empleados, pedidos, detalles, compañías) |
| **Restringida por rol (RBAC)** | Exige token **y** un rol específico | Escrituras destructivas, `/api/informe` (facturación), `PUT /:id/reactivar` |
| **Oculta** | *No es un control de seguridad*: la URL desconocida no protege nada | No usar como estrategia |
| **Estática** | `express.static()` para archivos | No aplica (API JSON pura) |

> El material insiste: **"la oscuridad de la URL no debe considerarse autorización"**.
> Vale aclararlo porque a veces se plantea como "proteger" un endpoint por no documentarlo.

### 2.2 Autenticación ≠ autorización (`4.Jwt...` §1.2, `2.ORM...` §13.3)

- **Autenticar** = quién sos (contraseña verificada contra el hash).
- **Autorizar** = qué podés hacer sobre *ese* recurso.
- *"El identificador recibido en la URL no demuestra propiedad ni autorización"* → es el
  riesgo **IDOR/BOLA**: un usuario autenticado cambiando el `:id` de la URL para tocar
  registros ajenos. En este TP es muy visible: `DELETE /api/pedidos/7`,
  `PATCH /api/clientes/3`, `GET /api/informe` (facturación total).
- **401** = falta token o está vencido/inválido · **403** = el token es válido pero el rol
  no alcanza. Hoy el proyecto no usa ninguno de los dos (no hay auth).

### 2.3 bcrypt (`3.Bcrypt...`)

Puntos que impactan directamente en decisiones del TP:

1. **Nunca guardar ni comparar texto plano**: se guarda el hash completo y se verifica con
   `bcrypt.compare` (§4.2/§4.3). *Ojo con el seed actual: el hash de ejemplo es inválido.*
2. **Coste configurable, sin valor óptimo universal** (§3.3): hay que *medir* en el server
   real; 10-12 es lo habitual. Documentar la decisión.
3. **Límite de 72 bytes** (§3.4): conviene fijar una política de contraseña explícita en el
   validator (longitud mínima y máxima) en vez de descubrir el truncamiento después.
4. **API asíncrona** (§5.4): `await bcrypt.hash(...)`; evitar `hashSync`/`compareSync`
   porque bloquean el event loop (en un login es un cuello de botella fácil de golpear).
5. **No enumerar cuentas** (§6.4): responder el mismo `401 "Credenciales inválidas"` sea
   usuario inexistente o contraseña mala.
6. **bcrypt consume CPU → rate limiting** en el login (§6.2). Si no se agrega la librería,
   al menos dejarlo anotado como pendiente.
7. **bcrypt protege el almacenamiento, no el transporte** (§6.2): sigue haciendo falta
   HTTPS en cualquier entorno donde viajen credenciales.
8. **Recuperación de contraseña** (§6.6): si se hace, es con token aleatorio, de un solo
   uso y corta duración; nunca "descifrar" la contraseña (bcrypt no es reversible).
9. bcrypt no es la única opción: el material recomienda **evaluar Argon2id** para proyectos
   nuevos y *documentar* la elección (§2.2, §9). Para un TP alcanza con bcrypt bien usado.

### 2.4 JWT (`4.Jwt...` §3-§7)

1. **El payload NO está cifrado**: cualquiera que tenga el token decodifica header y
   payload → no meter contraseñas, datos personales ni secretos. Llevar apenas `sub`
   (id_usuario) y `rol`.
2. **Fijar el algoritmo** (`algorithms: ['HS256']`) y no confiar en el `alg` que llega en
   el token (§3.1, §7).
3. Validar también `exp`, `iss`, `aud`; el `req.usuario` se arma **solo con claims
   verificados**, nunca con datos del cliente.
4. **`JWT_SECRET` fuera del repositorio** (`.env`), generado con entropía real; el material
   pide incluso chequear que exista y tenga longitud mínima antes de arrancar.
5. **Duración corta** del access token (el ejemplo usa 15 min): al no haber revocación,
   es la mitigación mínima. Aclarar que *borrar el token en el cliente no lo revoca en el
   servidor* (§6.3).
6. **Refresh token / logout** son opcionales para el TP; si no se hacen, dejarlo explícito
   en la documentación como límite conocido.

### 2.5 Lo que el material de Prisma/ORM aporta a *su* código (`2.ORM...` §13, `1.ORM...`)

- **Evitar asignación masiva** (§13.2): *"no enviar `req.body` directamente a
  `create`/`update`; un cliente podría incluir campos como `activo`, `rol`, saldo..."*.
  → Este proyecto **ya lo cumple**: el middleware `validar` deja en `req.body` solo los
  campos del esquema (`matchedData`). Hay que mantenerlo así: **`rol` y `id_usuario` no
  deben aparecer en ningún schema de validación**.
- **Autorización por recurso** (§13.3): comprobar permiso *sobre el recurso*, no solo que
  haya token.
- **Errores de Prisma** (§13.4): ya está resuelto en `errorHandler.middleware.ts`
  (P2002→409, P2025→404, P2003→400/409). Agregar 401/403 **sin romper** esa escala.
- **Pruebas** (§15): *"probar el caso exitoso y los errores: duplicados, inexistencia,
  entrada inválida y **falta de autorización**"* → traduce directo a una carpeta nueva de la
  colección Postman.
- **Relaciones** (§7): usuario↔empleados 1:1 con FK UNIQUE (ya modelado); si se pasa a
  **permisos granularizados** → `rol` + `permiso` + tabla intermedia `rol_permiso` (N:M,
  §7.3), igual que ya hicieron con `compania_envio_localidad`.
- **Migraciones y soft delete/auditoría** (§14, §20): ya lo manejan en TP5; conviene que
  los usuarios nuevos lleven el mismo criterio (`created_at`/`updated_at`, `activo`).

---

## 3. Consideraciones sobre el modelo de datos (ya existente)

1. **`password VARCHAR(255)` alcanza** para un hash bcrypt (60 caracteres) ✓.
2. **`username` UNIQUE** ✓ → el registro debe devolver 409 ante duplicado, igual que
   `dni`/`cuit` hoy (el `errorHandler` ya lo traduce por P2002, sin código nuevo).
3. **Decidir el identificador de login**: el modelo tiene `username` y `email`. El material
   ejemplifica con `email`. Elegir uno y **validar unicidad en la BD**, no solo en la API.
4. **`rol VARCHAR(30)` libre es un riesgo silencioso**: cualquier string pasa. Recomendar:
   - mínima: catálogo/enum de roles fijos (mismo criterio que `estados_pedido`, que ya
     tienen como tabla `estados_pedido` → `pedidos.id_estado`);
   - completa: tablas `rol` y `permiso` con relación N:M (material §7.3).
5. **`id_empleado` UNIQUE (1:1)** implica que un empleado tiene a lo sumo una cuenta. Ojo
   con el `DELETE /api/empleados/:id`: hoy es *soft delete* (`activo=false`) → no choca con
   la FK `Restrict`; pero si algún día se hace borrado físico, `DELETE` devolvería **409**
   porque `usuario` referencia al empleado. Dejarlo anotado.
6. **Auditoría del login**: si se agrega, puede reutilizar el criterio de `created_at` /
   `updated_at` que ya usan en TP5 (material §20). Es opcional pero suma para el informe.
7. **Sembrar usuarios de prueba**: el hash del seed (`database.sql:386`) hay que
   regenerarlo con `bcrypt.hash()`. Alternativa más limpia: un script `seed` que cree los
   usuarios al importar la base, para que nadie tenga que "inventar" hashes a mano.

---

## 4. Propuesta de matriz de accesos (borrador para definir en grupo)

El material (§8) pide **documentar explícitamente** qué endpoints son públicos, cuáles
requieren autenticación y qué permiso necesita cada operación. Este es un punto de partida,
a discutir:

| Operación | Anónimo | `operador` | `admin` |
|---|---|---|---|
| `GET /api/ping`, catálogos (países, provincias, localidades, productos) | ✅ | ✅ | ✅ |
| `POST /api/auth/login` | ✅ | — | — |
| Lecturas: clientes, proveedores, empleados, pedidos, detalles, estadísticas | ❌ 401 | ✅ | ✅ |
| Crear pedido + agregar detalles (venta) | ❌ 401 | ✅ | ✅ |
| Modificar/borrar clientes, productos, proveedores, compañías | ❌ 401 | ⚠️ según política | ✅ |
| `GET /api/informe` y `/api/informe/localidades` (facturación) | ❌ 401 | ❌ 403 | ✅ |
| `DELETE` de cualquier entidad · `PUT /api/empleados/:id/reactivar` | ❌ 401 | ❌ 403 | ✅ |
| `GET/POST/DELETE /api/auth/usuarios` (si se crea) | ❌ 401 | ❌ 403 | ✅ |

Dos reglas que el material marca como **no negociables** y conviene discutir igual:

- **Denegar por defecto** (OWASP): todo lo no listado queda prohibido.
- **Rol ≠ dueño de todo**: si un `operador` puede ver *un* pedido, verificar que no pueda
  ver/modificar *cualquiera* cambiando el `:id` (IDOR). Si no se implementa la comprobación
  de propiedad, **documentarlo como limitación conocida** en vez de fingir que el rol cubre
  ese caso.

---

## 5. Impacto en lo ya construido (antes de tocar código)

1. **La colección `coleccion_postman.json` (174 casos)**: al pasar rutas a privadas, casi
   todo va a empezar a devolver 401. Prever:
   - una carpeta `00 · Auth` con el login que guarde `{{token}}` en una variable;
   - un header `Authorization: Bearer {{token}}` en las carpetas protegidas;
   - una carpeta de **casos negativos**: sin token, token vencido, token con firma
     incorrecta, rol insuficiente (lista que pide el material §8).
   - *Hoy la colección está verde al 174/174; hay que re-validarla después del cambio.*
2. **Orden de las carpetas**: el login tiene que ser lo primero o el runner falla en cadena.
3. **`GET /api/ping`** conviene mantenerlo público (es el health check que usan los tests).
4. **Rutas de territorio** están montadas en `/api` sin prefijo propio
   (`src/app.ts:41`): al agregar auth conviene dejar **explícito** cuáles quedan públicas,
   en vez de heredar el comportamiento por accidente.
5. **CORS `origin: '*'`** (`src/app.ts:20`): con tokens en `Authorization` hay que revisar
   si sigue siendo aceptable o si conviene acotarlo.
6. **Morgan `combined`**: no loguea el body, así que no debería filtrar contraseñas; aun
   así, verificar que ningún `console.error` imprima `req.body` o el token.
7. **README / documentación**: agregar la matriz de la sección 4. Es literalmente un
   requisito de diseño del material, y es lo más barato de agregar.

---

## 6. Orden de implementación sugerido (fases, por esfuerzo)

| Fase | Contenido | Justificación |
|---|---|---|
| **1 — Mínima viable** | `bcrypt` para crear/verificar contraseñas · `POST /api/auth/login` · `JWT_SECRET` en `.env` · middleware `autenticar` · proteger las escrituras | Es lo que el profe pidió para el final (según el comentario de la compañera) |
| **2 — Roles** | `permitirRoles(...)` · 401 vs 403 · matriz de accesos documentada · tests de token en Postman | Cubre la RBAC de la infografía y §5.3/§5.4 del material JWT |
| **3 — Opcional / extra** | Tablas `rol`/`permiso` (N:M) · rate limiting en login · refresh token · recuperación de contraseña · comprobación de propiedad (IDOR) · auditoría de accesos | Material completo; suma puntos pero no es lo mínimo exigido |

**Riesgo principal de la Fase 1:** romper de golpe los 174 casos de prueba y el resto del
TP. Mitigación: hacer que la **lectura de catálogos siga pública** al principio y pasar a
privado en bloques, re-corriendo la colección después de cada bloque.

---

## 7. Checklist antes de dar por cerrada la ampliación

Del material (`3.Bcrypt...` §9 y `4.Jwt...` §8):

- [ ] Solo se persiste el **hash** completo; jamás la contraseña en texto plano.
- [ ] La sal la genera la biblioteca; se verifica con `compare`, nunca comparando hashes.
- [ ] Coste de bcrypt **medido** en el servidor y documentado.
- [ ] API **asincrónica** (sin `hashSync`/`compareSync`).
- [ ] Política explícita de longitud de contraseña (límite de 72 bytes).
- [ ] Login con respuesta **genérica** (no revela si la cuenta existe).
- [ ] `JWT_SECRET` fuera del repo, con entropía real.
- [ ] `algorithms` fijado en `verify`; `exp`, `iss`, `aud` validados.
- [ ] Payload mínimo: sin contraseñas ni datos sensibles (la firma **no** cifra).
- [ ] 401 vs 403 usados correctamente; denegación por defecto.
- [ ] Ningún schema de validación acepta `rol` ni `id_usuario` desde el cliente.
- [ ] Matriz de accesos documentada en el README.
- [ ] Casos de prueba: token ausente, malformado, vencido, firma incorrecta, rol insuficiente.
- [ ] Sin contraseñas, hashes ni tokens completos en los logs.
- [ ] Límite de frecuencia en el login (o pendiente explícito y justificado).

---

## 8. Aclaraciones finales

- **No hace falta** cifrar la base de datos ni "descifrar" contraseñas: bcrypt no es
  cifrado reversible (`3.Bcrypt...` §2.1).
- **No hace falta** inventar rutas secretas: la infografía y el material advierten que la
  ruta oculta no es un control de seguridad.
- **No reemplaza a HTTPS**: bcrypt protege el almacenamiento, el transporte es otro tema.
- **La tabla ya existe**, así que el trabajo real es de *código y decisiones de acceso*,
  no de migración de esquema (salvo que se sumen `rol`/`permiso` granulares o campos de
  auditoría).
- El material es **coherente con el stack del TP** (Node + Express + Prisma +
  express-validator): no hay que cambiar de librerías ni de arquitectura por incorporarlo.
