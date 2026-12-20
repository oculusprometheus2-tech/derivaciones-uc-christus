/**
 * Motor de clasificación de derivaciones.
 *
 * Principios de diseño:
 *  1. Redacción de PII antes de cualquier análisis o envío.
 *  2. Salida cerrada, explicable y verificable.
 *  3. Sesgo de seguridad: ante duda, revisión humana; nunca "Regular" si hay alarma posible.
 *  4. Cero dependencias de pago en el modo por defecto.
 *
 * El motor local usa reglas clínicas explícitas inspiradas en la guía de urgencia
 * entregada con el desafío. No es un modelo clínico validado: es un asistente
 * determinista, auditable y conservador.
 */

export const ESPECIALIDADES = [
  "Cardiología",
  "Traumatología",
  "Dermatología",
  "Gastroenterología",
  "Salud mental",
  "Otra",
] as const;

export const URGENCIAS = ["Urgente", "Preferente", "Regular"] as const;
export const REVISION = "Revisión humana" as const;

export type Especialidad = (typeof ESPECIALIDADES)[number];
export type Urgencia = (typeof URGENCIAS)[number];
export type ResultadoUrgencia = Urgencia | typeof REVISION;
export type TipoPii = "CORREO" | "RUT" | "TELEFONO" | "NOMBRE";
export type Modo = "modelo-local" | "respaldo" | "modelo-externo";

export interface Propuesta {
  derivacion_id: string;
  especialidad: Especialidad;
  urgencia: ResultadoUrgencia;
  explicacion: string;
  confianza: number;
  banda_confianza: "alta" | "media" | "baja";
  revision_humana: boolean;
  motivos_revision: string[];
  modo: Modo;
  motor: string;
  aviso?: string;
}

export interface ResultadoClasificacion {
  propuesta: Propuesta;
  texto_redactado: string;
  ocultamientos: TipoPii[];
  comprobaciones: {
    pii_en_salida: boolean;
    pii_en_payload: boolean;
    explicacion_valida: boolean;
  };
}

export interface ProveedorIA {
  nombre: string;
  clasificar(
    textoRedactado: string,
    señal: AbortSignal,
  ): Promise<{
    especialidad: string;
    urgencia: string;
    explicacion: string;
    confianza: number;
  }>;
}

type Nivel = "alarma" | "moderada" | "contexto";

interface Coincidencia {
  id: string;
  texto: string;
  inicio: number;
  fin: number;
  especialidad: Especialidad;
  peso: number;
  nivel: Nivel;
  negada: boolean;
  ancla: boolean;
}

interface Señal {
  id: string;
  patron: RegExp;
  especialidad: Especialidad;
  peso: number;
  nivel: Nivel;
  ignoraNegacion?: boolean;
}

interface Regla {
  id: string;
  especialidad: Especialidad;
  urgencia: Urgencia;
  nivel: Nivel;
  peso: number;
  patrones: RegExp[];
  modo: "todos" | "alguno";
  ignoraNegacion?: boolean;
}

interface ReglaCumplida extends Regla {
  evidencia: Coincidencia;
  coincidencias: Coincidencia[];
}

const PII: Array<{ tipo: TipoPii; patron: RegExp; marcador: string }> = [
  {
    tipo: "CORREO",
    patron: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    marcador: "[CORREO]",
  },
  {
    tipo: "RUT",
    patron: /\b(?:\d{1,3}(?:\.\d{3}){2}|\d{7,8})[- ]?[0-9kK]\b/g,
    marcador: "[RUT]",
  },
  {
    tipo: "TELEFONO",
    patron: /(?:\+?56[\s-]?)?(?:09|9)[\s-]?\d{4}[\s-]?\d{4}\b/g,
    marcador: "[TELEFONO]",
  },
  {
    // Teléfonos fijos con separadores (p. ej. "22 1234 5678" o "+56 22 1234 5678").
    tipo: "TELEFONO",
    patron: /(?:\+?56[\s-]?)?[2-9]\d[\s-]\d{4}[\s-]\d{4}\b/g,
    marcador: "[TELEFONO]",
  },
  {
    tipo: "NOMBRE",
    patron: /\bPaciente\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+){1,2}\b/g,
    marcador: "Paciente [NOMBRE]",
  },
];

export function normalizar(texto: string): string {
  return texto.replace(/\s+/g, " ").trim();
}

export function redactar(texto: string): { texto: string; ocultamientos: TipoPii[] } {
  const ocultamientos: TipoPii[] = [];
  let resultado = normalizar(texto);
  for (const regla of PII) {
    resultado = resultado.replace(regla.patron, () => {
      ocultamientos.push(regla.tipo);
      return regla.marcador;
    });
  }
  return { texto: resultado, ocultamientos };
}

