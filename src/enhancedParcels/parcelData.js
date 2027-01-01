import { mergeOriginInfo, normalizeTransportType } from './origin.js';
import { getAuthorization } from '../session.js';
import { getCountryName } from '../countries.js';
import { TAKEOUT_STATUS } from './constants.js';

const API_BASE = 'https://inex.ge/api/v1';
const CACHE_STORAGE_KEY = 'inex_enhanced_parcels_data_v9';
const EVENT_FETCH_CONCURRENCY = 6;
let dayFormatter;
let timeFormatter;

export const DATA_TTL = 5 * 60_000;

export async function loadParcelData(token, signal, onList, onProgress, cachedInfo = new Map()) {
  const options = {
    headers: { Authorization: getAuthorization(token), 'Accept-Language': 'en' },
    signal,
  };
  const list = await fetchJson(`${API_BASE}/front/cabinet/parcels?perPage=100`, options);
  signal.throwIfAborted();
  const parcels = flattenParcels(list);
  onList(parcels);

  const activeParcels = [...parcels.values()].filter(
    (parcel) => parcel.status !== Number(TAKEOUT_STATUS),
  );

  await mapWithConcurrency(activeParcels, EVENT_FETCH_CONCURRENCY, async (parcel) => {
    signal.throwIfAborted();
    let events;
    try {
      events = await fetchParcelEvents(parcel.id, options);
    } catch {
      signal.throwIfAborted();
      events = cachedInfo.get(parcel.tracking);
      if (events?.eventCount === undefined || events.id !== parcel.id) return;
    }
    signal.throwIfAborted();
    const { latestEvent, eventCount } = events;
    const next = { ...parcel, latestEvent, eventCount };
    next.arrived = isArrivedParcel(next);
    next.previewStatusText = getEventLabel(next.latestEvent);
    next.processText = formatProcessText(parcel.processText, latestEvent);
    parcels.set(parcel.tracking, next);
    onProgress();
  });

  return parcels;
}

export function readParcelDataCache(owner) {
  if (!owner) return null;
  try {
    const cache = JSON.parse(localStorage.getItem(CACHE_STORAGE_KEY));
    if (
      cache?.owner !== owner ||
      !Number.isFinite(cache.fetchedAt) ||
      !Array.isArray(cache.parcels)
    )
      return null;

    const info = new Map();
    for (const parcel of cache.parcels) {
      parcel.processText = formatProcessText(formatEta(parcel.expectedArrival), parcel.latestEvent);
      info.set(parcel.tracking, parcel);
    }
    return { fetchedAt: cache.fetchedAt, info };
  } catch {
    return null;
  }
}

export function writeParcelDataCache(info, owner) {
  if (!owner) return;
  try {
    localStorage.setItem(
      CACHE_STORAGE_KEY,
      JSON.stringify({ owner, fetchedAt: Date.now(), parcels: [...info.values()] }),
    );
  } catch {
    return;
  }
}

export function clearParcelDataCache() {
  localStorage.removeItem(CACHE_STORAGE_KEY);
}

export function parseDate(value) {
  if (!value) return null;

  let normalized = value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) normalized = `${value}T00:00:00`;
  else if (/^\d{4}-\d{2}-\d{2} /.test(value)) normalized = value.replace(' ', 'T');
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return null;

  return date;
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return response.json();
}

async function mapWithConcurrency(items, limit, callback) {
  let index = 0;

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const currentIndex = index++;
        await callback(items[currentIndex]);
      }
    }),
  );
}

function flattenParcels(list) {
  const parcels = new Map();

  for (const flight of list?.data || []) {
    const expectedArrival = flight.attributes?.expectedArrivedDate;
    const processText = formatEta(expectedArrival);
    const flightOrigin = getOriginInfo(flight);
    for (const locationType of ['deliveryLocations', 'locations']) {
      for (const location of flight.relationships?.[locationType]?.data || []) {
        const locationOrigin = getOriginInfo(location);
        for (const customer of location.relationships?.customers?.data || []) {
          for (const parcel of customer.relationships?.parcels?.data || []) {
            const tracking = parcel.relationships?.parcelTrackings?.data?.[0]?.attributes?.tracking;
            if (!tracking) continue;

            parcels.set(tracking, {
              id: parcel.id,
              status: Number(parcel.attributes?.status),
              tracking,
              description: getParcelDescription(parcel),
              expectedArrival,
              processText,
              origin: mergeOriginInfo(getOriginInfo(parcel), locationOrigin, flightOrigin),
            });
          }
        }
      }
    }
  }

  return parcels;
}

