#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"

fail() { print -u2 "$1"; exit 1 }
[[ "$(uname)" == Darwin ]] || fail "O Fulano só funciona no macOS."
command -v brew >/dev/null || fail "Instale o Homebrew primeiro: https://brew.sh"
xcode-select -p >/dev/null 2>&1 || fail "Rode xcode-select --install, espere terminar e tente de novo."

command -v node >/dev/null && [[ -x "$(brew --prefix)/bin/node" ]] || brew install node
command -v whisper-cli >/dev/null || brew install whisper-cpp
command -v ollama >/dev/null || brew install ollama

memory=$(($(sysctl -n hw.memsize) / 1073741824))
model="${FULANO_MODEL:-$((( memory >= 16 )) && print qwen3.5:9b || print qwen3.5:4b)}"
export OLLAMA_HOST=127.0.0.1:11435
server=""
if ! curl -sf "http://$OLLAMA_HOST/api/version" >/dev/null; then
  ollama serve >/dev/null 2>&1 &
  server=$!
  trap '[[ -z "$server" ]] || kill $server 2>/dev/null' EXIT
  for _ in {1..40}; do curl -sf "http://$OLLAMA_HOST/api/version" >/dev/null && break; sleep 0.25; done
fi
ollama show "$model" >/dev/null 2>&1 || ollama pull "$model"

voice="$HOME/Library/Application Support/Fulano/models/whisper.bin"
if [[ ! -f "$voice" ]]; then
  mkdir -p "${voice:h}"
  curl -fL --progress-bar -o "$voice.part" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
  print "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2  $voice.part" | shasum -a 256 -c - >/dev/null || { rm -f "$voice.part"; fail "O download da voz veio corrompido. Rode de novo." }
  mv "$voice.part" "$voice"
fi

pgrep -x Fulano >/dev/null && fail "Feche o Fulano e rode de novo."
./build.sh
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/Fulano.app"
cp -R build/Fulano.app "$HOME/Applications/"
[[ -d "/Applications/Google Chrome.app" ]] || print "Instale o Google Chrome para criar PDFs e usar o navegador."
open "$HOME/Applications/Fulano.app"
