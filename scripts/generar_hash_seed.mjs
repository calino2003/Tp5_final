// Genera hashes bcrypt válidos para el seed de `database.sql`.
// Uso: node scripts/generar_hash_seed.mjs
import bcrypt from 'bcrypt';

const COSTE = 10;
const contrasenas = process.argv.slice(2);

if (contrasenas.length === 0) {
    console.error('Falta la contraseña a hashear: node scripts/generar_hash_seed.mjs "miPassword"');
    process.exit(1);
}

for (const clave of contrasenas) {
    if (Buffer.byteLength(clave, 'utf8') > 72) {
        console.error(`Ojo: "${clave}" supera los 72 bytes que soporta bcrypt (se trunca).`);
    }
    console.log(await bcrypt.hash(clave, COSTE));
}
