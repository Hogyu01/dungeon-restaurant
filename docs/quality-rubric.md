# Quality rubric: Travellers Rest x Slay the Spire

Target: the cozy tavern feel and pixel density of Travellers Rest, plus the run
structure, choices and readability of Slay the Spire, at the quality those games
ship at. Every round compares the same scenes side by side (our store showcase
captures vs. the reference games' public Steam screenshots), scores each pillar,
fixes the lowest ones and captures again.

Reference images are viewed for comparison only. They are never copied into the
game, the repo or the store page.

## How a round works

1. `CAPTURE_LOCALES=ko node tools/capture-store-screens.mjs` (title, service,
   hearth, guild board, incident, treasure, result).
2. Open the reference store pages and look at the matching scenes.
3. Score each pillar 1 to 5 with the anchors below and write the gaps.
4. Fix the three lowest (ties go to the one players see first).
5. `npm run validate`, `npm run desktop:smoke -- --qa`, recapture, rescore.

Score anchors: 1 broken or missing, 2 present but clearly below the reference,
3 decent indie quality, 4 close to the reference, 5 matches it.

## Pillars

| # | Pillar | Source | What 5 looks like |
|---|---|---|---|
| 1 | World density | TR | Every screen area has purposeful props, no large empty floor, no copy-paste rows |
| 2 | Character scale and animation | TR | Characters read at a glance (about 6 to 7 percent of screen height), walk and work cycles, distinct guest silhouettes |
| 3 | Palette and lighting | TR | One palette, warm light pools, clear foreground vs. floor contrast |
| 4 | Visible tavern growth | TR | Upgrades and decor change what the room looks like |
| 5 | Gather and craft chain | TR | Buying, contracts and cooking feel connected and tactile |
| 6 | Guest life and reactions | TR | A full room, varied reactions, guests that feel like regulars |
| 7 | Run structure and map | StS | A visible route you plan ahead, with risk vs. safety choices |
| 8 | Choices and synergy | StS | Picks that change how you play, with combos you chase |
| 9 | Information readability | StS | Numbers, icons and keywords readable in one glance, no text walls |
| 10 | Reward presentation | StS | Rewards have art, rarity colour and a moment of anticipation |
| 11 | Balance and curve | StS | Early days teach, later days test, several viable strategies |
| 12 | UI layout and framing | both | Panels use the screen well, nothing tiny on 1080p, fully localised |
| 13 | Juice and feedback | both | Every action answers with motion and sound |
| 14 | Sound and music | both | Mood per phase, clean mix (feel is reviewed by the project owner) |
| 15 | Content volume | StS | Enough relics, events and ingredients that runs differ |
| 16 | Onboarding and flow | both | First day teaches without a manual, no dead time |

## Round 1 (2026-12-11, build feat/quality-r1)

| # | Score | Gap seen in the captures |
|---|---|---|
| 1 | 2 | Hall is mostly bare floor; two identical rugs with three tables each; kitchen corner sparse |
| 2 | 2 | Characters are tiny at 1080p; one guest on screen; title scene sprites look smeared |
| 3 | 3 | Warm and cohesive, but a flat vignette instead of light pools |
| 4 | 2 | Facility upgrades are text rows with a disabled Buy button; the room never changes |
| 5 | 3 | Market, contracts and hearth exist and connect |
| 6 | 2 | Few guests at once, reactions are small bubbles only |
| 7 | 2 | No route map; only a one-off daily crossroads popup |
| 8 | 3 | Relics, card families and set bonuses exist |
| 9 | 2 | Pixel font draws G like 6 (debt 2800G reads 28006); contract offers are three-line text walls; numbers and units run together |
| 10 | 2 | Relic picks are plain parchment cards with no icon, no rarity colour; modals are small on 1080p |
| 11 | 3 | Simulation curve is sane after the roguelite pass; L0 is too easy for steady players |
| 12 | 3 | Good frames, but "Credits" and "DAY OPERATIONS" stay English in Korean; lower half of the side panel is empty |
| 13 | 3 | Bubble pop, coins, hearth glow, ticket pins |
| 14 | 3 | Generated music and SFX, waiting on the owner's listening pass |
| 15 | 2 | 10 relics and about 10 ingredients |
| 16 | 3 | Objective panel and onboarding modal work |

Average 2.44. Lowest group chosen for this round:

1. World density, character scale and guest life (1, 2, 6)
2. Readability and reward presentation (9, 10, 12)
3. Run structure: a visible route map (7)

### Round 1 result (2026-12-12, feat/quality-r1 at 9229307)

| # | Before | After | Change |
|---|---|---|---|
| 1 | 2 | 3.5 | Varied rugs and table setups, hearth with cat, bar, wall decor; right strip still dark |
| 2 | 2 | 3.5 | Sprite squash bug fixed, zoom 2 at 1080p (chef about 7 percent of height), follow camera |
| 3 | 3 | 3.5 | Warm light pools with flicker instead of a flat vignette |
| 4 | 2 | 2 | Unchanged |
| 6 | 2 | 3 | Idle breathing, chewing, emotes; day 1 still shows about one guest at a time |
| 7 | 2 | 4 | Seeded 14-day branching route with risk and reward per node; incidents live on rumour nodes |
| 8 | 3 | 3.5 | Elite nodes add relic picks |
| 9 | 2 | 3.5 | Gold drawn with a coin icon; contracts as chips with ingredient icons |
| 10 | 2 | 3.5 | Relic icons, rarity frames, family tags, effect chips; HUD relic bar |
| 12 | 3 | 3.5 | Credits and side panel kicker localised; modals sized for 1080p |

Others unchanged. Average 2.44 to 3.16.

Round 2 picks: visible tavern growth (4), content volume (15), guest life and a fuller room (6, with the early guest curve in 11).

### Round 2 result (2026-12-12, feat/quality-r1 at b21dbbf)

| # | Before | After | Change |
|---|---|---|---|
| 6 | 3 | 3.5 | Guest kinds (hurried, regular, critic, party) with badges and chatter; regulars remembered in a guest book; up to 16 guests with a door queue |
| 8 | 3.5 | 4 | Conditional card and relic effects (salty dishes, first plate of a recipe, debt and arrears) give real synergies |
| 15 | 2 | 3.5 | Cards 5 to 12, relics 10 to 31, incidents 10 to 20, each with its own icon |
| 11 | 3 | 3 | Casual L0 75 percent, L5 expert 75 percent, but steady players still win every run from L0 to L3 |
| 4 | 2 | 2 (4 on its branch) | feat/r2-growth makes upgrades visible in the room (decor, comfort, upgrade reveal), held until its new art passes the visual review gate |

Merge note: guest kinds plus conditional effects made the bold route better than the safe one for new players (L0 -39). The rest day no longer removes guests (patience +5s, +2 reputation), which brings safe back to +24 (L0) and +32 (L3).

Average 3.16 to 3.31 now, 3.44 once feat/r2-growth is merged.

Round 3 candidates: the steady-player middle curve (11), juice on serving and payout (13), the remaining onboarding gaps (16), and kitchen craft depth (5).

### Round 3 result (2026-12-12, feat/quality-r1 after merging r3-curve, r3-onboard, r3-juice)

| # | Before | After | Change |
|---|---|---|---|
| 11 | 3 | 3.5 | Sim now follows the game's debt and price rules; each challenge level adds a rule; steady 24-seed curve 100/83/67/50/42/25. Gaps: casual can't clear L1, steady L0 still 100 percent |
| 13 | 3 | 4 | Plate drop, coin number, tip burst, perfect flash, coins and star fly into the HUD and the counters roll; result screens tally row by row |
| 16 | 3 | 4 | Day-1 pointers on the board, hearth and guest with one-line hints; one-time tips for the map, cards, relics and incidents; skip and restore |

Base change: starting debt 3000G to 2800G so L0 stays friendly once the sim stopped paying debt with day-14 money.

Average 3.31 to 3.47, 3.59 once feat/r2-growth is merged.

Known gaps for round 4: serve popups (+price, tip, perfect line) overlap the guest's speech and order bubbles; coins cross the debt label; casual L1 at 0 percent; the dark right strip of the hall.

### Round 4 result (2026-12-12, feat/quality-r1 after merging r4-curve and r4-readable)

| # | Before | After | Change |
|---|---|---|---|
| 9 | 3.5 | 4 | Sale popups stack above the guest with outlines and a stagger; chatter hides while they play; coins fly under the HUD row |
| 1 | 3.5 | 3.5 | Right and bottom walls now have a stone top and a warm light, so the dark strip reads as a wall; open floor between tables is still sparse (r2-growth decor will help) |
| 11 | 3.5 | 3.5 | Old L1 debt split into L1 +400G and L2 +1300G: casual L1 0 to 29 percent, but steady now first loses at L2 (100 to 71). No single rule found that separates casual and steady by the 3 to 4 times the targets need |

Average 3.47 to 3.50, 3.63 once feat/r2-growth is merged.

Open: the order-failure VFX sheet (assets/generated/vfx/order-failure.png) has blurred first and last frames that show as a grey blob. Fixing it means a new image, which goes through the same asset review gate as r2-growth.

### Round 5 result (2026-12-12, feat/quality-r1 after merging r5-craft and r5-ui)

| # | Before | After | Change |
|---|---|---|---|
| 5 | 3 | 4 | Ingredients drop into a drawn pot, a timing track marks the good, perfect and burnt windows, result cards for each outcome; the world hearth steams and shows a timing bar; storage shows stock and a low-stock badge; bought and delivered ingredients fly into storage |
| 10 | 3.5 | 4 | Pick cards deal in with rarity glow, show live family set progress and owned cards, and the chosen one flies into the HUD relic bar |
| 12 | 3.5 | 4 | The empty lower side panel now holds today's ledger (revenue vs break-even, plates, reputation, missed guests); both languages fit at 1080p |

Average 3.50 to 3.63, 3.75 once feat/r2-growth is merged.

Left for later: the panel backdrop dims the world hearth in the hearth shot; the English treasure chip "Salty ingredients" wraps to two lines.

### Round 6 result (2026-12-12, feat/quality-r1 after merging r2-growth, r6-light and r6-life)

| # | Before | After | Change |
|---|---|---|---|
| 4 | 2 | 4 | Tavern growth merged: four decorations (flower boxes, gold rug, standing lanterns, hearth armchairs) and the facilities show in the hall, with a sparkle when the board closes; comfort adds guest patience. The project owner reviewed the nine images and approved them on 2026-12-12 |
| 3 | 3.5 | 4 | Time of day: morning to night light, window shafts and dust motes, hearth embers and warm light on nearby characters, contact shadows under furniture |
| 2 | 3.5 | 4 | Walk cycle with bob, dust and lean; the chef stirs at the hearth and reaches at storage; guests settle, look around, wave, fidget as patience drops, hop for a favourite dish and stomp out when angry |
| 6 | 3.5 | 4 | Guests at one table lean in and take turns talking; happy guests leave coins on the table |

Character shadows came from both branches; only the motion one is kept (it follows the hop), the room layer still adds light.
Also fixed: the menu section title mixed English into Korean ("Recipe").

Average 3.63 to 3.84.

Left for later: order-failure VFX frames, the panel backdrop over the world hearth, the English treasure chip wrap, casual L2 at 0 percent.

### Round 7 result (2026-12-12, feat/quality-r1 after merging r7-density, r7-polish and r7-curve)

| # | Before | After | Change |
|---|---|---|---|
| 1 | 3.5 | 4 | Middle band gets a faded serving runner; prop groups by the kitchen, bar, door, corners and walls; tables differ in rug shape, seats and items; plank joints, knots and worn lanes drawn on the floor. Paths to every seat still valid |
| 9 | 4 | 4.5 | Failed orders show a red X with smoke and broken-plate shards instead of the blurred grey frames; relic chips fit on one line in both languages |
| 11 | 3.5 | 4 | Neighbourly goodwill catch-up on calm map days after walkouts; challenge rules now hit plate counts and cook quality. 24-seed ladder 75/100/100, 21/79/100, 4/67/92, 4/50/88, 0/42/75, 0/21/71 |
| 12 | 4 | 4 | Station panels no longer black out the room; the hearth still sits under the panel corner |

Base starting debt is now 3200G. The runner was toned down after review (narrower, darker) so it sits behind the table rugs.

Average 3.84 to 3.97.

Left for later: casual L2 at 4 percent and expert L3 at 88 percent (one seed short of target); station panel placement; store captures land near the end of the day on slow renderers, so guests may be leaving in the service shot.

### Round 8 result (2026-12-12, feat/quality-r1 after merging r8-panels and r8-content)

| # | Before | After | Change |
|---|---|---|---|
| 12 | 4 | 4.5 | Hearth, pantry and pass panels are placed beside the station so the station, its cook bar and the cook stay visible (ko/en, 1920x1080 and 1366x768); guild board unchanged |
| 15 | 3.5 | 4 | 7 cards, 8 relics (family crests, goodwill, guild levy, busy route, two costly legendaries), 10 incidents (30 total, 6 with lasting effects), and a seeded per-run common pool so runs offer different cards |

Average 3.97 to 4.03.

Left for later: new entries reuse old icons (dragon sighting, trophy wall, crests first); at 1366x768 the station panel covers the order list and the ledger row overlaps its own text; the lasting-effect chip "판 내내 제값 한도 +1" wraps; L0 casual and L2 steady one game above target.

### Round 9 result (2026-12-13, feat/quality-r1 after merging r9-run, r9-flow and r9-guests)

| # | Before | After | Change |
|---|---|---|---|
| 6 | 4 | 4.5 | Seated guests keep habits by kind (critic's notebook, party toast, pocket watch, regular's mug, plain guests glance at the fire or new decor); regulars greet the cook by name; the cat visits relaxed guests. Service shots now show a full room (showcase only) |
| 7 | 4 | 4.5 | Hovering a stop highlights the road to it, says how many days ahead it is and which stop to take today, and shows the most of each stop type left |
| 8 | 4 | 4.5 | Combos are named on pick cards, in the HUD and relic tooltips, and in an end-of-run deck panel; pairs on map-day triggers need a shared stop type, so no false combos |
| 12 | 4.5 | 4.5 | 1366x768: station panels stay inside the room and no longer cover the order list; the ledger stacks its rows; lasting-effect chips fit on one line under a "판 내내" label |
| 16 | 4 | 4.5 | Fast-forward through quiet gaps (4x, back to 1x when a guest walks in) and a "문 닫고 정산" button once the day is sold out or every guest has been; the day loop checks the real service state before closing |

Character scale (2) was measured at 7.2 percent (cook) and 6.6 percent (guests) of 1080p height and is now checked by a validator; no change in score.

Average 4.03 to 4.16.

Left for later: habit props are small at full-screen size and the cat-petting hand reads as a blob; the route plan can only be previewed by hovering, not pinned; combos come from themes, not simulation; at 1366x768 the HUD run section sits below the fold; the fast-forward state is subtle on slow renderers; the web preview keeps no saves between visits.

### Round 10 result (2026-12-13, feat/quality-r1 after merging r10-juice, r10-reward and r10-curve)

| # | Before | After | Change |
|---|---|---|---|
| 10 | 4 | 4.5 | Treasure chest drops, shakes and opens before the cards deal in one by one; picks are locked until every card lands; rarity rings and rays; a "획득!" moment before the icon flies to the HUD; elite rewards have their own "연회 전리품" look; end-of-run unlocks show as icon tiles |
| 11 | 4 | 4.5 | Every profile and challenge level is inside its target band at 48 and 96 seeds (held-out half: one cell one seed over). Base debt 3800G, guild levy capped to plates 9 to 12 below L5, day 14 tells the player to repay at the guild board before service |
| 12 | 4.5 | 4.5 | At 1366x768 the right panel compacts so the run section (sets and combos) shows without scrolling on prep days; 1080p unchanged |
| 13 | 4 | 4.5 | Menu confirm stamps each row and the start button glows; dishes arc from the cook to the table; pickup squashes; fast-forward shows a blue frame and a "▶▶ ×4" badge; all respect reduced motion |

Average 4.16 to 4.25.

Left for later: several relics, cards, incidents and perks still borrow other entries' icons and the chest has no open frame (needs the owner's call on new art); the treasure overlay still scrolls at 1366x768; topTwo still dominates menu choice and single-dish or rotate menus are weak; players who don't repay on day 14's prep find the run much harder; the day close has no moment of its own.