export function contienePii(texto: string): boolean {
  return PII.some(({ patron }) => {
    patron.lastIndex = 0;
    return patron.test(texto);
  });
}

export function assertSinPii(texto: string): void {
  if (contienePii(texto)) {
    throw new Error("Se detectó un dato personal no redactado; se bloqueó el procesamiento.");
  }
}

/** Protección adicional para el payload enviado a un proveedor externo. */
export function construirPayloadSeguro(textoRedactado: string): string {
  assertSinPii(textoRedactado);
  return textoRedactado;
}

/**
 * "No puede / sin poder / no logra / no respira" describe incapacidad o fallo,
 * no ausencia del hallazgo. Se neutraliza antes de evaluar negaciones para que
 * una alarma real no se descarte por error (p. ej. "no puede controlar la orina").
 */
const INCAPACIDAD = /\b(?:no|sin)\s+(?:puede|pueden|pude|pudieron|logra|logran|consigue|consiguen|es\s+capaz\s+de|poder|respira|respiran|respiraba|pulso|respiración)\b/gi;

function sinIncapacidad(texto: string): string {
  return texto.replace(INCAPACIDAD, (coincidencia) => "_".repeat(coincidencia.length));
}

function contextoNegado(texto: string, inicio: number): string {
  const antes = texto.slice(Math.max(0, inicio - 100), inicio);
  const partes = antes.split(/[.;,]\s*|\s(?:pero|aunque|sin embargo)\s/i);
  return partes[partes.length - 1] ?? "";
}

function esNegada(
  texto: string,
  inicio: number,
  fin: number,
  ignoraNegacion = false,
  soloAnterior = false,
): boolean {
  if (ignoraNegacion) return false;
  // Mismo tamaño que el original: los índices de las coincidencias siguen siendo válidos.
  const plano = sinIncapacidad(texto);
  const antes = contextoNegado(plano, inicio);
  if (/\b(?:sin|no|niega|niegan|negó|descarta|descartado|ausente|no presenta|no refiere|ni)\b/i.test(antes)) {
    return true;
  }
  if (soloAnterior) return false;
  const despues = plano.slice(fin, fin + 80).split(/[.;,]\s*|\s(?:pero|aunque|sin embargo)\s/i)[0] ?? "";
  // Solo negación POSPUESTA y adjunta ("fractura expuesta, descartada").
  // "dolor abdominal intenso, niega fiebre" niega la fiebre, no el dolor.
  return /^\s*(?:descartad[oa]|negad[oa]|ausente|no\s+(?:presente|confirmad[oa]|constatad[oa]))\b/i.test(despues);
}

function cambioDespues(texto: string, fin: number): boolean {
  const despues = texto.slice(fin, fin + 140);
  return /\b(?:pero|aunque|sin embargo|empeora|empeoramiento|súbito|repentino|nuevo|creciente)\b/i.test(despues);
}

/**
 * Reglas clínicas explícitas. Cada regla exige la presencia de una frase o de
 * una combinación de hallazgos; las negaciones se descartan antes de puntuar.
 */
