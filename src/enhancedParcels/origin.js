import { getCountryFromText } from '../countries.js';

export function mergeOriginInfo(...items) {
  const origin = {};

  for (const item of items) {
    origin.countryCode ||= item?.countryCode || '';
    origin.countryName ||= item?.countryName || '';
    origin.transportName ||= item?.transportName || '';
    origin.transportType ||= item?.transportType || '';
  }

  return origin;
}

export function hasOriginInfo(origin) {
  return Boolean(
    origin?.countryCode || origin?.countryName || origin?.transportName || origin?.transportType,
  );
}

export function getOriginLabel(origin) {
  const icons = { air: '✈️', road: '🚚', sea: '🚢' };
  return [getCountryFlag(origin), icons[origin.transportType]].filter(Boolean).join(' ');
}

export function normalizeTransportType(value) {
  const types = { 1: 'air', 4: 'road', air: 'air', road: 'road', sea: 'sea' };
  const key = String(value || '')
    .trim()
    .toLowerCase();
  return types[key] || '';
}

export function getOriginTooltip(origin) {
  return [origin.countryName, origin.transportName].filter(Boolean).join(' · ');
}

function getCountryFlag(origin) {
  const code = getFlagCountryCode(
    origin.countryCode || getCountryFromText(origin.countryName || ''),
  );
  if (!/^[A-Z]{2}$/.test(code)) return '';

  return [...code]
    .map((letter) => String.fromCodePoint(0x1f1e6 + letter.charCodeAt(0) - 65))
    .join('');
}

function getFlagCountryCode(code) {
  if (!code) return '';

  const normalized = code.trim().toUpperCase();
  return normalized === 'UK' ? 'GB' : normalized;
}
