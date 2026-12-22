# MMM-MeteoSwiss

A [MagicMirror²](https://magicmirror.builders) module with weather and official hazard warnings from MeteoSwiss, for any place in Switzerland. It needs no MeteoSwiss account or API key.

- Shows the same values, with the same defaults, as MagicMirror's standard `weather` module: current weather, daily forecast, both together, or hourly forecast
- Shows the hazard warnings for your place (wind, thunderstorms, rain, snow, slippery roads, frost, heat, avalanches, forest fire, floods and more), coloured by danger level
- Has a web page for all settings. Changes appear on the mirror at once, without a restart
- Speaks German, French, Italian and English, on the mirror and on the web page

| Current weather, forecast and warnings | Hourly forecast |
| --- | --- |
| <img src="screenshots/mirror-combined.png" width="340" alt="Mirror showing current weather, a five-day forecast and an avalanche warning for Zermatt"> | <img src="screenshots/mirror-hourly.png" width="192" alt="Mirror showing the hourly forecast for Zürich"> |

## Installation

Requires MagicMirror² 2.30 or newer.

Copy or clone this folder into MagicMirror's `modules` folder as `MMM-MeteoSwiss`. There are no packages to install.

Add it to `config/config.js` and restart MagicMirror:

```js
{
	module: "MMM-MeteoSwiss",
	position: "top_right",
	header: "MeteoSwiss",
	config: {
		location: "8001" // optional, can be set on the web page
	}
},
```

## Web page

Open `http://<mirror>:8080/MMM-MeteoSwiss/`. Until a place is chosen, the mirror shows this address.

By default MagicMirror only answers on the mirror itself. To open the page from a phone or computer, allow your home network in `config/config.js`:

```js
address: "0.0.0.0",
ipWhitelist: ["127.0.0.1", "::ffff:127.0.0.1", "::1", "192.168.1.0/24"], // your network
```

<img src="screenshots/web-page.png" width="600" alt="Web page with the location, its current weather and warnings, and the display settings">

### Key

The page asks for a key before it shows or changes anything. On first start the module creates one and stores it in the hidden file `.apikey` in the module folder, which MagicMirror does not hand out to browsers. MagicMirror's log shows a link that signs you in:

```
[MMM-MeteoSwiss] Created a key for the web page: http://192.168.1.20:8080/MMM-MeteoSwiss/#key=… (stored in …/.apikey)
```

Later, read the key in that file, for example with `cat ~/MagicMirror/modules/MMM-MeteoSwiss/.apikey`. The browser remembers it until you choose "Sign out". To change the key, write a new one in the file, or delete the file to have a new one created, and restart MagicMirror. After ten wrong keys, an address is locked out for ten minutes.

You can set the key in `config.js` instead, as `apiKey` in the module's `config`. MagicMirror sends `config.js` to every browser that opens the mirror, so do not write the key there in plain text. Keep it secret (MagicMirror 2.35 or newer; on older versions use `.apikey`), as MagicMirror describes for [variables in config.js](https://docs.magicmirror.builders/configuration/introduction.html#environment-variables-inside-the-configuration-file):

```js
// config/config.env
SECRET_METEOSWISS_KEY=a-long-random-text

// config/config.js, at the top level, only needed before MagicMirror 2.38
hideConfigSecrets: true,

// config/config.js, in the module's config
apiKey: "${SECRET_METEOSWISS_KEY}"
```

The key travels unencrypted unless MagicMirror uses HTTPS (`useHttps`), so anybody who can watch your home network could read it. Do not make the mirror reachable from the internet.

Saved values are stored in `settings.json` in the module folder and take precedence over `config.js`. Only values that differ from `config.js` are stored. "Reset to config.js" under "Advanced" removes them.

## Current weather and forecast together

Choose "Current weather and daily forecast" under "Shows" on the web page, or set `type: "combined"` in `config.js`. The settings of both views apply, for example `showSun` and `maxNumberOfDays`.

## Several modules

As with the standard module, add one entry per view, for example one with `type: "combined"` and one with `type: "hourly"` and `showWarnings: false`.

Settings from the web page belong to the first, second, third… MMM-MeteoSwiss entry in `config.js`. If you plan to reorder entries, give each a fixed name with `id: "kitchen"` in its `config`.

## Options

All of these can be set in `config.js` or on the web page.

| Option | Default | Description |
| --- | --- | --- |
| `location` | `""` | Postcode (`"8001"`). Where a postcode covers several villages, the web page stores MeteoSwiss' six-digit number instead |
| `locationName` | `""` | Replaces the official place name |
| `station` | `""` | Station for wind and humidity, for example `"SMA"`. Empty: the nearest |
| `showWarnings` | `true` | Show hazard warnings |
| `minWarningLevel` | `2` | Lowest danger level to show, 1 to 5 |
| `maxWarnings` | `3` | Most warnings shown at once |
| `showWarningText` | `true` | Show the description, where MeteoSwiss provides one |
| `showNoWarnings` | `false` | Say so when there are no warnings |

These work as in the [standard weather module](https://docs.magicmirror.builders/modules/weather.html), with the same defaults:

`type`, `lang`, `units`, `tempUnits`, `windUnits`, `timeFormat`, `showPeriod`, `showPeriodUpper`, `roundTemp`, `degreeLabel`, `decimalSymbol`, `appendLocationNameToHeader`, `onlyTemp`, `showFeelsLike`, `showHumidity`, `showSun`, `showWindDirection`, `showWindDirectionAsArrow`, `showPrecipitationAmount`, `showPrecipitationProbability`, `hideZeroes`, `maxNumberOfDays`, `ignoreToday`, `absoluteDates`, `forecastDateFormat`, `colored`, `maxEntries`, `hourlyForecastIncrements`, `showIndoorTemperature`, `showIndoorHumidity`, `updateInterval`, `initialLoadDelay`, `animationSpeed`, `fade`, `fadePoint`, `tableClass`, `allowOverrideNotification`

Differences from the standard module:

- `type` also accepts `"combined"`
- There is no `showUVIndex`, because this source has no UV index, and no `themeDir`
- `showHumidity` applies to current weather only, because the forecast has no humidity
- `updateInterval` is at least 5 minutes
- `lang` other than `de`, `fr`, `it` or `en` falls back to English
- `WEATHER_UPDATED` is not sent. `CURRENTWEATHER_TYPE` is, so the `compliments` module can react to the weather

## Data

| Data | Source |
| --- | --- |
| Temperature, forecast, sun times, warnings | The service behind the MeteoSwiss app |
| Wind and humidity | [MeteoSwiss open data](https://opendatadocs.meteoswiss.ch), measured every 10 minutes |
| Places and stations | MeteoSwiss open data |

The app's service is not a documented public interface. MeteoSwiss may change it without notice, which would stop the forecast and warnings until this module is adapted. Do not rely on the mirror alone for safety decisions: the official warnings are at [natural-hazards.ch](https://www.natural-hazards.ch).

This module is not affiliated with MeteoSwiss. Source of the data: MeteoSwiss.

## Development

`npm test` runs the tests (Node.js 20 or newer). To add a language, copy a file in `translations`, then add its code to `LANGUAGES` and `lang` in `lib/options.js` and to `LANGUAGE_NAMES` in `public/app.js`. MeteoSwiss itself only writes warnings in German, French, Italian and English.

## License

MIT, see [LICENSE](LICENSE).
