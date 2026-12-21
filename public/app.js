const $ = (id) => document.getElementById(id);

const state = {
	options: [],
	languages: [],
	instances: [],
	stations: [],
	instance: null, // the module being edited
	values: {}, // what the form currently says
	texts: null,
	lang: "en"
};

const LANGUAGE_NAMES = { de: "Deutsch", fr: "Français", it: "Italiano", en: "English" };

async function api (path, options) {
	const response = await fetch(`api${path}`, options);
	const body = await response.json();
	if (!response.ok) throw Object.assign(new Error(body.error), { code: body.error, keys: body.keys });
	return body;
}

function element (tag, properties = {}, ...children) {
	const node = Object.assign(document.createElement(tag), properties);
	node.append(...children);
	return node;
}

const text = (key, values = {}) => (state.texts.page[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);

// --- language of this page -------------------------------------------------

async function setLanguage (lang) {
	state.texts = await api(`/translations/${lang}`);
	state.lang = lang;
	document.documentElement.lang = lang;
	document.title = text("title");
	document.querySelectorAll("[data-text]").forEach((node) => {
		node.textContent = text(node.dataset.text);
	});
	$("place-search").placeholder = text("searchPlaceholder");
	$("page-language").setAttribute("aria-label", text("language"));
	$("page-language").value = lang;
}

function preferredLanguage () {
	const wanted = [localStorage.getItem("mmm-meteoswiss-lang"), ...navigator.languages.map((lang) => lang.slice(0, 2).toLowerCase())];
	return wanted.find((lang) => state.languages.includes(lang)) ?? "en";
}

// --- form ------------------------------------------------------------------

const isDirty = () => state.options.some(({ key }) => state.values[key] !== state.instance.config[key]);

function showStatus (message) {
	$("status").textContent = message ?? (isDirty() ? text("unsaved") : "");
	$("save").disabled = !isDirty();
	$("discard").hidden = !isDirty();
}

function setValue (key, value) {
	state.values[key] = value;
	$(`option-${key}`)?.removeAttribute("aria-invalid");
	if (key === "type") updateVisibility();
	if (key === "station" || key === "lang") showSummary();
	showStatus();
}

function updateVisibility () {
	for (const { key, types } of state.options) {
		const field = $(`option-${key}`)?.closest(".field");
		if (field) field.hidden = Boolean(types) && !types.includes(state.values.type);
	}
}

function select (option, value, choices) {
	// Keep a value from config.js that is not on the list, instead of silently changing it.
	if (!choices.some((choice) => choice.value === value)) choices.push({ value, label: String(value) });
	const node = element("select", {}, ...choices.map((choice) => new Option(choice.label, String(choice.value))));
	node.value = String(value);
	node.addEventListener("change", () => setValue(option.key, choices[node.selectedIndex].value));
	return node;
}

function control (option) {
	const { key, type, scale = 1 } = option;
	const value = state.values[key];

	if (type === "boolean") {
		const node = element("input", { type: "checkbox", checked: value });
		node.addEventListener("change", () => setValue(key, node.checked));
		return node;
	}
	if (type === "select") {
		const label = (choice) => (key === "lang" ? LANGUAGE_NAMES[choice] : state.texts.choices[`${key}.${choice}`] ?? choice);
		return select(option, value, option.choices.map((choice) => ({ value: choice, label: label(choice) })));
	}
	if (type === "station") {
		return select(option, value, [
			{ value: "", label: text("stationAuto") },
			...state.stations.map(({ id, name, altitude }) => ({ value: id, label: `${name} (${Math.round(altitude)} m)` }))
		]);
	}
	if (type === "number") {
		const node = element("input", { type: "number", min: option.min / scale, max: option.max / scale, step: option.step ?? 1, value: value / scale });
		// An empty field becomes null, which marks it as invalid.
		node.addEventListener("input", () => setValue(key, Number.isNaN(node.valueAsNumber) ? null : Math.round(node.valueAsNumber * scale * 1000) / 1000));
		return node;
	}
	const node = element("input", { type: "text", maxLength: 60, value: value ?? "" });
	node.addEventListener("input", () => setValue(key, node.value));
	return node;
}

function renderFields () {
	for (const group of ["location", "display", "warnings", "units", "advanced"]) {
		const fields = state.options.filter((option) => option.group === group && option.type !== "location").map((option) => {
			const { key, type } = option;
			const node = control(option);
			node.id = `option-${key}`;
			const label = element("label", { htmlFor: node.id }, state.texts.options[key] ?? key);
			if (state.texts.hints[key]) label.append(element("span", { className: "hint" }, state.texts.hints[key]));
			const unit = state.texts.page[`unit.${key}`];
			return element("div", { className: `field${["select", "station", "string"].includes(type) ? " wide" : ""}` },
				label, element("div", { className: "control" }, node, ...unit ? [unit] : []));
		});
		$(`fields-${group}`).replaceChildren(...fields);
	}
	updateVisibility();
}

function renderInstances () {
	const typeName = (instance) => state.texts.choices[`type.${instance.config.type}`] ?? instance.config.type;
	$("instances").hidden = state.instances.length < 2;
	$("instances").setAttribute("aria-label", text("instance"));
	$("instances").replaceChildren(...state.instances.map((instance) => {
		const button = element("button", { type: "button" }, `${instance.key}: ${instance.header || typeName(instance)}`);
		button.setAttribute("aria-pressed", String(instance === state.instance));
		button.addEventListener("click", () => {
			if (instance !== state.instance && (!isDirty() || confirm(`${text("discard")}?`))) edit(instance);
		});
		return button;
	}));
}

function edit (instance, message) {
	state.instance = instance;
	state.values = Object.fromEntries(state.options.map(({ key }) => [key, instance.config[key]]));
	renderInstances();
	renderFields();
	$("place-search").value = instance.config.location;
	showSummary();
	showStatus(message);
}

// --- place search ----------------------------------------------------------

let matches = [];
let active = -1;
let searchTimer;
let searchRun = 0;

const placeLabel = ({ postalCode, name }) => `${postalCode} ${name}`;

function closeList () {
	clearTimeout(searchTimer);
	searchRun += 1; // ignore answers still on their way
	$("place-list").hidden = true;
	$("place-search").setAttribute("aria-expanded", "false");
	$("place-search").removeAttribute("aria-activedescendant");
	matches = [];
	active = -1;
}

function highlight (index) {
	active = index;
	[...$("place-list").children].forEach((item, position) => {
		item.setAttribute("aria-selected", String(position === index));
		if (position === index) {
			item.scrollIntoView({ block: "nearest" });
			$("place-search").setAttribute("aria-activedescendant", item.id);
		}
	});
}

function choose (place) {
	closeList();
	$("place-search").value = placeLabel(place);
	setValue("location", place.id);
	showSummary();
}

async function search () {
	const run = ++searchRun;
	const query = $("place-search").value.trim();
	if (!query) return closeList();
	let found;
	try {
		found = await api(`/locations?q=${encodeURIComponent(query)}`);
	} catch {
		if (run === searchRun) showStatus(state.texts.mirror.NO_CONNECTION);
		return undefined;
	}
	if (run !== searchRun) return undefined;
	matches = found;
	const items = found.map((place, index) => {
		const item = element("li", { id: `place-${index}` }, element("b", {}, place.postalCode), place.name);
		item.setAttribute("role", "option");
		// mousedown comes before the field loses focus, which closes the list
		item.addEventListener("mousedown", (event) => {
			event.preventDefault();
			choose(place);
		});
		return item;
	});
	$("place-list").replaceChildren(...items.length ? items : [element("li", { className: "empty" }, text("noMatches"))]);
	$("place-list").hidden = false;
	$("place-search").setAttribute("aria-expanded", "true");
	if (items.length) highlight(0);
	return undefined;
}

$("place-search").addEventListener("input", () => {
	clearTimeout(searchTimer);
	searchTimer = setTimeout(search, 200);
});
$("place-search").addEventListener("focus", (event) => event.target.select());
$("place-search").addEventListener("blur", () => {
	closeList();
	showSummary(); // put the chosen place back if the search was left unfinished
});
$("place-search").addEventListener("keydown", (event) => {
	if (event.key === "Escape") closeList();
	else if (event.key === "Enter") {
		event.preventDefault();
		if (matches[active]) choose(matches[active]);
	} else if (matches.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
		event.preventDefault();
		highlight((active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
	}
});

// --- current weather at the chosen place -----------------------------------

let summaryRun = 0;

async function showSummary () {
	const run = ++summaryRun;
	const { location, station } = state.values;
	const line = (className, content) => element("p", { className }, content);
	if (!location) {
		$("place-search").value = "";
		$("summary").replaceChildren(line("source", text("noLocation")));
		return;
	}
	const mirror = state.texts.mirror;
	try {
		const weather = await api(`/weather?${new URLSearchParams({ location, station, lang: state.lang })}`);
		if (run !== summaryRun) return;
		if (document.activeElement !== $("place-search") || $("place-list").hidden) {
			$("place-search").value = `${weather.location.id.slice(0, 4)} ${weather.location.name}`;
		}
		$("summary").replaceChildren(
			line("temperature", weather.current.temperature === null ? weather.location.name : `${weather.current.temperature.toFixed(1)} °C`),
			...weather.station ? [line("source", text("measuredAt", { STATION: weather.station.name }))] : [],
			...weather.warnings.length
				? weather.warnings.map((warning) => line(`warning level-${warning.level}`, `${mirror[`WARNING_${warning.type}`] ?? mirror.WARNING_OTHER}. ${mirror[`LEVEL_${warning.level}`]}`))
				: [line("source", mirror.NO_WARNINGS)]
		);
	} catch (error) {
		if (run !== summaryRun) return;
		$("summary").replaceChildren(line("source", error.code === "LOCATION_NOT_FOUND" ? text("noMatches") : mirror[error.code] ?? text("loadFailed")));
	}
}

// --- saving ----------------------------------------------------------------

async function store (values) {
	const { key } = state.instance;
	try {
		const saved = await api(`/instances/${encodeURIComponent(key)}`, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(values)
		});
		state.instances = state.instances.map((instance) => (instance.key === key ? saved : instance));
		edit(saved, text("saved"));
	} catch (error) {
		showStatus(text(error.keys ? "invalid" : "saveFailed"));
		(error.keys ?? []).forEach((name) => $(`option-${name}`)?.setAttribute("aria-invalid", "true"));
		const first = document.querySelector("[aria-invalid]");
		if (first?.closest("details")) first.closest("details").open = true;
		first?.focus();
	}
}

$("form").addEventListener("submit", (event) => {
	event.preventDefault();
	store(state.values);
});
$("discard").addEventListener("click", () => edit(state.instance));
$("reset").addEventListener("click", () => {
	if (confirm(text("resetConfirm"))) store({});
});
$("page-language").addEventListener("change", async (event) => {
	localStorage.setItem("mmm-meteoswiss-lang", event.target.value);
	await setLanguage(event.target.value);
	if (!state.instance) return;
	renderInstances();
	renderFields();
	showSummary();
	showStatus();
});
window.addEventListener("beforeunload", (event) => {
	if (state.instance && isDirty()) event.preventDefault();
});

// --- start -----------------------------------------------------------------

function showProblem (message) {
	$("problem").textContent = message;
	$("problem").hidden = false;
}

async function start () {
	try {
		Object.assign(state, await api("/state"));
		$("page-language").append(...state.languages.map((lang) => new Option(LANGUAGE_NAMES[lang], lang)));
		await setLanguage(preferredLanguage());
	} catch {
		showProblem("MagicMirror cannot be reached. Check that it is running, then reload this page.");
		return;
	}
	// The station list is optional: without it "nearest station" remains available.
	state.stations = await api("/stations").catch(() => []);
	if (!state.instances.length) {
		showProblem(text("noInstances"));
		return;
	}
	$("form").hidden = false;
	edit(state.instances[0]);
}

start();
