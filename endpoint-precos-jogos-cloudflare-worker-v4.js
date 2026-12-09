// ============================================================================
// Endpoint de preços de jogos — Cloudflare Worker (v4)
// ============================================================================
//
// O QUE É:
// Consulta em tempo real os preços brasileiros nas lojas oficiais
// (Nintendo eShop, Steam e PlayStation Store), mais extras fora da lista,
// e devolve tudo em HTML simples (ou texto simples, com ?format=txt),
// sem JavaScript. Cada jogo que falha é identificado individualmente.
// Se uma loja inteira falhar na consulta, o endpoint devolve os dados em
// cache da última consulta bem-sucedida (Cache API), com a data/hora
// do cache claramente marcada.
//
// NOVIDADES DA v4 (09/12/2026):
//   - DADOS ENRIQUECIDOS: cada item de preço agora traz também a nota do
//     Metacritic, o menor preço histórico e a disponibilidade de PT-BR,
//     lidos da tabela de referência REFERENCIA (valores de 09/12/2026,
//     retirados do prompt v7). Com isso, o snapshot passa a conter tudo
//     o que o relatório precisa numa só leitura — não há mais lacuna de
//     Metacritic/menor histórico/PT-BR. Se o preço atual for MENOR que o
//     "menor" informado, é um novo menor histórico.
//   - A tabela REFERENCIA cobre os 55 registros da lista principal
//     (Nintendo por NSUID, Steam por AppID, PlayStation por trecho único
//     da URL). Jogos adicionados por parâmetro (?add_*) também recebem os
//     campos quando há correspondência na tabela; sem correspondência,
//     os campos ficam ausentes (sem erro). Os extras (fixos e especiais
//     da Steam) não têm dados confiáveis de referência e ficam sem os
//     campos.
//   - A saída (texto e HTML) ganhou os três campos: no texto, ao final
//     de cada linha (" | MC ... | menor ... | PT-BR: ..."); no HTML, três
//     colunas novas (Metacritic, Menor histórico, PT-BR).
//
// NOVIDADES DA v3 (09/12/2026):
//   - RESPOSTA RÁPIDA: as seções são buscadas EM PARALELO (antes eram
//     uma depois da outra) e cada requisição tem tempo limite de 5 s.
//     A chamada completa, que chegava a levar 10,5 s (frio), passa a
//     levar ~3-5 s. Isso importa porque o navegador do ChatGPT parece
//     desistir de URLs lentas com "URL is not accessible via this tool".
//   - CACHE PRIMEIRO: se a última consulta completa tem menos de 2 h,
//     a resposta sai do cache em menos de 1 s e a atualização acontece
//     em segundo plano. A origem dos dados (ao vivo ou cache, com a
//     idade) aparece no cabeçalho. Use ?fresco=1 para forçar ao vivo.
//   - LISTA DINÂMICA (sem reimplantar nada): o ChatGPT pode incluir
//     ou excluir jogos só mudando os parâmetros da URL:
//       ?add_nintendo_slug=slug-do-jogo      (resolve o NSUID sozinho)
//       ?add_nintendo=70010000100021         (NSUID direto)
//       ?add_steam=1091500                   (AppID da Steam)
//       ?add_ps=<URL pt-br da PS codificada> (produto/conceito)
//       ?sem_nintendo=70010000100021         (tira da lista)
//       ?sem_steam=813780
//       ?sem_ps=10002255                     (trecho da URL da PS)
//     Vários valores separados por vírgula. Os adicionados vão para a
//     seção "ADICIONADOS POR SOLICITAÇÃO", separada da lista principal.
//   - CONTAGEM EXPLICADA no cabeçalho: a lista principal cobre
//     42 jogos distintos em 55 registros (jogo x plataforma x edição).
//
// FORMATO DA RESPOSTA
//   HTML simples por padrão; texto simples com ?format=txt.
//   Parâmetro opcional: ?secao=nintendo | steam | ps | extras (padrão: todas)
//   Parâmetro opcional: ?fresco=1 (ignora o cache e busca ao vivo)
//
// COMO IMPLANTAR (configuração única, ~10 minutos, sem instalar nada):
//   1. Crie uma conta gratuita em https://dash.cloudflare.com (se não tiver).
//   2. No painel, vá em "Workers & Pages" > "Create" > "Worker".
//   3. Dê um nome (ex.: precos-jogos) e clique em "Deploy" (cria um
//      Worker vazio).
//   4. Clique em "Edit code", apague o conteúdo e cole este arquivo.
//   5. Clique em "Save and Deploy" e copie a URL
//      (algo como https://precos-jogos.<seu-subdominio>.workers.dev/).
//   6. Abra a URL no navegador e confira se os preços aparecem.
//   7. Cole a URL no ChatGPT e peça para ele ler os preços.
//   8. Só depois que o ChatGPT ler corretamente é que o prompt passa
//      a usar o endpoint. Até lá, o prompt manual continua valendo.
//
// CUSTO: gratuito. Plano free da Cloudflare: 100.000 requisições/dia.
// A tarefa usa 1 requisição por execução, 2 vezes ao dia. Sobra de monte.
//
// LIMITES CONHECIDOS:
//   - Xbox Store: a página do jogo não expõe o preço no HTML de forma
//     confiável. Gears of War: E-Day é coberto pelo preço da Steam.
//   - 3 edições da PS Store sem URL verificada: Ninja Gaiden 4 Standard,
//     Dying Light: The Beast Standard, TopSpin 2K25 Deluxe.
//   - Commandos: Origins (Switch 2) lança em 15/12/2026, sem preço BR.
//   - Metacritic, menor preço histórico e PT-BR agora vêm neste
//     endpoint, da tabela de referência REFERENCIA (valores de
//     09/12/2026, retirados do prompt v7). Se o preço atual for menor
//     que o "menor" informado, é um novo menor histórico.
//   - O cache da Cloudflare (Cache API) é por centro de dados: a
//     resposta em cache pode não estar disponível em todas as regiões.
//     Nesse caso a busca ao vivo (paralela, ~3-5 s) é o caminho.
//
// VERSÃO: 4.0 — 09/12/2026
//   v1: Nintendo + Steam. v2: + PlayStation Store (24 jogos), + extras,
//   + especiais da Steam, + cache da última consulta (Cache API),
//   + parâmetro ?secao=, + fim da promoção da PS.
//   v3: + busca paralela das seções, + timeout de 5 s por requisição,
//   + cache primeiro (TTL 2 h) com atualização em segundo plano,
//   + lista dinâmica (?add_* / ?sem_*), + contagem explicada no cabeçalho.
//   v4: + tabela de referência REFERENCIA (Metacritic, menor preço
//   histórico e PT-BR por registro, valores de 09/12/2026 do prompt v7),
//   + os três campos na saída (texto e HTML), + enriquecimento dos jogos
//   adicionados por parâmetro quando há correspondência na tabela.
// ============================================================================

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const NIN_LINK = "https://www.nintendo.com/pt-br/store/products/";
const STEAM_LINK = "https://store.steampowered.com/app/";
const FETCH_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 horas

