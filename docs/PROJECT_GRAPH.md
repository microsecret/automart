# LeWheel project graph

Read this file before broad searches. Follow only the branch needed for the
current task and update the graph when ownership or data flow changes.

## Runtime graph

```mermaid
flowchart LR
  Browser["Public web / Telegram Mini App"] --> Next["Next.js application"]
  Next --> Prisma["Prisma access layer"]
  Prisma --> SQLite["Production SQLite database"]
  Cron["20-minute collector cron"] --> Parser["Protected parser routes"]
  Parser --> Sources["Public catalog / official API / partner feed"]
  Parser --> SeenStore["Database seen-ID cooldown"]
  Parser --> Translate["Russian localization"]
  Parser --> Rates["CBR exchange-rate snapshot"]
  Parser --> Inspection["Normalized damage report + remote photo URLs"]
  Parser --> UnifiedSpecs["Canonical source detail rows for every country"]
  Parser --> Prisma
  Next --> Media["Direct source photo URLs"]
  Next --> IautosMedia["Allow-listed transient iAutos media relay"]
  Next --> SEO["SSR metadata + JSON-LD + sitemap + manifest"]
  Next --> PrivateProfile["Owner/admin-only verified account profile"]
  Next --> SourceHealth["Admin source health: freshness, run status, duration, issue streaks, quality holds"]
  Next --> AdminAudit["Append-only admin decision log"]
  Next --> History["Authenticated vehicle history API"]
  History --> Gost["Rosstandart recalls by VIN"]
  History --> PublishedVehicles["Public LeWheel listings and auctions by VIN"]
  History --> PublicTorgi["Public Torgi publications by exact VIN or historic plate"]
  History --> Registry["Optional AvtoVinCod by plate and VIN"]
  History --> Taxi["Exact plate and VIN in official regional taxi snapshots"]
  History --> Courts["Search published Moscow court acts"]
  History --> RegistrationSnapshots["Published registration snapshots from ATC, NIS and Center Realizatsii"]
  History --> FollowUp["Initial identifier → one evidenced VIN → up to two separately dated plates"]
  FollowUp --> Report["Findings by category with source and identifier"]
  Editor --> Driver["18:10 MSK lewheel-driver.timer → daily-editor --driver → driver-desk, suggestions + organic views → Qwen selection → News or practice"]
  Editor --> MarketStory["news/[id] MarketStory → news-market-layout → dated price table or original article"]
  SEO --> Campaign["/services/advertising → Campaign → seller tariffs / support → campaign event log"]
  SEO --> Editor["scripts/daily-editor.mjs → private /api/news/editorial → market-guides + aggregate demand → local Qwen → News"]
  SEO --> Guides["/guides → buyer-guides.ts + market-guides.ts → public auction policy + market-sample.ts → sitemap (30 min)"]
  Guides --> Funnel["AppAnalytics → SignUpForm → register_search → TelegramContact → /admin/traffic"]
  SEO --> LandingMetadata["Canonical category and service landing metadata"]
```

Auction transport in `src/lib/authorized-source-http.ts` quarantines a
proxy immediately on HTTP 407 and skips quarantined proxies until their
retry time. The existing direct request remains subject to the source
host allowlist. Encar catalogue discovery and Goo-net and BE FORWARD requests
use gzip. The transport caps both the downloaded and decompressed body
within the request deadline. BE FORWARD discovery reads the complete sitemap
within its 8 MiB limit and retains the existing per-run candidate limit.
The collector cron sends each scheduled parser POST once. A failed stage
does not replay writes or delay later sources with automatic HTTP retries.
Encar discovery and freshness refresh reserve time for writes before the
outer cron timeout. The same deadline bounds detail lookups and optional
translation, and untouched cards are eligible in a later scheduled run.
`src/lib/nvidia-translate.ts` has its own proxy pool,
bounded response/timeout handling and a configurable Nemotron 3.5 Bolt
default. Originals remain available when translation fails.

## Task routing graph

Fuel chat campaigns: `fuel-invite-broadcast.ts` and `fuel-digest-broadcast.ts`
share `fuel-chat-frequency.ts`: rolling 8-hour minimum across both histories,
with longer `FUEL_INVITE_INTERVAL_HOURS` overrides respected. Shared process
admission avoids overlapping route bundles; multi-process cron runners must
also share an external lock. Site and Mini App fuel links are separate actions.
Both digest branches and invitations use `fuel-campaign-image.ts`, so either
daily winner attaches the configured `FUEL_INVITE_IMAGE` cover.
Policy/concurrency checks: `tests/fuel-chat-frequency.test.mjs`.

Community growth: existing polling `/api/telegram/marketing` calls
`telegram-marketing.ts`; durable `TelegramChat.lastPromoAt` CAS admits at most
one attempt per six hours (longer operator override allowed). Current-chat
links come only from `getChat`, validated by `telegram-community-post.ts`;
missing links are skipped without exporting new invites. `COMMUNITY_INVITE_IMAGE`
selects a local upload. Community messages deliberately have no cleanup; paid
listing delivery and temporary moderation notices remain separate. Mock audit:
`tests/telegram-community.test.mjs`.

