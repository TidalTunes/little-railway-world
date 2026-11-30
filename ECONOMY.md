# Directed loops and working towns

The default four-team island match uses the deliberately small `economy: 'loops'` ruleset. The earlier industry-and-depot prototype remains available in its isolated regression fixtures, but is no longer the launch game. There are no grain requirements, tools, warehouses, industry switches, market prices, deposits, or automatic free trains in this mode.

## Founding and resources

The default match starts during daytime with one home and **200 Resources, 12 Food and 50 Gold** per player. Four teams each have four players; wallets remain individual. The archived Earth match at `?layout=match-earth` retains twelve teams of twelve under the same economic rules. Allied founders can combine their first houses, and the third house assigns one eligible contributor as city owner through an equal founding draw. Field-only players cannot found cities or buy military units. Capturing a city transfers its buildings, stations and production, while existing personal balances stay with their owners. An axe strike fells a tree for **one Resource**. Mining a persistent ore deposit also awards one Resource, with **1.2 seconds of work between rewards**. Its cooldown belongs to the player, so clicking faster or changing deposits cannot skip the interval. A home costs **forty resources and two food**, may join an allied settlement or found a separate city if the player has no assigned city, and keeps the ordinary footprint, terrain, reach and connecting-path checks. Each owner has one city. Three homes establish level 1; six, nine, twelve and fifteen homes reach levels 2–5. New homes add residents. Level 5 caps the displayed city level, not its population or production.

Construction and recruitment use larger Resource amounts than manual harvesting, while automatic production and train loads scale with settlement investment. Manual harvesting stays at one per action. A six-resident city produces 60 Resources per daytime minute, versus at most 50 from uninterrupted mining, before any train income. Food and Gold retain their smaller scale. This makes settlement growth and rail investment more effective than repeated hand gathering.

An owner's Resources, Food and Gold are global totals shown at the top of the screen. Gold circulates between buyers and suppliers; there is no ongoing train upkeep. Wood and metal share one **Resources** balance; neither has a separate inventory. Goods are not held at a particular house or station.

| Settlement | Product |
| --- | --- |
| Player or rival, in any biome | Resources |
| Gray farming village | Food |

Only gray villages produce food. Each team starts near a gray village with six homes and a station. The 1,008 × 792 island keeps the same sixteen founders and four villages, with twice the previous horizontal spacing and unchanged asset sizes. It includes woodlands, plains, farmland, desert, mountains, lakes and rivers, with the same player resource production rules in every region. Allied station catchments combine for railway range; construction rights still follow the builder’s own station and its direct approaches.

Production pays in synchronized **one-minute daytime ticks**, **10 Resources per current player-city resident, or one Food per gray-village resident**. The first day pays at 60, 120, 180, 240 and 300 seconds. Night lasts from 300 to 600 seconds; the next payout is at 660. There are exactly five production payouts per day, including sunset. A homestead qualifies before it becomes a city, and homes beyond fifteen keep increasing its payout. The population at each boundary determines that entire payout: there is no partial-minute accumulation. Gray villages use the same schedule to produce food. Each village has its own finite stock, starting empty until its first harvest; its available Food appears above the city tag. Player and rival city tags show their available Resources in the same enlarged stock line. Villages cannot borrow another village’s stock.

The combat test initializes the calendar and economy at second 300 together; it does not pay the five daytime production ticks that preceded the opening night. Its first production is at second 660.

The calendar is authoritative. Explicit strategy pause and a hidden browser tab freeze the default game calendar, trains and economy together; returning to the game does not replay unattended time. Sparse active updates process every crossed boundary once; rendering and frame rate cannot move a payout. The HUD countdown spans the night to the next actual production boundary and shows five remaining ticks at dawn. Its progress indicator pauses at night.

NPCs visually walk from their real houses to trees, ore faces or fields, work, and return home. Their trips are cosmetic: distance, blocked paths, visibility and sleep do not change the payout or award a second copy. Day and night each last five minutes.

Desert towns receive small ore outcrops placed clear of buildings and paths. Trees cut by players become eligible to regrow after 95 simulation seconds. Regrowth waits if a building, permanent railway clearing, path, or nearby worker would obstruct it. The restored tree has its original position and identity.

## Stations and directed railways

A city receives a free station at level 2, at six homes. Its side and forward orientation are seeded during placement and then remain fixed. Players do not move a new station around while drawing their first connection.

