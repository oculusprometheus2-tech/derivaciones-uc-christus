import { NextResponse, type NextRequest } from "next/server";
import { clasificar, type ResultadoClasificacion } from "@/lib/clasificador";
import { crearProveedorDesdeEntorno } from "@/lib/proveedor-externo";
import { idSeguro, leerJson, limitarPeticiones, sinCache, textoSeguro } from "@/lib/api-seguridad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const limite = limitarPeticiones(request, 10);
  if (limite) return limite;

  try {
    const cuerpo = await leerJson(request, 120_000);
    const entradas = Array.isArray(cuerpo.derivaciones) ? cuerpo.derivaciones.slice(0, 50) : [];
    if (entradas.length === 0) throw new Error("Cuerpo inválido");
    const proveedor = cuerpo.usar_ia_externa === true ? crearProveedorDesdeEntorno() : undefined;
    const resultados: ResultadoClasificacion[] = [];
    const errores: Array<{ indice: number; derivacion_id: string; error: string }> = [];
    for (const [indice, entrada] of entradas.entries()) {
      if (!entrada || typeof entrada !== "object") {
        errores.push({ indice, derivacion_id: "sin-id", error: "entrada inválida" });
        continue;
      }
      const item = entrada as Record<string, unknown>;
      const derivacion_id = idSeguro(item.derivacion_id);
      try {
        resultados.push(
          await clasificar(textoSeguro(item.texto), {
            derivacion_id,
            proveedor: proveedor ?? undefined,
            timeoutMs: 4000,
          }),
        );
      } catch (error) {
        // Un ítem inválido no debe descartar el resto del lote.
        errores.push({ indice, derivacion_id, error: error instanceof Error ? error.message : "error inesperado" });
      }
    }
    return NextResponse.json({ procesadas: resultados.length, errores, resultados }, { headers: sinCache() });
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : "Error inesperado";
    return NextResponse.json({ error: mensaje }, { status: 400, headers: sinCache() });
  }
}
