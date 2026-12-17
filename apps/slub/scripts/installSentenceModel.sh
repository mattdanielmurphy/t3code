#!/bin/bash
# One-time setup on an Apple silicon Mac. Inference uses only these local files.
set -eu
root="$HOME/.slub/sentence-completion"
mkdir -p "$root"
if [[ ! -x "$root/runtime/bin/python" ]]; then
  uv venv --python 3.13 "$root/runtime"
fi
uv pip install --python "$root/runtime/bin/python" 'mlx-lm==0.32.2'
HF_HUB_DISABLE_TELEMETRY=1 "$root/runtime/bin/python" -I - "$root/model-1.7b" <<'PY'
from huggingface_hub import snapshot_download
from pathlib import Path
from shutil import copyfile
import sys

target = Path(sys.argv[1])
target.mkdir(exist_ok=True)
source = Path(snapshot_download(
    "johnlakness/Qwen3-1.7B-Base-mlx-4Bit",
    revision="ccbac499d70a93105c0e96618dd40564f577afa2",
    allow_patterns=["*.json", "*.txt", "*.safetensors", "*.jinja"],
))
for file in source.iterdir():
    if file.suffix in (".json", ".txt", ".safetensors", ".jinja"):
        copyfile(file, target / file.name)
PY
