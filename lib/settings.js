const fs = require("node:fs");
const { invalidKeys } = require("./options");

/** Values saved from the web page, per module instance, in one JSON file. */
class Settings {
	constructor (file) {
		this.file = file;
		this.data = {};
		if (!fs.existsSync(file)) return;
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		for (const [key, values] of Object.entries(parsed)) {
			if (!values || typeof values !== "object") continue;
			// A hand-edited or outdated entry must not break the mirror.
			const invalid = invalidKeys(values);
			this.data[key] = Object.fromEntries(Object.entries(values).filter(([name]) => !invalid.includes(name)));
		}
	}

	get (key) {
		return Object.hasOwn(this.data, key) ? this.data[key] : {};
	}

	set (key, values) {
		const next = { ...this.data };
		if (Object.keys(values).length > 0) next[key] = values;
		else delete next[key];
		// Write to a temporary file first, so a power cut cannot leave half a file.
		fs.writeFileSync(`${this.file}.tmp`, `${JSON.stringify(next, null, "\t")}\n`);
		fs.renameSync(`${this.file}.tmp`, this.file);
		this.data = next;
	}
}

module.exports = Settings;
