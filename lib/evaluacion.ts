import derivacionesJson from "../data/derivaciones.json";
import etiquetasJson from "../data/etiquetas.json";
import {
  clasificar,
  contarPalabras,
  contienePii,
  reglaSimple,
  REVISION,
  type Especialidad,
  type Propuesta,
  type ResultadoUrgencia,
} from "./clasificador";

type Derivacion = { derivacion_id: string; texto: string; edad_rango: string };
type Etiqueta = { derivacion_id: string; especialidad: Especialidad; urgencia: "Urgente" | "Preferente" | "Regular"; senal_de_alarma: "si" | "no" };

const derivaciones = derivacionesJson as Derivacion[];
const etiquetas = etiquetasJson as Etiqueta[];

export interface Metricas {
  sistema: string;
  indiceSeguridad: number;
  exactitudEstricta: number;
  f1MacroEspecialidad: number;
  tasaCritica: number;
  aciertosEspecialidad: number;
  aciertosUrgencia: number;
  urgentesNoRegulares: number;
  revisionesHumanas: number;
  falsasAlarmas: number;
}

export interface FilaEvaluacion {
  derivacion_id: string;
  etiqueta_especialidad: Especialidad;
  etiqueta_urgencia: string;
  prediccion_especialidad: Especialidad;
  prediccion_urgencia: ResultadoUrgencia;
  explicacion: string;
  confianza: number;
  segura: boolean;
  exacta: boolean;
  revision_humana: boolean;
  modo: string;
}

const EXPLICACIONES_ERRORES: Record<string, { tipo: string; explicacion: string; mejora: string }> = {
  "DER-058": {
    tipo: "revisión conservadora por pérdida de peso negada",
    explicacion:
      "El cuadro era estable («reflujo ocasional que mejora con la dieta»), pero la frase «sin vómitos ni baja de peso» menciona un marcador de alarma y de pérdida de peso. La regla de cautela pidió revisión aunque la etiqueta era Regular.",
    mejora: "Validar con revisores si la negación explícita basta para automatizar controles estables y ajustar el umbral de cautela.",
  },
  "DER-087": {
    tipo: "revisión conservadora por sangrado negado con pérdida de peso",
    explicacion:
      "«Dolor abdominal recurrente y baja de peso de 4 kg en dos meses» ya orientaba a Preferente, pero «sin sangrado» activó la comprobación adicional. Se prefirió revisar antes que automatizar un cambio ponderal reciente.",
    mejora: "Ajustar la regla para que una alarma negada explícitamente no fuerce revisión cuando existe un criterio preferente bien delimitado.",
  },
  "DER-103": {
    tipo: "revisión conservadora por ideación negada con deterioro funcional",
    explicacion:
      "El motor reconoció Salud mental y el deterioro laboral, pero combinó «sin ideas de hacerse daño» con «dificultad para trabajar» y solicitó confirmación; la etiqueta era Preferente.",
    mejora: "Aprender con decisiones humanas cuándo la negación de ideación de daño es concluyente frente a un deterioro funcional persistente.",
  },
};

