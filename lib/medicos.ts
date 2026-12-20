import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import registroJson from "../data/medicos.json";

/**
 * Registro corporativo de médicos. Las contraseñas nunca se guardan en claro:
 * data/medicos.json contiene salt + hash scrypt. Se puede reemplazar en
 * despliegue con la variable de entorno MEDICOS_JSON (mismo esquema).
 */
export type Medico = {
  id: string;
  usuario: string;
  nombre: string;
  especialidad: string;
  rol: string;
  salt: string;
  hash: string;
};

export type DatosMedico = Omit<Medico, "hash">;

export type Sesion = {
  id: string;
  nombre: string;
  especialidad: string;
  rol: string;
  exp: number;
};

export const COOKIE_SESION = "uc_sesion";
const DURACION_SESION_MS = 8 * 60 * 60 * 1000;
const SECRETO =
  process.env.SESSION_SECRET ?? "uc-christus-solo-desarrollo-no-usar-en-produccion";

function cargarRegistro(): Medico[] {
  const configurado = process.env.MEDICOS_JSON;
  if (configurado) {
    try {
      const datos = JSON.parse(configurado) as Medico[];
      if (Array.isArray(datos) && datos.length > 0) return datos;
    } catch {
      // Si la configuración es inválida se usa el registro versionado.
    }
  }
  return registroJson as Medico[];
}

const REGISTRO = cargarRegistro();

export function secretosListos(): boolean {
  return Boolean(process.env.SESSION_SECRET) || process.env.NODE_ENV !== "production";
}

export function datosPublicos(medico: Medico): DatosMedico {
  const { hash: _hash, ...publicos } = medico;
  return publicos;
}

/** Sal usada en el navegador para derivar la clave de cifrado de las fichas. */
export function saltDeMedico(id: string): string | null {
  return REGISTRO.find((m) => m.id === id)?.salt ?? null;
}

export function verificarCredenciales(usuario: string, contrasena: string): Medico | null {
  const normalizado = usuario.trim().toLowerCase();
  const medico = REGISTRO.find((m) => m.usuario.toLowerCase() === normalizado);
  if (!medico) {
    // Tiempo constante aproximado: no revelar si el usuario existe.
    scryptSync(contrasena, "uc-christus-usuario-inexistente", 32);
    return null;
  }
  try {
    const [algoritmo, salt, hexadecimal] = medico.hash.split("$");
    if (algoritmo !== "scrypt" || !salt || !hexadecimal) return null;
    const esperado = Buffer.from(hexadecimal, "hex");
    const obtenido = scryptSync(contrasena, salt, esperado.length);
    return esperado.length === obtenido.length && timingSafeEqual(esperado, obtenido) ? medico : null;
  } catch {
    return null;
  }
}

function firmar(cuerpo: string): string {
  return createHmac("sha256", SECRETO).update(cuerpo).digest("base64url");
}

export function crearToken(medico: Medico): string {
  const sesion: Sesion = {
    id: medico.id,
    nombre: medico.nombre,
    especialidad: medico.especialidad,
    rol: medico.rol,
    exp: Date.now() + DURACION_SESION_MS,
  };
  const cuerpo = Buffer.from(JSON.stringify(sesion)).toString("base64url");
  return `${cuerpo}.${firmar(cuerpo)}`;
}

export function leerToken(token?: string | null): Sesion | null {
  if (!token) return null;
  const [cuerpo, firma] = token.split(".");
  if (!cuerpo || !firma) return null;
  const esperada = firmar(cuerpo);
  if (firma.length !== esperada.length || !timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) return null;
  try {
    const sesion = JSON.parse(Buffer.from(cuerpo, "base64url").toString("utf8")) as Sesion;
    if (!sesion.id || typeof sesion.exp !== "number" || sesion.exp <= Date.now()) return null;
    if (!REGISTRO.some((m) => m.id === sesion.id)) return null;
    return sesion;
  } catch {
    return null;
  }
}

export function sesionDeRequest(request: NextRequest): Sesion | null {
  return leerToken(request.cookies.get(COOKIE_SESION)?.value);
}

export const SEGUNDOS_SESION = Math.floor(DURACION_SESION_MS / 1000);
