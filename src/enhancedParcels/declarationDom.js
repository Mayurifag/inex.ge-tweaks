import {
  ACTIONS_CLASS,
  DECLARATION_ACTION_RE,
  DECLARATION_MODAL_RE,
  isParcelsPath,
  PARCEL_DETAILS_MODAL_RE,
  ROOT_CLASS,
  ROW_SELECTOR,
  SECTION_CLASS,
  SIDE_CLASS,
} from './constants.js';
import { isInteractiveTarget, normalizeText } from './dom.js';
import { hasDeclarationInteraction, isAiAction, isDeclarationForm } from '../declarationHelper.js';
import { closeDeclarationDialog } from '../declarationDialog.js';

const originalPositions = new Map();

export function getRowDeclarationButton(root) {
  const selector = 'button, [role="button"]';
  if (root.matches(selector) && !root.matches(ROW_SELECTOR) && isDeclarationButton(root))
    return root;
  return [...root.querySelectorAll(selector)].find(isDeclarationButton);
}

function isDeclarationButton(button) {
  const text = normalizeText(button.textContent);
  return DECLARATION_ACTION_RE.test(text) && !isAiAction(text);
}

export function bindDeclarationEvents(refreshParcelDataSoon, invalidateParcelData) {
  document.addEventListener(
    'click',
    (event) => {
      if (!document.documentElement.classList.contains(ROOT_CLASS)) return;
      const target = event.target;
      if (!(target instanceof Element) || target.closest('form')) return;
      const row = target.closest(ROW_SELECTOR);
      if (!row || isDeclarationFormOpen()) return;
      const button = getRowDeclarationButton(row);
      if (!button || button.matches(':disabled, [aria-disabled="true"]')) return;
      if (button.contains(target)) {
        restoreMovedParcelDom(row);
        return;
      }
      if (isInteractiveTarget(target)) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      button.click();
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (
        event.key !== 'Escape' ||
        event.isComposing ||
        event.defaultPrevented ||
        !isParcelsPath() ||
        hasDeclarationInteraction() ||
        document.querySelector(
          'form :is(input, textarea, select):focus, [aria-expanded="true"][role="combobox"]',
        )
      ) {
        return;
      }

      if (isDeclarationFormOpen()) {
        closeDeclarationDialog();
        return;
      }
      if (!isParcelDetailsModalOpen()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      location.reload();
    },
    true,
  );
  document.addEventListener(
    'submit',
    (event) => {
      if (
        isParcelsPath() &&
        event.target instanceof HTMLFormElement &&
        (DECLARATION_MODAL_RE.test(event.target.textContent) || isDeclarationForm(event.target))
      ) {
        restoreMovedParcelDom();
        refreshParcelDataSoon();
      }
    },
    true,
  );
  const nativeOpen = XMLHttpRequest.prototype.open;
  function onDeclarationEnd() {
    if (this.status < 200 || this.status >= 300) return;
    invalidateParcelData();
    setTimeout(() => {
      if (isParcelsPath() && !isDeclarationFormOpen()) location.reload();
    }, 100);
  }
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.removeEventListener('loadend', onDeclarationEnd);
    const result = nativeOpen.call(this, method, url, ...rest);
    if (!isParcelsPath() || !/^(?:POST|PUT|PATCH)$/i.test(method)) return result;
    const request = URL.parse(url, location.href);
    if (
      request?.origin === location.origin &&
      /\/front\/cabinet\/parcels\/\d+\/declare\/?$/.test(request.pathname)
    ) {
      this.addEventListener('loadend', onDeclarationEnd, { once: true });
    }
    return result;
  };
}

export function isDeclarationFormOpen() {
  const modalText = document.getElementById('modal-root')?.textContent || '';
  if (DECLARATION_MODAL_RE.test(modalText)) return true;

  return [...document.querySelectorAll('form')].some(
    (form) => DECLARATION_MODAL_RE.test(form.textContent) || isDeclarationForm(form),
  );
}

function isParcelDetailsModalOpen() {
  return [...document.querySelectorAll('div[class*="fixed"][class*="inset-0"]')].some(
    (element) =>
      element instanceof HTMLElement &&
      element.getBoundingClientRect().height > 0 &&
      PARCEL_DETAILS_MODAL_RE.test(element.textContent || ''),
  );
}

export function moveElement(element, parent) {
  if (!element || !parent || element.parentElement === parent) return;

  if (!originalPositions.has(element)) {
    originalPositions.set(element, {
      parent: element.parentNode,
      nextSibling: element.nextSibling,
    });
  }
  parent.append(element);
}

export function restoreMovedParcelDom(scope = document) {
  for (const [element, position] of [...originalPositions].reverse()) {
    if (scope !== document && !scope.contains(element)) continue;
    originalPositions.delete(element);
    if (!position?.parent?.isConnected || !element.isConnected) continue;

    const nextSibling =
      position.nextSibling?.parentNode === position.parent ? position.nextSibling : null;
    if (element.parentNode !== position.parent || element.nextSibling !== nextSibling) {
      position.parent.insertBefore(element, nextSibling);
    }
  }

  for (const element of scope.querySelectorAll(
    `.${SIDE_CLASS}, .${SECTION_CLASS}, .inex-enhanced-parcels__status-cell, .${ACTIONS_CLASS}`,
  )) {
    element.remove();
  }
}

export function pruneMovedElements() {
  for (const [element, position] of originalPositions) {
    if (element.isConnected && position?.parent?.isConnected) continue;

    originalPositions.delete(element);
  }
}
