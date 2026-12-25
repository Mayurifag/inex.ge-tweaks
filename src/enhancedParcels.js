import {
  GM_addStyle,
  GM_getValue,
  GM_registerMenuCommand,
  GM_setValue,
  GM_unregisterMenuCommand,
} from '$';
import enhancedParcelsCss from './enhancedParcels.css?raw';
import { updateRowInvoiceControls } from './declarationHelper.js';
import { getAccessToken, getAuthorType, getJwtSubject } from './session.js';
import {
  ACTIONS_CLASS,
  ARRIVED_RE,
  DECLARATION_STATUS_RE,
  DESCRIPTION_ATTRIBUTE,
  DETAIL_USER_FIELD_ATTRIBUTE,
  FILTER_STORAGE_KEY,
  GROUP_SELECTOR,
  HIDDEN_CLASS,
  isParcelsPath,
  OBSERVED_ATTRIBUTES,
  ORIGIN_ATTRIBUTE,
  ROOT_CLASS,
  ROW_SELECTOR,
  SIDE_CLASS,
  STORAGE_KEY,
  SYSTEM_USER_RE,
  TAKEOUT_RE,
  TAKEOUT_STATUS,
  TRACKING_CODE_ATTRIBUTE,
  USER_DETAIL_LABEL_RE,
} from './enhancedParcels/constants.js';
import {
  bindDeclarationEvents,
  getRowDeclarationButton,
  isDeclarationFormOpen,
  moveElement,
  pruneMovedElements,
  restoreMovedParcelDom,
} from './enhancedParcels/declarationDom.js';
import {
  add,
  findAllByClasses,
  findAllByText,
  findByClasses,
  normalizeText,
  setTextContent,
} from './enhancedParcels/dom.js';
import {
  clearParcelDataCache,
  DATA_TTL,
  loadParcelData,
  parseDate,
  readParcelDataCache,
  writeParcelDataCache,
} from './enhancedParcels/parcelData.js';
import { getOriginLabel, getOriginTooltip, hasOriginInfo } from './enhancedParcels/origin.js';
import { renderRowSections } from './enhancedParcels/rowSections.js';

const PAID_RE = /^(?:Paid|is paid|გადახდილია|оплачено)$/i;
const AMOUNT_RE = /^(?:[\d.,]+\s*[₾$€¥£₺₽]|[₾$€¥£₺₽]\s*[\d.,]+)/;
const parcelObserver = new MutationObserver((mutations) => {
  let pageChanged = false;
  for (const { target, type } of mutations) {
    const element = target instanceof Element ? target : target.parentElement;
    const row = element?.closest(ROW_SELECTOR);
    if (row) renderedRows.delete(row);
    if (!row || type !== 'attributes') pageChanged = true;
  }
  if (pageChanged) scheduleEnhance();
  else scheduleRows();
});
const statusPreviews = new WeakMap();
let renderedRows = new WeakMap();
let visibleRows;
let pageDirty = false;
let menuCommandId;
let trimRaf;
let parcelRequest;
let parcelDataToken;
let parcelAuthorType;
let nextParcelFetch = 0;
let parcelInfoByTracking = new Map();

export function applyEnhancedParcels() {
  GM_addStyle(enhancedParcelsCss);
  registerMenuCommand();
  bindDeclarationEvents(refreshParcelDataSoon, invalidateParcelData);
  addEventListener('storage', scheduleEnhance);
}

function isEnabled() {
  return GM_getValue(STORAGE_KEY, true);
}

function setEnabled(value) {
  GM_setValue(STORAGE_KEY, value);
  registerMenuCommand();

  if (!value && isParcelsPath()) {
    location.reload();
    return;
  }

  updateEnhancedParcels();
}

