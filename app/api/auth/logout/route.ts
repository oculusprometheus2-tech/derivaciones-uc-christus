import { NextResponse } from "next/server";
import { COOKIE_SESION } from "@/lib/medicos";
import { sinCache } from "@/lib/api-seguridad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST() {
  const respuesta = NextResponse.json({ ok: true }, { headers: sinCache() });
  respuesta.cookies.set(COOKIE_SESION, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
  return respuesta;
}