| Task | Start here | Then inspect |
|---|---|---|
| Auction catalogue UI | `src/app/auctions/page.tsx` | `src/app/api/auctions/route.ts`, auction components |
| Auction card photo fitting and states | `src/app/auctions/page.tsx` | Media retains a 4:3 frame across loaded/missing/unavailable states; contain fitting and no hover zoom preserve the whole source image. Country labels reuse authored flags. `VehicleFallback` accepts an optional accessible label; existing callers retain their default. Isolated portrait/landscape/error/timeout checks: `scripts/verify-auction-card-media.mjs`. |
| Illustrated auction body filters | `src/components/auctions/BodyTypeArtwork.tsx` | Seven distinct decorative bodies in fixed contain frames; real analytics determine the existing top-six filter tiles. Alpha-trimmed 120/240px WebP preparation: `scripts/prepare-body-artwork.mjs`; disposable API/browser audit: `scripts/verify-auction-body-artwork.mjs`; prompts: `docs/AUCTION_BODY_ARTWORK_2026-10-28.md`. |
| Auction make shortcuts | `src/lib/auction-make-groups.mjs` | API merges case variants and sums the complete distribution before top-eight selection; UI active-state uses the same case-insensitive key |
| Concurrent auction reads | `src/lib/async-read-cache.mjs` | `/api/auctions` shares pending page reads only; five-minute analytics cache coalesces pending calculations, bounds bookkeeping and never retains errors. Process-local optimisation, not distributed rate limiting. |
| Saved search workflow | `src/components/search/SaveSearchButton.tsx` | `saved-search-summary.mjs`, `/api/saved-searches`; readonly filter preview, optional short tutorial, inline errors and confirmation; owner/scope/query deduplication and quota check share one database transaction |
| Saved search delivery | `src/lib/saved-search-notify.ts` | `SavedSearchDelivery` persists rolling quota and processing claims; site notification and watermark commit atomically; optional Telegram send follows. Separate lastCheckedAt rotates the queue without discarding deferred matches; new auction counts use the public visibility policy. |
| Subscription controls | `src/components/dashboard/SubscriptionsPanel.tsx` | Owner-only `/api/saved-searches PATCH` pauses delivery without deleting filters; false-to-true resumes from now without erasing the durable quota. The panel exposes filter previews, delivery status, a short tutorial and recoverable mutation errors. |
| Auction detail and galleries | `src/app/auctions/[id]/page.tsx` | `src/lib/auction-media.ts`, source collector |
| Similar auction card media | `src/components/auctions/AuctionSimilarMedia.tsx` | Actual source photos retain contain fitting and a fixed 150px slot. Missing/failed URL states use the neutral vehicle fallback; theme surfaces and keyboard focus match existing cards. Canonical body labels are localized; ranking/API untouched. Isolated checks: `scripts/verify-similar-auctions.mjs`. |
| Whole-photo auction gallery | `src/app/auctions/[id]/page.tsx` | Main/preview/thumbnail/similar media use contain fitting. Gallery frames and selected thumbnails share theme tokens. Region-local arrows/Home/End and thumbnail-only scroll preserve page position; existing 30-thumbnail window retained. Isolated long-gallery keyboard/error audit: `scripts/verify-auction-gallery.mjs`. |
| Gallery metadata visibility | `src/app/auctions/[id]/page.tsx` | Wrapping source/lot/country/views toolbar is outside the photo frame; authored flags and shared Russian plurals retain actual facts. Long-lot bounds and browser hit testing extend `scripts/verify-auction-gallery.mjs`; notes: `docs/GALLERY_METADATA_2026-10-28.md`. |
| Unified auction source fields | `src/lib/auction-source-details.ts` | `auction-import.ts`, detail page |
| Readable source specification rows | `src/components/auctions/AuctionSourceSpecs.tsx` | Semantic definition list and theme-token borders; bounded columns wrap long lot/location values and stack at narrow widths. Canonical data and missing-value wording stay in `auction-source-details.ts`. Disposable checks: `scripts/verify-auction-specs.mjs`. |
| Interactive damage report | `src/components/auctions/AuctionDamageReport.tsx` | `auction-damage.ts`, source inspection adapter |
| Admin analytics and charts | `src/app/admin/page.tsx` | `src/app/api/admin/stats/route.ts`, analytics visit route |
| Traffic report reconciliation | `src/app/api/admin/traffic/route.ts` | Shares IP-first/legacy-fallback identity with the main summary; group visitors are set unions, unidentified events retain page views, bounce uses sessions. Disposable API regression: `scripts/verify-admin-traffic.mjs`. |
| Campaign/button analytics | `src/components/analytics/AppAnalytics.tsx` | visit API, admin traffic API and traffic dashboard |
| Admin decision audit | `src/components/admin/AdminAuditLog.tsx` | `src/app/api/admin/audit/route.ts`, `src/lib/admin-audit.ts`, mutating admin routes |
| Auction source health | `src/app/api/admin/auctions/stats/route.ts` | `auction-crawl-policy.ts`, admin sources tab |
| Shared site navigation | `src/lib/navigation-registry.ts` | header, footer, app shell, dashboard and Telegram shell |
| Vehicle history | `src/app/services/history-check/page.tsx` | Home shortcut and `startapp=history` open the same responsive page in the Telegram shell. `POST /api/vehicle-history` returns a private, uncached Russian report. Online auctions, archives including published inspection acts, LeWheel listings, regional taxi snapshots and Moscow court search run alongside configured identity resolution. An unambiguous archival VIN triggers VIN routes, including Russian type approvals by factory VIN mask. Up to two separately dated plate links are checked while the remaining VIN sources finish. External lookups share the proxy transport in `src/lib/vehicle-history-proxy.ts`. The summary and PDF show the source and date of mileage readings, listing photos and documented registration periods. |
| Vehicle-history source audit | `docs/VEHICLE_HISTORY_SOURCES.md` | Official national registries, public datasets and MCP source provenance, direct and proxy verification, publication and photo eligibility. |
| Illustrated footer and complete parts menu | `src/components/layout/AppFooter.tsx` | `refresh.css` owns fixed art/text/action grid, deep teal footer and full-width mobile buttons. All 16 parts menu units and category-header mappings now have artwork. Prompts: `docs/PARTS_FOOTER_ARTWORK_2026-10-28.md`; isolated render/interaction matrix: `scripts/verify-parts-footer.mjs`. |
| Shared 3D component artwork | `src/components/ui/ServiceArtwork.tsx` | `public/images/ui/titanium-v1/`, home quick actions, service pages, garage, partner workspace and Telegram shortcuts |
| Density-aware service illustration downloads | `src/components/ui/ServiceArtwork.tsx` | Native 96/320/640px width candidates select the same approved art by declared size and screen density, retaining the direct image child and existing styles. Missing derivatives only: `scripts/prepare-service-artwork-sizes.mjs`. Public-page browser/network-size matrix: `scripts/verify-service-artwork.mjs`; notes: `docs/SERVICE_ARTWORK_SIZES_2026-10-30.md`. |
| Illustrated section hubs | `src/components/ui/SectionArtworkHeader.tsx` | Compact parts/auctions/forum/documents/valuation/help headers; `ProductGroupArtwork` decorates core product families without owning query state. Sources/prompts: `docs/SECTION_HUBS_ARTWORK_2026-10-27.md`; isolated interaction/render matrix: `scripts/verify-section-hubs.mjs`. |
| Product department artwork and inner help | `src/components/parts/ProductGroupArtwork.tsx` | Six departments share proportional media frames with responsive photos and contained category art. `PartCategoryArtwork` extends compact menu identities. Help sell/safety/rules/support reuse approved scenes while retaining content and actions. Disposable audit: `scripts/verify-catalog-details.mjs`. |
| Keyboard product departments | `src/components/parts/DepartmentNav.tsx` | One selected tab stop, ArrowLeft/Right wrapping and Home/End activate the existing URL-backed department selection. Stable tab/panel relationships and theme focus rings preserve the approved artwork. Only the horizontal rail is scrolled; reduced motion disables tile transforms. Browser coverage extends `scripts/verify-catalog-details.mjs`; contract: `docs/DEPARTMENT_KEYBOARD_2026-10-31.md`. |
| Product photography and catalog directions | `src/components/parts/DepartmentNav.tsx`, `src/components/catalog/CategoryShowcase.tsx` | Responsive WebP photographs, HTML captions, illustrated part search and related-category links, and daylight header scenes for all six transport categories. Source briefs: `docs/CATALOG_WIDGET_ARTWORK_2026-11-23.md`. |
| Tactile buttons and component materials | `src/app/component-materials.css` | `src/theme/theme.ts`, root layout, `ListingCard` detail actions; semantic danger colors remain independent |
| Listing media fallback and photo tools | `src/components/listings/VehicleFallback.tsx` | Theme-aware neutral placeholder and centered enamel type icon, not a substitute photo. `ListingCard`/`ListingRow` announce favorite/compare state with `aria-pressed`; white photo-tool backings retain dark ink in both themes. Category browser audit covers missing/broken/loaded media, keyboard guest favorites and grid/list state. |
| Unified shell and account identity | `src/app/component-materials.css` | Titanium field/border/focus tokens, consistent sidebar icon tone/stroke and opt-in `lw-user-avatar` for header/sidebar/profile/upload. Rollout checklist: `docs/VISUAL_ROLLOUT.md`; disposable browser matrix: `scripts/verify-shell-materials.mjs`. |
| Automotive sidebar materials | `src/app/sidebar-materials.css` | Compact enamel/copper section headings, consistent left navigation, distinct decorative `SidebarEmblem` identities for news/lots/rates/listings. Data queries, permissions and link destinations stay owned by existing widgets. |
| Illustrated left navigation | `src/components/sidebar/NavigationArtwork.tsx` | 22px decorative artwork for account/transport/services/help, compact parts identities and authored `AuctionFlag` vectors. Flags animate once on interaction only with reduced-motion support. Five full-bleed parts scenes belong to the category header. Prompts/provenance: `docs/SIDEBAR_PARTS_ARTWORK_2026-10-26.md`; disposable shell/category browser matrices. |
| Compact navigation downloads | `scripts/prepare-compact-navigation.mjs` | Derives 96px transparent WebP from the approved category/titanium artwork for 22px navigation. `PartCategoryArtwork` selects compact files only in compact mode; page artwork retains its existing source. Thirty derived assets total 100,204 bytes versus 623,584 bytes for their originals. Browser decode/size/theme/navigation checks: `scripts/verify-shell-materials.mjs`. |
| Illustrated parts categories | `src/components/parts/PartCategoryArtwork.tsx` | Eight parts landings use distinct engine/brakes/suspension/electrical/lighting/transmission/wheels/cooling artwork selected by validated part type; five main sidebar links share their identities. Sidebar selection recognizes canonical pages and typed search URLs. Sources/prompts: `docs/PARTS_ARTWORK_2026-10-25.md`, `docs/PARTS_MECHANICAL_ARTWORK_2026-10-25.md`; disposable checks extend `scripts/verify-category-artwork.mjs`. |
| Illustrated category catalogs | `src/components/catalog/HomeCatalog.tsx` | Six transport catalogs use full-width panoramas with a separate mobile crop. The parts listing uses `category-v1` artwork and exposes the collapsed basic filters on mobile. Isolated interaction matrix: `scripts/verify-category-artwork.mjs`. |
| Full-bleed scenic widgets | `src/components/ui/ScenicBanner.tsx` | `scenic-widgets.css`, `public/images/ui/scenic-v1/`; home actions and account banners preserve real HTML controls and real user data |
| Responsive scenic downloads | `src/components/ui/ScenicBanner.tsx` | Native picture sources in shared banners, section headers and scenic parts landings select existing 960px WebP up to 600px and retain 1600px elsewhere. Browser currentSrc/network/bounds audit: `scripts/verify-responsive-artwork.mjs`; measurements: `docs/RESPONSIVE_ARTWORK_2026-10-28.md`. |
| Website authentication | `src/app/auth/` | `src/app/api/auth/`, NextAuth configuration. Sign-in, sign-up and related copy share validation of same-origin return paths. |
| Password-reset session revocation | `src/lib/auth.ts` | User.sessionVersion is captured alongside credentials at genuine login and compared on every server session read. Reset increments it atomically with token consumption; legacy JWTs represent version zero. Favorites, public uploads and phone disclosure require a valid identity. Isolated regression: `scripts/verify-session-revocation.mjs`. |
| Paid promotion activation and reach | `src/lib/promotion-activation.ts` | New orders buy seven days in city chats with one, two or three posts per day. Existing tariff IDs keep their original payment terms. The worker runs every fifteen minutes with flock, uses the paid order's publication interval and queues renewals behind the current paid term. Dashboard distinguishes post count from destination count. Disposable checks: `scripts/verify-promotion-activation.mjs`, `scripts/verify-promotion-chat-metrics.mjs`. |
| Kazan and Ufa publication access | `src/lib/publication-access.ts` | The payments tab embeds the same publication-tariffs.tsx checkout as the public page, using city flags from dashboard stats. Paid usage is shared per account and city (all / ufa.all) across chat, website and Mini App. Free chat and website quotas remain independent. Telegram albums reuse one decision. YooKassa and Stars activate 30-day periods after provider confirmation. KAZAN_PUBLICATION_ACCESS_ENABLED and UFA_PUBLICATION_ACCESS_ENABLED gate each city. Admin commands are `/kazan_rules` and `/ufa_rules` in their respective chats. |
| Promotion offer in Telegram | `src/lib/telegram-marketing.ts` | Sends the slide every eight hours to active chats with marketing enabled and checkout configured. Uses a separate per-chat claim and records the delivered message ID. The caption shows summed membership and the Moscow measurement time only after all eligible chats answered. Buttons open My Listings and listing creation in Mini App. |
| Manual administrator broadcasts | `src/lib/telegram-broadcast.ts` | Sequential batches are capped at five messages per second. Stub-provider timing regression: `tests/telegram-broadcast-rate.test.mjs`. Completed explicit campaign totals are recorded in admin broadcast history; recipient checkpoints stay private. |
| Mini App mailbox and entry intents | `src/components/telegram/TelegramMessages.tsx` | URL-backed API pagination/search, visible-tab refresh, separate auth/transient errors and photo-only previews. Whitelisted Mini App entry routes authenticate before protected pages. Consumed intents use replacement navigation and a root-back marker. Disposable browser screenshots: `scripts/verify-miniapp-workflows.mjs`. |
| Database-backed release readiness | `scripts/verify-or-rollback.sh` | Home/CSS plus listings, auctions and news status and JSON; `--check-only` disables rollback. Fake HTTP regression: `scripts/test-release-readiness.py`; lock recovery evidence: `docs/INCIDENT_2026-10-21.md`. Production SQLite moved from DELETE to WAL on 2026-11-19 after verifying a consistent online backup and diagnosing a write lock blocking public reads. |
| Daylight transport and auction artwork | `src/components/catalog/HomeCatalog.tsx`, `src/app/auctions/layout.tsx` | Transport banners use responsive WebP in `public/images/ui/transport-panorama-v1/`. The auction introduction uses `catalog-daylight-v1`. Titles and counts remain HTML. |
| Part panoramas and card icons | `src/components/parts/PartWorkshopBanner.tsx`, `src/components/parts/PartMotionController.tsx` | The catalog and 16 parts landings have workshop panoramas and responsive artwork. Parts cards animate once per viewport visit, one at a time. Motion pauses when offscreen or hidden and respects reduced motion. Two lazily decoded WebP sprite strips move the belt and chain. A CSS roll animates the crankshaft. The browser matrix covers the mobile catalog path from Telegram. |
| SQLite connection containment | `src/lib/prisma.ts` | Production and development share a process-wide client with one SQLite connection and finite waits. Fuel import log batches use a parameterized autocommit statement after reproducing a stuck transaction in Prisma `createMany`. The watchdog checks stale journal, service ownership of the write lock and independent reads. Regressions: `scripts/verify-prisma-concurrency.mjs`, `scripts/test-sqlite-lock-recovery.py`. |
| Telegram registration | `scripts/telegram-polling.mjs` | Telegram API routes and user model |
| Weekly Telegram lifecycle photos | `src/lib/telegram-lifecycle-campaign.ts` | Three historical cron endpoints share an atomic per-contact weekly claim. Live account completion selects registration/seller artwork, with opt-out/blocking and legacy reminder quiet time. Local JPEG byte uploads retain baked-in LeWheel/bot attribution. Tests: `tests/telegram-lifecycle-campaign.test.mjs`; provenance and remaining work: `docs/TELEGRAM_CAMPAIGNS_2026-11-03.md`. |
| Explicit two-phase branded campaign | `scripts/run-branded-campaign.mjs` | Preview by default; apply requires a named private checkpoint and external flock. Unregistered contacts precede registered contacts; sequential starts are at least 200ms apart. Shared active marker stops periodic workers, exact cron tags pause future jobs and a drain allows existing sends to finish. Unknown send results stop the wave and are never blindly repeated. Returned photo file IDs are reused. |
| Temporary bot messages and quieter campaigns | `src/lib/telegram-message-cleanup.ts` | Durable five-minute queue; `telegram-cleanup-worker.mjs` leases claims, retries transient/permission failures until Telegram's 48-hour boundary, and treats absent messages as complete. Flood limits pause the current batch and later worker polls, and the failed row retains its retry date across restarts. Auction/fuel campaigns enqueue their returned IDs. `fuel-chat-frequency.ts` shares a 72-hour read gate between invitations/digests; automatic auctions default to one post per chat/day. Reconciliation of recorded recent bot IDs only: `scripts/reconcile-telegram-cleanup.mjs`; regression: cleanup/frequency tests. |
| Private Telegram reminders | `src/lib/telegram-lifecycle-campaign.ts` | `scripts/install-weekly-digest-cron.sh` consolidates both audiences into one queue checked every seven minutes. Each contact is eligible weekly, with at least 200 ms between recipients across both campaigns. The worker checks account completion, block status and opt-out before delivery. Photos reuse Telegram file IDs within the process. |
| Telegram scheduled worker admission | `src/lib/telegram-worker-route.ts` | Secret verification precedes a per-route, process-local non-overlap guard; concurrent duplicates return 409/WORKER_BUSY with Retry-After. Finally releases admission after errors. Not a durable queue or distributed lock. Regression: `tests/telegram-worker-route.test.mjs`. |
| Third-party Telegram bots | `src/lib/telegram-bot-guard.mjs` | Polling receives `chat_member`; joins and role changes are checked before registration moderation. Only live administrator-role bots are permitted, regardless of inviter. Historical `TelegramBotApproval` rows never grant permission. Non-admin bots are banned with message revocation when the moderator has restriction rights; own/admin bots are protected. |
| Private account details | `src/app/api/users/[id]/route.ts` | dashboard profile workspace, authenticated audit |
| Unified URL search | `src/app/search/page.tsx` | `HomeCatalog.tsx`, `/api/listings` query contract |
| Optional catalog walkthrough | `src/components/home/QuickTour.tsx` | Hero replay control, non-modal hints, interruption-aware first visit, focus recovery and reduced motion; server browser matrix: `scripts/verify-quick-tour.mjs`, behavior contract: `docs/CATALOG_QUICK_TOUR.md`. |
| Auction import | source collector | parser sync/refresh route, `auction-import.ts` |
| Exchange rates | `src/lib/exchange-rates.ts` | CBR refresh script and cron |
| Freshness/removal | source refresh route | `auction-crawl-policy.ts`, `auction-source-freshness.ts`, listing status fields |
| Production schedule | `scripts/run-encar-collector.sh` | cron installer and deployment script |
| Delivery partner onboarding | `src/app/api/delivery-organizations/route.ts` | delivery workspace, admin partner registry |
| Auction partner routing and SLA | `src/lib/auction-partner-routing.ts` | `partner-scoring.js`, offer API, hourly SLA cron |
| Garage to moderated listing | `src/app/api/garage/route.ts` | dashboard garage, vehicle creation workspace |
| Private message attachments | `src/app/api/messages/route.ts` | conversation page, protected attachment download route |
| Full-mailbox conversation search | `src/app/api/messages/route.ts` | Bounded `q` search matches counterpart names, listing titles and message history before pagination, with participant scope on every query; returns the real latest message. `conversation-search.mjs` provides literal Cyrillic/ASCII case-pair matching for SQLite. Web messages use a debounced query and keyboard-focus-preserving reset. |
| Vehicle publication readiness | `src/lib/vehicle-publication-readiness.ts` | full form, owner resubmission/edit API, listing/admin gates, protected legacy enforcement route and post-deploy script |
| Search metadata and structured data | `src/app/layout.tsx` | route layouts, `StructuredData.tsx`, sitemap/robots/manifest |
| SEO landing metadata | `src/lib/seo-metadata.ts` | category generator and public route layouts |
| iAutos gallery relay | `src/app/api/auction-media/route.ts` | `media-url.ts`, detail gallery |

