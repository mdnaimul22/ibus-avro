#!/usr/bin/env bash
set -euo pipefail

MODELS_DIR="${1:-/usr/share/ibus-avro/models}"
BASE_URL="https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models"

mkdir -p "$MODELS_DIR"

download_and_unpack() {
    local gz_name="$1"
    local out_name="$2"
    local dest="$MODELS_DIR/$out_name"
    local tmp_gz="$dest.gz.tmp"
    local tmp_out="$dest.tmp"

    if [ -s "$dest" ]; then
        echo "[+] Model already present: $dest"
        return 0
    fi

    echo "[*] Downloading $gz_name -> $dest ..."
    curl -fL --retry 3 --progress-bar "$BASE_URL/$gz_name" -o "$tmp_gz"
    gzip -dc "$tmp_gz" > "$tmp_out"
    rm -f "$tmp_gz"
    chmod 644 "$tmp_out"
    mv -f "$tmp_out" "$dest"
    echo "[+] Installed: $dest"
}

download_and_unpack "silero_vad.onnx.gz" "silero_vad.onnx"
download_and_unpack "bn.tzf.gz" "bn.tzf"
download_and_unpack "en-ru-uk.tzf.gz" "en-ru-uk.tzf"