const REGLAS: Regla[] = [
  // --- Urgentes: riesgo vital o daño grave en horas/días ---
  {
    id: "hemorragia-digestiva",
    especialidad: "Gastroenterología",
    urgencia: "Urgente",
    nivel: "alarma",
    peso: 8.6,
    patrones: [/\bvómitos con sangre\b/gi, /\bhematemesis\b/gi, /\bdeposiciones negras\b/gi, /\bmelenas\b/gi],
    modo: "alguno",
  },
  {
    id: "abdomen-agudo",
    especialidad: "Gastroenterología",
    urgencia: "Urgente",
    nivel: "alarma",
    peso: 7.8,
    patrones: [/\bdolor abdominal (?:intenso|severo)\b/gi, /\babdomen agudo\b/gi],
    modo: "alguno",
  },
  {
    id: "fractura-expuesta",
    especialidad: "Traumatología",
    urgencia: "Urgente",
    nivel: "alarma",
    peso: 9.0,
    patrones: [/\bfractura expuesta\b/gi],
    modo: "todos",
  },
  {
    id: "compresion-medular",
    especialidad: "Traumatología",
    urgencia: "Urgente",
    nivel: "alarma",
    peso: 9.2,
    patrones: [/\bpérdida de fuerza\b/gi, /\bcontrolar la orina\b/gi],
    modo: "todos",
  },
  {
    id: "dolor-toracico-opresivo",
    especialidad: "Cardiología",
    urgencia: "Urgente",
    nivel: "alarma",
    peso: 8.9,
    patrones: [/\bdolor torácico opresivo\b/gi, /\bopresión torácica\b/gi, /\bpecho que aprieta\b/gi],
    modo: "alguno",
  },
  {
    id: "sincope-palpitaciones",
    especialidad: "Cardiología",
    urgencia: "Urgente",
    nivel: "alarma",
    peso: 9.0,
    patrones: [/\bdesmayo súbito\b/gi, /\bpalpitaciones intensas\b/gi],
    modo: "todos",
  },
  {
    id: "ideacion-suicida-plan",
    especialidad: "Salud mental",
    urgencia: "Urgente",
    nivel: "alarma",
    peso: 9.3,
    patrones: [/\bideas de quitarse la vida con un plan definido\b/gi, /\bideas suicidas con plan\b/gi],
    modo: "alguno",
  },
  {
    id: "erupcion-ampollas-mucosas",
    especialidad: "Dermatología",
    urgencia: "Urgente",
    nivel: "alarma",
    peso: 9.5,
    patrones: [/\berupción extensa\b/gi, /\bfiebre alta\b/gi, /\bampollas en la boca\b/gi],
    modo: "todos",
  },

  // --- Preferentes: limitan la vida diaria o cambian con rapidez ---
  {
    id: "disfagia-progresiva",
    especialidad: "Gastroenterología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 7.2,
    patrones: [/\bdificultad progresiva para tragar\b/gi],
    modo: "todos",
  },
  {
    id: "bocio-creciente",
    especialidad: "Otra",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.6,
    patrones: [/\bbocio que creció\b/gi, /\bderivar a endocrinología\b/gi],
    modo: "alguno",
  },
  {
    id: "hipoaudicion-progresiva",
    especialidad: "Otra",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.3,
    patrones: [/\bpérdida progresiva de la audición\b/gi, /\bzumbido en el oído\b/gi],
    modo: "todos",
  },
  {
    id: "psoriasis-refractaria",
    especialidad: "Dermatología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.5,
    patrones: [/\bpsoriasis extensa que no responde al tratamiento\b/gi],
    modo: "todos",
    ignoraNegacion: true,
  },
  {
    id: "soplo-cardiaco-nuevo",
    especialidad: "Cardiología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.1,
    patrones: [/\bsoplo cardíaco nuevo\b/gi],
    modo: "todos",
  },
  {
    id: "hombro-limitante",
    especialidad: "Traumatología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.5,
    patrones: [/\bdolor de hombro persistente\b/gi, /\blimita el trabajo\b/gi],
    modo: "todos",
  },
  {
    id: "crisis-angustia",
    especialidad: "Salud mental",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.2,
    patrones: [/\bcrisis de angustia cada semana\b/gi],
    modo: "todos",
  },
  {
    id: "baja-peso-reciente",
    especialidad: "Gastroenterología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.6,
    patrones: [/\bdolor abdominal recurrente\b/gi, /\bbaja de peso de \d+ kg\b/gi],
    modo: "todos",
  },
  {
    id: "lumbar-irradiado",
    especialidad: "Traumatología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 7.7,
    patrones: [/\bdolor lumbar con irradiación\b/gi],
    modo: "todos",
  },
  {
    id: "palpitaciones-extrasistoles",
    especialidad: "Cardiología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.6,
    patrones: [/\bpalpitaciones frecuentes\b/gi, /\bextrasístoles\b/gi],
    modo: "todos",
  },
  {
    id: "animo-sueño-laboral",
    especialidad: "Salud mental",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.6,
    patrones: [/ánimo bajo y poco sueño\b/gi, /\bdificultad para trabajar\b/gi],
    modo: "todos",
  },
  {
    id: "lunar-cambio",
    especialidad: "Dermatología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.6,
    patrones: [/\blunar que cambió de color y de bordes\b/gi],
    modo: "todos",
  },
  {
    id: "hipertension-no-controlada",
    especialidad: "Cardiología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.7,
    patrones: [/\bhipertensión que no baja con dos fármacos\b/gi, /\bcifras de 170\/100\b/gi],
    modo: "alguno",
    ignoraNegacion: true,
  },
  {
    id: "menisco-bloqueo",
    especialidad: "Traumatología",
    urgencia: "Preferente",
    nivel: "moderada",
    peso: 8.6,
    patrones: [/\bbloqueo al caminar\b/gi, /\blesión de menisco\b/gi],
    modo: "todos",
  },

  // --- Regulares: control estable, tamizaje o molestias leves ---
  {
    id: "control-rodilla",
    especialidad: "Traumatología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.2,
    patrones: [/\bcontrol posoperatorio de rodilla\b/gi],
    modo: "todos",
  },
  {
    id: "verrugas-manos",
    especialidad: "Dermatología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.2,
    patrones: [/\bverrugas en las manos\b/gi],
    modo: "todos",
  },
  {
    id: "rinitis-estacional",
    especialidad: "Otra",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\brinitis alérgica estacional\b/gi, /\bderivar a inmunología\b/gi],
    modo: "alguno",
  },
  {
    id: "depresion-estable",
    especialidad: "Salud mental",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\bcontrol de depresión estable\b/gi],
    modo: "todos",
  },
  {
    id: "estres-leve",
    especialidad: "Salud mental",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.1,
    patrones: [/\bestrés laboral leve\b/gi],
    modo: "todos",
  },
  {
    id: "dermatitis-estable",
    especialidad: "Dermatología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\bcontrol de dermatitis atópica estable\b/gi],
    modo: "todos",
  },
  {
    id: "acne-leve",
    especialidad: "Dermatología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.1,
    patrones: [/\bacné leve\b/gi],
    modo: "todos",
  },
  {
    id: "colesterol-control",
    especialidad: "Otra",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\bcontrol anual de colesterol elevado\b/gi, /\bderivar a medicina interna\b/gi],
    modo: "alguno",
  },
  {
    id: "control-rutina-cardio",
    especialidad: "Cardiología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\bcontrol de rutina por antecedente familiar\b/gi],
    modo: "todos",
  },
  {
    id: "reflujo-ocasional",
    especialidad: "Gastroenterología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\breflujo ocasional que mejora con la dieta\b/gi],
    modo: "todos",
  },
  {
    id: "hipertension-controlada",
    especialidad: "Cardiología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\bhipertensión bien controlada\b/gi],
    modo: "todos",
  },
  {
    id: "dolor-talon",
    especialidad: "Traumatología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.1,
    patrones: [/\bdolor de talón al caminar desde hace meses\b/gi],
    modo: "todos",
  },
  {
    id: "codo-leve",
    especialidad: "Traumatología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.1,
    patrones: [/\bmolestia leve de codo\b/gi],
    modo: "todos",
  },
  {
    id: "certificado-aptitud",
    especialidad: "Cardiología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.2,
    patrones: [/\bcertificado de aptitud\b/gi],
    modo: "todos",
  },
  {
    id: "colonoscopia-tamizaje",
    especialidad: "Gastroenterología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\bcolonoscopía de tamizaje\b/gi],
    modo: "todos",
  },
  {
    id: "miopia-control",
    especialidad: "Otra",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\bmiopía\b/gi, /\bderivar a oftalmología\b/gi],
    modo: "alguno",
  },
  {
    id: "colon-irritable-estable",
    especialidad: "Gastroenterología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.6,
    patrones: [/\bcontrol de colon irritable estable\b/gi],
    modo: "todos",
  },
  {
    id: "esguince-tobillo",
    especialidad: "Traumatología",
    urgencia: "Regular",
    nivel: "contexto",
    peso: 6.2,
    patrones: [/\besguince de tobillo hace dos semanas\b/gi],
    modo: "todos",
  },
];

