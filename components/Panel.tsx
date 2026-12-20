"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RegistroMedico } from "@/components/RegistroMedico";

type Propuesta = {
  derivacion_id: string;
  especialidad: string;
  urgencia: string;
  explicacion: string;
  confianza: number;
  banda_confianza: "alta" | "media" | "baja";
  revision_humana: boolean;
  motivos_revision: string[];
  modo: string;
  motor: string;
  aviso?: string;
};

type Resultado = {
  propuesta: Propuesta;
  texto_redactado: string;
  ocultamientos: string[];
  comprobaciones: { pii_en_salida: boolean; pii_en_payload: boolean; explicacion_valida: boolean };
  costo_usd: number;
};

type Metricas = {
  generadoEn: string;
  comparacion: Array<{
    sistema: string;
    indiceSeguridad: number;
    exactitudEstricta: number;
    f1MacroEspecialidad: number;
    tasaCritica: number;
    urgentesNoRegulares: number;
    revisionesHumanas: number;
    falsasAlarmas: number;
  }>;
  matrizUrgencia: Array<Record<string, string | number>>;
  porTipo: Array<{ dimension: string; categoria: string; total: number; seguros: number; exactos: number }>;
  errores: Array<{
    id: string;
    etiqueta: string;
    prediccion: string;
    tipo: string;
    explicacion: string;
    mejora: string;
    explicacion_modelo: string;
  }>;
  verificaciones: Record<string, string | number | boolean>;
};

type Salud = {
  estado: string;
  ia: {
    modo: string;
    proveedor: string;
    costoUsdPorDerivacion: number;
    costoDeclarado?: boolean;
    advertencia?: string;
    salidaHaciaTerceros: boolean;
  };
};

type Decision = {
  id: string;
  especialidad: string;
  urgencia: string;
  accion: string;
  nota: string;
  fecha: string;
};

const ESPECIALIDADES = ["Cardiología", "Traumatología", "Dermatología", "Gastroenterología", "Salud mental", "Otra"];
const URGENCIAS = ["Urgente", "Preferente", "Regular"];

const EJEMPLOS = [
  {
    nombre: "Urgente · cardiología",
    id: "DEMO-U01",
    texto:
      "Paciente adulto refiere dolor torácico opresivo de unos veinte minutos, con sudoración fría y palpitaciones. El cuadro comenzó mientras caminaba y no cede con reposo. Se solicita derivación inmediata para evaluación cardiológica. Antecedente de hipertensión controlada.",
  },
  {
    nombre: "Con datos personales",
    id: "DEMO-PII",
    texto:
      "Paciente con eccema en manos de dos semanas, prurito intenso y grietas con secreción. Se solicita evaluación dermatológica preferente. Correo: persona.ejemplo@correo.cl. Teléfono 09 8123 4567. RUT 12.345.678-9.",
  },
  {
    nombre: "Ambiguo · revisión",
    id: "DEMO-AMB",
    texto:
      "Paciente refiere ánimo bajo, insomnio y pérdida de apetito. Niega ideas suicidas, pero refiere un episodio nuevo de llanto. Solicita evaluación de salud mental preferente. Se compromete a contactar si empeora.",
  },
  {
    nombre: "Control regular",
    id: "DEMO-REG",
    texto:
      "Paciente acude a control cardiológico de rutina. Niega dolor torácico, falta de aire y palpitaciones. Registra presión estable y sin cambios. Solicita indicaciones para mantener hábitos saludables. Refiere cumplimiento terapéutico. Sin nuevos síntomas.",
  },
  {
    nombre: "Texto vacío",
    id: "DEMO-VACIO",
    texto: "",
  },
];

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

function claseUrgencia(urgencia: string) {
  if (urgencia === "Urgente") return "urgente";
  if (urgencia === "Preferente") return "preferente";
  if (urgencia === "Revisión humana") return "revision";
  return "regular";
}

