import { NextResponse, type NextRequest } from "next/server";

const META = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";
const ESTILOS = "style-src 'self' 'unsafe-inline'";
const IMAGENES = "img-src 'self' data:";
const FUENTES = "font-src 'self' data:";
const CONEXIONES = "connect-src 'self'";
const DEV_EXTRA = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID()).replace(/=+$/g, "");
  const cabeceras = new Headers(request.headers);
  cabeceras.set("x-nonce", nonce);

  const csp = [
    META,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${DEV_EXTRA}`,
    ESTILOS,
    IMAGENES,
    FUENTES,
    CONEXIONES,
    "upgrade-insecure-requests",
  ].join("; ");
  // Next.js lee la política del request para estampar el nonce en sus scripts.
  cabeceras.set("Content-Security-Policy", csp);

  const respuesta = NextResponse.next({ request: { headers: cabeceras } });
  respuesta.headers.set("Content-Security-Policy", csp);
  respuesta.headers.set("X-Content-Type-Options", "nosniff");
  respuesta.headers.set("X-Frame-Options", "DENY");
  respuesta.headers.set("Referrer-Policy", "no-referrer");
  respuesta.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  );
  return respuesta;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
