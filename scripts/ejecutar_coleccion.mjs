// Runner mínimo para validar la colección sin Postman.
// Ejecuta los 174 casos en orden, contra el baseUrl indicado, y evalúa los
// scripts de test (pm.test / pm.expect / pm.collectionVariables) de cada request.
//
//   node scripts/ejecutar_coleccion.mjs [baseUrl]
//
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://localhost:3000';
const coleccion = JSON.parse(readFileSync(new URL('../coleccion_postman.json', import.meta.url), 'utf8'));

const vars = Object.fromEntries(coleccion.variable.map((v) => [v.key, v.value]));
let pasados = 0;
const fallos = [];

function reemplazar(texto) {
    return String(texto).replace(/\{\{(\w+)\}\}/g, (_, k) => (k in vars ? String(vars[k]) : `{{${k}}}`));
}

// --- mini implementación de pm.* y chai -------------------------------------
function armarExpect(actual) {
    let negate = false;
    const ok = (cond, msg) => {
        const pass = negate ? !cond : cond;
        negate = false;
        if (!pass) throw new Error(`${msg} | valor real: ${JSON.stringify(actual)}`);
    };
    const tipo = (t) => {
        if (t === 'array') return Array.isArray(actual);
        if (t === 'object') return actual !== null && typeof actual === 'object' && !Array.isArray(actual);
        return typeof actual === t;
    };
    const chain = {};
    chain.to = chain;
    chain.and = chain;
    chain.be = chain;
    chain.that = chain;
    chain.is = chain;
    chain.has = chain;
    chain.have = chain;   // .to.not.have.property(...) / .to.have.lengthOf(...)
    Object.defineProperty(chain, 'not', {
        get() { negate = true; return chain; }
    });
    Object.defineProperty(chain, 'empty', {
        get() {
            const len = actual === null || actual === undefined ? 0 : actual.length;
            ok(len === 0, `esperaba ${negate ? 'no ' : ''}vacío`);
            return chain;
        }
    });
    chain.a = (t) => { ok(tipo(t), `esperaba tipo ${t}`); return chain; };
    chain.an = chain.a;
    // .to.exist -> el valor no es null ni undefined
    Object.defineProperty(chain, 'exist', {
        get() { ok(actual !== null && actual !== undefined, 'esperaba que existiera'); return chain; }
    });
    chain.eql = (v) => {
        ok(JSON.stringify(actual) === JSON.stringify(v), `esperaba ${JSON.stringify(v)}`);
        return chain;
    };
    chain.include = (v) => {
        ok(String(actual).includes(String(v)), `esperaba incluir ${JSON.stringify(v)}`);
        return chain;
    };
    chain.lengthOf = (n) => { ok(actual.length === n, `esperaba longitud ${n}`); return chain; };
    // .property("campo") -> que el objeto tenga ese campo (ej: no tener "password")
    chain.property = (n) => {
        const obj = (actual !== null && typeof actual === 'object') ? actual : {};
        ok(Object.prototype.hasOwnProperty.call(obj, n), `esperaba la propiedad ${n}`);
        return chain;
    };
    // .true / .false (para expresiones como .some(...).to.be.false)
    Object.defineProperty(chain, 'true', {
        get() { ok(actual === true, 'esperaba true'); return chain; }
    });
    Object.defineProperty(chain, 'false', {
        get() { ok(actual === false, 'esperaba false'); return chain; }
    });
    return chain;
}

function pm(response, varsRef) {
    return {
        test(name, fn) {
            try { fn(); reportes.push(`   ✔ ${name}`); }
            catch (e) { throw new Error(`${name}: ${e.message}`); }
        },
        expect: armarExpect,
        response: {
            code: response.status,
            toHaveStatus(n) { if (response.status !== n) throw new Error(`esperaba ${n}, llegó ${response.status} (${response.text.slice(0, 160)})`); },
            json: () => response.json
        },
        collectionVariables: {
            set(k, v) { varsRef[k] = v; vars[k] = v; },
            get(k) { return k in vars ? vars[k] : undefined; }
        }
    };
}

let reportes = [];

function armarRequest(item) {
    const url = reemplazar(item.request.url.raw);
    const init = { method: item.request.method, headers: {} };
    for (const h of item.request.header || []) init.headers[h.key] = reemplazar(h.value);
    if (item.request.body && item.request.body.mode === 'raw') init.body = reemplazar(item.request.body.raw);
    return { url, init };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let carpetaActual = '';
for (const carpeta of coleccion.item) {
    if (carpeta.name !== carpetaActual) { carpetaActual = carpeta.name; console.log(`\n${carpeta.name}`); }
    for (const item of carpeta.item) {
        const { url, init } = armarRequest(item);
        let res;
        try {
            res = await fetch(url, init);
        } catch (e) {
            fallos.push(`${item.name} -> no se pudo conectar: ${e.message}`);
            console.log(`   ✖ ${item.name} (sin conexión)`);
            continue;
        }
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* cuerpo no JSON */ }
        const respuesta = { status: res.status, text, json };

        const lineas = (item.event || []).flatMap((e) => e.script.exec).map(reemplazar);
        reportes = [];
        let error = null;
        for (const linea of lineas) {
            try {
                new Function('pm', linea)(pm(respuesta, vars));
            } catch (e) {
                error = e.message;
                break;
            }
        }
        if (error) {
            fallos.push(`${item.name} -> ${error}`);
            console.log(`   ✖ ${item.name}`);
            console.log(`      ${error}`);
        } else {
            pasados++;
            console.log(`   ✔ ${item.name}`);
        }
        await sleep(20);
    }
}

console.log(`\n==========================================`);
console.log(`OK: ${pasados} / ${coleccion.item.reduce((a, f) => a + f.item.length, 0)}`);
if (fallos.length) {
    console.log(`FALLAN: ${fallos.length}`);
    for (const f of fallos) console.log(`  - ${f}`);
    process.exitCode = 1;
}
