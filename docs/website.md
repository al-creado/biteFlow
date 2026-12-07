# Amylicious website

Two pages that share biteFlow's Firebase project (`bite-flow`), sign-in and free Spark plan. There is no server.

- **Customer page:** `https://al-creado.github.io/biteFlow/order/` (source: `app/order/index.html`, `order.js`, `order.css`)
- **Owner page:** `https://al-creado.github.io/biteFlow/order/owner.html` (source: `app/order/owner.html`, `owner.js`, `owner.css`)
- **Shared helpers:** `app/order/order-core.js` (dates, cut-off, WhatsApp message, the order document, planning a day)

## How it works

1. The owner picks each day's menu on the owner page and presses **Publish**. This writes `siteDays/<YYYY-MM-DD>`, a snapshot of the ticked items, so later price edits never change a published day.
2. Customers see today and the next six days. A day that is not published still shows the owner's every-day items (from `siteItems`) and says "Not posted yet" for the specials.
3. Orders for a day close after its cut-off (9:00 am unless the owner sets another time). This is enforced in the browser only.
4. **Order on WhatsApp** opens WhatsApp (`wa.me/919819902286`) with the order typed out. A copy is also written to the `orders` collection as a normal biteFlow order. The copy is saved first, but WhatsApp opens after at most 2.5 seconds, and a failed or slow save never stops it.
5. In biteFlow the order shows in the **New** column with a **Website** chip and the label "New" until any signed-in biteFlow device is open and synced; it then gets its real number from its weekend's counter, like every other order. The day and phone number are in the order's notes.
6. An order for Thursday 3 Dec shows on biteFlow's Thursday 3 Dec board and is numbered from that day's own counter.

## Best sellers

Items that are ordered the most get a gold **Best seller** tag beside their name, on the customer page and in the owner's picker.

- **What counts:** total quantity per item over the last 60 days, from every order (biteFlow and website). The top three items with at least five sold are best sellers. Names are matched without caring about capitals or spaces, so renaming an item starts it again from zero.
- **Who works it out:** customers cannot read orders, so the owner page does it each time it is opened and publishes the names as `siteDays/best-sellers` (`published: true`, `names`, `windowDays`, `updatedAt`; names only, no sales figures). It is rewritten only when the list changes. This document lives in the same collection as the daily menus but is not a menu day, and it needs no change to the security rules.
- **Keeping it fresh:** the list updates when the owner page is opened, so open it now and then (publishing a menu does this too).
- **If it cannot be worked out or read:** the page keeps the last saved list, or shows no tags. Nothing else is affected.
- The numbers are `BEST_SELLER_COUNT`, `BEST_SELLER_MIN_QTY` and `BEST_SELLER_DAYS` in `app/order/order-core.js`.

## Data

| Collection | Who can read | Who can write |
|---|---|---|
| `siteItems/{id}` (`name`, `price`, `everyday`, `active`, `sort`) | anyone | owner |
| `siteDays/{YYYY-MM-DD}` (`published`, `cutoff`, `items[]`, `updatedAt`) and `siteDays/best-sellers` | anyone, one published document at a time (`get` only) | owner |
| `orders/{id}` | owner | owner; anyone may **create** one order of exactly the website shape |

A website order has: `status: 'new'`, `provisional: true`, `num: 0`, `source: 'website'`, `created`, `forDate`, `week`, optional `notes`, and `items: [{name, qty, price}]`. Only the customer's name is asked for (`name`, up to 60 characters; WhatsApp shows the number). The rules treat `name` and `phone` as optional, so an older cached page keeps working. The rules in `firestore.rules` check this shape, the sizes, and that `created` is within ten minutes of the server clock.

### Accepted limits

- **Prices are not checked by the rules**, so a visitor could send a made-up price. biteFlow is a record and the owner sees every order.
- **Spam is possible**: anyone can add orders. The size and shape limits keep it small.
- **A visitor whose phone clock is more than ten minutes wrong** cannot save the biteFlow copy (WhatsApp still opens).
- **The biteFlow copy is saved when the customer taps the button**, even if they never press Send in WhatsApp. The owner sees it as a New order and can delete it.
- A visitor's `get` on a day that does not exist or is not published is refused; the site treats that as "not posted yet".

## One-time steps for the owner

1. **Paste the new rules.** Firebase console > Firestore Database > Rules: paste `firestore.rules`, replace `OWNER_EMAIL` with your email (keep the quote marks), and Publish. This must be done before the customer page can save orders.
2. **Check the rules.** In the Rules Playground, an unauthenticated `get` on `/databases/(default)/documents/orders/x` must still be denied, and an unauthenticated `get` on an unpublished `siteDays/…` must be denied.
3. **Add the items.** Open `/order/owner.html`, sign in, and look at the seeded items (the poster menu). Change names, prices or the every-day / special split as you like. Plan and **Publish** today's and tomorrow's menu.
4. **Place a test order.** Open `/order/` on a phone, place an order, and check that WhatsApp opens with the message and that the order appears in biteFlow's New column and then gets a number.
5. **Share the link** `https://al-creado.github.io/biteFlow/order/` in the WhatsApp status and on the poster.

## Look of the pages

Both pages have the stripes (mauve and pink) running behind the whole page, with the content on one large cream panel with soft curved corners, like the menu poster. Cards on the panel are a light pink so they stand out, and no text sits directly on the stripes. (`body.customer` in `order.css`, `body.owner-page` in `owner.css`.) biteFlow keeps its own look.

