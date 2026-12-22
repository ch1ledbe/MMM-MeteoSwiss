const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { OPTIONS, LANGUAGES, defaultsFor, normalize, invalidKeys } = require("../lib/options");
const { MeteoSwiss, ICONS, iconName, parsePoints, parseMeasurements, findLocation, searchLocations, findStation, parseWeather } = require("../lib/meteoswiss");
const Settings = require("../lib/settings");
const { Access, loadKey, MAX_FAILURES, LOCK_TIME } = require("../lib/access");
const utils = require("../utils");

const HOUR = 3600 * 1000;
const START = Date.UTC(2026, 11, 20, 23); // midnight in Switzerland

function detail () {
	return {
		currentWeather: { icon: 5, temperature: 6.8 },
		forecast: [
			{ dayDate: "2026-12-21", iconDay: 35, temperatureMin: 4, temperatureMax: 8, precipitation: 0.8 },
			{ dayDate: "2026-12-22", iconDay: 1, temperatureMin: 1, temperatureMax: 5, precipitation: 0 }
		],
		graph: {
			start: START,
			startLowResolution: START + 2 * HOUR,
			precipitation10m: [0, 0, 0, 0, 0, 6, 1, 1, 1, 1, 1, 1, 9],
			precipitation1h: Array.from({ length: 46 }, (_, index) => index),
			temperatureMean1h: Array.from({ length: 48 }, (_, index) => index),
			windSpeed1h: Array(48).fill(36),
			windDirection3h: Array(16).fill(270),
			weatherIcon3h: Array(16).fill(101),
			precipitationProbability3h: [10, 80, ...Array(6).fill(0), ...Array(8).fill(25)],
			sunrise: [START + 8 * HOUR, START + 32 * HOUR],
			sunset: [START + 16 * HOUR, START + 40 * HOUR]
		},
		warnings: [
			{ warnType: 3, warnLevel: 4, outlook: true, validFrom: START + 30 * HOUR, validTo: START + 40 * HOUR, text: "Later" },
			{ warnType: 8, warnLevel: 2, outlook: false, validFrom: START, validTo: START + 12 * HOUR },
			{ warnType: 0, warnLevel: 3, outlook: false, validFrom: START, validTo: START + 20 * HOUR, text: " Gusts " }
		]
	};
}

const POINTS = [
	"point_id;point_type_id;station_abbr;postal_code;point_name;point_height_masl;point_coordinates_wgs84_lat;point_coordinates_wgs84_lon",
	"9;1;SMA;;Zürich / Fluntern;556;47.378;8.566",
	"8;1;KLO;;Zürich / Kloten;426;47.480;8.536",
	"7;1;UEB;;Uetliberg;854;47.351;8.490",
	"800100;2;;8001;Zürich;409;47.372;8.542",
	"104121;2;;1041;Dommartin;700;46.6;6.7",
	"104122;2;;1041;Montaubion;700;46.6;6.7"
].join("\n");

const MEASUREMENTS = [
	"Station/Location;Date;tre200s0;ure200s0;dkl010z0;fu3010z0",
	"SMA;202612210930;4.50;95.20;338.00;18.00",
	"KLO;202612210930;4.00;90.00;10.00;7.20",
	"UEB;202612210930;-;-;20.00;30.00"
].join("\r\n");

test("defaults in MMM-MeteoSwiss.js match those of the web page", () => {
	let definition;
	const Module = { register: (name, value) => { definition = value; } };
	const source = fs.readFileSync(path.join(__dirname, "../MMM-MeteoSwiss.js"), "utf8");
	const main = { language: "de", units: "metric", timeFormat: 24 };
	// Only a plain `config` exists in every MagicMirror version, so globalThis.config must not be needed.
	new Function("Module", "config", source)(Module, main);
	assert.deepEqual(definition.defaults, defaultsFor(main));
	assert.deepEqual(invalidKeys(definition.defaults), []);
});

test("every language has every text", () => {
	const load = (lang) => JSON.parse(fs.readFileSync(path.join(__dirname, `../translations/${lang}.json`), "utf8"));
	const keys = (value) => Object.entries(value).flatMap(([section, texts]) => Object.keys(texts).map((key) => `${section}/${key}`)).sort();
	const placeholders = (value) => Object.values(value).flatMap((texts) => Object.entries(texts).map(([key, text]) => `${key}${(text.match(/\{\w+\}/g) ?? []).sort()}`)).sort();
	const english = load("en");
	for (const lang of LANGUAGES) {
		assert.deepEqual(keys(load(lang)), keys(english), lang);
		assert.deepEqual(placeholders(load(lang)), placeholders(english), lang);
	}
	for (const option of OPTIONS) {
		assert.ok(english.options[option.key], option.key);
		if (option.key === "lang") continue;
		for (const choice of option.choices ?? []) assert.ok(english.choices[`${option.key}.${choice}`], `${option.key}.${choice}`);
	}
	for (const type of Object.keys(utils.WARNING_ICONS)) assert.ok(english.mirror[`WARNING_${type}`]);
});