Every track has a direction, shown by arrows in strategy views. These overlays fade out before the third-person camera reaches ground level. A station has an entrance and an exit. Outward connections leave its exit; incoming connections reach its entrance. Branches join the exact forward tangent of existing track. Crossing tracks do not become connected merely because they intersect on the map. Trains cannot reverse at a station or make a U-turn at a switch.

A player may build a track that connects directly to their station, or to a connected approach before that approach reaches another city. Reaching a foreign city does not grant construction access beyond its station. The expanded default island uses 280-unit station catchments; saved maps retain 140. Allied catchments combine, while endpoint dragging and curve length do not expand those limits.

A connection costs **ten resources per started 48 world units of straight-line city distance**: `10 * ceil(distance / 48)`. Reshaping the spline does not change that price. In overview, **T** selects the railway tool. Click two cities, station ends or tracks, or drag between them. Dragging uses only the endpoints to propose a direct curve; it never traces the gesture. Hover a connection for an immediate preview, choose it, and drag the fixed set of handles to reshape the line. Both station ends are selectable in either order; the editor infers travel direction from their entry/exit roles. A temporarily incorrect direction stays red and editable, with a reason explaining why it cannot be built. **R** reverses the proposed connection direction while preserving explicit anchors. Choosing an already-linked city pair automatically proposes its missing return direction. Distinct corridors may share a city pair; overlapping duplicate rails are rejected. **Enter** confirms a checked route. Invalid direction, protected occupancy and sharp bends prevent placement. Curve warnings follow the actual tight or obstructed section, including endpoint approaches; insufficient resources are an affordability message rather than red geometry. Bridges, mountain passages and scenery removal continue to use the existing construction rules.

A single outward link does not run a train. There must be a complete, physically continuous directed circle back to the owner's station. The graph follows actual rail pieces, station spines and tangent joins. A return link is a distinct paid track, not permission to use the outward rail backwards.

## Buying trains and completing circuits

Click an actual railway or either station end in overview to select a complete circuit through your city. The full circuit receives a clean outline, and its inspector shows the stops, resource manifest and train cost. If several eligible circuits share the clicked section, click it again or use the inspector's arrows to cycle between them. No circuit is chosen automatically, and clicking a city only inspects that city. A train costs a flat **50 Resources**, regardless of its number of cars. Each additional distinct destination gets one trailing cargo car. The owner chooses a complete loop from the network, without assigning individual station-to-station freight instructions.

A service may revisit a shared hub or pass through home while reaching another branch. Each distinct destination gets one pickup and one fare per trip; passing it again is transit. The planner retains shortest destination routes and offers a combined tour of up to twelve cities, without the old simple-cycle restriction or 24-route cutoff. Crossing rails only connect at explicit, directionally aligned junctions. Selecting a rail prefers the multi-stop service and shows numbered stops, names, maximum cargo and the return home. Clicking a rail with no return path explains the missing connection. Existing parallel corridors remain selectable, even when a shorter route serves the same cities.

At every departure from home, the train reserves **one Gold per non-home destination**. On reaching a destination, it takes **10 actual Resources or one Food** from that owner’s wallet (or that gray village’s food stock), adds a matching trade bonus, and loads **20 Resources or two Food** into its assigned carriage. The supplier’s owner receives the one reserved Gold. If the destination cannot supply the complete batch, the fare is refunded and the carriage remains empty. The doubled cargo is intentional; supplier stock falls by ten Resources or one Food. Empty stops create neither cargo nor bonus. The engine does not collect goods from its own home station. Cargo becomes available in the train owner’s wallet only when the train returns home.

Trains accelerate to **five world units per second**, brake to a stop, and wait **one second at each service destination**, including home. Buying a train fixes its destination set. The planner chooses the shortest legal directed journey through all of them, optimizing visit order exactly through twelve destinations and using a bounded search for larger services. Other platforms along that journey are transit stops without a pickup or fare. Each destination keeps its assigned wagon even if the station order changes; the pickup happens when that wagon reaches the platform.

New connections do not move trains already underway. After unloading and waiting at home, a train replans its next trip on the latest railway network while preserving its purchased destinations. Its rear carriages follow the old incoming track until they clear home, so neither rendering nor traffic reservations teleport during the switch. If adopting the new route would conflict with a train already occupying the departure junction, it waits up to four extra seconds at home, then keeps its existing circuit for one more lap and retries. This prevents route changes from blocking opposing arrivals. If the complete service is temporarily disconnected, the train waits at home without reserving another fare. Cargo remains in its assigned wagon until home delivery.