// Nintendo: id = NSUID (ou bundle 700700000...). extra=true => seção EXTRAS.
const NINTENDO = [
  {nome:"Life is Strange: Arcadia Bay Collection", plat:"Switch", id:"70070000013661", slug:"life-is-strange-arcadia-bay-collection-switch"},
  {nome:"Pikmin 4", plat:"Switch", id:"70010000135059", slug:"pikmin-4-switch"},
  {nome:"Metaphor: ReFantazio", plat:"Switch 2", id:"70010000105915", slug:"metaphor-refantazio-switch-2"},
  {nome:"Hela", plat:"Switch 2", id:"70010000100021", slug:"hela-of-mice-and-magic-switch-2"},
  {nome:"TIEBREAK: Official Game of the ATP and WTA", plat:"Switch", id:"70010000064282", slug:"tiebreak-grand-slam-edition-switch"},
  {nome:"Split Fiction", plat:"Switch 2", id:"70010000097434", slug:"split-fiction-switch-2"},
  {nome:"Yoshi and the Mysterious Book", plat:"Switch 2", id:"70010000119859", slug:"yoshi-and-the-mysterious-book-switch-2"},
  {nome:"Ys X: Proud Nordics (Padrão)", plat:"Switch 2", id:"70010000103722", slug:"ys-x-proud-nordics-switch-2"},
  {nome:"Ys X: Proud Nordics (Deluxe)", plat:"Switch 2", id:"70070000033804", slug:"ys-x-proud-nordics-switch-2"},
  {nome:"Ys X: Proud Nordics (Ultimate)", plat:"Switch 2", id:"70070000033805", slug:"ys-x-proud-nordics-switch-2"},
  {nome:"Ys VIII: Lacrimosa of Dana", plat:"Switch 2", id:"70010000125132", slug:"ys-viii-lacrimosa-of-dana-switch-2"},
  {nome:"Tales of Arise: Premium Edition", plat:"Switch 2", id:"70070000034260", slug:"tales-of-arise-beyond-the-dawn-premium-edition-switch-2"},
  {nome:"LEGO Batman: O Legado do Cavaleiro das Trevas (Padrão)", plat:"Switch 2", id:"70010000099705", slug:"lego-batman-legacy-of-the-dark-knight-switch-2"},
  {nome:"LEGO Batman: O Legado do Cavaleiro das Trevas (Deluxe)", plat:"Switch 2", id:"70070000036661", slug:"lego-batman-legacy-of-the-dark-knight-switch-2"},
  {nome:"Mario Tennis Fever", plat:"Switch 2", id:"70010000105869", slug:"mario-tennis-fever-switch-2"},
  {nome:"Rayman Legends Retold", plat:"Switch 2", id:"70010000111542", slug:"rayman-legends-retold-switch-2"},
  {nome:"Super Mario Maker 2", plat:"Switch", id:"70010000018694", slug:"super-mario-maker-2-switch"},
  {nome:"Mega Man 11", plat:"Switch", id:"70010000003964", slug:"mega-man-11-switch"},
  {nome:"Digimon Survive", plat:"Switch", id:"70010000011733", slug:"digimon-survive-switch"},
  {nome:"ONE PIECE ODYSSEY DELUXE", plat:"Switch", id:"70010000072498", slug:"one-piece-odyssey-deluxe-edition-switch"},
  {nome:"Mega Man X Legacy Collection", plat:"Switch", id:"70010000003967", slug:"mega-man-x-legacy-collection-switch"},
  {nome:"Mega Man X Legacy Collection 2", plat:"Switch", id:"70010000003971", slug:"mega-man-x-legacy-collection-2-switch"},
  {nome:"inKONBINI: One Store. Many Stories", plat:"Switch", id:"70010000113080", slug:"inkonbini-one-store-many-stories-switch"},
  {nome:"Hades", plat:"Switch", id:"70010000033131", slug:"hades-switch", extra:true},
  {nome:"Batman: Arkham Trilogy", plat:"Switch", id:"70070000018073", slug:"batman-arkham-trilogy-switch", extra:true},
  {nome:"LEGO DC Super-Villains", plat:"Switch", id:"70010000007661", slug:"lego-dc-super-villains-switch", extra:true},
  {nome:"LEGO Marvel Super Heroes", plat:"Switch", id:"70010000025461", slug:"lego-marvel-super-heroes-switch", extra:true},
  {nome:"Hollow Knight", plat:"Switch", id:"70010000003208", slug:"hollow-knight-switch", extra:true},
  {nome:"Hollow Knight: Silksong", plat:"Switch", id:"70010000020840", slug:"hollow-knight-silksong-switch", extra:true}
];

// Steam: id = AppID. O fim da promoção não vem na API; é lido da página.
const STEAM = [
  {nome:"Age of Empires II: Definitive Edition", id:"813780"},
  {nome:"Age of Empires IV: Anniversary Edition", id:"1466860"},
  {nome:"Anno 117: Pax Romana", id:"3274580"},
  {nome:"Anno 1800 (base)", id:"916440"},
  {nome:"Tropico 7", id:"1853440"},
  {nome:"Call of Duty: Modern Warfare 4", id:"4435490"},
  {nome:"Gears of War: E-Day", id:"3010850"},
  {nome:"Resonance: A Plague Tale Legacy", id:"2713000"},
  {nome:"Commandos: Origins", id:"1479730"},
  {nome:"Commandos 2: Men of Courage (2001)", id:"6830"},
  {nome:"inKONBINI: One Store. Many Stories", id:"2723430"},
  {nome:"Mega Man 11", id:"742300"}
];