### Icon pass (2026-12-13, feat/quality-r1 after merging feat/icons-r11)

29 new 16px icons drawn in tools/draw-ui-icons.py and wired in after the owner saw them: 8 relics (three family crests, neighbour pot, guild charter, trophy wall, debtor's gamble, ember hearth), 7 cards, 10 incidents, 3 starting perks, and an open chest that replaces the closed one at the flash of the treasure reveal. No relic, card, incident or perk borrows another entry's icon any more.

| # | Before | After | Change |
|---|---|---|---|
| 10 | 4.5 | 4.5 | The treasure chest now opens on screen; elite spoils keep the banner |
| 15 | 4 | 4 | Every entry has its own picture, which was the gap noted in rounds 8 and 10; the amount of content is unchanged, so the score stays |

Average stays 4.25.

Left for later: the crests are shields although their names say flag, apron and seal; at 16px the mise en place bowls read as small dishes and the nest egg as a yellow pile.

### Round 11 result (2026-12-13, feat/quality-r1 after merging r11-room, r11-craft and r11-strategy)

| # | Before | After | Change |
|---|---|---|---|
| 1 | 4 | 4.5 | Serving runner shows its pattern; a barrel table, a quiet crate table and a reading nook fill the bottom row and the bookshelf corner; 18 small floor details (crumbs, straw, stains, a coin) off the walking lanes. Every seat and lane still validates |
| 3 | 4 | 4.5 | Kitchen stone and brick pulled into the warm palette; hall boards one step darker so furniture and characters separate; rug shadows; evening fill lowered so candle and lamp pools read |
| 5 | 4 | 4.5 | Storage shows its top ingredients; when a cook starts the ingredients fly from the shelf into the pot; the hearth shows the dish it cooks; a "마지막 접시" tag before a dish runs out; a skippable day-close beat (sign flips to "영업 끝", the room dims, the day's coins drop into the ledger) |
| 8 | 4.5 | 4.5 | Today's craving gives each day a visible choice: chase it or stay with the best dishes |
| 11 | 4.5 | 4.5 | Two menu styles (best two, and best plus craving) are now competitive at every level, enforced by a validator; single-dish and rotating menus are still weak. Day 14 warns before buying and offers "빚 N G 갚고 영업 시작" |
| 12 | 4.5 | 4.5 | The treasure overlay fits at 1366x768 without scrolling |

Average recounted from the table: 4.22 before this round (the 4.25 above was a sum error), 4.31 after.

Left for later: the storage-to-hearth link is an effect, not the cook carrying the ingredients; the HUD already shows the next day during the settlement; the full-price limit dropped from 3 to 2 plates per dish, which the craving balances; single and rotate menus stay weak; no sound for the sign flip or the coins.

### Round 12 result (2026-12-13, feat/quality-r1 after merging r12-chars, r12-growth and r12-content)

| # | Before | After | Change |
|---|---|---|---|
| 2 | 4 | 4.5 | Seated guests sink into the chair with the legs hidden; a squash when they stand; walk frames advance by distance so feet stop sliding; eating gestures; posture by guest kind; a 1px dark outline so characters read on the warm floor |
| 4 | 4 | 4.5 | Day 1 starts shabby (cobwebs, dust); renown tiers (45/65/85, from peak reputation) add bunting, lamps and trophies; bought upgrades appear in the room with a pop-in, a name tag and a camera look; the result screen shows "이번 판의 식당" with a room snapshot and everything added |
| 15 | 4 | 4.5 | 10 run seasons (none on the first run) change prices and which dishes pay; nine incident options now carry a next-day follow-up; market days put one ingredient at -25%; runs with different seeds are checked to play differently |

Sum 70.5 over 16 pillars, average 4.41 (4.31 before).

Left for later: season icons reuse each ingredient's existing icon; the upgrade reveal has no sound; character motion is still code-driven poses on the teammates' sprites, not new hand-drawn frames; sound (pillar 14) still needs the owner's listen.

### Round 13 result (2026-12-13, feat/quality-r1 after merging r13-craft, r13-light and r13-ui)

| # | Before | After | Change |
|---|---|---|---|
| 3 | 4.5 | 4.5 | Soft contact shadows under every table, chair, prop and character; characters take the colour of nearby candles, lamps and the fire; the stove burns brighter while cooking; window shafts dim and return like passing clouds. Kept at 4.5: the shadows are subtle on the evening boards and the cooking stove glow was not seen in a capture |
| 5 | 4.5 | 5 | The cook runs to the storage, picks up a sack with the recipe's ingredients and tips it into the pot; served plates steam. Closes the round 11 gap (the link was only an effect) |
| 9 | 4.5 | 5 | The season note is a name line plus short effects, contract and treasure chips stay on one line in both languages, combo names no longer cut off, fast-forward shows a badge and a moving stripe, no "Day" left in the Korean UI |
| 12 | 4.5 | 4.5 | At 1366x768 order tickets compact to two lines and fold past four ("+N건 더"), so the ledger stays on screen; the HUD keeps the settled day during the settlement. Kept at 4.5: on busy days at 1366 the run section still needs a short scroll |
| 13 | 4.5 | 4.5 | The sign flip, the ledger coins and the upgrade reveal now play existing sounds. Waiting on the owner's listen |
| 16 | 4.5 | 4.5 | Clicking a route stop pins the planned road (unpin in the stop details); the day-1 teaching flow is unchanged |

Sum 71.5 over 16 pillars, average 4.47 (4.41 before).

Left for later: the carry is a quick dash because the trip has to fit the cook timer; the new sounds and sound overall (pillar 14) need the owner's listen; character motion and season icons still reuse existing art; the kitchen reads dimmer and plainer than the hall in the evening; a 5 on the art pillars needs hand-drawn frames, and balance needs real playtests.
