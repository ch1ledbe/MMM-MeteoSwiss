/*
 * Every option the web page can edit. The defaults mirror those of MagicMirror's
 * standard weather module and must match `defaults` in MMM-MeteoSwiss.js (tested).
 *
 * types:  only relevant for these display types (absent = always)
 * scale:  factor between the stored value and the value shown on the web page
 * global: the default comes from this key of the main MagicMirror config
 */
const UNITS = ["metric", "imperial"];

const OPTIONS = [
	{ key: "location", group: "location", type: "location", default: "" },
	{ key: "locationName", group: "location", type: "string", default: "" },
	{ key: "station", group: "location", type: "station", default: "" },

	{ key: "type", group: "display", type: "select", choices: ["current", "forecast", "combined", "hourly"], default: "current" },
	{ key: "lang", group: "display", type: "select", choices: ["de", "fr", "it", "en"], default: "en", global: "language" },
	{ key: "appendLocationNameToHeader", group: "display", type: "boolean", default: true },
	{ key: "onlyTemp", group: "display", type: "boolean", default: false, types: ["current"] },
	{ key: "showFeelsLike", group: "display", type: "boolean", default: true, types: ["current"] },
	{ key: "showHumidity", group: "display", type: "select", choices: ["none", "wind", "temp", "feelslike", "below"], default: "none", types: ["current"] },
	{ key: "showSun", group: "display", type: "boolean", default: true, types: ["current"] },
	{ key: "showWindDirection", group: "display", type: "boolean", default: true, types: ["current"] },
	{ key: "showWindDirectionAsArrow", group: "display", type: "boolean", default: false, types: ["current"] },
	{ key: "showPrecipitationAmount", group: "display", type: "boolean", default: false },
	{ key: "showPrecipitationProbability", group: "display", type: "boolean", default: false },
	{ key: "hideZeroes", group: "display", type: "boolean", default: false, types: ["hourly"] },
	{ key: "maxNumberOfDays", group: "display", type: "number", min: 1, max: 10, default: 5, types: ["forecast"] },
	{ key: "ignoreToday", group: "display", type: "boolean", default: false, types: ["forecast"] },
	{ key: "absoluteDates", group: "display", type: "boolean", default: false, types: ["forecast"] },
	{ key: "forecastDateFormat", group: "display", type: "string", default: "ddd", types: ["forecast"] },
	{ key: "colored", group: "display", type: "boolean", default: false, types: ["forecast"] },
	{ key: "maxEntries", group: "display", type: "number", min: 1, max: 48, default: 5, types: ["hourly"] },
	{ key: "hourlyForecastIncrements", group: "display", type: "number", min: 1, max: 12, default: 1, types: ["hourly"] },
	{ key: "showIndoorTemperature", group: "display", type: "boolean", default: false, types: ["current"] },
	{ key: "showIndoorHumidity", group: "display", type: "boolean", default: false, types: ["current"] },

	{ key: "showWarnings", group: "warnings", type: "boolean", default: true },
	{ key: "minWarningLevel", group: "warnings", type: "select", choices: [1, 2, 3, 4, 5], default: 2 },
	{ key: "maxWarnings", group: "warnings", type: "number", min: 1, max: 10, default: 3 },
	{ key: "showWarningText", group: "warnings", type: "boolean", default: true },
	{ key: "showNoWarnings", group: "warnings", type: "boolean", default: false },

	{ key: "units", group: "units", type: "select", choices: UNITS, default: "metric", global: "units" },
	{ key: "tempUnits", group: "units", type: "select", choices: UNITS, default: "metric", global: "units" },
	{ key: "windUnits", group: "units", type: "select", choices: ["metric", "kmh", "beaufort", "knots", "imperial"], default: "metric", global: "units" },
	{ key: "timeFormat", group: "units", type: "select", choices: [24, 12], default: 24, global: "timeFormat" },
	{ key: "showPeriod", group: "units", type: "boolean", default: true },
	{ key: "showPeriodUpper", group: "units", type: "boolean", default: false },
	{ key: "roundTemp", group: "units", type: "boolean", default: false },
	{ key: "degreeLabel", group: "units", type: "boolean", default: false },
	{ key: "decimalSymbol", group: "units", type: "select", choices: [".", ","], default: "." },

	{ key: "updateInterval", group: "advanced", type: "number", min: 300000, max: 21600000, scale: 60000, default: 600000 },
	{ key: "initialLoadDelay", group: "advanced", type: "number", min: 0, max: 600000, scale: 1000, default: 0 },
	{ key: "animationSpeed", group: "advanced", type: "number", min: 0, max: 10000, default: 1000 },
	{ key: "fade", group: "advanced", type: "boolean", default: true, types: ["forecast", "hourly"] },
	{ key: "fadePoint", group: "advanced", type: "number", min: 0, max: 1, step: 0.05, default: 0.25, types: ["forecast", "hourly"] },
	{ key: "tableClass", group: "advanced", type: "select", choices: ["xsmall", "small", "medium", "large"], default: "small", types: ["forecast", "hourly"] },
	{ key: "allowOverrideNotification", group: "advanced", type: "boolean", default: false, types: ["current"] }
];

// "combined" shows current weather and forecast, so it has the options of both.
for (const { types } of OPTIONS) {
	if (types?.includes("current") || types?.includes("forecast")) types.push("combined");
}

const LANGUAGES = ["de", "fr", "it", "en"];

/** Map any locale ("de-CH", "pt") to a language MeteoSwiss publishes in. */
function toLanguage (lang) {
	const base = String(lang ?? "").toLowerCase().split(/[-_]/)[0];
	return LANGUAGES.includes(base) ? base : "en";
}

/** Bring values from config.js into the form the options expect. */
function normalize (config) {
	const result = { ...config };
	if ("lang" in result) result.lang = toLanguage(result.lang);
	if ("location" in result) result.location = String(result.location ?? "").trim();
	if (result.type === "daily") result.type = "forecast";
	if (typeof result.showHumidity === "boolean") result.showHumidity = result.showHumidity ? "wind" : "none";
	return result;
}

function defaultsFor (mainConfig = {}) {
	const defaults = {};
	for (const option of OPTIONS) defaults[option.key] = mainConfig[option.global] ?? option.default;
	return normalize(defaults);
}

function isValid (option, value) {
	switch (option.type) {
		case "boolean":
			return typeof value === "boolean";
		case "select":
			return option.choices.includes(value);
		case "number":
			return typeof value === "number" && Number.isFinite(value) && value >= option.min && value <= option.max
				&& (option.step !== undefined || Number.isInteger(value));
		case "location":
			return typeof value === "string" && (/^(\d{4}(\d{2})?)?$/).test(value);
		case "station":
			return typeof value === "string" && (/^([A-Z0-9]{3})?$/).test(value);
		default:
			return typeof value === "string" && value.length <= 60;
	}
}

/** @returns {string[]} keys that are unknown or carry an invalid value */
function invalidKeys (values) {
	return Object.keys(values).filter((key) => {
		const option = OPTIONS.find((candidate) => candidate.key === key);
		return !option || !isValid(option, values[key]);
	});
}

module.exports = { OPTIONS, LANGUAGES, toLanguage, normalize, defaultsFor, invalidKeys };
