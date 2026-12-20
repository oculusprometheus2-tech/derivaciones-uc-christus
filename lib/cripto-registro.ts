/**
 * Cifrado de las fichas en el navegador. La clave se deriva de la contraseña
 * del médico y nunca sale del dispositivo; las fichas NO se envían al servidor.
 */

function hexABytes(hex: string): Uint8Array {
  const pares = hex.match(/.{2}/g) ?? [];
  return new Uint8Array(pares.map((par) => Number.parseInt(par, 16)));
}

function bytesABase64(bytes: Uint8Array): string {
  let cadena = "";
  for (const byte of bytes) cadena += String.fromCharCode(byte);
  return btoa(cadena);
}

function base64ABytes(valor: string): Uint8Array {
  const cadena = atob(valor);
  return new Uint8Array([...cadena].map((caracter) => caracter.charCodeAt(0)));
}

export async function derivarClave(contrasena: string, saltHex: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(contrasena),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: hexABytes(saltHex).buffer as ArrayBuffer, iterations: 150_000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function cifrar(datos: unknown, clave: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifrado = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    clave,
    new TextEncoder().encode(JSON.stringify(datos)),
  );
  const bytes = new Uint8Array(cifrado);
  return `${bytesABase64(iv)}.${bytesABase64(bytes)}`;
}

export async function descifrar<T>(valor: string, clave: CryptoKey): Promise<T> {
  const [ivTexto, datosTexto] = valor.split(".");
  if (!ivTexto || !datosTexto) throw new Error("Registro local inválido");
  const plano = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ABytes(ivTexto).buffer as ArrayBuffer },
    clave,
    base64ABytes(datosTexto).buffer as ArrayBuffer,
  );
  return JSON.parse(new TextDecoder().decode(plano)) as T;
}