export function updateEnhancedParcels() {
  const active = isParcelsPath() && isEnabled();
  const wasActive = document.documentElement.classList.contains(ROOT_CLASS);

  document.documentElement.classList.toggle(ROOT_CLASS, active);
  document.body?.classList.toggle(ROOT_CLASS, active);

  if (!active) {
    if (wasActive) {
      parcelObserver.disconnect();
      restoreMovedParcelDom();
      resetParcelData();
    }
    return;
  }

  localStorage.setItem(FILTER_STORAGE_KEY, 'false');
  removeTakeoutStatusFilter();
  if (!document.body) return;
  observeDom();
  scheduleEnhance();
}

function registerMenuCommand() {
  if (menuCommandId) GM_unregisterMenuCommand(menuCommandId);

  const enabled = isEnabled();
  menuCommandId = GM_registerMenuCommand(`Enhanced parcels: ${enabled ? 'on' : 'off'}`, () =>
    setEnabled(!enabled),
  );
}

function removeTakeoutStatusFilter() {
  const url = new URL(window.location.href);
  if (url.searchParams.get('status') !== TAKEOUT_STATUS) return;

  url.searchParams.delete('status');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

function observeDom() {
  parcelObserver.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: OBSERVED_ATTRIBUTES,
  });
}

function scheduleEnhance() {
  pageDirty = true;
  scheduleRows();
}

function scheduleRows() {
  visibleRows = undefined;
  scheduleRender();
}

function scheduleRender() {
  if (!document.documentElement.classList.contains(ROOT_CLASS) || trimRaf) return;

  trimRaf = requestAnimationFrame(() => {
    trimRaf = undefined;
    if (!document.documentElement.classList.contains(ROOT_CLASS)) return;
    enhanceParcelsDom();
    parcelObserver.takeRecords();
  });
}

function enhanceParcelsDom() {
  ensureParcelData();

  if (isDeclarationFormOpen()) return;

  if (pageDirty) {
    enhanceChrome();
    enhanceTabsAndPanel();
    enhanceLocations();
  }

  const scanRows = !visibleRows;
  if (scanRows) {
    visibleRows = enhanceRows();
    renderOrigins(visibleRows);
    hideEmptyGroups();
  } else {
    let changed = false;
    for (const item of visibleRows) {
      const info = parcelInfoByTracking.get(item.trackingCode);
      if (item.parcelInfo === info) continue;
      updateRowProgress(item, info);
      changed = true;
    }
    if (!changed) return;
  }
  renderRowSections(visibleRows, scheduleRows, scanRows);
  if (pageDirty) enhanceParcelLabels();
  pageDirty = false;
}

function invalidateParcelData() {
  clearParcelDataCache();
  resetParcelData();
}

function resetParcelData() {
  parcelRequest?.abort();
  parcelRequest = undefined;
  parcelDataToken = undefined;
  parcelAuthorType = undefined;
  if (parcelInfoByTracking.size) {
    for (const row of document.querySelectorAll(ROW_SELECTOR)) {
      const tracking = row.querySelector(`[${TRACKING_CODE_ATTRIBUTE}]`);
      updateTrackingDisplay(tracking, getTrackingCode(tracking), '');
      updateStatusDisplay(getRowStatus(row));
      updateOriginIndicator(tracking);
      row.removeAttribute(ORIGIN_ATTRIBUTE);
      row.querySelector('.inex-enhanced-parcels__process')?.remove();
    }
  }
  renderedRows = new WeakMap();
  setParcelInfo(new Map());
  nextParcelFetch = 0;
}

function setParcelInfo(info) {
  parcelInfoByTracking = info;
  visibleRows = undefined;
}

function refreshParcelDataSoon() {
  setTimeout(() => {
    invalidateParcelData();
    scheduleEnhance();
  }, 1500);
}

