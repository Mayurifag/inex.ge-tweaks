import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DATA_TTL,
  loadParcelData,
  readParcelDataCache,
  writeParcelDataCache,
} from '../src/enhancedParcels/parcelData.js';

function parcel(id, status = 2) {
  return {
    id,
    attributes: { status, description: `Order ${id}` },
    relationships: { parcelTrackings: { data: [{ attributes: { tracking: `XX${id}` } }] } },
  };
}

function mockParcels(t, parcels, events) {
  const store = new Map();
  t.mock.getter(globalThis, 'localStorage', () => ({
    getItem: (key) => store.get(key),
    setItem: (key, value) => store.set(key, value),
  }));
  t.mock.getter(globalThis, 'sessionStorage', () => ({ getItem: () => null }));
  const customer = { relationships: { parcels: { data: parcels } } };
  const location = { relationships: { customers: { data: [customer] } } };
  const flight = {
    attributes: { name: 'US-1', expectedArrivedDate: '2027-01-20' },
    relationships: { locations: { data: [location] } },
  };
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    const id = url.match(/\/(\d+)\/events$/)?.[1];
    if (id) return events(Number(id), signal);
    return Response.json({ data: [flight] });
  });
}

function event(type) {
  return Response.json({
    data: [{ relationships: { logisticEvent: { data: { attributes: { type } } } } }],
  });
}

test('publishes names and ETA, then completed events while another request is pending', async (t) => {
  const slow = Promise.withResolvers();
  const ready = Promise.withResolvers();
  const requested = [];
  const declared = parcel(2);
  delete declared.attributes.description;
  const items = [{ attributes: { description: 'Desk lamp' } }];
  declared.relationships.declaration = { data: { relationships: { items: { data: items } } } };
  mockParcels(t, [parcel(1), declared, parcel(3, 5)], (id) => {
    requested.push(id);
    return id === 1 ? slow.promise : event('DistributionInPickupLocation');
  });
  let list;
  const loading = loadParcelData(
    'fixture',
    new AbortController().signal,
    (info) => {
      list = info;
    },
    ready.resolve,
  );
  await ready.promise;
  assert.equal(list.get('XX1').description, 'Order 1');
  assert.equal(list.get('XX2').description, 'Desk lamp');
  assert.match(list.get('XX1').processText, /^ETA /);
  assert.equal(list.get('XX1').arrived, undefined);
  assert.equal(list.get('XX2').arrived, true);
  slow.resolve(event('Departure'));
  const result = await loading;
  assert.equal(result.get('XX1').previewStatusText, 'In transit');
  assert.deepEqual(requested, [1, 2]);
});

test('aborting a refresh cancels the six workers without publishing late results', async (t) => {
  const controller = new AbortController();
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  const signals = [];
  const parcels = Array.from({ length: 12 }, (_, i) => parcel(i + 1));
  mockParcels(t, parcels, (id, signal) => {
    signals.push(signal);
    if (signals.length === 6) started.resolve();
    return pending.promise.then(() => event('Received'));
  });
  const progress = t.mock.fn();
  const loading = loadParcelData('fixture', controller.signal, () => {}, progress);
  await started.promise;
  controller.abort();
  pending.resolve();
  await assert.rejects(loading, { name: 'AbortError' });
  assert.equal(signals.length, 6);
  assert(signals.every((signal) => signal.aborted));
  assert.equal(progress.mock.callCount(), 0);
});

test('failed events preserve only cached previews for the same account', async (t) => {
  let failed = false;
  const order = parcel(1);
  mockParcels(t, [order], () =>
    failed ? new Response(null, { status: 503 }) : event('Departure'),
  );
  const load = (cached) =>
    loadParcelData('fixture', new AbortController().signal, t.mock.fn(), t.mock.fn(), cached);
  const owner = 'User:fixture';
  t.mock.timers.enable({ apis: ['Date'], now: 1 });
  writeParcelDataCache(await load(), owner);
  assert.equal(readParcelDataCache(owner).info.get('XX1').previewStatusText, 'In transit');
  assert.equal(readParcelDataCache('Company:fixture'), null);
  t.mock.timers.tick(DATA_TTL);
  const cached = readParcelDataCache(owner).info;
  failed = true;
  order.attributes.description = 'Updated order';
  writeParcelDataCache(await load(cached), owner);
  const refreshed = readParcelDataCache(owner).info.get('XX1');
  assert.equal(refreshed.description, 'Updated order');
  assert.equal(refreshed.arrived, false);
  assert.equal(refreshed.previewStatusText, 'In transit');
  assert.match(refreshed.processText, /^ETA /);
});

test('repeated event failures keep arrival unknown until events load', async (t) => {
  mockParcels(t, [parcel(1)], () => new Response(null, { status: 503 }));
  const load = (cached) =>
    loadParcelData('fixture', new AbortController().signal, t.mock.fn(), t.mock.fn(), cached);
  const refreshed = await load(await load());
  assert.equal(refreshed.get('XX1').arrived, undefined);
});
