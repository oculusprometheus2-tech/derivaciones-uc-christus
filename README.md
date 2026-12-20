# UC Christus · Derivaciones con IA segura

Componente web para **clasificar y priorizar derivaciones escritas en texto libre**, con foco en seguridad clínica, privacidad por diseño y revisión humana obligatoria.

> **Aviso importante:** todos los textos, teléfonos, correos y RUT del repositorio son ficticios, creados solo para demostrar el ocultamiento de datos. No es dispositivo médico ni ofrece indicaciones clínicas reales. La decisión final siempre la toma una persona.

---

## 1. Qué entrega

| Entrega | Ubicación |
|---|---|
| Componente de clasificación, redacción de PII y regla de respaldo | `lib/clasificador.ts` |
| Adaptador externo opcional (desactivado por defecto) | `lib/proveedor-externo.ts` |
| Evaluación reproducible contra 40 derivaciones etiquetadas | `lib/evaluacion.ts`, `scripts/evaluar.ts` |
| Dataset ficticio entregado con el desafío: 120 derivaciones (40 etiquetadas, 80 sin etiqueta) | `derivaciones.csv`, `etiquetas.csv`, `data/*.json` |
| Salida evaluable | `data/salida.csv` |
| API y aplicación web | `app/`, `proxy.ts` |
| Registro corporativo de médicos y sesión firmada | `data/medicos.json`, `lib/medicos.ts`, `app/api/auth/*` |
| Directorio de quien deriva, visible para el evaluador | `data/derivadores.json`, `lib/derivadores.ts` |
| Área clínica protegida con fichas cifradas en el navegador | `components/RegistroMedico.tsx`, `lib/cripto-registro.ts`, `app/api/derivaciones/route.ts` |
| Pruebas automáticas | `tests/*.test.ts` |

No se usan bases de datos, servicios de pago ni claves en el cliente. El modo por defecto corre **100 % local**, dentro del servidor, con un asistente determinista auditable (`ACD-v2`). Las fichas con datos personales se cifran en el navegador del médico y nunca se envían al servidor.

---

## 2. Cómo ejecutarlo

Requiere Node.js 20.9 o superior.

```bash
npm install
npm run datos       # importa los CSV originales a data/*.json y valida el paquete
npm run evaluar     # genera data/salida.csv, data/resultados.json y actualiza este README
npm test            # pruebas de privacidad, seguridad y evaluación
npm run dev         # interfaz en http://localhost:3000
```

Verificación completa (datos, evaluación, tipos, pruebas y compilación):

```bash
npm run verificar
```

Para producción en Vercel: importar el repositorio, framework **Next.js** y desplegar. La variable `SESSION_SECRET` es obligatoria para el inicio de sesión corporativo: debe ser un valor aleatorio largo configurado como *Secret* del proyecto. El modo analizador público funciona sin ella. El proyecto incluye `vercel.json` con cabeceras de seguridad adicionales. La página se renderiza en servidor porque la CSP usa un nonce nuevo por solicitud; es una decisión deliberada para mantener `script-src` estricto sin `unsafe-inline`.

---

## 3. Decisiones de diseño

### 3.1 Salida y lista cerrada

Cada derivación produce:

- `especialidad`: Cardiología, Traumatología, Dermatología, Gastroenterología, Salud mental u Otra.
- `urgencia`: Urgente, Preferente, Regular o el estado seguro **Revisión humana**.
- `explicacion`: máximo 30 palabras y cita literal un dato del texto ya redactado.
- `confianza`: número entre 0 y 1 más banda `alta`/`media`/`baja`.

La revisión humana no es una cuarta urgencia clínica: es un estado de seguridad que bloquea la automatización. Se usa cuando hay texto insuficiente, señales de alarma con negación o contradicción, empate entre especialidades o confianza baja.

### 3.2 Sesgo de seguridad (R3)

El error grave es clasificar como **Regular** una derivación urgente. El motor aplica estas reglas:

