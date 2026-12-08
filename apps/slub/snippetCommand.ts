const MAX_SNIPPET_BYTES = 12 * 1024;

export function snippetCommand(language: string, source: string): string | null {
  if (
    !source.endsWith("\n") ||
    source.trim().length === 0 ||
    /[\p{Cc}\p{Cf}]/u.test(source.replace(/[\n\r\t]/g, ""))
  )
    return null;

  const isPython = language === "python" || language === "py";
  const isJavaScript = language === "javascript" || language === "js";
  if (!isPython && !isJavaScript) return null;

  const encoded = new TextEncoder().encode(source);
  if (encoded.length > MAX_SNIPPET_BYTES) return null;
  const data = btoa(String.fromCharCode(...encoded));
  return isPython
    ? `python3 -c "import base64; exec(compile(base64.b64decode('${data}'), '<chat snippet>', 'exec'))"`
    : `bun -e "await import('data:text/javascript;base64,${data}')"`;
}
