import { NextResponse, type NextRequest } from "next/server";
import { saltDeMedico, sesionDeRequest } from "@/lib/medicos";
import { sinCache } from "@/lib/api-seguridad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const sesion = sesionDeRequest(request);
  if (!sesion) return NextResponse.json({ sesion: null }, { headers: sinCache() });
  return NextResponse.json(
    { sesion, salt: saltDeMedico(sesion.id) },
    { headers: sinCache() },
  );
}
