# UX research and redesign, November 2026

What we learned about the people this map is for, what changed in the app as a result, and what is still worth doing.
Seven research tracks ran in parallel on 2026-11-26: target users, landing and onboarding, map interaction and
accessibility, visual design system, performance, vegetation, and an audit of the two core research projects. Sources
are linked where a claim depends on them.

## 1. Who the map is for

About 11 to 12 % of Burundians use the internet; about 90 % of mobile web traffic is Android; mobile data cost about
USD 1.10 per GB in 2022 ([DataReportal 2025](https://datareportal.com/reports/digital-2025-burundi),
[StatCounter](https://gs.statcounter.com/os-market-share/mobile-tablet/burundi)). Most residents will meet this map
second-hand, through an intermediary or a forwarded screenshot. About 98 % speak Kirundi; far fewer read French well.

| Persona | Device and language | Decides | Needs from the map |
|---|---|---|---|
| Urban planner (Mairie, ABUH, World Bank urban-resilience team) | Laptop, French, some GIS | Which catchments and neighbourhoods to study first | Scenario comparison, method, validation, data |
| Humanitarian coordinator (Red Cross, IOM DTM, NGO) | Laptop and Android, French/English | Where to pre-position, which zones to assess | Rounded people per neighbourhood, a shareable view, plain words |
| Journalist or researcher | Laptop, French | What to report | Numbers with their caveat attached, a link, an embed |
| Resident (Buterere, Kinama, Kanyosha, Gatumba) | Prepaid Android, Kirundi first | "Is my area affected, how deep, who warns me?" | A neighbourhood finder, depth in body terms, who issues real alerts |

Official warnings come from IGEBU; the Red Cross and WFP act on them, and Google Flood Hub covers Burundi. This map must
never look like a third, competing warning.

### Risk-communication rules adopted
1. Frame as "what if": never "risque demain", "alerte" or "évacuer".
2. Return periods as a yearly chance ("1 chance sur 100 par an"), not "1 sur 100 ans", which reads as "once a century"
   ([GFDRR](https://www.gfdrr.org/en/returnperiod)).
3. Depth in body terms first, metres second: people tested found metric depths meaningless and body terms clear
   ([Environment Agency SC150013](https://assets.publishing.service.gov.uk/media/6038c0a2e90e070563e5a6f9/Communicating_impacts_in_flood_warning_and_forecasting_-_summary.pdf)).
4. Every number rounded and marked "≈"; people never per building.
5. Never a claim about one home; "a grey area can still flood" (users trust "it never flooded here" over a map,
   [Defra Digital](https://defradigital.blog.gov.uk/2020/02/05/long-term-flood-risk-a-user-centred-service)).
6. Jargon (SFINCS, H3, CSI, EGM2008) stays in the layer details and the limits dialog.
7. No red banners or siren icons; flooded must read stronger than dry.

## 2. What changed in the app

### First screen
- **A first-visit cover, not a separate landing page.** Plain HTML in `index.html`, so it reads before the 1 MB map
  library loads: one-sentence purpose, three rounded S2 figures, the "floods about 40 % too much" admission, the "not a
  warning, ask IGEBU" line, one button. The map loads behind it. Click-to-accept disclaimer gates and multi-step tours
  were rejected: people click through gates, and tours did not improve task performance
  ([NN/g](https://www.nngroup.com/articles/mobile-app-onboarding/)).
- `public/boot.js` decides before first paint: the cover shows on a first visit with no state in the link, or with
  `?intro=1`; never with `?intro=0`, in embeds, or for a shared deep link. Dismissal is stored in
  `localStorage["bft:intro:v1"]`; bump the key to show it again after a major model change. "Présentation de la carte"
  in the About fold reopens it.
- **The caveat is in the header on every screen**, phone included ("Modélisé · non calibré", opens the limits dialog).
  Before, a phone user never saw it unless they opened the layers panel.

### Panel (information hierarchy)
Search, then scenario, then the headline figures (people first, 20 px), then the depth legend with body terms, then
the five most affected neighbourhoods as buttons that fly to them. Layers, view and sources are folded. Each layer's
legend and opacity sit under its own switch; layers that need zooming get a "Zoom in to see" button.

### Interaction
- Neighbourhood search: an offline APG combobox over the release's own list (no geocoder, nothing sent anywhere;
  Nominatim's policy forbids autocomplete anyway).
- Top-5 and search fly to the neighbourhood, outline it (white casing, navy line) and open its popup.
- Scenario switches cross-fade: the old depth layer stays until the new one has drawn, then fades out. No blank flash.
- Keys 1, 2, 3 switch scenario when focus is on the map or panel (never while typing).
- Share button: the system share sheet on phones, copy-link with confirmation elsewhere.
- "Whole city" button under the zoom controls; home zoom scales to the screen, so phones see the whole city.
- Popups: per-scenario swatch, depth and body term; Escape closes; focus returns; they nudge the map to stay on screen.
- In 2D, tilt and rotate gestures are off (the commonest accidental touch).
- In 3D, buildings are extruded from zoom 13, as soon as building tiles exist (before: only from zoom 15, so the 3D
  view showed no houses until you zoomed far in). Below zoom 13 a "Zoom in to see the buildings" button sits on the map.
- The map opens in 3D with the houses standing (zoom 14.1 on a ~920 px map, never below 13.7; over the centre looking
  north to Quartier Industriel and Buterere), on phones too. Only low-end devices and slow or data-saving connections
  start in 2D. "Whole city" still flies out to the overview; switching to 3D from there comes back close enough for
  the houses.
- The 3D / 2D switch is on the map, top right (two toggle buttons, the current view filled white), not in a panel fold.

### Phone
A bottom sheet replaces the all-or-nothing panel: a peek strip with the three scenarios and the people figure always
in thumb reach, a "Show details" button (a short swipe also works) for the rest. Map framing accounts for the strip.
Touch targets are 44 px.

### Accessibility (WCAG 2.2 AA)
Fixed: 3D/2D radios had no arrow keys (2.1.1); the page had no `main` landmark; the map canvas was `aria-hidden` but
focusable; the summary was a live region re-read on every layer toggle (now a plain description linked with
`aria-describedby`, and one short announcement per scenario change). Control outlines raised to 3:1 (1.4.11); no text
under 11 px; range inputs 24 px tall (2.5.8).

### Visual design
One token block in `style.css` (colours, three text levels on navy, rules vs. control edges, a five-step type scale,
4-px spacing, motion, z-index). Map control styles are scoped under `#map` because MapLibre's own CSS now loads later.
Data colours:
- Dry buildings `#c3cbd6` → warm grey `#cfccc4`: the old grey looked deeper than the 0.1 to 0.5 m class (ΔE 4.9).
- Rivers and neighbourhood lines get a white casing; rivers shared the deepest class's blue.
- Priority ramp `#f3d9b5 #e6ab62 #c8693a #8f2f1f` at 0.7: the lightest old class was invisible on the basemap.
- The depth ramp itself stays: single-hue, monotonic lightness, distinguishable under deuteranopia and protanopia.

French typography: narrow no-break space before `: ; ? !` and inside « », no-break space between number and unit,
en dash in ranges. Copy is generated from one table (`web/scripts/i18n.py`) so FR and EN cannot drift.

### Vegetation
Canopy and detected trees stay off by default in their own "Végétation" group, with a short honest "why vegetation?"
note. Each neighbourhood now reports its canopy share and trees per hectare (descriptive). The legend says the canopy
is **not used by the flood model**. Claims we must not make: that the model accounts for real trees; any "X % less
flooding with more trees"; that deforestation caused the 2014 Gikoma flood (a landslide-dam breach, [Nibigira et al.
2018](https://nhess.copernicus.org/articles/18/1867/2018/nhess-18-1867-2018.pdf)) or the 2020 to 2024 lake flooding;
riparian "encroachment" maps, which could be used to justify evictions. Context for the explainer: over 1,200
landslides on the city's hillslopes ([Kubwimana et al. 2021](https://www.mdpi.com/2076-3263/11/6/259/htm)) and 81
gullies with 108 floods from 1997 to 2021 ([Nsabimana et al. 2023](https://mdpi.com/2073-445X/12/10/1876)).

### Performance
| Change | Effect |
|---|---|
| Data sources added on `style.load`, not `load` | `load` waits for the basemap's first complete render; flood tiles now request at about 0.3 to 0.5 s, in parallel with the basemap |
| Basemap starts before the release JSON arrives | removes a round-trip from the critical path |
| Sources created on first use | hidden layers cost nothing, not even their PMTiles header (6 of 11 sources at start) |
| MapLibre in its own chunk | entry script 312 KB → 24 KB gzip; 70 KB MapLibre CSS no longer render-blocking; the cover paints from HTML |
| `preconnect` to the data and basemap hosts | saves a TLS setup on each |
| Low-end devices and slow connections start in 2D | half the terrain requests, no fill-extrusion |
| Loading label clears on a reliable signal | the old `idle` signal could never fire: the basemap's `ne2_shaded` source never reports loaded and a few 3D edge tiles stay "loading", so the live site's label stayed up for good |

Timing marks are in the page: `performance.getEntriesByType("mark")` lists `bft:style-load`, `bft:release`,
`bft:first-render` and `bft:flood-ready`. Measure in a visible tab: background tabs throttle rendering.

## 3. Data changes (release v20261127)

- Neighbourhoods have stable ids; the duplicate "Mutimbuzi" no longer merges two cells and counts 1,499 S2 people twice.
- `exposure_zones.csv` gains a label point and bounding box per neighbourhood (for search and fly-to), `canopy_pct`,
  `trees_ha` and `roughness_test_pct`; `zones.pmtiles` carries `id`, `canopy_pct` and `roughness_test_pct`.
- A new release test checks unique ids, boxes inside the domain, label points inside their boxes and value ranges.
- The app still works on older releases: search hides itself and the top-5 rows are not clickable.

## 4. What the core projects hold that the map does not show yet

From an audit of `buja_flood_forecast` and `buja_geo_twin` (paths are in the lab):

| Ready or nearly | Why it matters |
|---|---|
| Rain 10/50/100-yr × lake mean (769.89 m) or 2024 peak (772.50 m) runs, `04_models/sfincs/runs/` | a rain × lake selector: the lake alone floods 3.2 km², storms far more |
| Lake-only floods at 772.0/772.5/773.0 m, `04_models/lake_floods/` | separates lake flooding from storm flooding |
| Observed lake level 1992 to 2026 (G-REALM) | the only responsible "conditions now" item (771.28 m on 2026-11-06, 1.2 m below the 2024 peak) |
| Rivers on / halved / off diagnostic runs | "where the water comes from": the honest substitute for a nature-based-solution claim |
| Copernicus S4 depth and agreement map | validation shown on the map, not only in numbers |
| OSM schools and health sites (needs merging and checking) | what stakeholders ask about first |

Keep back: velocity and depth × velocity hazard (spikes up to 10.8 m/s need checking); the forecast pipeline (ECMWF
missed all three > 20 mm days in the 2024 hindcast, so the map stays scenario-only); the canyon-cliff layers, the 775 m
legacy lake layers, the quarantined random-point trees, and `roads_transportation` / `water_bodies` (unverified source).

## 5. Buildings when zoomed out, and the area insight (2026-11-28)

### Buildings at every scale: what was compared
Measured on the building tiles: at z13 tippecanoe already keeps only about 139,000 of the 254,532 footprints (densest
dropped to stay under the tile size limit), and some z13 tiles are still 869 KB. z14 to z16 are complete.

| Option | Verdict |
|---|---|
| Vector footprints at lower zooms | Rejected: z12 would keep a small fraction, so the city looks patchy and misleading, and fill-extrusion of that many polygons is heavy |
| One point per building | Rejected: 250,000 points have the same dropping problem and read as noise |
| Dissolved building blocks | Rejected for now: dense informal areas merge into large blobs, one colour per blob misleads, heavy pipeline |
| H3 hexagons | Honest but reads as a chart, not a city. Used instead for the area insight |
| **Raster building fabric from every footprint** | **Chosen**: the real texture of the city at a fixed, tiny cost (about 1 MB per scenario for z10–13), drapes on the 3D terrain at no GPU cost, same depth palette as the buildings |

`pipelines/building_preview.py` makes one raster per scenario. Each ~19 m pixel (z13) is coloured by the deepest water
under any building in it, which is the vector buildings' own rule. Its opacity follows building coverage, so dense
areas read darker than scattered houses. The map fades the fabric out between zoom 13.7 and 14.1 while each building
fades in and stands up (13.6 to 14). The opening 3D view is never below zoom 14, where the building tiles are complete.

### The area insight: a place card, not a tooltip
Pattern: Google Maps and Apple Maps place cards. Both now put the card on top of the previous view and return there
on close ([9to5google](https://9to5google.com/2025/03/07/google-maps-iphone-sheet-redesign/),
[Apple HIG sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)). Hazard tools show bands,
not exact numbers, for a single place ([GOV.UK long-term flood risk](https://check-long-term-flood-risk.service.gov.uk/risk-data)).

- **Desktop:** a click anywhere turns the left panel into the card. "← Overview" and "Share" sit at the top. The
  overview stays mounted with its own scroll position, so going back keeps your place.
- **Phone:** one sheet, two views. The card opens at half height, so the pin and hexagon stay visible above it. The
  handle (or a swipe) moves it to full; a swipe down leaves a title-and-one-line strip. An X closes it.
- **Card content, answer first:**
  1. Neighbourhood name, with coordinates, elevation and height above the lake (assumed at 772.50 m).
  2. "Water here" for the current storm: depth class and body term (ankle to knee, etc.).
  3. The three storms side by side; each cell switches the map's scenario.
  4. The clicked building: height, footprint and its depth class.
  5. The ~10 ha hexagon: a one-line headline (people in over 0.5 m of water), buildings, residents, screening rank,
     and a table for the three storms.
  6. The neighbourhood: residents, the share in over 0.5 m of water, canopy.
  7. "Where these numbers come from": modelled / assumed / observed tags and a link to the limits dialog.
- **Empty states:**
  - Lake: "open lake water, left out of the flood figures".
  - Outside the model: says so and offers "Whole city".
  - Dry in all three storms: one line, plus "a dry spot can still flood".
- **Depth at the point:**
  - Read from the depth tiles' alpha byte (one alpha per class), so the card claims a class, never exact metres.
  - Inside the model bounds, a missing tile means dry.
- **Picking:**
  - Invisible hit layers find the neighbourhood and hexagon under any click, whatever layers are on.
  - On a tilted map a click on a roof reads the building's own centre, not the ground behind it.
  - If the tiles had not drawn yet, the card looks again once the depth reading arrives.
- **Highlights:**
  - Hexagon: white casing, dashed navy line, 10 % navy fill.
  - Neighbourhood: outline.
  - Building: turns amber (it is then its own marker, so no pin).
  - Otherwise a navy square pin on a stem; clicking the pin closes the card.
- **History and sharing:**
  - Opening a card adds one history entry, so Back (Android, browser) closes it; replacing it does not add more.
  - `?at=lng,lat` opens the card for a shared point.
- **Keyboard and screen readers:**
  - Enter on the focused map opens the card for the map centre and moves focus to its heading. Focus survives
    re-renders and returns on close.
  - A mouse click does not move focus; the card is announced through the polite status region.
  - Escape closes the card.

### Picture first: the area card's graphics (2026-11-29)
The card now leads with a picture that reads without words, for low-literacy and multilingual users; the text details
sit behind an "i · more details" toggle. Graphics live in `web/src/ui/graphics.ts` (framework-free SVG builders).

- **People.**
  - An adult of 1.60 m (Burundi: women 154 cm, men 167 cm) and a child under five (0.95 m; 56 % of under-fives are
    stunted), always together at one scale. They are flat neutral silhouettes, arms down, no faces.
  - Water is a translucent band from the class minimum to its maximum, edged by a dashed double wave, never one line
    at a metre value. Ankle, knee, hip, chest and head ticks light as the water passes them.
  - From 1.5 m the building leads and the people stay small beside it, so the card never shows a submerged person.
- **Buildings.**
  - The clicked building is drawn to its height. Under 5 m it is the local single-storey house (plinth, door, window,
    shallow corrugated roof); from 5 m a flat-roofed block, labelled "about N floors", never an exact count.
  - Water fills the door and the windows up to its level.
  - With no building clicked, the person gauge leads, and the typical house (4.5 m) appears beside the people from
    1.5 m.
  - A clicked building shows its own water (the deepest under its footprint): 34 % of buildings in 0.1 m or more of
    water have a dry point at their centre.
- **Counts.**
  - Icon arrays of the clicked ~10 ha hexagon: filled = more than 0.5 m of water, outline = the rest.
  - The unit is the smallest of 1, 2, 5 … 5,000 that keeps 40 icons or fewer. It stays the same across the three
    storms, so they compare.
  - The last icon is filled by its fraction, so a small count never vanishes or rounds up. The building gauge zooms
    out to buildings and the person gauge to people; the other count sits below, so both always show.
- **Motion.**
  - Once, about 2 s: the water rises, the view zooms out to the count, the number counts up.
  - Switching storms moves the water from the old band to the new one, on the same drawing, and counts the new number.
  - It never loops. A replay button and the caption "maximum modelled depth" keep it from reading as a timeline.
  - Under reduced motion the end state shows at once.
- **Panel.**
  - Storm buttons carry a cloud with 1, 2 or 3 rain streaks (no lightning: the model has none) and a rising water
    glyph. S3 says "benchmark case", since it has no return period.
  - The depth legend is a row of pictograms from dry to over 5 m on a metre scale, with the words below.
  - The most affected neighbourhoods are buttons with a bar of people glyphs on one shared unit.
- **Label fix.** 0.5–1.5 m now reads "knee to shoulders": on a 160 cm adult 1.5 m reaches the shoulders, and over a
  young child's head.
- **First view.**
  - The map opens tilted in 3D on the most affected cluster (Buyenzi, the same 19 hexagons in all three storms), with
    the lake on the left.
  - A one-time tip under the storm buttons invites a switch (`bft:compare:v1`).
  - Each switch then says what changed against S1, for the open neighbourhood or the city, in absolute numbers with a
    sign both ways (a storm can flood a given place less). Screen readers hear it too.
  - No autoplay, no cycling.

Text alternatives: every graphic is `role="img"` with a title and a description written by the caller in the user's
language ("an adult of 1.60 m and a child under five … water 0.5–1.5 m, knee to shoulders on an adult; over a young
child's head …"). The big label under the picture is real text.

### The pin flag, the card's picture and smoother interaction (2026-11-30)
A brainstorm compared three placements. It drafted each, critiqued it as a senior map-UX reviewer would, and kept the
winner:
- **Panel only:** accessible, but the answer appears away from the click.
- **An animated popup at the click:** rejected. It covers the hexagon being inspected, jitters while the 3D camera
  moves, and cannot hold interactive content accessibly (WCAG 1.4.13; NN/g on tooltips). Esri docks popups at 544 px
  or less for the same reason.
- **Hybrid, the winner:** a small key-fact flag on the pin, and the full card in the panel.

What the app now does:
- **Flag at the click.**
  - One pin marker, moved rather than rebuilt, drops in 160 ms.
  - Its flag shows the storm, a swatch and the depth band, and on wide screens the people in more than 0.5 m of water.
  - It flips away from the screen edge, fades while zooming, goes see-through when 3D buildings hide it, and is
    aria-hidden (the card and the announcement carry the same fact).
  - Clicking the flag brings the full card into view; clicking the pin closes it.
- **One picture in the card, then one answer (2026-11-30, after trying more).**
  - Tried and removed: an SVG "drone shot" that pulled back from the house to a plan of the area's buildings and
    people, and then a 3D shot (three.js) built from the real buildings and water around the click. Both put a second,
    smaller map next to the map: more to read, more to wait for, and the 3D looked crude beside the real 3D map. The
    map is the place for "how much of the area"; the card answers "what does the water do here".
  - The picture: a street-level side view framed on the people, an adult (1.60 m) and a child under five (0.95 m)
    beside the building's wall (or a typical house's), with its door and window. The vertical scale follows the water
    bands of the three storms (2 to 2.5 m in most places), not the building, so the people fill the frame; deep water
    widens the frame to the whole house. The water rises once (0.9 s, swelling 3 px past the level and settling); a
    storm switch moves the same water in 0.45 s. Figures are smooth pictograms (the pedestrian-sign family), solid
    above the water and, below it, one clean outline with a faint fill, so the waterline on the body reads in any
    language. The door and window always fit in the frame (the window is dropped rather than cut).
  - Under it: the band in large type with one plain line ("knee to shoulders"), the storm switch drawn as rain clouds
    with one, two or three streaks (each with its colour and band), the area's two counts with icons (buildings and
    people over 0.5 m), then "On the map" (the real 3D fly-over) and "More details". Coordinates and altitude moved
    into the details. The lake and "outside the model" cards have no fly-over and do not repeat the title.
  - A neighbourhood (from search or the most affected list) uses the same grammar: people in large type, the same
    rain-cloud switch with the people for each storm, and the buildings as one count with its icon. The icon arrays
    are gone.
  - Checked against the UI/UX Pro Max rules (animate one or two key elements per view, motion must show cause and
    effect, interruptible, transform and opacity only). The animation-skills repository renders video reels, which
    cannot show a different place and storm on every click, so it does not apply here.
- **"On the map".** The same move on the real 3D map: in close and low beside the building (zoom 17.4, 72°), then up to
  a top view of the area (zoom 15.2, straight down). It only runs when asked, and stops as soon as the map is touched.
- **Smoother interaction.**
  - The card renders a clicked building at once from its own tile data, without waiting for the depth reading.
  - A gauge-sized placeholder replaces the loading line, so nothing jumps.
  - The second click of a double tap no longer re-opens the card.
  - On desktop the camera pans (never zooms or tilts) only when the point would be cut off.
  - The phone sheet follows the finger and settles on the nearest detent, or the next one on a flick. Detents: a
    128 px strip, 56 %, and full minus a strip of map.
  - Phones open at a gentler 50° tilt.
  - 3D is the default everywhere except without WebGL2 or with Data Saver on.

### The compact water reading on phones (2026-12-01)

Explored first as a smartwatch "activity launch" (glyphs over a progress bar, docking into a header, readings
staggering in, page dots). Kept what helps a web card and dropped the watch flow: no watch frame, no docking, no page
dots (this is not a watch app; the card already has its storm switch).

What phones now show in the card (`web/src/ui/reading.ts`), in place of the street-level picture and the large band:
- Two round badges: the adult and child, and the house. The water rises in both to the modelled band (0.8 s) and a
  ring around each sweeps to how much of the adult (or of the house's eave) the top of the band reaches.
- Beside them, the band in large type (in its depth colour where that reads at 4.5:1, white otherwise) and what it
  reaches on an adult and on a young child.
- The card's rain-cloud storm switch moves the same water and cross-fades the words; nothing replays. Reduced motion
  shows the end state.
- Figures in the family of Apple's SF Symbols "figure.stand" (large round head, rounded shoulders, thick round-ended
  limbs), shared with the street-level picture, which desktop keeps.

The half sheet now holds the whole answer (reading, storm switch, both counts) without scrolling. Lab with five depth
cases: `npm run dev`, then `/lab.html` (development only, not in the build).

### A shorter overview panel (2026-12-01)

- **Storms:** the same switch as the place card, a rain cloud (one, two or three streaks) and one word: Fréquent,
  Sévère, Extrême. The rain, the yearly chance and the lake level moved behind an "i" beside the section title, with a
  plain explanation, the open-data sources (linked) and the method page.
- **Method page** (`/scenarios.html`, French and English, follows the app's language): in short for decision makers,
  a page for government agencies (priorities, checking on the ground, citing), one for specialists (SFINCS set-up,
  ground model, rivers, roughness, infiltration, validation against Copernicus EMSN191, people allocation, priority),
  the depth classes, the sources with licences, and the limits. Its numbers come from `METHODS.md`,
  `LIMITATIONS.md` and the catalogue; keep them in step at each release.
- **Water depth key:** out of the panel and onto the map (bottom left, above the scale; lifted above the sheet on
  phones): the five colours with their bounds. Tapping it opens the pictograms, the words per class and the method
  page.
- **Most affected neighbourhoods:** water bars instead of rows of person icons. Each bar's length is the people in more
  than 0.5 m of water (on the largest), with the share of the neighbourhood's residents under it; the water rises or
  falls in place when the storm changes. A share shows what a count hides: Quartier Industriel has fewer people
  affected than Buyenzi but 49 % of its residents against 14 %.

## 6. Backlog, ranked by value for effort

1. **Redo the SFINCS runs with a measured-canopy roughness** (lab work, see LIMITATIONS.md). Until then the most
   affected neighbourhoods carry a reliability flag.
2. **Move the data off `r2.dev`** to a cached HTTP/2 origin (R2 behind a Cloudflare-managed `data.` domain with a cache
   rule for `.pmtiles`, or same-origin on Vercel). r2.dev is HTTP/1.1 only, so tiles queue six at a time, and it is not
   meant for production ([R2 limits](https://developers.cloudflare.com/r2/platform/limits/)). Needs a DNS decision.
3. **Rain × lake scenario selector** and a **lake-only** view from runs that already exist.
4. **"Where the water comes from"** view (rivers on / halved / off).
5. **Shareable neighbourhood sheet** (image or A4 with the caveat burned in, so a cropped screenshot cannot become a
   fake warning).
6. **Kirundi core set** (about 30 strings: caveat, scenarios, depth bands, sheet), translated by people and checked with
   Red Cross volunteers. Not machine translation.
7. **Lossless WebP** for terrain and depth tiles (identical pixels, an estimated 20 to 35 % fewer bytes; check on this
   data).
8. **Self-hosted basemap** (a Protomaps extract of the Bujumbura box on the same origin) to remove the third-party
   basemap from the critical path.
9. **Compare two scenarios** (swipe on desktop; an "S3 minus S1" building mode is the cheap first step).
10. **Hover highlight** with feature-state on hexes and neighbourhoods (`promoteId`).
11. ESA WorldCover "land cover used by the model" layer and Hansen tree-cover loss for the upstream basins, labelled as
    trend, not area.

Rejected for now: a scrollytelling front page (heavy on low-end Android, hides the map from returning users), a
geolocation "locate me" (permissions friction for little gain at city scale; the search covers it), automatic
machine translation.
