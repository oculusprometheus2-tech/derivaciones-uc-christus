import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aCsv, aMarkdown, evaluar } from "../lib/evaluacion";

const RAICES = process.cwd();
const INICIO = "<!-- INICIO_RESULTADOS -->";
const FIN = "<!-- FIN_RESULTADOS -->";

async function main() {
  mkdirSync(join(RAICES, "data"), { recursive: true });
  const evaluacion = await evaluar();
  writeFileSync(join(RAICES, "data", "resultados.json"), JSON.stringify(evaluacion, null, 2) + "\n", "utf8");
  writeFileSync(join(RAICES, "data", "salida.csv"), aCsv(evaluacion), "utf8");
  writeFileSync(join(RAICES, "data", "resultados.md"), aMarkdown(evaluacion), "utf8");

  const rutaReadme = join(RAICES, "README.md");
  if (readFileSync(rutaReadme, "utf8").includes(INICIO)) {
    const actual = readFileSync(rutaReadme, "utf8");
    const antes = actual.slice(0, actual.indexOf(INICIO) + INICIO.length);
    const despues = actual.slice(actual.indexOf(FIN));
    writeFileSync(rutaReadme, `${antes}\n\n${aMarkdown(evaluacion)}\n\n${despues}`, "utf8");
  }

  const [componente, simple] = evaluacion.comparacion;
  console.log("Evaluación completada:");
  console.log(`  Componente: seguridad ${(componente.indiceSeguridad * 100).toFixed(1)}%, exactitud ${(componente.exactitudEstricta * 100).toFixed(1)}%, crítica ${(componente.tasaCritica * 100).toFixed(1)}%`);
  console.log(`  Regla simple: seguridad ${(simple.indiceSeguridad * 100).toFixed(1)}%, exactitud ${(simple.exactitudEstricta * 100).toFixed(1)}%, crítica ${(simple.tasaCritica * 100).toFixed(1)}%`);
  console.log(`  Errores documentados: ${evaluacion.errores.length}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