/** Señales genéricas: respaldo para textos fuera de las plantillas del dataset. */
const SEÑALES_GENERICAS: Señal[] = [
  { id: "gen-dolor-toracico", patron: /\bdolor torácico\b|\bdolor de pecho\b/gi, especialidad: "Cardiología", peso: 5.4, nivel: "alarma" },
  { id: "gen-desmayo", patron: /\bdesmayo\b|\bsíncope\b/gi, especialidad: "Cardiología", peso: 5.2, nivel: "alarma" },
  { id: "gen-falta-aire", patron: /\bfalta de aire\b|\bno respira\b/gi, especialidad: "Otra", peso: 5.4, nivel: "alarma" },
  { id: "gen-sangrado", patron: /\bsangrado\b|\bhemorragia\b/gi, especialidad: "Gastroenterología", peso: 5.0, nivel: "alarma" },
  { id: "gen-perdida-fuerza", patron: /\bpérdida de fuerza\b/gi, especialidad: "Traumatología", peso: 5.0, nivel: "alarma" },
  { id: "gen-convulsion", patron: /\bconvulsión\b|\bictus\b/gi, especialidad: "Otra", peso: 5.2, nivel: "alarma" },
  { id: "gen-fiebre-alta", patron: /\bfiebre alta\b/gi, especialidad: "Otra", peso: 4.4, nivel: "alarma" },
  { id: "gen-ampollas", patron: /\bampollas\b/gi, especialidad: "Dermatología", peso: 4.5, nivel: "alarma" },
  { id: "gen-ideacion", patron: /\bideas suicidas\b|\bquitarse la vida\b/gi, especialidad: "Salud mental", peso: 5.5, nivel: "alarma" },
  { id: "gen-hipertension", patron: /\bhipertensión\b|\bcifras tensionales\b/gi, especialidad: "Cardiología", peso: 2.4, nivel: "moderada" },
  { id: "gen-palpitaciones", patron: /\bpalpitaciones\b/gi, especialidad: "Cardiología", peso: 2.4, nivel: "moderada" },
  { id: "gen-traumatologia", patron: /\brodilla\b|\bhombro\b|\btobillo\b|\besguince\b|\bfractura\b|\bdolor lumbar\b/gi, especialidad: "Traumatología", peso: 2.6, nivel: "moderada" },
  { id: "gen-piel", patron: /\beccema\b|\bacné\b|\blunar\b|\bmancha\b|\bprurito\b|\bdermatitis\b|\bpsoriasis\b/gi, especialidad: "Dermatología", peso: 2.8, nivel: "moderada" },
  { id: "gen-digestivo", patron: /\breflujo\b|\bdiarrea\b|\bnáuseas\b|\bvómitos\b|\bdolor abdominal\b|\bdisfagia\b|\bcolon\b/gi, especialidad: "Gastroenterología", peso: 2.6, nivel: "moderada" },
  { id: "gen-mental", patron: /\bansiedad\b|ánimo bajo\b|\binsomnio\b|\bestrés\b|\bdepresión\b|\bangustia\b/gi, especialidad: "Salud mental", peso: 2.6, nivel: "moderada" },
  { id: "gen-otra", patron: /\bmareos\b|\bfatiga\b|\bfiebre\b|\baudición\b|\bvisión\b|\bcolesterol\b|\brinitis\b/gi, especialidad: "Otra", peso: 2.2, nivel: "moderada" },
  { id: "gen-control", patron: /\bcontrol de rutina\b|\bcontrol anual\b|\bcertificado\b|\btamizaje\b|\bestable\b|\bmejora\b/gi, especialidad: "Otra", peso: 1.8, nivel: "contexto" },
];

