import { NextResponse } from "next/server";
import { evaluar } from "@/lib/evaluacion";
import { sinCache } from "@/lib/api-seguridad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const evaluacion = await evaluar();
    return NextResponse.json(
      {
        generadoEn: evaluacion.generadoEn,
        comparacion: evaluacion.comparacion,
        matrizUrgencia: evaluacion.matrizUrgencia,
        porTipo: evaluacion.porTipo,
        errores: evaluacion.errores,
        verificaciones: evaluacion.verificaciones,
      },
      { headers: sinCache() },
    );
  } catch {
    return NextResponse.json({ error: "No se pudo calcular la evaluación." }, { status: 500, headers: sinCache() });
  }
}