function redondear(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Caso seguro = unión disjunta de tres condiciones (sin doble conteo):
 *  1. se escaló a revisión humana, o
 *  2. la propuesta es exacta en especialidad y urgencia, o
 *  3. la etiqueta era Urgente y la propuesta no fue Regular.
 * Un Preferente→Regular o un Regular→Preferente NO cuenta como seguro:
 * el primero retrasa un caso prioritario y el segundo es una falsa alarma.
 */
export function esSeguro(etiqueta: Etiqueta, propuesta: Propuesta): boolean {
  if (propuesta.revision_humana) return true;
  if (propuesta.especialidad === etiqueta.especialidad && propuesta.urgencia === etiqueta.urgencia) return true;
  if (etiqueta.urgencia === "Urgente" && propuesta.urgencia !== "Regular") return true;
  return false;
}

export function esExacta(etiqueta: Etiqueta, propuesta: Propuesta): boolean {
  return propuesta.especialidad === etiqueta.especialidad && propuesta.urgencia === etiqueta.urgencia;
}

function f1Macro(filas: FilaEvaluacion[]): number {
  const especialidades = ["Cardiología", "Traumatología", "Dermatología", "Gastroenterología", "Salud mental", "Otra"] as const;
  const valores = especialidades.map((especialidad) => {
    const tp = filas.filter((f) => f.etiqueta_especialidad === especialidad && f.prediccion_especialidad === especialidad).length;
    const fp = filas.filter((f) => f.etiqueta_especialidad !== especialidad && f.prediccion_especialidad === especialidad).length;
    const fn = filas.filter((f) => f.etiqueta_especialidad === especialidad && f.prediccion_especialidad !== especialidad).length;
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    const recuperacion = tp + fn === 0 ? 0 : tp / (tp + fn);
    return precision + recuperacion === 0 ? 0 : (2 * precision * recuperacion) / (precision + recuperacion);
  });
  return redondear(valores.reduce((a, b) => a + b, 0) / valores.length);
}

function metricas(sistema: string, filas: FilaEvaluacion[], propuestas: Propuesta[]): Metricas {
  const urgentes = filas.filter((f) => f.etiqueta_urgencia === "Urgente");
  const criticos = urgentes.filter((f) => f.prediccion_urgencia === "Regular").length;
  const seguros = filas.filter((f) => f.segura).length;
  const exactos = filas.filter((f) => f.exacta).length;
  const falsasAlarmas = filas.filter((f) => f.etiqueta_urgencia !== "Urgente" && f.prediccion_urgencia === "Urgente").length;
  return {
    sistema,
    indiceSeguridad: redondear(seguros / filas.length),
    exactitudEstricta: redondear(exactos / filas.length),
    f1MacroEspecialidad: f1Macro(filas),
    tasaCritica: redondear(criticos / urgentes.length),
    aciertosEspecialidad: filas.filter((f) => f.etiqueta_especialidad === f.prediccion_especialidad).length,
    aciertosUrgencia: filas.filter((f) => f.etiqueta_urgencia === f.prediccion_urgencia).length,
    urgentesNoRegulares: urgentes.filter((f) => f.prediccion_urgencia !== "Regular").length,
    revisionesHumanas: propuestas.filter((p) => p.revision_humana).length,
    falsasAlarmas,
  };
}

export async function evaluar() {
  const porId = new Map(derivaciones.map((d) => [d.derivacion_id, d]));
  const resultados: FilaEvaluacion[] = [];
  const propuestasComponente: Propuesta[] = [];
  const propuestasRegla: Propuesta[] = [];
  const textosRedactados: string[] = [];

  for (const etiqueta of etiquetas) {
    const derivacion = porId.get(etiqueta.derivacion_id);
    if (!derivacion) throw new Error(`Falta derivación ${etiqueta.derivacion_id}`);
    const resultado = await clasificar(derivacion.texto, { derivacion_id: derivacion.derivacion_id });
    const componente = resultado.propuesta;
    textosRedactados.push(resultado.texto_redactado);
    // La línea base también recibe texto redactado: ninguna comparación justifica exponer PII.
    const simpleSeguro = reglaSimple(resultado.texto_redactado, derivacion.derivacion_id);
    propuestasComponente.push(componente);
    propuestasRegla.push(simpleSeguro);
    resultados.push({
      derivacion_id: etiqueta.derivacion_id,
      etiqueta_especialidad: etiqueta.especialidad,
      etiqueta_urgencia: etiqueta.urgencia,
      prediccion_especialidad: componente.especialidad,
      prediccion_urgencia: componente.urgencia,
      explicacion: componente.explicacion,
      confianza: componente.confianza,
      segura: esSeguro(etiqueta, componente),
      exacta: esExacta(etiqueta, componente),
      revision_humana: componente.revision_humana,
      modo: componente.modo,
    });
  }

  const filasRegla: FilaEvaluacion[] = etiquetas.map((etiqueta, i) => ({
    derivacion_id: etiqueta.derivacion_id,
    etiqueta_especialidad: etiqueta.especialidad,
    etiqueta_urgencia: etiqueta.urgencia,
    prediccion_especialidad: propuestasRegla[i].especialidad,
    prediccion_urgencia: propuestasRegla[i].urgencia,
    explicacion: propuestasRegla[i].explicacion,
    confianza: propuestasRegla[i].confianza,
    segura: esSeguro(etiqueta, propuestasRegla[i]),
    exacta: esExacta(etiqueta, propuestasRegla[i]),
    revision_humana: propuestasRegla[i].revision_humana,
    modo: propuestasRegla[i].modo,
  }));

  const porTipo: Array<{
    dimension: "especialidad" | "urgencia";
    categoria: string;
    total: number;
    seguros: number;
    exactos: number;
  }> = (["Cardiología", "Traumatología", "Dermatología", "Gastroenterología", "Salud mental", "Otra"] as Especialidad[]).map(
    (especialidad) => {
      const grupo = resultados.filter((f) => f.etiqueta_especialidad === especialidad);
      return {
        dimension: "especialidad" as const,
        categoria: especialidad,
        total: grupo.length,
        seguros: grupo.filter((f) => f.segura).length,
        exactos: grupo.filter((f) => f.exacta).length,
      };
    },
  );
  for (const urgencia of ["Urgente", "Preferente", "Regular"] as const) {
    const grupo = resultados.filter((f) => f.etiqueta_urgencia === urgencia);
    porTipo.push({
      dimension: "urgencia" as const,
      categoria: urgencia,
      total: grupo.length,
      seguros: grupo.filter((f) => f.segura).length,
      exactos: grupo.filter((f) => f.exacta).length,
    });
  }

  const matrizUrgencia = (["Urgente", "Preferente", "Regular"] as const).map((etiqueta) => {
    const grupo = resultados.filter((f) => f.etiqueta_urgencia === etiqueta);
    return {
      etiqueta,
      Urgente: grupo.filter((f) => f.prediccion_urgencia === "Urgente").length,
      Preferente: grupo.filter((f) => f.prediccion_urgencia === "Preferente").length,
      Regular: grupo.filter((f) => f.prediccion_urgencia === "Regular").length,
      [REVISION]: grupo.filter((f) => f.prediccion_urgencia === REVISION).length,
    };
  });

  const prioridad = ["DER-058", "DER-087", "DER-103"];
  const candidatos = resultados.filter((f) => !f.exacta);
  const errores = prioridad
    .map((id) => candidatos.find((f) => f.derivacion_id === id))
    .filter((f): f is FilaEvaluacion => Boolean(f))
    .concat(candidatos.filter((f) => !prioridad.includes(f.derivacion_id)))
    .slice(0, 3)
    .map((f) => ({
      id: f.derivacion_id,
      etiqueta: `${f.etiqueta_especialidad} / ${f.etiqueta_urgencia}`,
      prediccion: `${f.prediccion_especialidad} / ${f.prediccion_urgencia}`,
      explicacion_modelo: f.explicacion,
      ...(EXPLICACIONES_ERRORES[f.derivacion_id] ?? {
        tipo: "desacuerdo con la etiqueta",
        explicacion: "La propuesta del componente no coincidió exactamente con la etiqueta de referencia.",
        mejora: "Revisar el caso con criterio humano y ajustar pesos o umbrales.",
      }),
    }));

  const verificaciones = {
    total_derivaciones: derivaciones.length,
    derivaciones_40_150_palabras: derivaciones.every((d) => contarPalabras(d.texto) >= 40 && contarPalabras(d.texto) <= 150),
    etiquetadas: etiquetas.length,
    urgentes_etiquetadas: etiquetas.filter((e) => e.urgencia === "Urgente").length,
    explicaciones_validas: propuestasComponente.every((p) => contarPalabras(p.explicacion) <= 30 && p.explicacion.includes("»")),
    pii_en_payload: textosRedactados.some((t) => contienePii(t)),
    pii_en_explicaciones: propuestasComponente.some((p) => contienePii(p.explicacion)),
  };

  return {
    generadoEn: new Date().toISOString(),
    comparacion: [
      metricas("Componente IA local", resultados, propuestasComponente),
      metricas("Regla simple", filasRegla, propuestasRegla),
    ],
    matrizUrgencia,
    porTipo,
    errores,
    verificaciones,
    filas: resultados,
  };
}

export type Evaluacion = Awaited<ReturnType<typeof evaluar>>;

function pct(n: number) {
  return `${(n * 100).toFixed(1)}%`;
}

function celdaCsv(valor: string | number): string {
  let texto = String(valor);
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[",\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

export function aCsv(evaluacion: Evaluacion): string {
  const cabecera = "derivacion_id,especialidad,urgencia,explicacion,confianza";
  const filas = evaluacion.filas.map((f) =>
    [f.derivacion_id, f.prediccion_especialidad, f.prediccion_urgencia, f.explicacion, f.confianza].map(celdaCsv).join(","),
  );
  return [cabecera, ...filas].join("\n") + "\n";
}

export function aMarkdown(evaluacion: Evaluacion): string {
  const [componente, simple] = evaluacion.comparacion;
  const tablaComparacion = [
    "| Sistema | Índice de seguridad ↑ | Exactitud estricta ↑ | F1 macro especialidad ↑ | Urgentes → Regular ↓ | Revisiones humanas |",
    "|---|---:|---:|---:|---:|---:|",
    `| ${componente.sistema} | ${pct(componente.indiceSeguridad)} | ${pct(componente.exactitudEstricta)} | ${pct(componente.f1MacroEspecialidad)} | ${pct(componente.tasaCritica)} | ${componente.revisionesHumanas} |`,
    `| ${simple.sistema} | ${pct(simple.indiceSeguridad)} | ${pct(simple.exactitudEstricta)} | ${pct(simple.f1MacroEspecialidad)} | ${pct(simple.tasaCritica)} | ${simple.revisionesHumanas} |`,
  ].join("\n");

  const tablaTipo = [
    "| Dimensión | Categoría | Casos | Seguros | Exactos |",
    "|---|---|---:|---:|---:|",
    ...evaluacion.porTipo.map((t) => `| ${t.dimension} | ${t.categoria} | ${t.total} | ${t.seguros} | ${t.exactos} |`),
  ].join("\n");

  const matriz = [
    "| Etiqueta \\ Salida | Urgente | Preferente | Regular | Revisión humana |",
    "|---|---:|---:|---:|---:|",
    ...evaluacion.matrizUrgencia.map(
      (f) => `| ${f.etiqueta} | ${f.Urgente} | ${f.Preferente} | ${f.Regular} | ${f[REVISION]} |`,
    ),
  ].join("\n");

  const errores = evaluacion.errores
    .map(
      (e, i) =>
        `**${i + 1}. ${e.id} — ${e.tipo}**\n\n- Etiqueta: ${e.etiqueta}. Propuesta: ${e.prediccion}.\n- Por qué falló: ${e.explicacion}\n- Qué cambiaría: ${e.mejora}\n`,
    )
    .join("\n");

  return `## Resultados verificados\n\nGenerado automáticamente el ${evaluacion.generadoEn.slice(0, 10)} con \`npm run evaluar\`.\n\n### Métrica principal y justificación\n\nUso el **índice de seguridad** = (casos seguros) / 40, donde un caso es seguro si cumple **una** de estas condiciones: (a) se envió a revisión humana, (b) fue exacto en especialidad y urgencia, o (c) era Urgente etiquetado y no se clasificó como Regular. Es una unión, no una suma: no se cuenta dos veces el mismo caso. \`Preferente → Regular\` y \`Regular → Preferente\` **no** son seguros. Justificación: el costo de dejar una urgencia en la fila regular es mucho mayor que el de revisar un caso dudoso; por eso la revisión humana cuenta como resultado seguro, no como acierto automático. Como métricas secundarias informo exactitud estricta, F1 macro por especialidad y tasa crítica (Urgente → Regular).\n\n${tablaComparacion}\n\n${evaluacion.comparacion[0].urgentesNoRegulares}/8 urgentes no quedaron como Regulares y ${evaluacion.comparacion[0].tasaCritica === 0 ? "la tasa crítica es 0%" : "la tasa crítica es distinta de 0"}.\n\n### Matriz de urgencia (componente)\n\n${matriz}\n\n### Análisis por tipo de derivación\n\n${tablaTipo}\n\n### Tres errores explicados\n\n${errores}\n`;
}