function enhanceChrome() {
  const header = add(findByClasses('div', ['fixed', 'top-0', 'h-24', 'z-[10000]']), 'header');
  const mobileHeader = add(
    findByClasses('div', ['sticky', 'top-0', 'h-16', 'md:hidden']),
    'mobile-header',
  );
  add(findByClasses('div', ['fixed', 'top-24', 'w-72']), 'sidebar');
  add(findByClasses('div', ['md:ml-72', 'md:mt-24']), 'content');
  hideAccountName(header);
  hideAccountName(mobileHeader);
  hideNotifications(header, mobileHeader);

  for (const link of findAllByClasses(document, ['px-6', 'py-2.5', 'gap-x-3'])) {
    add(link, 'sidebar-link');
  }
  for (const link of findAllByClasses(document, ['pl-14', 'py-2'])) {
    add(link, 'sidebar-child-link');
  }
}

function enhanceTabsAndPanel() {
  add(findByClasses('div', ['flex-col', 'gap-y-3', 'px-3']), 'page');
  add(findByClasses('div', ['sticky', 'top-0', 'z-10', 'bg-white']), 'tabs-wrap');
  const tabs = add(findByClasses('div', ['no-scrollbar', 'overflow-x-scroll']), 'tabs');
  add(findByClasses('div', ['subtle-scrollbar', 'overflow-y-auto']), 'scroll');
  const panel = add(
    findByClasses('div', ['rounded-lg', 'bg-additional-background-2', 'md:p-6']),
    'panel',
  );
  add(panel?.firstElementChild, 'panel-header');

  document.querySelector('[title="Toggle filters"]')?.classList.toggle(HIDDEN_CLASS, true);
  document.querySelector('form[class*="2xl:flex-row"]')?.classList.toggle(HIDDEN_CLASS, true);

  for (const tab of tabs?.children || []) {
    add(tab, 'tab');
    tab.firstElementChild?.classList.toggle(HIDDEN_CLASS, true);
    tab.classList.toggle(HIDDEN_CLASS, TAKEOUT_RE.test(tab.textContent || ''));
  }
}

function enhanceLocations() {
  for (const flight of findAllByClasses(document, ['relative', 'rounded-[20px]'])) {
    add(flight, 'flight');
    add(flight.firstElementChild, 'flight-header');
    for (const noisy of findAllByClasses(flight, ['justify-between', 'py-2'])) {
      noisy.classList.toggle(HIDDEN_CLASS, true);
    }
    for (const noisy of findAllByClasses(flight, ['-mx-1', 'rounded-full'])) {
      noisy.classList.toggle(HIDDEN_CLASS, true);
    }
    for (const noisy of findAllByClasses(flight, ['border-t-1'])) {
      noisy.classList.toggle(HIDDEN_CLASS, true);
    }
  }

  for (const group of document.querySelectorAll(GROUP_SELECTOR)) {
    add(group, 'location');
    add(group.firstElementChild, 'location-header');
    add(group.querySelector('[class*="flex"][class*="flex-col"][class*="gap-y-1"]'), 'rows');
  }
}

function enhanceRows() {
  pruneMovedElements();

  const rows = [];
  for (const row of document.querySelectorAll(ROW_SELECTOR)) {
    const cached = renderedRows.get(row);
    const item = cached || readRow(row);
    if (!item) continue;
    const parcelInfo = parcelInfoByTracking.get(item.trackingCode);
    if (cached && item.parcelInfo === parcelInfo) {
      rows.push(item);
      continue;
    }
    const takeout =
      parcelInfo?.status === Number(TAKEOUT_STATUS) || matchesStatusText(item.status, TAKEOUT_RE);
    row.classList.toggle(HIDDEN_CLASS, takeout);
    if (takeout) {
      renderedRows.delete(row);
      continue;
    }
    if (!cached) {
      enhanceRow(item);
      renderedRows.set(row, item);
    }
    updateTrackingDisplay(
      item.tracking,
      item.trackingCode,
      item.description || parcelInfo?.description || '',
    );
    item.eta = getEtaTime(parcelInfo);
    item.origin = parcelInfo?.origin;
    updateRowProgress(item, parcelInfo);
    rows.push(item);
  }
  return rows;
}