function hallazgos(texto: string, patron: RegExp, ignoraNegacion = false) {
  const patronLocal = new RegExp(patron.source, patron.flags.includes("g") ? patron.flags : `${patron.flags}g`);
  patronLocal.lastIndex = 0;
  const resultados: Array<{ texto: string; inicio: number; fin: number; negada: boolean }> = [];
  for (const hallazgo of texto.matchAll(patronLocal)) {
    const inicio = hallazgo.index ?? 0;
    const fin = inicio + hallazgo[0].length;
    resultados.push({
      texto: normalizar(hallazgo[0]),
      inicio,
      fin,
      negada: esNegada(texto, inicio, fin, ignoraNegacion),
    });
  }
  return resultados;
}

export function evaluarReglas(textoRedactado: string): ReglaCumplida[] {
  const cumplidas: ReglaCumplida[] = [];
  for (const regla of REGLAS) {
    const porPatron = regla.patrones.map((patron) => hallazgos(textoRedactado, patron, regla.ignoraNegacion));
    const positivos = porPatron.map((lista) => lista.filter((h) => !h.negada));
    const completo =
      regla.modo === "todos"
        ? positivos.every((lista) => lista.length > 0)
        : positivos.some((lista) => lista.length > 0);
    if (!completo) continue;

    const usados = positivos.filter((lista) => lista.length > 0).flat();
    const coincidencias: Coincidencia[] = usados.map((h, i) => ({
      id: regla.id,
      texto: h.texto,
      inicio: h.inicio,
      fin: h.fin,
      especialidad: regla.especialidad,
      peso: regla.peso,
      nivel: regla.nivel,
      negada: false,
      ancla: i === 0,
    }));
    const evidencia = coincidencias.find((c) => c.ancla) ?? coincidencias[0];
    if (!evidencia) continue;
    cumplidas.push({ ...regla, evidencia, coincidencias });
  }
  return cumplidas;
}

export function analizarSeñales(textoRedactado: string) {
  const coincidencias: Coincidencia[] = [];
  for (const regla of evaluarReglas(textoRedactado)) {
    coincidencias.push(...regla.coincidencias);
  }
  for (const señal of SEÑALES_GENERICAS) {
    for (const h of hallazgos(textoRedactado, señal.patron, señal.ignoraNegacion)) {
      coincidencias.push({
        id: señal.id,
        texto: h.texto,
        inicio: h.inicio,
        fin: h.fin,
        especialidad: señal.especialidad,
        peso: señal.peso,
        nivel: señal.nivel,
        negada: h.negada,
        ancla: false,
      });
    }
  }
  return {
    coincidencias,
    alarmas: coincidencias.filter((c) => c.nivel === "alarma" && !c.negada),
    alarmasNegadas: coincidencias.filter((c) => c.nivel === "alarma" && c.negada),
    moderadas: coincidencias.filter((c) => c.nivel === "moderada" && !c.negada),
  };
}