Bot batches isolate each target's failure. Moderator capability is shared only
within one update, while every target's role is checked live. Duplicate targets
and an already-deleted shared service message are not processed twice; legacy
approval cleanup cannot suppress message removal after a successful ban.
Confirmed human inviters of successfully removed non-admin bots are also banned
only after a live non-admin role check. Demotions, anonymous actors, ordinary
messages and unknown roles never authorize a human ban.

Account scenic headings are owned by each feature panel (garage, subscriptions,
payments), not duplicated by the welcome banner. Listing statistics and first-step
shortcuts belong only to the listings tab. Banner actions follow the text at the
left edge; decorative images never carry user data or replace controls.
The profile and seller-store headers have dedicated decorative scenes. Desktop
scenes occupy the right 72% with a masked blend into the text surface; mobile
scenes fill the banner behind the contrast overlay instead of becoming thumbnails.

## Auction ingestion graph

The titanium/teal/copper artwork is decorative and never replaces listing
photos, vehicle facts, brand logos or accessible action labels. The shared
component fixes image dimensions and lazy-loads local WebP files.
The deliveries, messages and favorites artwork is used in account empty states
through the same component; error and search-miss states retain semantic icons.
Server-only
`scripts/prepare-ui-artwork.mjs` prepares 320px and 640px variants from external
transparent PNG masters; the large masters are not shipped in public assets.
Mantine retains button loading/disabled semantics, keyboard focus and danger
colors. The component stylesheet adds matching materials across themes and
gates hover movement by pointer capability and reduced-motion preference.

