import { NextResponse, type NextRequest } from "next/server";
import { motorLocal, redactar } from "@/lib/clasificador";
import { sesionDeRequest } from "@/lib/medicos";
import { derivadorDe } from "@/lib/derivadores";
import { limitarPeticiones, sinCache } from "@/lib/api-seguridad";
import derivaciones from "@/data/derivaciones.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Derivacion = { derivacion_id: string; texto: string; edad_rango: string };

/**
 * Entrega SOLO las derivaciones de la especialidad del médico autenticado.
 * El texto enviado ya está redactado: ningún dato personal sale del registro.
 */
export function GET(request: NextRequest) {
  const limite = limitarPeticiones(request, 30);
  if (limite) return limite;
  const sesion = sesionDeRequest(request);
  if (!sesion) {
    return NextResponse.json({ error: "Se requiere inicio de sesión corporativo." }, { status: 401, headers: sinCache() });
  }

  const propias = (derivaciones as Derivacion[]).flatMap((derivacion) => {
    const { texto } = redactar(derivacion.texto);
    const propuesta = motorLocal(texto, derivacion.derivacion_id);
    if (propuesta.especialidad !== sesion.especialidad) return [];
    return [
      {
        derivacion_id: derivacion.derivacion_id,
        derivadoPor: derivadorDe(derivacion.derivacion_id).nombre,
        derivadoPorCentro: derivadorDe(derivacion.derivacion_id).centro,
        texto_redactado: texto,
        edad_rango: derivacion.edad_rango,
        especialidad: propuesta.especialidad,
        urgencia: propuesta.urgencia,
        explicacion: propuesta.explicacion,
        confianza: propuesta.confianza,
        revision_humana: propuesta.revision_humana,
      },
    ];
  });

  return NextResponse.json(
    { medico: { id: sesion.id, nombre: sesion.nombre, especialidad: sesion.especialidad }, derivaciones: propias },
    { headers: sinCache() },
  );
}
