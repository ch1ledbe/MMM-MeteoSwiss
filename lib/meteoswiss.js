/* Access to MeteoSwiss data, normalised to metric units (°C, m/s, mm). */
const { toLanguage } = require("./options");

const FORECAST_URL = "https://app-prod-ws.meteoswiss-app.ch/v2/plzDetail?plz=";
const POINTS_URL = "https://data.geo.admin.ch/ch.meteoschweiz.ogd-local-forecasting/ogd-local-forecasting_meta_point.csv";
const MEASUREMENTS_URL = "https://data.geo.admin.ch/ch.meteoschweiz.messwerte-aktuell/VQHA80.csv";

const HOUR = 3600 * 1000;
const MISSING = 32767; // MeteoSwiss' "no data" value
const MAX_STATION_AGE = 2 * HOUR;

// Weather Icons names for the MeteoSwiss symbols 1-42 (day). Night symbols are 101-142.
const ICONS = {
	1: "day-sunny", 2: "day-sunny-overcast", 3: "day-cloudy", 4: "day-cloudy", 5: "cloudy",
	6: "day-showers", 7: "day-sleet", 8: "day-snow", 9: "day-showers", 10: "day-sleet",
	11: "day-snow", 12: "day-lightning", 13: "day-storm-showers", 14: "showers", 15: "sleet",
	16: "snow", 17: "rain", 18: "sleet", 19: "snow", 20: "rain",
	21: "sleet", 22: "snow", 23: "storm-showers", 24: "thunderstorm", 25: "thunderstorm",
	26: "day-cloudy-high", 27: "day-fog", 28: "fog", 29: "day-showers", 30: "day-snow",
	31: "day-sleet", 32: "day-rain", 33: "day-rain", 34: "day-snow", 35: "cloudy",
	36: "day-storm-showers", 37: "day-snow-thunderstorm", 38: "day-thunderstorm", 39: "day-snow-thunderstorm", 40: "lightning",
	41: "day-lightning", 42: "day-snow-thunderstorm"
};
const NIGHT_ICONS = { "day-fog": "night-fog", "day-sunny": "night-clear", "day-sunny-overcast": "night-alt-partly-cloudy", "day-cloudy-high": "night-alt-cloudy-high" };

function iconName (icon) {
	const day = ICONS[icon > 100 ? icon - 100 : icon];
	if (!day) return null;
	return icon > 100 ? NIGHT_ICONS[day] ?? day.replace(/^day-/, "night-alt-") : day;
}

const number = (value) => {
	if (value === null || value === undefined || value === "" || value === "-") return null;
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed !== MISSING ? parsed : null;
};

function parseCsv (text) {
	const [head, ...lines] = text.trim().split(/\r?\n/).map((line) => line.split(";"));
	return lines.map((line) => Object.fromEntries(head.map((name, index) => [name, line[index]])));
}

function parsePoints (text) {
	const locations = [];
	const stations = [];
	for (const row of parseCsv(text)) {
		const point = {
			name: row.point_name,
			altitude: number(row.point_height_masl),
			lat: number(row.point_coordinates_wgs84_lat),
			lon: number(row.point_coordinates_wgs84_lon)
		};
		if (row.point_type_id === "2") locations.push({ id: row.point_id, postalCode: row.postal_code, ...point });
		else if (row.point_type_id === "1" && row.station_abbr) stations.push({ id: row.station_abbr, ...point });
	}
	return { locations, stations };
}

function parseMeasurements (text) {
	const result = {};
	for (const row of parseCsv(text)) {
		const [, year, month, day, hour, minute] = (/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/).exec(row.Date) ?? [];
		if (!year) continue;
		const wind = number(row.fu3010z0);
		result[row["Station/Location"]] = {
			time: Date.UTC(year, month - 1, day, hour, minute),
			temperature: number(row.tre200s0),
			humidity: number(row.ure200s0),
			windSpeed: wind === null ? null : wind / 3.6,
			windFromDirection: number(row.dkl010z0)
		};
	}
	return result;
}

