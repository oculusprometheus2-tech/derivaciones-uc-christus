import { NextResponse, type NextRequest } from "next/server";
import {
  COOKIE_SESION,
  SEGUNDOS_SESION,
  crearToken,
  datosPublicos,
  secretosListos,
  verificarCredenciales,
} from "@/lib/medicos";
import { leerJson, limitarPeticiones, sinCache, textoSeguro } from "@/lib/api-seguridad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const limite = limitarPeticiones(request, 8);
  if (limite) return limite;
  if (!secretosListos()) {
    return NextResponse.json(
      { error: "El registro corporativo requiere SESSION_SECRET en el servidor." },
      { status: 503, headers: sinCache() },
    );
  }
  try {
    const cuerpo = await leerJson(request);
    const usuario = textoSeguro(cuerpo.usuario, 120);
    const contrasena = textoSeguro(cuerpo.contrasena, 200);
    const medico = verificarCredenciales(usuario, contrasena);
    if (!medico) {
      return NextResponse.json({ error: "Credenciales inválidas." }, { status: 401, headers: sinCache() });
    }
    const respuesta = NextResponse.json({ medico: datosPublicos(medico) }, { headers: sinCache() });
    respuesta.cookies.set(COOKIE_SESION, crearToken(medico), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: SEGUNDOS_SESION,
    });
    return respuesta;
  } catch {
    return NextResponse.json({ error: "No se pudo iniciar sesión." }, { status: 400, headers: sinCache() });
  }
}
