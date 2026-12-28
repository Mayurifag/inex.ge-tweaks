import { DECLARATION_MODAL_RE, ROW_SELECTOR } from './enhancedParcels/constants.js';
import { normalizeText } from './enhancedParcels/dom.js';

let activeDialog;

export function updateDeclarationDialog(form) {
  const dialog = form?.closest('.fixed.inset-0');
  if (activeDialog && activeDialog.dialog !== dialog) {
    const { trigger, dialog: previous } = activeDialog;
    previous.removeEventListener('keydown', handleDialogKey);
    activeDialog = undefined;
    if (!dialog && trigger?.isConnected && document.activeElement === document.body)
      trigger.focus({ preventScroll: true });
  }
  if (!dialog) return;

  const header = dialog.firstElementChild?.firstElementChild;
  const title = normalizeText(header?.textContent || '');
  if (!DECLARATION_MODAL_RE.test(title)) return;
  const [back, close] = header.querySelectorAll('div.cursor-pointer:has(> svg)');
  if (!back || !close || !back.querySelector('.lucide-arrow-left')) return;

  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.ariaLabel = title;
  for (const [control, label] of [
    [back, 'Back'],
    [close, 'Close'],
  ]) {
    control.setAttribute('role', 'button');
    control.ariaLabel = label;
    control.tabIndex = 0;
  }
  const trigger = dialog.closest(ROW_SELECTOR)?.querySelector('button[title="Create declaration"]');
  activeDialog = { dialog, trigger, back, close };
  dialog.addEventListener('keydown', handleDialogKey);
  if (!dialog.contains(document.activeElement)) back.focus({ preventScroll: true });
}

export function closeDeclarationDialog() {
  activeDialog?.close.click();
}

function handleDialogKey(event) {
  if (event.defaultPrevented || event.isComposing || event.currentTarget !== activeDialog?.dialog)
    return;
  const { dialog, back, close } = activeDialog;
  if ((event.target === back || event.target === close) && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    event.target.click();
    return;
  }
  if (event.key !== 'Tab') return;
  const controls = [
    ...dialog.querySelectorAll('button, input, textarea, select, a[href], [tabindex]'),
  ].filter(
    (element) =>
      element.tabIndex >= 0 && !element.matches(':disabled') && element.checkVisibility(),
  );
  const first = controls[0];
  const last = controls.at(-1);
  if (event.target !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}