A purchased train appears at its home station when its whole consist fits safely. Otherwise it waits in a depot queue without overlapping an existing train or charging a departure fare. Physical reservations govern following, crossings and station approaches; the final carriage must clear before another train enters. Junction admission also checks that the whole consist has room downstream, and waiting trains receive fair turns. Depot queues preserve outgoing headway. A circuit with a short repeated section that would overlap its own tail is rejected before payment. A train without enough Gold at departure **explodes and is removed**. Returning cargo is delivered first, followed by the one-second home stop. Its reservations are released immediately, so visiting trains can still reach the city. The brief smoke-and-debris effect causes no damage to other assets.

Resource rates are **estimates per minute**, not early credits. They combine daytime population production, imported cargo, exported stock and Gold payments. Estimates account for acceleration, station stops, available supplier stock and available fares; actual transactions happen only at stations. At night population production becomes zero, while trains can continue trading finite stocks. There are no upkeep deductions or debt.

Overview feedback uses small resource and coin symbols at the actual pickup, delivery and payment locations. Settlement popups show daytime production. Workers’ gathering visuals remain cosmetic. None of these effects changes a wallet or awards a second copy.

## Military recruitment and combat

Military purchases consume the same owner-wide Resources used by construction. Only infantry also cost Food; vehicles never require it. There is no Gold charge, upkeep, loot or refund for destroyed units.

| Unit / key | City level | Cost | Health | Attack per hit | Attack interval | Range | Blast radius |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Infantry / 1 | 2 | 15 Resources + 2 Food | 2 | 0.5 | 0.15 s | 72 | None |
| Tank / 2 | 4 | 150 Resources | 28 | 5 | 1.8 s | 110 | 1.6 |
| Artillery / 3 | 5 | 200 Resources | 12 | 8 | 3.5 s | 80 | 3.8 |
| Helicopter / 4 | 3 | 125 Resources | 12 | 0.35 | 0.075 s | 75 | None |

These are autonomous unit values from `src/military-simulation.js`. Direct human control grants three times maximum health and 1.5 times movement speed; releasing control preserves the current health percentage. Blast damage falls with distance and never hurts friendly units. Tanks have a 4.5-unit minimum range and limited gun depression; artillery has a ten-unit minimum range. Aiming and chassis turn limits can delay firing beyond the attack interval. Ground-target accuracy is 76%, 97%, 82% and 90% respectively; against helicopters it is 20%, 72%, 8% and 90%. Projectiles collide along their actual flight with units, houses, terrain and railway bodies. Buildings and trains stop shots without taking damage; cover also blocks blast damage. Moving out of a blast can avoid damage. Helicopters start five units above terrain, can cross water, and under direct control can land or climb to twenty units.

Recruitment checks the city unlock, affordability and a clear random spawn before spending. A failed purchase leaves both balances intact. The spawn band extends seven units beyond an eligible city's footprint. Friendly military units inside their own outer spawn boundary take half damage, including units inside the inner city circle. Weapons target military units, including player-controlled bodies; they do not damage buildings, railways or civilian workers. Holding an enemy city uncontested for 20 seconds captures its buildings and production. Competing armies pause capture progress; noncombat founders cannot advance or block it. Infantry and vehicle crews can capture, so helicopters provide access across oceans. Allied owners never damage or capture one another.

In overview, left click or drag selects owned units, Shift adds to the selection, and right click gives a move or attack order. Automatic target acquisition works without an explicit attack order. Middle-button camera dragging and WASD panning remain available. Purchases also work through the illustrated right-hand unit bar.

Rival recruitment uses the economic planner's current construction and railway reserves, with no lifetime spending cap. Bots alternate housing expansion and mustering, buy infantry screens before saving for unlocked vehicles, and prioritize emergency infantry when a threatened city has too few defenders. Allies choose a shared offensive city and redirect toward threatened friendly cities. Attack-move troops stop for reachable enemies with a clear firing lane, then continue toward the objective. Field-only bots possess available allied units instead of recruiting; gray villages do not recruit armies.

## Rival settlers

Rivals use ordinary physical movement, tree chopping, ore mining, house placement, track costs and train purchases. They receive the same opening wallet and production rules as the human, with no extra resource grants. Founders gather toward an explicit reserve and resume when construction, trains or recruitment spend it. Mining uses the same persistent deposits, reach and cooldown as the player. A founder steps off its own cleared blueprint before building, and unrelated town changes do not restart its local site search.

