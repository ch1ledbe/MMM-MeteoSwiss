const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { MeteoSwiss, searchLocations } = require("./lib/meteoswiss");
const { OPTIONS, LANGUAGES, toLanguage, normalize, defaultsFor, invalidKeys } = require("./lib/options");
const Settings = require("./lib/settings");
const { Access, loadKey } = require("./lib/access");

const MIN_INTERVAL = 5 * 60 * 1000;
const RETRY_DELAY = 60 * 1000;
const MAX_BODY = 32 * 1024;

const optionKeys = new Set(OPTIONS.map((option) => option.key));
const onlyOptions = (values) => Object.fromEntries(Object.entries(values).filter(([key]) => optionKeys.has(key)));

const translations = Object.fromEntries(LANGUAGES.map((lang) => [
	lang,
	JSON.parse(fs.readFileSync(path.join(__dirname, "translations", `${lang}.json`), "utf8"))
]));

module.exports = NodeHelper.create({
	start () {
		this.meteoSwiss = new MeteoSwiss();
		this.instances = new Map();
		this.server = global.config ?? {};
		const file = path.join(this.path, "settings.json");
		try {
			this.settings = new Settings(file);
		} catch (error) {
			// Keep the unreadable file for the user instead of overwriting it on the next save.
			Log.error(`[${this.name}] Cannot read settings.json (${error.message}), moving it to settings.json.broken`);
			fs.renameSync(file, `${file}.broken`);
			this.settings = new Settings(file);
		}

		// List the instances from config.js, so the web page works before a mirror connects.
		// MagicMirror makes config.js global on the server (2.30 to 2.35 do so implicitly). If a
		// version ever does not, the mirror registers the instances instead.
		const mainConfig = global.config ?? {};
		(mainConfig.modules ?? [])
			.filter((module) => module.module === this.name)
			.forEach((module, index) => {
				const config = module.config ?? {};
				this.addInstance(String(config.id ?? index + 1), { ...defaultsFor(mainConfig), ...config }, module.header);
			});

		this.setUpAccess(mainConfig);
		this.addRoutes();
	},

	setUpAccess (mainConfig) {
		// Only the server knows the key. Browsers receive config.js, so a key written there in
		// plain text can be read by everybody who can open the mirror; see the README.
		const configured = (mainConfig.modules ?? []).find((module) => module.module === this.name && module.config?.apiKey)?.config.apiKey;
		const file = path.join(this.path, ".apikey");
		const { key, source, created } = loadKey(configured, file);
		this.access = new Access(key);
		this.keySource = source;
		if (created) Log.info(`[${this.name}] Created a key for the web page: ${this.setupUrl()}#key=${key} (stored in ${file})`);
		else Log.info(`[${this.name}] The web page uses the key from ${source === "config" ? "apiKey in config.js" : file}`);
		if (source === "config" && key.length < 12) Log.warn(`[${this.name}] apiKey is short and easy to guess. Use at least 12 characters.`);
	},

	stop () {
		for (const instance of this.instances.values()) clearTimeout(instance.timer);
	},

	addInstance (key, config, header) {
		const instance = this.instances.get(key) ?? { key, data: null, error: null, timer: null, run: 0 };
		instance.base = normalize(onlyOptions(config));
		instance.header = header ?? instance.header ?? "";
		this.instances.set(key, instance);
		return instance;
	},

	configOf (instance) {
		return { ...instance.base, ...this.settings.get(instance.key) };
	},

	setupUrl () {
		const { address, port = 8080, useHttps, basePath = "/" } = this.server;
		const local = ["localhost", "127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
		const lan = Object.values(os.networkInterfaces()).flat().find((entry) => entry.family === "IPv4" && !entry.internal);
		const host = local || !lan ? "localhost" : lan.address;
		return `${useHttps ? "https" : "http"}://${host}:${process.env.MM_PORT || port}${basePath.replace(/\/?$/, "/")}${this.name}/`;
	},

	// --- mirror ---------------------------------------------------------------

	socketNotificationReceived (notification, payload) {
		if (notification !== "REGISTER") return;
		let instance;
		if (global.config) {
			// The settings come from config.js. Anything that can open the socket could send
			// other values here, so the mirror only gets to ask for its own.
			instance = this.instances.get(String(payload.key));
			if (!instance) return Log.warn(`[${this.name}] A mirror asked for unknown module "${payload.key}". Restart MagicMirror after editing config.js.`);
		} else {
			this.server = payload.server ?? {};
			instance = this.addInstance(payload.key, payload.config, payload.header);
		}
		this.sendConfig(instance);
		if (instance.data || instance.error) this.sendData(instance);
		if (!instance.timer) this.schedule(instance, this.configOf(instance).initialLoadDelay);
		return undefined;
	},

	sendConfig (instance) {
		const config = this.configOf(instance);
		this.sendSocketNotification("CONFIG", {
			key: instance.key,
			config,
			translations: translations[toLanguage(config.lang)].mirror,
			setupUrl: this.setupUrl(),
			keySource: this.keySource
		});
	},

	sendData (instance) {
		this.sendSocketNotification("DATA", { key: instance.key, data: instance.data, error: instance.error });
	},

	schedule (instance, delay) {
		clearTimeout(instance.timer);
		instance.timer = setTimeout(() => this.update(instance), delay);
	},

	async update (instance) {
		// A newer run, started by a settings change, makes this one obsolete.
		instance.run += 1;
		const run = instance.run;
		const config = this.configOf(instance);
		let delay = Math.max(Number(config.updateInterval) || 0, MIN_INTERVAL);
		let data = instance.data;
		let error = null;
		try {
			data = await this.meteoSwiss.weather(config);
		} catch (failure) {
			error = failure.code ?? "SERVICE_ERROR";
			if (error !== "NOT_CONFIGURED") Log.error(`[${this.name}] ${failure.message}`);
			if (error === "NO_CONNECTION" || error === "SERVICE_ERROR") delay = RETRY_DELAY;
		}
		if (run !== instance.run) return;
		instance.data = data;
		instance.error = error;
		this.schedule(instance, delay);
		this.sendData(instance);
	},

	// --- web page -------------------------------------------------------------

	addRoutes () {
		const api = `/${this.name}/api`;
		const route = (method, url, handler, open = false) => this.expressApp[method](api + url, async (request, response) => {
			response.set("Cache-Control", "no-store");
			if (!open) {
				const result = this.access.check(request.get("Authorization"), request.ip ?? request.socket.remoteAddress);
				if (result === "locked") return response.status(429).json({ error: "LOCKED" });
				if (result !== "ok") return response.status(401).json({ error: result === "wrong" ? "WRONG_KEY" : "KEY_REQUIRED" });
			}
			try {
				await handler(request, response);
			} catch (error) {
				Log.error(`[${this.name}] ${request.method} ${request.path}: ${error.message}`);
				if (!response.headersSent) response.status(500).json({ error: error.code ?? "SERVICE_ERROR" });
			}
			return undefined;
		});

		route("get", "/state", (request, response) => {
			response.json({
				options: OPTIONS,
				languages: LANGUAGES,
				instances: [...this.instances.values()].map((instance) => this.describe(instance))
			});
		});

		route("get", "/translations/:lang", (request, response) => {
			response.json(translations[toLanguage(request.params.lang)]);
		}, true); // the sign-in form needs them

		route("get", "/locations", async (request, response) => {
			const { locations } = await this.meteoSwiss.points();
			response.json(searchLocations(locations, String(request.query.q ?? "").slice(0, 60)));
		});

		route("get", "/stations", async (request, response) => {
			const [{ stations }, measurements] = await Promise.all([this.meteoSwiss.points(), this.meteoSwiss.measurements()]);
			response.json(stations
				.filter(({ id }) => measurements[id])
				.map(({ id, name, altitude }) => ({ id, name, altitude }))
				.sort((a, b) => a.name.localeCompare(b.name, "de")));
		});

		route("get", "/weather", async (request, response) => {
			const { location = "", station = "", lang = "" } = request.query;
			if (invalidKeys({ location, station }).length) return response.status(400).json({ error: "INVALID" });
			const weather = await this.meteoSwiss.weather({ location, station, lang: String(lang) });
			return response.json({ location: weather.location, station: weather.station, current: weather.current, warnings: weather.warnings });
		});

		route("put", "/instances/:key", async (request, response) => {
			const instance = this.instances.get(request.params.key);
			if (!instance) return response.status(404).json({ error: "UNKNOWN_INSTANCE" });
			// Browsers let other websites send form posts here, but not JSON.
			if (!request.is("application/json")) return response.status(415).json({ error: "INVALID" });
			const values = await this.readJson(request);
			if (!values) return response.status(400).json({ error: "INVALID" });

			// Only store what differs from config.js, so later edits there still take effect.
			const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== instance.base[key]));
			const invalid = invalidKeys(changes);
			if (invalid.length) return response.status(400).json({ error: "INVALID", keys: invalid });
			this.applySettings(instance, changes);
			return response.json(this.describe(instance));
		});
	},

	describe (instance) {
		return { key: instance.key, header: instance.header, config: this.configOf(instance), base: instance.base };
	},

	applySettings (instance, changes) {
		const before = this.configOf(instance);
		this.settings.set(instance.key, changes);
		const after = this.configOf(instance);
		// Never show the old place's weather under the new place's name.
		if (before.location !== after.location) instance.data = null;
		instance.error = null;
		this.sendConfig(instance);
		this.sendData(instance);
		this.schedule(instance, 0);
	},

	async readJson (request) {
		if (request.body && typeof request.body === "object") return request.body; // already parsed by another module
		let body = "";
		for await (const chunk of request.setEncoding("utf8")) {
			body += chunk;
			if (body.length > MAX_BODY) return null;
		}
		try {
			const value = JSON.parse(body);
			return value && typeof value === "object" && !Array.isArray(value) ? value : null;
		} catch {
			return null;
		}
	}
});
