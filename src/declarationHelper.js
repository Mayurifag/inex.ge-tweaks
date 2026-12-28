import { GM_addStyle } from '$';
import { getCountryFromText } from './countries.js';
import { updateDeclarationDialog } from './declarationDialog.js';
import {
  DECLARATION_ACTION_RE,
  DECLARATION_MODAL_RE,
  isParcelsPath,
  ORIGIN_ATTRIBUTE,
  ROW_SELECTOR,
} from './enhancedParcels/constants.js';
import { normalizeText } from './enhancedParcels/dom.js';
import { getAccessToken, getAuthorization, getAuthorType, getJwtSubject } from './session.js';

const COUNTRY_DEFAULTS = {
  CN: { currency: 'CNY', origin: 'taobao.com' },
  US: { currency: 'USD', origin: 'amazon.com' },
  UK: { currency: 'GBP' },
  GB: { currency: 'GBP' },
  TR: { currency: 'TRY' },
  DE: { currency: 'EUR' },
  GR: { currency: 'EUR' },
  IT: { currency: 'EUR' },
  ES: { currency: 'EUR' },
  CY: { currency: 'EUR' },
  PL: { currency: 'PLN' },
  GE: { currency: 'GEL' },
};

const CURRENCY_PATTERNS = {
  CNY: /^(?:cny|yuan|renminbi|rmb|¥|იუან|юан|юань|ჩინ)$/i,
  USD: /^(?:usd|dollar|\$|აშშ|американ)$/i,
  EUR: /^(?:eur|euro|€)$/i,
  GBP: /^(?:gbp|pound|£|sterling)$/i,
  TRY: /^(?:try|lira|₺|ლირ|лир)$/i,
  PLN: /^(?:pln|zloty|zł|ზლოტ|злот)$/i,
  GEL: /^(?:gel|lari|₾|ლარ|лари)$/i,
};

const AI_INVOICE_FLOW_RE =
  /\bai\b|processing invoice|process invoice|generate|ხელოვნურ|გენერირება|დამუშავება|искусствен|обработ|сгенер/i;
const MANUAL_INVOICE_RE = /by hand|manual|ხელით|ручн/i;
const CATEGORY_RE = /category|კატეგორია|категор/i;
const CURRENCY_RE = /currency|ვალუტა|валют/i;
const QUANTITY_RE = /quantity|რაოდენობა|колич/i;
const TOTAL_AMOUNT_RE = /order total amount|total amount|ჯამური|общая/i;
const ITEM_COST_RE = /item cost|cost|ღირებულება|стоимость|цена/i;
const SENDER_ORIGIN_RE = /sender origin|origin site|website|საიტი|გამომგზავნ|отправител|сайт/i;
const OTHER_RE =
  /^(?:other\b|uncertain\b|unknown\b|სხვა|გაურკვეველი|უცნობი|другое|прочее|неизвест)/i;
const REMEMBERED_COUNTRY_TTL = 10_000;
const HIDDEN_AI_ATTRIBUTE = 'data-inex-ai-hidden';
const DECLARATION_STYLE = `
[data-inex-auto-total],
[data-inex-cashback],
form > .mt-4:has(> [data-inex-cashback]:only-child),
[data-inex-sender]:not(:focus-within) > [role="listbox"],
[data-inex-ai-hidden] {
  display: none !important;
}

.custom-select[data-inex-category-label] {
  position: relative;
}

.custom-select[data-inex-category-label] input {
  background: transparent !important;
  color: transparent !important;
  -webkit-text-fill-color: transparent !important;
}

.custom-select[data-inex-category-label]::after {
  content: attr(data-inex-category-label);
  position: absolute;
  right: 2.5rem;
  bottom: 0.45rem;
  left: 1rem;
  overflow: hidden;
  color: currentColor;
  font-size: 0.875rem;
  line-height: 1.25rem;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}
`;

const declarationObserver = new MutationObserver(scheduleDeclarationHelper);
let helperTimer;
let categoriesRequested = false;
let lastCountryCode = '';
let lastCountryRememberedAt = 0;
let activeDeclarationForm;
const editedForms = new WeakSet();
const clickedManualButtons = new WeakSet();
const defaultedFields = new WeakSet();
const automaticTotals = new WeakMap();
const selectAttempts = new WeakMap();
let pendingSelect;
const categoryTranslations = new Map([['გაურკვეველი კატეგორია', 'Unknown category']]);