The opening goal is six homes and a station. Bots reserve enough to close both directions and purchase a train, seek finite Food from gray villages, and build reciprocal material circuits with teammates so Gold can circulate between allied owners. They finish useful partial connections and reuse directed approaches through valid branch attachments. A complete physical itinerary satisfies a destination: bots do not add a reverse link for every city pair in a valid multi-city circuit. Equivalent services use the shortest route. Extra trains require successful completed trips, continued demand, supplier production and room at shared stations. Queued or blocked traffic temporarily pauses fleet expansion. This replaces arbitrary fleet caps; supplier stock, departure fares and ordinary railway checks still apply.

After Food service begins, cities grow through three-house milestones toward level five, pausing between expansions to recruit. The founder gathers for the current investment while the military planner respects its reserve. A captured-city award restores economic planning around the newly assigned city; the founder clears stale tasks and walks there from its existing position.

Planning stays bounded. Local navigation yields between small searches, and large matches schedule at most eight founder updates per frame. Browser railway validation uses one pending worker request while other bots can continue economic decisions. Combat strategy visits at most eight owners every half-second, shares a cached plan per team, and caches firing-lane checks. Desert rivals have the same passive production as forest rivals; small authored groves and persistent ore provide physical gathering opportunities without artificial wallet grants.

## Reproducible checks

Run:

```sh
node scripts/simulate-bot-match.mjs --seconds=900
node scripts/simulate-bot-match.mjs --seconds=900 --no-combat
node scripts/simulate-economy.mjs
node scripts/simulate-economy.mjs --json
node scripts/simulate-economy.mjs --long
```

The match harness runs the real default geography, starting wallets, founder movement, mining, construction, directed trains and combat without a renderer or server. It writes JSON results with team development, deliveries, purchases, combat and bot states; progress goes to stderr. `--no-combat` isolates economic growth and trade; `--seed=another-match` checks another deterministic starting layout. Use these runs to investigate stalls and compare changes; they do not establish balance or equal outcomes across starting positions.

Before expanding the default island, a 15-minute headless match with lower recruitment prices, route optimization and shared rail collisions completed 309 trips, delivering 2,620 Resources and 404 Food over 33 rail connections. All 27 surviving trains completed at least one lap; none finished queued or waiting for a route. Bots recruited 78 infantry, 27 helicopters and three tanks, with twelve city captures. Automatic production yielded 10,640 Resources versus 1,372 from manual harvesting. Three surviving founders still lacked Food service. This single-seed check verifies integration and throughput, not equal outcomes across starting positions.

The benchmark compares a food loop, a resource loop, and a mixed three-city loop at near and distant spacing. It runs the real railway planner, directed graph, purchased train simulation and population production without opening a renderer. Towns start already formed with six homes, 200 Resources, 12 Food and 50 Gold; it does not model the time or resources spent constructing those opening homes. A mixed circuit includes a rival-funded connection to the farm. Only the two tracks funded by the human account appear in its railway expenditure. Cosmetic NPC movement is deliberately absent, demonstrating that pathfinding does not affect earnings.

The benchmarks distinguish an empty completed lap from a delivery. An early train can reach a farm before its first harvest; its fare is refunded and it returns empty. Over fifteen minutes, dedicated food and materials routes specialize in those imports, while longer mixed loops bring both. Distance lowers throughput and increases track investment without changing the flat train price.

Each result reconciles all owner wallets, village stocks, onboard cargo, reserved fares, purchases and production. Gold is conserved across wallets and escrow. The economy-only benchmark accounts for population production, the explicit matching trade bonus per successful pickup (10 Resources or one Food), and construction purchases. Live combat adds military recruitment as another Resource and Food sink; it creates no income. Supplier withdrawals and minted bonuses are reported separately; loaded cargo equals their sum. Tests also cover an exhausted buyer’s Gold reserve, which destroys the unfunded train after delivering its cargo and clears the track for incoming trade.

Military simulation tests independently check purchases and refunds, safe spawns on the actual island, navigation, formation separation, damage and shielding, timing, and bot spending.

Focused tests check minute boundaries, sunset and dawn, frame-independent movement, uncapped population, construction costs, finite pickups, empty refunds, station-car alignment, one-second stops, full-consist spawn queues, shallow crossings, and actual payments. Real-island rival tests verify physical growth, paid directed circuits and transport. The earlier depot economy remains isolated in legacy fixtures and `scripts/simulate-legacy-economy.mjs`.

Follow `AGENTS.md` when testing: keep at most one rendered instance, close it afterward, stop task-owned servers, and run the full suite with limited concurrency.