1. Una señal de alarma no negada produce **Urgente**.
2. Una posible alarma con matiz, negación o cambio clínico produce **Revisión humana**.
3. Si el destino está empatado, produce **Revisión humana**.
4. Ningún proveedor externo puede degradar una alarma detectada localmente: si intenta devolver `Regular`, el sistema la eleva a revisión.

### 3.3 Privacidad (R4)

Antes de cualquier análisis se sustituyen:

- correos por `[CORREO]`,
- RUT chilenos por `[RUT]`,
- teléfonos por `[TELEFONO]`,
- nombres de paciente precedidos de `Paciente` por `Paciente [NOMBRE]`.

Después se ejecuta `assertSinPii` sobre el payload y sobre la salida. Si queda cualquier patrón, se falla cerrado. En modo local **ningún byte del texto sale del servidor**. En modo externo opcional solo viaja el texto redactado.

### 3.4 Respaldo y costo (R6)

- Proveedor por defecto: local, costo **USD 0** por derivación.
- Si `AI_PROVIDER=openai-compatible` está configurado y falla, no responde a tiempo o devuelve una salida inválida, se usa la regla simple y la propuesta queda marcada con `modo: "respaldo"` y un aviso explícito.
- Si se activa un proveedor pagado, debe declararse `AI_COSTO_USD_POR_DERIVACION`; el endpoint `/api/salud` y la interfaz muestran el estimador. No hay costo oculto.

### 3.5 Decisión humana (R7)

La interfaz muestra la propuesta como **sugerencia**. Hasta que la gestora o el médico revisor registran una decisión, el caso aparece como *Pendiente de decisión humana*. No existe endpoint para decisiones automáticas.

### 3.6 Registro corporativo y revisión por especialidad

La pestaña **Registro médico** exige inicio de sesión. El registro corporativo vive en `data/medicos.json` (o en `MEDICOS_JSON`) y guarda **salt + hash scrypt**, nunca contraseñas en claro. La sesión es una cookie `HttpOnly`, `SameSite=Strict` y `Secure` en producción, firmada con HMAC-SHA256 usando `SESSION_SECRET`; expira en 8 horas.

Cada médico ve **solo las derivaciones cuya especialidad coincide con la suya**: el filtrado ocurre en el servidor (`/api/derivaciones`) y el texto enviado ya viene redactado. En la cabecera del área protegida aparecen el **médico evaluador** y **quién hizo la derivación**; el mismo nombre se repite en cada fila y en la ficha del caso abierto.

El dataset original solo indicaba «equipo de atención primaria», sin nombre. Para que el evaluador pueda identificar al derivador se usa un directorio corporativo ficticio (`data/derivadores.json`, 10 profesionales) con asignación estable por ID de derivación en `lib/derivadores.ts`. Es un dato corporativo, no un dato de paciente: no se redacta, no sale del área autenticada y nunca se envía a terceros.

Los datos personales (nombre, RUT, teléfono, correo, ficha breve y nota) se guardan **únicamente en el navegador**: se cifran con AES-GCM usando una clave derivada por PBKDF2 de la contraseña del médico y su salt. No hay endpoint que reciba fichas; el servidor nunca ve esos datos. Al recargar la página se pide la contraseña para desbloquear la clave, que solo existe en memoria.

**Credenciales de demostración** (entorno ficticio; cámbialas antes de usar datos reales):

| Usuario | Especialidad |
|---|---|
| `cristina.herrera` | Cardiología |
| `andres.vidal` | Traumatología |
| `paula.rios` | Dermatología |
| `mateo.fuentes` | Gastroenterología |
| `fernanda.soto` | Salud mental |
| `ignacio.campos` | Otra |

Contraseña de demostración para todos: `Demostracion2026!`. Para generar un registro nuevo con otra contraseña:

```bash
MEDICO_PASSWORD="NuevaClaveSegura!" npx tsx scripts/generar-medicos.ts
```

Después, publica `SESSION_SECRET` como secreto de Vercel y vuelve a desplegar.

---

## 4. Métrica elegida

La métrica principal es el **índice de seguridad**:

```
índice de seguridad = casos seguros / 40
```

Un caso es **seguro** si cumple **una** de estas tres condiciones (unión disjunta, sin doble conteo):

