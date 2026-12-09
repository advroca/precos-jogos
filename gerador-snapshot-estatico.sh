#!/bin/bash
# Gerador do snapshot estático de preços de jogos (v6)
# Baixa a lista de preços do Cloudflare Worker e salva como arquivos
# estáticos simples, prontos para o GitHub Pages.
# Uso: ./gerador-snapshot-estatico.sh [diretorio-de-saida] (padrão: ./snapshot)
set -euo pipefail
BASE="https://precos-jogos.advroca.workers.dev"
OUT="${1:-./snapshot}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"
baixar() {
  local url="$1" dest="$2" esperado="$3"
  local tmp="$TMP/$(basename "$dest")"
  if ! curl -fsSL --max-time 60 "$url" -o "$tmp"; then
    echo "ERRO: falha ao baixar $url" >&2
    return 1
  fi
  if [ ! -s "$tmp" ]; then
    echo "ERRO: $url devolveu arquivo vazio" >&2
    return 1
  fi
  if ! grep -q "$esperado" "$tmp"; then
    echo "ERRO: $url não trouxe o conteúdo esperado ('$esperado')" >&2
    return 1
  fi
  cp "$tmp" "$dest"
  echo "OK: $dest ($(wc -c < "$dest") bytes)"
}
baixar "$BASE/?format=txt" "$OUT/precos.txt" "PREÇOS DE JOGOS"
baixar "$BASE/" "$OUT/precos.html" "Preços de jogos"
baixar "$BASE/?format=txt&secao=nintendo" "$OUT/nintendo.txt" "NINTENDO eSHOP BR"
baixar "$BASE/?format=txt&secao=steam" "$OUT/steam.txt" "STEAM BR"
baixar "$BASE/?format=txt&secao=ps" "$OUT/ps.txt" "PLAYSTATION STORE BR"
baixar "$BASE/?format=txt&secao=extras" "$OUT/extras.txt" "EXTRAS"
echo "Snapshot gerado em $OUT em $(date '+%Y-%m-%d %H:%M:%S %Z')"
grep -h -m1 "Consulta:" "$OUT/precos.txt" || true
grep -h -m1 "Falhas nesta consulta:" "$OUT/precos.txt" || true
grep -h -m1 "Lista principal:" "$OUT/precos.txt" || true
