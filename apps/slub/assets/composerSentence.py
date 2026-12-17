"""Line-oriented offline completion helper. The Electron parent owns its lifetime."""
import json
import re
import sys
from pathlib import Path

from mlx_lm import load, stream_generate

model, tokenizer = load(Path(sys.argv[1]))
prefix = """A list of short messages I wrote to the developer of the Mac and iPhone app. One natural sentence per line.
- I was wondering why it takes so long to load.
- Could you show me how that would look?
- That's exactly what I meant, thanks.
- I just tried it and it worked perfectly.
- """


def predict(prompt):
    tokens = []
    for result in stream_generate(model, tokenizer, prompt=prefix + prompt, max_tokens=19):
        tokens.append(result.token)
        suffix = tokenizer.decode(tokens)
        end = re.search(r"[.!?](?=\s|$)|[\r\n]", suffix)
        if suffix.endswith(",") and len(suffix.split()) >= 4:
            return suffix[:-1]
        if end:
            return suffix[:end.end()].rstrip()
    return ""


for line in sys.stdin:
    try:
        prompt = json.loads(line)
        completion = predict(prompt) if prompt else ""
    except Exception:
        completion = ""
    print(json.dumps(completion), flush=True)