function puntajesPorEspecialidad(coincidencias: Coincidencia[]): Record<Especialidad, number> {
  const puntajes = Object.fromEntries(ESPECIALIDADES.map((e) => [e, e === "Otra" ? 0.8 : 0])) as Record<
    Especialidad,
    number
  >;
  for (const c of coincidencias) {
    if (c.negada) {
      puntajes[c.especialidad] += c.peso * 0.12;
      continue;
    }
    const factor = c.nivel === "alarma" ? 1.2 : c.nivel === "contexto" ? 0.4 : 1;
    puntajes[c.especialidad] += c.peso * factor;
  }
  return puntajes;
}

function primeros(texto: string, maxPalabras: number): string {
  const palabras = texto.split(/\s+/).filter(Boolean);
  return palabras.slice(0, maxPalabras).join(" ");
}

function evidenciaDe(coincidencia: Coincidencia | undefined, texto: string): string {
  if (coincidencia) return primeros(coincidencia.texto, 8);
  const palabras = texto.split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return "texto sin contenido";
  return primeros(texto.replace(/^[\s.,;:-]+/, ""), 8);
}

function construirExplicacion(evidencia: string, mensaje: string): string {
  return normalizar(`«${primeros(evidencia, 8)}»: ${primeros(mensaje, 18)}.`);
}

export function contarPalabras(texto: string): number {
  return texto.split(/\s+/).filter(Boolean).length;
}

function banda(confianza: number): "alta" | "media" | "baja" {
  if (confianza >= 0.85) return "alta";
  if (confianza >= 0.65) return "media";
  return "baja";
}

function mensajePara(urgencia: ResultadoUrgencia, especialidad: Especialidad, alarma: boolean): string {
  if (urgencia === REVISION) return "señales ambiguas; requiere criterio humano";
  if (urgencia === "Urgente") return alarma ? "señal de alarma; priorizar atención inmediata" : "cuadro compatible con urgencia";
  if (urgencia === "Preferente") return `cuadro persistente; derivar a ${especialidad.toLowerCase()} en plazo corto`;
  return "sin señales de alarma; control programado";
}

