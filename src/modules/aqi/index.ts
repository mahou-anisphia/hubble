import axios from "axios";
import { AQI_PRECISION } from "../../utils/geo";
import { config } from "../../config";
import { MissingConfigError } from "../../lib/errors";
import { makeGeoDataPlugin } from "../../plugins/makeGeoDataPlugin";
import type { AirQualityResponse } from "./types";

async function fetchAqi(lat: number, lon: number): Promise<AirQualityResponse> {
  if (!config.aqi.apiEndpoint || !config.aqi.apiKey) {
    throw new MissingConfigError("AQI API (AQAIR_API_ENDPOINT / AQAIR_API_KEY)");
  }
  const { data } = await axios.get<AirQualityResponse>(
    `https://${config.aqi.apiEndpoint}/v2/nearest_city`,
    { params: { lat, lon, key: config.aqi.apiKey }, timeout: 5000 }
  );
  return data;
}

export const aqiPlugin = makeGeoDataPlugin<AirQualityResponse>({
  name: "aqi",
  prefix: "/aqi",
  cachePrefix: "aqi",
  precision: AQI_PRECISION,
  topic: "hubble-aqi",
  label: "AQI",
  fetchFn: fetchAqi,
});