/** Look a location up by point id (800100) or by postcode (8001). */
function findLocation (locations, value) {
	return locations.find((location) => location.id === value)
		?? locations.find((location) => location.id === `${value}00`)
		?? locations.find((location) => location.postalCode === value);
}

const fold = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

function searchLocations (locations, query, limit = 20) {
	const needle = fold(query.trim());
	if (!needle) return [];
	const rank = (location) => {
		const name = fold(location.name);
		if (location.postalCode === needle || name === needle) return 0;
		if (location.postalCode.startsWith(needle) || name.startsWith(needle)) return 1;
		return fold(`${location.postalCode} ${location.name}`).includes(needle) ? 2 : 3;
	};
	return locations
		.map((location) => ({ location, rank: rank(location) }))
		.filter((entry) => entry.rank < 3)
		.sort((a, b) => a.rank - b.rank || a.location.id.localeCompare(b.location.id))
		.slice(0, limit)
		.map((entry) => entry.location);
}

function distanceKm (a, b) {
	const rad = Math.PI / 180;
	const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
	const y = (b.lat - a.lat) * rad;
	return Math.hypot(x, y) * 6371;
}

/**
 * Nearest station with fresh wind and humidity. 50 m of altitude count as 1 km, so
 * that a valley town is not matched with the summit above it.
 */
function findStation (stations, measurements, location, preferred, now = Date.now()) {
	const usable = stations.filter(({ id }) => measurements[id] && now - measurements[id].time < MAX_STATION_AGE);
	const chosen = usable.find((station) => station.id === preferred);
	if (chosen) return chosen;
	const cost = (station) => distanceKm(location, station) + Math.abs(location.altitude - station.altitude) / 50;
	return usable
		.filter(({ id }) => measurements[id].windSpeed !== null && measurements[id].humidity !== null)
		.reduce((best, station) => (!best || cost(station) < cost(best) ? station : best), null);
}

function parseHourly (graph) {
	// The first hours of precipitation come as mm/h in 10-minute steps, the rest hourly.
	const fineHours = Math.round((graph.startLowResolution - graph.start) / HOUR);
	const precipitation = (hour) => {
		if (hour >= fineHours) return number(graph.precipitation1h?.[hour - fineHours]);
		const values = (graph.precipitation10m ?? []).slice(hour * 6, hour * 6 + 6).map(number).filter((value) => value !== null);
		return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
	};
	return (graph.temperatureMean1h ?? []).map((temperature, hour) => {
		const block = Math.floor(hour / 3);
		const wind = number(graph.windSpeed1h?.[hour]);
		return {
			date: graph.start + hour * HOUR,
			temperature: number(temperature),
			weatherType: iconName(graph.weatherIcon3h?.[block]),
			windSpeed: wind === null ? null : wind / 3.6,
			windFromDirection: number(graph.windDirection3h?.[block]),
			precipitationAmount: precipitation(hour),
			precipitationProbability: number(graph.precipitationProbability3h?.[block])
		};
	});
}

const swissDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });

function parseForecast (days, hourly) {
	const probability = {};
	for (const hour of hourly) {
		if (hour.precipitationProbability === null) continue;
		const day = swissDate.format(hour.date);
		probability[day] = Math.max(probability[day] ?? 0, hour.precipitationProbability);
	}
	return (days ?? []).map((day) => ({
		date: day.dayDate,
		weatherType: iconName(day.iconDay),
		minTemperature: number(day.temperatureMin),
		maxTemperature: number(day.temperatureMax),
		precipitationAmount: number(day.precipitation),
		precipitationProbability: probability[day.dayDate] ?? null
	}));
}

function parseWarnings (warnings) {
	return (warnings ?? [])
		.map((warning) => ({
			type: warning.warnType,
			level: warning.warnLevel,
			outlook: Boolean(warning.outlook),
			validFrom: warning.validFrom ?? null,
			validTo: warning.validTo ?? null,
			text: (warning.text ?? "").trim()
		}))
		.sort((a, b) => Number(a.outlook) - Number(b.outlook) || b.level - a.level || (a.validFrom ?? 0) - (b.validFrom ?? 0));
}

