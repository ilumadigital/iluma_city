import { find } from 'geo-tz/all';

// The full OSM Europe/Athens polygon covers Greece, including its islands.
// Never use the device timezone, locale, a bounding rectangle or a client-supplied country.
export function checkGreekLocation(position: unknown) {
  if (!position || typeof position !== 'object') return 'INVALID_LOCATION';
  const { latitude, longitude, accuracy } = position as Record<string, unknown>;
  if (
    typeof latitude !== 'number' ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== 'number' ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    typeof accuracy !== 'number' ||
    !Number.isFinite(accuracy) ||
    accuracy <= 0
  )
    return 'INVALID_LOCATION';
  if (accuracy > 10_000) return 'LOCATION_IMPRECISE';

  // Bound work on the public endpoint before loading any polygon tiles.
  if (latitude < 34 || latitude > 42 || longitude < 19 || longitude > 30) return 'OUTSIDE_GREECE';
  const regions = find(latitude, longitude);
  return regions.length === 1 && regions[0] === 'Europe/Athens' ? 'GR' : 'OUTSIDE_GREECE';
}
