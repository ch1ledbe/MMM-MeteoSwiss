/* global MeteoSwissUtils, config, moment */

Module.register("MMM-MeteoSwiss", {
	requiresVersion: "2.30.0",

	// Same defaults as the standard weather module, plus location and warnings.
	// Keep in sync with lib/options.js. Use `config`, not `globalThis.config`: the latter
	// does not exist in the browser before MagicMirror 2.38.
	defaults: {
		location: "", // postcode ("8001") or MeteoSwiss point id ("800100")
		locationName: "", // replaces the official place name
		station: "", // measuring station for wind and humidity, e.g. "SMA"; empty = nearest

		type: "current", // current, forecast (or daily), combined (current and forecast), hourly
		lang: config.language,
		appendLocationNameToHeader: true,
		onlyTemp: false,
		showFeelsLike: true,
		showHumidity: "none", // none, wind, temp, feelslike, below
		showSun: true,
		showWindDirection: true,
		showWindDirectionAsArrow: false,
		showPrecipitationAmount: false,
		showPrecipitationProbability: false,
		hideZeroes: false,
		maxNumberOfDays: 5,
		ignoreToday: false,
		absoluteDates: false,
		forecastDateFormat: "ddd",
		colored: false,
		maxEntries: 5,
		hourlyForecastIncrements: 1,
		showIndoorTemperature: false,
		showIndoorHumidity: false,

		showWarnings: true,
		minWarningLevel: 2, // 1 to 5
		maxWarnings: 3,
		showWarningText: true,
		showNoWarnings: false,

		units: config.units,
		tempUnits: config.units,
		windUnits: config.units, // metric (m/s), kmh, beaufort, knots, imperial (mph)
		timeFormat: config.timeFormat,
		showPeriod: true,
		showPeriodUpper: false,
		roundTemp: false,
		degreeLabel: false,
		decimalSymbol: ".",

		updateInterval: 10 * 60 * 1000,
		initialLoadDelay: 0,
		animationSpeed: 1000,
		fade: true,
		fadePoint: 0.25,
		tableClass: "small",
		allowOverrideNotification: false
	},

	getStyles () {
		return ["font-awesome.css", "weather-icons.css", this.file("MMM-MeteoSwiss.css")];
	},

	getScripts () {
		return ["moment.js", this.file("utils.js")];
	},

	start () {
		this.weather = null;
		this.error = null;
		this.texts = {};
		this.setupUrl = "";
		this.indoor = {};

		// Settings saved on the web page belong to config.id, or else to the position
		// of this instance among all MMM-MeteoSwiss entries in config.js.
		const index = Number(this.identifier.split("_")[1]);
		const position = config.modules.slice(0, index).filter((module) => module.module === this.name).length + 1;
		this.key = String(this.config.id ?? position);
		this.register();

		// Warnings and hours expire between two downloads.
		setInterval(() => this.weather && this.updateDom(), 5 * 60 * 1000);
	},

	register () {
		const { address, port, useHttps, basePath } = config;
		this.sendSocketNotification("REGISTER", {
			key: this.key,
			config: this.config,
			header: this.data.header,
			server: { address, port, useHttps, basePath }
		});
	},

	socketNotificationReceived (notification, payload) {
		if (payload.key !== this.key) return;
		if (notification === "CONFIG") {
			// `config` itself stays as in config.js, it is what gets registered again after a reload.
			this.settings = payload.config;
			this.texts = payload.translations;
			this.setupUrl = payload.setupUrl;
			this.keySource = payload.keySource;
		} else if (notification === "DATA") {
			this.weather = payload.data;
			this.error = payload.error;
			if (this.weather) {
				this.sendNotification("CURRENTWEATHER_TYPE", { type: this.weather.current.weatherType?.replace("-", "_") });
			}
			this.updateDom(this.settings?.animationSpeed);
		}
	},

	notificationReceived (notification, payload) {
		if (notification === "INDOOR_TEMPERATURE") this.indoor.temperature = payload;
		else if (notification === "INDOOR_HUMIDITY") this.indoor.humidity = payload;
		else if (notification === "CURRENT_WEATHER_OVERRIDE" && this.settings?.allowOverrideNotification && this.weather) {
			Object.assign(this.weather.current, payload);
		} else return;
		this.updateDom(300);
	},

	getHeader () {
		const header = this.data.header ?? "";
		if (!this.weather || !this.settings.appendLocationNameToHeader) return header;
		const name = document.createElement("span");
		name.textContent = this.settings.locationName || this.weather.location.name;
		return `${header} ${name.innerHTML}`.trim();
	},

	getTemplate () {
		return "templates/weather.njk";
	},

	getTemplateData () {
		if (!this.settings || (!this.weather && !this.error)) return { loading: this.translate("LOADING") };
		if (!this.weather) return {
				error: this.texts[this.error] ?? this.texts.SERVICE_ERROR,
				setupUrl: this.setupUrl,
				// Where the key is, never the key itself: every browser showing the mirror receives this.
				keyHint: this.error === "NOT_CONFIGURED" ? this.texts[this.keySource === "config" ? "KEY_IN_CONFIG" : "KEY_IN_FILE"] : ""
			};
		return MeteoSwissUtils.viewModel({
			weather: this.weather,
			config: this.settings,
			texts: this.texts,
			indoor: this.indoor,
			moment,
			now: moment()
		});
	}
});