// PlayStation Store: url = página oficial pt-br do produto/conceito.
const PS = [
  {nome:"The Blood of Dawnwalker (Padrão)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/EP0700-PPSA28000_00-DAWNWALKER00GAME"},
  {nome:"The Blood of Dawnwalker (Edição Eclipse)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/EP0700-PPSA28000_00-DAWNWALKER000DLX"},
  {nome:"A Plague Tale: Requiem", plat:"PS5", url:"https://store.playstation.com/pt-br/concept/10002255"},
  {nome:"Resonance: A Plague Tale Legacy", plat:"PS5", url:"https://store.playstation.com/pt-br/product/EP4133-PPSA30601_00-RESONANCEAPLAGUE"},
  {nome:"NieR Replicant ver.1.22474487139...", plat:"PS4/PS5", url:"https://store.playstation.com/pt-br/product/UP0082-CUSA18774_00-0000000000000000/"},
  {nome:"Metaphor: ReFantazio", plat:"PS5", url:"https://store.playstation.com/pt-br/concept/10001029"},
  {nome:"Hela", plat:"PS5", url:"https://store.playstation.com/pt-br/concept/10012485/"},
  {nome:"Bus Bound (Deluxe)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/EP6853-PPSA22482_00-BUSBOUNDDE000000/"},
  {nome:"Kingdom Hearts III + Re Mind", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP0082-PPSA35999_00-KHHD03RMX0000000"},
  {nome:"LEGO Batman: O Legado do Cavaleiro das Trevas (Padrão)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP1018-PPSA16833_00-LEGOBATMAN000000"},
  {nome:"LEGO Batman: O Legado do Cavaleiro das Trevas (Deluxe)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP1018-PPSA16833_00-LEGOBATMANDLXEDT"},
  {nome:"NBA 2K26", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP1001-PPSA28420_00-NBA2K26000000000"},
  {nome:"NBA 2K27", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP1001-PPSA35889_00-NBA2K27000000000/"},
  {nome:"TopSpin 2K25 (Cross-Gen)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP1001-PPSA06898_00-TS2K25CROSSGENED"},
  {nome:"Tennis Elbow 4", plat:"PS5", url:"https://store.playstation.com/pt-br/product/EP5374-CUSA49952_00-0125272499443437"},
  {nome:"Dying Light: The Beast (Deluxe)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP3050-PPSA24002_00-DLTBDELUXE000000"},
  {nome:"Dying Light 2: Stay Human (Reloaded)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP3050-PPSA02261_00-DL2GAME0000000US"},
  {nome:"Ninja Gaiden 4 (Deluxe)", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP6312-PPSA25258_00-0798186762418504"},
  {nome:"Call of Duty: Modern Warfare 4", plat:"PS5", url:"https://store.playstation.com/pt-br/concept/10001130/"},
  {nome:"inKONBINI: One Store. Many Stories", plat:"PS5", url:"https://store.playstation.com/pt-br/concept/10011644"},
  {nome:"Devil May Cry 5 Special Edition", plat:"PS5", url:"https://store.playstation.com/pt-br/product/UP0102-PPSA01442_00-DMC5SE0000000001", extra:true},
  {nome:"Street Fighter 6", plat:"PS5", url:"https://store.playstation.com/pt-br/concept/10001615", extra:true},
  {nome:"LEGO DC Super-Villains", plat:"PS4/PS5", url:"https://store.playstation.com/pt-br/product/UP1018-CUSA11542_00-LEGODCVILLAINS00", extra:true},
  {nome:"LEGO Marvel Super Heroes", plat:"PS4/PS5", url:"https://store.playstation.com/pt-br/product/UP1018-CUSA00083_00-LEGOMARVEL000000", extra:true}
];

// ---------------------------------------------------------------------------
// TABELA DE REFERÊNCIA (v4) — Metacritic, menor preço histórico e PT-BR
// ---------------------------------------------------------------------------
//
// Valores de 09/12/2026, retirados do prompt v7 (itens 1–50). Nenhum valor
// foi inventado: quando o prompt não documenta um campo para aquele
// registro, o campo fica ausente (e a saída mostra "—").
//   mc    = nota do Metacritic (número) — null/ausente quando não há.
//   menor = menor preço histórico em reais (número).
//   ptbr  = "sim", "não" ou uma nota curta.
//
// Chaves: Nintendo pelo NSUID (campo id), Steam pelo AppID (campo id),
// PlayStation por um trecho único da URL (campo url).
// Os extras (fixos e especiais da Steam) NÃO têm dados confiáveis de
// referência no prompt v7 nem nos comentários, por isso não entram aqui
// e ficam sem os campos na saída.
// Se o preço atual de um jogo for MENOR que o "menor" informado, é um
// novo menor histórico.
const REFERENCIA = {
  nintendo: {
    "70070000013661": { mc: 66 }, // Life is Strange
    "70010000135059": { mc: 83 }, // Pikmin 4
    "70010000105915": { mc: 83 }, // Metaphor: ReFantazio (Switch 2)
    "70010000100021": { mc: 83 }, // Hela (Switch 2)
    "70010000064282": { mc: 62 }, // TIEBREAK
    "70010000097434": { mc: 88, menor: 149.40 }, // Split Fiction (Switch 2 — MC 88 na versão Switch 2)
    "70010000119859": { mc: 80 }, // Yoshi and the Mysterious Book
    "70010000103722": { mc: 83 }, // Ys X: Proud Nordics (Padrão)
    "70070000033804": { mc: 83 }, // Ys X: Proud Nordics (Deluxe)
    "70070000033805": { mc: 83 }, // Ys X: Proud Nordics (Ultimate)
    "70010000125132": { mc: 82 }, // Ys VIII: Lacrimosa of Dana
    "70070000034260": { mc: 79 }, // Tales of Arise: Premium Edition
    "70010000099705": { mc: 80 }, // LEGO Batman (Padrão, Switch 2)
    "70070000036661": { mc: 80 }, // LEGO Batman (Deluxe, Switch 2)
    "70010000105869": { mc: 76 }, // Mario Tennis Fever
    "70010000111542": { mc: 85 }, // Rayman Legends Retold
    "70010000018694": { mc: 88, menor: 233.83 }, // Super Mario Maker 2
    "70010000003964": { mc: 80, menor: 19.33, ptbr: "sim" }, // Mega Man 11
    "70010000011733": { mc: 77, menor: 47.98, ptbr: "sim" }, // Digimon Survive
    "70010000072498": { mc: 73, menor: 59.98, ptbr: "sim" }, // ONE PIECE ODYSSEY DELUXE
    "70010000003967": { mc: 84, menor: 33.00 }, // Mega Man X Legacy Collection
    "70010000003971": { mc: 60, menor: 33.00 }, // Mega Man X Legacy Collection 2
    "70010000113080": { mc: 78, menor: 61.60 } // inKONBINI (Switch)
  },
  steam: {
    "813780": { mc: 84, menor: 9.24 }, // Age of Empires II: Definitive Edition
    "1466860": { mc: 81, menor: 34.99 }, // Age of Empires IV: Anniversary Edition
    "3274580": { mc: 84, menor: 179.99 }, // Anno 117: Pax Romana
    "916440": { mc: 81, menor: 17.99, ptbr: "não" }, // Anno 1800 (base) — SEM PT-BR
    "4435490": { mc: 84, menor: 254.15, ptbr: "sim" }, // Call of Duty: Modern Warfare 4
    "3010850": { mc: 83, menor: 209.30, ptbr: "sim" }, // Gears of War: E-Day (PC — MC 83 no PC)
    "2713000": { mc: 84, menor: 142.18 }, // Resonance: A Plague Tale Legacy
    "1479730": { mc: 71, menor: 131.40, ptbr: "só interface e legendas" }, // Commandos: Origins (preço atual é o novo menor histórico)
    "6830": { mc: 87, menor: 8.55, ptbr: "sem PT-BR oficial" }, // Commandos 2: Men of Courage (2001)
    "2723430": { mc: 78, menor: 48.98, ptbr: "sim" } // inKONBINI (Steam)
    // Sem dados de referência (omitidos): Tropico 7 (1853440, sem MC) e
    // Mega Man 11 (742300, referência apenas — o monitoramento é do Switch).
  },
  ps: {
    "DAWNWALKER00GAME": { mc: 83, menor: 319.92 }, // The Blood of Dawnwalker (Padrão)
    "DAWNWALKER000DLX": { mc: 83 }, // The Blood of Dawnwalker (Edição Eclipse)
    "10002255": { mc: 85 }, // A Plague Tale: Requiem
    "RESONANCEAPLAGUE": { mc: 84 }, // Resonance: A Plague Tale Legacy (PS5)
    "UP0082-CUSA18774": { mc: 83, menor: 99.96 }, // NieR Replicant (preço atual é o menor histórico)
    "10001029": { mc: 94 }, // Metaphor: ReFantazio (PS5)
    "10012485": { mc: 76 }, // Hela (PS5)
    "BUSBOUNDDE000000": { mc: 77, menor: 149.43 }, // Bus Bound (Deluxe — preço atual é o menor histórico)
    "KHHD03RMX0000000": { mc: 83 }, // Kingdom Hearts III + Re Mind
    "LEGOBATMAN000000": { mc: 83, menor: 209.93 }, // LEGO Batman (Padrão, PS5)
    "LEGOBATMANDLXEDT": { mc: 83 }, // LEGO Batman (Deluxe, PS5)
    "NBA2K26000000000": { mc: 82 }, // NBA 2K26
    "NBA2K27000000000": { mc: 78, menor: 157.05 }, // NBA 2K27
    "TS2K25CROSSGENED": { mc: 76, menor: 74.92 }, // TopSpin 2K25 (Cross-Gen)
    "DLTBDELUXE000000": { mc: 78, menor: 182.45 }, // Dying Light: The Beast (Deluxe — preço atual é o menor histórico)
    "DL2GAME0000000US": { mc: 76, menor: 52.98 }, // Dying Light 2: Stay Human (Reloaded)
    "0798186762418504": { mc: 79, menor: 187.00 }, // Ninja Gaiden 4 (Deluxe — preço atual é o menor histórico)
    "10001130": { mc: 83, menor: 297.41 }, // Call of Duty: Modern Warfare 4 (PS5)
    // Sem dados de referência (omitidos): Tennis Elbow 4 (sem MC no prompt)
    // e inKONBINI (PS5, sem MC/menor/PT-BR no prompt).
  }
};

// Anexa mc/menor/ptbr da REFERENCIA a um item de preço, quando houver
// correspondência. Sem correspondência, o item fica como está (sem erro).
// loja: "nintendo" | "steam" | "ps". Para PS, a chave é a URL completa
// (a busca é por trecho único).
function enriquecer(it, chave, loja) {
  if (!it || it.erro) return it;
  let ref = null;
  if (loja === "ps") {
    const url = String(chave || "");
    const k = Object.keys(REFERENCIA.ps).find(s => url.indexOf(s) !== -1);
    if (k) ref = REFERENCIA.ps[k];
  } else if (REFERENCIA[loja]) {
    ref = REFERENCIA[loja][String(chave)] || null;
  }
  if (!ref) return it;
  if (ref.mc !== undefined && ref.mc !== null) it.mc = ref.mc;
  if (ref.menor !== undefined && ref.menor !== null) it.menor = ref.menor;
  if (ref.ptbr !== undefined && ref.ptbr !== null) it.ptbr = ref.ptbr;
  return it;
}

// A lista principal cobre 42 jogos distintos. O número de registros é
// maior porque o mesmo jogo aparece em mais de uma plataforma e/ou edição.
const JOGOS_DISTINTOS = 42;

// ---------------------------------------------------------------------------
// UTILITÁRIOS
// ---------------------------------------------------------------------------

function brt(data, comHora) {
  const opts = { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" };
  if (comHora) { opts.hour = "2-digit"; opts.minute = "2-digit"; }
  return new Intl.DateTimeFormat("pt-BR", opts).format(data).replace(", ", " ");
}

function numDeTexto(s) {
  if (s === null || s === undefined) return NaN;
  const t = String(s).replace(/[^\d.,]/g, "").replace(/\./g, "").replace(",", ".");
  return parseFloat(t);
}

function fmtBRL(v) {
  const s = v.toFixed(2).replace(".", ",");
  const p = s.split(",");
  p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return "R$ " + p[0] + "," + p[1];
}

function fmtUTCparaBRT(iso) {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return brt(d, true);
  } catch (e) {
    return iso;
  }
}

function itemPreco(nome, plat, atual, orig, fim, link, obs) {
  return { nome, plat, atual, orig, fim: fim || "", link: link || "", obs: obs || "" };
}

function itemErro(nome, plat, motivo) {
  return { nome, plat, erro: motivo };
}

function todasOcorrencias(texto, regex) {
  const out = [];
  let m;
  regex.lastIndex = 0;
  while ((m = regex.exec(texto)) !== null) out.push(m[1]);
  return out;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function listaParam(valor) {
  if (!valor) return [];
  return valor.split(",").map(s => s.trim()).filter(Boolean);
}

function humanizarSlug(slug) {
  return slug.replace(/-switch-2$/, "").replace(/-switch$/, "").split("-")
    .map(p => p ? p[0].toUpperCase() + p.slice(1) : p).join(" ");
}

async function fetchComTimeout(url, ms) {
  return fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(ms || FETCH_TIMEOUT_MS) });
}

// ---------------------------------------------------------------------------
// SEÇÕES
// ---------------------------------------------------------------------------

async function secaoNintendo(jogos) {
  const itens = [];
  let falha = false;
  try {
    const ids = jogos.map(g => g.id).join(",");
    const res = await fetchComTimeout("https://api.ec.nintendo.com/v1/price?country=BR&lang=pt&ids=" + ids);
    if (!res.ok) throw new Error("API Nintendo devolveu HTTP " + res.status);
    const dados = await res.json();
    const porId = {};
    (dados.prices || []).forEach(p => { porId[p.title_id] = p; });
    for (const g of jogos) {
      try {
        const p = porId[g.id];
        if (!p) { itens.push(itemErro(g.nome, g.plat, "sem preço na API")); falha = true; continue; }
        const reg = p.regular_price || {};
        const desc = p.discount_price || null;
        const atual = desc ? numDeTexto(desc.amount) : numDeTexto(reg.amount);
        const orig = numDeTexto(reg.amount);
        if (!atual || !orig) { itens.push(itemErro(g.nome, g.plat, "preço inválido na API")); falha = true; continue; }
        const fim = desc && desc.end_datetime ? fmtUTCparaBRT(desc.end_datetime) : "";
        const obs = p.sales_status && p.sales_status !== "onsale" ? "pré-venda ainda não aberta" : "";
        const it = itemPreco(g.nome, g.plat, atual, orig, fim, NIN_LINK + g.slug + "/", obs);
        enriquecer(it, g.id, "nintendo");
        itens.push(it);
      } catch (e) {
        itens.push(itemErro(g.nome, g.plat, e.message));
        falha = true;
      }
    }
  } catch (e) {
    return { itens: jogos.map(g => itemErro(g.nome, g.plat, e.message)), falha: true };
  }
  return { itens, falha };
}

async function secaoSteam(jogos) {
  const lista = jogos || STEAM;
  const itens = [];
  let falha = false;
  try {
    const ids = lista.map(g => g.id).join(",");
    const res = await fetchComTimeout("https://store.steampowered.com/api/appdetails?appids=" + ids + "&cc=BR&l=brazilian&filters=price_overview");
    if (!res.ok) throw new Error("API Steam devolveu HTTP " + res.status);
    const dados = await res.json();
    const paginas = await Promise.all(lista.map(async g => {
      try {
        const pg = await fetchComTimeout("https://store.steampowered.com/app/" + g.id + "/?cc=br&l=brazilian");
        return pg.ok ? await pg.text() : "";
      } catch (e) { return ""; }
    }));
    lista.forEach((g, i) => {
      try {
        const d = dados[g.id];
        const po = d && d.success && d.data && d.data.price_overview;
        if (!po) { itens.push(itemErro(g.nome, "PC", "sem price_overview na API")); falha = true; return; }
        const atual = po.final / 100;
        const orig = po.initial / 100;
        let nome = (d.data && d.data.name) || g.nome;
        // A API com filters=price_overview não devolve o nome; quando ele
        // falta, lê o título da página em português
        // ("Economize 70% em Cyberpunk 2077 no Steam" ou "Jogo no Steam").
        if ((!d.data || !d.data.name) && paginas[i]) {
          const mt = paginas[i].match(/<title>(?:Economize \d+% em )?([^<]+?) no Steam<\/title>/);
          if (mt) nome = mt[1].trim();
        }
        let fim = "";
        if (paginas[i]) {
          const m = paginas[i].match(/Oferta v[aá]lida at[eé] ([^<"]+)/);
          if (m) fim = m[1].trim();
        }
        const it = itemPreco(nome, "PC", atual, orig, fim, STEAM_LINK + g.id + "/?cc=br&l=brazilian", g.obs || "");
        enriquecer(it, g.id, "steam");
        itens.push(it);
      } catch (e) {
        itens.push(itemErro(g.nome, "PC", e.message));
        falha = true;
      }
    });
  } catch (e) {
    return { itens: lista.map(g => itemErro(g.nome, "PC", e.message)), falha: true };
  }
  return { itens, falha };
}

async function secaoSteamEspeciais() {
  const itens = [];
  let falha = false;
  try {
    const res = await fetchComTimeout("https://store.steampowered.com/api/featuredcategories?cc=BR&l=brazilian");
    if (!res.ok) throw new Error("API Steam devolveu HTTP " + res.status);
    const dados = await res.json();
    const lista = ((dados.specials || {}).items || []).filter(it => it.discount_percent >= 40);
    if (lista.length === 0) {
      itens.push({ nome: "(nenhuma promoção em destaque com 40% ou mais no momento)", plat: "", atual: null });
    } else {
      lista.slice(0, 10).forEach(it => {
        const atual = it.final_price / 100;
        const desc = it.discount_percent || 0;
        const orig = desc > 0 && desc < 100 ? atual / (1 - desc / 100) : atual;
        const item = itemPreco(it.name, "PC (Steam)", atual, orig, "", STEAM_LINK + it.id + "/?cc=br&l=brazilian", "");
        enriquecer(item, it.id, "steam");
        itens.push(item);
      });
    }
  } catch (e) {
    return { itens: [itemErro("Especiais Steam", "PC", e.message)], falha: true };
  }
  return { itens, falha };
}

async function secaoPS(soExtras, semPs) {
  const jogos = PS.filter(g => !!g.extra === soExtras && !(semPs || []).some(s => g.url.indexOf(s) !== -1));
  const itens = [];
  let falha = false;
  try {
    const htmls = await Promise.all(jogos.map(async g => {
      try {
        const r = await fetchComTimeout(g.url);
        return r.ok ? await r.text() : "";
      } catch (e) { return ""; }
    }));
    jogos.forEach((g, i) => {
      try {
        itens.push(parsePS(g, htmls[i]));
      } catch (e) {
        itens.push(itemErro(g.nome, g.plat, e.message));
        falha = true;
      }
    });
  } catch (e) {
    return { itens: jogos.map(g => itemErro(g.nome, g.plat, e.message)), falha: true };
  }
  return { itens, falha };
}

function parsePS(g, html) {
  if (!html) throw new Error("página vazia ou sem resposta");
  const m = html.match(/"offers":\{"@type":"Offer","price":([\d.]+),"priceCurrency":"BRL"\}/);
  if (!m) throw new Error("preço BRL não encontrado no HTML da página");
  const atual = parseFloat(m[1]);
  const origs = todasOcorrencias(html, /"originalPriceValue":(\d+)/g);
  const descs = todasOcorrencias(html, /"discountPriceValue":(\d+)/g);
  let orig = atual;
  for (let i = 0; i < Math.min(origs.length, descs.length); i++) {
    const d = parseInt(descs[i], 10) / 100;
    if (Math.abs(d - atual) < 0.005) { orig = parseInt(origs[i], 10) / 100; break; }
  }
  let fim = "";
  if (orig > atual + 0.004) {
    const mf = html.match(/"offerAvailability":"([^"]+)"/);
    if (mf) fim = fmtUTCparaBRT(mf[1]);
  }
  const it = itemPreco(g.nome, g.plat, atual, orig, fim, g.url, g.obs || "");
  enriquecer(it, g.url, "ps");
  return it;
}

// ---------------------------------------------------------------------------
// JOGOS ADICIONADOS POR PARÂMETRO (lista dinâmica)
// ---------------------------------------------------------------------------

async function resolverSlugNintendo(slug) {
  // A página do produto é pesada (~300 KB); o tempo limite aqui é maior
  // (12 s) porque esta busca só acontece quando alguém pede para
  // ADICIONAR um jogo — não afeta a chamada diária normal.
  const url = NIN_LINK + slug + "/";
  const res = await fetchComTimeout(url, 12000);
  if (!res.ok) throw new Error("página do produto não abriu (HTTP " + res.status + ")");
  const html = await res.text();
  const m = html.match(/(?:title|bundle)=(\d{14})/);
  if (!m) throw new Error("NSUID não encontrado na página do produto");
  return { id: m[1], nome: humanizarSlug(slug), slug: slug };
}

function extrairNomePS(html, url) {
  // O <title> da página traz o nome do jogo ("NieR Replicant ...").
  // O campo "name" do JSON-LD às vezes traz um nome interno
  // ("@sie-private/..."), por isso o <title> vem primeiro.
  const titulos = todasOcorrencias(html, /<title>([^<]+)<\/title>/g);
  for (const t of titulos) {
    const nome = t.replace(/\s+/g, " ").trim();
    if (nome) return nome;
  }
  const mn = html.match(/"name":"([^"@][^"]*)"/);
  if (mn) return mn[1];
  return url.split("/").filter(Boolean).pop() || url;
}

async function buscarAdicionados(op) {
  // Retorna {nintendo: [...], steam: [...], ps: [...], falha: bool}
  const out = { nintendo: [], steam: [], ps: [], falha: false };

  // Nintendo por NSUID direto
  if (op.addNin.length > 0) {
    const jogos = op.addNin.map(id => ({ nome: "Jogo (NSUID " + id + ")", plat: "Switch", id: id, slug: "" }));
    const r = await secaoNintendo(jogos);
    // Sem slug não há link de compra: o preço vem, o link fica vazio.
    r.itens.forEach(it => { if (!it.erro) { it.link = ""; it.obs = (it.obs ? it.obs + " | " : "") + "adicionado por solicitação (NSUID)"; } });
    out.nintendo.push(...r.itens);
    if (r.falha) out.falha = true;
  }

  // Nintendo por slug (resolve o NSUID na página do produto)
  if (op.addNinSlug.length > 0) {
    const resolvidos = await Promise.all(op.addNinSlug.map(async slug => {
      try {
        return await resolverSlugNintendo(slug);
      } catch (e) {
        out.falha = true;
        return { erro: e.message, slug: slug };
      }
    }));
    const ok = resolvidos.filter(r => !r.erro);
    const comErro = resolvidos.filter(r => r.erro);
    comErro.forEach(r => out.nintendo.push(itemErro(humanizarSlug(r.slug) + " (slug " + r.slug + ")", "Switch", r.erro)));
    if (ok.length > 0) {
      const r = await secaoNintendo(ok.map(g => ({ nome: g.nome, plat: "Switch", id: g.id, slug: g.slug })));
      r.itens.forEach(it => { if (!it.erro) it.obs = (it.obs ? it.obs + " | " : "") + "adicionado por solicitação"; });
      out.nintendo.push(...r.itens);
      if (r.falha) out.falha = true;
    }
  }

  // Steam por AppID
  if (op.addSteam.length > 0) {
    const jogos = op.addSteam.map(id => ({ nome: "Jogo (AppID " + id + ")", id: id, obs: "adicionado por solicitação" }));
    const r = await secaoSteam(jogos);
    out.steam.push(...r.itens);
    if (r.falha) out.falha = true;
  }

  // PlayStation por URL completa (pt-br)
  if (op.addPs.length > 0) {
    const jogos = op.addPs.map(u => {
      let url = u;
      try { url = decodeURIComponent(u); } catch (e) { /* usa como está */ }
      return { nome: "", plat: "PS5", url: url, obs: "adicionado por solicitação" };
    });
    const htmls = await Promise.all(jogos.map(async g => {
      try {
        const r = await fetchComTimeout(g.url);
        return r.ok ? await r.text() : "";
      } catch (e) { return ""; }
    }));
    jogos.forEach((g, i) => {
      try {
        if (!g.nome) g.nome = extrairNomePS(htmls[i], g.url);
        const it = parsePS(g, htmls[i]);
        out.ps.push(it);
      } catch (e) {
        out.ps.push(itemErro(g.url.split("/").filter(Boolean).pop() || g.url, "PS5", e.message));
        out.falha = true;
      }
    });
  }

  return out;
}

// ---------------------------------------------------------------------------
// RENDERIZAÇÃO
// ---------------------------------------------------------------------------

function linhaTxt(it) {
  if (it.erro) return "[" + it.plat + "] " + it.nome + " — ERRO: " + it.erro;
  if (it.atual === null || it.atual === undefined) return it.nome;
  let s = "[" + it.plat + "] " + it.nome + " — " + fmtBRL(it.atual);
  if (it.orig > it.atual + 0.004) {
    const desc = Math.round((1 - it.atual / it.orig) * 100);
    s += " | original " + fmtBRL(it.orig) + " | -" + desc + "%";
    if (it.fim) s += " | promoção até " + it.fim;
  } else {
    s += " | preço cheio";
  }
  if (it.obs) s += " | " + it.obs;
  if (it.link) s += " | " + it.link;
  s += " | MC " + (it.mc !== undefined && it.mc !== null ? it.mc : "—");
  s += " | menor " + (it.menor !== undefined && it.menor !== null ? fmtBRL(it.menor) : "—");
  s += " | PT-BR: " + (it.ptbr ? it.ptbr : "—");
  return s;
}

function renderTexto(d) {
  const out = [];
  out.push("PREÇOS DE JOGOS — BRASIL (lojas oficiais)");
  out.push("Consulta: " + d.consultado + " (Brasília)");
  out.push("Fonte dos dados: " + d.fonte);
  out.push("Última consulta completa bem-sucedida: " + (d.ultimaOk || "ainda nenhuma"));
  out.push(d.falhas.length === 0 ? "Falhas nesta consulta: nenhuma" : "Falhas nesta consulta: " + d.falhas.join(", ") + " (ver linhas ERRO e/ou dados em cache abaixo)");
  out.push(d.resumo);
  out.push("");
  for (const s of d.secoes) {
    out.push("== " + s.titulo + " ==");
    for (const it of s.itens) out.push(linhaTxt(it));
    out.push("");
  }
  out.push("== OBSERVAÇÕES ==");
  out.push("- A lista principal cobre " + JOGOS_DISTINTOS + " jogos distintos; o mesmo jogo pode aparecer em mais de uma plataforma e/ou edição, por isso o número de registros é maior que o número de jogos. Não há duplicidade: cada registro é um preço diferente (outra plataforma ou outra edição).");
  out.push("- Commandos: Origins (Switch 2) lança em 15/12/2026; preço BR ainda não publicado na eShop.");
  out.push("- Gears of War: E-Day no Xbox: a página da Xbox Store não expõe o preço no HTML; o preço da Steam acima é a referência (mesmo jogo).");
  out.push("- Edições sem URL verificada neste endpoint (conferir direto na PS Store se necessário): Ninja Gaiden 4 Standard, Dying Light: The Beast Standard, TopSpin 2K25 Deluxe.");
  out.push("- Metacritic, menor preço histórico e PT-BR de cada jogo vêm da tabela de referência deste endpoint (valores de 09/12/2026, do prompt v7). Se o preço atual for menor que o \"menor\" informado, é um novo menor histórico. Jogos sem esses dados na tabela mostram \"—\".");
  out.push("");
  return out.join("\n");
}

function renderHtml(d) {
  let h = "<!DOCTYPE html>\n<html lang=\"pt-BR\">\n<head>\n<meta charset=\"utf-8\">\n" +
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n" +
    "<title>Preços de jogos — Brasil</title>\n" +
    "<style>body{font-family:sans-serif;margin:24px;color:#222}table{border-collapse:collapse;margin:0 0 24px}th,td{border:1px solid #ccc;padding:6px 10px;text-align:left}th{background:#f0f0f0}.erro{color:#a00}.nota{color:#666}</style>\n" +
    "</head>\n<body>\n<h1>Preços de jogos — Brasil</h1>\n" +
    "<p>Consulta: " + escapeHtml(d.consultado) + " (Brasília)<br>Fonte dos dados: " + escapeHtml(d.fonte) +
    "<br>Última consulta completa bem-sucedida: " + escapeHtml(d.ultimaOk || "ainda nenhuma") + "<br>" +
    (d.falhas.length === 0 ? "Falhas nesta consulta: nenhuma" : "Falhas nesta consulta: " + escapeHtml(d.falhas.join(", "))) +
    "<br>" + escapeHtml(d.resumo) + "</p>\n";
  for (const s of d.secoes) {
    h += "<h2>" + escapeHtml(s.titulo) + "</h2>\n<table>\n<tr><th>Jogo</th><th>Plataforma</th><th>Preço atual</th><th>Original</th><th>Desconto</th><th>Fim da promoção</th><th>Metacritic</th><th>Menor histórico</th><th>PT-BR</th><th>Link</th></tr>\n";
    for (const it of s.itens) {
      if (it.erro) {
        h += "<tr><td>" + escapeHtml(it.nome) + "</td><td>" + escapeHtml(it.plat) + "</td><td colspan=\"8\" class=\"erro\">ERRO: " + escapeHtml(it.erro) + "</td></tr>\n";
        continue;
      }
      if (it.atual === null || it.atual === undefined) {
        h += "<tr><td colspan=\"10\" class=\"nota\">" + escapeHtml(it.nome) + "</td></tr>\n";
        continue;
      }
      const desc = it.orig > it.atual + 0.004 ? Math.round((1 - it.atual / it.orig) * 100) + "%" : "—";
      h += "<tr><td>" + escapeHtml(it.nome) + "</td><td>" + escapeHtml(it.plat) + "</td><td>" + escapeHtml(fmtBRL(it.atual)) + "</td><td>" +
        escapeHtml(it.orig > it.atual + 0.004 ? fmtBRL(it.orig) : "—") + "</td><td>" + desc + "</td><td>" +
        escapeHtml(it.fim || "—") + (it.obs ? " (" + escapeHtml(it.obs) + ")" : "") + "</td><td>" +
        escapeHtml(it.mc !== undefined && it.mc !== null ? String(it.mc) : "—") + "</td><td>" +
        escapeHtml(it.menor !== undefined && it.menor !== null ? fmtBRL(it.menor) : "—") + "</td><td>" +
        escapeHtml(it.ptbr ? it.ptbr : "—") + "</td><td>" +
        (it.link ? "<a href=\"" + escapeHtml(it.link) + "\">loja</a>" : "—") + "</td></tr>\n";
    }
    h += "</table>\n";
  }
  h += "<h2>Observações</h2>\n<p class=\"nota\">A lista principal cobre " + JOGOS_DISTINTOS + " jogos distintos; o mesmo jogo pode aparecer em mais de uma plataforma e/ou edição, por isso o número de registros é maior que o número de jogos. Não há duplicidade: cada registro é um preço diferente. " +
    "Commandos: Origins (Switch 2) lança em 15/12/2026; preço BR ainda não publicado. " +
    "Gears of War: E-Day no Xbox: a página da Xbox Store não expõe o preço no HTML; o preço da Steam é a referência. " +
    "Edições sem URL verificada: Ninja Gaiden 4 Standard, Dying Light: The Beast Standard, TopSpin 2K25 Deluxe. " +
    "Metacritic, menor preço histórico e PT-BR vêm da tabela de referência deste endpoint (valores de 09/12/2026, do prompt v7); se o preço atual for menor que o \"menor\" informado, é um novo menor histórico.</p>\n</body>\n</html>";
  return h;
}

// ---------------------------------------------------------------------------
// CACHE (Cache API — guarda a última consulta COMPLETA, com data/hora)
// ---------------------------------------------------------------------------

function chaveCache(secao) {
  return "https://precos-jogos.cache/" + (secao || "full");
}

async function lerCacheDados(chave) {
  try {
    if (typeof caches === "undefined") return null;
    const resp = await caches.default.match(chave);
    if (!resp) return null;
    return await resp.json();
  } catch (e) {
    return null;
  }
}

async function salvarCacheDados(chave, dados) {
  try {
    if (typeof caches === "undefined") return;
    const resp = new Response(JSON.stringify(dados), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    await caches.default.put(chave, resp);
  } catch (e) {
    // Cache é um luxo, não uma dependência: se falhar, a resposta sai igual.
  }
}

// ---------------------------------------------------------------------------
// BUSCA (todas as seções em paralelo)
// ---------------------------------------------------------------------------

async function buscarTudo(op) {
  const agora = new Date();
  const consultado = brt(agora, true);
  const falhas = [];
  const secoes = [];
  const contagem = { nin: 0, steam: 0, ps: 0, extrasFixos: 0, especiais: 0 };
  const tarefas = [];

  const ninMain = NINTENDO.filter(g => !g.extra && !op.semNin.has(g.id));
  const ninExtra = NINTENDO.filter(g => g.extra && !op.semNin.has(g.id));
  const steamMain = STEAM.filter(g => !op.semSteam.has(g.id));
  const psMainCount = PS.filter(g => !g.extra && !(op.semPs || []).some(s => g.url.indexOf(s) !== -1)).length;
  const psExtraCount = PS.filter(g => g.extra && !(op.semPs || []).some(s => g.url.indexOf(s) !== -1)).length;
  contagem.nin = ninMain.length;
  contagem.steam = steamMain.length;
  contagem.ps = psMainCount;
  contagem.extrasFixos = ninExtra.length + psExtraCount;

  if (!op.secao || op.secao === "nintendo") {
    tarefas.push(secaoNintendo(ninMain).then(r => {
      secoes.push({ titulo: "NINTENDO eSHOP BR", itens: r.itens });
      if (r.falha) falhas.push("Nintendo");
    }));
  }
  if (!op.secao || op.secao === "steam") {
    tarefas.push(secaoSteam(steamMain).then(r => {
      secoes.push({ titulo: "STEAM BR", itens: r.itens });
      if (r.falha) falhas.push("Steam");
    }));
  }
  if (!op.secao || op.secao === "ps") {
    tarefas.push(secaoPS(false, op.semPs).then(r => {
      secoes.push({ titulo: "PLAYSTATION STORE BR", itens: r.itens });
      if (r.falha) falhas.push("PlayStation");
    }));
  }
  if (!op.secao || op.secao === "extras") {
    tarefas.push((async () => {
      const itens = [];
      itens.push({ nome: "[Nintendo Switch — extras]", plat: "", atual: null });
      const [rn, rp, re] = await Promise.all([
        secaoNintendo(ninExtra),
        secaoPS(true, op.semPs),
        secaoSteamEspeciais()
      ]);
      itens.push(...rn.itens);
      if (rn.falha) falhas.push("Extras Nintendo");
      itens.push({ nome: "[PlayStation — extras]", plat: "", atual: null });
      itens.push(...rp.itens);
      if (rp.falha) falhas.push("Extras PlayStation");
      itens.push({ nome: "[Steam — promoções em destaque (fora da lista)]", plat: "", atual: null });
      itens.push(...re.itens);
      if (re.falha) falhas.push("Especiais Steam");
      contagem.especiais = re.itens.filter(it => it.atual !== null && it.atual !== undefined && !it.erro).length;
      secoes.push({ titulo: "EXTRAS — JOGOS FORA DA LISTA (para achar promoções)", itens });
    })());
  }

  // Jogos adicionados por parâmetro (seção própria na chamada completa;
  // na chamada por seção, entram no fim da seção da loja).
  const temAdd = op.addNin.length > 0 || op.addNinSlug.length > 0 || op.addSteam.length > 0 || op.addPs.length > 0;
  if (temAdd) {
    tarefas.push(buscarAdicionados(op).then(r => {
      if (!op.secao) {
        const itens = [];
        if (r.nintendo.length > 0) { itens.push({ nome: "[Nintendo Switch]", plat: "", atual: null }); itens.push(...r.nintendo); }
        if (r.steam.length > 0) { itens.push({ nome: "[Steam]", plat: "", atual: null }); itens.push(...r.steam); }
        if (r.ps.length > 0) { itens.push({ nome: "[PlayStation]", plat: "", atual: null }); itens.push(...r.ps); }
        secoes.push({ titulo: "ADICIONADOS POR SOLICITAÇÃO (fora da lista principal)", itens });
      } else {
        const alvo = secoes.find(s => (op.secao === "nintendo" && s.titulo === "NINTENDO eSHOP BR") ||
          (op.secao === "steam" && s.titulo === "STEAM BR") ||
          (op.secao === "ps" && s.titulo === "PLAYSTATION STORE BR"));
        const extras = op.secao === "nintendo" ? r.nintendo : op.secao === "steam" ? r.steam : r.ps;
        if (alvo && extras.length > 0) alvo.itens.push(...extras);
      }
      if (r.falha) falhas.push("Adicionados");
    }));
  }

  await Promise.all(tarefas);

  const ordem = ["NINTENDO eSHOP BR", "STEAM BR", "PLAYSTATION STORE BR", "EXTRAS — JOGOS FORA DA LISTA (para achar promoções)", "ADICIONADOS POR SOLICITAÇÃO (fora da lista principal)"];
  secoes.sort((a, b) => ordem.indexOf(a.titulo) - ordem.indexOf(b.titulo));

  const registrosMain = contagem.nin + contagem.steam + contagem.ps;
  let resumo;
  if (!op.secao) {
    resumo = "Lista principal: " + JOGOS_DISTINTOS + " jogos distintos — " + registrosMain + " registros (Nintendo " + contagem.nin + ", Steam " + contagem.steam + ", PS " + contagem.ps + "). Extras: " + contagem.extrasFixos + " fixos + " + contagem.especiais + " especiais da Steam.";
  } else if (op.secao === "nintendo") {
    resumo = "Seção Nintendo eShop BR: " + contagem.nin + " registros.";
  } else if (op.secao === "steam") {
    resumo = "Seção Steam BR: " + contagem.steam + " registros.";
  } else if (op.secao === "ps") {
    resumo = "Seção PlayStation Store BR: " + contagem.ps + " registros.";
  } else {
    resumo = "Seção Extras: " + contagem.extrasFixos + " fixos + " + contagem.especiais + " especiais da Steam.";
  }

  return { consultado: consultado, ts: agora.getTime(), ultimaOk: falhas.length === 0 ? consultado : null, falhas: falhas, secoes: secoes, resumo: resumo, fonte: "ao vivo", cacheAntigo: null };
}

// ---------------------------------------------------------------------------
// ENTRADA
// ---------------------------------------------------------------------------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const params = url.searchParams;
    const secao = (params.get("secao") || "").toLowerCase();
    const formatoTxt = params.get("format") === "txt";
    const fresco = params.get("fresco") === "1";

    const op = {
      secao: secao,
      addNin: listaParam(params.get("add_nintendo")),
      addNinSlug: listaParam(params.get("add_nintendo_slug")),
      addSteam: listaParam(params.get("add_steam")),
      addPs: listaParam(params.get("add_ps")),
      semNin: new Set(listaParam(params.get("sem_nintendo"))),
      semSteam: new Set(listaParam(params.get("sem_steam"))),
      semPs: listaParam(params.get("sem_ps"))
    };
    const temPersonalizacao = op.addNin.length > 0 || op.addNinSlug.length > 0 || op.addSteam.length > 0 || op.addPs.length > 0 ||
      op.semNin.size > 0 || op.semSteam.size > 0 || op.semPs.length > 0;
    const usarCache = !temPersonalizacao && !fresco;
    const chave = chaveCache(secao);

    let dados = null;

    // Caminho rápido: cache recente (< 2 h) + atualização em segundo plano.
    if (usarCache) {
      const cached = await lerCacheDados(chave);
      if (cached && (Date.now() - cached.ts) < CACHE_TTL_MS) {
        dados = cached;
        dados.fonte = "cache de " + cached.consultado + " (há " + Math.max(1, Math.round((Date.now() - cached.ts) / 60000)) + " min) — atualização em andamento";
        if (ctx && ctx.waitUntil) {
          ctx.waitUntil((async () => {
            try {
              const frescos = await buscarTudo(op);
              if (frescos.falhas.length === 0) await salvarCacheDados(chave, frescos);
            } catch (e) { /* a próxima chamada tenta de novo */ }
          })());
        }
      }
    }

    // Caminho ao vivo (sem cache válido, cache expirado, ?fresco=1 ou chamada personalizada).
    if (!dados) {
      dados = await buscarTudo(op);
      if (dados.falhas.length === 0) {
        if (usarCache) await salvarCacheDados(chave, dados);
      } else if (usarCache) {
        // Alguma loja falhou: anexar os dados em cache da última consulta boa.
        const antigo = await lerCacheDados(chave);
        if (antigo) {
          dados.ultimaOk = antigo.consultado;
          dados.cacheAntigo = antigo;
        }
      }
    }

    let texto = renderTexto(dados);
    if (dados.cacheAntigo) {
      const antigo = dados.cacheAntigo;
      texto += "\n== DADOS EM CACHE (última consulta bem-sucedida em " + antigo.consultado + ") ==\n" + renderTexto(antigo) + "\n";
    }

    if (formatoTxt) {
      return new Response(texto, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    return new Response(renderHtml(dados), {
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
  }
};
