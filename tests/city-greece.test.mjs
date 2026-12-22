import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGreekLocation } from '../lib/city-greece.ts';

test('Mainland, northern and eastern borders, Crete and outlying Greek islands', () => {
  const places = {
    Athens: [37.98, 23.72],
    Thessaloniki: [40.6, 22.94],
    Orestiada: [41.5, 26.53],
    Kastellorizo: [36.15, 29.59],
    Rhodes: [36.44, 28.22],
    Corfu: [39.62, 19.92],
    Lesvos: [39.1, 26.5],
    Heraklion: [35.34, 25.13],
    Gavdos: [34.835, 24.086],
    Samos: [37.76, 26.976],
  };
  for (const [name, [latitude, longitude]] of Object.entries(places)) {
    assert.equal(checkGreekLocation({ latitude, longitude, accuracy: 10 }), 'GR', name);
  }
});

test('Neighbouring countries inside the bounding box and countries on the same UTC offset', () => {
  const places = {
    Kas: [36.2, 29.64],
    Bodrum: [37.03, 27.42],
    Edirne: [41.68, 26.55],
    Sarande: [39.875, 20.01],
    Kusadasi: [37.86, 27.26],
    Skopje: [41.99, 21.43],
    Nicosia: [35.18, 33.38],
    Sofia: [42.7, 23.32],
  };
  for (const [name, [latitude, longitude]] of Object.entries(places)) {
    assert.equal(
      checkGreekLocation({ latitude, longitude, accuracy: 10, country: 'GR' }),
      'OUTSIDE_GREECE',
      name,
    );
  }
});

test('Malformed and imprecise locations fail closed', () => {
  const pos = { latitude: 37.98, longitude: 23.72, accuracy: 10 };
  for (const bad of [
    null,
    [],
    { country: 'GR' },
    { ...pos, longitude: '23.72' },
    { ...pos, latitude: NaN },
    { ...pos, latitude: 91 },
    { ...pos, longitude: 181 },
    { ...pos, accuracy: -1 },
    { ...pos, accuracy: Infinity },
  ]) {
    assert.equal(checkGreekLocation(bad), 'INVALID_LOCATION');
  }
  assert.equal(checkGreekLocation({ ...pos, accuracy: 10001 }), 'LOCATION_IMPRECISE');
});