export function applyDeclarationHelper() {
  GM_addStyle(DECLARATION_STYLE);
  bindDeclarationClicks();
  bindDeclarationUserInteractions();
}

export function updateDeclarationHelper() {
  if (!isParcelsPath() || !document.body) {
    declarationObserver.disconnect();
    activeDeclarationForm = undefined;
    updateDeclarationDialog();
    lastCountryCode = '';
    return;
  }
  declarationObserver.observe(document.body, { childList: true, subtree: true });
  scheduleDeclarationHelper();
}

function scheduleDeclarationHelper() {
  if (helperTimer || !isParcelsPath()) return;

  helperTimer = setTimeout(() => {
    helperTimer = undefined;
    enhanceDeclarationSetup();
  }, 50);
}

function bindDeclarationClicks() {
  document.addEventListener(
    'click',
    (event) => {
      if (!isParcelsPath()) return;
      const target = event.target instanceof Element ? event.target : null;
      const control = target?.closest('button, a, [role="button"], [class*="cursor-pointer"]');
      if (!(control instanceof HTMLElement)) return;

      const text = normalizeText(control.textContent || '');
      if (isAiAction(text) && isInvoiceControl(control, text)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }

      if (DECLARATION_ACTION_RE.test(text) && !control.closest('form')) {
        rememberCountryFrom(control);
        scheduleDeclarationHelper();
      }
    },
    true,
  );
}

function enhanceDeclarationSetup() {
  if (!isParcelsPath()) return;

  const root = [...document.querySelectorAll('[role="dialog"], .fixed.inset-0, #modal-root')].find(
    (dialog) => DECLARATION_MODAL_RE.test(dialog.textContent),
  );
  const form = [...(root || document).querySelectorAll('form')].find(isDeclarationForm);
  if (root || form) enhanceInvoiceControls(root || form, form);
  const formChanged = form !== activeDeclarationForm;
  if (formChanged) updateDeclarationDialog(form);
  activeDeclarationForm = form;
  if (!form) return;
  hideCashbackOffer(form);
  const categories = findCustomSelects(form, CATEGORY_RE);
  if (categories.length) {
    if (formChanged) loadCategoryTranslations();
    for (const select of categories) {
      translateCategorySelect(select);
      translateVisibleCategoryOptions(select);
    }
  }
  const fields = getDeclarationFields(form);
  fillQuantityDefaults(fields.quantities);
  syncTotalFromItems(fields);

  const countryCode = detectCountryCode(form);
  const defaults = COUNTRY_DEFAULTS[countryCode] || {};

  fillSenderOrigin(fields.sender, defaults.origin);
  if (editedForms.has(form)) return;
  defaultCustomSelect(form, categories, OTHER_RE);
  defaultCustomSelect(
    form,
    findCustomSelects(form, CURRENCY_RE),
    CURRENCY_PATTERNS[defaults.currency],
  );
}

function hideCashbackOffer(form) {
  const terms = form.querySelector('a[href$="/intelexpress-cashback/terms"]');
  const card = terms?.closest('div.border');
  if (!card || !form.contains(card)) return;
  const fields = card.querySelectorAll('input, textarea, select, button:not([role="checkbox"])');
  card.toggleAttribute(
    'data-inex-cashback',
    fields.length === 1 &&
      fields[0].type === 'checkbox' &&
      /inteliexpress card/i.test(card.textContent),
  );
}