function readRow(row) {
  const info = [...row.children].find((child) => !child.classList.contains(SIDE_CLASS));
  if (!info) return;
  const tracking = getTrackingElement(info);
  return {
    row,
    info,
    tracking,
    trackingCode: getTrackingCode(tracking),
    status: getRowStatus(row),
  };
}

function enhanceRow(item) {
  const { row, info, tracking, status } = item;
  add(row, 'row');
  const children = [...row.children].filter(
    (child) => child !== info && !child.classList.contains(SIDE_CLASS),
  );
  add(info, 'row-info');
  add(tracking, 'tracking');
  add(status, 'status');
  const side = ensureSideCell(row);
  const actions = ensureActionsCell(side);
  const candidates = [...actions.children, ...children];
  updateRowInvoiceControls(row);
  const price = add(candidates.find(isPriceElement), 'price');
  const paid = getRowPaidElement(candidates);
  const declaration =
    candidates.find(
      (element) => getRowDeclarationButton(element) || isDeclarationStatusElement(element),
    ) ||
    (children.length > 1 && children[0] !== price && children[0] !== paid ? children[0] : null);

  add(declaration, 'declaration');
  normalizeDeclarationControl(declaration);
  normalizePaidControl(paid);
  moveElement(declaration, actions);
  moveElement(price, actions);
  moveElement(paid, actions);
  enhanceInfo(item, side);
  enhancePrice(price);
  movePaidPriceToTooltip(price, paid);
}

function enhanceInfo(item, side) {
  const { info, tracking, trackingCode, status } = item;
  findByClasses('*', ['h-10', 'w-10', 'rounded-full'], info)?.classList.toggle(HIDDEN_CLASS, true);
  add(info.firstElementChild, 'row-content');
  const body = add(findByClasses('div', ['flex-col', 'justify-center'], info), 'row-body');
  const meta = add(findByClasses('div', ['flex-wrap'], info), 'meta');

  if (tracking?.parentElement) add(tracking.parentElement, 'tracking-line');
  item.statusCell = ensureStatusCell(side, status);

  for (const empty of body?.querySelectorAll('div:empty') || [])
    empty.classList.toggle(HIDDEN_CLASS, true);
  hidePaidItemCost(meta);
  for (const website of meta?.querySelectorAll('a[href]') || [])
    website.classList.toggle(HIDDEN_CLASS, true);
  for (const dot of findAllByClasses(meta, ['h-1', 'w-1']))
    dot.classList.toggle(HIDDEN_CLASS, true);
  for (const icon of status?.querySelectorAll('svg') || [])
    icon.classList.toggle(HIDDEN_CLASS, true);

  const descriptionSource = tracking && getDescriptionSource(body, tracking, status, trackingCode);
  if (descriptionSource && descriptionSource.element !== body)
    descriptionSource.element.classList.toggle('inex-enhanced-parcels__description', true);

  item.description = descriptionSource?.text;
}

function updateRowProgress(item, parcelInfo) {
  const { row, status, statusCell } = item;
  updateStatusDisplay(status, parcelInfo);
  const arrived = isArrivedRow(status, parcelInfo);
  item.parcelInfo = parcelInfo;
  item.arrived = arrived;
  item.eventCount = parcelInfo?.eventCount ?? 0;
  row.classList.toggle('inex-enhanced-parcels__row--pending', !arrived && !item.eventCount);
  statusCell?.classList.toggle(HIDDEN_CLASS, arrived);
  status?.classList.toggle(HIDDEN_CLASS, arrived);
  updateProcessLine(statusCell, parcelInfo, arrived);
}

function hideNotifications(header, mobileHeader) {
  const desktopActions = header?.lastElementChild;
  for (const action of [
    desktopActions?.children[0],
    desktopActions?.children[1],
    mobileHeader?.firstElementChild?.children[1],
  ]) {
    if (
      !action ||
      action.matches('.inex-enhanced-parcels__account-id') ||
      action.querySelector('.inex-enhanced-parcels__account-id')
    )
      continue;
    action.classList.toggle(HIDDEN_CLASS, true);
  }
}

