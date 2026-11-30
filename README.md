# Little Railway World

[Play the 4×4 island match](https://tidaltunes.github.io/little-railway-world/) · [Combat test range](https://tidaltunes.github.io/little-railway-world/?layout=tps-range) · [12×12 globe match](https://tidaltunes.github.io/little-railway-world/?layout=match-earth) · [Saved Earth](https://tidaltunes.github.io/little-railway-world/?layout=earth) · [Trading island](https://tidaltunes.github.io/little-railway-world/?layout=settlement) · [Europe](https://tidaltunes.github.io/little-railway-world/?layout=europe) · [256 cities / 2,048 trains](https://tidaltunes.github.io/little-railway-world/?layout=stress&cities=256&trains=2048) · [Classic layout](https://tidaltunes.github.io/little-railway-world/?layout=classic)

A low-poly railway world and settlement game built with Three.js. Compact towns, simple low-poly silhouettes, and colorful trains stay readable from a wide view. Broad farmland, forest, plains, desert, ocean, and mountain regions give the miniature a sense of geography. Painted surface grain, crop rows, cacti, station lanterns, grazing sheep, swallows, butterflies, boats, and a balloon reward a closer look. Five-minute days alternate with five-minute nights, moving the sun, moon and shadows across the landscape. Blue moonlight, amber windows, fireflies and stars appear after sunset.

Explore four camera layers. Scroll between three strategy views: a simplified network overview from far away, the isometric miniature at the middle distance, and a close isometric view. The overview keeps broad terrain, bold ivory-cased railways, moving trains, and owner-colored city stamps. City stamps span 25–39 screen pixels, train markers 6 × 15 pixels, and rail ink 3 pixels; dense city groups retain large priority stamps and small secondary dots that expand as the camera moves closer. Zoom out beyond the initial framing and the network gradually disappears, leaving a quiet landscape. Hidden markers skip drawing and uploads while trains continue their journeys. Click or tap a train to move closer and follow its journey. Both representations show the same running simulation. Press **V** to step into that same world as your axe-carrying founder or a controlled military unit, with a perspective camera and extra nearby scenery. Press **V** again to zoom back to an overview centered on the character. The same traveller stays visible in the world, with a team-colored directional triangle at map scale. Your position and camera heading are retained between visits. The default match starts beside the player’s home; the saved populated island starts beside Westhaven station.

The default game is the **1,008 × 792 flat island with 4 teams of 4 players** (also available at `?layout=match`), with teams spread across its woodlands, river corridors and dry eastern country. You control Verdant 1; the remaining 15 participants are local bots using the same team, possession, construction and capture rules. The island is twice as wide and twice as deep as the previous match, with the same sixteen founders and four neutral food villages spread farther apart. Towns, vehicles and scenery retain their original physical scale. Each team has a nearby neutral food village. The larger 12-team, 144-player Earth match remains available at `?layout=match-earth`. Everyone starts at **daytime** with one home, one noncombat axe-carrying founder, **200 Resources, 12 Food and 50 Gold**. Networking is not implemented yet.

The optional **180 × 200 nighttime battle range** remains at `?layout=tps-range` for tuning controls. Each side fields **99 units: 96 infantry, one tank, one artillery and one helicopter**, plus your infantry player. Both armies start at opposing rear lines, advance into firing range and fight automatically. Defeated troops return to their rear after four seconds; the armies remain bounded instead of accumulating reinforcements. **1–4** takes control of a friendly unit of that type; **Q** opens unit selection on the map, and **V** switches to the command map. Your controlled body responds only to your inputs. The camera sits over the shoulder and the screen crosshair determines the aim point, with shots leaving the actual weapon muzzle. Wooded hills, a western ridge, a lake and stream, an inlet and coastal dunes surround the battlefield. Nighttime stays fixed; recruitment, harvesting and construction are disabled here.

Hold **right click** with infantry, tanks or helicopters for a tighter aiming view. Firing draws the camera partway toward that view, and releasing aim returns it smoothly. With artillery, **right click** toggles an elevated view from behind the carriage: move the free cursor to choose the landing point, then **left click** to fire. Right click returns to the shoulder camera. Artillery shows its predicted arc, blast ring and gold 80-unit range boundary in both views, with a 10-unit close-range limit. Clicking beyond the circle fires at the maximum-range point in that direction. The camera looks down at a moderate angle, keeping the gun and firing area visible, and remains steady while firing. Its ivory arc and brass landing ring follow the ground cursor smoothly, independently of the physical turret’s traverse. Shells use a fixed launch speed and gravity, so farther shots take longer; turning the chassis holds the gun’s world direction until its traverse limit.

Players start as hybrid commanders. Allied homes can found a shared city: its third house triggers an equal draw among eligible contributing players. The winner owns and names the city; other contributors may keep founding elsewhere or permanently join the field. Building in an established allied city offers the same choice. Separate allied cities keep separate inventories and economies, share railway reach, and cannot damage each other.

**V** switches between your controlled character and the map. **Q** opens a dedicated unit-selection map: eligible bodies are marked at their real positions while city tags, economic controls and other overlays are hidden. Click a unit to take control; **Q** or **Escape** cancels. Commanders can select their founder or their own military units; field-only players can select available allied infantry and vehicles anywhere. Active player bodies are reserved, so a handoff cannot steal another player's controls. Field-only players use V for this same selection view and cannot issue RTS orders or recruit. **WASD** moves, mouse/arrow keys aim, and **left click** swings the founder's axe or fires a military weapon. Founders and infantry use **Shift** to run and **Space** to jump; founders use **F** to harvest and **B** to build in front of them. Tanks use **W/S** for forward/reverse and **A/D** for steering, including turning in place. Their belts and wheels follow each tread’s signed travel. Tanks and artillery leave fading brown wheel tracks and flatten grass beneath their actual ground contacts. Helicopters bank into motion; hold **Space** to climb or **Shift** to descend, then release to hold altitude. Flight height starts at 5 units and can reach 20 units above the terrain, with smooth acceleration and braking. Hold Shift to land on dry ground; Space lifts off again. Aircraft stay clear of the water and level out as the skids approach the ground. The selection map and camera share the same authoritative body position.

Directly controlling a military unit gives it **3× maximum health and 1.5× movement speed**. Returning to command view removes the bonuses while preserving its health percentage; switching bodies cannot heal them. **E** activates the controlled unit’s special ability, with its readiness and remaining cooldown shown beside the health display:

| Unit | E ability | Cooldown |
| --- | --- | --- |
| Infantry | Rapid Fire: five seconds of 2× fire rate and tighter spread. | 15 seconds |
| Tank | Ram Rush: a three-second armored charge at 2.4× normal controlled speed, with a low rumble and subtle camera vibration. Steer into enemy vehicles to damage and shove them; incoming damage is halved. | 16 seconds |
| Artillery | Arm a ten-shell bombardment spread over a wider area. | 25 seconds |
| Helicopter | Helix rockets: fire twin explosive rockets up to 240 units that spiral at a constant 1.8 turns per second, leaving warm twisting trails and lingering exhaust. | 5 seconds |

Overhead health bars appear only for damaged units: friendly bars are green and enemies red. In ground view they fade between 40 and 55 units from your controlled body; in strategy view they fade between 100 and 140 units from the map focus. The controlled unit uses its HUD health display only.

Cooldowns belong to each unit and persist when switching. Armed shots and active abilities end when control is released; already-launched projectiles finish their flight. Autonomous troops keep their normal stats and weapons.

Military units capture an enemy city by holding its boundary uncontested for **20 seconds**. When two armies occupy the zone, capture progress pauses at its current value and resumes when the contest ends; it does not reset. Founders are noncombat characters: they cannot attack, be attacked, capture a city or block its capture. Returning to the founder after losing a military body therefore cannot stall a siege. Losing your last assigned city puts you in field mode. A captured city offers an available field teammate a command slot, restoring map view and economic control. Captured houses, stations and production change owner; personal inventories do not. A team wins after every team has established a city and only that team's cities remain.

Each chopped tree yields **1 Resource**; mining yields **1 Resource per 1.2 seconds**, with a shared cooldown across deposits. **B** builds a home and worker for **40 Resources + 2 Food**. Three homes form your city; six unlock its fixed, one-way station. Every daytime minute, player towns produce 10 Resources per resident and gray villages produce one Food per resident into separate finite stocks. Complete a directed railway loop and buy a train for **50 Resources**. It reserves **1 Gold per destination** at each home departure, withdraws **10 Resources or 1 Food** from each stocked supplier and pays that supplier’s owner, then loads **20 Resources or 2 Food** through a matching trade bonus. Cargo reaches your balance only when the train returns home. Empty stops refund their fare. Trains brake for one-second station stops and yield at shared track and crossings. Rival settlers follow the same construction and trade rules. See [ECONOMY.md](ECONOMY.md) for exact rules and reproducible checks. The earlier populated art island remains at `?layout=island`.

Rail services can revisit shared hubs to reach multiple destinations without redundant return tracks. Trains optimize the journey through their purchased destinations and reconsider it whenever they return home, adopting new shortcuts only when traffic can safely accept them. Clicking a rail highlights its full itinerary, numbers the actual station stops and previews the cargo; repeated clicks cycle alternative services. Junctions wait for downstream clearance, and bots expand fleets only when existing services are working and shared platforms have capacity.

Night settlements cast persistent warm illumination on terrain, streets, buildings and nearby units, even far from the camera. A shared light field supplies distant lighting in both strategy layers; eight pooled real lights add close-range shading. Camera movement does not rebuild the field, and distant towns add no dynamic lights or shadow passes.

The complete Earth globe is preserved at `?layout=earth`, with 96 selected cities and 250 trains on ten continental and island circuits. The annotated Git tag [`earth-art-v1`](https://github.com/TidalTunes/little-railway-world/tree/earth-art-v1) saves the complete source and data from before the island became the default. Real coastlines, rivers, lakes, and city coordinates come from Natural Earth. Greenland and Antarctica have permanent ice; broad climate regions and continuous mountain ranges suggest the actual geography. Tropical woodland, temperate forest, taiga, tundra, savanna, and dry country blend gradually across the continents. Deep blue water has quiet broad currents and turquoise coastal shelves; wet sand blends into the neighboring ground. A rounded water-only breaker fringe and subtle moving glints soften the shore without changing land placement masks. Terrain and route positions follow the sphere, and elevations point radially outward. Buildings and trains retain their dimensions in local tangent frames; rail gauge, carriage spacing and city clearances use physical surface units. Longitude wraps continuously. The [Earth source notes](data/earth-geography-sources.md) document the data and deliberate simplifications.

The fifty-city Europe map remains available at `?layout=europe`, from Iceland to western Russia and Scandinavia to northern Africa. Its cities follow the UN World Urbanization Prospects 2025 harmonized urban-centre ranking within that extent; see the [European city notes](data/europe-cities-sources.md). Both geographic presets use simplified railway corridors with generated bridges and mountain tunnels. City development reflects relative source population, and ownership colors are arbitrary.

The earlier sixteen-city showcase remains available at `?layout=showcase`, with nineteen railway links and development levels from 1 to 10. Villages grow into districts with apartments, civic buildings, plazas, and towers, arranged beside connected streets. Cities and trains use their owner's color family. A train keeps its ownership as it travels between cities.

The continental stress preset opens as a map with 256 cities, 287 links, and 2,048 moving trains. `?layout=stress&cities=512&trains=4096` doubles it. City counts are multiples of eight. Zoom in or press F to follow a train: local detailed scenery is generated by up to two workers, prefetched around the camera, and retained in a bounded GPU cache. Obsolete queued regions are cancelled when the camera moves away. The complete fleet keeps moving in every view. The camera moves continuously through a fixed map-to-detail zoom interval, independent of loading. Scenery prefetch begins earlier, and a complete coarse terrain surface remains beneath local scenery as newly prepared regions appear. A fast move into an uncached region can reveal detail progressively while navigation continues.

Trains follow continuous circuits through stations, with each carriage sampled along the track. Straight city approaches and tangent-connected circular bends keep movement smooth. The deterministic planner accepts authored players, city levels, connections, rivers, mountains, and biome sites. `?layout=classic` retains the earlier eight-city generator; `?seed=68&cities=12` generates a classic twelve-city layout. `?layout=crossroads` loads the seven-city crossing preset.

In overview, **T** plans a railway from your level-two station or its connected approach, without extending construction rights through another city's station. A connection costs **10 × ceil(city distance / 48) Resources** and stays within the combined 280-unit station catchments of your team in the expanded default island (140 in the saved maps). Distances and turn limits use physical surface units on the globe. Arrows show the permitted direction in the strategy views and fade out in third person. Click two cities, station ends or existing tracks, or drag directly between them; the initial curve uses only those endpoints, not the path of the gesture. Hover a destination for an immediate preview. Choosing the same cities again automatically offers a missing return connection. Drag interior dots or endpoint handles to reshape the curve; their count stays fixed while editing. Both station ends remain selectable. The editor infers travel direction from the chosen ports, so selecting an entry first can close the return leg of a loop. Conflicting ports stay red and editable until corrected. Exact station and track anchors survive edits. **R** reverses the proposed connection, **Enter** builds a checked route, and **Escape** cancels. Existing stations retain their position and direction. Invalid bends and obstacles are highlighted at the actual failing section, including station approaches; insufficient Resources are shown as a cost hint. Bridges, tunnels and clean scenery removal remain automatic. Select a track or station end to highlight a complete directed loop and buy a train; an outward track alone carries no trains.

Recruit infantry, tanks, artillery and helicopters with **1–4** or the illustrated unit bar on the right. Recruitment unlocks with city growth. Vehicles cost only Resources; infantry also need Food. No unit costs Gold:

| Unit | City level | Cost |
| --- | --- | --- |
| Infantry | 2 | 15 Resources + 2 Food |
| Helicopter | 3 | 125 Resources |
| Tank | 4 | 150 Resources |
| Artillery | 5 | 200 Resources |

Units appear at a random clear point between an eligible city's boundary and its outer spawn circle. Your units take half damage inside that spawn zone, indicated by shields. In overview, click or drag a box to select your units, hold **Shift** to add to the selection, and **right-click** ground to move or an enemy to attack. Units also fire automatically within range. Middle-button dragging controls the strategy camera; WASD still pans. Weapons damage military units; unit presence captures cities. Houses and other solid scenery intercept bullets and shield units from explosions. Ground units step across continuous track beds, wait for passing carriages, and can pass beneath elevated railway decks. Movement and projectile checks use shared simple collision volumes, independent of visible scenery detail.

Rivals earn their economy through physical chopping and mining, population production and paid trains, with the same starting wallets and costs as the player. They seek Food service, close reciprocal allied material loops, reuse valid railway branches, and alternate city growth with recruitment reserves. Allied armies share an offensive objective, react to threatened cities, and replace losses without a lifetime spending cap. Field bots possess existing allied units; a founder awarded a captured city replans around it and walks there. Local searches, railway worker requests and combat decisions run within bounded update budgets. These policies remain tunable; see [ECONOMY.md](ECONOMY.md#rival-settlers).

Infantry have **2 health**, helicopters **12**, artillery **12**, and tanks **28**. Infantry are fragile skirmishers; aircraft rely on mobility and altitude rather than heavy armor. Friendly health bars are green and enemy bars are red, including allied players. Damaged units show overhead health bars except the one you control, whose health remains in the HUD. Moving tanks fell trees and defeat enemy infantry beneath their hulls; allies, buildings and other vehicles still block movement. Crushed trees give no resources and use the normal regrowth system outside the test range.

Tanks turn and aim their turrets independently, with a close-range blind spot. Artillery fires from elevated barrels along high arcs; helicopters bank in flight and fire rapid rounds from fixed twin machineguns. Infantry move at 3.2 units/second and sprint at 5.28. Their firing range is 72 units; wider hip-fire spread rewards holding sights for precision. Defeated infantry bend and fall backward briefly, without a vehicle explosion. Infantry and helicopter bullets are thin, fast tracers with small muzzle flickers and no glowing halo; heavy shells and explosions retain their stronger ground illumination. Tanks have quick barrel reports, artillery has slower pressure launches, and their former firing sounds now play on shell impact. Vehicle destruction uses deeper, longer-resonating versions of those explosions. Confirmed infantry hits use a short hitmarker tick; infantry defeats stay silent. These original synthesized sounds follow distance and screen position with capped simultaneous voices; **M** or the speaker button mutes combat audio.

This is a settlement, railway and combat prototype. Multiplayer and a world-editor UI are still to come; the local rivals currently stand in for other players.

## Run and verify

Reuse one server and one game tab, run focused checks first, then close test tabs and stop any server started for testing. See [PERFORMANCE.md](PERFORMANCE.md#reproduce) for the resource-conscious verification workflow.

```sh
npm ci
npm run dev
node --test --test-concurrency=2 tests/*.test.js
npm run build
node scripts/simulate-bot-match.mjs --seconds=900
node scripts/simulate-bot-match.mjs --seconds=900 --no-combat
```

The match harness runs the actual island and normal opening wallets without a browser, renderer or server. It reports team growth, trade, recruitment and combat as JSON; `--no-combat` isolates economic decisions. Use it to diagnose bot stalls and compare strategies without keeping a rendered game open.

Tests cover asset footprints, dozens of generated layouts, exact track tangents and turning radii, shared city approaches, biome coverage and shoreline clearance, oblique bridges, excavated mountain geometry, portal backing, and train movement through shared tracks and crossings. Camera tests cover fixed zoom boundaries independent of loading, smooth zoom and keyboard motion across frame rates, train selection and follow, resets, occlusion, and rejection of drag and multi-touch gestures as taps. Pointer tests verify a stationary ground pivot across zoom boundaries, high latitudes, the date line, and train-follow gestures. Terrain tests cover broad ecological transitions, shared map/detail colors, coastal blending, and continuity at the date line and poles. The production site makes no external asset or service requests.

Combat checks cover exact and atomic recruitment costs, real-island spawn clearances, water and building avoidance, formation separation, shielding, splash damage, economic reserves, coordinated bot orders, and deterministic outcomes across frame rates. Founder regressions cover ore cooldowns, reserve recovery, dense forest openings and captured-city reassignment.

Ownership and map tests check player colors, stable train identity, all ten city glyph levels, and that decorative scenery cannot add detail to the far map.

## Publish

```sh
npm run deploy
```

The deploy script builds and publishes `dist/` to this repository's `gh-pages` branch, preserving its history. GitHub Pages serves that branch's root. Source stays on `main`.

## Inspect and author

Scroll or pinch to move through the three strategy views. **V** smoothly zooms into the fourth, third-person view, following the persistent character. Walk with **WASD**, hold **Shift** to run, and press **Space** to jump. **F** harvests a nearby tree or ore node in matches (**E** in the saved non-combat settlement). Left click swings the founder’s axe or fires the controlled military unit’s weapon; the saved non-combat settlement preset also accepts click/tap to chop. Click the scene to capture the mouse for relative look; **Tab** releases it for controls. Touch and pen retain drag look, and arrow keys can turn the camera. **B** selects a house only in third person: aim ahead by looking around, look down to bring the blueprint closer, and look up to place it farther away. Click or **Enter** builds; **Escape** cancels. **V** returns to overview; Escape first releases a captured mouse or cancels the current tool. The character uses the same terrain, streets, buildings and railway geometry; nearby grass, flowers and crop stalks add detail without changing the shared architecture. Grass forms a dense carpet with coherent wind and bends around the traveller. Buildings and water block movement; the camera retracts near walls. Entry reuses prewarmed local scenery, with bounded streaming as you explore.

Detailed strategy views hold a fixed 45° angle above the local ground. In the combat game, middle-button drag rotates the heading around the ground focus; ordinary drag remains available in the saved art presets. WASD moves that focus smoothly in screen-relative directions at a consistent physical speed. Zoom changes magnification without flattening the view. Dragging while following a train rotates around the train, while train bends leave the camera heading unchanged. Two-finger gestures rotate and pinch to zoom in detailed views. The fully zoomed-out map uses middle-button dragging to pan in combat mode; left dragging selects units. Click or tap a visible train to follow it; click empty ground, press Escape, or zoom out to leave follow mode. Home resets the fitted world view; double-click also resets it in the saved art presets.

The canvas receives keyboard focus on startup. Click it again if focus has moved elsewhere:

| Key | Action |
| --- | --- |
| + / − | Zoom between map, world, and close views. |
| V | Switch between your unit and command map; field-only players open deployment. |
| Q | Open or close the unit-selection map; click a marked unit to control it. |
| W / A / S / D | Pan the strategy focus; move relative to the camera in third person. Tanks use W/S forward/reverse and A/D steering. |
| Shift | Run as founder or infantry; descend as helicopter. |
| E | Activate the controlled unit’s special ability. |
| F | Harvest as founder in a match; follow the nearest visible train in strategy views. |
| Left click | Swing the founder’s axe or fire; select a body in unit-selection view; confirm while building. |
| B | Select or cancel house placement, only in third person. |
| T | Plan a railway in overview. |
| 1 / 2 / 3 / 4 | Switch infantry / tank / artillery / helicopter in the range; recruit in matches. |
| Left drag / Shift + click or drag | Select your army / add to the selection in overview. |
| Right click | Move selected units, or attack the clicked enemy. |
| Middle drag | Control the strategy camera while army selection is active. |
| Enter | Confirm a valid house or a selected railway whose checks have passed. |
| Tab | Release the captured mouse and move focus to controls. |
| Arrow keys | Look around in third person; orbit or pan in strategy views. Panning releases a followed train. |
| [ / ] | Follow the previous or next active train. |
| Escape | Cancel placement, release the captured mouse, leave walking, or stop following a train. |
| Home | Reset to the fitted world view; continental worlds open as a map. |
| Space | Jump as founder or infantry; climb as helicopter; pause or resume in strategy views. |
| R | Reverse the proposed directed railway; generate another seed in saved art presets. |

Controls use colored icons and keycaps, with names on hover or focus and short placement hints. Tab retains normal focus navigation after releasing the mouse. Reduced-motion preferences start motion paused and make camera transitions and construction reveals immediate. The playable calendar, economy and combat pause while the tab is hidden; returning does not replay unattended time.

[WORLD_FORMAT.md](WORLD_FORMAT.md) documents the JSON configuration, generated scene plan, and `window.railway` console API. [DESIGN.md](DESIGN.md) describes the art direction.

| Module | Responsibility |
| --- | --- |
| `src/tps-range-world.js` | Compact nighttime battle range with wooded hills, water, dunes and two continuously respawning armies. |
| `src/match-world.js` | Four-team island match, archived twelve-team Earth match, independent starting homes and normal opening resources. |
| `src/match-state.js` | Team allegiance, exclusive unit possession, permanent field roles and captured-city command slots. |
| `src/match-hud.js` / `src/match-hud.css` | Controlled health and ability cooldowns, unit-selection map prompts, founding draw, role choices and capture offers. |
| `src/military-abilities.js` | Direct-control bonuses, ability definitions and shared projectile trajectories. |
| `src/island-world.js` / `src/world-presets.js` | Compact flat island and launch selection; geographic presets load only when requested. |
| `src/earth-world.js` / `src/earth-ranges.js` | Complete Earth preset, 96 source cities, continental circuits, polar ice, and global mountain ranges. |
| `src/world-surface.js` / `src/surface-shell.js` | Geographic sphere mapping, local tangent frames, curved geometry, and closed ocean shell. |
| `src/map-tiles.js` / `src/map-terrain-geometry.js` | Bounded globe triangulation and transferable indexed terrain buffers. |
| `src/europe-world.js` / `src/europe-ranges.js` | Geographic Europe preset, source city coordinates, railway corridors, and continuous mountain ranges. |
| `src/hydrology.js` | Multiple river widths, lake masks, banks, and shared water geometry. |
| `src/mountain-ranges.js` | Polygonal ridge terrain, exact surface sampling, and matching regional slices. |
| `src/world-model.js` | Deterministic layout, shared city approaches, transitions, infrastructure, stations, scenery reservations, and validation. |
| `src/development.js` / `src/player-palette.js` | Player color normalization, city development rules, and shared owner palettes. |
| `src/alignments.js` | Exact straight and circular-arc tracks with continuous tangents and a minimum turning radius. |
| `src/settlement-railways.js` / `src/settlement-railway-preview.js` / `src/settlement-railway-planner.js` / `src/settlement-railway-art.js` | Mutable railway construction, immediate editable curves, authoritative worker checks and pooled preview artwork. |
| `src/military-simulation.js` / `src/military-navigation.js` | Fixed-step combat, atomic recruitment costs, spawn protection, spatial targeting, bounded terrain routing and rival armies. |
| `src/military-controller.js` / `src/military-input.js` / `src/military-hud.js` | Owner-wallet integration, RTS selection and orders, unit hotkeys and the illustrated purchase rail. |
| `src/military-batch.js` / `src/military-world-art.js` / `src/military-founder-art.js` / `src/military-effects.js` | Shared animated military and axe-founder batches, map silhouettes, health and shield overlays, and pooled projectiles. |
| `src/military-kinematics.js` / `src/military-audio.js` | Shared weapon geometry and motion limits; original synthesized, spatial combat sounds. |
| `src/loop-economy.js` / `src/directed-rail-network.js` | Finite owner and village stocks, conserved Gold payments, station transactions and directed physical routing. |
| `src/resource-work.js` / `src/resource-work-art.js` | Productive NPC trips, ore sources, tree regrowth and bounded worker artwork. |
| `src/biomes.js` | Broad seeded regions, authored sites, protected coastal bays, and complete-footprint lookup. |
| `src/terrain-colors.js` / `src/globe-land-colors.js` / `src/ocean-colors.js` | Shared land ecology, spherical ocean color, coastal shelves, and blended shores. |
| `src/landscape-field.js` / `src/nature-assets.js` | Continuous seeded landscape districts and bounded meadow, scrub, dune, rock and ice details. |
| `src/mountain-shape.js` | Shared irregular mountain mesh and exact surface-height lookup. |
| `src/geography.js` | Clipped biome terrain, excavated water, continuous bridge decks, mountain cuttings, and tunnel portals. |
| `src/assets.js` | Reusable low-poly assets with declared silhouette bounds. |
| `src/clock-design.js` / `src/clock-hands.js` | Shared clock-face construction and one bounded batch of synchronized moving hands. |
| `src/world.js` / `src/railway.js` | Scene composition, physical track layers, and instanced carriage rendering. |
| `src/world-worker.js` / `src/detail-compiler.js` | Worker planning, regional geometry and transferable packets; `world-worker-client.js` coordinates bounded parallel work and cancellation. |
| `src/world-renderer.js` | Camera coverage, prefetch, budgeted hydration, progressive regional reveal, and cache eviction. |
| `src/spatial-index.js` / `src/geometry-bvh.js` | Exact planning queries and accelerated detailed selection. |
| `src/map-world.js` | Simplified terrain and rail network, one owner-colored city glyph per settlement, and live train markers. |
| `src/view-controller.js` / `src/camera-modes.js` | Three camera views, zoom boundaries, train selection, follow behavior, and input. |
| `src/walking-player.js` / `src/walking-input.js` | Persistent stylized traveller with an axe, fixed-step walking and jumping, collisions, perspective camera, and isolated controls. |
| `src/sheep-art.js` | Shared sheep silhouette with four attached solid legs. |
| `src/walking-detail.js` / `src/walking-vegetation.js` / `src/walking-sky.js` | Bounded nearby vegetation, rooted GPU wind, and an atmospheric walking sky. |
| `src/walking-ground.js` | Cached exact mountain facets for grass-root grounding and gradual terrain-based vegetation cover. |
| `src/character-transition.js` / `src/character-marker.js` | Continuous perspective-to-orthographic camera dolly and a persistent map location marker. |
| `src/city-streets.js` | Joined path footprints with clean junctions and courtyards. |
| `src/view-compositor.js` | Transitions between complete map and miniature renders. |
| `src/network-traffic.js` | Continuous circuit selection, carriage sampling, following gaps, and conflict reservations. |
| `src/traffic.js` | Terminal-dwelling shuttles used when the network has no continuous circuit. |
| `src/ambience.js` / `src/palette.js` | Background movement and the OKLCH material palette. |

Scenery reserves complete roof and canopy footprints. Farms fit inside farmland, dense groves stay in forests, and cacti occupy desert. Shorelines exclude dry assets. Stations reserve their rotated platforms, and shared railway sections have one render owner so coincident rails are drawn once. Bridges span both banks across the full width of their curved decks.

Forests grow into coherent cores, smaller edge trees and glades. Plains keep sparse groves and clustered grazing; desert districts share dune bearings, rock outcrops and scrub, with cacti restricted to the Americas on Earth. Climate shapes the pine, birch, broadleaf and acacia mix. Polar ice gains sparse low ridges. Ground color and scenery use the same continuous seeded field across the globe, including its date line and poles. Nature details use bounded geometry and an existing shared material; the ground portions follow spherical curvature without visible base tiles. Ocean and shore colors vary with latitude and coastal exposure, with restrained animated surf.

City streets grow into connected winding lanes and irregular branches on dry ground beside the railway. Level-based footprints provide room for dense residential frontages and compact rear infill. Reusable lot candidates fill gaps without repeating geographic checks for every attempted building; houses receive priority before larger civic features. Buildings reserve their complete geometry and street clearances. Farmland joins broad, irregular fields along narrow lanes, with related crops and shared bearings across each neighborhood. Soft crop bands, whole-field orchards, occasional hedges, and farm buildings at the field edges give the countryside variety. Neighboring farms compare their actual polygon boundaries; conservative clearances still protect tracks, water, towns, and other scenery. Development sets a building budget and available asset types; constrained plots are skipped. Ownership and development are authoring data, with no economy or progression controls.

Mountain foothills match the surrounding ground, with grassy shoulders and sparse pine groups below exposed high cliffs. Snow follows upward-facing high terrain. Biome colors blend through a shared world-space field; exact biome masks still protect asset placement. Rail corridors are subtracted from the geometry. A tunnel portal appears only where the complete arch has rock behind it; shallow crossings without a backed tunnel become full-height open cuttings. Crowded decorative assets are skipped.

The traffic controller selects continuous circuits where the connection graph permits them. Selected circuits can leave branches unused; if the whole network has no circuit, it runs shuttles instead. Whole-train reservations and carriage clearance checks control shared tracks and crossings.

Scenery colors are baked into a few shading batches per local region. Trains share instanced carriage geometry and only nearby trains allocate 3D instances. The map batches city symbols, simplifies track tessellation, and uses one readable marker per train at continental scale. Hidden views skip their updates. Spatial indexes accelerate route planning, traffic conflict checks, and selection; the original exact curve and collision rules remain in use. Device pixel ratio is capped, shadows follow the local camera, and the camera fits portrait and landscape viewports. See [PERFORMANCE.md](PERFORMANCE.md) for reproducible measurements and limits.
