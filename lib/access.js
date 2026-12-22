const crypto = require("node:crypto");
const fs = require("node:fs");

const MAX_FAILURES = 10;
const LOCK_TIME = 10 * 60 * 1000;

const digest = (value) => crypto.createHash("sha256").update(String(value)).digest();

/**
 * The key that protects the web page. It comes from `apiKey` in config.js, as the
 * server reads it, or else from a file next to the module, created on first start.
 * @param {string|undefined} configured - apiKey from config.js, if any
 * @param {string} file - path of .apikey
 * @returns {{key: string, source: "config"|"file", created: boolean}}
 */
function loadKey (configured, file) {
	if (typeof configured === "string" && configured.trim()) return { key: configured.trim(), source: "config", created: false };
	if (fs.existsSync(file)) {
		const key = fs.readFileSync(file, "utf8").trim();
		if (key) return { key, source: "file", created: false };
	}
	const key = crypto.randomBytes(18).toString("base64url");
	fs.writeFileSync(file, `${key}\n`, { mode: 0o600 });
	return { key, source: "file", created: true };
}

/** Checks the key of each request, and locks out an address after repeated wrong keys. */
class Access {
	constructor (key, now = Date.now) {
		this.expected = digest(key);
		this.now = now;
		this.failures = new Map(); // address -> { count, since }
	}

	/**
	 * @param {string|undefined} header - the request's Authorization header
	 * @param {string} address - the caller's address
	 * @returns {"ok"|"missing"|"wrong"|"locked"}
	 */
	check (header, address) {
		const entry = this.failures.get(address);
		if (entry && this.now() - entry.since > LOCK_TIME) this.failures.delete(address);
		if ((this.failures.get(address)?.count ?? 0) >= MAX_FAILURES) return "locked";

		const match = /^(?:Bearer|apiKey)\s+(.+)$/i.exec(header ?? "");
		if (!match) return "missing";
		// Compare digests, so the time taken tells nothing about the key.
		if (crypto.timingSafeEqual(digest(match[1].trim()), this.expected)) {
			this.failures.delete(address);
			return "ok";
		}
		const failed = this.failures.get(address) ?? { count: 0, since: this.now() };
		failed.count += 1;
		this.failures.set(address, failed);
		return failed.count >= MAX_FAILURES ? "locked" : "wrong";
	}
}

module.exports = { Access, loadKey, MAX_FAILURES, LOCK_TIME };
