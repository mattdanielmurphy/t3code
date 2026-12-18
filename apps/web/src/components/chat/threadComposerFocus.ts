const COMPOSER_FORM = 'form[data-chat-composer-form="true"]';

/** The composer of the chat `from` sits in: a side chat's own, not the main thread's. */
export function threadComposerForm(from: Element | null): HTMLFormElement | null {
  for (let scope = from; scope; scope = scope.parentElement) {
    const form = scope.querySelector<HTMLFormElement>(COMPOSER_FORM);
    if (form) return form;
  }
  return document.querySelector<HTMLFormElement>(COMPOSER_FORM);
}

/** Puts the caret at the end of that composer, ready for the message a field's text goes with. */
export function focusThreadComposer(from: Element | null) {
  const editor = threadComposerForm(from)?.querySelector<HTMLElement>(
    '[data-testid="composer-editor"]',
  );
  if (!editor?.isContentEditable || !editor.getClientRects().length) return;
  editor.focus();
  const selection = editor.ownerDocument.getSelection();
  selection?.selectAllChildren(editor);
  selection?.collapseToEnd();
}
