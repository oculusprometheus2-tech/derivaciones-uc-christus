import { NextResponse } from "next/server";
import { configuracionIA } from "@/lib/proveedor-externo";
import { sinCache } from "@/lib/api-seguridad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    {
      estado: "ok",
      version: "1.0.0",
      motor: "ACD-v2",
      redaccion_pii: true,
      decision_automatica: false,
      ia: configuracionIA(),
    },
    { headers: sinCache() },
  );
}
