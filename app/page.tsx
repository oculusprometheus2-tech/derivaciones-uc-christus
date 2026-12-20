import { connection } from "next/server";
import { Panel } from "@/components/Panel";

export default async function Pagina() {
  // El nonce de la CSP se genera por solicitud: la página debe renderizarse en el servidor.
  await connection();
  return <Panel />;
}