```mermaid
flowchart TD
  Schedule["Scheduled serialized run"] --> Discover["Discover bounded catalogue page"]
  Discover --> Seen{"Known and checked recently?"}
  Seen -->|yes| Skip["Skip repeated detail request"]
  Seen -->|new or due| Detail["Fetch public detail page"]
  Detail --> Normalize["Normalize make/model/specifications"]
  Normalize --> DriveBadge["Read only explicit AWD / 4WD / xDrive / 4MATIC / quattro / RWD / FWD badges"]
  DriveBadge --> Canonical["Build one ordered source-detail schema"]
  Canonical --> Russian["Keep only Russian-safe public text"]
  Russian --> CBR["Apply current CBR rate"]
  Russian --> Damage["Normalize source damage zones, kinds and coordinates"]
  Damage --> Upsert
  CBR --> Upsert["Upsert by source + sourceId"]
  Upsert --> Gallery["Store URLs, not image binaries"]
  Schedule --> Refresh["Refresh only listings due by source interval"]
  Refresh --> Present{"Still present?"}
  Present -->|yes| Upsert
  Present -->|no, first check| Confirm["Increment missing counter"]
  Confirm -->|second check| Expire["Hide as EXPIRED"]
```

Discovery still scans bounded catalogue pages every 20 minutes so new source
IDs enter immediately. Detail pages already confirmed in the database use a
12–24 hour source-specific cooldown. Availability refresh is separate and uses
3–12 hour source-specific intervals; two spaced missing checks are required
before a listing is hidden. Photos remain source CDN URLs and image binaries are
not persisted in the application database or server filesystem. The iAutos CDN
is unreachable from some client regions, so only its four fixed image hosts use
a bounded, cached, allow-listed relay; bytes are streamed through memory and are
never written to disk.

