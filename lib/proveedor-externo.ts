import { construirPayloadSeguro, type ProveedorIA } from "./clasificador";

/**
 * Adaptador opcional para un proveedor compatible con el formato Responses/Chat de OpenAI.
 * Está DESACTIVADO por defecto: sin AI_PROVIDER=openai-compatible no se hace ninguna llamada de red.
 * Si se activa, el texto enviado ya está redactado y se vuelve a verificar antes del fetch.
 */
export function crearProveedorDesdeEntorno(): ProveedorIA | null {
  if (process.env.AI_PROVIDER !== "openai-compatible") return null;
  const url = process.env.AI_BASE_URL;
  const clave = process.env.AI_API_KEY;
  if (!url || !clave) return null;

  return {
    nombre: process.env.AI_MODEL ?? "modelo-compatible",
    async clasificar(textoRedactado, señal) {
      const seguro = construirPayloadSeguro(textoRedactado);
      const cuerpo = {
        model: process.env.AI_MODEL ?? "gpt-4o-mini",
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Clasificador de derivaciones. Devuelve solo JSON con especialidad, urgencia, explicacion y confianza. " +
              "Especialidad permitida: Cardiología, Traumatología, Dermatología, Gastroenterología, Salud mental, Otra. " +
              "Urgencia permitida: Urgente, Preferente, Regular, Revisión humana. " +
              "Explicación máxima 30 palabras que cite un dato del texto. Nunca inventes datos personales.",
          },
          { role: "user", content: seguro },
        ],
      };
      const respuesta = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${clave}`,
        },
        body: JSON.stringify(cuerpo),
        signal: señal,
        cache: "no-store",
      });
      if (!respuesta.ok) throw new Error(`proveedor externo respondió ${respuesta.status}`);
      const datos = (await respuesta.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const contenido = datos.choices?.[0]?.message?.content;
      if (!contenido) throw new Error("proveedor externo devolvió una salida vacía");
      return JSON.parse(contenido) as {
        especialidad: string;
        urgencia: string;
        explicacion: string;
        confianza: number;
      };
    },
  };
}

export function configuracionIA() {
  const proveedor = process.env.AI_PROVIDER === "openai-compatible" && process.env.AI_BASE_URL && process.env.AI_API_KEY;
  const costo = Number(process.env.AI_COSTO_USD_POR_DERIVACION ?? 0);
  const costoDeclarado = Number.isFinite(costo) && costo > 0;
  return {
    modo: proveedor ? ("externo-opcional" as const) : ("local-sin-costo" as const),
    proveedor: proveedor ? (process.env.AI_MODEL ?? "modelo-compatible") : "ACD-v2",
    costoUsdPorDerivacion: costoDeclarado ? costo : 0,
    costoDeclarado: proveedor ? costoDeclarado : true,
    advertencia:
      proveedor && !costoDeclarado
        ? "Proveedor externo configurado sin costo declarado: defina AI_COSTO_USD_POR_DERIVACION antes de usarlo."
        : undefined,
    llaveConfigurada: Boolean(process.env.AI_API_KEY),
    salidaHaciaTerceros: Boolean(proveedor),
  };
}