test("every icon exists for day and night", () => {
	assert.equal(Object.keys(ICONS).length, 42);
	assert.equal(iconName(1), "day-sunny");
	assert.equal(iconName(101), "night-clear");
	assert.equal(iconName(106), "night-alt-showers");
	assert.equal(iconName(135), "cloudy");
	assert.equal(iconName(99), null);
	assert.equal(iconName(undefined), null);
});

test("options reject unknown and invalid values", () => {
	assert.deepEqual(invalidKeys({ type: "forecast", location: "8001", station: "SMA", fadePoint: 0.5 }), []);
	assert.deepEqual(invalidKeys({ type: "x", location: "80", station: "../", maxEntries: 1.5, updateInterval: 1000, other: 1, fade: "yes", maxWarnings: null }),
		["type", "location", "station", "maxEntries", "updateInterval", "other", "fade", "maxWarnings"]);
	assert.deepEqual(normalize({ location: 8001, lang: "de-CH", type: "daily", showHumidity: true }), { location: "8001", lang: "de", type: "forecast", showHumidity: "wind" });
	assert.equal(normalize({ lang: "pt" }).lang, "en");
});

test("places are found by postcode, id and name", () => {
	const { locations } = parsePoints(POINTS);
	assert.equal(findLocation(locations, "8001").name, "Zürich");
	assert.equal(findLocation(locations, "1041").name, "Dommartin");
	assert.equal(findLocation(locations, "104122").name, "Montaubion");
	assert.equal(findLocation(locations, "9999"), undefined);
	assert.deepEqual(searchLocations(locations, "zurich").map(({ id }) => id), ["800100"]);
	assert.deepEqual(searchLocations(locations, "8001 zür").map(({ id }) => id), ["800100"]);
	assert.equal(searchLocations(locations, "1041").length, 2);
	assert.deepEqual(searchLocations(locations, " "), []);
});

test("the nearest complete and fresh station is used", () => {
	const { locations, stations } = parsePoints(POINTS);
	const measurements = parseMeasurements(MEASUREMENTS);
	const now = Date.UTC(2026, 11, 21, 9, 40);
	const place = findLocation(locations, "8001");
	assert.equal(findStation(stations, measurements, place, "", now).id, "SMA");
	assert.equal(findStation(stations, measurements, place, "KLO", now).id, "KLO");
	assert.equal(findStation(stations, measurements, place, "XXX", now).id, "SMA");
	assert.equal(findStation(stations, measurements, place, "", now + 24 * HOUR), null);
	assert.equal(measurements.SMA.windSpeed, 5);
});

test("weather is converted to metric units and aligned in time", () => {
	const weather = parseWeather(detail(), undefined, START + 1.5 * HOUR);
	assert.equal(weather.current.temperature, 6.8);
	assert.equal(weather.current.weatherType, "cloudy");
	assert.equal(weather.current.windSpeed, 10);
	assert.equal(weather.current.humidity, null);
	assert.equal(weather.current.precipitationAmount, 1);
	assert.equal(weather.hourly[0].precipitationAmount, 1);
	assert.equal(weather.hourly[2].precipitationAmount, 0);
	assert.equal(weather.hourly[5].precipitationAmount, 3);
	assert.equal(weather.hourly[3].precipitationProbability, 80);
	assert.deepEqual(weather.forecast.map((day) => day.precipitationProbability), [80, 25]);
	assert.deepEqual(weather.warnings.map((warning) => warning.type), [0, 8, 3]);
	assert.equal(weather.warnings[0].text, "Gusts");
});

test("the no-data value is replaced by the station's measurement", () => {
	const broken = detail();
	broken.currentWeather = { icon: 32767, temperature: 32767 };
	const weather = parseWeather(broken, { temperature: 4.5 }, START + HOUR);
	assert.equal(weather.current.temperature, 4.5);
	assert.equal(weather.current.weatherType, "night-clear");
});

test("feels-like temperature follows the standard weather module", () => {
	assert.ok(Math.abs(utils.feelsLike(0, 10, 80) - -7.0) < 0.2); // wind chill
	assert.ok(Math.abs(utils.feelsLike(35, 1, 60) - 45.1) < 0.5); // heat index
	assert.equal(utils.cardinal(359), "N");
	assert.equal(utils.convertWind(10, "beaufort"), 5);
	assert.equal(utils.convertWind(50, "beaufort"), 12);
});