function hideAccountName(root) {
  for (const account of findAllByText(root, /^IG\d+$/)) {
    const textWrap = account.parentElement;
    const shell = textWrap?.parentElement;

    account.previousElementSibling?.classList.toggle(HIDDEN_CLASS, true);
    add(account, 'account-id');
    add(textWrap, 'account-wrap');
    add(shell, 'account-shell');
  }
}

function hidePaidItemCost(meta) {
  const price = meta?.firstElementChild;
  const text = price?.textContent?.trim() || '';
  if (AMOUNT_RE.test(text)) {
    price.classList.toggle(HIDDEN_CLASS, true);
  }
}

function getTrackingElement(info) {
  return (
    findByClasses('*', ['[direction:ltr]'], info) || findByClasses('*', ['[direction:rtl]'], info)
  );
}

function enhanceParcelLabels() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let currentUserNames;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const label = node.parentElement;
    const text = node.nodeValue.trim();
    if (text === 'Online Parcels') {
      if (label.textContent.trim() === text) add(label, 'page-title');
      continue;
    }
    if (!USER_DETAIL_LABEL_RE.test(text)) continue;
    const labelText = normalizeText(label.textContent).replace(/:$/, '');
    if (!USER_DETAIL_LABEL_RE.test(labelText)) continue;
    currentUserNames ??= getCurrentUserNames();
    const field = getDetailField(label, labelText);
    const value = getDetailFieldValue(label, field, labelText);
    const redundant = isRedundantUserValue(value, currentUserNames);

    if (field && redundant) {
      field.classList.toggle(HIDDEN_CLASS, true);
      field.toggleAttribute(DETAIL_USER_FIELD_ATTRIBUTE, true);
    } else if (field?.hasAttribute(DETAIL_USER_FIELD_ATTRIBUTE)) {
      field.classList.remove(HIDDEN_CLASS);
      field.removeAttribute(DETAIL_USER_FIELD_ATTRIBUTE);
    }
  }
}

function getDetailField(label, labelText) {
  const parcelRow = label.closest(ROW_SELECTOR);
  let field = label.parentElement;

  while (field && field !== document.body && field !== parcelRow) {
    const text = normalizeText(field.textContent || '');
    const value = getValueAfterLabel(text, labelText);
    if (value && text.length <= 180) return field;
    field = field.parentElement;
  }

  return null;
}

function getDetailFieldValue(label, field, labelText) {
  const siblingValue = normalizeText(label.nextElementSibling?.textContent || '');
  if (siblingValue) return siblingValue;

  if (normalizeText(label.parentElement?.textContent || '').replace(/:$/, '') === labelText) {
    const parentSiblingValue = normalizeText(
      label.parentElement?.nextElementSibling?.textContent || '',
    );
    if (parentSiblingValue) return parentSiblingValue;
  }

  return getValueAfterLabel(normalizeText(field?.textContent || ''), labelText);
}

function getValueAfterLabel(text, label) {
  const index = text.toLowerCase().indexOf(label.toLowerCase());
  if (index < 0) return '';

  return normalizeText(text.slice(index + label.length).replace(/^\s*[:：-]\s*/, ''));
}

function isRedundantUserValue(value, currentUserNames) {
  const text = normalizeText(value);
  if (!text) return false;
  if (SYSTEM_USER_RE.test(text)) return true;
  return currentUserNames.has(normalizePersonName(text));
}

function getCurrentUserNames() {
  const names = new Set();

  for (const account of document.querySelectorAll('.inex-enhanced-parcels__account-id')) {
    addCurrentUserName(names, account.previousElementSibling?.textContent);

    const accountId = normalizeText(account.textContent || '');
    const accountText = normalizeText(account.parentElement?.textContent || '').replace(
      accountId,
      '',
    );
    addCurrentUserName(names, accountText);
  }

  return names;
}

function addCurrentUserName(names, value) {
  const name = normalizePersonName(value || '');
  if (name) names.add(name);
}