function getParcelDescription({ attributes, relationships }) {
  const items = relationships?.declaration?.data?.relationships?.items?.data;
  const description = items?.[0]?.attributes?.description;
  if (typeof description === 'string' && description.trim()) return description.trim();

  for (const key of ['description', 'comment', 'title', 'name', 'itemDescription', 'productName']) {
    const value = attributes?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }

  return '';
}

function getOriginInfo(item) {
  return mergeOriginInfo(getCountryInfo(item?.attributes), getTransportInfo(item?.attributes));
}

function getCountryInfo(attributes) {
  const countryCode = getShipmentRouteCountry(attributes?.name);
  if (!countryCode) return {};

  return { countryCode, countryName: getCountryName(countryCode) };
}

function getShipmentRouteCountry(name) {
  const routeCode = String(name || '').match(/^([A-Z]{2})(?:-|$)/)?.[1];
  const countries = {
    CH: 'CN',
    CN: 'CN',
    GR: 'GR',
    TK: 'TR',
    TR: 'TR',
    US: 'US',
  };

  return countries[routeCode] || '';
}

function getTransportInfo(attributes) {
  const transportType = normalizeTransportType(attributes?.shipmentType);
  if (!transportType) return {};

  const names = { air: 'Air', road: 'Road', sea: 'Sea' };
  return { transportType, transportName: names[transportType] };
}

async function fetchParcelEvents(parcelId, options) {
  const events = await fetchJson(`${API_BASE}/front/cabinet/parcels/${parcelId}/events`, options);
  const event = events?.data?.[0];
  if (!event) return { latestEvent: null, eventCount: 0 };

  return {
    latestEvent: {
      name: event.relationships?.logisticEvent?.data?.attributes?.name,
      type: event.relationships?.logisticEvent?.data?.attributes?.type,
      date: event.attributes?.eventHappenedAt,
    },
    eventCount: events.data.length,
  };
}

function isArrivedParcel(parcel) {
  if (!parcel.eventCount) return false;
  return (parcel.latestEvent?.type || parcel.latestEvent?.name) === 'DistributionInPickupLocation';
}

function getEventLabel(event) {
  const type = event?.type || event?.name;
  const labels = {
    Received: 'Warehouse',
    Departure: 'In transit',
    Sent: 'Sent',
    Landed: 'Landed',
    DestinationTerminalProcessStarted: 'Terminal',
    DestinationTerminalProcessFinished: 'Terminal done',
    DestinationClearanceStarted: 'Customs',
    DestinationClearanceFinished: 'Customs done',
    DistributionInHub: 'Hub',
    DistributionInPickupLocation: 'Pickup soon',
  };

  return labels[type] || event?.name?.replace(/ Process /g, ' ') || '';
}

function formatProcessText(eta, event) {
  return [formatDateTime(event?.date), eta].filter(Boolean).join(' · ');
}

function formatEta(value) {
  const date = formatDate(value);
  return date ? `ETA ${date}` : '';
}

function formatDate(value) {
  const date = parseDate(value);
  if (!date) return '';

  dayFormatter ??= new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });
  return dayFormatter.format(date);
}

function formatDateTime(value) {
  const date = parseDate(value);
  if (!date) return '';

  const dayLabel = formatRelativeDay(date);
  timeFormatter ??= new Intl.DateTimeFormat('en', {
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
  });

  return `${dayLabel}, ${timeFormatter.format(date)}`;
}

function formatRelativeDay(date) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const day = new Date(date);
  day.setHours(0, 0, 0, 0);

  const diffDays = Math.round((today.getTime() - day.getTime()) / 86_400_000);

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return '1 day ago';
  if (diffDays > 1 && diffDays < 7) return `${diffDays} days ago`;

  return formatDate(date);
}