The serialized collector retries short loopback failures within a 30-second
budget. Discovery and freshness stages have a three-minute internal budget,
leave the unprocessed tail for the next scheduled pass and stop after three
consecutive source failures. Each outbound source request also has one shared
deadline across proxies, direct transport and redirects, so retries cannot
multiply the configured timeout. Curl's four-minute ceiling remains the outer
safety net and the shared deploy/collector lock stays bounded.
Explicit drivetrain badges in source-confirmed model names fill an otherwise
empty canonical drive value for new Encar imports and by an idempotent deploy
backfill for older active lots. Existing source values are never overwritten;
ambiguous `2WD` remains empty instead of being guessed as front- or rear-wheel
drive.

Structured inspection sources use the shared `AuctionDamageReport` payload.
Native Russian source labels are kept first; deterministic source dictionaries
are used next, and untranslated foreign prose is never published. Only defect
text, normalized coordinates and allow-listed HTTPS URLs are stored. Diagram
and defect image bytes load on demand from the source into the browser cache.
The detail widget navigates across every defect photo in the active inspection
section, even when the selected defect itself has only one photo. Imported and
legacy lots both render the same ordered source-detail table. Known database
columns fill canonical rows first, translated source attributes enrich them,
and an unavailable source value is stated explicitly instead of changing the
layout by country. The browser decodes only the active full-size photo and one
card-size neighbour; long galleries render a moving window of thumbnails. The
iAutos relay streams validated bytes as they arrive instead of buffering the
whole image, while enforcing the same host, MIME, timeout and size limits.
The admin source-health matrix uses each source's own refresh interval. It
separates stale public lots, first-stage removal checks and automatic quality
holds, so parser failure is distinguishable from moderation and delisting.
Recent `AuctionSyncRun` records add the latest operational status and duration,
consecutive PARTIAL/FAILED runs, a safe error summary and a STUCK state for a
RUNNING row older than fifteen minutes. The diagnostic layer is read-only and
never starts a parser from the administrator interface.