function normalizePersonName(value) {
  return normalizeText(value)
    .replace(/\bIG\d+\b/gi, '')
    .replace(/[^\w\u10a0-\u10ff]+/g, ' ')
    .toLowerCase()
    .trim();
}

function hideEmptyGroups() {
  for (const group of document.querySelectorAll(
    `${GROUP_SELECTOR}, .inex-enhanced-parcels__flight`,
  )) {
    const rows = [...group.querySelectorAll(ROW_SELECTOR)];
    group.classList.toggle(
      HIDDEN_CLASS,
      rows.length > 0 && rows.every((row) => row.classList.contains(HIDDEN_CLASS)),
    );
  }
}

function getEtaTime(info) {
  const time = parseDate(info?.expectedArrival)?.getTime();
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
}

function updateProcessLine(statusCell, info, arrived) {
  let process = statusCell.querySelector('.inex-enhanced-parcels__process');

  if (arrived || !info?.processText) {
    process?.remove();
    return;
  }

  if (!process) {
    process = document.createElement('span');
    process.className = 'inex-enhanced-parcels__process';
    statusCell.append(process);
  }

  setTextContent(process, info.processText);
}

function updateStatusDisplay(status, info) {
  if (!status) return;
  const previous = statusPreviews.get(status);
  const current = status.textContent;
  const original = current === previous?.preview ? previous.original : current;
  const preview = info?.previewStatusText;
  if (preview) statusPreviews.set(status, { original, preview });
  else statusPreviews.delete(status);
  setTextContent(status, preview || original);
}

function ensureSideCell(row) {
  let side = row.querySelector(`:scope > .${SIDE_CLASS}`);
  if (!side) {
    side = document.createElement('span');
    side.className = SIDE_CLASS;
    row.append(side);
  }

  return side;
}

function ensureStatusCell(side, status) {
  let cell = side.querySelector(':scope > .inex-enhanced-parcels__status-cell');
  if (!cell) {
    cell = document.createElement('span');
    cell.className = 'inex-enhanced-parcels__status-cell';
    side.prepend(cell);
  }

  moveElement(status, cell);
  return cell;
}

function ensureActionsCell(side) {
  let actions = side.querySelector(`:scope > .${ACTIONS_CLASS}`);
  if (!actions) {
    actions = document.createElement('span');
    actions.className = ACTIONS_CLASS;
    side.append(actions);
  }

  return actions;
}

function getRowPaidElement(candidates) {
  for (const candidate of candidates) {
    if (isPaidElement(candidate)) return candidate;
    const label = findAllByText(candidate, PAID_RE).at(-1);
    if (label) return label.closest('.inex-enhanced-parcels__paid') || label;
  }

  return undefined;
}

function isPriceElement(element) {
  return (
    [...element.querySelectorAll('button')].some((button) =>
      /^\s*Pay\s*$/i.test(button.textContent || ''),
    ) || findAllByClasses(element, ['rounded-[10px]']).length >= 2
  );
}

function isPaidElement(element) {
  return PAID_RE.test(normalizeText(element.textContent));
}

function isDeclarationStatusElement(element) {
  return DECLARATION_STATUS_RE.test(normalizeText(element?.textContent || ''));
}

function normalizeDeclarationControl(declaration) {
  if (!declaration) return;

  declaration.classList.toggle('inex-enhanced-parcels__price', false);
  const button = getRowDeclarationButton(declaration);
  if (!button) return;

  setTextContent(button.querySelector('span') || button, 'Needs Declaration');
  if (button.ariaLabel !== 'Needs Declaration') button.ariaLabel = 'Needs Declaration';
  if (button.title !== 'Create declaration') button.title = 'Create declaration';
}

function normalizePaidControl(paid) {
  if (!paid || paid.classList.contains('inex-enhanced-parcels__paid')) return;
  add(paid, 'paid');

  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '2');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M20 6 9 17l-5-5');
  icon.append(path);

  const label = document.createElement('span');
  setTextContent(label, 'Paid');

  paid.replaceChildren(icon, label);
}

