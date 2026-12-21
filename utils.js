/* Turns weather data into display strings. Runs in the browser and in the tests. */
(function (root) {
	const DIRECTIONS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
	const BEAUFORT_KMH = [1, 5, 11, 19, 28, 38, 49, 61, 74, 88, 102, 117];

	// Icon classes for MeteoSwiss' warnType values.
	const WARNING_ICONS = {
		0: "wi wi-strong-wind",
		1: "wi wi-thunderstorm",
		2: "wi wi-rain",
		3: "wi wi-snow",
		4: "fas fa-road",
		5: "wi wi-snowflake-cold",
		6: "wi wi-raindrops",
		7: "wi wi-hot",
		8: "fas fa-mountain",
		9: "wi wi-earthquake",
		10: "wi wi-fire",
		11: "wi wi-flood",
		12: "wi wi-dust"
	};

	const missing = (value) => value === null || value === undefined || Number.isNaN(Number(value));

	const cardinal = (degrees) => DIRECTIONS[Math.round(degrees / 22.5) % 16];

	const toFahrenheit = (celsius) => celsius * 1.8 + 32;

	function convertWind (metresPerSecond, unit) {
		switch (unit) {
			case "beaufort": {
				const force = BEAUFORT_KMH.findIndex((limit) => limit > metresPerSecond * 3.6);
				return force === -1 ? 12 : force;
			}
			case "kmh":
				return metresPerSecond * 3.6;
			case "knots":
				return metresPerSecond * 1.943844;
			case "imperial":
				return metresPerSecond * 2.2369362920544;
			default:
				return metresPerSecond;
		}
	}

	/** Same wind chill / heat index blend as the standard weather module (°C, m/s, %). */
	function feelsLike (temperature, windSpeed, humidity) {
		const t = toFahrenheit(temperature);
		const wind = convertWind(windSpeed ?? 0, "imperial");
		const h = humidity ?? 50;

		let chill = t;
		if (t <= 70 && wind >= 3) chill = 35.74 + 0.6215 * t - 35.75 * wind ** 0.16 + 0.4275 * t * wind ** 0.16;

		let heat = 0.5 * (t + 61 + (t - 68) * 1.2 + h * 0.094);
		if (heat >= 80) {
			heat = -42.379 + 2.04901523 * t + 10.14333127 * h - 0.22475541 * t * h - 0.00683783 * t * t - 0.05481717 * h * h
				+ 0.00122874 * t * t * h + 0.00085282 * t * h * h - 0.00000199 * t * t * h * h;
			if (h < 13 && t > 80 && t < 112) heat -= ((13 - h) / 4) * Math.sqrt(Math.abs(17 - (t - 95))) / 17;
			else if (h > 85 && t > 80 && t < 87) heat += ((h - 85) / 10) * ((87 - t) / 5);
		}

		let result = heat;
		if (t < 50) result = chill;
		else if (t < 70) result = ((70 - t) / 20) * chill + ((t - 50) / 20) * heat;
		return ((result - 32) * 5) / 9;
	}

	function formatters (config, texts) {
		const decimal = (text) => String(text).replace(".", config.decimalSymbol);
		const round = (value) => {
			const text = Number(value).toFixed(config.roundTemp ? 0 : 1);
			return Number(text) === 0 ? text.replace("-", "") : text;
		};
		return {
			degrees (value) {
				if (missing(value)) return "";
				const imperial = config.tempUnits === "imperial";
				const label = config.degreeLabel ? (imperial ? "F" : "C") : "";
				return `${decimal(round(imperial ? toFahrenheit(value) : value))}°${label}`;
			},
			percent: (value) => (missing(value) ? "" : `${Math.round(value)} %`),
			precipitation (value) {
				if (missing(value)) return "";
				return config.units === "imperial" ? `${decimal((value * 0.03937007874).toFixed(2))} in` : `${decimal(value.toFixed(2))} mm`;
			},
			time (date) {
				if (config.timeFormat !== 12) return date.format("HH:mm");
				return date.format(config.showPeriod ? `h:mm ${config.showPeriodUpper ? "A" : "a"}` : "h:mm");
			},
			text: (key, values = {}) => (texts[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match)
		};
	}

	function opacity (config, step, steps) {
		if (!config.fade || config.fadePoint >= 1) return 1;
		const start = steps * Math.max(config.fadePoint, 0);
		return step < start ? 1 : 1 - (step - start) / (steps - start);
	}

	function currentView ({ weather, config, indoor, now }, at, format) {
		const { current, sun } = weather;
		// The next sunrise or sunset, whichever comes first.
		const events = [
			...sun.sunrise.map((time) => ({ time, icon: "sunrise" })),
			...sun.sunset.map((time) => ({ time, icon: "sunset" }))
		].filter((event) => event.time > now.valueOf()).sort((a, b) => a.time - b.time);

		return {
			wind: missing(current.windSpeed) ? null : Math.round(convertWind(current.windSpeed, config.windUnits)),
			direction: missing(current.windFromDirection) ? null : { degrees: current.windFromDirection, name: format.text(cardinal(current.windFromDirection)) },
			sun: config.showSun && events.length ? { icon: events[0].icon, time: format.time(at(events[0].time)) } : null,
			icon: current.weatherType,
			temperature: format.degrees(current.temperature),
			humidity: missing(current.humidity) ? null : Math.round(current.humidity),
			feelsLike: missing(current.temperature)
				? null
				: format.text("FEELS", { DEGREE: format.degrees(current.feelsLikeTemp ?? feelsLike(current.temperature, current.windSpeed, current.humidity)) }),
			precipitation: format.precipitation(current.precipitationAmount),
			probability: format.percent(current.precipitationProbability),
			indoorTemperature: config.showIndoorTemperature ? format.degrees(indoor.temperature) : "",
			indoorHumidity: config.showIndoorHumidity ? format.percent(indoor.humidity) : ""
		};
	}

	function forecastView ({ weather, config, now }, at, format) {
		const today = now.format("YYYY-MM-DD");
		const tomorrow = now.clone().add(1, "day").format("YYYY-MM-DD");
		const label = (date) => {
			if (!config.absoluteDates && date === today) return format.text("TODAY");
			if (!config.absoluteDates && date === tomorrow) return format.text("TOMORROW");
			return at(date).format(config.forecastDateFormat);
		};
		return weather.forecast
			.filter((day) => (config.ignoreToday ? day.date > today : day.date >= today))
			.slice(0, config.maxNumberOfDays)
			.map((day, step, days) => ({
				label: label(day.date),
				icon: day.weatherType,
				min: format.degrees(day.minTemperature),
				max: format.degrees(day.maxTemperature),
				precipitation: format.precipitation(day.precipitationAmount),
				probability: format.percent(day.precipitationProbability),
				opacity: opacity(config, step, days.length)
			}));
	}

	function hourlyView ({ weather, config, now }, at, format) {
		const from = now.clone().startOf("hour").valueOf();
		return weather.hourly
			.filter((hour) => hour.date >= from)
			.filter((hour, index) => index % config.hourlyForecastIncrements === 0)
			.slice(0, config.maxEntries)
			.map((hour, step, hours) => ({
				label: format.time(at(hour.date)),
				icon: hour.weatherType,
				temperature: format.degrees(hour.temperature),
				precipitation: format.precipitation(hour.precipitationAmount),
				probability: format.percent(hour.precipitationProbability),
				dry: config.hideZeroes && !(hour.precipitationAmount > 0),
				opacity: opacity(config, step, hours.length)
			}));
	}

	function warningsView ({ weather, config, now }, at, format) {
		// "17:00" for today, "Tue 17:00" for any other day.
		const when = (time) => {
			const date = at(time);
			return date.isSame(now, "day") ? format.time(date) : `${date.format("ddd")} ${format.time(date)}`;
		};
		const period = ({ validFrom, validTo }) => {
			const from = validFrom && validFrom > now.valueOf() ? when(validFrom) : null;
			const to = validTo ? when(validTo) : null;
			if (from && to) return format.text("FROM_TO", { FROM: from, TO: to });
			if (from) return format.text("FROM", { FROM: from });
			return to ? format.text("UNTIL", { TO: to }) : "";
		};
		const active = weather.warnings
			.filter((warning) => warning.level >= config.minWarningLevel && (!warning.validTo || warning.validTo > now.valueOf()));
		const shown = active.slice(0, config.maxWarnings).map((warning) => ({
			icon: WARNING_ICONS[warning.type] ?? "fas fa-exclamation-triangle",
			level: warning.level,
			title: format.text(warning.type in WARNING_ICONS ? `WARNING_${warning.type}` : "WARNING_OTHER"),
			danger: format.text(`LEVEL_${warning.level}`),
			outlook: warning.outlook ? format.text("OUTLOOK") : "",
			period: period(warning),
			text: config.showWarningText ? warning.text : ""
		}));
		const more = active.length - shown.length;
		return {
			list: shown,
			more: more > 0 ? format.text("MORE_WARNINGS", { COUNT: more }) : "",
			empty: config.showNoWarnings && active.length === 0 ? format.text("NO_WARNINGS") : ""
		};
	}

	/** Everything the template needs, already formatted. */
	function viewModel (input) {
		const { config, texts, moment } = input;
		const at = (time) => moment(time).locale(config.lang);
		const format = formatters(config, texts);
		return {
			config,
			current: ["current", "combined"].includes(config.type) ? currentView(input, at, format) : null,
			forecast: ["forecast", "combined"].includes(config.type) ? forecastView(input, at, format) : null,
			hourly: config.type === "hourly" ? hourlyView(input, at, format) : null,
			warnings: config.showWarnings ? warningsView(input, at, format) : null,
			labels: { precipitation: format.text("PRECIP_AMOUNT"), probability: format.text("PRECIP_POP") }
		};
	}

	const api = { viewModel, feelsLike, convertWind, cardinal, WARNING_ICONS };
	if (typeof module !== "undefined" && module.exports) module.exports = api;
	else root.MeteoSwissUtils = api;
}(globalThis));