## Account and search graph

```mermaid
flowchart LR
  Telegram["Verified Telegram onboarding"] --> User["User record"]
  User --> Session["NextAuth session"]
  Session --> OwnerProfile["Private owner profile API"]
  OwnerProfile --> Dashboard["Account completion and verified contacts"]
  Session --> Garage["Owner garage"]
  Garage --> GaragePrefill["Owner-only full form prefill"]
  GaragePrefill --> GarageConvert["Atomic category update + listing create"]
  GarageConvert --> Listing["PENDING_MODERATION without duplicate VIN"]
  Session --> Conversation["Listing-bound user conversation"]
  Conversation --> PrivateAttachment["Private optimized photos outside public/"]
  PrivateAttachment --> AuthorizedDownload["Sender/receiver-only no-store route"]
  Navigation["Typed navigation registry"] --> Shells["Header / footer / dashboard / mobile / Telegram"]
  SearchUrl["/search q + make + partType + vehicleType"] --> Catalog["HomeCatalog initial state"]
  Catalog --> ListingsApi["Unified /api/listings filters"]
```

The public user response remains limited to id, name and avatar. Only the
profile owner or an administrator receives verified contact fields, role,
registration channel and account creation time. Search query parameters are
passed into the catalogue as keyed initial state so route-to-route navigation
cannot leave a stale make or text query behind.

