# Amylicious

Fast-food style order tracker.

Flow: **New → Ready → Delivered**. Create, edit, move forward/back, delete. Data is stored locally on the device.

- Web app: `app/` (plain HTML/JS, no build). Deployed to GitHub Pages by `.github/workflows/pages.yml` (runs on `main`).
- Desktop (Windows/Mac): Electron wrapper. `npm install && npm start` to run, `npm run dist` to build. The `Build desktop apps` workflow produces the installers.

Export: the **Export to Excel** button downloads all orders as a `.csv` that opens directly in Excel.

Products: save your menu under **Products**, then build orders by picking a product and a quantity for each line.

Sync: orders and products are shared across devices through Firebase after a one-time sign-in. Setup steps: [docs/firebase-setup.md](docs/firebase-setup.md).

Weekends: orders belong to a weekend (the Sunday they are for). Each weekend has its own menu and its own order numbers (restarting at #1). Use the bar under the header to move between weekends; Export to Excel exports the weekend you are viewing.

Website: customers can see each day's menu and send an order on WhatsApp at `/order/`; the owner plans and publishes the menus at `/order/owner.html`. Every website order also appears in biteFlow's New column. See [docs/website.md](docs/website.md).
