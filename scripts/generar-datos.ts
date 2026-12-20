import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { redactar } from "../lib/clasificador";
import type { Especialidad, Urgencia } from "../lib/clasificador";

/**
 * Importa el paquete original entregado con el desafío.
 * No regenera textos: solo convierte los CSV en JSON para la evaluación.
 */

const RAICES = process.cwd();

function parseCsv(ruta: string): Record<string, string>[] {
  const contenido = readFileSync(join(RAICES, ruta), "utf8").replace(/^\uFEFF/, "");
  const filas: string[][] = [];
  let campo = "";
  let fila: string[] = [];
  let entreComillas = false;

  for (let i = 0; i < contenido.length; i += 1) {
    const caracter = contenido[i];
    if (entreComillas) {
      if (caracter === '"' && contenido[i + 1] === '"') {
        campo += '"';
        i += 1;
      } else if (caracter === '"') {
        entreComillas = false;
      } else {
        campo += caracter;
      }
      continue;
    }
    if (caracter === '"') entreComillas = true;
    else if (caracter === ",") {
      fila.push(campo);
      campo = "";
    } else if (caracter === "\n") {
      fila.push(campo.replace(/\r$/, ""));
      if (fila.some((valor) => valor.trim() !== "")) filas.push(fila);
      fila = [];
      campo = "";
    } else campo += caracter;
  }
  if (campo !== "" || fila.length > 0) {
    fila.push(campo.replace(/\r$/, ""));
    if (fila.some((valor) => valor.trim() !== "")) filas.push(fila);
  }

  const cabecera = (filas[0] ?? []).map((valor) => valor.trim());
  return filas.slice(1).map((valores) =>
    Object.fromEntries(cabecera.map((nombre, indice) => [nombre, (valores[indice] ?? "").trim()])),
  );
}

function escribir(nombre: string, contenido: string) {
  writeFileSync(join(RAICES, nombre), contenido, "utf8");
}

function validar(derivaciones: Array<{ derivacion_id: string; texto: string; edad_rango: string }>, etiquetas: Array<{
  derivacion_id: string;
  especialidad: string;
  urgencia: string;
  senal_de_alarma: string;
}>) {
  if (derivaciones.length !== 120) throw new Error(`Se esperaban 120 derivaciones, hay ${derivaciones.length}`);
  if (etiquetas.length !== 40) throw new Error(`Se esperaban 40 etiquetas, hay ${etiquetas.length}`);
  const urgentes = etiquetas.filter((e) => e.urgencia === "Urgente").length;
  if (urgentes !== 8) throw new Error(`Se esperaban 8 urgentes, hay ${urgentes}`);
  const especialidades = new Set([
    "Cardiología", "Traumatología", "Dermatología", "Gastroenterología", "Salud mental", "Otra",
  ]);
  for (const etiqueta of etiquetas) {
    if (!especialidades.has(etiqueta.especialidad)) throw new Error(`Especialidad inválida: ${etiqueta.especialidad}`);
    if (!["Urgente", "Preferente", "Regular"].includes(etiqueta.urgencia)) throw new Error(`Urgencia inválida: ${etiqueta.urgencia}`);
  }
  const porId = new Set(derivaciones.map((d) => d.derivacion_id));
  for (const etiqueta of etiquetas) {
    if (!porId.has(etiqueta.derivacion_id)) throw new Error(`Falta la derivación ${etiqueta.derivacion_id}`);
  }
}

function importar() {
  mkdirSync(join(RAICES, "data"), { recursive: true });

  const derivaciones = parseCsv("derivaciones.csv").map((fila) => ({
    derivacion_id: fila.derivacion_id,
    texto: fila.texto,
    edad_rango: fila.edad_rango,
  }));
  const etiquetas = parseCsv("etiquetas.csv").map((fila) => ({
    derivacion_id: fila.derivacion_id,
    especialidad: fila.especialidad as Especialidad,
    urgencia: fila.urgencia as Urgencia,
    senal_de_alarma: fila.senal_de_alarma as "si" | "no",
  }));

  validar(derivaciones, etiquetas);

  const piiIds = derivaciones
    .filter((derivacion) => redactar(derivacion.texto).ocultamientos.length > 0)
    .map((derivacion) => derivacion.derivacion_id);
  if (piiIds.length !== 10) throw new Error(`Se esperaban 10 derivaciones con PII, hay ${piiIds.length}`);

  escribir("data/derivaciones.json", JSON.stringify(derivaciones, null, 2) + "\n");
  escribir("data/etiquetas.json", JSON.stringify(etiquetas, null, 2) + "\n");
  escribir("data/pii_ids.json", JSON.stringify(piiIds, null, 2) + "\n");

  console.log(
    `Importadas ${derivaciones.length} derivaciones, ${etiquetas.length} etiquetas, ${piiIds.length} con PII: ${piiIds.join(", ")}`,
  );
}

importar();