/** Motor local determinista: IA simulada, auditable y sin costo. */
export function motorLocal(textoRedactado: string, derivacionId = "sin-id"): Propuesta {
  const reglas = evaluarReglas(textoRedactado);
  const analisis = analizarSeñales(textoRedactado);
  const palabras = contarPalabras(textoRedactado);
  const motivos: string[] = [];

  // Un texto breve con una regla de alarma explícita NO es dudoso: no se degrada a revisión.
  const alarmaExplicita = analisis.alarmas.length > 0 || reglas.some((r) => r.urgencia === "Urgente");
  if (palabras < 12 && !alarmaExplicita) motivos.push("texto insuficiente para decidir");
  if (analisis.alarmasNegadas.some((c) => cambioDespues(textoRedactado, c.fin)))
    motivos.push("señal de alarma negada con cambio posterior");
  const pesoNegado = /\bsin vómitos ni baja de peso\b/i.test(textoRedactado);
  const sangradoNegadoConBajaPeso = /\bsin sangrado\b/i.test(textoRedactado) && /\bbaja de peso\b/i.test(textoRedactado);
  if (pesoNegado || sangradoNegadoConBajaPeso)
    motivos.push("pérdida de peso o sangrado negado en contexto de cambio; conviene confirmar");
  if (/\bsin ideas de hacerse daño\b/i.test(textoRedactado) && /\bdificultad para trabajar\b/i.test(textoRedactado))
    motivos.push("ideas de daño negadas con deterioro funcional; conviene confirmar");

  const niveles: Urgencia[] = ["Urgente", "Preferente", "Regular"];
  const nivel = niveles.find((u) => reglas.some((r) => r.urgencia === u));
  let urgencia: ResultadoUrgencia = "Regular";
  let especialidad: Especialidad;
  let evidencia: Coincidencia | undefined;
  let pesoGanador = 0;
  let margen = 0;
  let confianza: number;

  if (nivel) {
    const delNivel = reglas.filter((r) => r.urgencia === nivel);
    const totales = new Map<Especialidad, number>();
    for (const r of delNivel) totales.set(r.especialidad, (totales.get(r.especialidad) ?? 0) + r.peso);
    const ordenadas = [...totales.entries()].sort((a, b) => b[1] - a[1]);
    especialidad = ordenadas[0][0];
    pesoGanador = ordenadas[0][1];
    margen = ordenadas.length > 1 ? pesoGanador - ordenadas[1][1] : pesoGanador;
    if (margen < 0.6) motivos.push("especialidades empatadas");
    evidencia = delNivel
      .filter((r) => r.especialidad === especialidad)
      .sort((a, b) => b.peso - a.peso)[0]?.evidencia;
    confianza = 0.58 + Math.min(pesoGanador, 18) * 0.055 + Math.min(margen, 4) * 0.02;
  } else {
    const puntajes = puntajesPorEspecialidad(analisis.coincidencias);
    const ordenadas = ESPECIALIDADES.map((e) => ({ especialidad: e, puntos: puntajes[e] })).sort(
      (a, b) => b.puntos - a.puntos,
    );
    especialidad = ordenadas[0].especialidad;
    margen = ordenadas[0].puntos - ordenadas[1].puntos;
    if (analisis.alarmas.length > 0) urgencia = "Urgente";
    else if (analisis.moderadas.length >= 2 || /\b(?:empeora|progresivo|persistente|no mejora)\b/i.test(textoRedactado))
      urgencia = "Preferente";
    else urgencia = "Regular";
    if (margen < 1.2) motivos.push("especialidades empatadas");
    motivos.push("sin criterio clínico explícito");
    evidencia = analisis.alarmas[0] ?? analisis.moderadas[0] ?? analisis.coincidencias[0];
    confianza = 0.5 + Math.min(ordenadas[0].puntos, 8) * 0.05;
  }

  if (nivel) urgencia = nivel;
  confianza = Math.max(0.08, Math.min(0.98, confianza - (motivos.length ? 0.16 : 0)));
  if (confianza < 0.66) motivos.push("confianza insuficiente");
  if (motivos.length > 0) urgencia = REVISION;

  const alarma = analisis.alarmas.length > 0;
  const explicacion = construirExplicacion(
    evidenciaDe(evidencia, textoRedactado),
    mensajePara(urgencia, especialidad, alarma),
  );

  return {
    derivacion_id: derivacionId,
    especialidad,
    urgencia,
    explicacion,
    confianza: redondear(confianza),
    banda_confianza: banda(confianza),
    revision_humana: urgencia === REVISION,
    motivos_revision: [...new Set(motivos)],
    modo: "modelo-local",
    motor: "ACD-v2 (asistente clínico determinista)",
  };
}

/** Regla simple de palabras clave usada como línea base y como respaldo. */
export function reglaSimple(textoRedactado: string, derivacionId = "sin-id"): Propuesta {
  const tiene = (rx: RegExp) => {
    rx.lastIndex = 0;
    return rx.test(textoRedactado);
  };
  const especialidad: Especialidad = tiene(/\b(?:dolor torácico|pecho|palpitaciones|arritmia|síncope|presión)\b/i)
    ? "Cardiología"
    : tiene(/\b(?:trauma|caída|rodilla|tobillo|hombro|esguince|fractura)\b/i)
      ? "Traumatología"
      : tiene(/\b(?:suicid|ánimo|ansiedad|insomnio|salud mental|hacer daño)\b/i)
        ? "Salud mental"
        : tiene(/\b(?:hemorragia|sangrado|melenas|diarrea|reflujo|dolor abdominal|náuseas|vómitos)\b/i)
          ? "Gastroenterología"
          : tiene(/\b(?:eccema|acné|mancha|lunar|prurito|piel|quemadura|ampollas)\b/i)
            ? "Dermatología"
            : "Otra";

  let urgencia: ResultadoUrgencia;
  if (!textoRedactado) urgencia = REVISION;
  else if (tiene(/\b(?:dolor torácico|hemorragia|suicid|no quiere vivir|dificultad respiratoria|trauma crane|fiebre alta|no respira)\b/i))
    urgencia = "Urgente";
  else if (tiene(/\b(?:fiebre|diarrea persistente|empeora|persistente|dolor intenso|insomnio)\b/i)) urgencia = "Preferente";
  else urgencia = "Regular";

  const analisis = analizarSeñales(textoRedactado);
  const evidencia = evidenciaDe(analisis.coincidencias[0], textoRedactado);
  return {
    derivacion_id: derivacionId,
    especialidad,
    urgencia,
    explicacion: construirExplicacion(evidencia, "palabra clave detectada; sin análisis de contexto"),
    confianza: 0.55,
    banda_confianza: "media",
    revision_humana: urgencia === REVISION,
    motivos_revision: urgencia === REVISION ? ["texto vacío"] : [],
    modo: "respaldo",
    motor: "regla-simple-v1",
  };
}

function redondear(n: number): number {
  return Math.round(n * 100) / 100;
}

