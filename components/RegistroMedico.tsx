"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { cifrar, derivarClave, descifrar } from "@/lib/cripto-registro";

type Sesion = { id: string; nombre: string; especialidad: string; rol: string; exp: number };

type DerivacionCorporativa = {
  derivacion_id: string;
  derivadoPor: string;
  derivadoPorCentro: string;
  texto_redactado: string;
  edad_rango: string;
  especialidad: string;
  urgencia: string;
  explicacion: string;
  confianza: number;
  revision_humana: boolean;
};

type Ficha = {
  nombre: string;
  rut: string;
  telefono: string;
  correo: string;
  ficha: string;
  derivadoPor: string;
  nota: string;
  decision: string;
  actualizado: string;
};

type Registros = Record<string, Ficha>;

const FICHA_VACIA: Ficha = {
  nombre: "",
  rut: "",
  telefono: "",
  correo: "",
  ficha: "",
  derivadoPor: "",
  nota: "",
  decision: "Pendiente de decisión humana",
  actualizado: "",
};

function claseUrgencia(urgencia: string): string {
  if (urgencia === "Urgente") return "urgente";
  if (urgencia === "Preferente") return "preferente";
  if (urgencia === "Revisión humana") return "revision";
  return "regular";
}

export function RegistroMedico() {
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [salt, setSalt] = useState<string | null>(null);
  const [clave, setClave] = useState<CryptoKey | null>(null);
  const [usuario, setUsuario] = useState("");
  const [contrasena, setContrasena] = useState("");
  const [derivaciones, setDerivaciones] = useState<DerivacionCorporativa[]>([]);
  const [listaCargada, setListaCargada] = useState(false);
  const [registros, setRegistros] = useState<Registros>({});
  const [seleccionado, setSeleccionado] = useState<string | null>(null);
  const [ficha, setFicha] = useState<Ficha>(FICHA_VACIA);
  const [mensaje, setMensaje] = useState("");
  const [cargando, setCargando] = useState(false);

  const claveLocal = useCallback((id: string) => `uc-fichas-${id}`, []);

  useEffect(() => {
    let activo = true;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((respuesta) => respuesta.json())
      .then((datos: { sesion: Sesion | null; salt?: string }) => {
        if (!activo) return;
        if (datos.sesion) {
          setSesion(datos.sesion);
          setSalt(datos.salt ?? null);
        }
      })
      .catch(() => undefined);
    return () => {
      activo = false;
    };
  }, []);

  const cargarDerivaciones = useCallback(async () => {
    const respuesta = await fetch("/api/derivaciones", { cache: "no-store" });
    if (!respuesta.ok) throw new Error("No se pudieron cargar las derivaciones de su especialidad.");
    const datos = (await respuesta.json()) as { derivaciones: DerivacionCorporativa[] };
    setDerivaciones(datos.derivaciones);
    setListaCargada(true);
  }, []);

  useEffect(() => {
    if (!sesion || !clave) return;
    if (!listaCargada) cargarDerivaciones().catch((error: Error) => setMensaje(error.message));
    const guardado = window.localStorage.getItem(claveLocal(sesion.id));
    if (guardado) {
      descifrar<Registros>(guardado, clave)
        .then(setRegistros)
        .catch(() => setMensaje("No se pudo desbloquear la ficha local; revise la contraseña."));
    }
  }, [sesion, clave, listaCargada, cargarDerivaciones, claveLocal]);

  useEffect(() => {
    if (seleccionado) setFicha(registros[seleccionado] ?? FICHA_VACIA);
  }, [seleccionado, registros]);

  const entrar = async (evento: FormEvent) => {
    evento.preventDefault();
    setCargando(true);
    setMensaje("");
    try {
      const respuesta = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ usuario, contrasena }),
      });
      const datos = (await respuesta.json()) as {
        medico?: { id: string; nombre: string; especialidad: string; rol: string; salt: string };
        error?: string;
      };
      if (!respuesta.ok || !datos.medico) throw new Error(datos.error ?? "No se pudo iniciar sesión.");
      const claveDerivada = await derivarClave(contrasena, datos.medico.salt);
      setSesion({
        id: datos.medico.id,
        nombre: datos.medico.nombre,
        especialidad: datos.medico.especialidad,
        rol: datos.medico.rol,
        exp: Date.now() + 8 * 60 * 60 * 1000,
      });
      setSalt(datos.medico.salt);
      setClave(claveDerivada);
      setContrasena("");
    } catch (error) {
      setMensaje(error instanceof Error ? error.message : "No se pudo iniciar sesión.");
    } finally {
      setCargando(false);
    }
  };

  const desbloquear = async (evento: FormEvent) => {
    evento.preventDefault();
    if (!salt) return;
    setCargando(true);
    setMensaje("");
    try {
      const claveDerivada = await derivarClave(contrasena, salt);
      setClave(claveDerivada);
      setContrasena("");
    } catch {
      setMensaje("No se pudo derivar la clave de cifrado.");
    } finally {
      setCargando(false);
    }
  };

  const salir = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setSesion(null);
    setSalt(null);
    setClave(null);
    setRegistros({});
    setDerivaciones([]);
    setListaCargada(false);
    setSeleccionado(null);
    setFicha(FICHA_VACIA);
    setContrasena("");
  };

  const guardar = async () => {
    if (!sesion || !clave || !seleccionado) return;
    setCargando(true);
    setMensaje("");
    try {
      const actualizados: Registros = {
        ...registros,
        [seleccionado]: { ...ficha, actualizado: new Date().toISOString() },
      };
      const cifrado = await cifrar(actualizados, clave);
      window.localStorage.setItem(claveLocal(sesion.id), cifrado);
      setRegistros(actualizados);
      setMensaje("Ficha guardada cifrada en este navegador. No se envió al servidor.");
    } catch {
      setMensaje("No se pudo guardar la ficha cifrada.");
    } finally {
      setCargando(false);
    }
  };

  const actual = useMemo(
    () => derivaciones.find((d) => d.derivacion_id === seleccionado) ?? null,
    [derivaciones, seleccionado],
  );
  const derivadoPor = actual ? `${actual.derivadoPor} · ${actual.derivadoPorCentro}` : "";

  if (!sesion) {
    return (
      <section className="tarjeta ancha registro" id="registro-medico">
        <div className="tarjeta-cabecera">
          <div>
            <h2>Registro corporativo de médicos</h2>
            <p className="ayuda">Ingreso reservado al equipo clínico. Las fichas con datos personales solo se muestran aquí.</p>
          </div>
          <span className="sello">Acceso corporativo</span>
        </div>
        <form className="registro-acceso" onSubmit={entrar}>
          <label className="ficha-campo">Usuario corporativo
            <input value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="nombre.apellido" autoComplete="username" required />
          </label>
          <label className="ficha-campo">Contraseña
            <input type="password" value={contrasena} onChange={(e) => setContrasena(e.target.value)} autoComplete="current-password" required />
          </label>
          <button className="boton primario" type="submit" disabled={cargando}>{cargando ? "Ingresando…" : "Iniciar sesión"}</button>
        </form>
        {mensaje && <p className="aviso-error" role="alert">{mensaje}</p>}
        <p className="ayuda">Las credenciales de demostración están en el README. El registro se guarda con contraseñas derivadas (scrypt), nunca en claro.</p>
      </section>
    );
  }

  if (!clave) {
    return (
      <section className="tarjeta ancha registro" id="registro-medico">
        <div className="registro-cabecera">
          <div><span className="registro-etiqueta">Médico evaluador</span><strong>{sesion.nombre}</strong><span>{sesion.especialidad}</span></div>
          <button className="boton secundario" onClick={salir}>Cerrar sesión</button>
        </div>
        <h2>Desbloquear fichas locales</h2>
        <p className="ayuda">La sesión está activa, pero la clave de cifrado solo existe en memoria. Vuelva a ingresar su contraseña para leer las fichas de este dispositivo.</p>
        <form className="registro-acceso" onSubmit={desbloquear}>
          <label className="ficha-campo">Contraseña
            <input type="password" value={contrasena} onChange={(e) => setContrasena(e.target.value)} autoComplete="current-password" required />
          </label>
          <button className="boton primario" type="submit" disabled={cargando}>{cargando ? "Desbloqueando…" : "Desbloquear"}</button>
        </form>
        {mensaje && <p className="aviso-error" role="alert">{mensaje}</p>}
      </section>
    );
  }

  return (
    <section className="registro" id="registro-medico">
      <div className="registro-cabecera">
        <div>
          <span className="registro-etiqueta">Médico evaluador</span>
          <strong>{sesion.nombre}</strong>
          <span>{sesion.especialidad} · {sesion.rol}</span>
        </div>
        <div>
          <span className="registro-etiqueta">Derivado por</span>
          <strong>{derivadoPor || "Seleccione una derivación"}</strong>
        </div>
        <button className="boton secundario" onClick={salir}>Cerrar sesión</button>
      </div>

      {mensaje && <p className={mensaje.includes("guardada") ? "confirmacion" : "aviso-respaldo"}>{mensaje}</p>}

      <div className="rejilla">
        <div className="tarjeta registro-lista">
          <div className="tarjeta-cabecera">
            <div>
              <h2>Derivaciones de {sesion.especialidad}</h2>
              <p className="ayuda">{derivaciones.length} solicitudes asignadas a su especialidad. Texto redactado antes de mostrarlo.</p>
            </div>
          </div>
          {derivaciones.length === 0 ? (
            <p className="ayuda">No hay derivaciones pendientes para esta especialidad.</p>
          ) : (
            <div className="lista-derivaciones">
              {derivaciones.map((d) => (
                <button
                  key={d.derivacion_id}
                  type="button"
                  className={seleccionado === d.derivacion_id ? "fila-derivacion seleccionada" : "fila-derivacion"}
                  onClick={() => setSeleccionado(d.derivacion_id)}
                >
                  <span className="fila-id">{d.derivacion_id}</span>
                  <span className={`tag ${claseUrgencia(d.urgencia)}`}>{d.urgencia}</span>
                  <span className="fila-texto">{d.texto_redactado.slice(0, 110)}…</span>
                  <span className="fila-derivador" title={`${d.derivadoPor} · ${d.derivadoPorCentro}`}>{d.derivadoPor}</span>
                  {registros[d.derivacion_id] && <span className="sello">Ficha</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="tarjeta registro-ficha">
          {!actual || !seleccionado ? (
            <div className="vacio">
              <span className="icono">🗂️</span>
              <strong>Seleccione una derivación</strong>
              <p className="ayuda">Aquí puede ingresar nombre, RUT, teléfono, correo y la ficha clínica breve del paciente.</p>
            </div>
          ) : (
            <>
              <div className="tarjeta-cabecera">
                <div>
                  <h2>Ficha · {actual.derivacion_id}</h2>
                  <p className="ayuda">Datos visibles solo en su sesión. Cifrado AES-GCM en este navegador; nunca se envían al servidor.</p>
                </div>
                <span className={`tag ${claseUrgencia(actual.urgencia)}`}>{actual.urgencia}</span>
              </div>

              <div className="propuesta-resumen">
                <span className="registro-etiqueta">Propuesta del asistente</span>
                <strong>{actual.especialidad} · {actual.urgencia}</strong>
                <p>{actual.explicacion}</p>
                {actual.revision_humana && <span className="tag revision">Requiere revisión humana</span>}
              </div>

              <div className="ficha-grid">
                <label className="ficha-campo">Nombre del paciente
                  <input value={ficha.nombre} onChange={(e) => setFicha({ ...ficha, nombre: e.target.value })} placeholder="Nombre y apellidos" />
                </label>
                <label className="ficha-campo">RUT
                  <input value={ficha.rut} onChange={(e) => setFicha({ ...ficha, rut: e.target.value })} placeholder="12.345.678-9" />
                </label>
                <label className="ficha-campo">Teléfono
                  <input value={ficha.telefono} onChange={(e) => setFicha({ ...ficha, telefono: e.target.value })} placeholder="+56 9 1234 5678" />
                </label>
                <label className="ficha-campo">Correo
                  <input value={ficha.correo} onChange={(e) => setFicha({ ...ficha, correo: e.target.value })} placeholder="paciente@example.cl" />
                </label>
              </div>

              <div className="ficha-campo">Derivado por
                <span className="valor-derivador">{actual.derivadoPor} · {actual.derivadoPorCentro}</span>
              </div>

              <label className="ficha-campo">Ficha: descripción breve de síntomas
                <textarea className="nota" value={ficha.ficha} onChange={(e) => setFicha({ ...ficha, ficha: e.target.value })} placeholder="Motivo de consulta y síntomas principales" />
              </label>

              <label className="ficha-campo">Nota de revisión
                <textarea className="nota" value={ficha.nota} onChange={(e) => setFicha({ ...ficha, nota: e.target.value })} placeholder="Observaciones del médico evaluador" />
              </label>

              <label className="ficha-campo">Decisión humana
                <select value={ficha.decision} onChange={(e) => setFicha({ ...ficha, decision: e.target.value })}>
                  <option>Pendiente de decisión humana</option>
                  <option>Aceptar propuesta</option>
                  <option>Modificar destino</option>
                  <option>Enviar a revisión médica</option>
                </select>
              </label>

              <div className="entrada-pie">
                <span>{ficha.actualizado ? `Última actualización: ${new Date(ficha.actualizado).toLocaleString("es-CL")}` : "Sin guardar"}</span>
                <button className="boton primario" onClick={guardar} disabled={cargando}>{cargando ? "Guardando…" : "Guardar ficha cifrada"}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
