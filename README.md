# Namma Bus Map

An interactive map of every BMTC bus route and stop in Bengaluru, with buses moving on the map at their scheduled positions.

**Live site:** https://mrityunjayk-hash.github.io/bmtc-map/

## Features

- All 8,359 BMTC route variants and 10,000+ stops on one map
- Filters by service type: Ordinary, Express, Vajra, Vayu Vajra (airport), Metro Feeder, Big Circle
- About 67,000 daily trips, with each bus's position estimated from the timetable
- Time slider to see the network at any hour of the day
- Search routes (`500-D`) and stops (`Silk Board`)
- Route view: path, all stops, departure times, and the next bus highlighted
- Stop view: every route that serves the stop
- Works on mobile

> Bus positions are **estimated from the timetable**, not live GPS. A real bus may be early or late.

## Run locally

It is a static site, so any web server works:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Rebuild the data

`data/` is generated from [Vonter/bmtc-gtfs](https://github.com/Vonter/bmtc-gtfs):

```bash
pip install shapely
git clone --depth 1 https://github.com/Vonter/bmtc-gtfs.git
unzip bmtc-gtfs/gtfs/bmtc.zip trips.txt routes.txt stop_times.txt -d gtfs
python3 scripts/build_data.py bmtc-gtfs gtfs data
```

The script simplifies route shapes, encodes them as polylines, and works out each trip's start time and duration.

## Tech

Plain HTML, CSS and JavaScript, [Leaflet](https://leafletjs.com) with a canvas renderer, and CARTO dark map tiles. No build step and no backend, so it runs on GitHub Pages.

## Credits and license

- **Code:** MIT License, © 2026 Mrityunjay Kumar (see `LICENSE`).
- **Bus data (`data/`):** derived from [Vonter/bmtc-gtfs](https://github.com/Vonter/bmtc-gtfs), which is sourced from the Namma BMTC app. It is made available under the [Open Database License (ODbL) 1.0](http://opendatacommons.org/licenses/odbl/1.0/). Some individual contents are © BMTC. The data may have errors.
- **Map:** © OpenStreetMap contributors, © CARTO.
- **Leaflet:** BSD-2-Clause (`vendor/leaflet/LICENSE`).

This is an unofficial project and is not affiliated with BMTC.