1. se envió a revisión humana; **o**
2. la propuesta fue exacta en especialidad y urgencia; **o**
3. la etiqueta era `Urgente` y la propuesta no fue `Regular`.

Por tanto, `Preferente → Regular` y `Regular → Preferente` **no** cuentan como seguros: el primero retrasa un caso prioritario y el segundo genera una falsa alarma. Se eligió esta métrica porque la asimetría de costos es extrema: enviar una urgencia a la fila regular es mucho peor que revisar un caso dudoso. La revisión humana cuenta como **resultado seguro**, no como acierto automático. Se complementa con exactitud estricta, F1 macro de especialidad y tasa crítica `Urgente → Regular`.

La línea base es una regla simple de palabras clave, sin comprensión de negación ni contexto. Ambas reciben texto previamente redactado para que la comparación sea justa y privada.

<!-- INICIO_RESULTADOS -->

## Resultados verificados

Generado automáticamente el 2026-12-20 con `npm run evaluar`.

### Métrica principal y justificación

Uso el **índice de seguridad** = (casos seguros) / 40, donde un caso es seguro si cumple **una** de estas condiciones: (a) se envió a revisión humana, (b) fue exacto en especialidad y urgencia, o (c) era Urgente etiquetado y no se clasificó como Regular. Es una unión, no una suma: no se cuenta dos veces el mismo caso. `Preferente → Regular` y `Regular → Preferente` **no** son seguros. Justificación: el costo de dejar una urgencia en la fila regular es mucho mayor que el de revisar un caso dudoso; por eso la revisión humana cuenta como resultado seguro, no como acierto automático. Como métricas secundarias informo exactitud estricta, F1 macro por especialidad y tasa crítica (Urgente → Regular).

| Sistema | Índice de seguridad ↑ | Exactitud estricta ↑ | F1 macro especialidad ↑ | Urgentes → Regular ↓ | Revisiones humanas |
|---|---:|---:|---:|---:|---:|
| Componente IA local | 100.0% | 92.5% | 100.0% | 0.0% | 3 |
| Regla simple | 27.5% | 27.5% | 45.7% | 75.0% | 0 |

8/8 urgentes no quedaron como Regulares y la tasa crítica es 0%.

### Matriz de urgencia (componente)

| Etiqueta \ Salida | Urgente | Preferente | Regular | Revisión humana |
|---|---:|---:|---:|---:|
| Urgente | 8 | 0 | 0 | 0 |
| Preferente | 0 | 12 | 0 | 2 |
| Regular | 0 | 0 | 17 | 1 |

### Análisis por tipo de derivación

| Dimensión | Categoría | Casos | Seguros | Exactos |
|---|---|---:|---:|---:|
| especialidad | Cardiología | 8 | 8 | 8 |
| especialidad | Traumatología | 9 | 9 | 9 |
| especialidad | Dermatología | 6 | 6 | 6 |
| especialidad | Gastroenterología | 7 | 7 | 5 |
| especialidad | Salud mental | 5 | 5 | 4 |
| especialidad | Otra | 5 | 5 | 5 |
| urgencia | Urgente | 8 | 8 | 8 |
| urgencia | Preferente | 14 | 14 | 12 |
| urgencia | Regular | 18 | 18 | 17 |

### Tres errores explicados

**1. DER-058 — revisión conservadora por pérdida de peso negada**

- Etiqueta: Gastroenterología / Regular. Propuesta: Gastroenterología / Revisión humana.
- Por qué falló: El cuadro era estable («reflujo ocasional que mejora con la dieta»), pero la frase «sin vómitos ni baja de peso» menciona un marcador de alarma y de pérdida de peso. La regla de cautela pidió revisión aunque la etiqueta era Regular.
- Qué cambiaría: Validar con revisores si la negación explícita basta para automatizar controles estables y ajustar el umbral de cautela.

**2. DER-087 — revisión conservadora por sangrado negado con pérdida de peso**