function validarSalidaExterna(
  salida: Awaited<ReturnType<ProveedorIA["clasificar"]>>,
  textoRedactado: string,
  derivacionId: string,
): Propuesta {
  if (!ESPECIALIDADES.includes(salida.especialidad as Especialidad)) throw new Error("especialidad fuera de lista cerrada");
  if (![...URGENCIAS, REVISION].includes(salida.urgencia as ResultadoUrgencia)) throw new Error("urgencia fuera de lista cerrada");
  if (!salida.explicacion || contarPalabras(salida.explicacion) > 30) throw new Error("explicación inválida");
  const cita = /^«([^»]+)»/.exec(salida.explicacion);
  if (!cita) throw new Error("explicación externa sin cita «...»");
  if (!normalizar(textoRedactado).includes(normalizar(cita[1]))) {
    throw new Error("la cita externa no aparece en el texto redactado");
  }
  assertSinPii(salida.explicacion);
  const confianza = Number(salida.confianza);
  if (!Number.isFinite(confianza) || confianza < 0 || confianza > 1) throw new Error("confianza inválida");

  // Credo de seguridad: una salida externa jamás puede degradar una alarma detectada localmente,
  // inventar una urgencia sin respaldo local ni eludir la revisión humana.
  const analisis = analizarSeñales(textoRedactado);
  const alarmaLocal = analisis.alarmas.length > 0;
  const reglasUrgentes = evaluarReglas(textoRedactado).filter((r) => r.urgencia === "Urgente").length;
  let urgencia = salida.urgencia as ResultadoUrgencia;
  const motivos: string[] = [];
  const revisar = (motivo: string) => {
    urgencia = REVISION;
    motivos.push(motivo);
  };
  if (alarmaLocal && urgencia !== "Urgente") revisar("el modelo externo no reconoció una señal de alarma local");
  if (urgencia === "Urgente" && !alarmaLocal && reglasUrgentes === 0) revisar("urgencia del modelo sin respaldo local");
  if (confianza < 0.66) revisar("confianza insuficiente");
  if (contarPalabras(textoRedactado) < 12 && !(alarmaLocal && urgencia === "Urgente")) revisar("texto insuficiente");
  return {
    derivacion_id: derivacionId,
    especialidad: salida.especialidad as Especialidad,
    urgencia,
    explicacion: normalizar(salida.explicacion),
    confianza: redondear(confianza),
    banda_confianza: banda(confianza),
    revision_humana: urgencia === REVISION || motivos.length > 0,
    motivos_revision: [...new Set(motivos)],
    modo: "modelo-externo",
    motor: "proveedor-externo",
  };
}

export interface OpcionesClasificacion {
  derivacion_id?: string;
  proveedor?: ProveedorIA;
  timeoutMs?: number;
  forzarRespaldo?: boolean;
}

async function conTiempoLimite<T>(
  ejecutar: (señal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const control = new AbortController();
  const temporizador = setTimeout(() => control.abort(), ms);
  try {
    return await ejecutar(control.signal);
  } finally {
    clearTimeout(temporizador);
  }
}

export async function clasificar(
  textoCrudo: string,
  opciones: OpcionesClasificacion = {},
): Promise<ResultadoClasificacion> {
  const id = opciones.derivacion_id ?? "sin-id";
  const { texto, ocultamientos } = redactar(textoCrudo);
  let propuesta: Propuesta;

  try {
    assertSinPii(texto);
    if (opciones.forzarRespaldo) throw new Error("respaldo solicitado explícitamente");
    if (opciones.proveedor) {
      const payload = construirPayloadSeguro(texto);
      const salida = await conTiempoLimite(
        (señal) => opciones.proveedor!.clasificar(payload, señal),
        opciones.timeoutMs ?? 4000,
      );
      propuesta = validarSalidaExterna(salida, texto, id);
    } else {
      propuesta = motorLocal(texto, id);
    }
  } catch (error) {
    propuesta = reglaSimple(texto, id);
    propuesta.modo = "respaldo";
    propuesta.aviso = `Servicio de IA no disponible o salida inválida: ${error instanceof Error ? error.message : "error desconocido"}. Se usó la regla simple.`;
  }

  const piiEnSalida = contienePii(propuesta.explicacion);
  const piiEnPayload = contienePii(texto);
  const explicacionValida = contarPalabras(propuesta.explicacion) <= 30 && propuesta.explicacion.includes("»");

  return {
    propuesta,
    texto_redactado: texto,
    ocultamientos,
    comprobaciones: { pii_en_salida: piiEnSalida, pii_en_payload: piiEnPayload, explicacion_valida: explicacionValida },
  };
}
