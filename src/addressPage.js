import { setTextContent } from './enhancedParcels/dom.js';
import { getAccessToken, getAuthorization } from './session.js';

const ROOT_CLASS = 'inex-address-page';
const OBSERVED_ATTRIBUTES = ['class', 'style', 'hidden', 'aria-selected', 'data-state'];
const TARIFFS_URL = '/api/v1/front/tariffs/1/list/1/countries';

const addressObserver = new MutationObserver(scheduleEnhanceAddresses);
let addressTimer;
let tariffsRequested = false;
let tariffsByCountry = new Map();

function isAddressesPath() {
  return /^\/(?:en|ka|ru)\/profile\/(?:addresses|foreign-addresses)\/?$/.test(
    window.location.pathname,
  );
}

export function updateAddressPage() {
  const active = isAddressesPath();

  document.documentElement.classList.toggle(ROOT_CLASS, active);
  document.body?.classList.toggle(ROOT_CLASS, active);

  if (!active || !document.body) {
    addressObserver.disconnect();
    return;
  }
  addressObserver.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: OBSERVED_ATTRIBUTES,
  });
  ensureTariffs();
  scheduleEnhanceAddresses();
}

function scheduleEnhanceAddresses() {
  if (!document.documentElement.classList.contains(ROOT_CLASS) || addressTimer) return;

  addressTimer = requestAnimationFrame(() => {
    addressTimer = undefined;
    if (!isAddressesPath()) return;
    enhanceAddresses();
    addressObserver.takeRecords();
  });
}

function enhanceAddresses() {
  for (const tab of document.querySelectorAll('[class*="border-b-2"][class*="cursor-pointer"]')) {
    const countryCode = getTabCountryCode(tab);

    tab.classList.toggle('inex-address-tab', true);
    tab.classList.toggle('inex-address-tab--active', isActiveTab(tab));
    updatePriceLine(tab, tariffsByCountry.get(countryCode));
  }
}

function isActiveTab(tab) {
  return (
    tab.getAttribute('aria-selected') === 'true' ||
    tab.classList.contains('text-secondary-base') ||
    tab.classList.contains('border-b-secondary-base')
  );
}

function getTabCountryCode(tab) {
  return (
    tab.querySelector('img[src*="/country-flags/"]')?.src.match(/\/([A-Z]{2})\.svg$/)?.[1] || ''
  );
}

function updatePriceLine(tab, prices) {
  ensureLabel(tab);

  let priceLine = tab.querySelector(':scope > .inex-address-tab-price');
  if (!prices) {
    priceLine?.remove();
    return;
  }

  if (!priceLine) {
    priceLine = document.createElement('span');
    priceLine.className = 'inex-address-tab-price';
    tab.append(priceLine);
  }

  setTextContent(priceLine, prices);
}

function ensureLabel(tab) {
  if (tab.querySelector(':scope > .inex-address-tab-label')) return;

  const textNode = [...tab.childNodes].find(
    (node) => node.nodeType === Node.TEXT_NODE && node.nodeValue.trim(),
  );
  if (!textNode) return;

  const label = document.createElement('span');
  label.className = 'inex-address-tab-label';
  label.textContent = textNode.nodeValue.trim();
  textNode.replaceWith(label);
}

function ensureTariffs() {
  if (tariffsRequested) return;
  tariffsRequested = true;
  fetch(TARIFFS_URL, { headers: getTariffHeaders() })
    .then((response) => (response.ok ? response.json() : null))
    .then((payload) => {
      tariffsByCountry = parseTariffs(payload);
      tariffsRequested = tariffsByCountry.size > 0;
      scheduleEnhanceAddresses();
    })
    .catch(() => {
      tariffsRequested = false;
    });
}

function getTariffHeaders() {
  const token = getAccessToken();
  return token ? { Authorization: getAuthorization(token), 'Accept-Language': 'ka' } : {};
}

function parseTariffs(payload) {
  return new Map(
    (payload?.data || [])
      .map((country) => [
        country.attributes?.code,
        formatTariff(country.relationships?.shipmentTypes?.data || []),
      ])
      .filter(([countryCode, tariff]) => countryCode && tariff),
  );
}

function formatTariff(shipmentTypes) {
  return shipmentTypes
    .map((shipmentType) => {
      const type = shipmentType.attributes?.shipmentType;
      const range = shipmentType.relationships?.ranges?.data?.[0]?.attributes;
      const currency = shipmentType.relationships?.currency?.data?.attributes?.currencySymbol || '';
      const icon = type === 1 ? '✈️' : type === 4 ? '🚐' : '';
      if (!icon || !range?.tariff) return '';

      return `${icon} ${formatAmount(range.tariff)}${currency}`;
    })
    .filter(Boolean)
    .join(' / ');
}

function formatAmount(value) {
  return Number(value).toLocaleString('en', { maximumFractionDigits: 2 });
}