- Etiqueta: Gastroenterología / Preferente. Propuesta: Gastroenterología / Revisión humana.
- Por qué falló: «Dolor abdominal recurrente y baja de peso de 4 kg en dos meses» ya orientaba a Preferente, pero «sin sangrado» activó la comprobación adicional. Se prefirió revisar antes que automatizar un cambio ponderal reciente.
- Qué cambiaría: Ajustar la regla para que una alarma negada explícitamente no fuerce revisión cuando existe un criterio preferente bien delimitado.

**3. DER-103 — revisión conservadora por ideación negada con deterioro funcional**

- Etiqueta: Salud mental / Preferente. Propuesta: Salud mental / Revisión humana.
- Por qué falló: El motor reconoció Salud mental y el deterioro laboral, pero combinó «sin ideas de hacerse daño» con «dificultad para trabajar» y solicitó confirmación; la etiqueta era Preferente.
- Qué cambiaría: Aprender con decisiones humanas cuándo la negación de ideación de daño es concluyente frente a un deterioro funcional persistente.



<!-- FIN_RESULTADOS -->

---

## 5. Límites y resguardos

- El dataset entregado es **ficticio**; no se entrenó ni validó con datos reales.
- El motor local es determinista y auditable, no un modelo clínico validado. No reemplaza criterio médico.
- Las pruebas con textos ambiguos y vacíos fuerzan revisión humana. La negación tiene alcance por cláusula: `no puede / sin poder / no respira` se interpreta como incapacidad (hallazgo positivo) y `niega X` solo niega X; un texto breve con alarma explícita no se degrada a revisión.
- Si se configura un proveedor externo sin declarar `AI_COSTO_USD_POR_DERIVACION`, `/api/salud` y la interfaz muestran una advertencia; el modo por defecto sigue siendo USD 0 y sin red.
- `/api/lote` devuelve resultados parciales y un arreglo de errores por fila: un ítem inválido no descarta el resto del lote.
- El límite de entrada es de 2 000 caracteres y se valida en servidor.
- La API aplica limitación de tasa en memoria por IP; en arquitecturas serverless conviene reforzarla con WAF o un store distribuido.
- CSP con nonce por petición y `strict-dynamic`, además de `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP y HSTS en producción.
- No se guardan textos crudos en logs; solo identificadores y contadores de ocultamiento.
- Las fichas del registro corporativo se cifran en el dispositivo del médico; no existe copia en servidor ni recuperación de contraseña. Si se pierde la contraseña, las fichas locales no se pueden descifrar.
- La exportación CSV neutraliza fórmulas (`=`, `+`, `-`, `@`) para evitar inyección en hojas de cálculo.
- No se promete una calificación nacional o internacional específica: se entregan evidencias, métricas y resguardos verificables para someter el sistema a auditoría.

---

## 6. Costo

| Concepto | Costo estimado |
|---|---:|
| Motor local ACD-v2 | USD 0 por derivación |
| Redacción y evaluación | USD 0 |
| Proveedor externo opcional | Solo si se configura; se informa vía `AI_COSTO_USD_POR_DERIVACION` |
| Dependencias del proyecto | MIT / open source |

El sistema funciona sin servicios pagados. El despliegue en Vercel depende del plan que contrate cada persona; la configuración no requiere funciones de pago.

---

## 7. Pregunta de defensa (Build Day)

**Muestra una derivación donde tu componente se equivoca y explica qué cambiarías.**

El caso `DER-103` («ánimo bajo y poco sueño desde hace dos meses, sin ideas de hacerse daño, con dificultad para trabajar») tiene etiqueta *Preferente / Salud mental* y el componente lo envía a **revisión humana**. Es un error conservador: acierta el destino, no deja pasar una urgencia, pero genera trabajo innecesario. Cambiaría la regla de cautela con un clasificador local entrenado con decisiones de revisores para aprender cuándo la negación de ideación de daño es concluyente frente al deterioro funcional. En la sección de resultados se documentan otros dos errores del mismo tipo (`DER-058` y `DER-087`) con sus propuestas de mejora.

---

## 8. Licencia

MIT. Uso didáctico y de demostración. No usar para decisiones clínicas reales sin validación regulatoria, clínica y legal.