function movePaidPriceToTooltip(price, paid) {
  if (!price) return;

  const amount = price.querySelector('.inex-enhanced-parcels__amount');
  amount?.classList.toggle(HIDDEN_CLASS, !!paid);
  if (!paid) return;
  const amountText = normalizeText(amount?.textContent || '');
  if (!amountText) return;

  if (paid.title !== amountText) paid.title = amountText;
  const label = `Paid - ${amountText}`;
  if (paid.ariaLabel !== label) paid.ariaLabel = label;
}

function getTrackingCode(tracking) {
  if (!tracking) return '';

  const saved = tracking.getAttribute(TRACKING_CODE_ATTRIBUTE);
  const value = tracking.textContent?.trim() || '';
  const description = tracking.getAttribute(DESCRIPTION_ATTRIBUTE);

  if (saved && (!value || value === saved || value === description)) return saved;

  if (value) {
    tracking.setAttribute(TRACKING_CODE_ATTRIBUTE, value);
    tracking.removeAttribute(DESCRIPTION_ATTRIBUTE);
  }
  return value;
}

function updateTrackingDisplay(tracking, trackingCode, description) {
  if (!tracking) return;

  const text = description ? prettifyPackageName(description) : trackingCode;
  if (text && tracking.textContent?.trim() !== text) tracking.textContent = text;
  if (description) {
    if (tracking.getAttribute(DESCRIPTION_ATTRIBUTE) !== text)
      tracking.setAttribute(DESCRIPTION_ATTRIBUTE, text);
  } else {
    tracking.removeAttribute(DESCRIPTION_ATTRIBUTE);
  }
  tracking.classList.toggle(HIDDEN_CLASS, false);
}

function updateOriginIndicator(tracking, origin) {
  const line = tracking?.parentElement;
  if (!line) return;

  let indicator = line.querySelector('.inex-enhanced-parcels__origin');
  if (!hasOriginInfo(origin)) {
    indicator?.remove();
    return;
  }

  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'inex-enhanced-parcels__origin';
    tracking.before(indicator);
  }

  const transportType = origin.transportType || '';
  setTextContent(indicator, getOriginLabel(origin));
  const tooltip = getOriginTooltip(origin);
  if (indicator.title !== tooltip) indicator.title = tooltip;
  if (indicator.dataset.tooltip !== tooltip) indicator.dataset.tooltip = tooltip;
  if (indicator.dataset.transport !== transportType) indicator.dataset.transport = transportType;
}

function renderOrigins(rows) {
  const countries = new Map();
  for (const item of rows) {
    item.group = item.row.closest(GROUP_SELECTOR);
    if (!item.group || !item.origin?.countryCode) continue;
    if (!countries.has(item.group)) countries.set(item.group, item.origin);
    else if (countries.get(item.group)?.countryCode !== item.origin.countryCode)
      countries.set(item.group, null);
  }

  for (const { row, tracking, group, origin } of rows) {
    const sibling = countries.get(group);
    const display =
      !hasOriginInfo(origin) && sibling
        ? { countryCode: sibling.countryCode, countryName: sibling.countryName }
        : origin;
    storeOriginInfo(row, display);
    updateOriginIndicator(tracking, display);
  }
}

function storeOriginInfo(row, origin) {
  if (!row) return;

  if (!hasOriginInfo(origin)) {
    row.removeAttribute(ORIGIN_ATTRIBUTE);
    return;
  }

  const value = JSON.stringify(origin);
  if (row.getAttribute(ORIGIN_ATTRIBUTE) !== value) row.setAttribute(ORIGIN_ATTRIBUTE, value);
}

