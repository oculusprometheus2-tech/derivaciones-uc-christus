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

