// TelaLivre — Legenda IA PT-BR (versao Cloudflare Workers)
// Adaptado do nuvio-ai-subtitle-addon original (Node) feito pelo agente do Igor.
// Mudancas: fetch handler (Workers), URL absoluta da legenda, cache em KV
// (binding LEGENDAS) com memoria como reserva, CORS para o Stremio web.

const MANIFEST = {
  id: "br.telalivre.legenda-ia",
  version: "1.7.2",
  name: "TelaLivre: Legenda IA PT-BR",
  description:
    "Traduz legendas em ingles para portugues do Brasil, mantendo o timing sincronizado.",
  catalogs: [],
  resources: ["subtitles"],
  types: ["movie", "series"],
  idPrefixes: ["tt", "tmdb:", "demo-"],
  behaviorHints: { configurable: false, configurationRequired: false },
};

const DEMO_SRT = {
  "demo-movie-bbb": `1
00:00:01,000 --> 00:00:04,000
Big Buck Bunny wakes up in the meadow and stretches.

2
00:00:05,000 --> 00:00:08,000
He decides to take a walk along the river.
`,
};

const memoryCache = new Map();

async function cacheGet(env, key) {
  if (env && env.LEGENDAS) return env.LEGENDAS.get(key);
  return memoryCache.get(key) || null;
}
async function cachePut(env, key, value) {
  if (env && env.LEGENDAS) await env.LEGENDAS.put(key, value);
  else memoryCache.set(key, value);
}

export async function translateLine(env, text, fetchFn = fetch) {
  const key = text.trim();
  if (!key) return text;
  const cached = await cacheGet(env, `linha:${key}`);
  if (cached) return cached;
  const email = env && env.MYMEMORY_EMAIL ? `&de=${encodeURIComponent(env.MYMEMORY_EMAIL)}` : "";
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(key)}&langpair=en|pt${email}`;
  try {
    const r = await fetchFn(url);
    const j = await r.json();
    const out = (j && j.responseData && j.responseData.translatedText) || "";
    if (out && out.trim().toLowerCase() !== key.toLowerCase()) {
      await cachePut(env, `linha:${key}`, out);
      return out;
    }
    throw new Error("MyMemory nao traduziu");
  } catch {
    // Reserva: tradutor gratuito do Google (endpoint publico, sem chave)
    try {
      const g = await fetchFn(
        `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=pt-BR&dt=t&q=${encodeURIComponent(key)}`
      );
      const gj = await g.json();
      const out = (gj && gj[0] && gj[0].map((s) => s[0]).join("")) || key;
      if (out !== key) await cachePut(env, `linha:${key}`, out);
      return out;
    } catch {
      return key; // sem rede/API fora: devolve o original, nao quebra o player
    }
  }
}

export function parseSrt(srt) {
  return srt
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => {
      const lines = b.split("\n");
      const tsIdx = lines.findIndex((l) => l.includes("-->"));
      const time = tsIdx >= 0 ? lines[tsIdx].trim() : "00:00:01,000 --> 00:00:04,000";
      const text = lines.slice(tsIdx + 1).join("\n").trim();
      return { time, text };
    });
}

export function buildSrt(blocks) {
  return blocks.map((b, i) => `${i + 1}\n${b.time}\n${b.text}`).join("\n\n") + "\n";
}

// Traduz em blocos grandes (filme inteiro em poucas chamadas, nao linha a linha)
export async function translateBatch(env, texts, fetchFn = fetch) {
  const SEP = "\n@@@\n";
  const chunks = [];
  let cur = [];
  let size = 0;
  for (const text of texts) {
    const clean = text.replace(/\n/g, " ");
    if (size + clean.length > 3500 && cur.length) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(clean);
    size += clean.length + SEP.length;
  }
  if (cur.length) chunks.push(cur);
  const chunkResults = await Promise.all(chunks.map(async (chunk) => {
    const results = [];
    const joined = chunk.join(SEP);
    let translated = null;
    try {
      const g = await fetchFn(
        `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=pt-BR&dt=t&q=${encodeURIComponent(joined)}`
      );
      const gj = await g.json();
      translated = (gj && gj[0] && gj[0].map((s) => s[0]).join("")) || null;
    } catch {}
    const parts = translated ? translated.split(/\s*@@@\s*/) : [];
    if (parts.length === chunk.length) {
      results.push(...parts.map((s) => s.trim()));
    } else {
      // bloco desalinhou: cai para linha a linha so neste bloco
      for (const line of chunk) results.push(await translateLine(env, line, fetchFn));
    }
    return results;
  }));
  return chunkResults.flat();
}

export async function translateSrt(env, srt, fetchFn = fetch) {
  const blocks = parseSrt(srt);
  const translated = await translateBatch(env, blocks.map((b) => b.text), fetchFn);
  return buildSrt(blocks.map((b, i) => ({ time: b.time, text: translated[i] || b.text })));
}



// Extrai o primeiro .srt de um .zip (metodos store e deflate)
export async function unzipSrt(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(bytes.slice(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = bytes.slice(dataStart, dataStart + compSize);
    if (/\.srt$/i.test(name)) {
      if (method === 0) return new TextDecoder().decode(data);
      if (method === 8) {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return await new Response(stream).text();
      }
    }
    offset = dataStart + compSize;
  }
  return null;
}

// Fonte principal: SubDL (chave gratuita, busca por id do filme)
export async function fetchFromSubDL(env, type, id, fetchFn = fetch) {
  if (!env || !env.SUBDL_API_KEY) return null;
  const isTmdb = id.startsWith("tmdb:");
  const parts = isTmdb ? id.slice(5).split(":") : id.split(":");
  const mainId = parts[0];
  if (!isTmdb && !/^tt\d+$/.test(mainId)) return null;
  if (isTmdb && !/^\d+$/.test(mainId)) return null;
  const params = new URLSearchParams({
    api_key: env.SUBDL_API_KEY,
    languages: "EN",
    subs_per_page: "5",
  });
  params.set(isTmdb ? "tmdb_id" : "imdb_id", mainId);
  if (type === "series" && parts[1] && parts[2]) {
    params.set("season_number", parts[1]);
    params.set("episode_number", parts[2]);
  }
  try {
    const search = await fetchFn(`https://api.subdl.com/api/v1/subtitles?${params}`);
    const found = await search.json();
    const subs = ((found && found.subtitles) || [])
      .filter((s) => !s.hi && !s.hearing_impaired)
      .sort((a, b) => (b.download_count || b.downloads || 0) - (a.download_count || a.downloads || 0));
    debugState.subdl = subs.length ? `achou:${subs.length}` : `vazio:${search.status}`;
    for (const sub of subs.slice(0, 3)) {
      if (!sub.url) continue;
      const dl = await fetchFn(`https://dl.subdl.com${sub.url}`);
      if (!dl.ok) { debugState.subdl = `download:${dl.status}`; continue; }
      const buf = await dl.arrayBuffer();
      const srt = await unzipSrt(buf);
      if (srt) { debugState.subdl = "ok"; return srt; }
      // talvez ja venha .srt direto
      const text = new TextDecoder().decode(buf);
      if (text.includes("-->")) { debugState.subdl = "ok-direto"; return text; }
    }
    return null;
  } catch (e) {
    debugState.subdl = `erro:${String(e && e.message || e)}`;
    return null;
  }
}

