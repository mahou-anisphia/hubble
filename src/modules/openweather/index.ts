import axios from "axios";
import { OPENWEATHER_PRECISION } from "../../utils/geo";
import { config } from "../../config";
import { MissingConfigError } from "../../lib/errors";
import { makeGeoDataPlugin } from "../../plugins/makeGeoDataPlugin";
import type { OpenWeather } from "./types";

async function fetchOpenWeather(lat: number, lon: number): Promise<OpenWeather> {
  if (!config.openWeather.apiEndpoint || !config.openWeather.apiKey) {
    throw new MissingConfigError("OpenWeather API (OPENWEATHER_API_ENDPOINT / OPENWEATHER_API_KEY)");
  }
  const { data } = await axios.get<OpenWeather>(
    `https://${config.openWeather.apiEndpoint}/data/2.5/weather`,
    { params: { lat, lon, appid: config.openWeather.apiKey, units: "metric" }, timeout: 5000 }
  );
  return data;
}

export const openWeatherPlugin = makeGeoDataPlugin<OpenWeather>({
  name: "openweather",
  prefix: "/openweather",
  cachePrefix: "openweather",
  precision: OPENWEATHER_PRECISION,
  topic: "hubble-openweather",
  label: "OpenWeather",
  fetchFn: fetchOpenWeather,
});