function parseWeather (detail, measured, now = Date.now()) {
	const hourly = parseHourly(detail.graph);
	const hour = hourly.findLast((entry) => entry.date <= now) ?? hourly[0] ?? {};
	return {
		current: {
			temperature: number(detail.currentWeather?.temperature) ?? measured?.temperature ?? hour.temperature ?? null,
			weatherType: iconName(detail.currentWeather?.icon) ?? hour.weatherType ?? null,
			humidity: measured?.humidity ?? null,
			windSpeed: measured?.windSpeed ?? hour.windSpeed ?? null,
			windFromDirection: measured?.windFromDirection ?? hour.windFromDirection ?? null,
			precipitationAmount: hour.precipitationAmount ?? null,
			precipitationProbability: hour.precipitationProbability ?? null
		},
		sun: { sunrise: detail.graph.sunrise ?? [], sunset: detail.graph.sunset ?? [] },
		forecast: parseForecast(detail.forecast, hourly),
		hourly,
		warnings: parseWarnings(detail.warnings)
	};
}

class WeatherError extends Error {
	constructor (code, message) {
		super(message);
		this.code = code;
	}
}

class MeteoSwiss {
	constructor (fetcher = fetch) {
		this.fetcher = fetcher;
		this.cache = new Map();
	}

	/** Share one request between instances, and keep the answer for `ttl` ms. */
	cached (key, ttl, load) {
		const now = Date.now();
		for (const [name, entry] of this.cache) if (entry.expires <= now) this.cache.delete(name);
		const hit = this.cache.get(key);
		if (hit) return hit.value;
		const value = load();
		this.cache.set(key, { expires: now + ttl, value });
		value.catch(() => this.cache.delete(key));
		return value;
	}

	async request (url, lang) {
		let response;
		try {
			response = await this.fetcher(url, {
				headers: { "User-Agent": "MMM-MeteoSwiss", ...lang && { "Accept-Language": lang } },
				signal: AbortSignal.timeout(20000)
			});
		} catch (error) {
			throw new WeatherError("NO_CONNECTION", `${new URL(url).host}: ${error.cause?.message ?? error.message}`);
		}
		if (response.status === 404 && url.startsWith(FORECAST_URL)) throw new WeatherError("LOCATION_NOT_FOUND", `${url}: HTTP 404`);
		if (!response.ok) throw new WeatherError("SERVICE_ERROR", `${url}: HTTP ${response.status}`);
		return response;
	}

	points () {
		return this.cached("points", 24 * HOUR, async () => {
			const response = await this.request(POINTS_URL);
			return parsePoints(new TextDecoder("latin1").decode(await response.arrayBuffer()));
		});
	}

	measurements () {
		return this.cached("measurements", 60000, async () => parseMeasurements(await (await this.request(MEASUREMENTS_URL)).text()));
	}

	async weather ({ location: wanted, station: preferred, lang: wantedLang }) {
		if (!wanted) throw new WeatherError("NOT_CONFIGURED", "No location configured");
		const lang = toLanguage(wantedLang);

		// Names and measurements are extras: without them the forecast still works.
		const [points, measurements] = await Promise.all([this.points().catch(() => null), this.measurements().catch(() => null)]);
		const location = points
			? findLocation(points.locations, wanted)
			: { id: wanted.padEnd(6, "0"), name: wanted.slice(0, 4) };
		if (!location) throw new WeatherError("LOCATION_NOT_FOUND", `Unknown location ${wanted}`);

		const detail = await this.cached(`${location.id}/${lang}`, 60000, async () => {
			const json = await (await this.request(FORECAST_URL + location.id, lang)).json().catch(() => null);
			if (!json?.graph?.start) throw new WeatherError("SERVICE_ERROR", "Unexpected answer from MeteoSwiss");
			return json;
		});
		const station = points && measurements ? findStation(points.stations, measurements, location, preferred) : null;
		return {
			location: { id: location.id, name: location.name },
			station: station && { id: station.id, name: station.name },
			...parseWeather(detail, station && measurements[station.id])
		};
	}
}

module.exports = { MeteoSwiss, WeatherError, ICONS, iconName, parsePoints, parseMeasurements, findLocation, searchLocations, findStation, parseWeather };
