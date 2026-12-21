# Ethrayi

Split restaurant bills without doing arithmetic.

> **The web app in [`web/`](web/README.md) is now the product** — sign in with ChatGPT, snap the bill, your ChatGPT does the split. The native iOS app below is frozen.

Native iOS, offline, SwiftUI.

Two ways in, one result:

- **Pre-order** — jot down who ordered what while you're ordering, scan the bill afterwards, and the app matches the two together.
- **Receipt-first** — just scan the bill. The app extracts every line and hands you placeholders to assign them to.

## Project layout

```
Ethrayi.xcodeproj
Ethrayi/
  EthrayiApp.swift        App entry + tab shell
  Models/
    People.swift          Person, PeopleGroup, Participant
    BillSession.swift     PreOrderItem, ReceiptItem, ReceiptCharge, Receipt, BillSession
  Core/
    Money.swift           Integer-paise currency type
    Allocator.swift       Exact proportional distribution (largest remainder)
    BillCalculator.swift  Session → per-person bills
    FuzzyMatch.swift      Dish-name similarity
    OrderMatcher.swift    Pre-orders → receipt lines
    MenuMemory.swift      Per-restaurant learned aliases and prices
    ReceiptParser.swift   OCR text → dishes, taxes, total (constraint-solved)
    ReceiptDate.swift     The bill's printed date/time → meal name
    ReceiptScanner.swift  Vision OCR driver
    ReceiptLineStitcher.swift  Baseline row grouping (median-anchored)
    ReceiptDeskew.swift   Rectangle detection + perspective correction
    ReceiptCamera.swift   AVFoundation capture
    AppStore.swift        Local JSON persistence
  UI/                     One file per screen + AppTheme.swift
Tests/main.swift          Core verification suite
Scripts/run-core-tests.sh
```

The Xcode target uses a file-system-synchronized group, so new files under `Ethrayi/` are picked up automatically — no `.pbxproj` edits needed. `Tests/` and `Scripts/` sit outside it and are not part of the app.

## The money rules

Everything financial is an `Int` count of paise. No `Double` touches a currency value anywhere in the codebase.

1. **Items.** A line's total is split across the people sharing it by weight. `[a: 1]` gives it all to `a`; `[a: 1, b: 1]` halves it; `[a: 2, b: 1]` gives `a` two thirds.
2. **Charges.** GST, CGST, SGST, VAT, service charge, packaging, tips and discounts are distributed **proportionally to each person's food subtotal** — never split equally.
3. **Unassigned food** forms its own bucket and carries its own share of tax, so leaving a dish unclaimed never silently inflates anyone else's total.
4. **Inclusive vs exclusive tax.** Indian restaurants do both: some quote pre-tax prices and add GST at the bottom, others quote tax-inclusive menu prices and print the tax purely as a disclosure. The printed grand total settles it with no user input — if it equals the items subtotal, the tax is already inside the prices and is displayed but never added again; if it equals subtotal + tax, the tax is added. A toggle on the Bill screen overrides the detection for bills with no printed total.
5. **Reconciliation.** If the printed grand total disagrees with our arithmetic (restaurants round), the difference is distributed the same way and shown explicitly as an adjustment.

Distribution uses the largest-remainder method, so `allocate(amount, weights).sum() == amount` holds for every input — including negative amounts (discounts) and all-zero weights. The result is deterministic: ties break on index, and iteration order never depends on dictionary hashing.

## Running the core tests

```bash
./Scripts/run-core-tests.sh
```

Covers exact allocation, currency parsing/formatting, dish matching (positive *and* negative cases), receipt parsing across two column layouts, the full spec worked example, unassigned items, shared dishes, the receipt-first flow, and 400 randomized bills asserting that per-person totals always sum to the receipt exactly.

## Building

Requires Xcode with an iOS 18+ SDK and a simulator runtime installed.

```bash
xcodebuild -project Ethrayi.xcodeproj -scheme Ethrayi -destination 'platform=iOS Simulator,name=iPhone 16' build
```

To type-check without a simulator runtime:

```bash
swiftc -typecheck -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -target arm64-apple-ios18.0-simulator -swift-version 6 $(find Ethrayi -name '*.swift')
```

## Notes

- Data lives in a single JSON file in Application Support, written atomically and debounced. Nothing leaves the device.
- OCR is `VNRecognizeTextRequest` behind a custom AVFoundation camera. The photo is deskewed by rectangle detection first, then fragments are stitched into visual rows by median baseline before parsing, so two-column and four-column bills both work and the same photo always parses the same way.
- The parser does not assume a column order: it infers which figure is quantity, rate and amount from which permutation satisfies `rate × qty == amount`. The printed grand total is then used as a constraint to repair OCR decimal slips, and anything that still won't add up is surfaced as a visible "Not recognised" line rather than silently dropped.
- Dish matching is fuzzy (Jaro-Winkler + token-set + containment + abbreviation subsequence) and backed by per-restaurant memory, so shop codes like `TSLS TEA` learn to mean "Normal Tea" after you correct them once.
- Receipt parsing is heuristic by necessity; every extracted value stays editable on the Bill screen.
- Deployment target is iOS 18.0 (uses the modern `TabView`/`Tab` API and `@Observable`).
- History is titled by restaurant with the meal underneath. The meal is named from the time printed **on the bill** (04–11 Breakfast, 11–16 Lunch, 16–18 Evening Tea, 18–04 Dinner), falling back to when the split was started only if the bill prints no time.
- Summary cards can be shared as rendered receipt images (overview or one per person) or as plain text.
