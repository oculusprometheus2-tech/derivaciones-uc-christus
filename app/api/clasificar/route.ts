import { NextResponse, type NextRequest } from "next/server";
import { clasificar } from "@/lib/clasificador";
import { configuracionIA, crearProveedorDesdeEntorno } from "@/lib/proveedor-externo";
import { idSeguro, leerJson, limitarPeticiones, sinCache, textoSeguro } from "@/lib/api-seguridad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const limite = limitarPeticiones(request, 30);
  if (limite) return limite;

  try {
    const cuerpo = await leerJson(request);
    const texto = textoSeguro(cuerpo.texto);
    const id = idSeguro(cuerpo.derivacion_id);
    const usarExterno = cuerpo.usar_ia_externa === true;
    const proveedor = usarExterno ? crearProveedorDesdeEntorno() : undefined;
    const resultado = await clasificar(texto, { derivacion_id: id, proveedor: proveedor ?? undefined, timeoutMs: 4000 });
    return NextResponse.json(
      {
        ...resultado,
        costo_usd: usarExterno && proveedor ? configuracionIA().costoUsdPorDerivacion : 0,
      },
      { headers: sinCache() },
    );
  } catch (error) {
    const mensaje = error instanceof Error ? error.message : "Error inesperado";
    const estado = /grande|inválid/i.test(mensaje) ? 400 : 500;
    return NextResponse.json(
      {
        error: estado === 400 ? mensaje : "No se pudo procesar la solicitud.",
        ...(process.env.API_DEBUG === "1" ? { detalle: mensaje } : {}),
      },
      { status: estado, headers: sinCache() },
    );
  }
}