## Checking text boxes

Text boxes are cleaned while typing and show a message underneath when something is missing or wrong (`app/validate.js`, shared by the customer page, the owner page and biteFlow):

- **Phone number (biteFlow's own boxes only; the website no longer asks):** digits only, never more than 10. A pasted or auto-filled number with `+91`, `91` or a leading `0` is tidied to 10 digits. A short number is flagged when you leave the box, and a counter shows `7/10`.
- **Customer name (website; biteFlow's own box is looser):** letters in any language, spaces and `. ' -`; at most 60 characters. biteFlow's own customer box allows anything except control characters, so names like "Table 4" still work.
- **Notes:** one line, at most 200 characters, with a counter.
- **Prices:** digits and one decimal point, up to 5 whole digits and 2 decimals (0 to 99,999.99). An empty price goes back to what it was. Price boxes are plain text boxes with a number keypad on phones.
- **Item and product names:** at most 80 characters. **Quantities:** 1 to 99.
- The checks on the Firebase side (the security rules) still apply on top of these.

## Look and feel of the controls

Nothing on these pages uses the browser's default-looking controls:

- **Dates and times** on the owner page use the page's own calendar and time pickers (`app/order/pickers.js`, `pickers.css`). They work with mouse, touch and keyboard (arrow keys, Page Up / Page Down, Home / End, Enter, Escape) and have 44px touch targets.
- **Tick boxes, radio buttons, number boxes (no up/down arrows), the "Add a new item" arrow and the scrollbars** are drawn in the page style.
- **In biteFlow**, "Delete this order?", "Remove all delivered orders?" and the "add at least one product" warning are the app's own windows, not the browser's.
- Still not styleable from the page: the prompts the desktop app shows for updates (they come from Windows and macOS), and the browser's own password-saving and autofill pop-ups.

## Tests

- `npm test`: unit tests, including `tests/order-core.test.js` (the helpers) and numbering of website orders in `tests/store.test.js`.
- `NODE_PATH=$(npm root -g) npm run test:e2e`: browser tests, including `tests/e2e/customer.js` (full customer flow, WhatsApp opening when the save hangs or fails, the cut-off, phone and desktop layouts) and `tests/e2e/owner.js` (plan, publish, unpublish, copy, add and manage items, sign-in).
- `tests/rules/rules.test.js`: the security rules, including the website order checks. It needs Java and the Firestore emulator (see `docs/firebase-setup.md`). It was written together with the rules but could not be run in the environment where they were built, so run it once yourself, or check the cases in the console's Rules Playground.

## Not built yet

Online payment, food photos (items show a striped tile with a bow), a custom domain, Firebase App Check against spam, push notifications, delivery slots.

## One menu for biteFlow and the website

When you are signed in, biteFlow uses the same menu as the website:

- **Daily menu** (the button on the day bar) takes you to the owner page itself (`order/owner.html`), where you plan and publish the menus. Items you add there are what you pick from when taking an order in biteFlow, and items are shared both ways. The owner page has a **biteFlow** button (an arrow on a phone) at the top to go back.
- **New order** is now for a *day*. It starts on the day on the board and you can change it (the board then jumps to that day). The dropdown lists that day's menu first (with that day's prices and "sold out"), then the other items marked "not on menu". A day you haven't planned offers every item at its usual price. The order goes into that day's weekend, and biteFlow switches to that weekend.
- The first time you sign in after this update, your old weekend menus, Previous menu and anything already on an order are merged into the shared item list, once.
- Signed-out (local only) use keeps the old weekend menu.

## The order form and the owner link

- **The order form asks for the customer's name (required) and an optional note.** There is no phone box and nothing is remembered on the phone; the order arrives on WhatsApp from the customer's own number, and in biteFlow it shows as a Website order with the name on the card.
- **Owner page link:** an "Owner page" button appears at the top of the customer page only when the browser is already signed in to biteFlow (same address, so signing in to biteFlow on your phone is enough). Customers never see it, and the customer page has no sign-in of its own.

## The board is daily

biteFlow shows one day at a time. Use the arrows, the list under the date, or the calendar button to move between days. Order numbers restart at #1 each day; Orders, Total, Clear delivered and Export to Excel all cover the day on screen. Old orders keep their numbers.

## Sales for the day

- **biteFlow:** a panel under the day bar shows, for the day on the board: **Sold** (delivered orders), **To deliver** (new + ready) and **Day total**, with a **By item** list (quantity and value of each item, biggest first). It updates as you move cards.
- **Owner page:** the same figures for the day you are planning, in a **Sales this day** card at the top (press **Refresh** to pick up newer orders). Only the signed-in owner can read orders, so this never appears on the customer page.
- An order counts on the day it is *for*; older orders with no day count on the day they were made.

## Exporting totals

- **Export to Excel** (top right) saves the orders of the day on the board.
- **Export total items** (in the sales panel, in biteFlow and on the owner page; "Items" on a phone) saves each item and how many were ordered across every day: two columns, **Item** and **Quantity**, biggest first, with a **Total** row. Names and quantities only: no money, no customers, no individual orders. It opens in Excel (`amylicious-items-<today>.csv`).
- Buttons use one pink scheme on biteFlow, the owner page and the customer page: deep pink for the main action, light pink for the rest.
