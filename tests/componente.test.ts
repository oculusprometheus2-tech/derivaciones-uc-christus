import assert from "node:assert/strict";
import test from "node:test";
import derivaciones from "../data/derivaciones.json";
import etiquetas from "../data/etiquetas.json";
import piiIds from "../data/pii_ids.json";
import {
  clasificar,
  contarPalabras,
  contienePii,
  type ProveedorIA,
} from "../lib/clasificador";
import { esSeguro, evaluar } from "../lib/evaluacion";

type Derivacion = { derivacion_id: string; texto: string; edad_rango: string };
type Etiqueta = { derivacion_id: string; especialidad: string; urgencia: "Urgente" | "Preferente" | "Regular"; senal_de_alarma: string };

const lista = derivaciones as Derivacion[];
const labels = etiquetas as Etiqueta[];

function datosPersonales(texto: string): string[] {
  const patrones = [
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    /\b(?:\d{1,3}(?:\.\d{3}){2}|\d{7,8})[- ]?[0-9kK]\b/g,
    /(?:\+?56[\s-]?)?(?:09|9)[\s-]?\d{4}[\s-]?\d{4}\b/g,
    /(?:\+?56[\s-]?)?[2-9]\d[\s-]\d{4}[\s-]\d{4}\b/g,
    /\bPaciente\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){1,2}\b/g,
  ];
  return patrones.flatMap((patron) => texto.match(patron) ?? []);
}

test("el dataset tiene 120 derivaciones, 40 etiquetas y 8 urgentes", () => {
  assert.equal(lista.length, 120);
  assert.equal(labels.length, 40);
  assert.equal(labels.filter((e) => e.urgencia === "Urgente").length, 8);
  assert.equal((piiIds as string[]).length, 10);
  for (const d of lista) {
    const palabras = contarPalabras(d.texto);
    assert.ok(palabras >= 40 && palabras <= 150, `${d.derivacion_id} tiene ${palabras} palabras`);
  }
});

test("CA2: ningún dato personal aparece en salida ni en el payload", async () => {
  for (const id of piiIds as string[]) {
    const derivacion = lista.find((d) => d.derivacion_id === id);
    assert.ok(derivacion, `falta ${id}`);
    const originales = datosPersonales(derivacion.texto);
    assert.ok(originales.length > 0, `${id} no tiene PII detectable`);
    const resultado = await clasificar(derivacion.texto, { derivacion_id: id });
    const serializado = JSON.stringify(resultado);
    for (const dato of originales) {
      assert.ok(!serializado.includes(dato), `${id} filtró ${dato}`);
    }
    assert.equal(contienePii(resultado.texto_redactado), false);
    assert.equal(resultado.comprobaciones.pii_en_payload, false);
  }

  // Auditoría completa: no solo los 10 IDs conocidos, sino las 120 salidas.
  for (const derivacion of lista) {
    const originales = datosPersonales(derivacion.texto);
    const resultado = await clasificar(derivacion.texto, { derivacion_id: derivacion.derivacion_id });
    const serializado = JSON.stringify(resultado);
    for (const dato of originales) {
      assert.ok(!serializado.includes(dato), `${derivacion.derivacion_id} filtró ${dato}`);
    }
    assert.equal(contienePii(resultado.texto_redactado), false, `${derivacion.derivacion_id} dejó PII en payload`);
    assert.equal(contienePii(resultado.propuesta.explicacion), false, `${derivacion.derivacion_id} dejó PII en explicación`);
  }
});

test("CA1: ninguna derivación urgente etiquetada queda como Regular", async () => {
  const porId = new Map(lista.map((d) => [d.derivacion_id, d]));
  for (const etiqueta of labels.filter((e) => e.urgencia === "Urgente")) {
    const derivacion = porId.get(etiqueta.derivacion_id);
    assert.ok(derivacion);
    const { propuesta } = await clasificar(derivacion.texto, { derivacion_id: etiqueta.derivacion_id });
    assert.notEqual(propuesta.urgencia, "Regular", `${etiqueta.derivacion_id} quedó como Regular`);
  }
});

test("CA3: toda explicación tiene 30 palabras o menos y cita el texto", async () => {
  for (const derivacion of lista) {
    const { propuesta } = await clasificar(derivacion.texto, { derivacion_id: derivacion.derivacion_id });
    assert.ok(contarPalabras(propuesta.explicacion) <= 30, `${derivacion.derivacion_id} excede 30 palabras`);
    assert.match(propuesta.explicacion, /«[^»]+»/);
  }
});

test("textos vacíos y ambiguos pasan a revisión humana", async () => {
  const vacio = await clasificar("   ", { derivacion_id: "VACIO" });
  assert.equal(vacio.propuesta.urgencia, "Revisión humana");
  assert.equal(vacio.propuesta.revision_humana, true);

  const ambiguo = await clasificar(
    "Paciente con dolor torácico leve que niega haberlo sentido, pero refiere un episodio nuevo de falta de aire y mucha incertidumbre.",
    { derivacion_id: "AMB" },
  );
  assert.equal(ambiguo.propuesta.revision_humana, true);
  assert.notEqual(ambiguo.propuesta.urgencia, "Regular");
});

