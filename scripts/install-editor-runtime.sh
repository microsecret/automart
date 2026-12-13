#!/bin/bash
# Pinned CPU runtime. Verify both downloads before extraction.
set -euo pipefail
umask 022
mkdir -p /opt/lewheel-editor
cd /opt/lewheel-editor
get() {
 if ! echo "$1  $2" | sha256sum --check --status 2>/dev/null; then
  curl -fsSL --max-time 300 --retry 2 "$3" -o "$2.part"
  echo "$1  $2.part" | sha256sum --check
  mv "$2.part" "$2"
 fi
}
get 9dfd06783e12d2d03db426fa77497f380acea847b8b3ce1c24b9d6b11b401e9b llama.tar.gz https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-ubuntu-x64.tar.gz

get 9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031 qwen.gguf https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/resolve/23749fefcc72300e3a2ad315e1317431b06b590a/Qwen3-0.6B-Q8_0.gguf
tar -xzf llama.tar.gz --strip-components=1 --no-same-owner
LD_LIBRARY_PATH="$PWD" ./llama-completion --version