test("the combined view has current weather, forecast and the options of both", () => {
	const moment = (time) => ({
		locale () { return this; },
		clone () { return this; },
		add: () => ({ format: () => "2026-12-22" }),
		isSame: () => true,
		valueOf: () => START + HOUR,
		format: (pattern) => (pattern === "YYYY-MM-DD" ? "2026-12-21" : String(time))
	});
	const view = (type) => utils.viewModel({
		weather: parseWeather(detail(), undefined, START + HOUR),
		config: { ...defaultsFor(), type }, texts: {}, indoor: {}, moment, now: moment()
	});
	const shown = (type) => ["current", "forecast", "hourly"].filter((part) => view(type)[part]);
	assert.deepEqual(shown("current"), ["current"]);
	assert.deepEqual(shown("forecast"), ["forecast"]);
	assert.deepEqual(shown("combined"), ["current", "forecast"]);
	assert.equal(view("combined").forecast.length, 2);
	const types = (key) => OPTIONS.find((option) => option.key === key).types;
	assert.ok(types("showSun").includes("combined") && types("maxNumberOfDays").includes("combined"));
	assert.ok(!types("maxEntries").includes("combined"));
});

test("failures are reported with a code, and not cached", async () => {
	const answers = { points: () => new Response(POINTS), measurements: () => new Response(MEASUREMENTS), forecast: () => new Response("", { status: 500 }) };
	const service = new MeteoSwiss(async (url) => (url.includes("meta_point") ? answers.points() : url.includes("VQHA80") ? answers.measurements() : answers.forecast()));
	const code = (config) => service.weather(config).then(() => "ok", (error) => error.code);

	assert.equal(await code({ location: "" }), "NOT_CONFIGURED");
	assert.equal(await code({ location: "9999" }), "LOCATION_NOT_FOUND");
	assert.equal(await code({ location: "8001" }), "SERVICE_ERROR");
	answers.forecast = () => { throw new TypeError("fetch failed"); };
	assert.equal(await code({ location: "8001" }), "NO_CONNECTION");
	answers.forecast = () => Response.json(detail());
	assert.equal(await code({ location: "8001" }), "ok");
});

test("weather still loads when the place and station lists are down", async () => {
	const service = new MeteoSwiss(async (url) => {
		if (!url.includes("plzDetail")) throw new TypeError("fetch failed");
		assert.ok(url.endsWith("=800100"));
		return Response.json(detail());
	});
	const weather = await service.weather({ location: "8001", lang: "de" });
	assert.equal(weather.location.name, "8001");
	assert.equal(weather.current.temperature, 6.8);
});

test("settings survive a restart and drop invalid entries", (context) => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "meteoswiss-"));
	context.after(() => fs.rmSync(folder, { recursive: true }));
	const file = path.join(folder, "settings.json");
	const settings = new Settings(file);
	settings.set("1", { location: "8001" });
	settings.set("2", { type: "hourly" });
	settings.set("2", {});
	assert.deepEqual(new Settings(file).data, { 1: { location: "8001" } });
	assert.deepEqual(settings.get("toString"), {});
	fs.writeFileSync(file, JSON.stringify({ 1: { location: "8001", type: "nonsense", gone: 1 } }));
	assert.deepEqual(new Settings(file).get("1"), { location: "8001" });
});

test("the web page key comes from config.js, or from a file created once", (context) => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "meteoswiss-"));
	context.after(() => fs.rmSync(folder, { recursive: true }));
	const file = path.join(folder, ".apikey");
	assert.deepEqual(loadKey(" from-config ", file), { key: "from-config", source: "config", created: false });
	assert.equal(fs.existsSync(file), false);

	const first = loadKey(undefined, file);
	assert.equal(first.created, true);
	assert.match(first.key, /^[\w-]{24}$/);
	assert.deepEqual(loadKey("", file), { key: first.key, source: "file", created: false });
	fs.writeFileSync(file, "  my own key \n");
	assert.equal(loadKey(undefined, file).key, "my own key");
	assert.notEqual(loadKey(undefined, path.join(folder, "other")).key, first.key);
});

test("requests need the key, and repeated wrong keys lock an address out", () => {
	let now = 0;
	const access = new Access("secret-key", () => now);
	assert.equal(access.check(undefined, "a"), "missing");
	assert.equal(access.check("Basic secret-key", "a"), "missing");
	assert.equal(access.check("Bearer secret-key", "a"), "ok");
	assert.equal(access.check("apiKey secret-key", "a"), "ok");
	assert.equal(access.check("Bearer secret-ke", "a"), "wrong");

	for (let i = 1; i < MAX_FAILURES; i += 1) assert.equal(access.check("Bearer guess", "b"), "wrong");
	assert.equal(access.check("Bearer guess", "b"), "locked");
	assert.equal(access.check("Bearer secret-key", "b"), "locked", "even the right key waits");
	assert.equal(access.check("Bearer secret-key", "c"), "ok", "other addresses are not affected");
	now += LOCK_TIME + 1;
	assert.equal(access.check("Bearer secret-key", "b"), "ok");
	for (let i = 1; i < MAX_FAILURES; i += 1) access.check("Bearer guess", "d");
	assert.equal(access.check("Bearer secret-key", "d"), "ok");
	assert.equal(access.check("Bearer guess", "d"), "wrong", "a right key clears earlier failures");
});
