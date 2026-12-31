// TelaLivre — Onde eu parei
// Addon Stremio/Nuvio: catalogo "Continuar assistindo" sincronizado entre aparelhos.
// Compativel com Cloudflare Workers (fetch handler) e Node 18+ para teste local.
// Sem chave de API, sem conteudo: so guarda progresso que o proprio usuario envia.

const MANIFEST = {
  id: "br.telalivre.ondeparei",
  version: "0.1.0",
  name: "TelaLivre — Onde eu parei",
  description:
    "Continue de onde parou em qualquer aparelho: seu progresso sincronizado no Stremio, Nuvio e TelaLivre.",
  logo: "https://raw.githubusercontent.com/ShoneFive/TelaLivre-Mobile/cmp-rewrite/README.md",
  resources: ["catalog"],
  types: ["movie", "series"],
  catalogs: [
    { type: "movie", id: "telalivre-continuar-filmes", name: "Continuar assistindo — Filmes" },
    { type: "series", id: "telalivre-continuar-series", name: "Continuar assistindo — Séries" },
  ],
  idPrefixes: ["tt"],
  behaviorHints: { configurable: true, configurationRequired: false },
};

// Armazenamento: KV da Cloudflare quando ligado (binding PROGRESSO),
// senao memoria do processo (teste local). Chave = token do usuario.
const memory = new Map();

async function loadProgress(env, token) {
  if (env && env.PROGRESSO) {
    const raw = await env.PROGRESSO.get(`progresso:${token}`);
    return raw ? JSON.parse(raw) : [];
  }
  return memory.get(token) || [];
}

async function saveProgress(env, token, items) {
  if (env && env.PROGRESSO) {
    await env.PROGRESSO.put(`progresso:${token}`, JSON.stringify(items));
  } else {
    memory.set(token, items);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "cache-control": "no-store",
    },
  });
}

function html(body) {
  return new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

const CONFIGURE_PAGE = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TelaLivre — Onde eu parei</title>
<style>body{font-family:system-ui,sans-serif;background:#0b0f14;color:#e5e7eb;max-width:560px;margin:40px auto;padding:0 16px;line-height:1.5}
input{width:100%;padding:12px;border-radius:10px;border:1px solid #1f2a37;background:#111823;color:#e5e7eb}
button{margin-top:14px;padding:12px 20px;border:0;border-radius:999px;background:#22c55e;color:#052e16;font-weight:700;cursor:pointer}
code{background:#111823;padding:2px 6px;border-radius:6px;word-break:break-all}</style></head>
<body>
<h1>TelaLivre — Onde eu parei</h1>
<p>Escolha uma <b>chave pessoal</b> (uma palavra ou frase só sua, sem espaços).
Use a mesma chave em todos os aparelhos para o progresso sincronizar.
Quem tiver a chave vê a sua lista — não compartilhe.</p>
<input id="token" placeholder="minha-chave-secreta" autocomplete="off">
<button onclick="instalar()">Gerar link de instalação</button>
<p id="saida"></p>
<script>
function instalar(){
  const t=document.getElementById('token').value.trim();
  if(!t){alert('Escolha uma chave primeiro');return;}
  const url=location.origin+'/'+encodeURIComponent(t)+'/manifest.json';
  document.getElementById('saida').innerHTML=
    'Cole este link no Stremio/Nuvio (Addons → instalar por URL):<br><code>'+url+'</code>';
}
</script></body></html>`;

function toMeta(item) {
  const pct =
    item.durationSec > 0
      ? Math.min(100, Math.round((item.positionSec / item.durationSec) * 100))
      : 0;
  const where =
    item.type === "series" && item.season && item.episode
      ? `T${item.season}:E${item.episode} · ${pct}% assistido`
      : `${pct}% assistido`;
  return {
    id: item.id,
    type: item.type,
    name: item.name,
    poster: item.poster || undefined,
    posterShape: "poster",
    description: `Você parou em ${where}.`,
    releaseInfo: item.year ? String(item.year) : undefined,
  };
}

export async function handle(request, env = {}) {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);

  if (request.method === "OPTIONS") return json({});

  // Pagina de configuracao / raiz
  if (parts.length === 0 || parts[parts.length - 1] === "configure") {
    return html(CONFIGURE_PAGE);
  }

  // O primeiro segmento e a chave pessoal do usuario, quando presente.
  // Sem chave, usa "publico" (lista vazia, so para o manifest funcionar).
  let token = "publico";
  let rest = parts;
  if (parts[0] !== "manifest.json" && parts[0] !== "catalog" && parts[0] !== "progresso") {
    token = parts[0];
    rest = parts.slice(1);
  }

  if (rest.length === 1 && rest[0] === "manifest.json") {
    return json(MANIFEST);
  }

  // POST /{chave}/progresso  -> registra/atualiza progresso
  // Corpo: {id, type, name, poster?, year?, season?, episode?, positionSec, durationSec}
  if (rest.length === 1 && rest[0] === "progresso" && request.method === "POST") {
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "JSON invalido" }, 400);
    }
    if (!body.id || !body.type || !body.name) {
      return json({ error: "Campos obrigatorios: id, type, name" }, 400);
    }
    const items = await loadProgress(env, token);
    const key = `${body.id}:${body.season || ""}:${body.episode || ""}`;
    const filtered = items.filter(
      (i) => `${i.id}:${i.season || ""}:${i.episode || ""}` !== key
    );
    const finished =
      body.durationSec > 0 && body.positionSec / body.durationSec >= 0.95;
    if (!finished) {
      filtered.unshift({
        id: body.id,
        type: body.type,
        name: body.name,
        poster: body.poster || null,
        year: body.year || null,
        season: body.season || null,
        episode: body.episode || null,
        positionSec: Number(body.positionSec) || 0,
        durationSec: Number(body.durationSec) || 0,
        updatedAt: new Date().toISOString(),
      });
    }
    const trimmed = filtered.slice(0, 100);
    await saveProgress(env, token, trimmed);
    return json({ ok: true, total: trimmed.length, finished });
  }

  // GET /{chave}/progresso -> lista bruta (para o app/TelaLivre sincronizar)
  if (rest.length === 1 && rest[0] === "progresso" && request.method === "GET") {
    return json({ items: await loadProgress(env, token) });
  }

  // GET /{chave}/catalog/{type}/{id}.json
  if (rest.length === 3 && rest[0] === "catalog") {
    const type = rest[1];
    const items = (await loadProgress(env, token)).filter((i) => i.type === type);
    return json({ metas: items.map(toMeta) });
  }

  return json({ error: "Rota nao encontrada" }, 404);
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
