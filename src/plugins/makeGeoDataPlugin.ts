import { t } from "elysia";
import { makeDataPlugin } from "./makeDataPlugin";
import { makeCacheKey } from "../utils/geo";

interface GeoDataPluginOptions<TOut extends object> {
  name: string;
  prefix: string;
  cachePrefix: string;
  precision: number;
  topic: string;
  label: string;
  ttl?: number;
  fetchFn: (lat: number, lon: number) => Promise<TOut>;
}

const latLonSchema = t.Object({ lat: t.Numeric(), lon: t.Numeric() });

export function makeGeoDataPlugin<TOut extends object>(
  opts: GeoDataPluginOptions<TOut>
) {
  const { cachePrefix, precision, fetchFn, ...rest } = opts;

  return makeDataPlugin<typeof latLonSchema, TOut>({
    ...rest,
    inputSchema: latLonSchema,
    cacheKeyFn: ({ lat, lon }) => makeCacheKey(cachePrefix, lat, lon, precision),
    fetchFn: ({ lat, lon }) => fetchFn(lat, lon),
  });
}