## Administrator decision audit graph

```mermaid
flowchart LR
  AdminMutation["Successful admin mutation"] --> AuditHelper["recordAdminAudit"]
  AuditHelper --> AuditTable["Append-only AdminAuditEvent"]
  AuditTable --> AuditApi["Private search + cursor pagination"]
  AuditApi --> AuditUi["Admin log: actor, target, result, ЕКБ time"]
```

The shared journal covers account roles and restrictions, personal
notifications, listing moderation and removal, complaints, partner company
verification, auction inquiry assignment and status changes, support actions,
Telegram broadcasts, auction visibility, part-store moderation and referral
payouts. Message bodies, buyer contacts and partner contacts are deliberately
excluded from summaries and metadata. Failed actions are not written; a
journal write failure is logged but does not replay an already completed
external action such as a Telegram broadcast.

## SEO graph

City car collections use car-cities.ts, MarketLinks and category/cars/[city].
HomeCatalog and TelegramMiniApp accept the same server-rendered city links. Telegram adds a session hint to the canonical public paths.
Three active cars qualify a city for sitemap and discovery links. Category pages
use getCatalogFirstPage with the exact client filter key. The sitemap reserves
space for permanent pages before adding the most recently updated public lots.

```mermaid
flowchart LR
  PublicRoute["Public landing page"] --> Metadata["Unique title + description"]
  Metadata --> Canonical["Canonical URL"]
  Metadata --> Social["Open Graph + Twitter card"]
  PublicRoute --> Sitemap["Fresh public URLs only"]
  Listing["Vehicle / part / auction detail"] --> JsonLd["Product or Vehicle + breadcrumbs"]
  InternalSearch["Parameterized /search"] --> NoIndex["noindex, follow"]
```

Category and service landing pages are indexable and use route-specific search
intent. Parameterized internal search stays crawlable for link discovery but
is not indexed, preventing duplicate result pages from diluting canonical
category pages. Fonts use the local system stack, so server rendering and
production builds never depend on a third-party font request.

## Fuel monitoring graph

```mermaid
flowchart LR
  FuelCron["15-minute scraper cron"] --> ParserRoute["/api/parser/fuel/sync (token)"]
  AdminPanel["/admin/fuel manual run"] --> AdminRoute["/api/admin/fuel POST (session)"]
  ParserRoute --> RunModule["fuel-scraper-run: source list + cooldown"]
  AdminRoute --> RunModule
  RunModule --> Gdebenz["gdebenz-scraper"]
  RunModule --> Gdezapravka["gdezapravka-scraper"]
  RunModule --> Twogis["twogis-scraper (needs key)"]
  Gdebenz --> Http["fuel-scraper-http: proxy pool, gzip, 5-min limit pause"]
  Gdezapravka --> Http
  Twogis --> Http
  Gdebenz --> Store["fuel-import-store: upsert + city by coordinates"]
  Gdezapravka --> Store
  Twogis --> Store
  Store --> RunLog["FuelImportLogEntry: live console, capped"]
  Store --> Import["FuelStationImport + FuelPriceImport"]
  Import --> MapApi["/api/fuel-stations: provider merge + OSM merge"]
  Reports["Driver price / availability reports"] --> MapApi
  MapApi --> Map["/services/fuel-map (client map)"]
  Import --> CityPage["/services/fuel-map/[city] (SSR, indexable)"]
  CityPage --> FuelSitemap["Sitemap: cities with 15+ stations"]
```

Two collectors gather the same stations, and they never overwrite each other:
records are keyed by `(source, sourceId)`. Deduplication happens at read time
in `/api/fuel-stations` — provider points merge with each other first, then
with OpenStreetMap. Merging unions knowledge rather than picking a winner: a
fuel grade known to one source survives, and a price conflict resolves to the
fresher observation.

Driver reports outrank scraped prices for six hours, then yield to the source
when the two disagree by a rouble or more. Reports are never discarded: when
the source is silent about a grade, the report is all the map has.

| Task | Start here | Then inspect |
|---|---|---|
| Fuel map UI, plate colours, guest gate | `src/app/services/fuel-map/page.tsx` | `src/components/fuel/*`, `globals.css` fuel blocks |
| Station merge and payload shape | `src/app/api/fuel-stations/route.ts` | `fuel-station-identity.ts`, `cities.ts` |
| Scraper transport and proxy limits | `src/lib/fuel-scraper-http.ts` | `fuel-scraper-run.ts`, `.env.example` proxy keys |
| Source parsing quirks | `src/lib/gdezapravka-scraper.ts` | `gdebenz-scraper.ts`, `fuel-import-store.ts` |
| Admin console and manual run | `src/app/admin/fuel/page.tsx` | `src/app/api/admin/fuel/route.ts`, `FuelRunConsole.tsx` |
| City SEO pages | `src/app/services/fuel-map/[city]/page.tsx` | `fuel-city-slug.ts`, `src/app/sitemap.ts` |

## Personal listing workflow

