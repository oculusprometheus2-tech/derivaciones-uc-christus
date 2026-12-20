import derivadoresJson from "@/data/derivadores.json";

/**
 * Directorio corporativo de quienes emiten las derivaciones desde atención primaria.
 * El dataset original solo decía "equipo de atención primaria", sin nombre; este
 * directorio ficticio asigna un profesional de forma estable por ID de derivación.
 * No contiene datos de pacientes y nunca se envía a proveedores externos.
 */
export type Derivador = {
  id: string;
  nombre: string;
  cargo: string;
  centro: string;
};

const DERIVADORES = derivadoresJson as Derivador[];

export function derivadorDe(derivacionId: string): Derivador {
  const numero = Number.parseInt(derivacionId.replace(/\D/g, ""), 10);
  const indice = Number.isFinite(numero) && numero >= 1 ? (numero - 1) % DERIVADORES.length : 0;
  return DERIVADORES[indice] ?? DERIVADORES[0];
}

export function nombreDerivador(derivacionId: string): string {
  return derivadorDe(derivacionId).nombre;
}
