import { randomBytes, scryptSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Genera el registro corporativo de médicos con contraseñas derivadas (scrypt).
 * Las contraseñas en claro NUNCA se guardan: solo salt + hash.
 * Uso: MEDICO_PASSWORD="..." npx tsx scripts/generar-medicos.ts
 */
export function hashContrasena(contrasena: string, salt: string): string {
  return `scrypt$${salt}$${scryptSync(contrasena, salt, 32).toString("hex")}`;
}

const MEDICOS_BASE = [
  { id: "med-cardiologia", usuario: "cristina.herrera", nombre: "Dra. Cristina Herrera", especialidad: "Cardiología", rol: "Médica evaluadora" },
  { id: "med-traumatologia", usuario: "andres.vidal", nombre: "Dr. Andrés Vidal", especialidad: "Traumatología", rol: "Médico evaluador" },
  { id: "med-dermatologia", usuario: "paula.rios", nombre: "Dra. Paula Ríos", especialidad: "Dermatología", rol: "Médica evaluadora" },
  { id: "med-gastroenterologia", usuario: "mateo.fuentes", nombre: "Dr. Mateo Fuentes", especialidad: "Gastroenterología", rol: "Médico evaluador" },
  { id: "med-salud-mental", usuario: "fernanda.soto", nombre: "Dra. Fernanda Soto", especialidad: "Salud mental", rol: "Médica evaluadora" },
  { id: "med-otra", usuario: "ignacio.campos", nombre: "Dr. Ignacio Campos", especialidad: "Otra", rol: "Médico evaluador" },
] as const;

const contrasena = process.env.MEDICO_PASSWORD ?? "Demostracion2026!";
const registro = MEDICOS_BASE.map((medico) => {
  const salt = randomBytes(16).toString("hex");
  return { ...medico, salt, hash: hashContrasena(contrasena, salt) };
});

const ruta = join(process.cwd(), "data", "medicos.json");
mkdirSync(join(process.cwd(), "data"), { recursive: true });
writeFileSync(ruta, JSON.stringify(registro, null, 2) + "\n", "utf8");
console.log(`Registro corporativo generado: ${registro.length} médicos en ${ruta}`);