function loadCategoryTranslations() {
  if (categoriesRequested) return;
  categoriesRequested = true;
  fetch('/api/v1/front/cabinet/hs-categories', {
    headers: getCategoryHeaders(),
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((payload) => {
      if (!payload?.data?.length) {
        categoriesRequested = false;
        return;
      }
      for (const item of payload.data) {
        const attributes = item.attributes || {};
        const translation = normalizeText(attributes.originalTextEn || '');
        if (!translation) continue;

        for (const original of [attributes.originalTextKa, attributes.originalText]) {
          const key = normalizeText(original || '');
          if (key) categoryTranslations.set(key, translation);
        }
      }
      scheduleDeclarationHelper();
    })
    .catch(() => {
      categoriesRequested = false;
    });
}

function getCategoryHeaders() {
  const token = getAccessToken();
  const headers = {
    'accept-language': 'ka',
    'author-type': getAuthorType(),
  };

  if (token) {
    const authorId = getJwtSubject(token);
    headers.authorization = getAuthorization(token);
    if (authorId) headers['author-id'] = authorId;
  }

  return headers;
}

function translateCategorySelect(select) {
  const input = select?.querySelector('input');
  if (!(select instanceof HTMLElement) || !(input instanceof HTMLInputElement)) return;

  const original = getFieldValue(input);
  const translation = categoryTranslations.get(original);
  if (!translation) {
    select.removeAttribute('data-inex-category-label');
    return;
  }

  select.dataset.inexCategoryLabel = translation;
}

function translateVisibleCategoryOptions(select) {
  for (const option of select.querySelectorAll('li span')) {
    const original = normalizeText(option.textContent);
    const translation = categoryTranslations.get(original);
    if (!translation || !isVisible(option)) continue;

    option.title = original;
    if (original !== translation) option.textContent = translation;
  }
}

function bindDeclarationUserInteractions() {
  for (const type of ['pointerdown', 'keydown', 'input', 'click']) {
    document.addEventListener(type, markDeclarationUserInteraction, true);
  }
}

function markDeclarationUserInteraction(event) {
  if (!event.isTrusted || !isParcelsPath()) return;

  const target = event.target instanceof Element ? event.target : null;
  const form =
    target?.closest('form') || (activeDeclarationForm?.isConnected && activeDeclarationForm);
  if (!form || !isDeclarationForm(form)) return;

  editedForms.add(form);
  if (event.type === 'input') {
    defaultedFields.add(target);
    const fields = getDeclarationFields(form);
    if (fields.quantities.includes(target) || fields.costs.includes(target))
      syncTotalFromItems(fields);
  }
  scheduleDeclarationHelper();
  if (event.type === 'click') setTimeout(scheduleDeclarationHelper, 300);
}

export function isAiAction(text) {
  return AI_INVOICE_FLOW_RE.test(text) && !MANUAL_INVOICE_RE.test(text);
}

function isInvoiceControl(control, text) {
  if (DECLARATION_ACTION_RE.test(text) && control.closest(ROW_SELECTOR)) return true;
  const form = control.closest('form');
  if (form && isDeclarationForm(form)) return true;
  const dialog = control.closest(
    '#modal-root, [role="dialog"], [class*="fixed"][class*="inset-0"]',
  );
  return dialog && DECLARATION_MODAL_RE.test(dialog.textContent);
}

export function updateRowInvoiceControls(row) {
  for (const button of row.querySelectorAll('button, [role="button"]')) {
    const text = normalizeText(button.textContent);
    button.toggleAttribute(
      HIDDEN_AI_ATTRIBUTE,
      DECLARATION_ACTION_RE.test(text) && isAiAction(text),
    );
  }
}

function enhanceInvoiceControls(root, form) {
  if (!form && !DECLARATION_MODAL_RE.test(root.textContent)) return;
  for (const element of root.querySelectorAll('*')) {
    if (!(element instanceof HTMLElement)) continue;
    if (element.children.length && !element.matches('button, a, [role="button"]')) continue;
    if (element.matches('input, textarea, select, option, [contenteditable="true"]')) continue;
    const text = normalizeText(element.textContent);
    element.toggleAttribute(HIDDEN_AI_ATTRIBUTE, isAiAction(text));
  }
  if (form) return;
  const manualButton = [...root.querySelectorAll('button, a, [role="button"]')].find(
    (button) => MANUAL_INVOICE_RE.test(button.textContent) && canAutoClick(button),
  );
  if (manualButton && !clickedManualButtons.has(manualButton)) {
    clickedManualButtons.add(manualButton);
    manualButton.click();
  }
}

export function hasDeclarationInteraction() {
  return activeDeclarationForm?.isConnected && editedForms.has(activeDeclarationForm);
}

export function isDeclarationForm(form) {
  const text = normalizeText(form.textContent);
  return (
    (CURRENCY_RE.test(text) && /total invoice amount/i.test(text)) ||
    (QUANTITY_RE.test(text) && ITEM_COST_RE.test(text)) ||
    (SENDER_ORIGIN_RE.test(text) && (CURRENCY_RE.test(text) || CATEGORY_RE.test(text))) ||
    (DECLARATION_MODAL_RE.test(form.closest('#modal-root, [role="dialog"]')?.textContent || text) &&
      [CATEGORY_RE, CURRENCY_RE, QUANTITY_RE, TOTAL_AMOUNT_RE, ITEM_COST_RE, SENDER_ORIGIN_RE].some(
        (pattern) => pattern.test(text),
      ))
  );
}

function fillQuantityDefaults(quantities) {
  for (const input of quantities) {
    if (defaultedFields.has(input)) continue;

    defaultedFields.add(input);
    if (!isBlankOrZero(input)) continue;

    setFieldValue(input, '1');
  }
}

function fillSenderOrigin(input, origin) {
  if (!origin || !input || defaultedFields.has(input) || input === document.activeElement) return;

  defaultedFields.add(input);
  if (getFieldValue(input)) return;

  const container = input.closest('.relative.w-full');
  if (container) {
    container.toggleAttribute('data-inex-sender', true);
    input.addEventListener('focus', () => container.removeAttribute('data-inex-sender'), {
      once: true,
    });
  }
  setFieldValue(input, origin);
}

function syncTotalFromItems({ total, costs, quantities }) {
  if (!total) return;
  const wrapper = getFieldWrapper(total);
  const current = getFieldValue(total);
  if (
    defaultedFields.has(total) ||
    total.readOnly ||
    total.matches(':disabled') ||
    (!isBlankOrZero(total) && parseAmount(current) !== automaticTotals.get(total)) ||
    !costs.length ||
    (quantities.length && quantities.length !== costs.length)
  ) {
    wrapper?.removeAttribute('data-inex-auto-total');
    return;
  }
  let sum = 0;
  for (const [index, item] of costs.entries()) {
    const cost = parseAmount(getFieldValue(item));
    const quantity = quantities.length ? parseAmount(getFieldValue(quantities[index])) : 1;
    sum += cost * quantity;
  }
  const totalValue = Number.isFinite(sum) ? formatAmount(sum) : '';
  wrapper?.toggleAttribute('data-inex-auto-total', !!totalValue);
  automaticTotals.set(total, Number(totalValue));
  if (current === totalValue) return;

  setFieldValue(total, totalValue);
}

function getFieldWrapper(field) {
  let current = field.parentElement;

  while (current && current !== field.form && current !== document.body) {
    const text = normalizeText(current.textContent || '');
    const fieldCount = current.querySelectorAll('input, textarea, .custom-select').length;
    if (fieldCount > 1) break;
    if (TOTAL_AMOUNT_RE.test(text)) return current;
    current = current.parentElement;
  }

  return null;
}

function parseAmount(value) {
  const normalized = normalizeText(value).replace(',', '.');
  if (!normalized) return NaN;

  return Number(normalized);
}

function formatAmount(value) {
  return (Math.round(value * 100) / 100)
    .toFixed(2)
    .replace(/\.00$/, '')
    .replace(/(\.\d)0$/, '$1');
}

function defaultCustomSelect(form, selects, optionPattern) {
  if (!optionPattern || pendingSelect) return;

  for (const select of selects) {
    const input = select.querySelector('input');
    const trigger = select.firstElementChild;
    if (!input || input.matches(':disabled') || getFieldValue(input) || !canAutoClick(trigger))
      continue;
    const attempts = selectAttempts.get(select) || 0;
    if (attempts >= 6) continue;

    pendingSelect = select;
    selectAttempts.set(select, attempts + 1);
    const visibleMenus = new Set(
      [...document.querySelectorAll('ul, ol, [role="listbox"], [cmdk-list]')].filter(isVisible),
    );
    trigger.click();
    setTimeout(() => {
      pendingSelect = undefined;
      if (
        !isParcelsPath() ||
        !input.isConnected ||
        input.matches(':disabled') ||
        form !== activeDeclarationForm ||
        editedForms.has(form)
      )
        return;
      if (!getFieldValue(input))
        getVisibleSelectOption(select, optionPattern, visibleMenus)?.click();
      scheduleDeclarationHelper();
    }, 120);
    return;
  }
}

function findCustomSelects(form, labelPattern) {
  return [...form.querySelectorAll('.custom-select')].filter((select) =>
    labelPattern.test(normalizeText(select.textContent || '')),
  );
}

function getVisibleSelectOption(select, pattern, visibleMenus) {
  const controls =
    select.getAttribute('aria-controls') ||
    select.querySelector('[aria-controls]')?.getAttribute('aria-controls');
  const menu = controls && document.getElementById(controls);
  const options = (menu || document).querySelectorAll(
    '[role="option"], [cmdk-item], li, [data-value]',
  );
  for (const option of options) {
    if (option.closest('.custom-select') && !select.contains(option)) continue;
    if (!menu && !select.contains(option)) {
      const list = option.closest('[role="listbox"], [cmdk-list], ul, ol');
      if (!list || visibleMenus.has(list)) continue;
    }
    if (option.querySelector('a, button:not([type="button"])')) continue;
    const values = [
      option.textContent,
      option.getAttribute('data-value'),
      option.getAttribute('value'),
    ];
    if (values.some((value) => value && pattern.test(normalizeText(value))) && canAutoClick(option))
      return option;
  }
}

function canAutoClick(element) {
  if (!(element instanceof HTMLElement)) return false;
  if (element.closest(':disabled, [aria-disabled="true"], a[href]')) return false;
  const control = element.closest('button, input');
  if (control?.form && ['submit', 'reset', 'image'].includes(control.type)) return false;
  return isVisible(element);
}

function getDeclarationFields(form) {
  const fields = { quantities: [], costs: [] };
  for (const field of form.querySelectorAll('input, textarea')) {
    if (
      field.closest('.custom-select') ||
      !['text', 'number', 'url', 'tel', 'textarea'].includes(field.type)
    )
      continue;
    const text = getFieldContextText(field);
    if (TOTAL_AMOUNT_RE.test(text)) fields.total ??= field;
    else if (QUANTITY_RE.test(text)) fields.quantities.push(field);
    else if (ITEM_COST_RE.test(text)) fields.costs.push(field);
    else if (SENDER_ORIGIN_RE.test(text)) fields.sender ??= field;
  }
  return fields;
}

function getFieldContextText(field) {
  return normalizeText(
    [
      field.getAttribute('name'),
      field.getAttribute('placeholder'),
      field.getAttribute('aria-label'),
      ...Array.from(field.labels, (label) => label.textContent),
      getNearestFieldContext(field),
    ]
      .filter(Boolean)
      .join(' '),
  );
}

function getNearestFieldContext(field) {
  let current = field.parentElement;

  while (current && current !== field.form && current !== document.body) {
    const fieldCount = current.querySelectorAll('input, textarea, .custom-select').length;
    if (fieldCount > 1) break;
    const text = normalizeText(current.textContent);
    if (text && text.length <= 160) return text;
    current = current.parentElement;
  }

  return '';
}

function setFieldValue(field, value) {
  if (!field.isConnected || field.readOnly || field.matches(':disabled')) return;

  const prototype =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (setter) {
    setter.call(field, value);
  } else {
    field.value = value;
  }

  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

function getFieldValue(field) {
  return field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
    ? normalizeText(field.value || '')
    : '';
}

function isBlankOrZero(field) {
  return /^(?:0+(?:[.,]0*)?)?$/.test(getFieldValue(field));
}

function rememberCountryFrom(control) {
  lastCountryCode = getCountryFromOriginAttribute(control.closest(ROW_SELECTOR));
  lastCountryRememberedAt = Date.now();
}

function detectCountryCode(form) {
  return (
    getCountryFromOriginAttribute(form.closest(ROW_SELECTOR)) ||
    getRememberedCountryCode() ||
    getCountryFromText(form.closest('[role="dialog"]')?.textContent || '') ||
    getOnlyVisibleOriginCountry() ||
    ''
  );
}

function getRememberedCountryCode() {
  return Date.now() - lastCountryRememberedAt <= REMEMBERED_COUNTRY_TTL ? lastCountryCode : '';
}

function getOnlyVisibleOriginCountry() {
  const codes = new Set(
    [...document.querySelectorAll(ROW_SELECTOR)]
      .filter(isVisible)
      .map(getCountryFromOriginAttribute),
  );

  return codes.size === 1 ? [...codes][0] : '';
}

function getCountryFromOriginAttribute(element) {
  try {
    const origin = JSON.parse(element?.getAttribute(ORIGIN_ATTRIBUTE) || '{}');
    return origin.countryCode || getCountryFromText(origin.countryName || '');
  } catch {
    return '';
  }
}

function isVisible(element) {
  if (!(element instanceof HTMLElement)) return false;

  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return (
    style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
  );
}