function celdaCsv(valor: string | number) {
  let texto = String(valor);
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[",\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

function Escudo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="icono">
      <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Zm0 2.2 6 2.2V11c0 3.9-2.5 7.3-6 8.8-3.5-1.5-6-4.9-6-8.8V6.4l6-2.2Z" />
      <path d="m10.8 14.6-2.5-2.5 1.3-1.3 1.2 1.2 3.5-3.5 1.3 1.3-4.8 4.8Z" />
    </svg>
  );
}

function Corazon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="icono titulo-icono">
      <path d="M12 21s-8-4.8-8-10.5A4.5 4.5 0 0 1 12 7.6a4.5 4.5 0 0 1 8 2.9C20 16.2 12 21 12 21Zm0-2.2c2.6-1.6 6-4.7 6-8.3a2.5 2.5 0 0 0-4.6-1.4L12 10.7l-1.4-1.6A2.5 2.5 0 0 0 6 10.5c0 3.6 3.4 6.7 6 8.3Z" />
    </svg>
  );
}

export function Panel() {
  const [pestana, setPestana] = useState<"registro" | "analisis" | "evaluacion" | "privacidad">("registro");
  const [texto, setTexto] = useState(EJEMPLOS[0].texto);
  const [id, setId] = useState(EJEMPLOS[0].id);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [metricas, setMetricas] = useState<Metricas | null>(null);
  const [salud, setSalud] = useState<Salud | null>(null);
  const [decision, setDecision] = useState("");
  const [especialidadHumana, setEspecialidadHumana] = useState("");
  const [urgenciaHumana, setUrgenciaHumana] = useState("");
  const [nota, setNota] = useState("");
  const [decisiones, setDecisiones] = useState<Decision[]>([]);
  const [lote, setLote] = useState("");
  const [loteResultados, setLoteResultados] = useState<Resultado[]>([]);
  const [loteCargando, setLoteCargando] = useState(false);

  useEffect(() => {
    const guardadas = window.localStorage.getItem("uc-christus-decisiones");
    if (guardadas) {
      try {
        setDecisiones(JSON.parse(guardadas) as Decision[]);
      } catch {
        window.localStorage.removeItem("uc-christus-decisiones");
      }
    }
    Promise.all([fetch("/api/metricas"), fetch("/api/salud")])
      .then(async ([r1, r2]) => {
        if (r1.ok) setMetricas((await r1.json()) as Metricas);
        if (r2.ok) setSalud((await r2.json()) as Salud);
      })
      .catch(() => setError("No se pudo cargar el estado del servicio."));
  }, []);

  const analizar = useCallback(async () => {
    setCargando(true);
    setError("");
    setDecision("");
    setNota("");
    setEspecialidadHumana("");
    setUrgenciaHumana("");
    try {
      const respuesta = await fetch("/api/clasificar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ texto, derivacion_id: id, usar_ia_externa: false }),
      });
      const datos = (await respuesta.json()) as Resultado & { error?: string };
      if (!respuesta.ok) throw new Error(datos.error ?? "No se pudo clasificar");
      setResultado(datos);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado");
      setResultado(null);
    } finally {
      setCargando(false);
    }
  }, [texto, id]);

  const procesarLote = useCallback(async () => {
    const bloques = lote
      .split(/\n---+\n/)
      .map((b) => b.trim())
      .filter(Boolean)
      .slice(0, 50);
    if (bloques.length === 0) {
      setError("Ingrese al menos una derivación en el lote.");
      return;
    }
    setLoteCargando(true);
    setError("");
    try {
      const respuesta = await fetch("/api/lote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          usar_ia_externa: false,
          derivaciones: bloques.map((bloque, i) => {
            const [cabecera, ... resto] = bloque.split("\n");
            const coincide = cabecera.match(/^ID\s*:\s*(.+)$/i);
            return coincide
              ? { derivacion_id: coincide[1].trim(), texto: [...resto].join("\n") }
              : { derivacion_id: `LOTE-${String(i + 1).padStart(2, "0")}`, texto: bloque };
          }),
        }),
      });
      const datos = (await respuesta.json()) as { resultados?: Resultado[]; error?: string };
      if (!respuesta.ok) throw new Error(datos.error ?? "No se pudo procesar el lote");
      setLoteResultados(datos.resultados ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado");
    } finally {
      setLoteCargando(false);
    }
  }, [lote]);

  const registrarDecision = useCallback(() => {
    if (!resultado || !decision) return;
    const nueva: Decision = {
      id: resultado.propuesta.derivacion_id,
      especialidad: decision === "cambiar_esp" ? especialidadHumana : resultado.propuesta.especialidad,
      urgencia: decision === "cambiar_urg" ? urgenciaHumana : resultado.propuesta.urgencia,
      accion: decision,
      nota,
      fecha: new Date().toISOString(),
    };
    const siguientes = [nueva, ...decisiones].slice(0, 100);
    setDecisiones(siguientes);
    window.localStorage.setItem("uc-christus-decisiones", JSON.stringify(siguientes));
    setNota("");
  }, [resultado, decision, especialidadHumana, urgenciaHumana, nota, decisiones]);

  const exportarDecisiones = useCallback(() => {
    const filas = [
      "derivacion_id,especialidad,urgencia,accion,nota,fecha",
      ...decisiones.map((d) =>
        [d.id, d.especialidad, d.urgencia, d.accion, d.nota, d.fecha].map(celdaCsv).join(","),
      ),
    ];
    const blob = new Blob([filas.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = "decisiones-humanas-uc-christus.csv";
    enlace.click();
    URL.revokeObjectURL(url);
  }, [decisiones]);

  const componente = metricas?.comparacion[0];
  const simple = metricas?.comparacion[1];
  const datosSeguros = useMemo(() => {
    const v = metricas?.verificaciones;
    if (!v) return "—";
    const chequeos = [
      Number(v.total_derivaciones) > 0,
      v.derivaciones_40_150_palabras === true,
      Number(v.etiquetadas) === 40,
      Number(v.urgentes_etiquetadas) === 8,
      v.explicaciones_validas === true,
      v.pii_en_payload === false,
      v.pii_en_explicaciones === false,
    ];
    return `${chequeos.filter(Boolean).length}/${chequeos.length}`;
  }, [metricas]);

  return (
    <div className="app">
      <header className="cabecera">
        <div className="contenedor cabecera-interna">
          <div className="marca">
            <span className="cruz" aria-hidden="true"><Corazon /></span>
            <div>
              <p className="marca-nombre">UC Christus</p>
              <p className="marca-sub">Derivaciones · Asistente de triaje</p>
            </div>
          </div>
          <div className="cabecera-derecha">
            <span className="etiqueta-etica">Entorno ficticio · No apto para decisiones clínicas reales</span>
            <span className="estado-punto"><span className="punto" /> Servicio {salud?.estado === "ok" ? "operativo" : "cargando"}</span>
          </div>
        </div>
      </header>

      <main className="contenedor">
        <section className="hero">
          <div className="hero-copy">
            <span className="overline"><Escudo /> Privacidad por diseño · IA sin costo</span>
            <h1>Cada derivación, con un destino claro y una persona responsable.</h1>
            <p>
              El asistente propone especialidad, urgencia y una explicación breve. Oculta nombres, teléfonos, correos y RUT antes de procesar.
              Si hay duda, no decide: lo envía a revisión humana.
            </p>
            <div className="hero-acciones">
              <button className="boton primario" onClick={() => { setPestana("analisis"); document.getElementById("analizador")?.scrollIntoView({ behavior: "smooth" }); }}>
                Analizar una derivación
              </button>
              <button className="boton secundario" onClick={() => setPestana("evaluacion")}>Ver evaluación</button>
            </div>
          </div>
          <div className="hero-metricas" aria-label="Indicadores principales">
            <div className="metrica">
              <span className="metrica-valor">{componente ? pct(componente.indiceSeguridad) : "—"}</span>
              <span className="metrica-etiqueta">Índice de seguridad</span>
            </div>
            <div className="metrica">
              <span className="metrica-valor">{componente ? pct(componente.tasaCritica) : "—"}</span>
              <span className="metrica-etiqueta">Urgentes → Regular</span>
            </div>
            <div className="metrica">
              <span className="metrica-valor">USD 0</span>
              <span className="metrica-etiqueta">Costo por derivación</span>
            </div>
            <div className="metrica">
              <span className="metrica-valor">{metricas ? datosSeguros : "—"}</span>
              <span className="metrica-etiqueta">Verificaciones activas</span>
            </div>
          </div>
        </section>

        <nav className="tabs" aria-label="Secciones">
          {([
            ["registro", "Registro médico"],
            ["analisis", "Analizar"],
            ["evaluacion", "Evaluación"],
            ["privacidad", "Privacidad y costos"],
          ] as const).map(([clave, etiqueta]) => (
            <button
              key={clave}
              className={pestana === clave ? "tab activa" : "tab"}
              aria-current={pestana === clave ? "page" : undefined}
              onClick={() => setPestana(clave)}
            >
              {etiqueta}
            </button>
          ))}
        </nav>

        {error && <div className="aviso-error" role="alert">{error}</div>}

        {pestana === "registro" && <RegistroMedico />}

        {pestana === "analisis" && (
          <>
            <section className="rejilla" id="analizador">
              <div className="tarjeta entrada">
                <div className="tarjeta-cabecera">
                  <div>
                    <h2>Derivación recibida</h2>
                    <p className="ayuda">Texto libre del médico de atención primaria. Límite: 2 000 caracteres. No ingrese datos personales aquí: use la pestaña <strong>Registro médico</strong>.</p>
                  </div>
                  <label className="campo-id">
                    ID
                    <input value={id} onChange={(e) => setId(e.target.value)} maxLength={40} aria-label="Identificador de derivación" />
                  </label>
                </div>
                <div className="ejemplos" aria-label="Casos de ejemplo">
                  {EJEMPLOS.map((ejemplo) => (
                    <button
                      key={ejemplo.id}
                      className="chip"
                      onClick={() => { setTexto(ejemplo.texto); setId(ejemplo.id); setResultado(null); }}
                    >
                      {ejemplo.nombre}
                    </button>
                  ))}
                </div>
                <textarea
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  placeholder="Pegue aquí la derivación en texto libre…"
                  aria-label="Texto de la derivación"
                  rows={11}
                  maxLength={2000}
                />
                <div className="entrada-pie">
                  <span>{texto.length} / 2 000 caracteres</span>
                  <button className="boton primario" onClick={analizar} disabled={cargando}>
                    {cargando ? "Analizando…" : "Obtener propuesta"}
                  </button>
                </div>
              </div>

              <div className="tarjeta salida" aria-live="polite">
                <div className="tarjeta-cabecera">
                  <div>
                    <h2>Propuesta del asistente</h2>
                    <p className="ayuda">Sugerencia no vinculante. La decisión final es humana.</p>
                  </div>
                  {resultado && <span className="sello">{resultado.propuesta.motor}</span>}
                </div>

                {!resultado ? (
                  <div className="vacio">
                    <Escudo />
                    <p>Aún no hay propuesta. Ingrese una derivación y presione <strong>Obtener propuesta</strong>.</p>
                    <p className="ayuda">Los datos personales se ocultan antes de cualquier análisis.</p>
                  </div>
                ) : (
                  <div className="resultado">
                    {resultado.propuesta.aviso && <div className="aviso-respaldo">{resultado.propuesta.aviso}</div>}
                    <div className="resultado-tags">
                      <span className="tag especialidad">{resultado.propuesta.especialidad}</span>
                      <span className={`tag ${claseUrgencia(resultado.propuesta.urgencia)}`}>{resultado.propuesta.urgencia}</span>
                      <span className="tag neutra">Confianza {resultado.propuesta.confianza.toFixed(2)} · {resultado.propuesta.banda_confianza}</span>
                    </div>
                    <div className="confianza-barra" aria-label={`Confianza ${resultado.propuesta.confianza}`}>
                      <span style={{ width: `${resultado.propuesta.confianza * 100}%` }} />
                    </div>
                    <div className="bloque">
                      <h3>Explicación</h3>
                      <p className="explicacion">“{resultado.propuesta.explicacion}”</p>
                    </div>
                    {resultado.propuesta.revision_humana && (
                      <div className="revision">
                        <strong>Revisión humana solicitada</strong>
                        <ul>
                          {resultado.propuesta.motivos_revision.map((motivo) => <li key={motivo}>{motivo}</li>)}
                        </ul>
                      </div>
                    )}
                    {resultado.ocultamientos.length > 0 && (
                      <div className="bloque privacidad-local">
                        <h3>Datos ocultos antes de procesar</h3>
                        <p>{resultado.ocultamientos.join(" · ")}</p>
                        <details>
                          <summary>Ver texto seguro (sin datos personales)</summary>
                          <p className="texto-redactado">{resultado.texto_redactado || "Texto vacío"}</p>
                        </details>
                      </div>
                    )}
                    <div className="bloque decision">
                      <h3>Decisión de la persona</h3>
                      <p className="ayuda">Registre su criterio. No se envía a un servicio externo.</p>
                      <div className="opciones">
                        {[
                          ["aceptar", "Aceptar propuesta"],
                          ["cambiar_esp", "Cambiar especialidad"],
                          ["cambiar_urg", "Cambiar urgencia"],
                          ["revision", "Derivar a revisión humana"],
                        ].map(([valor, etiqueta]) => (
                          <label key={valor} className="opcion">
                            <input type="radio" name="decision" value={valor} checked={decision === valor} onChange={() => setDecision(valor)} />
                            {etiqueta}
                          </label>
                        ))}
                      </div>
                      {decision === "cambiar_esp" && (
                        <select value={especialidadHumana} onChange={(e) => setEspecialidadHumana(e.target.value)} aria-label="Especialidad decidida por la persona">
                          <option value="">Seleccione especialidad</option>
                          {ESPECIALIDADES.map((e) => <option key={e}>{e}</option>)}
                        </select>
                      )}
                      {decision === "cambiar_urg" && (
                        <select value={urgenciaHumana} onChange={(e) => setUrgenciaHumana(e.target.value)} aria-label="Urgencia decidida por la persona">
                          <option value="">Seleccione urgencia</option>
                          {URGENCIAS.map((u) => <option key={u}>{u}</option>)}
                        </select>
                      )}
                      <textarea
                        className="nota"
                        value={nota}
                        onChange={(e) => setNota(e.target.value)}
                        placeholder="Nota breve de la decisión (opcional)"
                        rows={2}
                        maxLength={300}
                        aria-label="Nota de decisión"
                      />
                      <button
                        className="boton secundario"
                        onClick={registrarDecision}
                        disabled={!decision || (decision === "cambiar_esp" && !especialidadHumana) || (decision === "cambiar_urg" && !urgenciaHumana)}
                      >
                        Registrar decisión humana
                      </button>
                      {decisiones.some((d) => d.id === resultado.propuesta.derivacion_id) && (
                        <p className="confirmacion">✓ Decisión registrada localmente para {resultado.propuesta.derivacion_id}.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </section>

            <section className="tarjeta ancha lote">
              <div className="tarjeta-cabecera">
                <div>
                  <h2>Procesamiento por lote</h2>
                  <p className="ayuda">Hasta 50 derivaciones separadas por una línea con tres guiones. Puede anteponer <code>ID:</code> a cada bloque.</p>
                </div>
                <button className="boton secundario" onClick={procesarLote} disabled={loteCargando}>
                  {loteCargando ? "Procesando…" : "Procesar lote"}
                </button>
              </div>
              <textarea
                value={lote}
                onChange={(e) => setLote(e.target.value)}
                rows={5}
                placeholder={'LOTE-01: Paciente con dolor de rodilla…\n---\nLOTE-02: Paciente con hemorragia digestiva…'}
                aria-label="Derivaciones del lote"
              />
              {loteResultados.length > 0 && (
                <div className="tabla-scroll">
                  <table>
                    <thead><tr><th>ID</th><th>Especialidad</th><th>Urgencia</th><th>PII oculto</th><th>Modo</th></tr></thead>
                    <tbody>
                      {loteResultados.map((r) => (
                        <tr key={r.propuesta.derivacion_id}>
                          <td>{r.propuesta.derivacion_id}</td>
                          <td>{r.propuesta.especialidad}</td>
                          <td><span className={`punto-estado ${claseUrgencia(r.propuesta.urgencia)}`} />{r.propuesta.urgencia}</td>
                          <td>{r.ocultamientos.length}</td>
                          <td>{r.propuesta.modo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="tarjeta ancha historial">
              <div className="tarjeta-cabecera">
                <div>
                  <h2>Decisiones humanas registradas</h2>
                  <p className="ayuda">Se guardan solo en este navegador; nunca incluyen el texto clínico.</p>
                </div>
                <button className="boton secundario" onClick={exportarDecisiones} disabled={decisiones.length === 0}>Exportar CSV</button>
              </div>
              {decisiones.length === 0 ? (
                <p className="ayuda">Todavía no hay decisiones registradas.</p>
              ) : (
                <div className="tabla-scroll">
                  <table>
                    <thead><tr><th>ID</th><th>Especialidad</th><th>Urgencia</th><th>Acción</th><th>Fecha</th></tr></thead>
                    <tbody>
                      {decisiones.map((d, i) => (
                        <tr key={`${d.id}-${i}`}>
                          <td>{d.id}</td><td>{d.especialidad}</td><td>{d.urgencia}</td><td>{d.accion}</td>
                          <td>{new Date(d.fecha).toLocaleString("es-CL")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        {pestana === "evaluacion" && (
          <section className="tarjeta ancha evaluacion">
            <div className="tarjeta-cabecera">
              <div>
                <h2>Evaluación contra 40 derivaciones etiquetadas</h2>
                <p className="ayuda">8 urgentes. Índice de seguridad = casos seguros / 40. Generado {metricas?.generadoEn?.slice(0, 10) ?? "—"}.</p>
              </div>
              <a className="boton secundario" href="/api/metricas" target="_blank" rel="noreferrer">Ver JSON</a>
            </div>
            {!metricas ? <p className="ayuda">Cargando métricas…</p> : (
              <>
                <div className="tabla-scroll">
                  <table className="comparativa">
                    <thead>
                      <tr><th>Sistema</th><th>Seguridad</th><th>Exactitud</th><th>F1 especialidad</th><th>Urgente → Regular</th><th>Revisiones</th></tr>
                    </thead>
                    <tbody>
                      {metricas.comparacion.map((m) => (
                        <tr key={m.sistema} className={m.sistema.includes("Componente") ? "resaltado" : ""}>
                          <td>{m.sistema}</td>
                          <td>{pct(m.indiceSeguridad)}</td>
                          <td>{pct(m.exactitudEstricta)}</td>
                          <td>{pct(m.f1MacroEspecialidad)}</td>
                          <td>{pct(m.tasaCritica)}</td>
                          <td>{m.revisionesHumanas}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="subsection">
                  <h3>Matriz de urgencia del componente</h3>
                  <div className="tabla-scroll">
                    <table>
                      <thead><tr><th>Etiqueta</th><th>Urgente</th><th>Preferente</th><th>Regular</th><th>Revisión humana</th></tr></thead>
                      <tbody>
                        {metricas.matrizUrgencia.map((fila) => (
                          <tr key={String(fila.etiqueta)}>
                            <td>{String(fila.etiqueta)}</td>
                            <td>{String(fila.Urgente)}</td><td>{String(fila.Preferente)}</td>
                            <td>{String(fila.Regular)}</td><td>{String(fila["Revisión humana"])}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="subsection">
                  <h3>Análisis por tipo de derivación</h3>
                  <div className="tabla-scroll">
                    <table>
                      <thead><tr><th>Dimensión</th><th>Categoría</th><th>Casos</th><th>Seguros</th><th>Exactos</th></tr></thead>
                      <tbody>
                        {metricas.porTipo.map((t) => (
                          <tr key={`${t.dimension}-${t.categoria}`}>
                            <td>{t.dimension}</td><td>{t.categoria}</td><td>{t.total}</td><td>{t.seguros}</td><td>{t.exactos}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="subsection">
                  <h3>Tres errores explicados</h3>
                  <div className="errores">
                    {metricas.errores.map((e, i) => (
                      <article key={e.id} className="error">
                        <span className="error-num">{i + 1}</span>
                        <div>
                          <h4>{e.id} · {e.tipo}</h4>
                          <p><strong>Etiqueta:</strong> {e.etiqueta} · <strong>Propuesta:</strong> {e.prediccion}</p>
                          <p>{e.explicacion}</p>
                          <p className="mejora"><strong>Qué cambiaría:</strong> {e.mejora}</p>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {pestana === "privacidad" && (
          <section className="rejilla privacidad">
            <div className="tarjeta">
              <h2>Resguardos activos</h2>
              <ul className="lista-seguridad">
                <li>Redacción de nombres, correos, RUT y teléfonos antes del análisis.</li>
                <li>Verificación de seguridad del payload antes de cualquier envío externo.</li>
                <li>Salida cerrada, explicación de hasta 30 palabras y marca de confianza.</li>
                <li>Ninguna decisión automática: siempre queda registro humano.</li>
                <li>CSP con nonce, cabeceras de seguridad y límite de tasa en API.</li>
                <li>CSV exportado sin fórmulas ejecutables.</li>
              </ul>
            </div>
            <div className="tarjeta">
              <h2>Estado del despliegue</h2>
              <dl className="detalles">
                <dt>Motor activo</dt><dd>{salud?.ia?.proveedor ?? "—"}</dd>
                <dt>Modo</dt><dd>{salud?.ia?.modo ?? "—"}</dd>
                <dt>Salida a terceros</dt><dd>{salud?.ia?.salidaHaciaTerceros ? "Configurada (texto redactado)" : "No · procesamiento local"}</dd>
                <dt>Costo por derivación</dt><dd>{salud ? `USD ${salud.ia.costoUsdPorDerivacion.toFixed(2)}` : "—"}</dd>
                <dt>Versión</dt><dd>{salud?.estado ?? "—"}</dd>
              </dl>
              {salud?.ia?.advertencia && <p className="aviso-respaldo">{salud.ia.advertencia}</p>}
              <p className="ayuda">
                El proveedor externo es opcional y no viene configurado. Si falla o no responde, el componente usa la regla simple y lo marca como respaldo.
              </p>
            </div>
          </section>
        )}
      </main>

      <footer className="pie">
        <div className="contenedor">
          <p>Datos 100 % ficticios · Herramienta de demostración · No constituye indicación médica.</p>
          <p>UC Christus · Derivaciones con IA segura · MIT</p>
        </div>
      </footer>
    </div>
  );
}