function getDescriptionSource(body, tracking, status, trackingCode) {
  if (!body) return null;

  const trackingLine = tracking?.parentElement;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const text = normalizeText(node.nodeValue || '');
      const parent = node.parentElement;
      if (!text || text === trackingCode || !parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest(`.${HIDDEN_CLASS}`)) return NodeFilter.FILTER_REJECT;
      if (trackingLine?.contains(parent) || status?.contains(parent))
        return NodeFilter.FILTER_REJECT;
      if (isDescriptionNoise(text)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  if (!walker.nextNode()) return null;

  return {
    text: normalizeText(walker.currentNode.nodeValue || ''),
    element: walker.currentNode.parentElement,
  };
}

function isArrivedRow(status, info) {
  if (info && typeof info.arrived === 'boolean') return info.arrived;
  return matchesStatusText(status, ARRIVED_RE);
}

function getRowStatus(row) {
  return (
    row.querySelector('.inex-enhanced-parcels__status') ||
    findByClasses('div', ['rounded-full', 'tracking-1'], row)
  );
}

function matchesStatusText(element, pattern) {
  return pattern.test(normalizeText(element?.textContent || ''));
}

function isDescriptionNoise(text) {
  return AMOUNT_RE.test(text) || PAID_RE.test(text) || /^[·•]$/.test(text);
}

function prettifyPackageName(value) {
  const text = normalizeText(value).replace(/[_-]+/g, ' ');
  if (!/[a-z]/i.test(text) || text !== text.toUpperCase()) return text;

  return text.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function enhancePrice(price) {
  if (!price) return;

  price.classList.toggle('inex-enhanced-parcels__declaration', false);
  const badges = findAllByClasses(price, ['rounded-[10px]']);
  add(badges[0], 'weight');
  add(badges[1], 'amount');

  for (const paid of findAllByText(price, PAID_RE)) {
    paid.classList.toggle(HIDDEN_CLASS, true);
  }
  for (const icon of price.querySelectorAll('svg.lucide-check'))
    icon.classList.toggle(HIDDEN_CLASS, true);
  for (const tooltip of findAllByClasses(price, ['cursor-help']))
    tooltip.classList.toggle(HIDDEN_CLASS, true);
  const buttons = [...price.querySelectorAll('button')];
  for (const button of buttons) add(button, 'pay');
  const hasVisibleButton = buttons.some((button) => !button.classList.contains(HIDDEN_CLASS));
  const hasVisibleBadge = badges.some((badge) => !badge.classList.contains(HIDDEN_CLASS));
  price.classList.toggle(HIDDEN_CLASS, !hasVisibleButton && !hasVisibleBadge);
}

function ensureParcelData() {
  const token = getAccessToken();
  const authorType = getAuthorType();
  if (parcelDataToken !== token || parcelAuthorType !== authorType) {
    resetParcelData();
    parcelDataToken = token;
    parcelAuthorType = authorType;
  }
  if (!token || parcelRequest || Date.now() < nextParcelFetch) return;

  const subject = getJwtSubject(token);
  const owner = subject && `${authorType}:${subject}`;
  const cached = readParcelDataCache(owner);
  if (cached) {
    setParcelInfo(cached.info);
    nextParcelFetch = cached.fetchedAt + DATA_TTL;
    if (Date.now() < nextParcelFetch) return;
  }
  const previous = parcelInfoByTracking;
  parcelRequest = new AbortController();
  const { signal } = parcelRequest;
  function isCurrent() {
    if (signal.aborted) return false;
    if (getAccessToken() === token && getAuthorType() === authorType) return true;
    resetParcelData();
    scheduleRender();
    return false;
  }
  loadParcelData(
    token,
    signal,
    (info) => {
      if (!isCurrent()) return;
      setParcelInfo(info);
      scheduleRender();
    },
    scheduleRender,
    previous,
  )
    .then((info) => {
      if (!isCurrent()) return;
      nextParcelFetch = Date.now() + DATA_TTL;
      writeParcelDataCache(info, owner);
    })
    .catch(() => {
      if (!isCurrent()) return;
      nextParcelFetch = Date.now() + 30_000;
    })
    .finally(() => {
      if (!signal.aborted) parcelRequest = undefined;
    });
}