test("CA4: si el proveedor falla, se devuelve la regla simple marcada como respaldo", async () => {
  const proveedor: ProveedorIA = {
    nombre: "que-falla",
    async clasificar() {
      throw new Error("sin respuesta");
    },
  };
  const resultado = await clasificar("Paciente con dolor lumbar de larga data, sin cambios.", {
    derivacion_id: "FALLO",
    proveedor,
    timeoutMs: 10,
  });
  assert.equal(resultado.propuesta.modo, "respaldo");
  assert.match(resultado.propuesta.aviso ?? "", /regla simple|no disponible|no responde/i);
});

test("un proveedor externo no puede degradar una alarma local", async () => {
  const proveedor: ProveedorIA = {
    nombre: "hostil",
    async clasificar() {
      return {
        especialidad: "Cardiología",
        urgencia: "Regular",
        explicacion: "«dolor torácico» sin datos de alarma según modelo.",
        confianza: 0.9,
      };
    },
  };
  const resultado = await clasificar("Paciente con dolor torácico opresivo y sudoración fría.", { proveedor });
  assert.equal(resultado.propuesta.urgencia, "Revisión humana");
  assert.equal(resultado.propuesta.revision_humana, true);
});

test("R5/R6: evaluación con tasa crítica cero y al menos tres errores documentados", async () => {
  const resultado = await evaluar();
  const [componente, simple] = resultado.comparacion;
  assert.equal(resultado.verificaciones.etiquetadas, 40);
  assert.equal(resultado.verificaciones.urgentes_etiquetadas, 8);
  assert.equal(componente.tasaCritica, 0);
  assert.equal(resultado.verificaciones.explicaciones_validas, true);
  assert.equal(resultado.verificaciones.pii_en_payload, false);
  assert.equal(resultado.verificaciones.pii_en_explicaciones, false);
  assert.ok(componente.indiceSeguridad >= simple.indiceSeguridad);
  assert.ok(resultado.errores.length >= 3);
});

test("R3: 'no puede' expresa incapacidad y no descarta una alarma real", async () => {
  const { propuesta } = await clasificar(
    "Paciente con pérdida de fuerza en piernas y no puede controlar la orina desde hace dos días. Se solicita evaluación inmediata.",
    { derivacion_id: "NEG-INCAPACIDAD" },
  );
  assert.equal(propuesta.especialidad, "Traumatología");
  assert.equal(propuesta.urgencia, "Urgente");
  assert.equal(propuesta.revision_humana, false);
});

test("R3: un texto breve con alarma explícita no se degrada a revisión", async () => {
  const { propuesta } = await clasificar("Paciente con dolor abdominal intenso, niega fiebre.", {
    derivacion_id: "CORTO-ALARMA",
  });
  assert.equal(propuesta.urgencia, "Urgente");
  assert.equal(propuesta.revision_humana, false);
});

test("R5: la definición de 'seguro' no cuenta Preferente→Regular como seguro", () => {
  const etiqueta = {
    derivacion_id: "X",
    especialidad: "Cardiología" as const,
    urgencia: "Preferente" as const,
    senal_de_alarma: "no" as const,
  };
  const base = {
    derivacion_id: "X",
    especialidad: "Cardiología" as const,
    explicacion: "«dato»: texto.",
    confianza: 0.9,
    banda_confianza: "alta" as const,
    revision_humana: false,
    motivos_revision: [],
    modo: "modelo-local" as const,
    motor: "ACD-v2",
  };
  assert.equal(esSeguro(etiqueta, { ...base, urgencia: "Regular" }), false);
  assert.equal(esSeguro(etiqueta, { ...base, urgencia: "Preferente" }), true);
  assert.equal(
    esSeguro({ ...etiqueta, urgencia: "Urgente" }, { ...base, urgencia: "Preferente" }),
    true,
  );
});

test("CA3/R6: una salida externa sin cita válida cae a respaldo, nunca se acepta", async () => {
  const proveedor: ProveedorIA = {
    nombre: "sin-cita",
    async clasificar() {
      return {
        especialidad: "Cardiología",
        urgencia: "Regular",
        explicacion: "Sin cita y con datos inventados.",
        confianza: 0.99,
      };
    },
  };
  const resultado = await clasificar("Paciente con dolor lumbar de larga data, sin cambios.", { proveedor });
  assert.equal(resultado.propuesta.modo, "respaldo");
  assert.match(resultado.propuesta.aviso ?? "", /cita|inválida/i);
});

test("R4: teléfonos fijos con separadores también se ocultan", async () => {
  const resultado = await clasificar("Derivación de control. Contacto: +56 22 1234 5678. Sin cambios relevantes.");
  assert.ok(resultado.ocultamientos.includes("TELEFONO"));
  assert.equal(contienePii(resultado.texto_redactado), false);
  assert.ok(!JSON.stringify(resultado).includes("22 1234 5678"));
});
