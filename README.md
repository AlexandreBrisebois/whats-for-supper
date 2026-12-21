<p align="center">
  <img src="docs/whats-for-supper.webp" alt="What's For Supper?" width="1024" />
</p>

# What's for Supper?

**Swipe, Match, Cook!**

[![Latest stable release](https://img.shields.io/github/v/release/AlexandreBrisebois/whats-for-supper?display_name=release&label=stable%20release)](https://github.com/AlexandreBrisebois/whats-for-supper/releases/latest)

## A supper plan the family helps choose

What's for Supper? helps you **involve the whole family in choosing what’s for supper** — turning a daily question into a fun, shared choice that leaves the household with one clear feeling: _"That’s one less thing weighing on me. We chose this together, it feels like us, and I’m looking forward to supper."_ Bring your favourite recipes, weekly meal plan, and shared grocery list together in a self-hosted app for your household.

**Built by your home, for your home.** Your household curates the collection, one recipe at a time. Keep the meals you love, add new favourites, and let it grow with you.

Every household's collection will look different. Vegetarian favourites, food intolerances, a tight grocery budget, or simply different tastes. What matters is that the collection reflects the people around your table, including the recipes and traditions passed down through generations.

## From family favourites to supper on the table

- **Choose together.** Swipe and vote on recipes in Discovery — from your own phone or by passing one phone around the table — then turn those choices into the week’s supper plan.
- **Plan for real life.** See the week at a glance and adjust when plans change.
- **Shop from one shared list.** Planned suppers become a grocery list scaled to your portions that stays in sync as the household shops.
- **Cook your way.** Read **All steps** or choose **Step by step** in **Cook's Mode**, or use **View original** to keep the saved recipe card beside you.
- **Find your next supper.** Browse your collection, search for a favourite, or look for similar dishes.

Have a favourite on a handwritten recipe card? Take a photo to add it to your collection, or type in your own recipe with a real photo of the dish. The built-in **Family Cookbook** works out of the box with zero external AI dependency: manual recipes, original recipe photos, real dish cover photos, PDF recipe cards, website recipe links, `.txt` recipe sharing, Discovery voting, the weekly planner, Hosting, Cook's Mode, shared groceries, and keyword search all work without an AI key.

If you choose to connect an optional Google Gemini API key, **Automatic Recipe Reading** adds AI-powered photo, PDF, and website extraction, recipe-from-description, illustrated dish covers, and meaning-based search. When enabled, AI-generated dish images are illustrations rather than photos of a meal you cooked; always check extracted ingredients and steps against the original before cooking.

Your recipe collection and meal plans are stored on your own server. When optional Gemini features are enabled, recipe reading and illustrations are processed through Google Gemini; self-hosting does not mean AI processing happens locally. There are no individual accounts to manage; your household shares access through a family passphrase.

## A look inside

These screenshots show the demo app. Select an image to see it at full size.

<table>
  <tr>
    <td align="center" valign="top"><a href="docs/screenshots/demo-discovery.png"><img src="docs/screenshots/demo-discovery.png" alt="Demo Discovery card for Honey Garlic Chicken Fried Rice, with solid warm-cream Ready in badge, clamped description, pass and heart voting controls, and tonal sunlit Discover medallion." width="260" /></a></td>
    <td align="center" valign="top"><a href="docs/screenshots/demo-weekly-planner.png"><img src="docs/screenshots/demo-weekly-planner.png" alt="Demo weekly planner with scheduled dinners, open Plan supper slots, Portions control, and Deep Herb Ask the Family CTA." width="260" /></a></td>
    <td align="center" valign="top"><a href="docs/screenshots/demo-grocery-list.png"><img src="docs/screenshots/demo-grocery-list.png" alt="Demo grocery checklist grouped by aisle with Produce items, quantities, recipe and aisle controls, and add-extra input." width="260" /></a></td>
  </tr>
  <tr>
    <td align="center">Choose together.</td>
    <td align="center">Plan your week.</td>
    <td align="center">Shop from one list.</td>
  </tr>
  <tr>
    <td align="center" valign="top"><a href="docs/screenshots/demo-add-recipe.png"><img src="docs/screenshots/demo-add-recipe.png" alt="Demo Add a Recipe screen with terracotta camera button, gallery picker, recipe link, description, and recipe file options." width="260" /></a></td>
    <td align="center" valign="top"><a href="docs/screenshots/demo-tonights-supper.png"><img src="docs/screenshots/demo-tonights-supper.png" alt="Demo Tonight’s Menu showing Grilled Thai Coconut Chicken Skewers, ready in 27 minutes, with Cook and Change plan actions." width="260" /></a></td>
    <td align="center" valign="top"><a href="docs/screenshots/demo-cooks-mode.png"><img src="docs/screenshots/demo-cooks-mode.png" alt="Demo Cook's Mode for Grilled Thai Coconut Chicken Skewers showing preparation instructions, portion summary, Ingredients, and Cooked controls." width="260" /></a></td>
  </tr>
  <tr>
    <td align="center">Add your family favourites.</td>
    <td align="center">See tonight’s supper.</td>
    <td align="center">Cook step by step.</td>
  </tr>
</table>

## Try the demo

[Try the demo](https://dm.srvrlss.dev) before setting it up at home. The shared demo family passphrase is **welcome-demo**.

## Run it at home

**Start with the [quick installation guide](docs/install/quick-start.md).** It walks you through downloading the matching installation package and setting up your home server.

[Latest stable release](https://github.com/AlexandreBrisebois/whats-for-supper/releases/latest) · [Docker Compose and advanced setup](release-template/synology/README.md) · [AI agent install guide](docs/install/agent-install.md)

**Updating an existing installation?** Read the [update guide](docs/install/updates.md). Keep your existing private configuration and data.

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-BUSL--1.1-CD5D45?style=flat-square" alt="Business Source License 1.1" /></a>
  <img src="https://img.shields.io/badge/.NET-11-512BD4?style=flat-square&logo=dotnet" alt=".NET 11" />
  <img src="https://img.shields.io/badge/Next.js-16.4-black?style=flat-square&logo=next.js" alt="Next.js 16.4" />
  <img src="https://img.shields.io/badge/PostgreSQL-18-336791?style=flat-square&logo=postgresql" alt="PostgreSQL 18" />
  <img src="https://img.shields.io/badge/AI-Gemini-4285F4?style=flat-square&logo=google" alt="Google Gemini" />
</p>

## Read on

- [Family guide](docs/user-guide.md) — how planning, shopping, choosing, and cooking fit together.
- [OpenSpec specifications](openspec/specs) — authoritative capability requirements.
- [Architecture](docs/architecture.md) — a concise technical view for contributors and operators.
- [Home server installation guide](release-template/synology/README.md) — Docker Compose setup, HTTPS configuration, and platform-specific Synology notes.
- [Local development guide](LOCAL_DEV_LOOP.md) — contributor setup and day-to-day development.
- [Feature flag development and lifecycle](docs/feature-flags.md) — reuse previews, graduate features, and retire individual flags without removing the system.
- [Contributor guide](AGENT.md) — project conventions for human and AI collaborators.

## License

This repository is source-available under the Business Source License 1.1 (BUSL-1.1).

Production use is permitted only for personal, household, or family self-hosting, as described in the [LICENSE](LICENSE).

You may not sell, resell, sublicense, host for third parties, offer as a service, or otherwise operate this project as a commercial or third-party managed service without prior written permission.

On 2030-05-11, this repository will automatically convert to the MIT License.
