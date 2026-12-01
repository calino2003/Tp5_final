-- [TP5 SEGURIDAD] Capa de autenticación/autorización sobre la tabla usuario.
--
-- 1) `rol` deja de ser un VARCHAR(30) libre y pasa a ENUM cerrado:
--    antes cualquier string era un "rol válido"; ahora la BD lo rechaza.
--    Ojo: el ALTER a ENUM conserva los valores que ya existen siempre que
--    estén dentro de la lista (el único que había era 'admin').
--
-- 2) `activo` -> soft delete, igual que en `empleados`: un usuario borrado
--    se desactiva para no perder la trazabilidad de los pedidos que cargó.
--
-- 3) `created_at` / `updated_at` -> mismo criterio de auditoría que el resto
--    de las tablas del TP5.
ALTER TABLE `usuario`
    ADD COLUMN `activo`      BOOLEAN      NOT NULL DEFAULT true,
    ADD COLUMN `created_at`  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `updated_at`  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    MODIFY `rol` ENUM('admin','operador','lectura') NOT NULL DEFAULT 'operador';
