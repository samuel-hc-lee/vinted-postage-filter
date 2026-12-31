# Postage Filter for Vinted Australia

A Chrome extension that shows the shipping cost on vinted.com.au search results and
dims items over your limit.

**Before you use it:** Vinted's terms ban unauthorised external software tools and
scraping. Using this carries a risk to your Vinted account. Use it at your own risk.

## Install
The extension is the folder called `vinted-postage-filter` in your home folder. Keep it
there: Chrome loads it from that folder, so moving or deleting it breaks the extension.

1. Open Chrome, type `chrome://extensions` in the address bar and press Enter.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `vinted-postage-filter` folder. On a Mac,
   press Cmd+Shift+H in the file window to jump to your home folder.
4. Open or refresh a search on vinted.com.au. There is a new **Shipping** filter next to **Price**.

## After an update
When the files in the folder change, Chrome does not use them until you do both:

1. In `chrome://extensions`, click the round reload icon on the extension's card.
2. Refresh **every** open Vinted tab.

## Use
On a Vinted search page, click **Shipping**, next to **Price**:

- **Maximum**: items with shipping over this amount are dimmed. The limit starts at $10.
  Clear the box for no limit.
- **Free shipping only**: dims every item that isn't free. "From $0.00" items are dimmed too,
  unless the next switch is on.
- **Count "from $0.00" as free**: when on, those items are never dimmed. When off, as it is to
  start with, they go by their usual price.
- **Slow mode**: checks at most 30 items a minute instead of 70, 4 at a time instead of 12,
  and only items on your screen, so prices take longer to appear. If more than 30 were
  checked just before you turn it on, the next ones wait up to a minute. It asks Vinted for
  less, but Vinted publishes no safe number, so it can't promise your account is safe.
- **Show shipping prices**: turns everything off and on.

The extension's icon in Chrome's toolbar has the same settings. To keep it in view, click
the puzzle piece in the toolbar, then the pin next to **Postage Filter**.

Shipping appears under each item's price. Items on your screen are checked first, normally
in a second or two, then the next few rows so they are ready when you scroll. Vinted limits
how many prices it will give out, so the extension checks at most 70 items a minute. If you
scroll past that, cards say **Waiting to check shipping** for up to a minute.

| Under the price | Meaning |
| --- | --- |
| **Shipping $…**, then **$… total** | The shipping price, then Vinted's "incl." price (item plus buyer fee) plus shipping. A guide, not a promise of what checkout will charge. |
| **Shipping from $0.00**, **usually $…** | Vinted offers $0.00 on at least one delivery option. The second price is before Vinted's discount, and other options may cost about that. Your limit is compared with the second price, unless **Count "from $0.00" as free** is on. |
| **Free shipping** | No shipping cost. |
| **Pick-up only** | The seller does not post it. |
| **Shipping unknown** | The price could not be read. |
| **Waiting to check shipping** | This minute's checks are used up. It carries on by itself. |
| **Shipping not checked** | It couldn't be loaded, or checks are paused (see below). |

- Your limit is compared with **shipping only**, not the total.
- Vinted can show a different shipping price once you log in. The extension forgets its saved
  prices and checks again when you log in or out.
- **Pick-up only** and **Shipping unknown** items are never dimmed.
- To see a dimmed item clearly, point at it with the mouse or move to it with the Tab key.
- Prices are remembered for up to 24 hours ("from $0.00" and free ones for 1 hour), so they
  can be a little out of date. Open the item to check before you buy.

## If it says paused
It pauses by itself instead of carrying on when something is wrong. Click **Shipping paused**
to see why.

- **Vinted asked us to slow down or refused a lookup:** wait a few minutes, then press
  **Try again**. This stops every Vinted tab, and it stays stopped after a refresh or
  restarting Chrome until you press **Try again**. If it happens again, leave it for
  longer or turn the filter off.
- **Couldn't read shipping 3 times in a row:** Vinted may have changed its page. Try
  again later. If it keeps happening, the extension needs updating.
- **Couldn't reach Vinted:** check your internet connection, then press **Try again**.
- **Chrome couldn't save the filter's data:** free up some disk space, then press
  **Try again**.

## Remove it
In `chrome://extensions`, click **Remove** on the extension's card. After that you can
delete the `vinted-postage-filter` folder.

## For developers
- No build step. `core.js` is the pure logic, `lookup.js` does the fetching, storage,
  pacing and stopping, `bar.js` draws the Shipping filter, `popup.*` the toolbar
  popup, and `content.js` with `style.css`
  handles the cards.
- Prices come from `api.edge.vinted.com.au/pricing/public/api/v1/items/<id>/services`, the
  address Vinted's own pages use. It is not documented, so Vinted can change it any time.
- Up to 12 lookups run at once, at most 70 in any minute across all tabs (4 and 30 in slow mode), and none start
  while the tab is hidden. Vinted was seen to refuse (429 "Rate limit exceeded") after about
  90 in 4 seconds. Lookups stop on a 403, 429 or 503 response, or after three failures in a row.
- Saved prices and settings stay in this browser.
- Tests: `node --test`.
- Mock search page: `node demo/server.js`, then open http://localhost:8931/catalog
  (`?scenario=blocked`, `?scenario=unreadable` or `?scenario=offline`).