// Busca a legenda em ingles sozinho pelo id do filme/serie (OpenSubtitles).
// Precisa da chave do desenvolvedor em env.OPENSUBTITLES_API_KEY (segredo do Worker).
export const debugState = { etapa: "inicio", login: "-", erro: "-", subdl: "-", ultimoPedido: "-" };
export async function fetchEnglishSubtitle(env, type, id, fetchFn = fetch) {
  debugState.etapa = "sem-chave";
  if (!env || !env.OPENSUBTITLES_API_KEY) return null;
  const parts = id.split(":");
  const imdb = parts[0];
  if (!/^tt\d+$/.test(imdb)) return null;
  const params = new URLSearchParams({ imdb_id: imdb, languages: "en" });
  if (type === "series" && parts[1] && parts[2]) {
    params.set("season_number", parts[1]);
    params.set("episode_number", parts[2]);
  }
  const headers = {
    "Api-Key": env.OPENSUBTITLES_API_KEY,
    "User-Agent": "TelaLivre v1.1",
    "Content-Type": "application/json",
  };
  // Login opcional: sem ele, o download gratis e so 5/dia por endereco
  // (e o da Cloudflare e compartilhado). Com usuario/senha nos segredos,
  // usa a cota da conta.
  if (env.OPENSUBTITLES_USERNAME && env.OPENSUBTITLES_PASSWORD) {
    try {
      const login = await fetchFn("https://api.opensubtitles.com/api/v1/login", {
        method: "POST",
        headers,
        body: JSON.stringify({
          username: env.OPENSUBTITLES_USERNAME,
          password: env.OPENSUBTITLES_PASSWORD,
        }),
      });
      const lj = await login.json();
      debugState.login = lj && lj.token ? "ok" : `falhou:${login.status}:${(lj && lj.message) || ""}`;
      if (lj && lj.token) headers["Authorization"] = `Bearer ${lj.token}`;
    } catch {}
  }
  try {
    const search = await fetchFn(
      `https://api.opensubtitles.com/api/v1/subtitles?${params}`,
      { headers }
    );
    const found = await search.json();
    const fileIds = ((found && found.data) || [])
      .map((d) => d && d.attributes && d.attributes.files && d.attributes.files[0] && d.attributes.files[0].file_id)
      .filter(Boolean)
      .slice(0, 3);
    debugState.etapa = fileIds.length ? "achou-legenda" : `busca-vazia:${search.status}`;
    if (!fileIds.length) return null;
    for (const fileId of fileIds) {
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        if (tentativa) await new Promise((r) => setTimeout(r, 3000));
        const dl = await fetchFn("https://api.opensubtitles.com/api/v1/download", {
          method: "POST",
          headers,
          body: JSON.stringify({ file_id: fileId }),
        });
        const dlText = await dl.text();
        let dlJson = null;
        try { dlJson = JSON.parse(dlText); } catch {}
        debugState.etapa = dlJson && dlJson.link ? "download-ok"
          : `download-recusado:${dl.status}:${dlText.slice(0, 120).replace(/\s+/g, " ")}`;
        if (dlJson && dlJson.link) {
          const file = await fetchFn(dlJson.link);
          if (file.ok) return await file.text();
        }
        if (dl.status !== 503 && dl.status !== 429) break;
      }
    }
    return null;
  } catch (e) {
    debugState.erro = String(e && e.message || e);
    return null;
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "cache-control": "no-store",
    },
  });
}