```mermaid
flowchart LR
  Garage["Private garage vehicle"] --> Prefill["Owner-only prefilled listing form"]
  Legacy["Legacy quick URL"] --> Prefill
  Prefill --> Details["Identity, specifications, condition and documents"]
  Details --> Photos["Price, photos and description"]
  Photos --> Gate{"Shared publication-readiness gate"}
  Gate -->|complete and valid| Pending["PENDING_MODERATION"]
  Gate -->|missing or invalid| Prefill
  Pending --> Dashboard["My listings status and reason"]
  Pending --> AdminGate{"Same gate on admin approval"}
  AdminGate -->|approved| Public["Public catalogue"]
  AdminGate -->|incomplete| Dashboard
  Pending -->|changes required| Dashboard
  LegacyPublic["Legacy ACTIVE / PENDING cards"] --> LegacyScan{"Protected post-deploy readiness scan"}
  LegacyScan -->|complete| Public
  LegacyScan -->|incomplete| Rejected["REJECTED: needs correction"]
  Rejected --> Notice["Owner notification + status event + system audit"]
  Notice --> Prefill
```

The garage endpoint can return one selected vehicle only when it belongs to the
current user and remains in the private garage category. An ordinary advert
creates a new transport record and listing atomically. A garage advert sends
the owner-only `garageVehicleId`: the server rechecks ownership, the private
category and absence of an existing listing, then updates that same `Vehicle`
and creates one moderation listing in a transaction. A category compare-and-swap
prevents two tabs from converting the same record twice; the real VIN and local
photos remain on one row. The legacy quick URL redirects into the full form.
Creation, garage conversion, owner resubmission/edit and administrator approval
all use the same readiness contract, so incomplete vehicles cannot enter or
leave the moderation queue through an alternate endpoint. After the application has
restarted, `scripts/enforce-legacy-listing-readiness.sh` calls the protected
`/api/parser/listings/readiness` route with the server-side parser token. The
route first supports a non-mutating preview and then uses guarded transactions:
an old incomplete public card becomes `REJECTED`, its `publishedAt` is cleared,
the owner receives the exact missing-field reason, and immutable status/admin
events remain available. The data is not deleted and the owner can correct the
same card and submit it again.

## Source inventory

| Region | Source | Pipeline | Operational entry point |
|---|---|---|---|
| Korea | Encar | Public collector | `/api/parser/encar/*` |
| Korea | K Car | Public collector | `/api/parser/kcar/*` |
| Korea | Bobaedream | Public HTML collector | `/api/parser/public/BOBAEDREAM/*` |
| China | Iautos | Public HTML collector | `/api/parser/public/IAUTOS/*` |
| China | YouXinPai export | Public storefront JSON + structured inspection collector | `/api/parser/public/YOUXINPAI/*` |
| Japan | Goo-net Exchange | Public HTML collector | `/api/parser/public/GOONET/*` |
| Japan | BE FORWARD | Public sitemap and HTML collector | `/api/parser/public/BEFORWARD/*` |
| Japan | CarSensor | Public sitemap and HTML collector | `/api/parser/public/CARSENSOR/*` |
| Europe | Carvago | Public HTML collector | `/api/parser/public/CARVAGO/*` |
| Europe | AutoSale | Public sitemap and JSON-LD collector | `/api/parser/public/AUTOSALE/*` |
| Europe | mobile.de | Official API when credentials exist | `/api/parser/mobile-de/*` |
| Other configured sources | Registry entries | Partner feed / official API | `/api/parser/partner-feeds/sync` |

## Source admission checklist

1. Public catalogue and detail pages must be available without login or CAPTCHA.
2. Respect the source's robots policy and do not bypass access controls.
3. Use a bounded serial request rate and the configured proxy pool only.
4. Require stable source ID, price, year, make/model and at least one real photo.
5. Reject customer-visible CJK text unless deterministic localization or a
   verified Russian translation succeeds.
6. Store source currency and use the current CBR snapshot for RUB pricing.
7. Implement both discovery and two-confirmation freshness checks.
8. Add the source to the registry, cron, production health query and this graph.

## Delivery partner verification graph

```mermaid
flowchart LR
  Partner["ИП / ООО / логистическая компания"] --> Application["Заявка и реквизиты"]
  Application --> Pending["Закрытая очередь проверки"]
  Pending --> Admin["Сверка администратором / ФНС"]
  Admin -->|подтверждено| Verified["Проверенный партнёр"]
  Admin -->|нужны данные| Rework["Исправление заявки"]
  Verified --> Order["Назначение в конкретную сделку"]
```

Подача заявки не назначает компанию на доставку и не открывает ей чужие
сделки. Пользователь видит только собственную заявку; решение фиксируется в
существующем администраторском реестре. Автоматическая отметка ФНС допустима
только после ответа подтверждённого источника, иначе используется ручная
проверка.

## Auction partner offer and SLA graph

```mermaid
flowchart LR
  Inquiry["New auction inquiry"] --> Eligible["Verified partners only"]
  Eligible --> Score["City/region + country + active load + SLA rating + response time"]
  Score --> Offer["Three private offers without buyer contacts"]
  Offer -->|accepted| Assigned["One assigned partner; other offers superseded"]
  Offer -->|24h expired| Expire["Mark offer expired"]
  Expire --> Retry["Rank partners not invited before"]
  Retry --> Offer
```

The API and the hourly Node cron import the same pure scoring module, so an
interactive assignment and a scheduled retry cannot rank the same partner in
different ways. An expired offer never reveals buyer contacts and never returns
to a partner already invited for that inquiry. Arbitration remains a separate,
unfinished business workflow and is not implied by SLA reassignment.
