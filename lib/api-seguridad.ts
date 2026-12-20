import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

type Ventana = { cantidad: number; reinicio: number };
const ventanas = new Map<string, Ventana>();

/** Limitación en memoria por instancia. En producción distribuida, reforzar con WAF o store compartido. */
export function limitarPeticiones(request: NextRequest, max = 30, ms = 60_000): NextResponse | null {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const clave = createHash("sha256").update(ip).digest("hex").slice(0, 24);
  const ahora = Date.now();
  const actual = ventanas.get(clave);
  if (!actual || ahora > actual.reinicio) {
    ventanas.set(clave, { cantidad: 1, reinicio: ahora + ms });
    return null;
  }
  if (actual.cantidad >= max) {
    return NextResponse.json(
      { error: "Demasiadas peticiones. Intente nuevamente en unos segundos." },
      { status: 429, headers: { "Retry-After": String(Math.ceil((actual.reinicio - ahora) / 1000)) } },
    );
  }
  actual.cantidad += 1;
  return null;
}

export async function leerJson(request: NextRequest, maxBytes = 32_000): Promise<Record<string, unknown>> {
  const declarado = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declarado) && declarado > maxBytes) throw new Error("Cuerpo demasiado grande");
  const crudo = await request.text();
  if (Buffer.byteLength(crudo, "utf8") > maxBytes) throw new Error("Cuerpo demasiado grande");
  const datos = JSON.parse(crudo);
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) throw new Error("Cuerpo inválido");
  return datos as Record<string, unknown>;
}

export function idSeguro(valor: unknown): string {
  if (typeof valor !== "string") return "sin-id";
  return valor.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "sin-id";
}

export function textoSeguro(valor: unknown, max = 2000): string {
  if (typeof valor !== "string") return "";
  return valor.replace(/\u0000/g, "").slice(0, max);
}

export function sinCache(headers: HeadersInit = {}): HeadersInit {
  return { "Cache-Control": "no-store, max-age=0", ...headers };
}
