// TelaLivre — Tem Dublado? Responde, na lista de fontes, se o titulo
// tem versao dublada/legendada em PT-BR conhecida nas bases de legenda.
const MANIFEST = {
  id: "br.telalivre.tem-dublado",
  version: "0.1.0",
  name: "TelaLivre: Tem Dublado?",
  description: "Mostra se o filme/serie tem versao em portugues antes de voce clicar.",
  catalogs: [],
  resources: ["stream"],
  types: ["movie", "series"],
  idPrefixes: ["tt"],
  behaviorHints: { configurable: false, configurationRequired: false },
};
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "access-control-allow-origin": "*" } });
}
async function temLegendaPt(env, imdb) {
  if (!env.SUBDL_API_KEY) return null;
  try {
    const r = await fetch(`https://api.subdl.com/api/v1/subtitles?api_key=${env.SUBDL_API_KEY}&imdb_id=${imdb}&languages=PT`);
    const j = await r.json();
    return ((j && j.subtitles) || []).length > 0;
  } catch { return null; }
}
export default {
  async fetch(request, env) {
    const p = new URL(request.url).pathname;
    if (p === "/manifest.json") return json(MANIFEST);
    const m = p.match(/^\/stream\/(movie|series)\/(tt\d+)(?::\d+:\d+)?\.json$/);
    if (m) {
      const pt = await temLegendaPt(env, m[2]);
      const titulo = pt === true
        ? "🇧🇷 Tem versao em portugues (legenda PT-BR encontrada)"
        : pt === false
          ? "🇧🇷 Sem legenda PT-BR nas bases — use o TelaLivre Legenda IA"
          : "🇧🇷 Verificacao indisponivel agora";
      return json({ streams: [{ name: "TelaLivre", title: titulo, externalUrl: "https://github.com/ShoneFive/telalivre-legenda-ia" }] });
    }
    return json({ error: "nao encontrado" }, 404);
  },
};
