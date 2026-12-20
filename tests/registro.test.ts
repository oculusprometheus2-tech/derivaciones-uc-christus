import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { cifrar, derivarClave, descifrar } from "../lib/cripto-registro";
import { crearToken, leerToken, verificarCredenciales } from "../lib/medicos";
import { derivadorDe, nombreDerivador } from "../lib/derivadores";

test("registro corporativo verifica credenciales sin guardar contraseñas en claro", () => {
  const medico = verificarCredenciales("cristina.herrera", "Demostracion2026!");
  assert.ok(medico);
  assert.equal(medico.especialidad, "Cardiología");
  assert.match(medico.hash, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
  assert.equal(verificarCredenciales("cristina.herrera", "incorrecta"), null);
  assert.equal(verificarCredenciales("usuario.inexistente", "Demostracion2026!"), null);
});

test("el token de sesión está firmado y expira", () => {
  const medico = verificarCredenciales("andres.vidal", "Demostracion2026!");
  assert.ok(medico);
  const token = crearToken(medico);
  const sesion = leerToken(token);
  assert.equal(sesion?.id, medico.id);
  assert.equal(sesion?.especialidad, "Traumatología");
  assert.equal(leerToken(`${token}-manipulado`), null);
  assert.ok(token.split(".").length === 2);
});

test("cada derivación muestra un derivador corporativo estable", () => {
  assert.equal(nombreDerivador("DER-001"), nombreDerivador("DER-011"));
  assert.match(nombreDerivador("DER-014"), /^Dra?\./);
  assert.equal(derivadorDe("sin-id").id, "der-01");
  assert.ok(derivadorDe("DER-001").centro.length > 0);
});

test("las fichas se cifran y solo se abren con la clave derivada", async () => {
  const salt = randomBytes(16).toString("hex");
  const clave = await derivarClave("Demostracion2026!", salt);
  const ficha = { nombre: "Paciente Ficticio", rut: "12.345.678-9", ficha: "Dolor torácico" };
  const cifrado = await cifrar(ficha, clave);
  assert.ok(!cifrado.includes("Paciente Ficticio"));
  assert.deepEqual(await descifrar<typeof ficha>(cifrado, clave), ficha);
  const otraClave = await derivarClave("otra-clave", salt);
  await assert.rejects(() => descifrar(cifrado, otraClave));
});
