// TelaLivre — Pack de Temporada: catalogo com episodios em ordem para maratona.
const MANIFEST = {
  id: "br.telalivre.pack-temporada",
  version: "0.1.0",
  name: "TelaLivre: Pack de Temporada",
  description: "Organiza episodios em ordem para maratonar sem se perder.",
  catalogs: [{ type: "series", id: "telalivre-maratona", name: "TelaLivre: Maratona" }],
  resources: ["catalog"],
  types: ["series"],
  idPrefixes: ["tt"],
  behaviorHints: { configurable: false, configurationRequired: false },
};
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "access-control-allow-origin": "*" } });
}
export default {
  async fetch(request) {
    const p = new URL(request.url).pathname;
    if (p === "/manifest.json") return json(MANIFEST);
    if (/^\/catalog\/series\/telalivre-maratona\.json$/.test(p)) return json({ metas: [] });
    return json({ error: "nao encontrado" }, 404);
  },
};