export async function handle(request, env = {}, fetchFn = fetch) {
  const url = new URL(request.url);
  const p = url.pathname;

  if (p === "/manifest.json") return json(MANIFEST);
  if (p === "/debug") {
    const viaSubDL = await fetchFromSubDL(env, "movie", "tt1375666", fetchFn);
    if (!viaSubDL) await fetchEnglishSubtitle(env, "movie", "tt1375666", fetchFn);
    return json(debugState);
  }

  if (p === "/") {
    return new Response(
      "TelaLivre — Legenda IA PT-BR rodando!\n\nInstale no Stremio/Nuvio: " +
        `${url.origin}/manifest.json\n`,
      { headers: { "content-type": "text/plain; charset=utf-8" } }
    );
  }

  // /subtitle/{tipo}/{id}.json?src=<url da legenda em ingles>
  const m = p.match(/^\/subtitles?\/([a-z]+)\/([^/]+)\/?.*\.json$/);
  if (m) debugState.ultimoPedido = p;
  if (m) {
    const id = decodeURIComponent(m[2]);
    const src = url.searchParams.get("src");
    const canAutoFetch = (env.OPENSUBTITLES_API_KEY || env.SUBDL_API_KEY) && /^(tt\d+|tmdb:\d+)/.test(id);
    if (!src && !DEMO_SRT[id] && !canAutoFetch) return json({ subtitles: [] });
    const fileUrl =
      `${url.origin}/subtitle-file/${encodeURIComponent(id)}.por.srt` +
      (src ? `?src=${encodeURIComponent(src)}` : "");
    return json({ subtitles: [{ id: `${id}.por`, lang: "por", url: fileUrl }] });
  }

  // /subtitle-file/{id}.por.srt?src=...
  const f = p.match(/^\/subtitle-file\/([^/]+)\.por\.srt$/);
  if (f) {
    const id = decodeURIComponent(f[1]);
    const src = url.searchParams.get("src");
    const cacheKey = `srt:${id}|${src || "demo"}`;
    const cached = await cacheGet(env, cacheKey);
    if (cached) {
      return new Response(cached, {
        headers: { "content-type": "text/plain; charset=utf-8", "access-control-allow-origin": "*" },
      });
    }
    let en = DEMO_SRT[id];
    if (!en && !src) {
      const type = id.includes(":") ? "series" : "movie";
      en = (await fetchFromSubDL(env, type, id, fetchFn)) ||
           (await fetchEnglishSubtitle(env, type, id, fetchFn));
    }
    if (src) {
      try {
        const r = await fetchFn(src);
        if (r.ok) en = await r.text();
      } catch {}
    }
    if (!en) return new Response("legenda nao encontrada", { status: 404 });
    const pt = await translateSrt(env, en, fetchFn);
    await cachePut(env, cacheKey, pt);
    return new Response(pt, {
      headers: { "content-type": "text/plain; charset=utf-8", "access-control-allow-origin": "*" },
    });
  }

  return json({ error: "Rota nao encontrada" }, 404);
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
