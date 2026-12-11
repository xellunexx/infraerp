# Changelog

## 2026-12-11 — Трите документа, пакет 5: остатъкът по „Логистика“ и „Договор и Финанси“ (решения 19–27)
- **Task:** everything in the three attached documents must be fact, live and working on the VM. This package closes what the third check (`recheck.json`, `open58.txt`) left partial or open. The defaults are decisions 19–27 of `ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md`; the operator said not to ask.
- **5a — Logistics:**
  - **Late (L2-71/91/92):** one rule in `orderPhase`. A road delay inside the deadline, a passed deadline with a stale arrival, and a ready order waiting for payment are judged there. The calendar, the list and the reminders add nothing of their own.
  - **Advance anchor (L1-57/58/59/60/64):** the order counts from the booked advance date; a corrected advance date moves the terms.
  - **Procurement (L1-14/24/43/45):** the status label, the „rest“ row of the КС positions no live order holds, a cancelled order, „Поръчано от Технически“, and a supplier change that carries the КС lines (event `project_line.supplier_changed`, calendar label by the new supplier).
  - **Decision 22 (L1-34):** an order is never set „Доставена“ by hand (400). „Доставено на обект“ comes only from the trip's ППП.
  - **Trip papers (L2-57/68/18/26):** the order's rest, the courier office, the freight text, and the cargo line of letter 2 („2 палети, размери 120×80×150 см, 340 кг бруто, 2.5 м³“).
  - **Decision 27 (PAUSE):** Logistics sees the contract's PAUSE on the card and in the list. A departure during a PAUSE answers 409 `needs_confirm:'pause'`; with `confirm_pause:true` it goes, and the audit records `pause_confirmed`.
  - **Calendar:** the unordered rest is a grey „Не е поръчано (остатък)“ row after the supplier's order row (L1-36). A supplier is green only when every КС position is ordered and on site. The real delivery falls back to the latest ППП of a trip that brings goods to the site, not a return. One live trip folds into its supplier row; a split's trips stay points of their own, each with the date and state of the Доставки list (`deliveryState`), never red from a planned date alone (L2-93).
  - **Decision 26 (L2-88):** an order delivered in full marks its activities „стоката е на обекта“.
  - **Decision 23 (L1-73):** the interim letter names the stage (name, amount, due date). Finance gets the link to the contract, Logistics to the order (`/logistics?tab=orders&focus=id`).
  - The logistics progress falls back to the order's ready date when there is no arrival.
- **5b — Contract and finance:**
  - **Decision 19 (C1-02):** `ensureWorkingDaysUnsigned` (db.js) runs once at start, guarded by the setting `contracts_working_days_unsigned`. It moves an unsigned (draft / review / approved) calendar-day contract with no typed dates and no booked income to working days, with an audit row (module `sync`). Expected on live: CTR-0002 and CTR-0004. An unsigned contract may switch to working days in any status before signing; a signed one keeps its unit. The select says „Календарни дни (стар начин — сменете на работни дни)“ before signing.
  - **C1-01 / C34-66/97 — the activities in working days:** `dateSchedule` lays the linear schedule out on the work calendar (weekends and holidays skipped). `redateSchedule` runs for calendar-day contracts too. It moves each untouched row with its baseline by the working-day delta; a row moved by hand keeps its dates. Past the montage window it warns once: `schedule.exceeds_window` → Technical, „Дейностите излизат след срока за монтаж“.
  - **C1-47:** an unsigned contract shows its internal delivery days.
  - **C1-61 (decision 18):** an interim whose grace (3 working days from sending) is still running at Ден 0 does not hold. Unpaid when the grace ends, it holds from the next working day until paid.
  - **C1-21:** card 4 counts the shift only from a PAUSE. A pinned or annex date is never a pause shift.
  - **UNCOV:** the interim due date is 5 working days before a pinned delivery deadline.
  - **Decision 24 (C1-72/77):** Accounting corrects a signed stage's net or gross by hand. A gross below the net is refused; non-finance users get 403. Each correction keeps the formula value, who, when and why (`term_overrides`, entity `contract_payment`) and shows beside the cell: „по формула X · ръчно от Y на Z“. A new net drops the gross trace (the gross follows the VAT rule again).
  - **Decision 25 (C34-16):** an invoice tied to a proforma is a document, not money (`NOT_PF_INVOICE`, payments.js). It is not counted as received in the plan, the proforma state or the project money, and the similar-payment guard skips it. The form offers it as „Клиент (фактура)“, status „Задължение“. A 409 „similar“ asks before booking a second payment.
  - **C1-34:** the date confirmed from the contract file corrects `signed_on` after signing too, with the trace „поправена от …“.
  - **Decision 21 (C34-91/95):** an annex on a calendar-day contract writes the typed dates (delivery deadline, montage start and end). A moved start keeps the montage length; a new length moves the end from the start. The dates it replaced stay on the annex for the marker „било“. The activities follow the new window.
  - **C34-98/99:** every date an annex of days moves carries its marker (production end, delivery start, interim due too). Each day term names its annex with the days before. A value annex marks each re-split stage with its amount and % before. Annex pins say „било <date>“.
  - **C34-03:** card 2 and the schedule say what the plan splits on when work is billed on its own proforma.
  - **C34-90:** a Section А annex with no reading gets „Въведи условията ръчно“ — the same window, empty, the same approval. The reading link goes to the annex card on the contract screen.
  - **C1-03:** the annexes sit in zone 4, below Section А | Б, which are side by side.
  - **C1-19:** card 4 of a calendar-day contract shows its range, or „до“ the typed end before the advance starts the count (one end rule: `contractEnd`).
  - **Decision 20 (C1-MISSED-1):** `ContractCards.tsx` is the one component of the five zone-1 cards. The contract screen and the object page both use it. „Спешност“ is now „Специфика по изпълнението на обекта“, with the object's notes above the urgency.
- **Old tests that held a superseded rule (each updated with its point):**
  - `contract_terms_guards`: the lapsed grace now holds (C1-61); a pin is no shift (C1-21).
  - `contract_screen_lifecycle`: the calendar option text (decision 19).
  - `logistics` / `logistics_spec_p3`: no manual „delivered“ (decision 22).
  - `technical`: activities start on a working day (C1-01).
  - `contract_spec_p2`: the КС line is in the order (L1-36).
- **Measured:**
  - New tests: `logistics_spec_p5` 7/7 (before: 0/7), `contract_spec_p5` 5/5 (before: 0/3 of the first three), `contract_terms` 9/9 (before: 6/9).
  - Contract, annex, payment, sign and urgency files: 241 tests, 229 pass, 4 fail before the test updates above. After them: 28/28 on the failing files, calendar and logistics.
  - `web` tsc clean; `npm run build` ok.
  - Browser, temp seeded server:
    - The calendar-day contract shows „до 24.03.2027 г.“, the „било“ markers (1.03 → 15.03, 3.04 → 24.03, 6200 → 7200, the stage amounts), „Въведи условията ръчно“, and the annexes under Section А | Б.
    - The object page shows the five cards and „Специфика по изпълнението на обекта“.
    - CTR-2026-005 shows the corrected gross with „по формула 6338,40 EUR · ръчно от Админ …“.
  - Full suite: 513 tests, 503 pass, 2 fail, 8 todo. The two (`phase1`, `tamnia3` т.8) expected the activities in calendar days; C1-01 lays them out in working days (weekend skipped; 3 March is a holiday). Updated: 9/9.
- **Independent review before deploy (workflow `wf_406a3f68`, 5 reviewers + 5 verifiers, read-only).** It confirmed about 30 defects in the new code. Each fix targets the rule, not the case:
  - **Contract terms:**
    - **CS0/CS7:** a stage's hand-amount trace keeps the engine formula value. A re-sent gross that does not change keeps Accounting's trace and reason.
    - **CS1:** a value annex that re-splits a stage supersedes that stage's hand amount and gross.
    - **CS2/CS3/CS6:** an annex marker sits only on the dates the annex actually moved. Pinned dates are applied first, then the dates are compared. „било“ is the date before approval.
    - **CS5:** a day term typed by hand after its annex loses the annex marker.
    - **CS8:** an annex that ends the montage before it starts is refused at apply (`typedAnnexDates`).
    - **U0:** the delivery deadline, card 4 and the contract end of a calendar-day contract read the annex-agreed typed dates (`annexTypedDates`, `calendarTerm(c, payments, typed)`), not the formula.
  - **CS4/SD1 (decision 19):** moving an unsigned contract to working days re-states its text at once, both by the one-time migration and by a person. An approved contract gets a new version; a draft gets its appendices rewritten. Приложение №3 then counts working days, not the typed calendar dates. The migration moved from `db.js` to `domain.js` and runs from `createApp`.
  - **SD0 (C1-01):** the schedule is laid out in working days, so it is measured in them too. „Дни“, people per day, quantity per day, the planned % and the variance report's planned days now count working days (`workdaysIn`). The Gantt leaves the weekend and holiday days of an activity without people.
  - **SD2/SD3:** the signing date from a file must be a real day (31.02 and month 13 are refused; they gave 500 on the contract and the calendar). It is also refused when it would end the montage before its start (`montageInversion`, the same rule as the contract route).
  - **Money (decision 25):**
    - **M0:** „Същото като“ an invoice no longer voids the bank payment into it. The report becomes the invoice's payment, so the money stays and is counted once. The button says „Плаща фактура TXN-…“.
    - **M0:** an invoice on a proforma is no candidate for „the same transfer“.
    - **M3:** the Ledger KPI „Приходи (платени)“ does not count an invoice on a proforma as money.
    - **M1:** the „Клиент (фактура) / Задължение“ proposal is made on a new row only. „Платено“ returns when the kind moves to a money kind.
    - **M2:** a gross typed together with a changed net is kept.
  - **Logistics:**
    - **L0 (L2-93):** an order trip that has not left is not red from its release date or a formula arrival. Its own date counts once it leaves or has its own arrival.
    - **L5:** a road delay belongs to the trip that reported it. The other trips keep their own arrival, and the delay is superseded when that trip arrives.
    - **L1:** „Доставчици x/y“ counts only the suppliers the lane shows.
    - **L2:** a PAUSE that has not begun holds no trip, on the card or in the calendar.
    - **L3:** the interim letter names the due date zone 3 shows (the engine's date; a hand-set date wins).
    - **L8:** orders whose letter went out before the Logistics copy got its own kind get no second copy.
    - **L4/L6:** the Deliveries list shows the PAUSE, and its „На път“ button asks for the PAUSE confirmation like the card.
    - **L7 (decision 26):** „стоката е на обекта“ means the ordered quantity is delivered in full, not the whole КС quantity.
  - **Screens:**
    - **U1:** a newly uploaded annex shows at once, and the `#annexes` anchor always exists.
    - **U2:** the object page's cards reload with the object.
    - **U3:** the days unit select is locked without write rights.
    - **U4:** the annex window's „Сега“ reads the typed dates of a calendar-day contract.
    - **U5:** the execution notes are shown once.
  - **Kept as defaults** (listed in the report):
    - CS9: a PAUSE after a lapsed grace restarts the delivery from the lift („камионът не тръгва неплатен“).
    - A change request cannot send a trip during a PAUSE; Logistics sends it from the card with the confirmation.
- **Measured, review fixes:**
  - New and extended tests:
    - `payments` (M0/M3).
    - `logistics_spec_p5` (L0/L1/L7, L2, L3/L8).
    - `technical` (SD0).
    - `sign_evidence_lane` (SD2).
    - `contract_spec_p5` (CS4/SD1, CS8, CS5, U0).
  - On a copy with the fixes reverted: 45/52, 7 fail. With the fixes: 52/52.
  - CS0/CS1/CS2/CS3/CS6/CS7, L4/L5/L6 and U1–U5 have no test of their own: their before→after is not measured. The existing annex, stage and logistics tests pass with them.
  - `web` tsc clean; `npm run build` ok.
  - Old test holding a superseded rule: `extra_work` „linear schedule“ expected a hand-set 01.12–20.12 activity in calendar days (20 days, 2.87 people, 28.7 м/day). By C1-01 + SD0 it is 14 working days, 4.1 people and 41 м/day. Updated: 3/3.
  - Browser, temp seeded server: U4 — the annex window on the calendar-day contract shows „Сега“ 15.03.2027 г. for the montage start (before the fix it read only `d.terms`, which a calendar contract does not have, so „—“).
  - Full suite with the review fixes: 516 tests, 507 pass, 1 fail, 8 todo. The one fail is the `extra_work` calendar-day expectation above, updated after the run (3/3).

## 2026-12-11 — Указания „Логистика“: доставки, картон А–Д, ППП, 7-те статуса, връзка с договора (пакет 4 от „всичко от прикачените файлове“)
- **Task:** the Logistics document must be fact, live and working on the VM. This covers the deliveries part. The defaults are decisions 9, 10, 11, 12 and 13 of `ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md`; the rest follows gaps.json (L2-03…95, L1-05/37/45/69/79/81).
- **The illness:**
  - A delivery was read in three shapes: the list (`delivView`), the project card, and the read-only card. Each recomputed status and dates on its own in the browser.
  - The arrival on the road was typed by hand and never fed back into the order, the calendar or the contract.
  - The order folder was copied into the delivery (L1-81).
  - A 100 % prepaid order had no „final paid“ date, so it never released its goods (L2-03).
  - Switching to deferred payment after „Готово“ did not release the goods either (L2-04).
- **One delivery view (`deliveryOut`, routes_logistics.js)**, used by the list, the project card, the new `GET /api/deliveries/:id` and every write. It returns:
  - Positions with Поз. N, ordered qty, qty in other trips and what is left (L2-55/56). The summary falls back to the КС description when there is no catalogue product (L2-09) and prints a whole quantity as „×2“.
  - The order's terms, the road delay, and the contract's delivery deadline, interim payment and readiness letter (L2-19/20/21).
  - Risk against the deadline, with machinery booked for the trip (L2-43).
  - Order files by reference (block Д „От поръчката“) next to the delivery's own files.
  - One of the 7 statuses: „Търси се превоз / Бланки“, „Планирана“ (manual), „На път / В транзит“, „Доставено на обект“, „Отменено“, „Забавено / Просрочено“.
  - One date with its kind: „Прогноза“, „Очаквана“ or „Реална (ППП)“ (L2-28).
- **The trip (editDelivery):**
  - New columns `storage_notes, parking_notes, gross_kg, volume_m3, transport_by, transport_days`.
  - The transformation copies the site's storage and parking notes, the order's transport days, and who carries the goods: Logistics if any КС position is Logistics' or ticked for transport, else the supplier (L2-15/16/44/50).
  - Departure + transport days (working or calendar, by the order) gives the arrival unless typed (L2-52).
  - A carrier, the freight (not needed when the supplier carries it) and a departure that has come put the trip „На път“ on save (L2-82).
  - A supplier's trip is closed only by its ППП with the date (400 otherwise). A manual trip set „delivered“ without a date takes today (L2-86).
  - The trip's arrival is the order's expected arrival, for the order, the calendar and the risk (L2-83).
- **Prepaid and deferred (L2-03/04):**
  - `orderDates`: an advance equal to the whole total is the final payment too.
  - The order PATCH runs the transformation, so „Отложено плащане / разрешение“ after „Готово“ releases the goods at once.
- **ППП:**
  - Uploading an „act“ to a delivery with `ppp_date` closes it through the delivery's write path in the same transaction. It needs Logistics write (L2-84).
  - Decision 9 (L2-85): a contract ППП in Section А names the deliveries it closes.
    - `GET /api/projects/:pid/open-deliveries` lists the trips on the road.
    - Both the manual date and the confirm of a read date take `delivery_ids`. The picker is in ContractDocuments.
    - Nothing closes by guess.
- **Decision 11 (L1-37/L2-89):** a supply-only contract's final payment runs from the delivery ППП. This is the confirmed Section А ППП, else the latest ППП once every live order of the КС is on site (`deliveryPppOf` in terms.js). Until then it runs from the delivery deadline.
- **Road delay (L2-54/91/94):**
  - `POST /api/deliveries/:id/road-delay {new_date, reason}` pins the order's arrival (term override `road_delay`, with history) and moves the trip.
  - It tells Technical and Logistics and shifts the montage when needed.
  - The card shows the red banner.
- **Decision 10 (L1-69):** a producer delay (`/delay`) or a road delay moves only the internal plan (`server/montage_shift.js`). Montage rows of the order's КС positions that start on or before the arrival move to the working day after it, keeping their working-day length, through the schedule-item editor (audit, history). Technical gets „Монтажът е преместен в линейния график…“ with a note that the contract dates are not touched.
- **Decision 12:** a ready order waiting for the final payment is „В производство (готово — чака плащане)“. The calendar keeps its yellow (spec ч.5 т.1).
- **Decision 13 (L1-05):**
  - A delivery typed by hand carries warehouse stock („От склад до обект“), a return or other goods.
  - An order's goods travel only once the order is released; refused with 400 before that.
  - A second trip of the same order is origin `split` with „Поръчка X — частичен курс“ (L2-57). The card's „Създай 2-ра частична доставка“ sends the remaining quantity.
- **Notices:**
  - The order is on site in full: `supplier_order.delivered` → Technical and brigadier, „монтажът може да започне“ (L2-88).
  - Arrival past the deadline: once, to Technical and Logistics (L2-94).
  - The first time an order is late: one task for Contracts, „Уведоми клиента и подготви анекс за срока“, with dedupe `annex:<order>` (L2-95).
  - New event labels and routes are in human.js and routing.js.
- **Calendar (L2-93):** calendar-day contracts get the supplier rows too, held against their typed delivery deadline.
- **Screens:**
  - Logistics → Доставки columns: Доставка / Поръчка, Позиции „N поз. (M бр.)“, Превозвач / Навло (or „Транспорт от доставчик (вкл.)“, „(отд. ф-ра)“), Тръгване or „Чака товарене“, „Очаквана / Реална“ with its kind, the server status, and Действия.
  - The delivery card is now the edit surface (`web/src/pages/logistics/DeliveryCard.tsx`): title with the order, Обект | Доставчик, status select, link to the order, specifics banner (L1-79), Блок А–Д.
    - Блок А: site and cargo, plus „Заяви / Резервирай разтоварваща техника →“.
    - Блок Б: transport, deadlines, interim payment, readiness letter, risk, „Отчети забава на пътя“.
    - Блок В: positions, Поръчано / В този курс.
    - Блок Г: letters.
    - Блок Д: documents in two groups, plus ППП upload with its date.
  - A manual delivery keeps the small form. A trip of an order has no status buttons in the list: its card drives it.
- **Engine fix found by the new test:** `on()` in core.js queued a second handler of the same (type, name) on every `createApp`. In one test process the first, stale copy was bound to a closed database, so the payment-triggered transformation never ran in a later test. A (type, name) pair is now one handler; a new registration replaces the old. Production registers once, so its behaviour is unchanged.
- **Tests:**
  - New `test/logistics_spec_p4.test.mjs` (9 tests). Before the change 0/8 passed; after, 9/9 pass.
  - `calendar_statuses` takes the decision-12 label.
  - `order_transform` now asserts the order file is listed by reference, not copied.
  - Targeted 27 sibling files: 105 tests, 104 pass. The one fail was the old copy assertion, now updated.
  - Full suite (before the last summary/carrier text fix): 500 tests, 492 pass, 0 fail, 8 todo (before package 4: 491 / 483 / 0 / 8). After that fix the 7 delivery/order files were run again: 26 / 26 pass.
- **Browser (temp seeded server, CTR-2026-005 example + a new object):**
  - The list showed the 7 statuses with the date kind.
  - The DL-SO-EX-3 card showed deadline 05.01.2027, expected 06.01.2027, interim paid 29.12, readiness 30.12 and the risk badge. A road delay to 12.01.2027 from the card showed the red banner and moved the list date.
  - In the DLV-0001 card, carrier + 450 € + departure 11.12.2026 saved as „На път / В транзит“ with the arrival 17.12.2026 (4 working days).
  - The project card listed the trip with 17.12.2026 „Очаквана“.
  - No console errors.
  - Not clicked in the browser: the ППП file upload and the machinery booking (no file picker or assets in the pane). Both are measured by the server tests.

## 2026-12-11 — Указания „Логистика“: поръчки към доставчици, регистър на доставчиците, Технически р-л (пакет 3 от „всичко от прикачените файлове“)
- **Task:** the second document (Logistics) must be fact, live and working on the VM. The defaults are decisions 7, 8, 10, 14, 15 and 18 of `ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md`. Package 4 (deliveries, statuses, ППП) comes next.
- **The illness:** three places built an order's terms each on their own: the Orders list (`supplierOrderView`, the old formula), `soOut` and the reminders sweep. The Orders screen kept the old ready date after a producer delay. The forecast while the advance waits showed nowhere. Day 0 and the deadline were read differently. Now `orderTermsOf(db, order, today)` (calc.js) is the one source. The list, the modal, the object tab, the calendar and the reminders all read it.
- **Order terms (calc.js `orderTerms`):**
  - Decision 7: the booked-advance day is production day 1 when it is a working day (02.12 + 15 р.д. = 22.12; signal 11.12). New setting `order_day0_convention` = 'B'. It is separate from the contract's `terms_day0_convention`.
  - Decision 8: risk is measured against the contract's delivery deadline (`orderDeadlineOf`: `delivery_deadline`, else the contract end). It replaces `contractEndOf`.
  - `forecast_arrival` = the rolling ready forecast + transport. `at_risk` when the expected or the forecast arrival passes the deadline.
  - Expected arrival with final-payment release: the goods leave on the later of the final payment and the ready date, unless release is deferred.
  - The booked-advance date can be corrected. Finance only, with a reason: `POST /api/supplier-orders/:id/advance-date` → a pinned term override with history (L1-57). Event `supplier_order.advance_date_corrected` → Accounting, Logistics.
- **One status machine:**
  - `orderPhase`: a delivered order is never late (L1-28/36). A producer delay before shipping is red (decision 10, L1-70).
  - The Accounting Orders tab shows the same phase label and red badge as the object tab and the calendar (L1-34).
  - Decision 10's move of the internal montage plan is not done here (Package 4).
- **Supplier register (decisions 14 and 15, L1-08/10/41/42/43):**
  - Logistics → tab „Доставчици“: list, new, edit, deactivate.
  - New `PATCH /api/suppliers/:id`: a rename carries to the open orders and products.
  - `GET /api/suppliers?all=1` lists inactive rows too.
  - `SupplierSelect` everywhere a supplier is chosen: КС column, order form, product form. It has „+ Нов доставчик“ in place. The order form lists the КС suppliers first.
  - No free text: an order needs `supplier_id` from the register. A text `supplier` without an id is refused with „Изберете доставчик от регистъра…“.
  - Products carry `supplier_id` (new column). An older product keeps its typed name until someone picks a register row.
  - At offer confirm the product's supplier is copied to the КС line (by id, else by an exact register name).
  - A supplier change on an order notifies Technical and Logistics (`supplier_order.supplier_changed`, L1-44).
  - A КС line ordered in full refuses a supplier change; it is changed on its order (L1-12).
- **Order form** (moved to `web/src/pages/logistics/OrderForm.tsx`; Accounting re-exports it). Sections „ПОЗИЦИИ В ПОРЪЧКАТА“, „ФИНАНСИ И ПРОИЗВОДСТВО“ and „УСЛОВИЕ ЗА ЕКСПЕДИЦИЯ И ДОКУМЕНТИ“ (L1-82):
  - Choosing a supplier loads its КС lines with remaining quantity as tick rows: „Поз. N“, „Ост: r/c“, „Поръчвам“ (L1-46/47/48). It asks before replacing rows the user edited.
  - „+ Добави друга позиция от КС“ (L1-49).
  - A group order from ticked КС lines keeps those lines (L1-18). Ticked lines without a supplier take the one chosen in the form.
  - Amounts say EUR без ДДС. The advance % is bound both ways (L1-52/53/54).
  - Read-only terms: booked advance (with any correction), ready date „Авто“ or the forecast, expected arrival vs the deadline with a risk badge, the 7-wd signal alert, the delay history (L1-56/60/64/74).
  - „Отчети забава от производител“ with a date and reason. The old prompt button in the list is gone (L1-66).
  - Documents of the order (offer, proforma, confirmed order) upload to the order (L1-80).
- **Orders list:** new column „Позиции от КС“ (L1-50). Readiness comes from the terms: after a delay it is the new date marked „забава от производител“; while the advance waits it is the forecast marked „прогноза — чака аванс“ (L1-60/67/68).
- **Signals (reminders.js):**
  - Waiting for the advance while the forecast arrival passes the delivery deadline → one red notice to Accounting, `advance_wait_past_deadline` (L1-61).
  - The 7-wd interim-payment letter links to the contract (`/contracts/<id>`) and names the payment schedule of the contract (L1-73).
- **Transport task (L1-16):** ticking „Транспорт от Логистика“ creates the task „Организирай транспорт: …“ for Logistics, due on the order's ready date. Without an order it says „няма поръчка“. The sweep refreshes the due date. Unticking closes the task with a note.
- **Technical р-л (L1-11/13/14/29):**
  - New tab „КС и доставчици“ in the Technical project screen: who supplies each КС position (it reads the same record Logistics changes) and the status.
  - A card with the positions Technical orders itself. Tick, then „Поръчай“ opens the order form.
  - An order whose lines are all `order_owner = 'technical'` (or made by a technical user) is `owner_dept = 'technical'` → „Поръчано от Технически“.
- **Object tab „Доставки“ (L1-22/24/30/31):** the section is the supplier table: one row per order („Поз. 1, 2“ and descriptions), owner, status („В производство (край 22.12)“, „… (ППП)“), and one date with its kind (Реална / Очаквана / Прогноза). The text-only card is gone. The real date comes only from a delivered ППП.
- **Tests:**
  - New `test/logistics_spec_p3.test.mjs`, 9 tests. On the old code 9/9 failed; on the new code 9/9 pass.
  - `test/helpers.mjs`: `supplierId(client, name)`.
  - Free-text suppliers in older tests now use a register row: date_gate, finance_ledger, logistics, payments, scope, supplier_order_items, slack_routing, contract_spec_p2, tamnia3.
  - Expected values changed by the decisions: order_terms and contract_working_days (day 0 = decision 7); contract_example_ctr (SO-EX-3 is late against the 05.01 delivery deadline = decision 8); logistics (the goods leave after the final payment).
- **Live data before deploy (read-only):** suppliers 0, products with a typed supplier 0, КС lines with a supplier 0, transport ticks 2. No data is converted.
- **Measured:** full suite 491 tests: 483 pass, 0 fail, 8 todo (the known reader TODOs). Targeted runs before it: 43 files 188 tests → 6 fails, all fixed; then 51/51. Web: tsc clean, build ok. Browser on a temp seeded server: register tab, „+ Нов доставчик“ from the order form (picked at once), КС lines loaded on supplier choice (Ост: 120/120 м²), advance 30% of 9600 = 2880 bound, technical order from the Technical tab → „Поръчано от Технически“ 120-120-0, object tab rows „Поз. 1, 2 · В производство (край 22.12) · 31.12.2026 Очаквана“, no console errors.

## 2026-12-11 — Заданието „Договор и Финанси“: екранът на договора по зони 1–4 (пакет 2 от „всичко от прикачените файлове“)
- **Task:** the operator's three documents must be fact, live and working on the VM, with no questions asked („нищо не ме питай“). The defaults are the 18 decisions in `ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md`. Package 1 („ТЪмния 7“) is above. This package closes the gaps of the contract screen.
- **Zone 1 (the five cards):**
  - The cards stay in sight while the screen scrolls (C1-05). The document scrolls while `main.content` (overflow: auto) is the sticky container, so `position: sticky` never engaged. Once the cards leave the top, the same cards show in a bar fixed over the content column (IntersectionObserver). The global style is untouched.
  - Card 2 is the agreed value with the approved annexes (`contract_value`, decision 5). It shows the annex marker „… · било …“ (C1-13).
  - Card 5 lists „Р-л обект“, Бригадир and „Счетоводство“: the new `projects.accountant_id`, chosen in the project card's „Отговорници“ and notified like the others (C1-25).
  - The project card's „Срок на договора“ is the contract's card 4, so one term shows on both screens (C1-23).
  - „Специални условия“ is an operational note, editable after submit and kept out of the versions (decision 4, C1-27).
- **Zone 2 („ПАРАМЕТРИ И СРОКОВЕ НА ДОГОВОРА“):**
  - New contracts count working days. `days_unit: 'calendar'` is refused, and the option shows only on an older calendar-day contract (decision 1, C1-02).
  - The contract number is `CTR-ГГГГ-NNN`, per year (decision 2, C1-15).
  - „Предмет – кратко описание“ is always there and is offered from Чл. 1 of the contract in Section А (fact `subject_text`, C1-17).
  - „Дата на сключване“ says where the date came from: Section А, or typed at signing (C1-34).
  - Column А (production and delivery) and column Б (montage) sit side by side. A supply-only contract keeps column А (C1-40/46).
  - New rows „Начало на производството“ and „Начало на доставката“. A hand-set start carries its end (C1-71).
  - „Вътрешен срок за доставка“ shows the automatic value.
  - An annex no longer pins the dates it moves, so a later ПАУЗА or a hand-set Ден 0 still moves them. Each moved date carries the marker „по Анекс №… · било …“ (C1-60), and the move is announced old → new.
  - The annex window takes dates the annex names (delivery deadline, montage start and end), pinned with the annex as their source (C34-91). The annex card moved from the project card into the contract screen.
- **Zone 3 (payment schedule):**
  - The column is „Документ от счетоводство (Проформа / Фактура)“ and shows the document's own value with VAT (C34-15).
  - After a value annex each stage's % is its new share, adding up to 100, with one notice per stage (decision 17, C34-96).
  - Accounting's incoming payment can name its proforma (C34-16).
- **Zone 4 (calendar):**
  - „Подписан“ comes from the signed contract in Section А. While the paper is not back and the advance is paid, it is not shown (C34-46). A contract file after signing is evidence only: confirmed, it does not move the signing date.
  - Payments use zone 3's state and colour (paid, partial in orange with the rest, overdue, upcoming). A stage with no date names its rule instead of „+N без дата“ (C34-75/76/77).
  - Deliveries:
    - One sub-row per supplier of the КС, with what it delivers. „Не е поръчано“ shows until an order exists. Statuses use the spec's colours: grey, blue, yellow (ready, waits for transport or ПАУЗА), purple (on the road), green, red. A click opens the order in Logistics (C34-58…63).
    - The header shows the deadline and the real delivery from the ППП of Section А, green on time and red late, with „Доставчици: x/y доставени“ (C34-55/56/57).
    - The ППП date can be typed by hand on a ППП file (C34-83).
  - Activities is „Дейности (Приложение 1 / Оферта)“ with „Поз. N“. An item is red („Просрочено“) only after the montage end while below 100 % (C34-64/70).
  - An equipment line with montage labour is an activity (decision 16, C34-65). The activities nobody moved follow the montage window when Ден 0 moves (C34-66).
- **Section А / Б:** Word (.doc/.docx) and PDF only. A page image is refused; a scan goes in as a PDF and is read by OCR (C34-80, spec ч.6).
- **Logistics:** a new supplier order counts production in working days, as in the logistics spec („Срок за производство (работни дни)“). Orders written before keep calendar days.
- **Tests:**
  - New `test/contract_spec_p2.test.mjs` (8 tests). On 7f76d91, the first 7 fail (7/7 measured) and all pass after.
  - Updated to the new rules:
    - The calendar-day contract tests use `calendarDays(t)`, and the calendar-day order tests use the new `calendarOrders(t)`.
    - annex_terms step 4: no pin, a marker.
    - calendar_statuses: ready → yellow.
    - document_reading: an image is refused.
    - sign_evidence_lane: evidence after signing.
    - payment_schedule: the document's gross.
    - annex_unit: the date fields.
    - The example seed carries the Section А signing fact.
- **Measured:**
  - Full suite (`node --test --test-concurrency=1 test/*.test.mjs`): tests 482, pass 473, fail 1, todo 8 (the known TODOs), 236 s. The one failure was `contract_screen_lifecycle` reading the old calendar option from the source; its assertion was updated to the new rule and the file re-run: 6/6 pass.
  - The new `contract_spec_p2.test.mjs` on 7f76d91 (a temporary worktree): its first 7 tests fail; on this code all 8 pass.
  - `npx tsc --noEmit -p web`: clean. `npm run build`: built.
  - Browser, 1440 px, a temp server with the CTR-2026-005 example: card 5 „Счетоводство: acc1“; columns А/Б side by side; „Начало на производството 2.12.2026“, „Начало на доставката 31.12.2026“; deliveries header „Реална доставка (ППП) 04.01“ in green, „Доставчици: 2/4 доставени“; a КС supplier with no order „Не е поръчано“; activities „Поз. 1 Мини пчела M01“; payments with EUR. After scrolling, the five cards stay on top (first try with position: sticky did not stick — found and replaced). The project card's „Срок на договора“ reads 1.12.2026 – 1.02.2027 like card 4. No console errors.
  - Live DB, read-only, before deploy: `term_overrides` kind annex 0 (no pins to migrate), contracts 6 all `calendar` (kept), supplier orders 0.
- **Not done in this package (next):** logistics orders and suppliers (package 3) and deliveries, statuses and ППП per delivery (package 4).

## 2026-12-11 — „ТЪмния 7“: бележки с история, нощувки и втори адрес в „Клиент и обект“, клиенти-общини с много лица, длъжност в офертата, транспорт като сума, настилки в м²
- **Task:** the operator attached „ТЪмния 7“ (11 points) with the contract and logistics specs: „всичко от прикачените файлове да е факт, живо и работещо“, „нищо не ме питай“. Open choices were decided by default and written down in `ДИЗАЙН-ТРИТЕ-ДОКУМЕНТА-2026-12-11.md`. This entry is package 1 of 4.
- **т.1/7 — notes with their history, by category:**
  - New table `project_notes`. Notes are only appended, never edited or deleted, so the list is the history.
  - A „Бележки“ card in „Клиент и обект“ with a category filter. Each note also goes on the timeline (`project.note_added`, timeline only).
  - Categories come from the setting `note_categories` („Настройки → Фирма и параметри“). The default is „Общи, Изпълнение“ until the operator gives his own (т.7: „ще ги дадем на следващ етап“).
- **т.6 — an execution note stays with the element:**
  - A note on a КС line keeps the line's element: the СМР type, else the product, else the code, else the description (`elementKey`).
  - Every later project with the same element shows the note on that line, marked „от PRJ-…“.
  - The brigade (progress write) may add these notes.
- **т.5 — „Изпълнение“ shows the КС like „КС и рецепти“:** one КС table serves both tabs (number, picture, tech note, offer origin, materials, done and %). In „Изпълнение“ it adds the column „Бележки по изпълнение“.
- **т.2/4 — stays on the site card:**
  - `accommodations` gains `location` and `phone`. „Място“ is now „Хотел“ in Счетоводство, Финанси and the change requests.
  - A new read route `/api/projects/:id/accommodations` uses the project's rights. Price and payment are hidden without „Финанси“.
  - A „Нощувки“ card in „Клиент и обект“.
- **т.3 — a second address:**
  - `projects.alt_address`, `alt_address_kind` (обект/склад/друго), `alt_latitude` and `alt_longitude`.
  - Coordinates must come both or none, in range. A map link.
  - A change counts as „Променени данни на обекта“.
- **т.8 — a title after „На вниманието на“:**
  - `offer_versions.attention_title`, in the new-offer dialog and in the offer head.
  - Printed, in the Excel and in the export as „Иван Петров – КМЕТ“ (`attentionOf`, one reader for all three). A new version keeps it.
  - Picking one of the client's contacts fills the name and the position.
- **т.9 — clients:**
  - Kinds `municipality` and `other`, checked on the server.
  - New table `customer_contacts` (name, position, phone, e-mail), one write path (`server/contacts.js`) used by Клиенти and by the site card.
  - The old flat fields stay equal to the first contact, so older readers keep working.
  - Clients saved before this get their one contact copied once (`backfillContacts`).
- **т.10 — transport as one sum:**
  - `offer_lines.delivery_total`. When it is typed, per unit = sum ÷ quantity: in `pricing.js` (`deliveryPerUnit`) and in the editor.
  - The per-unit figure is stored for the Excel. A new version copies the sum.
  - In the sheet, „Σ дост.“ is now an input. Typing one figure clears the other.
- **т.11 — surfacings in м²:**
  - A catalogue item enters the offer with its template's unit. Without a template, the categories in the setting `surface_categories` (default `flooring`) come in м². Everything else comes in pieces (`catalogUnits`). Before this, every catalogue item came in as „бр.“.
  - A line that says „настилк…“ and is not in м² gets a marker and shows in the check before sending.
  - **ADHOC — needs operator approval:**
    - The padel templates priced the court's turf as „1 бр × 2530“. It is now „200 м² × 12,65“ (a court is 10 × 20 m), so the line total is the same.
    - This ran once, behind the setting `migr_padel_turf_m2` (`padelTurfInSquareMetres`).
    - To undo: edit the line in the template.
- **Verified:**
  - `test/tumnia7.test.mjs`: 8 tests. All 8 failed on the old code and pass now.
  - The full suite, tsc and the build pass.
  - Browser at 1440 px on a temp server:
    - Notes added and filtered.
    - An execution note from project 1 shows on project 2's line.
    - Stays with hotel, location and phone.
    - The second address with a map link.
    - The client form with 3 contacts saved.
    - The offer head shows „Длъжност: КМЕТ“. Print: „Иван Петров – КМЕТ“.
    - Transport sum 120 at quantity 10 gives 12 per unit.
    - A surfacing in „бр.“ is flagged. A catalogue surfacing is in м².
    - No console errors.

## 2026-12-11 — Договорът в екрана: четецът на анекси — само отворени числа (решение); Word се чете в отделна нишка
- **Cause:** the reader of 12-10 still gave a number the term of the words near it. The second review found 18 wrong readings in both directions (wrong proposals and real terms lost), and three rounds of word lists did not converge. Operator choice „А — познати форми“ (`ДИЗАЙН-ЧЕТЕЦ-ПОЗНАТИ-ФОРМИ-2026-12-10.md`), with the one extra form „се удължава / се намалява до N“.
- **Fix — the reader proposes only from known forms (`routes_brigade.js annexTerms`, `partsOf`):**
  - Proposed only when the whole sentence (or a table row) is a known form:
    - „Срокът за ‹монтаж | производство и доставка | изработка и доставка› [по чл./т. …] се променя / се изменя [и става] / става / е [на / до] N работни дни“;
    - „… се удължава / се намалява до N работни дни“;
    - „… от N1 … на N2 работни дни“ → N2;
    - a table row of one term cell and one number cell, under no column header or under „Срок“ / „Нов срок“ / „Срок за изпълнение (работни дни)“ (`TERM_HEAD`); under „Удължение“, „Досегашен срок“ or any other header → open;
    - „(Общата) стойност(та) на / по договора става / се променя на / е X евро [(словом)] без ДДС“.
  - Digits and their words in brackets must agree („25 (тридесет)“ → open).
  - Every other count of working days and every euro amount comes **open** with its words (`_open`): old values, extensions, prices with ДДС, penalties, header columns („Срок (работни дни)“ over „25“), labels („Срок за монтаж (работни дни): 25“), loose spellings (раб. дни, р.д., хил., „,-“). Nothing plainly present disappears; a person removes a row with ✕.
  - „Доставка“ or „производство“ alone is no term (the mapping is undecided) → open.
  - No count after a clause or list reference (т./чл./ал./№, „3. Срокът…“); no amount glued to a letter or a class code (м3, C25/30); arrows and check boxes are no part of a number.
  - Line joins: an unfinished line runs on into the next (also into a lettered or numbered list, but not under a heading in capitals); a table row runs on into a qualifier row or paragraph („при условие че …“). Their numbers come open with the words of all the lines.
  - The words of an open row are the text around the number, at most 300 characters, whole words; table cells shown „ | “.
- **Fix — Word text (`server/docx.js` new, `server/docx_worker.js` new, `server/docread.js`):**
  - Only shown text: nothing deleted, moved away, in a fallback, hidden by a run or by a style (`styles.xml`, basedOn chains). A deleted or moved paragraph mark runs the paragraph on.
  - Boundaries: a paragraph, a break or a table row = a new line; a cell = a tab; a tab inside a paragraph, a cell's own paragraphs and a nested table = U+2028, a break inside a line. „Позиция 3⇥120 евро“ is no longer 3 120 евро.
  - A floating text box is read after the body, one line after another (no blank line between boxes); it no longer stands between a sentence and its condition. Where it was anchored a mark stays (U+2029): a known form on that line comes open, since the box may qualify it. A box inline in a line (`wp:inline`, a fill-in) is read in its line.
  - A merged cell (`gridSpan`) keeps the table's columns; an empty last cell is a cell; an empty `<w:p/>` ends a paragraph.
  - Symbols: the Symbol and Wingdings fonts are mapped (€, ×, ≤, check boxes, bullets); any other symbol is a break, not U+FFFD.
  - The reading runs in a worker thread (256 MB heap, 20 s). document.xml is capped at 32 MB inflated, styles.xml at 4 MB, nesting at 512 levels. Over a cap → no text, manual entry. A hostile .docx no longer holds or kills the server.
  - At most `min(4, cores/2)` workers read at once; up to 16 uploads wait (the wait counts in the 20 s); any more → manual entry (`docxLoad()` reports the load).
- **readProposal:** an annex text over 200 000 characters, or a reading with more than 1 000 open numbers → manual entry. What a document is stays as the seventh round left it (an annex by „анекс“ in its first 400 characters; else the kind its head names first). The eighth round's title-line rule was undone by the ninth check (see below).
- **Adversarial checks; every confirmed defect fixed with a test that failed first:**
  - Fifth review wf_33b7c541 (8 agents; 41 findings, 28 confirmed) → `test/annex_reader_review5.test.mjs`.
  - Sixth review wf_7e15bec2 (8 agents; 35 findings, 27 confirmed) → `test/annex_reader_review6.test.mjs`.
  - Seventh review wf_5f362733 (10 agents; 48 confirmed, 1 refuted) → `test/annex_reader_review7.test.mjs`:
    - Word: crashes and long pauses (nested and unclosed text boxes, 4 M open tags, a deflate bomb, a 10 M-tag styles.xml, a stray pPr) → the worker, the caps, the depth limit.
    - Speed: the header-table loop was quadratic (16.8 KB docx → 6 s) and header words were copied unbounded into every row (out of memory) → linear and bounded.
    - Wrong proposals: a header naming an extension (#1), digits that disagree with their words (#2), a lettered condition list (#32), a table followed by a condition paragraph (#33), a text box between a sentence and its condition (#40), a moved-away paragraph (#43).
    - Regressions of the sixth round: loose day counts across a line, „25-те работни дни“, which number owns a currency sign, Wingdings, false days from a clause, a phone, hours.
    - The document kind by its title (an ordinary contract that mentions the ППП was read as a ППП).
  - Eighth review wf_3c220bf8 (27 confirmed, 0 refuted) → `test/annex_reader_review8.test.mjs` (16 tests):
    - Speed: the words allowed before „работен ден“ backtracked exponentially (an 81-character line held the thread 31 s); the words of each open row searched to the end of the text for a space (quadratic, up to 10.7 s) → a count before „работен ден“ is refused only when a word between names a unit or a frequency of its own (`NOT_DAY`: всеки, час, бригада, лева, евро, души, човека, работници, смяна, пъти); the search stays in the row's window.
    - Tables: the header is decided cell by cell (a year, a date, „м2“, „20%“, „Приложение 1“ in a title no longer make it a data row and let the extension column be proposed); the table-row form needs a header of the row's own columns titled as the term; a row of words only keeps the header above it; a row label must be closed by its unit and never overrides the header's title; under a days title only days are read (no weeks, years, crews); a term row followed by a non-term row with a count comes open whatever the case (Word capitalises cells); header-read numbers show the rows run on with them.
    - Amounts: read whole after „/“ and a times sign („/2 760,00“, „24х12,00“); a label's value keeps its cents; a range after a days label („25 – 30“) comes open instead of being dropped.
    - Run-on: Word's own list marks (➢ ■ ✓) and a capital after a mark or a dash no longer cut a condition off its term; a term line with no stop before a line of text comes open; „а) Срокът …“ after a table stays a known form. (Numbered items under a title in words or a dated line were kept known forms too; the ninth check undid that.)
    - What a document is: its own title line — undone by the ninth check.
    - Word: see the text boxes, `gridSpan`, `<w:p/>` and the worker limit above.
  - Ninth check wf_91008e5a-12b (8 agents; 26 confirmed, 1 refuted) → `test/annex_reader_review9.test.mjs` (8 tests). 11 of the 26 were regressions of the eighth round, now fixed by class:
    - Table rows: the eighth round **replaced** the seventh round's join reason instead of adding to it. A merged term cell over a condition in words, a count in words or no count left the term proposed. Now a next row joins when its term cell is empty or runs on (seventh round), or when it holds a count, in the term's own column too (eighth round).
    - Value cells: a value had to start its cell. „максимум 30“, „не повече от 30“, „общо 25“, „+5“ made the row a header and the counts below were lost. Now a cell is a value when it holds a number that is no part of a title (a date, a year, a percent, a digit glued to letters, a reference) — `TITLE_NUMBERS`.
    - A merged title (`gridSpan`) now titles every column it spans, not only the first.
    - Lists: a line with no digit was taken for a title, so a numbered list under „В случай на неблагоприятни условия“ was proposed. Now a numbered item after an open line (or a line ending in a year's „г.“) runs on. The cost: the first item under a title in words („Срокове за изпълнение“) now comes open.
    - Kind of document: the title-line rule read „РАМКОВ ДОГОВОР“ and a contract that speaks of „готовност“ as a readiness letter, and „ДВУСТРАНЕН ПРИЕМО-ПРЕДАВАТЕЛЕН ПРОТОКОЛ“ as a contract. It also offered more letters' first dates (the outgoing number's or the contract's) as readiness dates a person could confirm. Both rules are back to the seventh round. A letter read as a contract is harmless: a contract's date is confirmed only from a file of the kind „Договор“ (`signingEvidence`). The illness stays, as in the seventh round: the date offered is the text's FIRST date (tenth check K1 below).
    - Word: a floating box's table ran on as more rows of the body's last table. Now a blank line stands between two stories when both meet at a table row.
    - Clock hours „8 – 17 ч“, „17:30 ч.“, „17 h“ and a dashed phone after a days label are no count.
  - Tenth check wf_c42ccd55-de3 (6 agents: 3 finders, 3 verifiers that reran every input against now and the seventh round): 22 findings, 0 refuted. **Not fixed — the fix loop stopped here** (the debugging canon: after repeated failed fixes, the approach goes to the operator). Ten rounds of review have each found about twenty new defects, and each round's fixes traded one class for another. The ten cases where the reader is now **worse than the seventh round** are pinned as `todo` tests in `test/annex_reader_review10.test.mjs` (they report, they do not fail the suite):
    - From the ninth-check fixes: **T2** a lettered condition row in capitals („а) При лошо време | срокът спира да тече“) does not join → the term is proposed; **T3** a data row whose only number is a date, a percent or a year („Доставка | | 01.02.2027“, „Аванс | 30%“) replaces the header → the counts and amounts below are lost.
    - From the eighth round: **T1** a sub-header under a merged „Срок“ („удължение“, „по договора“) is ignored → the extension or the old term is proposed; **T4** a column title overrides a row's own unit label → an amount is lost, a count of days is read as euro; **T5** under a days title „30 календарни дни“, „30 к.д.“, „30 раб.“ are lost; **sentences-10-1** a line with no stop drops out of the „one term, two values“ check → the second value is proposed alone; **sentences-10-3** Word's empty `<w:p/>` between a condition and its list cuts it off → proposed; **sentences-10-8** „25 частично“, „25 ч. АР“ after a days label are taken for clock hours → lost; **K2** an inline letterhead box is now read first, so its outgoing-number date becomes the letter's readiness date, and an annex whose letterhead pushes „анекс“ past 400 characters goes to manual; **D2** a text box anchored inside a number cuts it („2[box]5“ → 5, „1[box]200,00“ → €200).
    - In a class a ninth-check fix claims, missed (seventh round equally wrong): **K1** a letter headed „ОТНОСНО: Уведомление за готовност по Договор …“ offers its outgoing number's date as its readiness date, even when its kind is chosen at upload — a confirmed readiness date lifts the pause and moves the contract's dates; a numbered item after a condition ending in a comma, or after „год.“ / „2027г.“, or in capitals, does not run on; a capitalised condition cell with no digit; a repeated sub-header; the blank line between box and body tables turns some continued tables into proposals.
    - Older gaps (seventh round equally wrong): a condition ending in „:“; a condition in capitals; range and footnote cells („25 – 30“, „30*“); a box anchored in a neighbouring paragraph; a readiness letter or act that cites its annex is read as an annex.
- **Tests changed because the behaviour they asserted is gone (not regressions):**
  - `annex_reader_review5`: a text box is read after the body, not after its paragraph; no blank line before it; its anchor leaves U+2029.
  - `annex_reader_review6`: 400 unclosed tags are still read; 30 000 now give no text, fast (the depth cap).
  - `annex_reader_review7`: the anchor marks in the box texts; a term whose paragraph anchors a box comes open.
  - `annex_reader_review` (first): „Срок за монтаж | 25 работни дни“ followed by „Доставка | 10 работни дни“ — 25 now comes open (a row that names no term may qualify the term above; the reader cannot tell an activity from a condition).
  - `annex_reader_review8`: the first item under „Срокове за изпълнение“ or under „към Договор № 15 от 01.10.2026 г.“ now comes open (ninth check). The two tests of the title-line kind rule are marked `todo`: they wait on the operator's decision to read a document's date from a known form.
- **Measured:**
  - Full suite on the final code: 463 tests, 451 pass, 0 fail, 12 todo (2 in `annex_reader_review8`, 10 in `annex_reader_review10`), 150 s. Before the tenth-check todo tests: 453 tests, 451 pass, 0 fail, 2 todo. Targeted (annex, contract, plan, payments, documents): 243 tests, 241 pass, 0 fail, 2 todo. `tsc --noEmit -p web` clean; `npm run build` OK.
  - Failing first: the 8 `annex_reader_review9` tests were run red on the code before the ninth-check fixes (8/8 failed), then green. The 10 `annex_reader_review10` todo tests reproduce their defects on the final code (10/10 not ok as todo).
  - Reader speed on 24 heavy inputs (22 of 196–312 KB, two of 800 and 860 KB; best of 3): all ≤ 342 ms. The eighth review's crafted inputs took 1.6 / 5.1 / 10.6 s in the seventh round and take 47 / 110 / 134 ms now; the new ninth-check patterns (`TITLE_NUMBERS`, `HOURS_AFTER`, the merged-title fill) take ≤ 104 ms on 300 KB inputs built against them.
  - 47 sample .docx files, seventh round vs now: 4 read differently, all from the eighth round's Word changes (empty last cells kept as tabs; a text box anchored in a term's line opens it; an inline box is read in its line; a merged sub-row opens its term).
  - Nothing is committed, merged or deployed.
- **Known, not fixed — the silent-loss tail (operator decision: a wider net, a screen that marks every number, or freeze the reader):**
  - A new term sharing its unit with a following number („на 30 (вместо 20) работни дни“, „25 + 10 работни дни“): only one number comes open.
  - Day counts only in words („десет работни дни“) or hyphenated „ра-⏎ботни“.
  - A KSS: total rows merged across columns; a section row resets the money header; a currency column between two number columns (the percent takes the sign).
  - The currency inside bracket words („8 700,00 (осем хиляди … евро) без ДДС“); „2 300, 00 евро“ read as 0; labels „в евро без ДДС:“ and „(евро) без ДДС:“.
- **Known, not fixed — older gaps the ninth check found (also in the seventh round; they wait on the same operator decision):**
  - Word: a tracked-deleted table row still leaves an empty row (it cuts a term row off its qualifier → proposed); a box anchored in a table's header row does not stop the row form; frames (`framePr`) and floating tables (`tblpPr`) are read in place; footnotes and endnotes are not read (their numbers are lost); a picture or object between two numbers glues them („3[img]120,00“ → €3120); a tab between a label and its number loses the number.
  - Tables: a column title that starts with a number is read as a value; a section row („I. | ДЕМОНТАЖНИ РАБОТИ“) replaces the header; a days cell „25 – 30“, „25*“ or „25 (40 при лошо време)“ is lost.
  - Sentences: an unfinished line looks only at its next line — a blank line or a table between, or the second and later items of a list under a condition, leave a conditional term proposed; a known form that quotes the old wording („Досегашна редакция“, „…която гласи:“) proposes the old term; 2'760,00 → €760, „24 бр.х1 200,00“ → €200.
  - Kind of document (the seventh round's rule, restored): a letter that cites its annex is read as an annex — its known forms are proposed as annex terms (a person still confirms the rows and the Manager approves the annex before anything changes); a readiness letter that names its contract first is read as a contract (its date cannot be confirmed as a signing date; the readiness date is typed by hand); „ДОПЪЛНИТЕЛНО СПОРАЗУМЕНИЕ“ is read as a contract, its terms lost.
  - A merged column title over sub-columns (ninth check „tables-6“) is fixed by the merged-title change above.
- **Decision 11.12.2026 — „Само отворени числа“ (operator; design `ДИЗАЙН-ЧЕТЕЦ-САМО-ОТВОРЕНИ-2026-12-11.md`):** the reader keeps reading the numbers and their words, but it never chooses which term a number is. Ten review rounds had each found some twenty new wrong choices.
  - **The gate is the one place a reading becomes rows for a person:** `web/src/pages/contract/annexReview.ts reviewRows`. Every row now starts with „Поле“ empty („— кой срок? —“), whatever the reading holds: a known form, an open number, or a reading stored in the older shape with no `_src`/`_open`. The value is still filled in: a count of days; a known form's new amount. An open amount (a change, „увеличава с 2 500,00 евро“) still starts with no value.
  - „Потвърди и приложи“ already refused a row with no field („Ред N: изберете кой срок е …“). It now refuses a known form too, until a person chooses. The apply route still takes only the person's rows, and the Manager still approves. Nothing on the server changed: no API, DB or rights change.
  - The window's text (`ProjectCard.tsx`) says what every row is: a number from the annex with its words. Choose the field it changes, or remove the row with ✕; add a missed number with „+ ред“.
  - `annexTerms` keeps its known forms. Its comment says they only fill in the value.
  - Tenth check: the four wrong-term findings (T1, T2, sentences-10-1, sentences-10-3) now reach a person as numbers with no field. `test/annex_open_only.test.mjs` (3 tests, run red on the code before the change: 3/3 failed) checks them at the window, and they were removed from the todo list in `annex_reader_review10`. Still todo there: the numbers that are lost (T3, T4, T5, sentences-10-8, D2) and the letter dates (K1, K2). A person adds a lost number with „+ ред“. The letter date is a separate decision.
  - Tests changed because the behaviour they asserted is gone: `annex_review` — the known form and the older reading now open with „Поле“ empty.
  - **Adversarial check wf_d0be9cdd-83a (4 agents: 2 finders — every path a reading takes, the window as a person uses it — and 2 verifiers that reran each finding): 11 findings.**
    - Confirmed, from this change: a stale comment in `AnnexTermsCard` (fixed), and no CHANGELOG entry yet (this one).
    - Confirmed, left open by this change: **the „Одит“ tab** shows the stored reading raw — „fact_proposed … value: {"install_days":24,"total_net":27910.02,…}“. That is the reader's known-form field, shown to a person (`routes_brigade.js` audit `fact_proposed`; `human.js` has no label for that action and prints the value as is). Not fixed: it waits on the operator.
    - Pre-existing, made wider: **the unit is lost on the row.** The reader knows whether a number is days or euro, but the window lets a person put an amount into a days field, or days into the value. The server checks only the 2000-day cap. Reproduced: „Общата стойност … става 1 500,00 евро“ → „Срок за монтаж“ → apply 200 → approve 200 → `install_days` = 1500. This held before for every open number. Now it holds for the known forms too, since their field is no longer preset. Not fixed: limiting the menu by unit is a partial choice by the reader, so it waits on the operator. → decided 11.12.2026: „Пази мярката“, below.
    - Pre-existing, not changed: the generic fact route (`POST /api/document-facts/:id/confirm` with a date) closes an annex reading without a person seeing its numbers (API only; no screen offers it). An annex with nothing to apply (every row removed, or a signed copy saved as version 2 of an applied annex) cannot be closed from a screen. Rows with the same words cannot be told apart, and the refusal names them only „Ред N“.
    - Refuted: older-shape readings with no words (none exist live: a read-only copy of the 11.12 nightly backup had 0 `document_facts` and 0 annex documents; the copy was deleted); the wording „кой срок“ on an amount row (the design's own wording, and open amounts already had it).
  - **Measured:** full suite 462 tests, 454 pass, 0 fail, 8 todo (2 in `annex_reader_review8`, 6 in `annex_reader_review10`), EXIT 0, 307 s (run while the browser check and the agents ran). `tsc --noEmit -p web` OK; `npm run build` OK. Browser at 1440 px on a temp server with test data (a signed contract, an annex .docx of 2 known forms, an open count, a table and a tabbed price): the window opened with 6 rows, all „— кой срок? —“, values 25 / 6820 / 30 / 24 / 5 / empty, each with its words. „Потвърди и приложи“ refused: „Ред 1: изберете кой срок е 25 („Срокът за монтаж се променя на 25 работни дни.“) — или махнете реда …“. After choosing two fields („Сега“ showed 19 and 6200,00 EUR) and removing four rows, it applied: „Анекс към CTR-0001 — Срок за монтаж, раб. дни: 19 → 25 · Стойност без ДДС: 6200 → 6820“, „чака одобрение“. No console errors.
- **Decision 11.12.2026 — „Пази мярката“ (operator, after the check above):** a read row keeps the unit it was read with — a known form's by its key (four terms = days, `total_net` = money), an open number's by `days`/`money`. The menu offers only the fields of that unit (`annexReview.ts fieldsFor`, `ProjectCard.tsx`); „Потвърди и приложи“ refuses a field of another unit („Ред N: 1500 е сума — не може да е „Срок за монтаж, раб. дни“. Изберете друго поле или махнете реда с ✕.“). A row a person adds („+ ред“) has no unit and may take any field. The field is still the person's choice. Server unchanged.
  - Failing first: `test/annex_unit.test.mjs` (3 tests) ran red on the code before the change, 3/3, then green.
  - Browser at 1440 px (temp server, test data): the days rows 25 / 30 / 24 / 5 offered the four terms, the amount rows 6820 / 120 offered only „Стойност без ДДС“, an added row offered all five. Choosing three fields and removing the rest applied „Срок за монтаж 19 → 25 · Стойност без ДДС 6200 → 6820 · Производство и доставка 20 → 24“, „чака одобрение“. No console errors.
  - Full suite: 465 tests, 457 pass, 0 fail, 8 todo, EXIT 0 (296 s). `tsc` OK, `npm run build` OK.
  - **Adversarial check wf_896a744d-f8f (4 agents, 10 findings) — the premise „the reader is sure of the unit“ does not hold everywhere:**
    - Confirmed, made worse by this change: **in a table the reader can take a number's unit from a title or a label in a neighbouring cell** (`routes_brigade.js` header loop: a title that does not close keeps the previous label; an empty header cell takes the title on its left). „Срок за монтаж, работни дни | 25 | Стойност в евро без ДДС | 1500“ reads 1500 as days; „Стойност (евро без ДДС) | 8 700,00 | 25“ under an empty header reads 25 as money. Before, a person could choose the right field; now the menu hides it and „Потвърди и приложи“ refuses it. The only way is ✕ and „+ ред“, which loses the row's words. **Waits on the operator** (not fixed: fixing the reader's table logic is the loop stopped above). → decided 11.12.2026: „Друга мярка“ в менюто, below.
    - Pre-existing, the reader unchanged — the number is no term and no value, so ✕ is right before and after: a rate per working day („Неустойка (евро на работен ден): 150“) read as days; hours, workers and brigades „… през работни дни“ read as days; „6 евро прозорца“ read as money.
    - Pre-existing: the server has no unit check — `apply {install_days: 1500}` is accepted and approved (direct API, or a tab still on the old bundle). The payload `{field: number}` cannot carry the row's unit; a „+ ред“ row and the contract edit reach the same result anyway.
    - Pre-existing nit: an amount row's placeholder and its empty-field refusal still say „кой срок“.
    - Confirmed: no CHANGELOG entry and the design note still said „чака решение“ — this entry and the design note now record it.
- **Decision 11.12.2026 — „Друга мярка“ в менюто (operator, after the check above):** every read row's menu ends with „друга мярка…“ (`annexReview.ts menuOf`, `pick`, `OTHER_UNIT`; `ProjectCard.tsx` renders `menuOf(r)`, `onChange` → `pick`). Choosing it frees the row (`free`): no field yet, every field offered, the value, the words and the unit as read kept, no unit refusal. A row a person added has no „друга мярка…“. The window text says: „Менюто предлага полетата с мярката, с която числото е прочетено (дни или сума); ако мярката е сгрешена, изберете „друга мярка…“.“ The unit refusal now names „друга мярка…“ too.
  - Failing first: `annex_unit` test 4 ran red on the code before the change (1 of 4 failed), then green.
  - Browser at 1440 px (temp server, test data, the table row „Срок за монтаж, работни дни | 25 | Стойност в евро без ДДС | 1500“): the 1500 row (read as days) offered the four terms and „друга мярка…“. After choosing „друга мярка…“, 1500 and its words were kept and „Стойност без ДДС“ was offered. „Срок за монтаж 19 → 25 · Стойност без ДДС 6200 → 1500“ was applied, „чака одобрение“. No console errors.
  - Full suite: 466 tests, 458 pass, 0 fail, 8 todo, EXIT 0 (303 s). `tsc` OK, `npm run build` OK.
  - **Adversarial check wf_a5536888-682 (4 agents, 9 findings):**
    - Confirmed, from this change: **the keyboard frees a row without a deliberate choice.** On Windows a closed select changes its value on every arrow key. Measured in headless Chrome over the real `annexReview.ts` and the select as in `ProjectCard.tsx`: on the 1500 amount row, ↓ ↓ ↓ goes Стойност без ДДС → друга мярка… (row freed, shows „— кой срок? —“) → Срок за монтаж; „Потвърди и приложи“ sends `{install_days: 1500}`. On a days row one End frees it. Not measured on macOS or Firefox. **Not fixed: waits on the operator** (how to make the choice deliberate). → decided 11.12.2026: a button next to the menu, below.
    - Confirmed, from this change: **freeing is one way.** Picking the row's own-unit field again does not bind it back, and the unit refusal does not return; the screen does not show that a row is freed.
    - Pre-existing (the same under „Пази мярката“): a row whose unit was read wrong takes a term in one pick — its menu offers only terms. The comment in `annex_unit` that claimed „one wrong pick cannot“ was too wide; corrected.
    - Refuted: a field outside the list (the marker cannot be reached from the window; the server refuses unknown fields); the intro text hiding the unit (the menu shows it); the „кой срок“ wording (pre-existing nit, see above).
- **Decision 11.12.2026 — „друга мярка“ като бутон до менюто (operator, after the check above):** the menu holds only fields (`menuOf`); `OTHER_UNIT` and `pick` are gone. A read row has a button next to its menu (`unitButton`, `toggleUnit`). „друга мярка“ frees the row: every field, and a field already chosen stays. „мярката от текста“ (`aria-pressed`) binds it back: a field of the other unit is cleared and the unit refusal returns. Its title says what the number was read as. A row a person added has no button. The arrow keys in the menu can no longer free a row, a freed row can be bound back, and the button shows that a row is freed. Window text and refusal: „натиснете „друга мярка“ до менюто“.
  - Failing first: `annex_unit` test 4 (rewritten for the button) ran red on the menu-entry code (1 of 4 failed), then green.
  - Browser at 1440 px (temp server, the table row „… | 1500“ read as days): every read row showed „друга мярка“ next to its menu, and no menu held anything but fields. After pressing it on the 1500 row, it read „мярката от текста“ (pressed) and the menu offered „Стойност без ДДС“. Applied „Срок за монтаж 19 → 25 · Стойност без ДДС 6200 → 1500“, „чака одобрение“. No console errors.
  - No further agent check (operator, 11.12: finish today). Still open from the check above: a row whose unit was read wrong takes a term in one pick, because its menu offers only terms.
- **Live 11.12.2026 (operator: merge, push to GitHub, deploy today):** `main` fast-forwarded to 35114cd (da1bd38..35114cd) and pushed with `feat/contract-screen`. Deployed to the VM with `deploy-to-vm.ps1`; database snapshot `pre-deploy-20261211-113851.db`, integrity ok.
  - **Outage, about 2–3 minutes:** the new code imports `word-extractor`, `pdfjs-dist`, `tesseract.js` and `@napi-rs/canvas`. The deploy script copied `package.json` but never installed packages, so the service failed with `ERR_MODULE_NOT_FOUND: word-extractor` and restarted in a loop. `npm install --omit=dev` on the VM brought it back: `auth/state` 200 after 2 s.
  - **Root cause fixed in `deploy-to-vm.ps1` (outside git):** a new step „Dependencies“ between copying and restarting runs `npm install --omit=dev`, then `npm ls`. The deploy stops if either fails, before the restart.
  - Measured on a second full run: `DEPLOY_RESULT=OK commit 35114cd`; snapshot `pre-deploy-20261211-114042.db`; `contract_payments` 14 rows before and after. The public site serves `index-BQSVsLkp.js`, which contains the button „друга мярка“ / „мярката от текста“.

## 2026-12-10 — Договорът в екрана: графикът до подписа пази решения; четецът на анекси — пренаписан, чака решение за подхода
- **Cause (two illnesses, design `ДИЗАЙН-ГРАФИК-ДО-ПОДПИС-И-ЧЕТЕЦ-2026-12-10.md`, approved „Yes, both“):**
  - **The plan before signing stored amounts.** Every change of the value or the advance (a КС line, a change request in review, the advance field, sending) had to move the stored stages by hand (`planShape`/`planFollows`). Each new path was a new place to forget, and the third review found more: a removed held extra-work line came back into the plan (#1), and the annex check took another value than the approval (#4).
  - **The annex reader guessed.** It gave each number the term of the nearest word. The third review found 29 real wordings read wrong or not at all, and the review window could not move a number to another term, add one, or remove one.
- **Fix:**
  - **Plan = decisions, money = one rule (`payments.js planOf`):**
    - Before signing a stage stores only what a person decided: the advance is the contract's % (no amount), an interim its % or its amount (one, never both), the final nothing (it is the rest).
    - The money is worked out from the plan value at every read: advance = value × %; interim by % or by amount; no interim typed → the default `min(30, 100 − advance)%` signing always made; final = the rest, its gross the rest of the gross value.
    - Every reader before signing takes it (`stagesOf`): the contract view (`plan_virtual`, `plan_over`, `plan_vat`), the milestones, the proforma's stage, the terms and the calendar.
    - Signing writes exactly the plan the screen showed, once; it refuses a plan whose stages exceed the value. After signing nothing changed (Q2: Accounting corrects the amounts).
    - Saving refuses: a final % or amount („Окончателното плащане е остатъкът…“), an advance amount („Авансът се договаря като процент…“), an interim with both („…или процент, или сума…“).
    - `planShape`, `planFollows` and every call of them are gone (advance field, sending, КС line edit, change-request removal).
    - `server/plan.js`: `planValue` keeps a held extra-work line out of the plan after its removal (#1); `nextPlanTotal` gives the annex check the value the approval splits on (#4).
  - **The screen mirrors the rule (`schedulePlan.ts planOf`, `previewPlan`):** the advance amount and the final are read-only before signing; an interim takes a % or an amount, whichever was typed last, and shows the other worked out; the row says „по подразбиране“ / „остатъкът до договорната стойност“; a red warning when the stages exceed the value (saving a note still works). `test/plan_rule_mirror.test.mjs` holds the two copies of the rule together.
  - **Annex reader (`routes_brigade.js annexTerms`):**
    - Each number's own clause (to the last „, ; :“ before it, to the first „, ; :“ / „ и “ / „ а “ / „ като “ / line end / next number after it). Its term is looked for on its line in the clause, in the clause, on its line before it, in the sentence before it.
    - Exactly one kind of term → proposed. None, two kinds, a payment word, an extension („с 10“), or one term with two values → the number comes **open** („кой срок“ empty).
    - Old values are dropped („от 20 … на 25“, „вместо досегашните 20“). Reference points („от датата на доставката“, „след приключване на доставката“) are not terms.
    - Formats: „25 /двадесет и пет/“, „раб. дни“, „Инж.“, a dot before a small letter („т. 4.2. от“) ends no sentence; a line break ends one only before a list item. „изработка и доставка“ = производство и доставка.
    - Money: the new total only — an increase „с 2 500,00 евро“, a payment, two different totals come open; the price with ДДС and an old value are skipped; 27.910,02 and 1200 работни дни read whole.
    - Stored: the terms, `_src` (the words each term was read from) and `_open` (the open numbers with their words).
  - **The review window (`annexReview.ts`, `AnnexTermsCard`):** a field dropdown on every row, „Сега“, „По анекс“, „От текста“, ✕ and „+ ред“; apply refuses a read row with no field, one field twice and a field with no value. It opens the reading of the version the server applies (`annex_version`). Old readings open as before. → changed 2026-12-11 („Само отворени числа“): every row opens with „Поле“ empty. The apply route is unchanged. → 2026-12-11: every row opens with „Поле“ empty, and a read row offers only the fields of its unit.
  - **Adversarial review of this change (workflow wf_2e7be613, 8 agents) — confirmed defects fixed, each with a failing test first:**
    - **Plan (`test/plan_review_fixes.test.mjs`):**
      - P1: a signed contract with no advance row lost its advance on a note save. `saveStage` now takes the base from the contract's advance clause (% and value × %) when there is no row.
      - P2: unsaved schedule edits survived submit/approve/sign. The contract screen blocks those buttons while the schedule has unsaved edits, says so, and reopens the schedule on every status change.
      - P3: after signing Accounting could move dates and labels (against Q2). A money change needs finance rights, a date/note-of-term/label change needs contracts rights; the screen shows each role only its fields.
      - P4: a plan value of 0 never triggered „надхвърлят“. `planOf` now measures the over from what the stages owe when there is no rest (server and screen).
      - P5: an empty interim (no %, no amount) could be signed and then never removed. Signing refuses it by its name.
    - **Annex window (`test/annex_review_fixes.test.mjs`):**
      - A1: apply was not tied to the version opened. The window sends the version it read; the server refuses another („Файлът на анекса има по-нова версия…“).
      - A2: the dropdown let the internal production term exceed the agreed production-and-delivery term. One guard (`internalWithinDelivery`) now runs in the contract edit, the annex apply and the annex approval.
    - **Annex reader (`test/annex_reader_review.test.mjs`, ~70 new wordings):**
      - R1: the old value is dropped in every form („от 20 … става / до / на 25“, „досега 20“, „Досегашният … 20 … се заменя с 25“, numbers in words); a table of old and new comes open, never the old one proposed.
      - R2: an extension, a postponement or an addition („с десет (10)“, „със срок от 10“, „с още / допълнителни 10“, „се удължава 10“, „се добавят 10“, „се отлага за 10“) comes open; „на / до / става 25“ stays the new term.
      - R3: money is the new net value only when named as the contract's („стойността на / по договора“, „договорната цена“); an increase, the annex's own value, a part, a position, an advance, a penalty, a guarantee, a unit price come open.
      - R4: a price with ДДС is never the net value — „, с ДДС“, „вкл. ДДС“, „включително ДДС“, ДДС named before the amount, the two-line „без ДДС / с ДДС“ block.
      - R5: „евроцента“ is no amount.
      - R6: a joint term after the number („да извърши доставката и монтажа“) comes open.
      - R7: „демонтаж“ is not монтаж, „поддоставка“ is not доставка (they come open).
      - R8: payment words „превежда“, „издължава“ make the number a payment term (open).
      - R9: every open number shows its own words; every window is bounded, so a long table reads in linear time.
      - Found while fixing: a column title „Стар срок“ in a table no longer marks the cell under another title as old; a table row's „Обща стойност“ and „общата стойност на настоящия анекс“ are no contract value.
  - **Second adversarial review (workflow wf_13b28655, 10 agents; 23 confirmed, 4 refuted) — fixed outside the reader (`test/plan_annex_review2.test.mjs`):**
    - A plan value of 0: percents over 100 (advance 80 % + interim 30 %) signed with a final of −10 %, and a later annex made it a negative amount. `planOf` returns `overPct` (server and screen); signing refuses „…надхвърлят 100 % от договорната стойност с 10 %…“; the view has `plan_over_pct`.
    - The final is the rest in percent too (`100 − Σ`), so a signed plan adds up to exactly 100 %. Before, each % was rounded on its own (10 / 1.62 / 88.39 = 100.01), and the screen then refused every amount correction by Accounting.
    - One wording for the stages over the value, in the currency of the settings: `overText` on the server (the signing refusal) and on the screen; before, the screen always said EUR and the server said it in other words.
    - The annex confirm and approval run the contract form's montage-window rule (`keepsWindow`): confirm probes the new terms inside a savepoint and undoes them; approval judges the contract as it is then. Before, an annex could put the end of montage before its start, which the form refuses.
    - The annex window sends every decided row and shows „Сега“ from the contract read when it opens; the server, comparing with the contract as it is, keeps what changes. Before, a row equal to a stale „Сега“ was dropped and the annex lost a term.
    - Amounts with a no-break or narrow no-break space as thousands separator (Word, bg-BG format): „27 910,02“ was read as 910,02.
  - **Third check (workflow wf_1fdb3f77, 6 agents; 11 findings: 6 confirmed, 5 refuted — the refuted ones pre-existing or by design: legacy 100.01 plans, a pending annex with no reject (Ан6), the annex pin acting as a hand pin, the delivery rule judging the contract's state) — fixed (`test/plan_annex_review3.test.mjs`):**
    - „The final is 100 − Σ“ signed a final of −0.01 % when interims typed by amount took the whole rest (each % rounded on its own: 3 × 26.67 = 80.01), and the next annex turned it into a negative amount (−0.60 net). The percents a stage's money decides (an interim by amount, the final) are now apportioned by largest remainder (`sharePcts`, server and screen): with the decided percents they add up to exactly 100, each within 0.01 of its money, none below 0. The money is unchanged.
    - The over-100 % check was keyed on a value of 0: on a value of 1, 80 % + 20.4 % signed. Now: decided percents past 100 are over wherever the money does not already show it.
    - A percent with three decimals (12.345 %) signed a plan of 100.005 % that the screen then refused on every correction. A percent of the plan (the advance clause, every stage) is now written with at most two decimals; more is refused with „Процентът се пише с най-много два знака след запетаята.“ (live data: 0 contracts, 0 stages with more — measured on the 10.12 snapshot).
    - An empty currency setting: the signing refusal said „620,00  без ДДС“, the screen „620,00 EUR без ДДС“. `overText` reads an empty currency as EUR on both.
    - The approval named the values of confirming, not those it replaced: a term moved by hand between confirming and approving showed „20 → 30“ while the approval replaced 25. The notice and the annex's own record (`amendments.changes`) now name what the approval actually replaced, as the contract stands at approval. (Gating the contract version and the pins on „moved at approval“ was tried and withdrawn after the fifth check: an annex value reached by extra work in between then made no version and Приложение №3 kept the old term. As at HEAD, an annex of the value always makes a version, and the pins follow the annex's rows.)
    - (Tried and withdrawn after the fourth check: keeping a term the annex only restates and writing it at approval. A restated value („стойността остава 6 200“) then undid extra work approved in between — 6 600 back to 6 200 and the plan re-split onto it. A restated term is no change again; which wins when the contract moves between confirming and approving is an open operator decision.)
    - Amounts with a thin, figure or hair space as thousands separator („27 910,02“ with U+2009) were read as 910,02; every Unicode space separator now splits thousands.
  - **Fourth check (workflow wf_f6f757a2, 6 agents; 12 findings: 4 confirmed, 8 refuted as pre-existing or by design) — fixed (`test/plan_annex_review4.test.mjs`, red on the code before, green after):**
    - The restated-value undo above (introduced by the third-check fix) — withdrawn.
    - A huge negative percent typed on the screen (−7e33) made the apportioning loop endless and froze the tab (−1e25: 274 877 906 944 steps). `sharePcts` apportions only a plan inside 100 % with finite, non-negative shares and at most 10 000 hundredths to hand out; anything else keeps each stage's own share (the server refuses such input anyway).
    - The default interim was 100 − advance as a raw float (75.55 % → 24.450000000000003 %), shown before signing and signed so. Only the float noise goes now (24.45); a real decimal stays — rounding it to hundredths instead made a plan with an advance stored before the hundredths rule (70.004 %) exceed the value by 0,25 and refused its signing (fifth check wf_ff7855bd, 2 agents; 2 findings, both confirmed and fixed in `test/plan_annex_review4.test.mjs`).
    - A Word tab inside a sentence is read as a space, so „Позиция 3⇥120 евро“ reads as 3 120 евро — reader, left to the reader decision. → fixed 2026-12-11 (a tab inside a paragraph is a break inside the line).
  - **Annex reader — NOT fixed further, operator decision:** the second review confirmed 18 more wrong readings after the rewrite (both directions: wrong proposals and real terms lost). Three rounds of word lists did not converge; options in `ДИЗАЙН-ЧЕТЕЦ-ПОЗНАТИ-ФОРМИ-2026-12-10.md`. The reader does not go to main/VM until decided. → decided 2026-12-10: „А — познати форми“; see 2026-12-11.
- **Tests changed because the behaviour they asserted is gone (not regressions):** `contract_schedule_plan` (a final % is refused when saved, no longer kept until signing); `plan_follows` (C2/C4/C17 — the stored plan following the value — removed with the stored plan, C1 kept); `plan_rights`, `plan_rounding`, `plan_save`, `contract_module_persist` (they read the advance and the final as worked out, and a final takes a note, not a %); `contract_terms_api`, `contract_terms_guards`, `payment_stages` (an advance is sent as a %, not as an amount); `annex_approval`, `document_identity` (the stored reading carries `_src`); `annex_reader` (rewritten for the new rule); `test/payments.test.mjs` „after signing, Accounting can correct…“ — with no advance row the advance is the clause's (P1), so Contracts sending those same amounts with a date gets 200; Contracts changing the amount still gets 403; `annex_review` — a row equal to the page's „Сега“ is now sent (the server judges); `plan_decisions` — the signing refusal's new words.
- **Measured:**
  - Full suite: 392/392 pass (147.5 s) on the final code; on the way 377/377, 382/382, 387/387, 390/390. Targeted (annex, contract, plan, payments): 171/171. `tsc --noEmit` clean; `npm run build` OK (chunk-size warning only).
  - Failing first: every fix above has a test that failed before it and passes after; the fourth-check tests were run red on the code before the fix (the endless loop killed at 10 s), then green.
  - Reader speed: a 100 KB annex table 2279 ms → 66 ms (112 KB), 96 ms (225 KB).
  - Browser at 1440 px (temp server, test data): unsaved schedule edits block „Изпрати за одобрение“ and „Откажи“ releases it; after signing Accounting edits %/amounts/notes only, Contracts labels and dates only; a plan 10 % + 1 550,31 + 4 029,69 shows 10 / 25,01 / 64,99 / 0 % with no warning; advance 75,55 % shows the default 24,45 %; 12,345 % is refused (400); −7e33 typed in a % field — the page keeps answering.
  - GET /api/contracts: HEAD 63.9 / 68.3 ms → 94.7 / 82.2 ms (measured earlier this session; the plan is worked out on read).
  - Live snapshot of 10.12 (read-only copy): the signed CTR-0001/3/5/6 plans add up to 100 %; CTR-0004 (approved) has 2 empty interims — signing it is refused until №2 is filled or removed; 0 contracts and 0 stages with a percent of more than two decimals; currency EUR; 0 annexes waiting.
  - Adversarial checks: wf_2e7be613 (8 agents), wf_13b28655 (10), wf_1fdb3f77 (6), wf_f6f757a2 (6), wf_ff7855bd (2), wf_da91148d (2). The last found 1 low defect, not fixed (below).
- **Known, not fixed (measured, none live):**
  - A legacy advance with three decimals below 70 % (16,115 %, stored before the hundredths rule) still signs a plan of 100,005 %, which the screen then refuses on Accounting's corrections (HEAD: the same class, more such inputs — 5 986 vs 1 143 at a value of 6 200). Live: 0 such contracts. Closing it needs a migration or a deploy check — operator choice.
  - Приложение №3 is written only with a contract version: an annex of day terms only, and the draft appendix before signing (seen in the browser: „Аванс: 0%“ while the advance is 10 %), keep the old terms. Pre-existing (HEAD the same).
  - A Word tab inside a sentence reads as a space (reader decision). → fixed 2026-12-11.
- **Not changed (operator decisions still open):** Ан6 (reject an annex), Ан4 (manual entry when nothing is read), „доставка“ → Вътрешна доставка mapping, Г2/Г3, Д1/Д2, Б1, #27, the 2 approved contracts → working days, deploy (а)/(б).

## 2026-12-10 — Договорът в екрана: the second independent review, the class fixes
- **Cause:** a second read-only review of the fix commits (21 agents; 17 findings confirmed, 0 refuted) found rules that still held on one path only.
  - The plan held its stored stages while the contract moved before signing. Extra work after approval, a change request in review, or a typed advance at submit changed the value or the advance, but the stages stayed, so signing refused or the final came out wrong. Measured: 5 800 vs 6 200, 1 860 vs 2 010, and 3 340 vs 1 240.
  - `planValue` subtracted every line billed apart, including lines the active version never held.
  - Signing took its date from one contract file and the bilateral mark from another.
  - One producer delay sent 3 extra notices.
  - Confirming a readiness letter older than a typed date announced a change the engine never made.
  - The annex reader gave a number the nearest term word. That word could be a side mention („считано от доставката“), the previous sentence or the heading. It did not read „25 (двадесет и пет) работни дни“ at all.
  - The first upload did not pass the reader the kind chosen for the file, so an annex that did not say „анекс“ became a signing date proposal. An appendix proposed a date no one may confirm.
  - A signed scan saved as the next version of an annex hid the open reading of the version before it.
  - The montage-window guard on PATCH ran after signing only.
  - The project card's period dropped the computed end of a calendar-day contract.
  - The contracts list read typed columns that are empty for every working-day contract.
- **Fix:** commits 11bdfc0..6cb53c9 on `feat/contract-screen`, one rule per illness:
  - **The plan follows the contract until signing (11bdfc0):**
    - `planShape` and `planFollows` move the advance row to the contract's % of the plan value.
    - The final takes only the system's own moves, so a final the user typed is still refused if it does not leave the rest.
    - Each move is recorded as `contract_payment.changed`.
    - `linesChanged` calls `planFollows` for edits and change-request removals.
    - `planValue` subtracts only the snapshot lines billed apart.
  - **Signing evidence comes from one file (d48fc5b):** both the date and the bilateral mark come from the same file. Two contract files with different confirmed dates are refused until the wrong one is corrected.
  - **Notices (7567189):**
    - `supplier_order.ready_delayed` is FEED, because the reminders sweep is its one notice.
    - A letter confirmation announces `contract.updated` only when the engine's date moves, and names that date.
  - **Annex reader (e1c7943):**
    - A number takes its term in this order: the subject after the nearest „срок…“; the term right after the number in its clause; the nearest term before it.
    - A term after от/след/при/преди is a reference point, not the subject.
    - „г.“ ends a sentence only before a capital letter. A line break ends one only when a new sentence starts.
    - The reader accepts digits written with words beside them.
  - **Reading by kind (bae2781):**
    - The kind chosen at upload decides what a Section А file is read for: contract → signing date, ППП → its date, readiness letter → its date, annex → its terms, appendix → nothing. A file with no Section А kind is read by its words.
    - `annexVersion` (the newest version that carries a reading) drives the pending count, the version applied and the once-only check.
  - **Contract end (429dc40):**
    - The window guard compares the window before and after on every status.
    - `contractEnd` (web) is one rule for the card and the list.
    - `GET /api/contracts` returns `install_from` and `final_deadline` from the contract screen's readers. `calendarTerm` (terms.js) is the one rule for a calendar-day contract's term, used by `contractView` and the list (2cbe0db).
  - **The contract screen shows an annex reading from the version the server applies it from (6cb53c9):** the documents list returns `annex_version`, and `readingRows` (web, loaded by the node test) is the one filter.
- **Not changed (operator decisions):**
  - **C3, waits for Ан6:** an annex has no reject path, and an approval that throws at the re-split after payments leaves it pending, so later annexes are blocked.
  - **Waits for Д2:** which of two different confirmed dates wins. Until then signing is refused while they differ.
  - **Not decided:** whether the latest decision wins for the readiness date.
  - **Still open from the first review:** the annex window and pause questions (Ан2), `planned_end` of a supply-only project, and raw keys in older events.
- **Measured:**
  - Every fix went red first on its own test, then green:
    - `plan_follows`: 3 new tests.
    - `sign_evidence_lane`: 1 new test.
    - `document_facts`: 1 new test.
    - `terms_signals`: the delay case, 3 notices → 0.
    - `annex_reader`: 21 wordings, 11 of them new.
    - `document_identity`: 2 new tests.
    - `contract_end`: 2 new tests.
  - Targeted runs: 76/76 (plan), 37/37 (notices), 18/18 (annex), 31/31 + 52/52 (documents), 99/99 (contract, terms, plan, annex, calendar).
  - Full suite 352/352 (343 + 9 new), 139 s, exit 0. `npx tsc --noEmit -p web` clean; `npm run build` exit 0.
  - Browser at 1440 px on a fresh test DB:
    - Contracts list: CTR-0004 (working days) shows „Монтаж от“ 23.12.2026 and „Краен срок“ 04.01.2027 from the engine. CTR-0003 (montage days not typed) shows „—“ as the end. CTR-0005 (calendar days) shows the computed end 11.01.2027.
    - Project card „Период“ of CTR-0005 shows 1.12.2026 — 11.01.2027 (before the fix: 20.12.2026, the typed montage end).
    - No console errors.
  - Found in the browser check, not changed (operator decision Г2/Г3):
    - After the 6 820 value annex of CTR-0002, the contract tab and the payments read 6 820, but the project header KPI „Договорна стойност“ and the contracts list read 6 200. Both read `progressSummary.contract_value`, the КС line sum, which also feeds the finance and management figures.
    - The header KPI „Срок на договора“ of a signed calendar-day contract shows the typed montage window, and its sub-line says „сроковете се активират при подписан договор“ when no delivery date is typed. This was already on main.
  - **Adversarial check of the six commits** (72 agents): 33 findings. Both skeptics confirmed 19, one confirmed 14, and none was refuted.
    - Fixed after the check:
      - The contracts list built the whole contract view per row. Measured before the fix: 964 ms for 30 contracts × 150 lines. After 2cbe0db: 24.7 ms for 30 contracts and 55.6 ms for 60 (the reviewer measured 3 744 ms for 60 before).
      - The contract screen hid the annex reading (6cb53c9). `document_identity` went red on `annex_version` and then green.
      - After both fixes: full suite 352/352, 139 s, exit 0. `npx tsc --noEmit -p web` clean. `npm run build` exit 0.
    - **Stopped for a design decision.** This would be the third patch on the same mechanism, so it is not made without a confirmed design.
      - **The plan before signing (11bdfc0), 4 confirmed regressions:**
        - Removing a held extra-work line bills it twice.
        - Clearing and re-setting the advance takes it off the final twice.
        - The annex apply check and the approval re-split use different values.
        - Interim percents do not follow a value move.
      - **The annex reader (e1c7943), 4 confirmed regressions and 3 incomplete cases:**
        - A term after the number outranks the real one before it.
        - The next row's term is taken.
        - The subject reaches across a clause.
        - Wrapped OCR lines are cut.
    - **Left for the operator:**
      - Whether Accounting hears of a producer delay. Its routing was copied in 97f233e and never shipped.
      - Readers of the signing date before signing (Д1/Д2).
      - A wrong upload kind cannot be corrected, so the file is never re-read.
      - The calendar-day contract end has two rules: the supplier orders and the header read the typed date, the contract screen reads the computed one (Ан1).
      - Pre-existing gaps in touched functions:
        - The confirm path accepts a readiness date that the typed path refuses.
        - The typed readiness and signing-date paths still announce changes that did not happen.

## 2026-12-10 — Договорът в екрана: an independent review of the branch, the class fixes
- **Cause:** a five-lens read-only review of `feat/contract-screen` (money, documents, events, engine, completeness; 32 findings, several found by more than one lens) showed that some rules of the addendum still held on one path only. The rule that "a signing date comes from a contract file, and only until signing" was missing on the confirm of a reading and in the signing evidence query, so an appendix could set `signed_on` and open the 0%-advance gate. The screen settled the payment plan against the КС line sum, the server against the version total including extra work, and the gap against agreed minus annexed, so after a value annex a typed interim pulled the final down by the annex difference. Extra work approved after a value annex dropped the annex value. The annex reader's sentence splitter cut at "т. 4", "чл. 3, ал. 1", "г." and every line break, and gave two terms in one sentence to montage. The montage-window rule sat on the pin routes only and judged the state, not the change. The document identity ignored the kind, and an applied annex was keyed on the document, not the version. The advance amount bypassed the advance-clause rights, and submit moved the contract advance without its stage. The annex re-split could write negative stages and a gross that missed the contract gross by a cent. Readers that mean the contract's end stayed on `install_end` (the schedule deadline, and one of the two supplier-order paths). The event guards did not see types passed through `setOverride` or chosen by a ternary (`supplier_order.ready_delayed` reached nobody). The annex notices showed raw keys, a confirmed readiness letter moved the dates without a notice, and a date correction erased its excerpt.
- **Fix:** commits e129c17..90c372c on `feat/contract-screen`, one rule per illness:
  - `signingEvidence()` guards every writer of the signing evidence. Signing counts contract files only, and the screen offers only "Отхвърли" where a file cannot decide the date.
  - `planValue()` is the one value the plan adds up to. It is used at signing, by saveStage, the advance row, the annex re-split, `schedule_gap` and the screen (`plan_total`). `newContractVersion` carries an earlier annex's difference.
  - `annexTerms` gives each number the nearest term word in its own sentence; an abbreviation and a line break do not end a sentence.
  - `keepsWindow(before, after)` checks the PUT/DELETE pins and the day terms of a signed contract.
  - The kind is part of the document identity, and an amendment records the version it was applied from.
  - The advance amount is the advance clause. Submit always sets the advance stage from the contract.
  - `resplit()` is checked at apply and at approval, and the last open stage absorbs the gross rounding.
  - `contractEndOf()` serves both supplier-order paths, and the schedule deadline reads `contract_end`.
  - The guards see helper and ternary types. `supplier_order.ready_delayed` is routed like `ready_confirmed`, and the term, stage and annex keys have Bulgarian names.
  - The readiness confirm records `contract.updated`, and a correction keeps its excerpt.
- **Not changed (operator decisions):** whether a second annex re-pins a date an earlier annex froze, and whether an annex may move the start past a hand-set end (both follow Ан2); `planned_end` of a supply-only project (kept empty as decided in 1a303c8, open question); the raw keys found in older events outside the contract flow (customer, product, offer totals, `advance_set`, `sent_at`) — a separate follow-up.
- **Measured:** every fix went red first on its own test, then green: `sign_evidence_lane`, `plan_value` (4), `annex_reader` (10 wordings), `contract_end` (window and contract-end readers), `document_identity`, `plan_rights` (2), the review-8 case in `payments`, `annex_approval` (no raw key in any event of the flow), `document_facts`, `slack_guard`. Full suite 343/343, 137 s, exit 0. `npx tsc --noEmit -p web` clean; `npm run build` exit 0. Browser at 1440 px on a fresh test DB: two "scan.docx" files are two documents (Договор, Приложение / КС), and the appendix reading offers only "Отхвърли"; after a 6 820 value annex, typing 2 300 in the interim and "Запиши графика" sent one `PUT …/payments/plan` 200 and gave the final 1 420 (1 704 with VAT), so the plan adds up to 6 820 (before the fix the final went to 800); the project card of a working-day contract with an unknown montage end shows "20.11.2026 г. — …" instead of a stale typed date; no console errors. Second independent review of the fix commits: 17 findings confirmed, 0 refuted. 16 are fixed in the entry above; C3 waits for Ан6.

## 2026-12-10 — Договорът в екрана, добавка: поправките без решение (част 1) и анексът без решение (част 3)
- **Cause:** an independent verification of the contract-screen branch (22 findings, 44/44 confirmed by test; `ДОБАВКА-ДИЗАЙН-ДОГОВОР-2026-12-10.md`) and a measured end-to-end annex run found the illnesses behind them: a bookkeeping event handler silenced the "Платена проформа" notice to Accounting for every contract; plan rights were checked per route, not per field; an unknown montage end was guessed and came out before its start; a stage's amount had two rounding rules (signing refused over one cent) and the screen a third; the plan was saved row by row (a refused row left half a plan and the retry doubled the interim); an unwritten advance row lost its percent on a note-only save; a Section Б file named like the Section А contract became its version; a date confirmed without the bilateral tick left no control; one code ("document") meant both a working file and a readiness letter; an unsigned contract read "Очаква аванс"; the annex path re-split a stage paid through its proforma, never left the Manager's queue, never closed its proposal (the same file applied twice), lost the production term in adjacent sentences, announced moved dates with the new date on both sides and never announced the value, and its version stored the line sum.
- **Fix:** see the commits 150a754..HEAD on `feat/contract-screen` — one rule each: `onNotify` (only a notifying handler stands down the fallback; a guard test makes every emitted type reach someone or be declared FEED); rights per field on the plan; `contract_end` stays empty when unknown and a pin may not invert the window; `stageNet` is the one split (server and screen, same rounding; money compared in cents); `PUT …/contract/payments/plan` writes the plan in one transaction; an unwritten stage starts as the screen shows it; the section is part of a document's place; `POST /documents/:id/facts` takes the bilateral mark alone and corrects the date in place until signing; `web/src/docKinds.ts` is the one label table (readiness_letter is its own kind; a manual signing date only on a "Договор" file); `contractTerms` waits for the signature before the advance; the annex reads each day term from its own sentence, closes its proposal on confirm, lets one annex wait at a time, closes through `closeAmendment`, counts a stage's money through `milestones()`, announces old → new for the value, each re-split stage and each moved date, and writes its version through `newContractVersion` with the agreed value beside the КС sum.
- **Not changed (operator decisions, Part 2 and Part 3 of the addendum):** 50/30/20 prefill, empty interim, rights after signing (А1–А3), copied dates (В1–В4), the value after an annex beyond its own version (Г1–Г3), typed vs document date at signing (Д1–Д2), working-day clauses (Е1–Е3), recipients for МС decisions and Section А readings (Ж1; FEED until then), the annex decisions Ан1–Ан6.
- **Measured:** each fix red first on its own test, then green (examples: the plan route 404 before it existed; „Невалиден факт“ for the bilateral mark alone; 150.11 vs 150.1 for the advance; 8.15 × 30% gave 2.44 on the screen and 2.45 on the server; a Section Б file became v2 of the Section А contract). Full suite 314/314 after 40d4736, then 332/332 (137.5 s) after 776032c. Browser at 1440 px on a fresh test DB: the Section Б file is a separate document („Документ“), the Section А file is „Договор“ v1; the kind list shows Договор / Приложение / КС / ППП / Писмо за готовност / Анекс; an unsigned contract shows „Очаква подпис“; „Поправи датата“ → 02.12 updated the same row, and „Потвърди подписите“ added the bilateral row once; 50/30/20 saved with one `PUT …/payments/plan` 200 (3 100 / 1 860 / 1 240, contract advance 50); „+ Междинно плащане“ added exactly one stage; the v2 footer reads „по КС 6200,00 / по анекс +620,00 / Договорена стойност без ДДС 6820,00“; no console errors.

## 2026-12-10 — Договорът в екрана: подпис от екрана, документи, график, версии и срокове в работни дни
- **Cause:** the evaluation of the three specification files (ОЦЕНКА-ДОКУМЕНТИ-2026-12-09.md) found the contract screen unable to carry a contract through its life: approval and signing lived elsewhere, the signed Word/PDF files were not read on the screen, the payment plan appeared only after signing (one advance typed in two places, the amount not following the %), there was no version history, every new contract counted calendar days although the specification asks for working days, and the Council of Ministers' extra rest/work days could not be entered. Design: ДИЗАЙН-ДОГОВОР-В-ЕКРАНА-2026-12-10.md, approved 10.12.2026.
- **Fix (step 1):** the screen sends for approval, returns for correction, approves and marks signed (1.1); Section А reads the date from a Word/PDF contract and waits for confirm/correct, with „подписан от двете страни“, and Section Б keeps working files (1.2); the payment plan shows Аванс / Междинно / Окончателно before signing, „+ Междинно плащане“ and ✕, „Аванс %“ typed only in the table and kept in step with the contract (1.3); the amount follows the % on every keystroke until the amount itself is typed (1.4); appendices and v1/v2 history open from the screen (1.5); calendar-day contracts keep their typed due date and condition (1.6); the object's Логистика tab shows the carrier next to „На път“ (1.7).
- **Fix (step 2):** a new contract counts working days and the unit is chosen in Zone 2 while the contract is a draft; „р.д.“ appears only for working days (2.1); Zone 2 shows the engine dates with the Ден 0 source, ✎ with trace, and the PAUSE; Appendix 3 is written in working days; signing a working-day contract asks no montage dates (2.2); the advance proforma falls due 5 working days after the latest of signing / issue / sending, and the supplier-order readiness/delivery columns, procurement, schedule and technical deadlines read the same engine dates (2.3); Settings → „Почивни и работни дни“ records the Council of Ministers' decisions, one per day, validated against the plain calendar, and every working-day term counts them at once (2.4).
- **Fix (found in the browser check):** signing took a payment stage as typed only by its amount, so a stage given by its percent alone was replaced by the default 30% interim and the final silently took the difference; a stage is now typed by amount or percent, the amount follows the percent, and a final typed by percent that does not leave the rest is refused.
- **Not changed (operator decision):** the existing contracts keep their unit — the 4 signed and the 2 approved-but-unsigned contracts stay in calendar days; switching the 2 approved ones is a separate step that needs a yes.
- **Measured:** covered by the branch-head runs in the two entries above (full suite 343/343, 137 s; `npm run build` exit 0) and by each step's own tests in its commit; the browser findings of the step checks are the "found in the browser check" fix above.

## 2026-12-09 — Signed-contract reading and the zero-advance signing gate
- **Cause:** Section А contract files could carry the signing fact, but scans and images were not read, extracted dates could not be distinguished from human-confirmed facts, and a zero-advance contract could be signed without the bilateral paper evidence that starts its term.
- **Fix:** contract uploads in Section А now read DOCX, text PDF, scanned PDF, legacy DOC and page-image forms server-side; a discovered signing date is stored only as a proposed fact with its snippet and OCR provenance. A person can confirm or correct the date and vouch that both sides signed; only then does signing use that confirmed date. At zero advance the signing gate requires current-version confirmed date and bilateral evidence. Legacy zero-advance test setups now supply that evidence without changing their assertions.
- **Measured:** focused reading run green for text PDF, scanned PDF, page image, blank scan and Section Б negative control (6/6; the legacy `.doc` fixture is a minimal Word 97 binary built by `tools/make-signdoc-old-doc.mjs`, because Word COM `SaveAs2` never returned on this machine); sign-gate suite green 4/4, mutant red 2 failed/2 passed when the gate throw was disabled, then green 4/4 after exact restore; existing document-fact/version/brigade suites green 5/5; payments + tamnia3 green 33/33 with zero deleted lines in the two adapted files; full suite 277 passed / 0 failed.

## 2026-12-09 — Calendar range bars use separate overlap tracks
- **Cause:** the contract calendar drew every range bar in a lane at the same vertical position, so time-overlapping supplier spans hid one another even though their dates were correct.
- **Fix:** each calendar lane assigns range bars greedily to the first time-free track, lowers labels and lane height only by the extra tracks, and starts each range label's leader at its own track; one-track lanes keep the base geometry.
- **Measured:** live 1440x900 measurement red on base (`deliveries` 3 bars / 1 top / 3 overlaps) and green after (3 bars / 3 tops / 0 overlaps / 0 bar-on-label); contract, activities and payments kept identical bar counts, tops and heights; `npm run build` exit 0.

## 2026-12-09 — Contract calendar spans and schedule fit
- **Cause:** the contract calendar emitted every supplier as a point and then repeated the supplier's single delivery as a separate row; the payment schedule forced a 1180 px minimum table, so a 1440 px admin window clipped the last columns behind horizontal scrolling.
- **Fix:** supplier rows derive one order-to-planned-arrival range from the existing order terms, and a sole live supplier delivery folds into that supplier row while multi-delivery and unattached deliveries remain visible; the payment schedule uses a scoped fixed layout with wrapping headers, narrower inputs and a wrapping note field, without touching the shared table style.
- **Measured:** new `test/contract_example_ranges.test.mjs` red on the base by assertion (0/2 pass), then green 2/2; focused sibling run `contract_example_ctr` + `calendar_statuses` + `calendar_terms` + `calendar` green 7/7.

## 2026-12-09 — Contract screen speaks the filled CTR example
- **Cause:** the four contract-screen zones carried the facts but not the client's wording: the cards missed state/source/dynamic-shift lines, a lifted pause disappeared into a red badge, the payment table used generic document and sent wording, and the calendar did not expose real/expected supplier delivery dates or activity state words.
- **Fix:** the contract cards now show execution state, „(от потвърдена оферта)“, „ДОГОВОР“ and the dynamic pause-shift line; the pause cell keeps closed pause history; the payment schedule prints the proforma/invoice replacement text, explicit sent yes/no and interim pause annotation; the contract calendar carries `real_delivery`, per-supplier `ppp`/`eta`, fixed lane order, supplier delivery notes and activity state words. The advance point is „Потвърден аванс“ and a lifted PAUSE is closed history.
- **Measured:** new `test/contract_example_ctr.test.mjs` red on the base by assertion (3/4 pass, zone 4 fail), then green 4/4; sibling calendar suites `calendar_statuses` + `calendar_terms` + `calendar` green 3/3.

## 2026-12-09 — One logistics status machine in the contract calendar
- **Cause:** the contract calendar's supplier sub-rows used their own `SUP_STATE` label set, while Logistics and the object tab already derived the unified seven-plus-one statuses through `orderPhase`.
- **Fix:** `supplierOrderPhase` in `server/calc.js` is the single supplier-order derivation; `/api/projects/:pid/logistics-progress` and the contract calendar both call it. Supplier calendar rows now carry the canonical Bulgarian phase label and the calendar state derived from that phase; the eighth „Готово — чака плащане“ status is unchanged.
- **Measured:** `test/calendar_statuses.test.mjs` red before (`Доставено` instead of `Доставено на обект`, exit 1) and green after 1/1; sibling focused run `calendar_terms` + `calendar` + `project_logistics_tab` green 3/3; `rg supplierOrderPhase server` shows one definition and both callers, `rg SUP_STATE server` no matches.

## 2026-12-09 — Delivery card status uses the shared Bulgarian label map
- **Cause:** the delivery card printed the stored English delivery key (`planned`) instead of the Bulgarian label every other delivery list uses.
- **Fix:** the card renders the status through the existing shared `Status` label map, so `planned` is „Планирана“, `in_transit` „На път“ and `delivered` „Доставена“ without a second label table.
- **Measured:** before shot `infraerp-modlogistics-t3-builder/out/shots/AC9/delivery-card-1440.png` showed `planned`; after-shot `out/shots/AC3/delivery-card-1440.png` shows „Планирана“ at 1440 px. `npm run build` exit 0; `out/AC3-card-status-rg.txt` confirms the card uses `<Status value={row.status}>`.

## 2026-12-09 — Integration head for Contracts + Logistics
- **Cause:** the Contracts and Logistics module lanes finished as separate branches; the integrated work needed one verified head before Xel decides whether it may join `main`.
- **Fix:** `feat/modules-merged` joins the Contracts branch into the Logistics branch. It adds no extra runtime behavior beyond the union of the two documented module slices.
- **Measured in the idle closeout:** `npm test` green 260/260, exit 0, 99.721 s; `npm run build` exit 0 (`index-D127MbPs.js`, 537.35 kB, with the existing single-chunk over-500 kB Vite warning). Not merged into `main`: merge-holds has no approved merges. Not pushed by the closeout: `xellunexx/infraerp` is public while the job requires a private repository.

## 2026-12-08 — Central logistics desk, delivery documents and module persistence
- **Cause:** the procurement/order engine existed only as API machinery: the central Логистика module did not expose Xel's working screens, order documents disappeared at transformation, and the object tab still leaked operational/commercial detail in the delivery table.
- **Fix:** `/logistics` now works across all objects with the object filter and three operational tabs. „Количествена сметка" edits supplier, owner and transport flag directly on the КС record, derives the contracted–ordered–remaining counter, and opens one group-order modal only for selected positions of the same supplier. The order form carries working/calendar-day terms, deferred-release authorization, order-specific transport instructions and preselected КС positions. Orders expose readiness, payment and producer-delay actions; deliveries show supplier/order, positions, freight, departure, expected and ППП dates in the seven-name machine. The delivery card has blocks А–Д, the letters modal, and a real document folder. Transformation copies every order document version into the delivery folder by reference to the same stored bytes. The object Логистика tab keeps only the price-free progress view and links detailed transport work back to the module.
- Measured: focused module regression (`order_transform`, `delivery_trip`, `project_logistics_tab`, `logistics_module_persist`, existing `logistics`) green 8/8; transformation document regression red before (`0 !== 1`) and green after; web build exit 0; isolated :4812 database seeded through the API and headless screenshots captured at 1440/390 including after reload.

## 2026-12-08 — Once-only order signals
- **Cause:** operational reminders were day-bucketed, so a logistics warning could return every day even though the signal had already been seen.
- **Fix:** order-term signals use a permanent dedupe bucket: the 7-working-day interim-payment letter warning, the overdue-order warning and every producer-delay notice fire once per fact. Repeating the sweep does not repeat the notification.
- Measured: `test/terms_signals.test.mjs` green 1/1.

## 2026-12-08 — Price-free project logistics progress
- **Cause:** the object team had no supplier-progress view without commercial values and carrier contacts.
- **Fix:** `GET /api/projects/:pid/logistics-progress` derives supplier rows from КС positions, order ownership, the shared phase machine and trip dates. It contains no money keys or carrier contacts and remains inside project access scoping. `/api/logistics/order-statuses` exposes the canonical status names for sibling modules.
- Measured: `test/project_logistics_tab.test.mjs` green 1/1.
## 2026-12-08 — Logistics letters
- **Cause:** logistics correspondence was hand-written, so order facts, addresses and item lists drifted from the records.
- **Fix:** the three delivery letters are generated from the order, supplier, project and trip records: Packing List in Bulgarian and English, forwarder quote request and notice to the technical manager. Their wording is a settings seed and edits to the setting are reflected immediately.
- Measured: `test/delivery_letters.test.mjs` green 1/1.
## 2026-12-08 — Delivery trips and partial quantities
- **Cause:** a delivery could be marked in transit without the operational facts (carrier, freight, real departure), and positions copied from a supplier order had no remainder guard for partial trips.
- **Fix:** delivery rows carry the trip fields from the spec. `in_transit` requires carrier, freight and departure today or earlier; a future departure leaves the delivery planned. `delivered_on` is the ППП fact and completes the trip. Delivery items can trace a supplier-order item, and every write validates the live remainder across non-cancelled trips.
- Measured: `test/delivery_trip.test.mjs` green 1/1.
## 2026-12-08 — Ready orders transform into one delivery
- **Cause:** after production readiness there was no automatic expedition step: Logistics had to retype positions into a delivery and nothing enforced the finance gate.
- **Fix:** `POST /api/supplier-orders/:id/ready` stores the readiness confirmation. The transformation creates one `origin='transform'` delivery only when readiness is confirmed and either the final payment is booked in the ledger or the order carries the authorized deferred-release condition. Positions are copied with `supplier_order_item_id` traceability, project site data is inherited, and an existing live transform delivery is the duplicate guard. Payment events re-check the gate through the event drain.
- Measured: `test/order_transform.test.mjs` green 1/1. Process note: the first implementation accidentally touched non-owned `server/routes_payments.js`; it was restored byte-for-byte and the logic was moved into owned `server/routes_accounting.js`, with transformation triggered by the existing payment event.
## 2026-12-08 — Supplier-order working-day engine
- **Cause:** supplier orders still computed production and delivery terms in calendar days and had no producer-delay history, rolling forecast or canonical logistics phase.
- **Fix:** `orderTerms`/`orderPhase` in `server/calc.js`. Booked advance + production working days gives the ready date; the signal date is 7 working days before it; while the advance is missing the forecast rolls from today. Producer delays are `term_overrides` rows with mandatory reason, history preserved and the latest active delay winning. The seven Bulgarian status names are exposed through one derived machine.
- Measured: `test/order_terms.test.mjs` red before the change (`phase` undefined), green after: 1/1. One hand-computed holiday expectation in the new test was corrected after the measured engine output showed the official non-working days; no existing assertion was touched.
## 2026-12-08 — Group supplier orders from the КС lines
- **Cause:** a supplier order could name only one legacy КС line, so Logistics could not order several positions from one producer in one document and the remaining quantity was not enforced.
- **Fix:** `supplier_order_items` plus group-order creation. One order has one supplier; every line belongs to the project; quantities are validated against the live remainder inside the write transaction. Cancelling the order frees its lines because the counter is derived. Orders without item rows (legacy records) still list normally.
- Measured: `test/supplier_order_items.test.mjs` red before the change (group creation rejected), green after: 1/1. One mistaken fixture in the new red test was corrected before acceptance (the second line was not actually fully ordered); no existing assertion was touched.

## 2026-12-08 — Logistics procurement: suppliers and the КС counter
- **Cause:** the КС lines had no supplier/producer, owner or transport flag, so the central Logistics desk could not group positions into supplier orders or show the contracted–ordered–remaining counter.
- **Fix:** a supplier registry and three additive КС fields (`supplier_id`, `order_owner`, `transport_by_logistics`). `GET /api/projects/:pid/procurement` derives the counter from live supplier-order items every time — contracted, ordered and remaining are never stored. `PATCH /api/project-lines/:id` validates supplier and owner, audits the change and emits `project_line.supplier_changed` to Technical. A product's supplier text gives the default supplier when no explicit supplier is pinned.
- Measured: `test/procurement.test.mjs` red before the change (404 on `/api/suppliers`), green after: 1/1.

## 2026-12-08 — The object page stays light: contract tab becomes a summary with a link (R-M3)
- **Cause:** the contract's home is the „Договори" module now, but the project card still carried the full editing UI — two homes for the same facts, and a heavy object page.
- **Fix:** the project card's contract tab is a short read-only summary — number with status, value without VAT, period (signed → final deadline), payment status (paid of planned with VAT, progress bar, overdue count) — with „Отвори в Договори" linking to `/contracts/:id`. The annex regions stay on the project card (R-M4): „Анекси — уточнени срокове и стойност" and the extra-work annexes, next to the documents where the files land. No server code or test removed — the sign/submit/approve endpoints, the payment-stage writes, the term pins and the appendices all keep their API; their editing screens live in the module. The now-unused editing blocks in `ProjectCard.tsx` (sign modal, payment editor card, contract files card, appendices card) remain in the file untouched for the ship-review to prune deliberately — deleting them is outside this slice's collision safety with the peer lane editing the same file.
- **Measured:** `npm run build` exit 0; headless shots (`out/shots/AC8/contract-1440.png`, `contract-390.png`, after-reload): the tab shows exactly the summary + link, no editing controls.


## 2026-12-08 — Annex review applies terms with trace, never silently (T19)
- **Cause:** a signed annex changes deadlines and the contract value, but nothing in the system knew how to carry that change — typing it by hand loses the trace of why a date moved.
- **Fix:** a Section А upload of category `annex` (new document category) is read for terms, not one date: every „N работни дни" is classified by the nearest keyword (монтаж → `install_days`, производств → `prod_delivery_days`, доставк → `internal_delivery_days`) and the евро amount near „стойност" → `total_net` (Bulgarian `27 910,02` parses with space thousands and comma decimals) into one proposed `annex_terms` fact. Nothing applies at upload, and nothing applies at the review confirm either — the mutant the design warns about: `POST /api/projects/:pid/annexes/:docId/apply` only writes a pending amendment row `kind='annex_terms'` with `changes={field:{old,new}}`. The manager's approval (`POST /api/annex-terms/:id/approve`, `approvals.approve`) applies it in one transaction: input days land on the contract through the audited `updateRow`; the amount creates a contract version named after the annex (`amendment_id`) whose `total_value` is the annexed one, and the payment plan re-splits — a stage with booked money keeps its history, the open stages share the remainder in proportion to their percents with the last absorbing rounding; the derived end-dates the annex determines (`install_end` for the montage days, `delivery_deadline` for the production chain) are pinned as `term_overrides kind='annex'` with the amendment id — the legal freeze of what the annex agreed — unless a hand-set pin already wins. The contract view answers `annex_text` „Актуализирано по Анекс №<code>/<date>" on every annex-pinned term and the module screen's trace line shows it. The generic extra-work decide endpoint refuses `annex_terms` rows, so the two annex kinds can never cross-apply. UI: the project card's contract tab gains „Анекси — уточнени срокове и стойност" — proposal rows with a review window (field | now | by-annex editable | text snippet) ending in „Потвърди и приложи", and the pending row with „Одобри и приложи" for the manager.
- **Measured:** `test/annex_terms.test.mjs` (new) green — extraction of `install_days 24` + `total_net 27910.02` from the file text, zero movement at upload and at confirm, full application at approval, re-split summing exactly to the new total, the pinned override with `amendment_id`, and the trace text in the view; 17 contract/calendar/payment/document sibling suites green; headless click-path shots (`out/shots/AC7`): the review window, the UI confirm producing pending `ANX-0001`, the UI approval yielding `install_days 24` + the re-split schedule, and the zone-2 trace line.
- **Note:** extraction is heuristic — the review window exists precisely so a person corrects a misread number before anything applies.
- **Deviation (event vocabulary):** the T19 design names a new event type `contract.annex_applied`, but minting a type requires its Bulgarian label in `server/human.js` (and routing in `server/routing.js`) — both outside this lane's write set — and `slack_guard` rightly fails any unlabeled type. The approval therefore emits the existing labeled `amendment.decided` („Решение по анекс"), the same type the extra-work decision uses, with the amendment entity carrying `kind='annex_terms'` for any consumer that must tell them apart; no type-specific handlers exist, and notifications route through `affected` either way. For the same reason the fact-extraction bookkeeping is `audit()`-only (action `fact_proposed`) instead of a `document.fact_proposed` event: nothing changes at extraction time, no handler consumed it, and the upload itself already announces `document.uploaded`. Integration review may still mint the distinct types if wanted — exact fix: add the label in `human.js` EVENT_LABEL (+ optionally a routing spec) and switch the two call sites back.


## 2026-12-08 — Sections А/Б: .docx reading proposes contract facts, never writes them (T18)
- **Cause:** dates from signed files (the readiness letter above all) had to be typed by hand; the spec wants the file to propose its date and a person to confirm — a file never writes a business field by itself.
- **Fix:** `server/routes_brigade.js` reads Section А .docx uploads synchronously (hand-parsed zip central directory + raw inflate — the router is sync, so no async library fits): strips `word/document.xml` to text, classifies the document by its own words (приемо-предавателен протокол → ППП date, писмо … готовност → readiness letter, договор → signing date) and inserts one `document_facts` row `status='proposed'` with the date ISO, the snippet around it and the file/version provenance. New versions of a Section А file re-read and propose again. Section Б uploads never create facts; a `.doc`/pdf/scan or a text without a date answers `reading: 'manual'` so the screen can prompt „въведете датата ръчно". New endpoints `POST /api/document-facts/:id/confirm` (optionally corrected value; a confirmed `signed_date` writes `contracts.signed_on` through the audited update) and `/reject`. The engine is untouched: it already reads only confirmed rows, so a proposed fact never moves a date (the mutant the design warns about). Schema: additive `documents.section` in the lane's contiguous block.
- Measured: `test/document_facts.test.mjs` green 3/3 (red-first exit 1): the CTR fixture's .docx readiness letter „…готова за доставка на 30.12.2026 г." proposes `readiness_date 2026-12-30` with the snippet, the pause stays open until the confirm, and after it `[pause.from, pause.lift] == ['2026-12-30','2026-12-30']` exactly as the typed date; Section Б same file → zero fact rows; `.doc` → `reading 'manual'`, zero rows. Sibling sweep green: brigade, brigade_docs, doc_versions, contract_overrides, payment_schedule (exit 0). UI note for review: the upload/confirm screens for sections А/Б on the contract page are not part of this slice — the API carries the flags the screen needs.

## 2026-12-08 — „Договори" screen: zone 4 — the 4-row contract calendar (T8c)
- **Cause:** the calendar drew the contract lane from the old calendar-day fields (`advance + prod_delivery_days` arithmetic), showed a „+1 без дата" row for dateless stages and knew nothing about the working-day engine's production/pause/delivery/install spans or the supplier orders.
- **Fix:** `server/calendar.js` — for a contract with working-day terms the Договор lane now renders the engine's spans: production, the PAUSE range with its Bulgarian reason as subtext (state `late` while open), delivery and install; the Плащания lane reads each stage's effective due date (pin wins over formula); the Доставки lane carries a header (краен срок from the delivery deadline, counter „2/3 доставени") and one sub-row per supplier order from the records with state from its status (delivered/in production/transport) plus an estimate from advance + production + transport days. `web/src/Calendar.tsx` renders the lane header line (deadline · counter) with the lane height accounting for it, and the contract screen embeds the calendar as zone 4. Legacy calendar contracts (calendar-day math, `undated` rows) keep their exact old behaviour — `test/calendar.test.mjs` green unmodified.
- Measured: `test/calendar_terms.test.mjs` green (new, red-first: the CTR-2026-005 fixture — signed 28.11, advance 01.12, production 02.12–29.12, pause 30.12 closed by the letter, delivery deadline 05.01, install 06.01–01.02 — asserts the lane ids, the pause range, the payments lane due dates from the engine, the deliveries header counter 2/3 and the three supplier sub-rows, and that no `undated` item exists); legacy `test/calendar.test.mjs` green in the same run (exit 0). `npm run build` exit 0. Headless shots (`out/shots/AC5/`): the calendar zoom shows all four lanes — the red ПАУЗА 30.12–30.12 with „Очаква междинно плащане", the supplier rows „Метал Комерс 08.12 · Доставено", „Пластформ 17.12 · В производство", the header „Краен срок 08.01 · 2/3 доставени".
## 2026-12-08 — „Договори“ screen: zone 3 — the 11-column payment schedule with statuses and the 100% guard
- **Cause:** T8b — the signed payment plan, its documents and its collection state lived only in server records; nothing showed them per contract in the module.
- **Fix:** `web/src/pages/contract/PaymentSchedule.tsx` renders the spec's 11 columns (Условия за плащане по договор, %, Без ДДС EUR, С ДДС EUR, Документ, Изпратена до клиента, Падеж по договор, Получена сума с ДДС, Дата последно плащане, Статус на плащане (Остатък), Бележка) straight from the server's milestone rows — proforma/invoice document, sent date, engine due date with its kind subtext („5 р.д. от договор и изпратена проформа“ / „…преди крайна дата доставка“ / „+ Х р.д. след монтаж/доставка“), stage pin editor with the same trace marker as zone 2, and the four statuses in their colours: Платено (green), Частично платено (orange) with Остатък, Предстои (grey), Просрочено (red). The % / net / note inputs edit as one plan: „Запиши графика“ refuses the write with a Bulgarian message unless the percents total exactly 100, so a re-split can never half-save; each row then writes through the existing stage API. A mismatch between the plan and the agreed value (the server's `schedule_gap`) shows as a warning.
- Measured: `npm run build` exit 0. Headless shots (`out/shots/AC3/`): all four statuses in one screen — Аванс „Платено“ with its proforma and sent date, Междинно №1 „Частично платено · Остатък: 4753,80 EUR“, Междинно №2 „Просрочено“ with the pin trace, Окончателно „Предстои“; the interactive refusal probe types 60% into the advance and captures „Сумата на процентите трябва да е 100 — сега е 125…“ with nothing written; the after-reload shot confirms the saved values. Focused sweep green (route + persist + terms API, exit 0). Observed residual for review, pre-existing engine behaviour (turn 2, out of lane scope): with two interim stages the signing split lumps the interim amount into the first stage — visible in the shot as №2 carrying no amount.

## 2026-12-08 — „Договори“ screen: zones 1 and 2 — the five cards, the two note columns, the contract terms with override trace
- **Cause:** the shipped working-day terms engine was invisible — no screen showed the contract term, the PAUSE, or who hand-set a date (T8a; Xel: the module must be persistent and specific).
- **Fix:** `web/src/pages/contract/ContractScreen.tsx` renders zone 1 — five cards in one row (ИЗПЪЛНЕНИЕ %, СТОЙНОСТ НА ДОГОВОРА без/с ДДС, ДОГОВОР № + предмет, СРОК НА ДОГОВОРА dynamic from the engine's card4 span, ОТГОВОРНИЦИ) — and the two 50/50 note columns with the spec's titles, both editable in place and written to the database on blur. Zone 2 „Уточнение на договора“ rows 1–3: template-source and subject dropdowns, signing date, base date, final-payment term, readiness-letter toggle + date, the production/delivery and montage day terms, and every engine date with its pin editor. Each hand-set date shows the spec's trace marker („по формула … · ръчно от … на … · причина“); PAUSE shows its Bulgarian reasons. The view now also carries `progress_pct`, the technical/brigadier names, and `by_name` on every override trace — additive fields, no logic duplicated: computed values render the engine's answer as-is. Subject-kind rules apply: montage fields hide for „Само доставка“, production/delivery for „Само услуга“.
- Measured: `npm run build` exit 0; headless shots at 1440/390 px plus an after-reload shot (`out/shots/AC2/`) show the seeded CTR-like contract — 26 410,00 EUR net / 31 692,00 gross, term 1.12.2026–4.02.2027 shifted 4 wd, PAUSE „Очаква междинно плащане“, the delivery pin „ръчно от Администратор … · Договорено с клиента“ — identical after a full reload. Focused sweep green: contract_module_route 3/3, contract_module_persist 3/3, contract_terms_api + contract_overrides green (exit 0).

## 2026-12-08 — Contract screen persistence: every zone 1–3 field writes to the database and reads back through the module alias
- **Cause:** ruling R-M2 — nothing on the contract screen may live only in the browser. Two fields of the spec's zones had no record at all: СПЕЦИФИКА ПО ИЗПЪЛНЕНИЕТО НА ОБЕКТА (the free-text execution note) and the free-text предмет behind „Друго“ / card 3.
- **Fix:** two additive columns (marked `-- module contracts (t3)` in `server/db.js`): `projects.execution_notes` and `contracts.subject_text`. `execution_notes` joins the project editor whitelist (the contracts role holds `projects` write); `subject_text` joins the contract editor whitelist and its operational list — it describes the signed document's предмет, so it stays editable after signing, like the day terms. The contract view now carries `execution_notes` next to the contract row. `contracts.special_terms` already existed and was already editable, so no column was added for it — the zone-1 right column writes there.
- Measured: `test/contract_module_persist.test.mjs` red on the old code (exit 1, 0/3 — unknown column, unlisted fields) → green 3/3 (notes, zone-2 parameters, signed-on date, operational post-signing edit, readiness fact, override with trace, stage percents and notes, sent proforma date — each written through its API and read back from `GET /api/contracts/:id`; both note writes found in `audit_log`). Sibling sweep green 24/24: change-request one-path/phase2/apply, contract terms API, overrides, pause.

## 2026-12-08 — „Договори“ module: one screen per contract at /contracts/:id, served by a thin server alias
- **Cause:** the contract view existed only inside the project card (`/projects/:id?tab=contract`). The operator asked for the contract to live in the left-menu module „Договори“, one screen per contract, persistent and module-specific (turn-3 brief, ruling R-M1).
- **Fix:** `GET /api/contracts/:id` in `server/routes_projects.js` resolves the contract's project and returns the very same `contractView` as `GET /api/projects/:pid/contract` — no second copy of the logic; unknown id → 404 „Няма договор“, a role without contracts read → 403. The web shell routes `/contracts/:id` to the new `web/src/pages/contract/ContractScreen.tsx` (skeleton for now; the four zones land in the next slices), and each row of the `/contracts` list opens it instead of the project card.
- Measured: `test/contract_module_route.test.mjs` red on the old code (exit 1: same-JSON and 403 assertions failed — the route did not exist), green 3/3 after (same JSON deep-equal, 404 unknown id, 403 brigadier). `npm run build` exit 0.

## 2026-12-07 — Change requests, phase 2: the last 8 record types get an editor, so an approved request obeys the create rules
- **Cause:** after phase 1, 8 record types still had no edit route of their own: task, proforma, payment request, lifecycle stage, attendance, document, material request and КС line. An approved change request for them was written by the generic `updateRow` in routes_change_requests.js, with no rules beyond the column type. Measured on the old code (`test/change_request_phase2.test.mjs`, red 5/5; each test stops at its first failure):
  - a task took the priority `bogus`; a proforma took the amount −10; a КС line took the quantity −5 (each request applied with 200);
  - a pending payment request changed from 500 to 700 still showed 500 in the manager's queue;
  - a delete request for a proforma was accepted (200).
  - Found while investigating, before the test was written: attendance took −8 hours, and a payment request approved at 500 could be raised to 50000 and stayed approved, with no new approval.
  - `status` was a change-request field of the proforma, outside the payments and the cancel action.
- **Fix:** one editor per type (server/editors.js `registerEditor`), next to the type's own routes, with the create rules; the change request calls it. The generic write is gone: a type without an editor is refused by name.
  - **task** (routes_technical.js): title, date, priority from the list, an active assignee, an existing department. A new assignee or department is announced again (`task.assigned`, key by row_version), so the new department is told.
  - **proforma** (routes_accounting.js): kind from the list, amount > 0, VAT, dates. A cancelled proforma is not edited. Amount, VAT and kind stay frozen once a payment is booked (the same rule the proforma screen has). The issue date cannot move after the date it was sent. A change of kind relinks the payment stage (Q4, moved here from the change-request type). `status` is no longer offered: it follows the payments and the cancel action.
  - **payment request** (routes_accounting.js): a change of amount, payee, category or the exceptional flag goes back for approval (operator decision): the request is pending again, its approvals row carries the new figure and is undecided, the earlier notice leaves the manager's queue (`superseded`) and a new `payment_request.updated` notice takes its place. `exceptional` follows the create rule (the flag, or an amount above the limit), so it cannot be switched off above the limit. A reason alone does not reopen the decision.
  - **lifecycle stage** (routes_projects.js): term and note; its status moves only through the stage route. The timeline names it `stage`, as the stage route does.
  - **attendance** (routes_brigade.js): date, hours ≥ 0, team. Moving a row onto a day the worker already has is refused by name (before: a database error).
  - **document** (routes_brigade.js): title and a listed category; a catalogue document keeps its category.
  - **material request** (routes_warehouse.js): needed-by date and note; its status moves only through the warehouse actions.
  - **КС line** (routes_projects.js): the offer's line rules (numbers ≥ 0, description and unit not blank), quantities and prices only by annex once the contract is signed, a removed line is not edited, the draft appendix follows once.
  - **Deletes:** proforma, payment request, document, lifecycle stage and material request refuse a delete request when it is made, each naming its own way (cancel, reject, skip, new version). A КС line delete marks it removed and the draft appendix follows. Tasks and attendance are still deleted.
  - Each editor writes its own `<type>.updated` event with routing and a label (routing.js, human.js); `CR_ROUTED_AS_UPDATE` is now empty, so `changed_by_request` only marks the history.
- **Test changes (operator-approved):**
  - `test/change_request_one_path.test.mjs` (phase 1) now has `PHASE2 = []`: no type is left without an editor.
  - `test/change_request_apply.test.mjs` (row_version guard): the generic `updateRow(db, e.table, …)` no longer exists, so it was taken off the list of allowed computed-table writes. Only the catalogue CRUD is left, so the guard is stricter.
- Measured:
  - New code: `test/change_request_phase2.test.mjs` 5/5; together with the change-request, date-gate and proforma-link tests, 30/30. Full suite 240/240 (2 `[emit]` lines, the same intended test replays as before). Web build clean.
  - Mutants: 29 written (`mutants-C.ps1`). Only C1 ran (the task priority check removed): killed, the phase-2 test went red. The other 28 were not run (the operator stopped the wait), so their result is not measured.
  - Not run for this commit: the check on a copy of the production backup (the AUTOINCREMENT migration of the previous commit was checked there) and the independent review.
- Not changed:
  - The payment request approve/reject route has no project guard.
  - An annex proforma writes no `proforma.issued`, and its amounts are not frozen.
  - A material request and a lifecycle stage can have their date and note edited in any status.
  - A delete writes no own event.

## 2026-12-07 — Every real event is written once: repeat cycles get their own key, ids never come back after a delete
- **Cause:** `emit` (core.js) writes an event with `ON CONFLICT(dedupe_key) DO NOTHING` and drops a duplicate silently. Some keys were too coarse, so a real second occurrence counted as a duplicate. Measured on the old code:
  - **Re-resolving an issue:** an issue resolved, reopened and resolved again wrote one `issue.resolved` (expected 2). The key was `issue.resolved:<id>`, so the second resolve notified nobody.
  - **Reopening a project:** four reopen requests wrote one `project.reopen_requested` (expected 4). The keys of the request, the rejection and the reopening used the approval row's id, and that row is reused for every cycle (one per project and kind).
  - **A record created after a delete:** the tables had no AUTOINCREMENT, so SQLite gave the deleted newest row's id to the next new record. The new issue got id 1 again, and with it the deleted record's history and keys (its `issue.reported` collides once a key names it).
- **Fix:**
  - `issue.resolved` key: `issue.resolved:<id>:<row_version before the resolve>`. Every resolve goes through `updateRow`, which bumps the version.
  - `project.reopen_requested`, `project.reopen_decided` and `project.reopened` keys: the id of the step's own audit row. `audit()` now returns its id, and the reopen request writes its audit row before the event. `row_version` cannot be used here: neither the request nor the rejection bumps the project row.
  - `payment_request.decided` key: `payment_request.decided:<id>:<row_version>`, so a request decided again after it went back for approval (the next commit) is announced.
  - `emit` writes `[emit] <type>: dedupe_key … already used — event not written` to the log when it drops an event. The full suite shows 2 such lines, both intended replays in tests (a repeated payment submit and a repeated offer confirm).
  - **AUTOINCREMENT** on the 19 tables whose records can be deleted (by a change request, the annex rejection or the stage-delete route): customers, products, smr_types, inquiries, offers, projects, transactions, proformas, payment_requests, accommodations, deliveries, assets, asset_allocations, tasks, issues, schedule_items, attendance, material_requests, contract_payments.
  - Existing databases are rebuilt once on start by `rebuildFromSchema` (db.js). It generalises the earlier `rebuildForNewUnique`: it rebuilds when the uniqueness rule or AUTOINCREMENT differs from SCHEMA. Every row and id is kept, only the columns both tables have are copied, and it runs in one transaction. The SCHEMA runs again afterwards, so indexes come back.
  - When AUTOINCREMENT is added, the id counter starts above every id the history (audit_log, events) already names for that record type. A record deleted before this change would otherwise still give its id and its history to the next new record.
  - If a table's rows do not fit the definition, it is left as it is with one `[db]` line in the log, and the server still starts.
- **Found on the way, fixed because this change made it worse:** deciding a project reopen never took the request out of the manager's queue: its event stayed `approval_status = 'pending'`. With one event per cycle, every cycle would have left one more stale entry. `reopen-decide` now calls `resolveApproval`, as contracts and payment requests already do.
- **Guards** (`test/event_keys.test.mjs`, 6 tests):
  - Two resolves give 2 events, and the second is processed.
  - 4 reopen requests, 2 rejections and 2 reopenings each give their own event, and none stays pending in the queue.
  - A delete followed by a new record gives a new id, its own `issue.reported` and its own history.
  - A dropped duplicate is logged once; an event without a key never collides.
  - Migration of an old-shape database with all 19 tables: rows, ids and a column that only production has are kept; the counter starts above the history's id 9; a second start changes nothing; no foreign-key violations.
  - A table whose rows do not fit is left as it is and logged, and the other tables are still rebuilt.
- Measured:
  - Red run on the old code (first version of the tests: three reopen requests, no legacy column): the first 5 tests fail for the reasons above. The rejected-rows test was added later; on the old code it fails because nothing is rebuilt or logged, and mutant B10 kills it.
  - New code: 6/6 pass. Full suite 235/235, existing tests unchanged.
  - 11 mutants, all killed: the old keys (×4), a silent drop, issues without AUTOINCREMENT, a rebuild that ignores AUTOINCREMENT, no counter seed, the queue entry left pending, copying columns the new table lacks, and a failed rebuild that stops the start. The first run had B11 (old key for the rejection) surviving, because the test had only one rejection; a second rejection was added and B11 is now killed.
  - Copy of the production backup `synchro-auto-2026-12-07` (read-only download, deleted afterwards):
    - all 19 tables were rebuilt with AUTOINCREMENT, rows and ids unchanged (counts, max and sum of ids compared per table);
    - 0 foreign-key violations before and after; integrity check ok; no half-built table; no `[db]` error; start time 153 ms; a second start is a no-op;
    - production had one asset id (1) in its history with no row left (deleted). Its counter now starts at 1, so the next asset is 2 and does not inherit that history;
    - all 12 numeric settings in production hold numbers, so the new settings gate (previous entry) refuses no stored value.
- Not changed: keys built from `Date.now()` (`contract.lines_changed`, `project_line.materials_changed`) are left; two separate requests in the same millisecond is the only way they collide.

## 2026-12-07 — One type gate for request input: numbers, yes/no and links are checked, never stored as text
- **Cause:** several routes copied request values straight into the database. `pick()` (app.js) copies raw values, and SQLite stores a non-numeric string as TEXT even in a REAL or INTEGER column. Measured on the old code:
  - `PATCH /api/products/:id {min_stock:'abc'}` stored the text. `unit_cost: 'abc'` on create was stored too.
  - A cleared VAT field in the settings screen stored `''`. The next proforma without its own VAT got 0 % VAT, and `vat_pct: 'abc'` made it fail with a 500.
  - `POST /api/offers {validity_months:'abc'}` silently stored 1, while the edit route refuses the same value.
  - A wrong link id (`technical_id: 99999`, `inquiry_id: 99999`, `depends_on: true`) ended in a 500 instead of a 400 that names the field.
  - `payment_urgency: ''` ended in a 500 (NOT NULL), and there was no check against the list of urgency levels.
  - `courier_pallets: "1"` against a stored 1 raised a `project.site_changed` event for a change that did not happen. `technical_id: "5"` did the same for `project.assigned`, by code reading.
  - A change request with `{active: "0"}` re-activated the product: `coerce` read any non-empty text as yes. A bad number in a request was accepted when submitted and failed only on approval.
- **Fix — one gate** (`server/app.js`):
  - `bool` accepts only true/false, 1/0 and '1'/'0'.
  - `int` checks for a whole number between a minimum and a maximum.
  - `refId` checks that the linked record exists, optionally narrowed (same project, active user). It returns the checked id, so the id is stored as a number.
  - `typed(f, spec)` checks the typed fields of a picked body in place. A required field sent empty is refused with a 400 that names it, instead of reaching the NOT NULL constraint.
  - Every column's kind comes from an explicit spec. The table's declared types are not used: `migrateColumns` strips NOT NULL from later columns, so production and a fresh database differ, and INTEGER does not tell a yes/no from a count or a link.
- **Where the gate applies:**
  - Catalogue crud, create and edit: products (`unit_cost`, `unit_price`, `min_stock` required numbers; `pallet_qty` optional; `active` yes/no) and SMR types (`labour_norm_h`, `active`).
  - Settings: 12 numeric keys (`NUM_SETTINGS`). An empty or non-numeric value is refused and nothing in that save is stored. `weather_min_temp` may be negative.
  - Contract `payment_terms_days`: a whole number from 0 to `MAX_TERM_DAYS`.
  - Offer `prelim_days`: a whole number, or empty. `POST /api/offers` refuses a bad `validity_months` the way edit does; with none given it is still 1.
  - The `active` flag of accountable persons and cost centres.
  - Project `courier_pallets`: yes/no. It is relabelled „Офисът приема палети“ in human.js and in the request form, matching the project card. `payment_urgency`: one of the listed levels. `technical_id` and `brigadier_id`: an existing user. The values are typed before the change checks, so the comparison is number against number.
  - Links that are checked and stored as numbers: offer `inquiry_id`; offer line `smr_type_id`, `product_id`, `image_document_id` and section `image_document_id`; task `assignee_id` (active user); schedule `project_line_id` and `depends_on` (same project); issue edit `product_id` and `project_line_id` (the line must be from the issue's own project, as on reporting).
  - Change requests: `coerce` reads yes/no strictly, and `courier_pallets` and `needs_approval` are added to the yes/no list (the client copy was missing `needs_approval`). `coerce` also runs when the request is submitted, so a bad number or yes/no is refused then, as dates already were.
- **Guards** (`test/type_gate.test.mjs`, 5 tests): catalogue create and edit, settings (a refused save changes nothing), contract/offer/registers/project (including no event for a value sent again as text), links on tasks, schedule and issues, and change requests ("0" stays no; a bad value is refused at submit).
- Measured:
  - Red run on the old code: 5/5 fail for the reasons above.
  - New code: 5/5 pass. Full suite 229/229, existing tests unchanged. Web build clean.
  - 20 mutants: 19 killed. A19 (bind the raw task assignee instead of the checked id) survives as an equivalent mutant: `refId` has already refused anything that is not an existing id, and SQLite stores digits in an INTEGER column as the same integer.
- Not changed (found, not in this fix): pallets, beds and sort numbers are not rounded to whole numbers; `PATCH /api/accommodations/:id {beds:null}` cannot clear the beds (400).

## 2026-12-07 — An approved change request edits through the record's own route rules (one write path, phase 1 of 2)
- **Cause:** approving an edit change request was a second write path. `applyEdit` wrote the proposed values with a bare `updateRow` and skipped every rule of the record's own edit route. Measured on 10 of 10 reproductions: a machine double-booked over another allocation, an issue „resolved" with no resolution, a schedule item ending before it starts, a delivery jumping from „planned" to „delivered" (skipping „in transit" and the stock issue), −5 pallets, a 150 % offer discount, and a signed contract's installation start moved without an annex. The other 3 (attendance −8 h, proforma −10, payment request raised after approval) are on types without an own edit route: phase 2.
- **Fix — one write path** (`server/editors.js`, new): each of the 14 types with an own edit route has that route's body as an editor function `edit…(user, id, body, { guard })` (rules → write → events), registered per database. The route keeps its module permission and passes its project check as `guard`; its behaviour is unchanged (all existing tests pass unchanged). An approved change request calls the same editor with the proposed values: same refusals, same write, same events and side effects. The FROZEN checks stay on top. Types: customer, product, smr (`app.js` crud), inquiry, offer (`routes_offers.js`; the offer's own custom apply is gone), project, contract (`routes_projects.js`; the contract editor takes the contract id), transaction, accommodation (`routes_accounting.js`; the duplicate `settleRow` in `applyEdit` is gone — the editor does it), delivery, asset, asset_allocation (`routes_logistics.js`), issue (`routes_brigade.js`), schedule_item (`routes_technical.js`).
- **The request form's values are read as the column's kind first** (`coerce`, found by the pre-commit review): the form sends yes/no as `true`/`false`, which node:sqlite cannot bind, so deactivating a product or SMR type by request failed („Provided value cannot be bound"). A number field typed as text was refused before and would have been stored as text. `coerce` now only decodes the form before the editor; it decides nothing.
- **Fields with no edit path of their own are no longer offered:** project `planned_start`, `planned_end`, `actual_start`, `actual_end` (they follow the schedule and the stages) and `geo_label` (follows the coordinates); transaction `direction` (fixed when recorded). A request stored earlier with one of them is refused when it is applied. Production had 0 such requests.
- **Notifications** (`server/routing.js` `CR_ROUTED_AS_UPDATE`): for the 14 editor types `<type>.changed_by_request` only marks the history (timeline); the editor's own events notify, so nobody is told twice. For the 8 phase-2 types it still routes like `<type>.updated` (none of them has such an entry today, so it is timeline only, as before).
- **Guards** (`test/change_request_one_path.test.mjs`, 7 tests): refusal parity (own route 400 = request 400, same message, table unchanged; 11 cases), valid-edit parity (events, search index, `resolved_at`, delivery → request fulfilled + stock issued; 14 types), no double notices, every non-phase-2 type has an editor that takes every offered field and the routing set equals the phase-2 list, each own route still refuses a record of a project the user may not see (6 routes, with an own-project control), the form's yes/no and numbers, and the removed fields (form and submit).
- Measured:
  - Red run on the old code: refusal parity, valid-edit parity, guard and removed fields fail for the reasons above; no-double-notice passes (it is a regression guard: it fails if the routing set is not narrowed). The project-guard and form-value tests were added after that run and were not run on the old code; they are killed by their mutants.
  - New code: 7/7. Full suite 224/224 (existing tests unchanged). Web build clean.
  - 14 mutants, all killed: issue editor / crud editors not registered, `applyEdit` ignoring the editor, routing not narrowed, `planned_start` / `direction` offered again, delivery editor losing `status`, each of 6 project guards skipped, and the form's values not decoded.
  - Pre-commit review (4 lenses, each finding checked by 2 skeptics): the boolean/number decoding (fixed above), a test case for `direction` that also passed on the old code because FROZEN refuses it first (now checked in the form's field list), and a wrong comment on the routing set (fixed). Not fixed here, see below: re-resolving an issue.
  - Clone of the production backup `synchro-auto-2026-12-07`, d12a53c vs new code: 23 endpoints, all 200, 22 identical; the one difference is `/api/change-requests/meta` without the removed fields. Production has 0 edit requests with values, so there was nothing real to replay. The copies were deleted.
- Not changed (found, left for separate tasks):
  - Resolving an issue a second time (after reopening) notifies nobody, on the own route and now also by request: `issue.resolved` has a fixed `dedupe_key` per issue. Before, the request's own event reached the technician.
  - The own catalogue and project routes do not check number fields (`min_stock: 'abc'` is stored as text by `PATCH /api/products/:id`). The request path refuses it through `coerce`.
  - Phase 2: the 8 types without an own edit route (task, proforma, payment request, lifecycle stage, attendance, document, material request, KS line) still use the generic write.

## 2026-12-07 — An approved change request is applied for every record type (row_version on 5 tables)
- **Cause:** `server/core.js` `updateRow` always writes `row_version = row_version + 1`. Approving an edit change request goes through `applyEdit`, then `updateRow`. Five of the 22 record types offered for change requests live in tables that never had `row_version`: tasks, lifecycle stages (`project_stages`), material requests, attendance and documents. They have been in the list since 4162a86 („Governance core"). Approving an edit on any of them failed with „Неуспешно прилагане: no such column: row_version", the whole transaction rolled back, and the request stayed pending for good (it could only be rejected). The other 17 types worked. Production had 0 change requests of these 5 types (7 in total, all on projects and contracts), so nobody was stuck.
- **Fix** (`server/db.js` SCHEMA): the 5 tables get `row_version INTEGER NOT NULL DEFAULT 1`. In `project_stages` and `attendance` it goes before the table's `UNIQUE (…)`. Existing databases get the column from `migrateColumns` when the server starts, and old rows start at 1. Rejected alternative: letting `updateRow` skip the column when a table lacks it. That would hide the gap and drop the guard against two people changing the same record at once.
- **Status of tasks and material requests is no longer offered in change requests** (found by the pre-commit review, checked in the code). Once approval works, a change request with `{status: …}` would set the status directly and skip what the actions do around it:
  - On a material request, approving reserves stock, cancelling releases it, and issuing needs „approved" (`routes_warehouse.js`). A cancelled request would have kept its reservations, and an „approved" one without reservations could have been issued.
  - On a task, „done" sets `done_at` and records `task.done` (`routes_technical.js`).
  - `status` is taken out of the change-request fields of both types. The form takes its fields from `/api/change-requests/meta`, so it no longer offers it. A request stored earlier with `status` is refused when it is applied.
  - The same class existed before this change on other types: for example a delivery status set through a change request skips `DELIVERY_FLOW` and the issue on „delivered". It is left for a separate task.
- **Guards** (`test/change_request_apply.test.mjs`):
  - An approved edit is applied for all 22 types. A new type without a fixture row fails the test.
  - The status of a task or a material request cannot be changed through a change request: refused at submit and at apply, and not in the form.
  - Every table whose `row_version` the server bumps has the column. That covers the change-request types, the generic catalogue CRUD, each `updateRow(db, '<table>', …)` call, and each raw `UPDATE <table> SET … row_version = row_version + 1` in `server/`. An `updateRow` call with a computed table, other than the two known ones (crud, change requests), fails the guard until its tables are added.
  - On an existing database without the column, `migrateColumns` adds it to every such table, with rows at 1 and nothing lost.
- Measured:
  - Reproduced on all 22 types: 17 applied and the same 5 failed. With only the column added to the test database, 22/22 applied.
  - New tests: on dc019a0 the 3 row_version tests fail (the same 5 types, requests left pending). On the new code 4/4 pass.
  - 10 mutants, all killed: the column taken out of each table (5), a migration that skips missing columns, status offered again (task, material request), a raw `row_version` bump on a table without it, and an `updateRow` call with a computed table.
  - Pre-commit review (2 independent reviewers, migration and consumers): the migration side found nothing. The consumer side found the status bypass above, the guard blind to raw bumps (both fixed), the row_version counter below, and a stale comment in `test/date_gate.test.mjs` (fixed; comment only, no assertion changed).
  - Full suite 217/217. Web type check is clean (no web change).
  - Clone of the production backup `pre-deploy-20261207-012330`, dc019a0 vs new code: 36 endpoints (including tasks, documents, attendance, material requests and change requests per project), all 200, 0 changed values. The only addition is the field `row_version` in 4 kinds of response (stages 110, documents 6, tasks 6, material requests 1). The migration added the column on all 5 tables, with every row at 1 (6 tasks, 110 stages, 1 material request, 0 attendance, 28 documents). The copies were deleted.
- Not changed: the direct status routes for these tables (for example `UPDATE tasks SET status …` in `routes_technical.js`) do not bump `row_version`. No screen sends `row_version` for these 5 tables yet, so nothing depends on it.

## 2026-12-07 — One date gate: a day that does not exist (2026-02-31) is refused on every route
- **Cause:** `Date.parse('2026-02-31')` is not NaN. It rolls over to 03-03. Four route files each had their own copy of `reqDate`, and signing had its own check. All of them checked the format plus `isNaN(Date.parse(…))`, so 2026-02-31 passed and was stored. Several routes had no date check at all: contract PATCH, inquiries, offers, material requests, the payment plan `due_on` (format only), the ledger filters and the attendance report filters. A change request could carry such a date into any table.
- **One gate** (`server/app.js` `reqDate(v, label, { required })`, built on `calc.js` `calendarDay`):
  - An empty optional value becomes null.
  - A wrong format gives „Невалидна дата за „…“".
  - A day that does not exist gives „Такава дата няма в календара: „…“".
  - The 4 local copies (accounting, brigade, logistics, technical) and the signing check are removed. These routes now use the gate: proformas, transactions, ledger from/to, accommodations, deliveries, asset allocations, attendance, tasks, schedule, progress, inquiries POST/PATCH, offer PUT, material requests `needed_by`, the attendance report from/to, contract PATCH (`delivery_deadline`, `install_start`, `install_deadline`), payment-plan `due_on`, and signing (`signed_on`, installation start and deadline).
  - `ledger_rules.js` `bankDate` keeps its wording but now calls `calendarDay`. It already did a round-trip check of its own, so the payment routes refused 2026-02-31 before this change too.
- **Change requests** (`server/routes_change_requests.js` `DATE_COLS`): the date fields are named in one list. A request is refused when it is submitted (400 at once) and checked again when it is applied, so a request stored before this rule cannot write such a date.
- **Guards** (`test/date_gate.test.mjs`):
  - No server file may check a date with `Date.parse` by hand; only `calc.js` does.
  - Every change-request field that looks like a date must be in `DATE_COLS`. `schedule_items.depends_on` is the one exception: it is an id.
- Measured:
  - Red run on the old code: all 24 table routes accepted 2026-02-31 with 200, and signing with `signed_on` 2026-02-31 succeeded. The guard found 6 hand checks (domain.js, ledger_rules.js, and the 4 route files), and `DATE_COLS` did not exist.
  - New code: 4/4 tests pass. The route table has 28 routes, 2 signing cases and a change request applied after its payload was changed. Each one returns 400, and the table it writes to is unchanged.
  - 15 mutants, one for each place the gate was taken out. All 15 were killed. On the first run the bank-date mutant survived: the 4 payment routes that use `bankDate` (proforma paid, project payment, supplier-order payment, confirm) were missing from the table. They were added and the mutant is now killed.
  - Full suite 213/213. Web type check is clean (no web change).
  - Read-only scan of a copy of the production backup `pre-deploy-20261207-012330`: 72 tables, 4617 cells that start with a date, 0 days that do not exist. The scanner was first checked against a seeded copy, where it found all 3 bad values (one inside a timestamp, one in a WITHOUT ROWID table). The copy was deleted afterwards. Nothing to fix in production data.
- **Found, not fixed (older defect):** approving a change request on a task fails with „Неуспешно прилагане: no such column: row_version". `updateRow` needs `row_version` and the `tasks` table does not have it. The test covers the apply path on a proforma instead.

## 2026-12-07 — Each proforma records the payment stage it bills (QUESTIONS Q4)
- **Cause:** a proforma had no link to its stage. With one stage of a kind the readers guessed it by kind; with 2+ interim stages no proforma matched any stage, so zone 3 showed no document and no sent date, the PAUSE ignored a proforma that was sent in time, a payment against the 2nd interim proforma counted for no stage, and a payment named by stage settled the oldest open proforma of the kind, even one that billed another stage.
- **One link, one rule** (`server/db.js` `proformas.contract_payment_id`; `server/payments.js` `stageForProforma`): if a stage is named it must belong to this project's contract, be of the proforma's kind and not already be billed by another live proforma (otherwise 400). If none is named, the proforma takes the first stage of its kind (by seq, with an amount) that no live proforma bills yet. If no such stage is left, or the proforma is an annex proforma or of kind „Друга", there is no stage: it is an additional proforma. A cancelled proforma frees its stage.
- **Writers:** `POST /api/proformas` (optional `contract_payment_id`), the advance proforma issued at signing (`server/domain.js`), and a change request that changes a proforma's kind (it moves to the next free stage of the new kind). The change-request path cannot restore a cancelled proforma: its status is frozen there already. „Нова проформа" (`web/src/pages/Accounting.tsx`) picks the next stage no live proforma bills and sends it. Removing a stage from a draft plan is refused while a live proforma bills it. The link is `ON DELETE SET NULL`: when a stage is removed by any path, a proforma that billed it is left with no stage. Without that clause the first full-suite run failed (`payments.test.mjs` „after signing, Accounting can correct…", which removes all stages of a signed contract: FOREIGN KEY constraint failed).
- **Readers:**
  - `stageProforma` (contract terms, PAUSE, schedule) already preferred the link. It now finds one.
  - A payment against a proforma counts for that proforma's stage.
  - A payment named only by stage settles that stage's open proforma, otherwise the oldest open unlinked one, never one that bills another stage.
  - The ledger refuses a proforma/stage pair that contradicts the link: „Проформата е издадена за друг етап".
- **Existing data:** `backfillProformaStages` links the proformas issued before the column existed. A proforma whose own payments already name exactly one stage takes that stage. A proforma whose payments name different stages stays unlinked, so no payment written before the link contradicts it. The rest follow the rule for a new proforma, in the order they were issued. Cancelled, annex and „Друга" proformas stay unlinked. `ensureProformaStageBackfill` (`openDb`) runs it until it has finished once: the mark `settings.proforma_stage_backfill` is written in the same transaction, so a start that failed half-way runs it again, while a finished one never re-links additional proformas issued later.
- **Pre-deploy review** (4 reviewers, every finding re-checked by a skeptic) found 2 real defects in the first version of this change, both reproduced, and 1 smaller one:
  - (1) The backfill went by issue order only. A payment written earlier, which named stage 2 but settled the oldest proforma, became a contradicting pair, and the new ledger check then refused any edit of that payment.
  - (2) A stage the client had already paid in full by naming it, with no proforma, counted as free. The next proforma attached to it and its payment was counted twice.
  - (3) The backfill had no retry.
  - All 3 are fixed above. The rule now also skips a stage the client already paid in full with other money: zone 3's reading of the stage, leaving out the payments made on the proforma being linked. On the server this is `milestoneRows(…, without)`; the form uses the stage's `paid_at`, because a new proforma has no payments yet. Production data was not affected by any of the 3 defects (the clone check below shows 0 contradicting pairs).
  - The first version of fix (2) counted the proforma's own payments. On the clone check it left PF-0002 and PF-0003, which had paid their own stages, unlinked (2 of 4 linked instead of 4). This was caught before shipping; it has a test of its own and a mutant.
- Measured:
  - `test/proforma_stage_link.test.mjs` has 10 tests. On a5e6a02 the first 6 fail (some only on the missing column). The 3 review tests fail on 9ff0f8e (order-only backfill, paid stage billed again, no mark). The own-payments test fails on the first version of the fix (null instead of the final stage). On the new code all 10 pass.
  - 17 mutants were killed, one per writer, reader and guard, plus the SET NULL clause, the payment-named backfill, conflicting payments, the paid stage, own payments and the mark. The first run of the conflicting-payments mutant survived, so its test was made stricter (the conflicting proforma is now issued before a free stage).
  - Full suite 209/209. Web build and type check are clean.
  - Clone of the production backup from 07.12 00:42, a5e6a02 vs new code: 18 endpoints, 0 changed values. The migration linked 4/4 proformas (PF-0001 → p3 advance; PF-0002/3/4 → p5 advance / interim / final) and wrote the mark „linked 4". No payment contradicts a link, no stage is billed twice, `on_delete = SET NULL`.

## 2026-12-07 — Contract terms: guards from the pre-deploy review (before the first deploy of T1–T7)
- **PAUSE judges the send date at d0** (`server/calc.js` `pauseOf`): an interim proforma counts as sent only if it was sent before d0 — the same rule as the payment on the line above; a send date typed later no longer lifts a pause that held (before: a late `sent_at` made the pause vanish while the client still had not paid).
- **Stage pins only on working-day contracts** (`server/routes_projects.js`): the contract view applies a hand-set stage due date only while the contract counts working days (the rule for creating one), so a contract switched back to calendar days shows its typed due date; clearing a pin (`DELETE …/terms/…`) is allowed whatever the unit, so a leftover pin can always be removed.
- **No negative delivery period**: PATCH refuses an internal production term longer than the contract production + delivery term (400, row unchanged); the engine shows no delivery date rather than one before production ends.
- **Limits** — one number `MAX_TERM_DAYS = 2000` (`server/calc.js`) for the PATCH day counts and the engine (`addWorkdays` returns unknown past it); the card-4 pause-shift count stops at 5000; hand-set dates within 10 years of today. Measured on the old engine: a contract with 10 000 000 production days took 146 s per view (blocks every user); now < 500 ms with the date shown as unknown.
- **Dates that exist** — `calendarDay()` (round-trip, as `ledger_rules.js` does) for hand-set dates, the readiness letter and the proforma sent date: 2026-02-31 is refused instead of silently becoming 03.03.
- Measured: `test/contract_terms_guards.test.mjs` 6 tests red on 1dbcd41 → green; 9 mutants killed (one per guard); full suite 199/199. Not fixed here (follow-up): a proforma has no link to its stage (`proformas.contract_payment_id`, QUESTIONS Q4) — with 2+ interim stages none is matched; older routes (brigade, logistics, technical, payment plan `due_on`) still accept 2026-02-31.

## 2026-12-06 — Logistics + contract terms, phase 1a: working-day engine, overrides, payment schedule (DESIGN §9 T1–T7)
- **T1 working-day calendar** (`server/calc.js`): `bgHolidays(y)` = fixed official holidays + the four Orthodox Easter days (Julian computus + 13) + for a fixed holiday on Saturday/Sunday the next day that is neither weekend nor holiday (e.g. 28.12.2026, 04.05.2027); `isWorkday`, `addWorkdays(d, n)` (start day not counted, `n < 0` walks back), `nextWorkday`; `workCalendar(db)` adds the decree days of the new table `holiday_adjustments` (`rest` / `work`). Nothing stored, every read computes. Measured: `workdays` 3 tests red on the old code (missing export) → green; 3 mutants killed; full suite 174/174.
- **T2 override store** (`server/db.js` table `term_overrides`, `server/core.js` `setOverride` / `clearOverride` / `activeOverrides`): a hand-set value supersedes the active row (who and when kept, `formula_value` = the engine value at that moment), clearing supersedes it too and the field returns to the formula; nothing is deleted. Each change = audit row (`override` / `override_cleared`, before → after) + event (default `contract.updated`, an existing type with a Bulgarian name and routing). Measured: `term_overrides` red (missing export) → green; mutant „old row not superseded" killed; full suite 175/175.
- **T3 contract engine** (`server/calc.js` `contractTerms(c, ctx)`, pure): Ден 0 (advance fully booked, or signing when the advance is 0 %) → production → unpaused planned delivery (only for the interim due = −5 wd) → PAUSE judged at the first working day after production (interim not fully booked and proforma not sent or 3 wd of grace over; readiness letter required and not dated before that day; lifts on the later condition, open while one has no date → dates roll forward with today, flagged forecast) → delivery → montage (start day = day 1) → final due; advance due = latest of signing / proforma issued / proforma sent + 5 wd. Subject kinds supply+install / supply only / service only. Each date = `{value, formula, override}`; an override pins its field and later fields follow the pinned value. Start-day convention `A` (default) / `B` (Ден 0 counts as production day 1). Measured: `contract_terms` 8 tests red (missing export) → green: CTR-2026-005 under A exactly as DESIGN §5.6, amounts 13 205,01 / 15 846,01 / 7 923,01 / 9 507,61 / 5 282,00 / 6 338,40, later-of lift both ways, partial interim keeps the pause, B values hand-worked in the lane's `out\convention-B.md`; 3 mutants killed; full suite 183/183.
- **T4 contract wiring** (`server/db.js` contracts `days_unit` default `'calendar'`, `subject_kind`, `internal_prod_days`, `internal_delivery_days`, `final_payment_days`, `readiness_letter_required`; setting `terms_day0_convention` = `A`; `server/routes_projects.js`): `GET /api/projects/:pid/contract` adds `terms` from the engine only when `days_unit = 'working'` (holidays incl. `holiday_adjustments`, hand-set terms, today, the setting), and for such a contract `deadline_start`, `delivery_due`, `final_deadline` follow the engine so every reader sees one deadline; calendar-day contracts are computed exactly as before. `PATCH` takes the new fields (validated); the unit changes only on an unsigned contract with no booked money — otherwise 400 „Смяната към работни дни за подписан договор става с отделна стъпка за преобразуване.", row unchanged (ruling R-C1; the conversion step itself is later). Measured: `contract_terms_api` 4 tests red → green; mutants „engine on calendar rows" (also fails the existing `finance_ledger` deadline test) and „guard removed" killed; full suite 187/187 (run without the two T5/T6 test files written ahead of their code).
- **T5 sent + readiness**: `POST /api/proformas/:id/sent {sent_at}` (finance write) records the day the proforma went to the client once — a second call, a date before issue or in the future is refused; audit `sent` + event (`contract_payment.changed`, an existing type: a new `proforma.sent` type needs a label in `server/human.js`, outside this change). New table `document_facts`; `PUT /api/projects/:pid/contract/facts/readiness_date {value}` (contracts write) stores the readiness letter date as a confirmed hand-typed fact (a correction = a new row, the latest counts; no future dates); the contract view shows `readiness_date` and the engine uses the proforma `sent_at` (advance due, interim grace) and the letter (PAUSE). Measured: `contract_pause` 2 tests red (unknown action / missing route) → green; mutant „sent_at ignored" killed; suite 189/189 (without the T6 test file written ahead).
- **T6 hand-set terms** (`server/routes_projects.js`): `PUT|DELETE /api/projects/:pid/contract/terms/:field {value, reason}` (contracts write) pins one of the contract-card dates (advance due, Ден 0, production start/end, interim due, delivery start/deadline, montage start/end, final due) over its formula through `setOverride` — the trace keeps the formula value of that moment, who, when and why; later dates follow the pinned value, a date pinned on its own stays put; DELETE returns the field to the formula. `PUT|DELETE /api/contract-payments/:id/terms/due_on` (accounting or contracts write) pins a stage due date the same way (event `contract_payment.changed`); amounts are not set here. Only working-day contracts have pins; other fields, a non-date value or an empty body → 400, technical → 403. Measured: `contract_overrides` 2 tests red (404) → green: CTR-2026-005 deadline 05.01 → 08.01 moves montage to 11.01–04.02 and the final due to 24.02; mutants „dependents read the formula parent" and „locked field recomputed" killed; full suite 191/191.
- **T7 payment schedule** (`server/payments.js` `milestones()`, `stageProforma`, `stageStatus`; `server/calc.js` `dueOf`; `server/routes_projects.js`): every stage now carries what zone 3 shows, read from the records — `document` (the invoice that replaced the stage proforma, else the proforma), `sent_at` (from the proforma), `last_paid_at` (date of the latest paid row; `paid_at` stays the day the amount was reached), `status` paid / partial / upcoming / overdue (nothing received and the due date past), `remainder`; the contract view adds `due {value, formula, override}`: the contract-term date for working-day contracts (advance / interim / final due), the typed date otherwise, a hand-set stage due date (T6) wins. The stage-proforma rule and the override trace are one function each, shared by the contract terms and the schedule; the T6 stage pin now takes its formula value from `due`. Measured: `payment_schedule` 2 tests red (fields missing) → green: two tranches 21.12 + 29.12 → last payment 29.12, paid; one tranche → partial with remainder; invoice replaces proforma; CTR-2026-005 dues 04.12 / 22.12 / 19.02; mutant „last_paid_at = first tranche" killed; full suite 193/193. Other readers of `milestones()` (dashboard) still see the typed `due_on` for status — a working-day contract's engine due date reaches only the contract view in this phase.

## 2026-11-29 — Тъмния 3, the open points: material request from the site card, client contacts, schedule from man-days (т. 2, 3, 8)
- Operator answers: т.2 „Остава + бутон в картона", т.3 „Само данни за контакт", т.8 „Дни = надници ÷ работници".
- **т.2** the project card has „Заяви материали" (technical write): it opens Технически → Материали with the request already open (`?tab=materials&focus=request`). When the КС has no materials the request says why the list is empty and where to enter them (confirmed offer → „Материали (в КС)" or КС и рецепти → ✎ материали), and that „извън КС" with a reason goes to the Manager. The request logic itself is unchanged.
- **т.3** `PATCH /api/projects/:id/customer-contact` (projects write + access to the project — the site technician too): contact person, phone, e-mail; e-mail checked; name, ЕИК, address stay with Клиенти. One customer row, so the new contact shows on every project of the client; recorded as `customer.updated` with the project (history shows old → new). „Клиент и обект" has „✎ Контакти".
- **т.8** with „Брой работници в бригадата" on the offer, at confirmation each work line lasts ⌈qty × надници per unit ÷ workers⌉ days (a line without man-days keeps its planned days); at signing every dated activity carries the brigade size, and the contract calendar shows „… · N души". Existing projects keep their schedules (no brigade size was typed when they were confirmed).
- **Measured:** `tamnia3` +2 tests (contacts; 100 м² × 0.05 надници ÷ 2 = 3 days, a line without man-days keeps 2, dated 02–04.03 and 05–06.03 with crew 2, calendar „· 2 души") — both fail on the old code and pass on the new; full suite **171/171**; build clean. On a :4801 clone of the 13:04 live snapshot (deleted): PRJ-2026-005 header has „Заяви материали", which opens the request with the empty-КС hint; „✎ Контакти" saved phone „0888 777 000" and the strip shows it.

## 2026-11-29 — Тъмния 3: contracts to the Manager, proforma from the payment plan, products, brigade size, site names (т. 1, 4, 7, 9, 10, 11, 12, 13)
- **т.1 — every contract goes to the Manager.** Cause: a standard contract's „Изпрати за одобрение" told only Договори (`affected: ['contracts']`, no pending approval) and Договори could approve it itself; only contracts with special terms reached the Manager. Now every submit is a pending approval in the Manager's queue and notices, and only `approvals:approve` can click Одобри (operator decision „Договорите винаги се одобряват от Управител"). The card says „Чака одобрение от Управител". There is no e-mail sending in the system — sending to the client stays manual.
- **т.4 — proforma amount from the contract's payment plan.** „Нова проформа" fills the amount and VAT % from the stage of the chosen kind (Аванс / next unbilled Междинна / Окончателна), editable, never overwriting a typed amount; when that stage already has a proforma it warns with its code instead of filling (live case: PF-0002 · 13 205,01 for CTR-0005 was issued automatically at signing and the tester was about to issue a second advance). The contract card shows „Стойност … без ДДС".
- **т.7** „Клиент и обект": the client is one horizontal strip; the site form below is full width in 3 columns.
- **т.9** Оферта → „Бележки и логика": „Брой работници в бригадата" (typed by hand, ≥1; the offer keeps counting man-days), kept on `offer_versions.crew_size`, copied into a new revision, editable through change requests.
- **т.10** product unit from a list (бр., м, м², м³, кг, т, л, к-т, ч + units already used) with „друга…" for a new one.
- **т.11** product: „Производител / доставчик" and „Доставя се от" (град, държава, адрес) — new `products` columns (additive migration); supplier shown in the catalog list.
- **т.12** a product's КОД can be changed by anyone with catalog write: unique, non-empty, recorded in history (old → new). Links are by id, so warehouse, requests and recipes show the new code; offer and КС lines keep the code they were written with. Customers keep their running number.
- **т.13** Склад: requests, movements and reservations show „PRJ-… — site name".
- **Measured:** tests `tamnia3` (4 new) — each fails on the old code (т.1: no Manager notice / not in queue; т.10–12: code not changed) and passes on the new; full suite **169/169**; `npm run build` clean. On a :4801 clone of this morning's live snapshot (deleted afterwards): Аванс for PRJ-2026-005 warns „PF-0002 · 13 205,01" and does not fill; Междинна fills 7923.01 / 20%; Окончателна 5282; a typed 1000 survives a kind change; contract card „Стойност 26 410,02 EUR без ДДС"; client strip 3 columns, site form 3 columns; MAT-002 → SBR-01 with supplier saved (the new columns migrate on the real schema); offer 5 brigade size 3 saved; Склад → Заявки „MRQ-0001 PRJ-2026-005 — Детска площадка Театрална".
- **Not built (open questions):** т.2 (what the technician's material request is missing), т.3 (technician editing client contact fields), т.8 (how the schedule uses the brigade size).

## 2026-11-29 — „Издай" stayed disabled on a filled-in proforma (Тъмния 3, т. 5)
- **Cause:** with Счетоводство on „Всички обекти" the new-record form starts with no project, but the shared project dropdown (`ProjSelect` in `web/src/pages/Accounting.tsx`) had no empty entry. A select whose value matches no option makes the browser display the first project, so the dialog looked filled in (PRJ-2026-005 in the report) while the form held nothing and „Издай" stayed disabled.
- **Fix, in the one shared dropdown:** it always has an empty first entry („— изберете —", or the existing „— без обект —" where a project is optional), as Logistics' own dropdown already did. An edited record whose project is not in the list (archived) now shows as itself — „PRJ-… — … (архивиран)" — instead of a neighbour's name. Covers Нова проформа, Нов запис за настаняване, Нова поръчка към доставчик (also opened from Логистика) and the transaction edit form.
- **Measured on a :4801 clone of a DB copy (deleted afterwards):** before — dialog shows PRJ-2026-003, form value `''`, amount 13000, „Издай" disabled; after — dialog shows „— изберете —"; picking project 3 enables „Издай" and issuing created PF-0001 (project 3, аванс, 13000). A transaction moved to archived PRJ-2026-004 opens showing „PRJ-2026-004 — гг (архивиран)", value 4. Настаняване, Поръчка (Счетоводство and Логистика) open on „— изберете —". Every other select in `web/src` was checked: all start on a valid option.
- Not changed, noted: editing a transaction does not send `project_id`, so changing the project in the edit form has no effect (pre-existing).

## 2026-11-26 — The "къде е" points, checked on a copy of the live data (21, 24, 31, 33, 45; 23/29/30/38 unblocked)
- Checked on a local copy of the live database (port 4801, no weather or outside calls, deleted afterwards). Found the cause behind most of them: the 4 real offers were confirmed before the materials tab existed, and on a confirmed offer that tab was locked and empty — so the КС, the warehouse demand, the material request and the brigadier's list stayed empty.
- **24, by cause:** on a confirmed offer the materials tab now shows and edits the КС recipe of its project (one source after confirmation; a reason is required; Warehouse, Logistics and the brigadier are told). Checked on the copy: one material on a line → the warehouse sees 26,25 kg for that contract.
- **21:** every КС line shows its origin — „Оферта № N vX · ред Y" (and the section when it differs) — with a link to the offer for who may read offers; the picture of the line, or else of its section.
- **31:** with a project chosen, the warehouse has a „По договора" tab: needed by КС, issued to the site, built in, reserved, free in stock, left to issue, to deliver, and the planned deliveries.
- **33:** in the project card, „Изпълнение по редове" and „Дневни отчети" open Technical (where reports are made and voided), „Проблеми" opens the brigadier's issues.
- **45:** „Спешност" card under the project figures — calculated from the final deadline, late schedule activities, overdue payment stages and open critical/high issues, each reason listed; the Manager may set a level by hand with a reason until he clears it (`PUT /api/projects/:id/urgency`, an event to everyone on the project).
- Still to do by people, not code: enter the materials of the 4 real projects (Оферта → Материали or КС → ✎ материали); give projects 2 and 4 real addresses.
- Tests: `urgency_origin` (urgency reasons, manual level rules and event; offer origin on every КС line). Full suite green.

## 2026-11-26 — The contract calendar (4, 5, 10, 14) and a checked status of all 45 points
- **One „Календар на договора"** (`web/src/Calendar.tsx`) fed by one source (`GET /api/projects/:id/calendar`, `server/calendar.js`), shown in „Договор и приложения" (all lanes), inside „Разплащателен график" (Договор + Плащания) and at the top of „Финанси" (Договор + Плащания).
- Months and days on top; lanes Договор (signed, advance, production + delivery, installation, final deadline), Плащания (every stage on its bank date or due date: empty = to come, green = paid, red = overdue; stages without a date listed), Доставки, Дейности (out-of-contract work striped). Every item opens its record. Lanes only for whoever may read that module; amounts only for money roles.
- **10, by cause:** each kind of label had one fixed height and nothing checked for overlap. Labels are now packed into sub-rows (sliding right with a bent leader line when there is room), month names that do not fit are dropped, „днес" has its own band above the dates. Measured in the browser on the screenshot case: 0 overlapping labels.
- The old private timeline in the contract tab is removed.
- `docs/TODO-2026-11-26.md`: every point checked against the code on `main` and the live data (read only). Found on the server: the 4 real projects have no materials, so the material request, the quantity statement and the brigadier's list stay empty for them until materials are entered; projects 2 and 4 still have wrong locations from their placeholder addresses.
- Tests: `calendar` (lanes, dates, payment states, undated stage, links, lanes by rights).

## 2026-11-26 — D1 (point 39): every write reaches the people it affects
- **One place decides who is told:** `server/routing.js` maps each event type to departments and people, or to "timeline only" (FEED). The timeline of the project now holds every write.
- **`record()`** (`server/core.js`) writes the audit row and the event in one step. The 41 write routes that only audited now record an event (6 are exempt with a reason: login, logout, first setup, "read", weather refresh, event retry).
- **Silent branches fixed:** site data (address, access, unloading, courier), pause/resume, delivery date/items/vehicle/"on the way", issue moved to another department, allocation edits, supplier-order edits, offer sent/revised/rejected, changes applied by a change request.
- **The engine:** after a type's own handlers the fan-out by the map always runs. For a type with a handler the map only adds people, so existing notices are not doubled. Added this way: the paid advance reaches Logistics, Warehouse, the brigadier and the Manager; an approved/fulfilled material request reaches the site and Logistics; a new supplier order reaches the Warehouse; a booked machine reaches the brigadier; a schedule change reaches the Warehouse; a ledger row that pays a client document reaches Contracts and the technician; the next stage's department learns it is its turn.
- **People, not departments (operator, 26.11):** a notice for a project to Technical or Brigadier goes to that project's technician/brigadier; to the whole department only when nobody is assigned.
- **Nobody is told about their own action** (operator, 26.11). A personal notice is never filtered out, so a replaced brigadier sees the change.
- **One notice per person/department per event** (the change-request double notice is gone). **Money is hidden** in the text for recipients who may not see money.
- Operator choices applied: users/permissions/settings → the Manager; daily report and attendance → timeline only; contract and payment-plan changes before signing → Accounting and the Manager.
- **Correction to the audit "after":** a stricter analyzer counts 41 silent write routes, not 35 (the old one credited a route with the next handler's `notify()`).
- Tests: `slack_guard` (no silent write route; every exemption has a reason and still exists; every event type has a Bulgarian name) and `slack_routing` (who is told for each action, the project person, the author, the replaced brigadier, money, no duplicates). Three older tests updated for the intended change: the brigadier now also hears "on the way", every event has one more effect (the fan-out), a schedule change also reaches the Warehouse.
- Timeline and notices read in Bulgarian for the fields D1 brought in (message text, days for production and installation, due date, department, dates, prices) and for a few statuses that showed as codes (review, on hold, equipment states). Checked by hand in the browser on a throwaway database: the brigadier sees the access change, the deadline days, the new delivery and its date; the chat message is in the timeline and pings nobody.
- Design: `docs/DESIGN-D1-2026-11-26.md`. One deviation, stated there: for a type that has a handler, the emit's `affected` list stays documentation; the map adds only the people the design names.

## 2026-11-26 — Point 39: whole-ERP audit "after" and the "Slack" design (docs only)
- `docs/AUDIT-SLACK-AFTER-2026-11-26.md`: measured before (de1857b) and after (35d7e05). 35 of 79 write routes still tell nobody (35 of 75 before). A live run of 14 actions on a throwaway database shows what each one notifies.
- Seven causes named (B1–B7), with a design D1–D7 that waits for approval and simple questions in Bulgarian. No code changed.

## 2026-11-26 — Batch 3, second part: the payment schedule screen shows every stage (7)
- **7 Several interim payments, screen.** The „Разплащателен график" card shows one row per stage from the server (аванс, междинно №1…№n, окончателно) in place of three fixed rows. A kind with no stage yet keeps an empty row, so Accounting can still fill in a plan signed before schedules existed.
- **Before signing:** „+ Междинно плащане" adds the next interim stage. An interim stage with nothing paid or reported on it has a ✕ to remove it. Interim stages take an optional name; empty keeps the default „Междинно плащане №n".
- **Падеж** column on every stage: a due date and/or a condition („след полагане на основата").
- **After signing:** no add or remove, with the note that a new stage needs an annex. Amounts stay as before: Accounting corrects, Contracts reads.
- **Fix, by cause:** the „Непотвърдена дата" warning named the kind, so two interim stages read the same and shared a key. It now names the stage.
- **Server:** each stage also returns `custom_label` (the typed name, or null), so the screen can tell a typed name from the default. Before, saving the default name would have stored it as if typed. The audit entry of a save by id now records the stage's kind and number; before, it took the kind from the request and logged none.
- Tests: `payment_stages` covers removal (advance never; interim only before signing; 404; 403 without contracts write), name and due saved by id, an ISO due date, and the audit entry. `del` added to the test client. Full suite 157/157; web type check and build clean. Hand check in the browser on a throwaway database: add twice, name + due + amount saved, remove; signed contract as admin and as Contracts.
- **Not tested:** the refusal to remove a stage that has payments. Payments against a stage come only after signing, which is refused first.
- **Deploy script** (`deploy-to-vm.ps1`, outside the repo), fixed the same day before the batch 3 deploy: the health step now fails when any check fails (before, only the last command counted), compares the contract_payments row count with the snapshot, and waits up to 30 s for the first start.

## 2026-11-26 — Batch 3, first part: payment stages on the server (7); review status
- **7 Several interim payments (server only).** `contract_payments` has one row per stage (`seq`, `label`, `due_on`, `due_note`); a contract can carry interim №1, №2… set before signing. After signing an extra stage needs an annex. A payment that names interim №2 is not counted for №1. Existing databases are rebuilt in place on start (`rebuildForNewUnique`), every row and id kept; checked on a copy of the VM database of 26.11 (6 rows unchanged, integrity ok).
- **Fix, by cause:** the annex rule also refused Accounting filling in the plan of a contract signed before schedules existed. It now applies only when a stage of that kind already exists. The schedule screen saves a stage by its id, so saving the interim row no longer reads as a new stage.
- **Not done yet:** the screen still shows three fixed rows (no „add stage"); the calendars (4, 5, 10, 14) are not started.
- `docs/TODO-2026-11-26.md` shows the real status of the 45 points.
- Tests: `payment_stages`, extended `payments`. Full suite 156/156 on Windows; web build clean.

## 2026-11-26 — Batch 4: materials and the linear schedule (20, 21, 23, 24, 25, 26, 29, 30, 31, 38)
- **24 Materials per offer line.** The offer has a new „Материали" tab: product from the catalogue, norm per unit, waste %, note, or taken from the СМР recipe. On confirmation the materials become the КС line's recipe (`project_line_recipe`). That is the one place the quantity statement, material requests, warehouse and brigadier read from.
- **21, 23 КС tab.** Each line is shown as in the offer (picture, instruction), with quantities and the needed materials. Technical or Contracts can adjust a line's materials with a reason (audited; warehouse, logistics and brigadier are told). The brigadier's plan lists instructions and materials. The 4 existing projects get their materials this way („✎ материали").
- **29, 30 Material requests.**
  - The server marks items outside the project's КС; they need a reason and the Manager's approval.
  - Nobody approves their own request.
  - The request dialog adds catalogue items outside the КС.
  - The suggested quantity is contract − issued − pending.
- **Delivery = one fact:** a delivered delivery linked to an approved request issues it to the site.
- **38 Built-in quantity** = daily reports × norm (no extra writes; a voided report takes it back) unless an actual consumption is recorded. Material built in but never issued reads „не е заредено N".
- **31 Warehouse:** project filter for requests, reservations and movements.
- **20 Linear schedule** in the company's layout: № | activity | unit | qty | man-days (qty × offer labour per unit) | days | start | end | people per day, plus a day grid with people per day. Shown in Technical, the project card and the brigadier's plan; the КС tab links to it.
- **26 Work outside the contract:**
  - „+ дейност извън договора" asks for unit, qty, price for the client, note and materials, and opens an annex.
  - Approval: up to 500 € two different people from Offers/Contracts sign; above that, the Manager.
  - Approved: a new КС line marked „извън договора", a new contract version and a proforma to Accounting. Its value is left out of the payment-plan gap.
  - Rejected: the activity leaves the schedule.
  - The contract tab has an „Анекси" card.
- Checked in a browser on a local copy: offer materials tab, КС with materials, Gantt, annex approval (contract v2), request dialog. Two defects found there were fixed (false gap in the payment plan; overshooting request quantity).
- Tests: `offer_materials`, `materials_flow`, `extra_work`; the `scope` fixture now gives a reason for a material outside the КС. Full suite 154/154.

## 2026-11-26 — Batch 2: the "Slack" core (28, 33, 39)
- **No silent events.** An event with no handler of its own notifies the departments it names as affected, with a sentence and a link to the record (`core.notifyAffected`). This covers 12 event kinds that reached nobody before: contract sent, stage, document version, proformas, supplier orders, ledger rows, stock moves, accommodation, change requests and others.
- **Reassignment.** A change of technician or brigadier tells the new person and the one replaced.
- **Reminders** carry their record (`ref_type`/`ref_id`), so they open it.
- **Every link opens the record.** `links.js` knows every kind of record: warehouse requests and moves, deliveries, asset allocations, change requests, schedule, progress, tasks, issues and ledger rows. Brigadiers are sent into the brigade module. `useLinkTab`/`useFocus` make Warehouse, Logistics, Technical, Brigade, Change requests, Accounting and the project card open the linked tab and mark the row.
- **Rows shown away from home open where they are managed** (`withLinks`): the project card's proformas, ledger rows, payment requests, accommodation, deliveries and asset allocations. Any table row with a link is clickable.
- **One supplier-order form** (Accounting's, with the КС line) is used by Logistics too. The warehouse fleet shows asset kinds in Bulgarian.
- **The contract follows its КС lines.** A line changed before signing rewrites the draft appendices. If the contract was already sent or approved, Contracts and the Manager are told; nothing is reverted automatically.
- Note: more events now notify (for example every ledger row → Accounting). If this is too much, tell us which ones to mute.
- Tests: `event_reach`, `row_links`, `contract_one_source`, plus extended `notification_links`. Full suite 148/148.

## 2026-11-26 — Batch 1 of the 45-point review (audit: docs/AUDIT-SLACK-2026-11-26.md)
- **Dashboard (1, 2, 3):** the four KPI cards are gone. „В изпълнение", „Предстоящи" and „В договаряне" show their count and open the full list (`/projects?stage=…`). The projects list has stage tabs. One `stageOf` rule serves both.
- **Project card:**
  - 13: contract versions are a small „История" list on the appendices card.
  - 15: „Срок на договора".
  - 22: no unit price or value in КС.
  - 44: the contract value card is for Accounting, Logistics and Management only.
  - The КС picture read the document id as a version id; it now shows the latest version.
- **27 One КС line picker (`LineSelect`):** the list shows code, description and quantities. The chosen line is shown in full (done/left, instruction, picture). Used for progress, new activity and supplier orders.
- **Brigadier instructions** were always empty; the schedule now reads lines through `calc.projectLines` (instruction and done quantity, no prices).
- **Project card links** open `/technical/<project>`.
- **41 Timeline and audit** read as sentences in Bulgarian, with a „Поле: старо → ново" list (`server/human.js`, one place for all names).
- **40 Files for the brigadier:** checkboxes and „Изпрати на бригадира" in the project's files (office only, audited). The brigadier is notified and the link opens the new „Документи" tab, where all files are listed with the office's first.
- Answers recorded: 12 is waiting; delivery items may be free text; out-of-contract work up to 500 € is approved two-factor by Offers/Contracts, above that by the Manager; the brigadier sees everything; anyone may set urgency; batch order 1 → 2 → 4 → 3 → 6 → 5 → 7.
- Tests: `stages`, `contract_value_card`, `schedule_lines`, `human`, `brigade_docs`. Full suite 144/144.

## 2026-11-26 — Review fixes, by cause (to-do points 16, 9, 6, 36+35, 18, 8)
- **16 Notifications open the record itself.** `server/links.js` is one map of where each kind of record lives (payment request → Счетоводство / Заявки за плащане, proforma, order, accommodation, document, contract, message). It is applied when notifications and the management queue are read, so old notifications open the right place too. Accounting and the project card follow `?tab=` even when already open; `Table focus` marks the row.
- **9 A file uploaded again is never a second document.** Identical bytes in the same place (project + contract/appendix link) are refused with the title and version they already have. A changed file with the same name becomes the next version. The version route refuses bytes the document already has.
- **6 Payment notes show on their milestone.** `payment_notes` is read from the milestone's own ledger rows (nothing copied). The milestone note field grows with its text.
- **36 + 35 A delivery looks the same everywhere.** One column set (`deliveryCols`) is used in Logistics and in the project card: kind, pallets, vehicle, note, courier office, access. Each item is on its own line.
- **18 Addresses are searched in Bulgaria only**, from the full text down to the settlement. „гр.Бургас ж-к Славейков до бл.51" is now found; short or mistyped addresses are no longer placed in France or Russia.
- **8 Old mangled file names:** `tools/repair_filenames.mjs` (dry run by default, `--apply` writes an audit row per name). It was run once on the VM.
- Not changed: projects 2 and 4 keep the foreign coordinates found earlier from the addresses „12" and „гг". Correct the address and clear the coordinates to search again.
- Tests: `notification_links`, `doc_versions`, `milestone_note`, `geocode`, `repair_filenames`, plus extended `logistics`. Full suite 138/138.

## 2026-11-26 — Offer files from the company template (part B, tasks 1–2)
- `tools/build_offer_template.mjs` trims the company workbook to `server/assets/offer_template.xlsx` (sheets КСС + Труд, logo, page footer). It drops the other sheets, comments, external links, printer settings and calcChain. Template errors are fixed by class: one-row totals (U22) take the row's common range; error cells become `IFERROR(…,0)` (Труд G15:G17, F31). The style map `offer_template.map.json` is read from the template cells.
- `server/offer_xlsx.js` `offerXlsx(db, id, version, {internal})` fills the template: header fields, a section title row, line rows (B:D description), section totals and grand totals with the discount line. Alternatives are marked „не се сумира". Clauses follow. Every formula carries the app's value. Pictures are converted from webp to png, each stored once. The customer file has columns A–H only and no Труд sheet.
- **Not wired yet:** the download button still uses the old ExcelJS export. Tasks 3–6 remain: the internal Труд sheet, the routes and buttons, the replica tab, and the proof renders.
- Open question for the operator: in the Труд sheet, row 13, man-days E and work days G sum rows 6–12 only, leaving out mobilisation and demobilisation. This was left unchanged.
- Tests: `offer_template_file`, `offer_xlsx`; full suite 130/130.

## 2026-11-26 — Счетоводството смята като „Таблица ексел“

- Болестта: системата смяташе всеки платен изходящ ред за разход, затова превод без фактура
  удвояваше разхода (Нестум: 47 248,56 вместо 42 248,58), складовите разписки ставаха дългове,
  горивото през ЕВРОВАГ намаляваше баланса на човека (Хюсеин: −1 044,67 вместо 118,80), а
  фактурите към клиенти не се броеха като вземане.
- Сега всеки ред има една роля (`server/roles.js`): разход, плащане, приход, аванс, връщане, склад.
  Разходът е документът; преводът само го плаща. Неразпределените преводи и старите редове без вид
  са в „Счетоводство → Неразпределени“. Поръчка с плащане без фактура показва „чака фактура“.
- Нов блок „Резултат по обекта“ ред по ред като в таблицата; непреки разходи = надници × 150 €
  (настройка `indirect_per_manday`). Връщане от подотчетен = вид „Подотчетен: аванс / връщане“, приход.
- Независим преглед (12 находки): поправени са причините, не отделни случаи — ред се брои само ако е
  платен; документ с плащания се брои чрез плащанията си (не и сам); видът и посоката трябва да си
  съответстват; авансът към човек не е разход на обекта; складът не е нито дълг, нито пари; частична
  фактура оставя остатъка от проформата; трудът е без ДДС и в резултата. Тест: `test/review_accounting.test.mjs`.
- Доказателство: `test/excel_parity.test.mjs` с реалните редове (имената са заменени с кодове)
  дава 14 548,82 / 10 887,29 / 118,80 — до стотинка. Два реални реда за труд нямат дни и се показват.

## 2026-11-26 — Счетоводство може да поправи подписан разплащателен график

- След подпис планът се коригира само от Счетоводство, но маршрутът искаше и право Договори:запис —
  никой освен администратор не можеше. Сега финанси:запис е достатъчно. Тест в `test/payments.test.mjs`.

## 2026-11-25 — ДДС в плащанията към доставчици

- Плащането към доставчик носи ДДС % (задължително; 0 = без ДДС), подсказано от последното
  плащане по поръчката; Счетоводство може да го поправи при потвърждение. Разходът е без ДДС.
  Поправена сума запазва процента. Тест в `test/payments.test.mjs`.

## 2026-11-25 — Едно плащане — един запис

- Болестта: графикът по договора, проформата и книгата пазеха по свое „платено“ и се
  разминаваха; платена фактура се броеше два пъти; проформа влизаше в книгата без ДДС
  и с днешна дата; анулирано плащане оставяше етапа платен.
- Сега всичко „платено“ се чете от книгата (`server/payments.js`): етапи, проформи,
  срокове, финанси, поръчки към доставчици. Сумите в книгата са с ДДС; разходи и
  резултат — без ДДС; надписите го казват.
- Договори и Логистика докладват плащане, Счетоводство го потвърждава, отхвърля или
  обединява (`routes_payments.js`, таб „За потвърждение“). Докладваното не мести суми и срокове.
- Аванс %: изрично число 0–100 при изпращане; едно и също в Приложение 3 и графика.
- Не се заобикаля: документ под платеното, проформа с плащане, подписани количества и цени
  през заявка за промяна — отказват се.
- Стари дати без плащане се показват за решение; плащане не се измисля. Само нови колони.
- Независим преглед: старите входове (редакция, заявка за промяна, обединяване, план) заобикаляха
  правилата. Сега `server/ledger_rules.js` проверява крайното състояние след всеки запис.
  След подпис % и сума по етап се коригират само от Счетоводство; графикът трябва да е равен на договора.
- Тестове: `test/payments.test.mjs`; старите проверки са преминали на суми с ДДС.
- Дизайн и план: `docs/superpowers/`.

## 2026-11-25 — Вход, сесии, известия, файлове, съобщения, дневни архиви

- Вход: `cf-connecting-ip` се вярва само от локалния тунел; нов лимит 20 грешки
  на потребител за 15 мин от всички адреси (смяната на адрес не го заобикаля).
- Смяна на парола прекратява останалите сесии на потребителя. Преди вход
  `/api/auth/state` връща само името на фирмата.
- Известия: `brigadir` → `brigadier` в логистиката; `notify()` отказва непознат
  отдел, вместо тихо да не стигне до никого. Известието за проблем носи заглавието.
- Файлове: кирилски имена при качване и сваляне; над 25 MB → 413 с обяснение.
- Съобщения: показват се най-новите 300, „По-стари съобщения“ зарежда назад.
- Архив: `server/backup.js` — проверено копие на базата веднъж на ден, пазят се
  последните 14 автоматични. Файловете и копие извън машината НЕ са включени.
- Тестове: `test/hardening.test.mjs`.

## 2026-11-25 — Табът „Договор" не се отваряше; изтичане на чужди обекти и суми

- Болестта (бял екран): `useState` стоеше след ранен `return` в `ContractTab` →
  React #310 и празна страница. Куката е преместена; `test/hooks.test.mjs`
  проверява синтактичното дърво на всички страници за същия клас грешка;
  `ErrorBoundary` около страницата пази менюто при бъдеща грешка.
- Болестта (видимост): всеки маршрут сам решаваше обхвата по обект. Сега
  `scopeRows` / `needProject` / `hideForeignProject` (core.js) важат за поръчки,
  склад, заявки за материали, заявки за промяна, задачи, договори, етапи и
  финансовите списъци. Бригадир не вижда и не пипа чужд обект, дори с
  разширени права по модул.
- Болестта (пари): `redactMoney` скрива сумите по име на поле, и вътре в JSON
  (хронология, одит, детайл на заявка) за роли без финанси и без договори.
  Сумите по поръчки: финанси + роли със запис в Логистика (решение на оператора).
  Изгледът на договора за Техник остава без промяна (решение на оператора).
- Тестове: `test/scope.test.mjs`, `test/hooks.test.mjs`.

## 2026-11-25 — Подпис събира монтажния прозорец; договорът не се трие; „върнат" етап

- Болестта (подписане): `signContract` изисква `install_start`/`install_deadline`,
  но те са книжни полета, заключени след чернова → одобрен договор без дати
  никога не можеше да се подпише (мъртъв край). Сега подписът приема прозореца
  в тялото — актът на подписване записва уговорените дати атомарно със статуса;
  UI ползва модал с трите дати вместо гол prompt.
- Болестта (изтриване на договор): `contract` нямаше tombstone, а приложенията
  съществуват от чернова v0 → всяка заявка за изтриване гърмеше на FK и висеше
  „Чака" със сурова driver-грешка. Сега `noDelete` в ENT регистъра отказва
  заявката при подаване (и пази `applyDelete`) с пътя към реалните ленти:
  анекс за промени, архив за обекта.
- Болестта (архивиран обект изглежда жив): tombstone-ът работеше (изчезва от
  списъка), но `canSeeProject` е само brigadier-scope → директен URL сервираше
  обекта напълно жив като SIGNED. Сега картата носи „архивиран" банер за всички
  гледащи (остава достъпен за админ-restore).
- Болестта („Върни" невидим + без „върнат"): `setStage` пазеше стария `done_at`/
  `done_by` при обратен ход — върнатият етап изглеждаше като завършен (reopen
  лентата ги чистеше — несъстоятелност). Освен това `contract_*` етапите са
  огледала на домейн факти — ръчното им флипване десинхронизираше списъка от
  подписания факт. Сега `setStage` чисти клепалото при не-done преходи + нова
  `reverted` колона маркира върнатите; `contract_generation`/`contract_approval`/
  `project_card` отказват ръчни флипове (реалните преходи идват от домейна;
  no-op `done→done` остава безопасен).

## 2026-11-24 — Графикът на договора: срокове в дни се въвеждат и след подпис

- Болестта: `prod_delivery_days`/`install_days` са договорени след подпис
  („уточнен с доставчик/оферант"), но PATCH-гейтът пускаше само чернови, а
  полетата в UI бяха `disabled={!draft}` → при липсващи дни `delivery_due`
  падаше на преддоговорната `delivery_deadline` и „прогнозата" заемаше
  позиция преди реалния аванс.
- Сега: PATCH приема само `prod_delivery_days`/`install_days` при
  не-чернова; всяко друго поле → 400. `delivery_due = null` когато дните
  липсват при платен аванс (типизираната дата вече не се възкресява), а
  клиентът не прави локален fallback. Двете полета са редактируеми при
  contracts:write, „Запис" се показва при промяна, таймлайнът подскача
  „въведете срок" вместо да рисува измислена дата.
- `routes_projects.js`, `ProjectCard.tsx`; тест
  `lifecycle.test.mjs` → 7/7; пълен пакет 71/71; tsc + build чисти.

## 2026-11-24 — Достъп по модули още при създаване на потребител

- Болестта: секцията „Достъп по модули" се рендираше само `uid &&` —
  при нов потребител се виждаше само падащото меню за роля и ограниченията
  изискваха втори запис.
- Сега `/permissions` се зарежда предварително, секцията е видима още при
  създаване (база = наследява ролята), а „Създай и продължи" прави
  `POST /users` → `PUT /users/:id/overrides` в един поток (PUT е
  replace-all → идемпотентно). `Admin.tsx` — tsc + build чисти;
  деплоито на VM (488f826→1d439d3), тунелът сервира новия bundle.

## 2026-11-24 — Работна поръчка (11 точки): бъгове + документни версии + логистична повърхност + достъпи

Цяла поръчка от оператора: два реални бъга, версии на документи за
договори/приложения, логистика върху споделените записи, себестойност в
списъка, мулти-модулен достъп и отчет по документите „Тъмния".

**Бъг — архивиран обект излиза в „Обекти"** (`routes_projects.js`,
`Projects.tsx`, `lifecycle.test.mjs`)
- Болестта: `GET /api/projects` беше единственото четене, което не филтрираше
  `archived` — талбастоунът (архив = санкционираното изтриване, FK-ите не
  каскадират) се показваше със значка „Закрит" в списъка.
- Фикс на гейта: списъкът по подразбиране крие архивираните;
  `?archived=1` ги показва нарочно. Бутон „Архив" в Projects.tsx.

**Бъг — линейният график е „объркан"** (`domain.js`/`contractView`,
`ProjectCard.tsx` ContractTimeline, `lifecycle.test.mjs`)
- Болестта: точката „Доставка до" четеше статичната въведена
  `delivery_deadline`, докато сегментът се котвя на реалния
  `advance_paid_at` — при закъснял аванс доставката падаше *преди* аванса.
- Фикс: `contractView` дерива `delivery_due` (реален = аванс +
  `prod_delivery_days`; прогноза = днес + дни) — същата канонична точка като
  `final_deadline`. Сегментите показват реални дати; отложен аванс се бележи.

**„revert" проблем — заявка за изтриване гърмя на FK** (`routes_change_requests.js`,
`governance.test.mjs`)
- Болестта: `applyDelete` изпълняваше чист `DELETE` — записи с препратки
  (~28 некаскадни FK за проект) умираха с 400 и заявката висеше вечно.
- Фикс на механизма: ENT типовете с талбастоун (`project`→`archived`,
  `product`/`smr`/`project_line`→`active`) първо опитват физическо
  изтриване; при FK-блокада падат към талбастоуна. Заявката винаги се
  разрешава: чист запис изчезва, обвързан се архивира/деактивира.
- Измерен поток: заявка за изтриване на обект → одобрение → архивиран +
  отпада от „Обекти" (преди: 400 „не може да се изтрие").

**Бригадна страница — тех. карти като хипервръзки** (`routes_brigade.js`,
`Brigade.tsx`, `brigade.test.mjs`)
- `/api/projects/:pid/progress` мапва `offer_lines.image_document_id` →
  `spec_url` (последна версия на документа); колона „Спец." с линк в
  таблицата за изпълнение.

**Документни версии + прикачване към договор** (`routes_brigade.js`,
`ui.tsx`, `Brigade.tsx`, `ProjectCard.tsx`, `brigade.test.mjs`)
- Болестта: `documents` + `document_versions` съществуваха, но само v1 се
  пишеше — нямаше лента за нова версия; `entity_type` не се валидираше.
- `POST /api/documents/:did/versions` — append-only, следваща версия =
  max+1, `current_version` се бута; audit + `document.uploaded` събитие.
- Upload валидира `entity_type`/`entity_id` срещу карта на таблиците
  (`contract`, `project`, `delivery`, `offer_line`, `smr_types`, …) —
  духов-entity → 400.
- `ui.tsx`: споделени `VersionLinks` (линк за сваляне per версия) +
  `NewVersionButton`. Оплетено в PhotosTab и DocsTab (+ `write` prop);
  ContractTab има лента за прикачване към договора (SCAN бланки).

**Логистика — поръчки и количествена сметка** (`routes_accounting.js`,
`routes_technical.js`, `Logistics.tsx`, `ui.tsx`, `logistics.test.mjs`)
- `supplier_orders` (регистърът от Тъмния_2) е споделен запис: `needSO`
  гейта е either-of (finance OR logistics); логистиката чете и обновява
  същите редове — нов таб „Поръчки" с ъпдейт на статус/дати/документ.
- Количествената сметка `/api/projects/:pid/consumption` се отключва за
  логистика (таб „Количествена"); `STATUS` картата в ui.tsx добива
  `in_production`/`delivered`.
- Поправен латентен crash: `useForm` липсваше в импортите на Logistics.

**Себестойност в списъка Обекти** (`routes_projects.js`, `Projects.tsx`,
`lifecycle.test.mjs`)
- `cost_price` влиза в payload-а на списъка; колоната „Стойност" показва
  договор + себестойност **само за финансовите роли** — теренните не
  виждат пари (същия money-gate като картона на обекта).

**Мулти-модулен достъп — UX върху user_overrides** (`Admin.tsx`,
`governance.test.mjs`)
- Механизмът съществуваше (overrides върху role_permissions); формата за
  потребител добива preset падащи менюта per модул (наследи/няма/четене/
  четене+писане/пълен/custom) + жив readout на ефективния достъп от
  `/api/permissions` матрицата.
- Тестът доказва grant-beyond-role: technical потребител с finance read
  override → `GET /api/supplier-orders` 200 (either-of гейт — logistics=0
  не може да е причината).

**Почистване на латентен tsc клас** (`ProjectCard.tsx`, `Technical.tsx`,
`Accounting.tsx`)
- `ContractTimeline`: `.filter()` върху литерала чупеше contextual typing
  (`state`→`string`) — анотиран `Pt[]` преди филтъра.
- `ReturnType<typeof useLoad>` prop типове изтриваха generic-а (`{}`) —
  сега `any`; implicit-any параметър в Accounting. tsc напълно чист.

**Отчет — покритие на „Тъмния_1/2.docx"** (`docs/tumnia-coverage.md`)
- Пълен мапинг на двете спецификации към съществуващи повърхности:
  регистърът на доставни поръчки ≈ 1:1 покрит; картонът на обекта ≈ 1:1;
  отворени: таб „Обекти на клиента", файлов конвертор, Excel експорт на
  доставническия регистър, генерация от бланки.

**Suite: 70/70 зелено; `npm run build` чист; mount-проби 400-vs-404 ОК.**

## 2026-11-23 — Договорен календар + автоматичен разплащателен график при подписване

Contract tab gains a progressing calendar bar, and the sign → proforma → paid →
milestone chain is now wired end-to-end.

**Web — `web/src/pages/ProjectCard.tsx`, `web/src/styles.css`**
- `ContractTimeline`: horizontal stage bar between the contract card and the
  payment schedule. Anchor points Подписан (`signed_on`) → Аванс платен
  (`advance_paid_at`) → Доставка до → Краен срок (`final_deadline`); spans for
  Производство и доставка (`advance_paid_at` + `prod_delivery_days`) and
  Монтаж (`install_start`/`install_deadline`); interim/final payments as dots on
  their `paid_at`; accent fill up to a „днес“ marker, red + badge when the final
  deadline passed with money still owed; hint fallback until ≥2 dates exist.
- New `.ctline/.ctl-*` styles on the shared design tokens.

**Server — `server/domain.js` (`signContract`)**
- Signing seeds the payment schedule: аванс = `advance_pct` (default 50),
  междинно 30, окончателно = remainder, amounts from the active version's
  `total_value`. `ON CONFLICT` fill of NULL columns only — human-entered rows
  are never overwritten.
- Signing auto-issues the advance proforma (`kind='advance'`, amount = the
  milestone, `due_on` = signed + `payment_terms_days`, note „Аванс по подписан
  договор“), once — skipped if an advance proforma already exists.

**Server — `server/routes_accounting.js` (`proforma paid`)**
- Paying a milestone-kind proforma marks `contract_payments[kind].paid_at`
  when cumulative paid proformas of that kind reach the milestone amount
  (or immediately when the milestone has no amount). Emits the same
  `contract.payment_recorded` event as the manual PUT route — so
  `advance_paid_at` fills, `final_deadline` computes, and the calendar bar
  starts. The posted transaction is the issued invoice/receipt.

**Tests — `test/accounting.test.mjs`**
- New test covers the whole chain: seeded 50/30/20 rows, auto PF-0001,
  paid → milestone + `advance_paid_at` + `final_deadline`, second payment
  doesn't move the date, `other`-kind proformas don't touch the schedule.
- Two existing finance tests updated for the auto-issued proforma appearing
  in `invoiced`/`proformas`.

## 2026-11-20 — Agent pipeline tooling: project skills, review bots, MCP wiring, AGENTS.md

- `.devin/skills/` — five project skills encoding the verify/review pipeline as
  invocable bots: `review-pipeline` (orchestrator), `product-engineer-review`,
  `audit-review`, `qa-vectors`, `erp-ops` (run/deploy/probe runbook).
- `AGENTS.md` — project runbook: stack map, commands, conventions, the
  enter-once-sync-everywhere rule, pipeline summary, deploy notes.
- `.devin/config.json` — permission allowlist for the standard pipeline
  commands (tests, build, git, probes).
- `.devin/mcp_config.json` — `project-memory` MCP server pinned to a repo-local
  memory file so project decisions persist in-repo, not in the user profile.
  (GitHub MCP already wired globally; remote is `xellunexx/infraerp`.)

## 2026-11-20 — Warehouse write-path coverage: inter-project transfers, module-origin requests, КС-line traceability, fleet view

Audit found the warehouse schema already had `to_project_id`, `project_line_id`,
`request_id`, `material_requests.origin` — the columns existed but the write
gates never produced them. Three write-path mechanisms completed, no schema
change needed.

**Server — `server/routes_warehouse.js`**
- Project↔project transfer: `POST /api/warehouse/movements` accepts
  `transfer_out` + `to_project_id` and writes the pair (`transfer_out` on the
  source, `transfer_in` on the destination) inside one transaction. `transfer_in`
  is deliberately not a standalone kind — it is minted only by the pair so an
  orphan inbound transfer cannot exist. Same-source/target rejected (400),
  warehouse stock unchanged, `consumption()` shifts `on_site` between projects.
- Manual `issue`/`receipt`/`return`/`adjust` movements now accept an optional
  `project_line_id` (validated to belong to the movement's project), and request
  fulfilment propagates `request_items.project_line_id` into the generated issue
  rows — issued stock is attributable to a КС line end to end.
- Module-origin requests: `POST /api/projects/:pid/material-requests` — Technical
  and Contracts file a material request straight from the project; origin is
  stamped from the caller's department permission, `canSeeProject` enforced, and
  the request lands in the same warehouse queue via a shared `createRequest`
  (one write path, one audit/event shape). Warehouse-origin requests keep
  `origin='manual'` through `POST /api/material-requests`.
- `GET /api/warehouse/fleet` — the warehouse's read-only window onto the same
  `assets` + `asset_allocations` registry Logistics allocates from (one source
  of truth, two windows): live allocation per asset shown as the project.
- Demand assistant now also lists products physically on-site (`issued > 0`)
  that are not in the plan — transferred-in material no longer disappears from
  the project demand view.
- Movements list joins `to_project_id` → `to_project_code` for display.

**UI**
- Warehouse: movement form offers „Пренос към друг обект" with a required
  target-project select (source list excludes the target); movements table shows
  a „Към обект" column; new „Машини и инструменти" tab lists the fleet registry
  with status, plate, location and live project allocation.
- Technical → project → Материали tab: „Заявка към склад" button opens a request
  modal pre-filling each material's deficit (по договор − на обекта); files to
  the new module-origin endpoint — no warehouse rights needed.

**Review-pass hardening (product-engineer + audit findings, same session)**
- `issue`/`return` without a project now rejected (400) — untagged issues were
  silent shrinkage; untagged returns double-counted material (on-hand up,
  on_site unchanged).
- Transfers can no longer exceed the source project's on-site quantity —
  `consumption()` computed at write time; previously `on_site` could go
  negative and inflate `demand.suggest_qty`.
- `request_items.project_line_id` validated to belong to the request's
  project — same gate the manual-movement endpoint already had; a foreign
  line would have been stamped onto the fulfil issue movement.
- Approve now snapshots `to_purchase_qty = max(0, qty − free)` per item —
  the „За покупка" column finally carries data.
- Notifications wired for the whole request lifecycle (were emitted events
  with no handlers — nobody ever heard them): submitted → warehouse dept;
  approved/fulfilled/cancelled → the requester; new `warehouse.transfer`
  event type → logistics + warehouse (someone has to physically move it).
  `warehouse.movement` stays silent — per-movement pings would be noise.
- New module read: `GET /api/projects/:pid/material-requests` — the filing
  modules see their project's requests (`canSeeProject` enforced); the
  Technical request modal subtracts pending submitted/approved quantities
  so the same need isn't filed twice.
- Line traceability rendered: movements table gets a СМР column
  (`project_line_code`), request detail shows per-item line, request queue
  shows origin; movement list labels transfers direction-aware (→/←).
- Timeline labels for `material_request.*` / `warehouse.*` in ProjectCard.

**Tests — `test/warehouse_reports.test.mjs`** (+5, file now 8/8)
- transfer pair: on_site shifts A→B, warehouse stock untouched, same-project
  rejected; line link survives request→approve→fulfil into the issue movement;
  technical-origin request lands in the queue with `origin='technical'`;
  gates: untagged issue/return 400, overdraft transfer 400, foreign line 400;
  approve snapshots to_purchase, module feed + brigadier scoping 403,
  submit→warehouse and fulfil→requester notifications.

## 2026-11-20 — Phase 4 extension: единна книга (shared ledger), supplier orders, contract milestones, dashboard buckets, reopen flow

Implements §14 of `design.md` — the two Тъмния specs plus the analysis of the real
accounting workbook (`Таблица ексел.xlsx`): one shared transaction ledger replaces
hand-copied sheets; person cards, supplier-order production tracking, contract
payment milestones with a computed final deadline, operational dashboard buckets,
and a Management-gated project reopen are built on top.

**Server — `server/routes_accounting.js`**
- `GET /api/ledger` — flat ledger + totals with filters (company, project, cost
  center, person, tx_kind, method, direction, status, date range, documents only).
- Transactions extended: `tx_kind` fixed vocabulary (client, supplier_doc,
  bank_in, bank_out, proforma, labour, fiscal, card, no_doc, store, other — kills
  the workbook's 34 typo variants), `method` bank/cash/card, `company` legal entity
  (ЕВРОВАГ separate), `document_id` settlement→document link, `cost_center_id`,
  `person_id`, `asset_id`, `has_vat` + `vat_amount`, `pko_no`/`rko_no`,
  `labour_worker`/`labour_days`/`labour_rate` (amount = days × rate when amount is
  not typed).
- Document→settlements: `open_amount` = amount − paid linked rows; partial
  payments are multiple settlement rows on one document; a payment row cannot
  become a parent document (400) and direction must match (400); voided rows are
  excluded from every total.
- `accountable_persons` + `GET /api/accountable-persons/:id/card` — given (card
  advances out), spent (non-card out), returned (in), balance = given − spent −
  returned (same formula the workbook's person sheets used).
- `cost_centers` CRUD; `supplier_orders` CRUD returning `supplierOrderView()` —
  ready_date = advance paid + production days, days_left countdown, final_eur,
  expected_delivery (real after final payment, forecast before it via the
  `delivery_forecast` flag), computed status ordered/in_production/in_transit/
  delivered/cancelled.

**Server — `server/routes_projects.js`**
- `PUT /api/projects/:pid/contract/payments` — advance/interim/final milestones
  (pct, amount, real paid_at) in `contract_payments` — the versioned contract
  body stays untouched. `contract_kind`, `prod_delivery_days`, `install_days`
  editable only while the contract is draft; `final_deadline` = advance paid +
  production/delivery + install days — computed, never typed.
- `GET /api/dashboard` — negotiating (no signed contract), upcoming (signed,
  execution not started; `awaiting_advance` flag until the advance milestone is
  paid), executing.
- Reopen: `POST .../reopen-request` (reason mandatory, duplicate pending request
  blocked, approval row) → `POST .../reopen-decide` (`approvals:approve` only).
  Approval resets the target stage to active AND every later stage to pending —
  downstream completions belonged to the closed reality — then re-derives
  `projects.status`. Events `project.reopen_requested` / `reopen_decided` /
  `reopened`; reason and decision live in audit + approvals.decision_note.

**Notifications (`core.js`, `domain.js`)** — `notify()` now stores `ref_type`,
`ref_id`, `author_id`; the list joins project + author names and resolves the
linked entity's live status. Reopen events notify management (request) and the
affected departments + the requester personally (decision).

**Web** — `Accounting.tsx` gains tabs Книга (ledger, filters, totals), Подотчетни
(person cards), Поръчки (supplier orders), Центрове; TransactionForm carries all
new fields. `Dashboard.tsx` shows the three buckets. `Projects.tsx` drops the
Договор column (per spec — details live on the project card). `ProjectCard.tsx`
gains contract kind/days fields (draft only), the Разплащателен график milestone
card with computed final deadline, site-questionnaire fields (GPS, phones,
machinery, electricity, water, waste, pallet office), reopen request/decide
controls, КС image column, timeline labels for the new events. `Admin.tsx`
notification rows show project, author, linked status.

**DB (`db.js`)** — additive only: tables `cost_centers`, `accountable_persons`,
`contract_payments`, `supplier_orders`; 14 new columns on `transactions`, 3 on
`contracts`, 3 on `notifications`. Verified against a copy of the real pre-change
database — all land, existing rows intact.

**Verified:** `npm test` 57/57 (6 new tests in `test/finance_ledger.test.mjs`:
doc→partial settlements, payment-chain + direction rejections, ledger filters,
company/cost-center totals, person card, labour days×rate, supplier-order math,
milestone deadline, dashboard buckets, reopen request→approve→status re-derive);
`npm run build` clean. Live write-path check on a :4801 clone of the real DB:
person card balance −102.42 computed; document 13 555 settled by 6 500 + 7 055 →
open 0; payment→payment link rejected 400; order ready/expected dates and
in_transit status; advance 2026-11-20 + 45 + 20 days → deadline 2027-01-24.
NOT measured: real-browser click-through of the new tabs/forms.

## 2026-11-15 — Offer editor rebuilt as the document (Excel offer template)

The "Оферта" tab of the offer editor is now the offer document itself, modelled on
`Offer Template_+ правно административни допълнения.xlsx` (КСС / Equipment sheets).

**Layout**
- Letterhead: `offer_logo.png` + the Excel header grid inline — На вниманието на,
  Обект, Адрес, Оферта № (code), Дата, yellow "валидност N месец/а" cell driving
  the computed "Валидна до" date, Съставил + телефон, Клиент. Notes/execution
  logic collapsed under the header ("Бележки и логика на изпълнение").
- Every section is a bordered sheet: section title/description/footer editable,
  "вариант" marker, two-tier header splitting customer columns (№, Описание,
  Ед. мярка, Кол-во, Ед. цена, Стойност) from the tinted internal "Калкулация"
  block (Материал, Доставка, Σдост., Надници, Надник, Монт./ед, Σмонтаж, Сума,
  Реж.%, Σреж., Себ-ст, Печ.%, Печ./ед, Σпеч., Дан.%, Дан./ед, Ръчна, →Ед.цена).
- Each Σ column is a live read-only formula cell mirroring `server/pricing.js`
  (material+delivery+labour → direct; ×3.5% overhead; ×30% profit; ×10% tax on
  profit → customer unit price). Manual price shows the calculated value beneath.
- Per-section totals (без ДДС / ДДС 20% / с ДДС) inside the grid footer; grand
  totals at the document end excluding unselected variants, plus cost/margin
  line (finance only) and the four legal clauses from `offer_clauses`.
- Internal columns hidden unless `finance` rights + "Показвай калкулацията" on;
  never rendered into print/export regardless.

**Smart input**
- Description cell searches the СМР catalogue and products while typing.
  Picking a СМР fills description + unit + labour_days (labour_norm_h ÷ 8);
  picking a product fills description + unit + material_cost (unit_cost).
  The catalogue id is stored on the line (smr_type_id / product_id) and shown
  as a СМР/МАТ tag. Free text remains possible.
- "+ От готов шаблон" (existing templates) and the Труд calculator tab kept.

**Spreadsheet behaviour**
- Tab/Shift-Tab and arrow keys walk cells; Enter moves down and appends a row
  past the last row of a grid; Enter in the description goes to the next row
  (Shift+Enter = newline); Enter on an open suggestion list takes the pick.

**Guardrails**
- `lineIssues` flags missing description, zero quantity and no price (neither
  cost breakdown nor manual) — shown as ⚠ in the № cell; "Изпрати на клиента"
  runs a preflight listing the problem rows before sending.

**Files:** `web/src/pages/OfferEditor.tsx` (rewritten, same API/data flow),
`web/src/styles.css` (sheet/grid/doc styles), `web/public/offer_logo.png` (new).
No server/API/schema changes.

**Verified:** `npm run build` ✓; `npm test` 15/15 ✓; live browser check on a
seeded offer — header, both grids, calc toggle (54→0→54 columns), СМР pick
(fill + labour norm), Enter-adds-row (2→3 rows, focus follows), send preflight
(2 problem rows listed, send blocked), save persisted (server totals unchanged).

### Ops — quick tunnel config (same date)

- `web/cloudflared-quick.yml` (new, intentionally empty): isolates
  `cloudflared tunnel --url http://127.0.0.1:4800` from the machine-wide
  `~/.cloudflared/config.yml`, whose named-tunnel ingress catch-all
  (`http_status:404`) was answering every trycloudflare hostname with 404.
  Run: `cloudflared tunnel --config web/cloudflared-quick.yml --url
  http://127.0.0.1:4800 --no-autoupdate`. Verified: public URL 404 → 200,
  `/api/projects` 401 (auth gate intact).

## 2026-11-15 — Phase 2 slice: Техник — linear schedule, daily progress, consumption watch

**Server (`server/routes_technical.js`, new; mounted in `index.js`)**
- `GET /api/technical` workspace: active projects (progress %, open issues, overdue items, next deadline), open tasks for technical/me, open issues for technical — brigadier rows filtered by project assignment.
- Tasks: `POST /api/tasks` (assign to dept/user, `TSK-` code, `task.assigned` → notify assignee), `POST /api/tasks/:id/done|reopen`.
- Schedule: `GET /api/projects/:id/schedule` (items with pct / planned % / late_days / slip_days / behind + install deadline), `POST .../schedule` (custom item, optional КС link + dependency), `PATCH /api/schedule-items/:id` (dates/name/crew/dependency/sort; row_version → 409; `schedule.changed` → brigadier+logistics).
- Progress: `GET/POST /api/projects/:id/progress` (per-line done/qty + history; `uid` dedupe — a field double-tap is a no-op), `POST /api/progress-entries/:id/void` (void, never edit — corrections stay auditable). First entry sets `actual_start` and activates the `execution` stage. `progress.recorded`/`progress.voided` events.
- `GET /api/projects/:id/consumption` — required (contract) vs expected (by recorded progress) vs consumed (warehouse), tolerance from `overconsumption_tolerance_pct`.

**Handlers (`server/domain.js`)**
- `progress.recorded → execution_watch`: over-consumption/unplanned material opens ONE tracked `issue` per product (kind `overconsumption`, high); a worked КС line behind plan/late opens one issue per line (kind `schedule_delay`). Newly opened issues notify technical+management. Recalc needs no handler — all figures are computed on read.
- `progress.voided → notify accounting`; `schedule.changed → notify brigadier+logistics`; `task.assigned → notify assignee`.

**Bug fix (mechanism, not a line):** `init_project_card` scheduled only offer lines with `smr_type_id` — free-text work lines (most real offer lines, incl. all 6 lines of PRJ-2026-001) fell through both gates: no schedule row, no recipe row. Gate rewritten: every КС line that is not a catalogue product gets a schedule item; product lines keep their 1:1 recipe. Live repair for PRJ-2026-001 backfilled 6 items chained 24→29.11 (audit `schedule_item/backfill`).

**Web (`web/src/pages/Technical.tsx`, new; `main.tsx` routes; `styles.css` gantt bars)**
- `/technical` — workspace: KPIs, projects table, tasks (Готово action), open issues.
- `/technical/:id` — tabs: Линеен график (baseline dashed vs current bars, today + deadline markers, late/behind/slip flags, edit/add modals), Дневен прогрес (entry form + per-line bars + voidable history), Материали (planned vs actual, over/unplanned flagged).

**Verified:** `npm test` 21/21 ✓ (6 new Technical tests incl. the gate regression); `npm run build` ✓; live 127.0.0.1:4800 — CTR-0001 signed (install 24.11→19.12.2026), schedule visible, all endpoints serve real data. NOT yet checked in a real browser; no real progress entries recorded (left to the operator).

## 2026-11-15 — Счетоводство (Phase 4 core)

The `/accounting` page is built: portfolio finance overview plus record-keeping
for proformas, income/expenses, payment requests with Management approval, and
worker accommodations. Finance figures were already computed by `calc.finance()`;
this phase adds the write side — until now there was no way to enter them.

**Server — `server/routes_accounting.js` (new, mounted in `index.js`)**
- `GET /api/accounting` — every visible project with `finance()` figures + totals.
- `GET /api/projects/:pid/finance` — the reconciliation block plus the project's
  proformas, transactions, payment requests and accommodations.
- Proformas `GET/POST /api/proformas`, `POST /api/proformas/:id/paid|cancel` —
  issued against a project that has a contract (`PF-####`, amount net of VAT,
  `vat_pct` defaults from settings). "Платена" posts exactly one incoming
  transaction linked by `proforma_id` (idempotent — repeat calls return the same
  receipt, no double-posting); cancelled proformas drop out of `invoiced`.
- Transactions `GET/POST /api/transactions`, `PATCH /api/transactions/:id` —
  manual income/expense, direction in/out, status planned/committed/paid/voided.
  No delete: corrections are audited edits; `voided` is excluded from every
  `finance()` total automatically.
- Payment requests `GET/POST /api/payment-requests`,
  `POST /api/payment-requests/:id/approve|reject` — filed by accounting, each
  creates an `approvals` row; only `approvals.approve` holders decide.
  `exceptional` auto-flags amounts over `exceptional_expense_limit`.
  Approval does **not** post money — the expense is entered manually afterwards
  (operator decision). `payment_request.created` notifies Management,
  `payment_request.decided` notifies Счетоводство.
- Accommodations `GET/POST /api/accommodations`, `PATCH /api/accommodations/:id`.
- All writes hit `audit_log` (before/after) and emit engine events; every endpoint
  is gated by `finance` read/write, decisions by `approvals.approve`.

**Schema** — `row_version` added to `proformas`, `transactions`,
`payment_requests`, `accommodations` (additive `migrateColumns`, live DB
migrated on boot): financial records get the same 409 optimistic-concurrency
guard as the rest of the system.

**Web**
- `web/src/pages/Accounting.tsx` (new): KPI strip (receivables, payables,
  received, result-to-date), per-project finance table with totals, project
  filter, tabs for the four record types with add/edit modals and row actions
  (proforma paid/cancel, request approve/reject for approvers).
- `ProjectCard` gains the missing **Финанси** tab (was in the PLANNED list):
  `finance()` KPIs, reconciliation vs completed work, the project's records
  read-only, link into `/accounting?pid=`.
- Route wired in `main.tsx`.

**Verified:** `test/accounting.test.mjs` — 5 tests (role gates, proforma→paid
single receipt + idempotency + cancel rules, transaction edit/409/void
exclusion, request approve/reject + notifications + no auto money,
accommodations + portfolio bundle). `npm test` 26/26 pass; `npm run build` pass.
Live on :4800 after restart: all five GET endpoints 200 for admin (temp session,
deleted after), public tunnel serves the new bundle, `/accounting` → 200.
Not measured: browser click-through of the new page.

## 2026-11-15 — Логистика (deliveries, assets, allocations)

The `/logistics` page is built: it was a `Soon` placeholder while its tables
(`deliveries`, `delivery_items`, `assets`, `asset_allocations`) sat as dead
schema. Настаняване stays in Счетоводство per operator decision.

**Server — `server/routes_logistics.js` (new, mounted in `index.js`)**
- `GET /api/logistics` — portfolio: per visible project delivery counts by
  status + live allocations, fleet by status, totals.
- `GET /api/projects/:pid/logistics` — one project: deliveries with items,
  allocations, and the project's logistics questionnaire fields.
- Deliveries `GET/POST /api/deliveries`, `PATCH /api/deliveries/:id` — code
  `DLV-####`, kind to_site/return/other, planned date, carrier, courier office,
  pallets, palletized, vehicle (asset), optional material_request link (same
  project enforced), items[] (product+qty, ≥1 required, replaced atomically on
  PATCH). Status flow planned→in_transit→delivered, cancelled from either;
  delivered/cancelled terminal. `row_version` 409 guard on edits.
- Assets `GET/POST /api/assets`, `PATCH /api/assets/:id` — registry (code
  `AST-####`, name, kind, plate, status available/in_use/maintenance/retired,
  location) with current-allocation lookup.
- Allocations `GET/POST /api/asset-allocations`, `PATCH .../:id` — assign asset
  to project for a date range; overlap guard rejects double-booking while
  planned/active (re-checked on PATCH excluding self).
- All gated by `logistics` read/write + per-project visibility (brigadier sees
  only assigned projects). Writes hit `audit_log`; events notify ops:
  `delivery.created`→warehouse+technical+brigadir, `delivery.delivered`→
  brigadir+technical, `delivery.cancelled`→warehouse (warn),
  `asset.allocated`→technical+logistics.

**Schema** — `row_version` added to `asset_allocations` (additive
`migrateColumns`; the only editable logistics table missing it).

**Web** — `web/src/pages/Logistics.tsx` (new): KPI strip, per-project logistics
table, tabs Доставки (status advance/cancel, edit modal with item rows editor)
and Техника (registry + allocations with activate/complete/cancel). Route in
`main.tsx`; `?pid=` deep link supported.

**Verified:** `test/logistics.test.mjs` — 3 tests (role gates incl. brigadier
scope, delivery lifecycle + 409 + items replace + bundle + notification,
asset registry + overlap guard + allocation lifecycle + portfolio). `npm test`
29/29 pass; `npm run build` pass. Live on :4800: all five GET endpoints 200
plus POST /api/assets 200 (temp admin created direct in DB, verified, then
deleted with session + audit row — operator's own `bosshev` admin untouched).
Public tunnel serves new bundle; `/logistics` → 200. Not measured: browser
click-through.

## 2026-11-15 — Бригадир (field interface)

**Server — `server/routes_brigade.js` (new, mounted in `index.js`)**
- `GET /api/brigade` — workspace bundle: projects visible to the user
  (`canSeeProject` — brigadier sees only assigned projects) with progress %,
  open-issue count, today's crew headcount; plus open tasks and issues routed
  to the user / brigadier dept.
- Attendance `GET /api/projects/:pid/attendance?date=`, `POST /api/attendance` —
  daily crew list (worker, hours, team); upsert on (project, work_date, worker)
  so re-posting corrects instead of duplicating. Gated by `progress` write.
- Issues `GET /api/issues?project_id=&status=`, `POST /api/issues`,
  `PATCH /api/issues/:id` — brigadir reports problem/delay/material_shortage/
  damage/additional_work/other with severity, optional product/line link and
  `assigned_dept` (default `technical` — the "request support" path). Status
  open→in_progress→resolved (resolution required)→reopen/cancel, `row_version`
  409 guard. `issue.reported`/`issue.resolved` notify the assigned department.
- Messages `GET/POST /api/projects/:pid/messages` — project comment thread with
  author join, optional entity link, gated by `messages` read/write +
  project visibility.
- Documents `POST /api/projects/:pid/documents` (multer multipart — images/pdf/
  office, 25 MB cap), `GET .../documents`, `GET /api/documents/:vid/file` —
  stored under `synchro-data/files/` with sha256 + mime on the version row.
  Gated by `documents` read/write + project visibility. Download streams the
  file and returns `undefined` — returning the stream made the shared `h()`
  wrapper try to `res.json()` it (500); fixed at the handler boundary.

**Schema** — `row_version` added to `issues` (additive `migrateColumns`).

**Web** — `web/src/pages/Brigade.tsx` (new): `/brigade` project cards
(progress %, open issues, today's crew) + tasks/issues inbox;
`/brigade/:id` field workspace, mobile-first single column, tabs План
(schedule + site logistics notes + line instructions), Прогрес (daily qty
form with uid dedupe, per-line progress, voidable entries), Присъствие
(date + crew upsert list), Проблеми (report form + status workflow),
Снимки (multipart upload + image grid + open/download), Съобщения (thread).
Routes wired in `main.tsx`.

**Verified:** `test/brigade.test.mjs` — 5 tests (scope/gates, attendance
upsert, issue lifecycle + notify, messages, photo upload→list→download
roundtrip). Written failing first (all 404), now 5/5. Full suite **34/34**;
`npm run build` pass. Live on :4800 (restarted onto new code): all 8 brigade
endpoints 200 plus POST /api/attendance and POST /api/issues 200 via temp
admin (probe rows + temp user + sessions + audit fully removed after —
operator's `bosshev` untouched). Public tunnel serves new bundle;
`/brigade` → 200. Not measured: browser click-through.

## 2026-11-15 — Lifecycle status sync (projects.status was a dead-end field)

**Illness:** `projects.status` (the coarse badge: Очаква договор / Подготовка /
Изпълнение / Завършен / Закрит / Спрян) had exactly one writer —
`contract.signed → 'preparation'` — and no transition mechanism. The 22-stage
checklist (`project_stages`) completing never propagated, so finished projects
stayed "Подготовка" forever. `archived` and `on_hold` were equally dead: read
by four modules, written nowhere.

**Fix — derive, don't duplicate:** `deriveProjectStatus()` + `syncProjectStatus()`
in `domain.js`. Status = leading edge of the stage checklist: phase of the
furthest-progressed (active/done) stage — pending earlier stages don't hold it
back (first-unfinished waterfall was tried and rejected: prep paperwork
routinely finishes during early execution). `skipped` counts as finished;
wrap-up stages (`completion` onward) read as `completed`; unsigned contract →
`contract_pending`; all done/skipped → `completed`. `closed`/`on_hold` are
manual states, never auto-derived.

- `setStage()` calls `syncProjectStatus()` — every stage transition (UI,
  contract-sign handler, Technical's auto `execution→active` on first progress
  entry) re-derives atomically in the same transaction.
- Stage `add` endpoint syncs too (new pending stage can regress the frontier).
- Startup sweep in `index.js` heals existing rows once per boot (manual states
  skipped) — project PRJ-2026-001 went `preparation → completed` on restart.
- `PATCH /api/projects/:id` accepts `status:'on_hold'` (pause, sticky) and
  `status:'resume'` (clears hold → re-derive); other values rejected.
- `POST /api/projects/:id/archive {archived}` — archive sets `archived=1` +
  `status='closed'`; unarchive clears the flag and re-derives. Audited.
- ProjectCard header: Пауза/Възобнови + Архивирай/Възстанови buttons
  (`projects` write permission).

**Verified:** `test/lifecycle.test.mjs` — 3 tests written failing first
(status stuck at `preparation`), now green: contract_pending→preparation→
execution→completed derivation, hold stickiness + resume, archive→closed +
unarchive re-derive, skipped-counts + frontier regression. Full suite
**37/37**; `npm run build` pass. Live :4800 restarted: startup sweep flipped
PRJ-2026-001 to `completed` (verified in DB); public `/projects/1` → 200 on
the new bundle. Not measured: browser click-through.

## 2026-11-15 — Управител (management portfolio board)

**Server — `server/routes_management.js` (new, mounted in `index.js`)**
- `GET /api/management` — one bundle for approvals-holding roles (`approvals`
  read = admin/manager only; every other role gets 403):
  - `kpis` — active projects, contract value / receivables / payables /
    result-to-date / forecast (only when `finance` read is held — verified by
    stripping the permission), critical issues, pending approvals, overdue
    tasks, failed events, in-transit deliveries.
  - `attention.approvals` — events with `approval_status='pending'` (the live
    decision queue), `attention.issues` — open high/critical, `attention.tasks`
    — open past due_date, `attention.events` — failed sync events.
  - `projects` — per-project portfolio rows (status, progress %, critical
    issues, finance fields when permitted).
  - `workload` — open tasks/issues/critical per department.

**Illness fixed at the mechanism (same dead-field class as projects.status):**
`events.approval_status` was written `'pending'` at emit time and NEVER
transitioned — decided approvals stayed in the queue forever. New
`resolveApproval()` in `core.js` marks the originating event approved/rejected
inside the same transaction as the decision; wired into contract
approve/return (`routes_projects.js`) and payment-request approve/reject
(`routes_accounting.js`). The management queue is now truthful: it drains on
decision (tested).

**Web — `web/src/pages/Management.tsx` (new)**, route `/management` in
`main.tsx` (was a `Soon` placeholder): KPI strip, four attention cards
(approvals / critical issues / overdue tasks / failed sync) with deep links,
portfolio table with money columns, workload-by-department table.

**Verified:** `test/management.test.mjs` — 3 tests (role gates across all 8
non-management roles, bundle content + queue drains after approve, finance
sections hidden when permission stripped). Full suite **40/40**;
`npm run build` pass. Live :4800 restarted: `/api/management` 200 for temp
manager — real KPIs returned (PRJ-2026-001 completed, PRJ-2026-002
contract_pending, contract_value totals correct); temp user + session removed
after. Public `/management` → 200 on new bundle. Not measured: browser
click-through.

## 2026-11-15 — Бригадир nav fix (module was unreachable)

The Бригадир menu item pointed to `/brigadier` but the module routes are
`/brigade` + `/brigade/:id` — clicking it fell through to the `Soon`
placeholder. NAV `to` corrected to `/brigade`. Frontend-only change;
`npm run build` pass, server restarted, public bundle verified
(`index-iy7Jpe6Y.js`), `/brigade` and `/brigade/1` → 200. Not measured:
browser click-through.

## 2026-11-15 — Project Card: real tabs for built modules

The "Предстоящи раздели" list claimed eight shipped capabilities were unbuilt.
Each now reads the same shared records through a real, permission-gated tab —
nothing is duplicated into a card-specific store.

**Server**
- `GET /api/projects/:pid/tasks` (routes_technical.js) — per-project bundle of
  tasks + issues with assignee/dept names; gated by `tasks` read + project
  visibility. The workspace `/api/technical` tasks view stays global.

**Web — `web/src/pages/ProjectCard.tsx`**
- Six new tabs, each gated by its module permission: **График**
  (`/projects/:id/schedule` — items, %, late/behind flags; `technical`),
  **Изпълнение** (`/progress` — per-line % + daily reports; `progress`),
  **Логистика** (`/logistics` — site logistics notes, deliveries, механизация
  allocations; `logistics`), **Задачи** (`/tasks` — tasks + problems;
  `tasks`), **Документи** (`/documents` — file list + image grid;
  `documents`), **Съобщения** (`/messages` — thread + post box;
  `messages` write for the input).
- Each tab deep-links into its owning module (Технически / Логистика /
  Бригадир) for edits — the card is a window onto shared records, not a
  second editor.
- `PLANNED` trimmed to what is genuinely missing: Технически спецификации,
  Склад. Анекси removed — contract versions/appendices already live in the
  Договор tab.

**Proof** — `test/technical.test.mjs` extended (per-project bundle returns
the created task + issues array; commercial role reads it). Full suite
**40/40**, `npm run build` pass. Live :4800 restarted: all six endpoints
200 on project 1 (schedule/progress/tasks return real rows; logistics/
documents/messages return honest empty arrays). Temp session removed after.
Public `/projects/1` → 200 on new bundle. Not measured: browser click-through.

## 2026-11-15 — Over-contract progress: warn-and-allow

Reporting more than the contracted quantity was silently accepted and the %
column capped at 100, so 154% of a line rendered as a clean "100%".

**Server** — `POST /api/projects/:pid/progress` now returns
`over_contract: { contract_qty, done_qty, excess }` whenever cumulative
non-voided quantity on the line exceeds `project_lines.qty` (epsilon-guarded
for float noise). The entry still saves — extra work is real — including on
the deduped-replay path, which reports current state.

**Web**
- "над договора +N" badge under Извършено wherever done-vs-contract is shown:
  ProjectCard Изпълнение + КС tabs, Technical Дневен прогрес, Brigade Прогрес.
- Both entry forms (Technical, Brigade) toast "Отчетът е записан — над
  договора с N unit" instead of the plain success message when the response
  carries the flag.

**Proof** — assertions added to the daily-progress test (90/100 → no flag;
110/100 → flag with excess 10; deduped replay still reports state): failed
before the change, pass after. Full suite **40/40**, `npm run build` pass.
Live :4800 restarted; `GET /api/projects/4/progress` returns line 38 at
done_qty 1000 vs qty 648 — the badge now surfaces the +352 that was
invisible. Temp session removed after. Not measured: browser click-through
of the badge/toast.

## 2026-11-15 — Каталог с изображения + галерия в офертите

**Goal** — offers should look like the company's Excel template without
copy-pasting photos: a searchable catalogue gallery wired into the offer
editor, with images rendering fitted in the printed/PDF output.

**Schema** — `catalog_items(slug UNIQUE, name, brand, cat, specs JSON,
images JSON, source 'isport'|'excel', active)`; `offer_templates.catalog_slug`
links a template to its catalogue image. Images live in
`DATA_DIR/files` as `cat-*` (no duplication per attach).

**Import** — `tools/import_catalog.mjs` (announced, DB backed up first):
- isport `crawl/catalog.norm.json` + `images.map.json`: 2,581 unique items
  (186 exact-duplicate source rows collapse on slug), 5,037 live image refs
  copied (74 dead links skipped), zero basename collisions verified.
- Excel embedded product images: 62 items (MultiPLAY/Play/Sport/Padel/
  SBR Tiles/GreenSet/Grass/Melos EPDM/Corkeen/Equipment), 51 staged files.
- All 23 offer templates mapped to their Excel system photo (23/23).

**API** (`server/routes_catalog.js`) — `catalog` read for browse (every
role has it): `GET /api/catalog/items?q=&cat=&brand=` (120-row cap,
excel-sourced first), `GET /api/catalog/items/:ref` (id or slug, image URL
list), `GET /api/catalog/items/:ref/img/:idx` (streamed, immutable cache),
`GET /api/catalog/facets`. `POST /api/catalog/items/:ref/attach` requires
`offers` write: materializes a `documents` row (`entity_type='catalog'`,
`project_id NULL`) + version pointing at the same stored file — idempotent
per (item, image); returns `document_id` for `image_document_id`.

**Offers** — `offerView` resolves `image_url` (latest document version)
for sections and lines; PUT already round-trips `image_document_id`.
Print/PDF (`server/print.js`) resolves `image_document_id` → latest version
→ base64 and renders `.pimg` — `object-fit: contain` inside a 26mm×52mm
bordered box floated in the section header / line description cell.
Excel `.xlsx` export intentionally does not embed images (flagged
limitation, not silent).

**Web** — OfferEditor: 🖼 button on every section header and line row opens
`CatalogPicker` (search grid → item detail → click an image → attach →
`image_document_id` set, saved by the normal PUT). Inserting an offer
template auto-attaches its `catalog_slug` image to the new section.
Thumbnails show next to the button once set.

**Proof** — `test/catalog.test.mjs` (2 tests): search/detail/stream/404,
anon 401, accounting read OK + attach 403, attach idempotent by id AND
slug, attached image serves via `/api/documents/:vid/file`, offer PUT
round-trip persists `image_document_id`+`image_url`, print HTML contains
`class="pimg"` + `data:image/png;base64`. Full suite **42/42**,
`npm run build` pass. Live: import run against `synchro-data` (backup
`synchro-pre-catalog-20261115-204911.db`), :4800 restarted — live search
returns excel+isport items, image streams `200 image/webp`, attach →
`document_id` then `reused:true` on repeat, anon 401, public tunnel 200.
Smoke session + probe document row removed (4 real sessions untouched).
Not measured: browser click-through of the picker; xlsx export has no
images by design.

## 2026-11-15 — Template picker: multi-select without auto-close

The "Готови системи" modal no longer closes after each "Добави" — the
operator can insert as many systems as needed; added rows dim to
"Добавено ✓" (disabled, prevents duplicates), a footer counter shows the
count, and "Готово" closes. `tplAdded` resets each time the picker opens.
Frontend-only change; `npm run build` pass, public bundle
`index-CjTEEJ_3.js` verified served. Not measured: browser click-through.

## 2026-11-15 — Offer .xlsx export embeds catalogue images

The earlier "xlsx has no images" limitation is removed: `offerWorkbook`
now embeds section and line images into the "Оферта" sheet. Catalog images
are stored as webp (99% of refs) which Excel cannot render, so each image
is re-encoded to PNG via `sharp` at export time (rotate() normalizes EXIF
orientation), fitted into a bounded box preserving aspect (section ≤350×115px
on the title row's right side; line ≤280×105px right-aligned inside the
description column via fractional-col anchor), `editAs:'oneCell'`, and the
row height grows to fit image-or-text, whichever is taller. Logo anchor
unchanged; "Калкулация" sheet stays image-free (internal).

**Proof** — catalog test extended: export.xlsx round-trips through ExcelJS
and `getImages()` on "Оферта" ≥ 2 (logo + line image). Full suite **42/42**.
Live :4800 restarted; `GET /api/offers/5/export.xlsx` → 200, 1.05 MB, 13
media parts (logo + 12 section photos the operator attached via the picker).
Sample written to `~/Downloads/Oferta_5_v1_images.xlsx` for visual check.
Smoke session removed (4 real sessions untouched). Not measured: opening
the file in Excel itself.

## Excel replica tab in offer editor

- New **"Excel реплика"** tab in OfferEditor renders the offer literally like
  the company's workbook: 23-column grid in source order (№, merged Описание,
  Изображение, Ед.мярка … Ед.цена към клиента), merged section banner rows
  with floated section photo, per-section total rows (без ДДС / ДДС / с ДДС)
  and a grand-total footer.
- Fully editable through the SAME state/handlers as the Оферта tab
  (`setL`/`pickL`/`delL`/`setS`/`addLine`) — replica edits save identically;
  no second pricing model (`calcLine` is the single source).
- Image column per line + 🖼 picker on section banner and line cells reuses
  `CatalogPicker`; internal calc columns gated to `money` exactly like
  SheetGrid; read-only for locked versions.
- Styles: `.xr*` block in styles.css (Excel-like gray grid, sticky header).
- Verified: `npm run build` clean, `npm test` 42/42, :4800 restarted,
  local + public serve `index-DGj_BnEX.js` → 200. Not measured: clicking
  through the tab in a browser.

## Offer picker — full catalogue insert

- The "Готови системи" modal is now "Готови системи и каталог" with two tabs:
  Системи (шаблони, unchanged) and Цял каталог — searchable/faceted browse of
  all ~2,600 active `catalog_items` (thumb grid, cat+brand filters, 120-result
  cap noted in UI).
- Picking a catalogue item attaches its first image (idempotent `attach`,
  image-less items insert without one) and appends a section titled with the
  item name + specs summary, containing one line pre-filled with name/unit
  `бр.` — same shape as template inserts, same PUT save path.
- Multi-select preserved across both tabs: per-source added-sets, footer
  counter sums them, modal stays open until "Готово".
- Verified: `npm run build` clean (`index-D0fQjFel.js`), `npm test` 42/42,
  :4800 restarted, local + public serve new bundle → 200. Not measured:
  clicking through the catalog tab in a browser.

## Repo sync + catalogue data exclusion

- Merged full local tree to `xellunexx/infraerp` main (f433cfa): all modules,
  tests, design docs, cloudflared quick-tunnel config.
- `tools/catalog-import/` (Excel-extracted catalogue staging, ~4.9 MB images
  + items JSON) added to `.gitignore` — catalogue DATA stays local; only the
  importer code (`tools/import_catalog.mjs`) ships.
- `requirements.txt` added for `tools/import_offer_template.py`
  (`openpyxl==3.1.5`, the only Python dep in the repo).

## Deployment to dedicated VM

- Full stack moved to `devops@68.210.226.194` (tenderops-vm): repo snapshot +
  `synchro-data` (DB + 120 MB files incl. catalogue) rsynced to
  `/home/devops/synchro/`; Node upgraded 20 → 22.23.5 (required for
  `node:sqlite`); `npm install --omit=dev` (sharp verified on linux-x64).
- `synchro.service` (systemd, Restart=always, PORT=4800,
  SYNCHRO_DATA=/home/devops/synchro/synchro-data) — enabled, active, 200.
- `synchro-tunnel.service` — cloudflared quick tunnel with an intentionally
  empty `--config` (same guard as isport-tunnel): without it cloudflared
  auto-loads `/etc/cloudflared/config.yml` and the TenderOps named-tunnel
  catch-all answers 404 (measured: first URL returned 404, fixed URL 200).
- Public: https://laboratory-founded-design-louis.trycloudflare.com → 200,
  serving `index-D0fQjFel.js`; `/api/offers` → 401 (auth gate intact).
- Local :4800 server + its quick tunnel stopped — prevents two writable
  SQLite copies diverging; local `synchro-data` untouched as backup.
  Other tunnels/services on the VM (TenderOps named tunnel, isport
  quick tunnel, :8043/:9000/:7100 apps) verified untouched.
- Update (same day, later): governance phase 1 + warehouse/reports phase 2
  deployed — tar sync into `/home/devops/synchro/infraerp/` (the systemd
  WorkingDirectory; an initial sync to the parent dir was reverted),
  `synchro.service` restarted, `https://synchro.tenderops.io` serves
  `index-8XJ_SVtq.js`; `/api/reports`, `/api/warehouse/stock`,
  `/api/material-requests`, `/api/change-requests` all 401-gated.
  isport./eop. verified unaffected.

## Permanent hostnames: isport./synchro.tenderops.io on named tunnel

- Root cause of dead tunnel links found: TWO connectors shared tunnel
  `tenderops` (6676bd08) — the VM (68.210.226.194) AND this PC's Cloudflared
  Windows service (95.42.8.198) with a stale localhost-pointing config.
  Edge load-balanced requests across both → ~50% hit the stale connector's
  catch-all 404. Quick tunnels died separately (ephemeral sessions).
- Fix: added `isport.tenderops.io`→:8043 and `synchro.tenderops.io`→:4800 to
  `/etc/cloudflared/config.yml` ingress (backup kept); `cloudflared tunnel
  login` cert → `route dns` created both CNAMEs (proxied).
- Rogue connector removed at mechanism level: rotated `tunnel_secret` via CF
  API (PATCH cfd_tunnel) + updated VM credentials-file + `tunnel cleanup`
  dropped all connections → PC's stale-secret connector can never re-register.
  VM now sole connector (4 conns, all 68.210.226.194).
- Verified: isport./synchro.tenderops.io → 200 (synchro serves
  index-D0fQjFel.js); eop → 302 (app's own host redirect, tunnel fine);
  tenderops.io + erp.tenderops.io → 200 unaffected. protocol: http2 set
  (QUIC showed recurring Azure NAT stream errors).
- Note: PC's Cloudflared service still runs and retries with dead secret —
  harmless; disable via admin `Stop-Service Cloudflared` when convenient.

## Governance core — change requests, admin-only settings, per-user visibility, reminders (phase 1)

Design: `docs/governance-design.md`. NOT yet deployed to the VM — awaiting
operator's local test pass.

**Universal change requests** (`/change-requests`, `server/routes_change_requests.js`)
- Any user files edit (optional proposed values) or delete requests against 22
  entity types via a registry (customer, product, СМР, inquiry, offer, project,
  КС line, contract, transaction, proforma, payment request, accommodation,
  delivery, asset(+allocation), task, issue, schedule item, lifecycle stage,
  material request, attendance, document). Whitelisted columns only; values
  coerced by column kind; `PRAGMA foreign_keys=ON` makes referenced rows
  undeletable with a clear error.
- Flow: `pending` → admin-only `decide` (approve applies inside the same tx —
  failure rolls back and the request stays pending; reject closes with note).
  Flag-only requests (no payload) close as `applied: 'manual'` — the admin
  fixes the record himself and acknowledges. Every step writes `audit_log`;
  creation pings the management department.
- Bug found by tests: payload was double-JSON-encoded → decide saw index keys;
  fixed before ship.

**Admin-only settings** — `needAdmin()` in core.js now guards `POST/PATCH
/api/users`, `GET/PUT /api/permissions`, `PUT /api/settings`. `/settings` nav
item and route are admin-only (manager previously had read access — removed
per requirement). `GET /api/users` stays readable (picker directory).

**Per-user visibility** (`user_overrides` table) — admin sets per-resource
presets (inherit / none / read / rw / full) in the user form; `userFromToken`
merges overrides per request (immediate effect, no re-login), admins are never
restrictable. UI: "Ограничения по модули" section in UserForm — after creating
a user the modal stays open so limits can be set right away.

**Automatic reminders** (`server/reminders.js`, 60s sweep) — 12 watchdogs:
approval events/rows, open/overdue tasks, overdue lifecycle stages, planned
deliveries, submitted material requests, pending payment requests, overdue
proformas, critical open issues, pending change requests/amendments,
contract-pending projects. >12h pending → `notifications` (warn) to the
responsible dept/user, deduped to once/day/entity via `reminders_log` — the
history the reports engine (phase 2) queries for "was it reminded / attended".

**Verified:** `npm test` 48/48 (6 new governance tests), `npm run build`
clean (`index-CcpdolQn.js`), local :4800 restarted and serving; new endpoints
401-gated without session. Not measured: clicking through the UI in a browser.

## Warehouse + Reports (phase 2)

**Склад** (`/warehouse`, `server/routes_warehouse.js`) — the write side of the
stock pipeline that already existed in schema/calc but had no writer:
- `GET /api/warehouse/stock` — live stock per product from immutable
  `stock_movements` (on_hand / reserved / free / min_stock / low), merged with
  reservation holds. Never a directly-edited total.
- `POST /api/warehouse/movements` — receipt / issue-to-project / return /
  adjust with document ref, responsible user, project context; writes
  `stock_movements` + audit + event. `warehouse` write perm required.
- `GET/POST /api/warehouse/movements`, `/reservations` — history and live
  holds (active/reserved/fulfilled/cancelled).
- `GET /api/warehouse/demand?project_id=` — per-product need computed from
  project lines × recipes minus issued/reserved, vs free stock; suggests
  request qty. This is the "suggested quantities" of the design.
- Material requests (`/api/material-requests`, existing table now writable):
  submit → approve (auto-creates `reservations`, computes `to_purchase_qty`
  for the uncovered remainder) → fulfil (issues stock per item, links
  movement to project, releases reservations) / cancel. Status guards
  (409/400 on illegal transitions), requester + warehouse notifications.

**Справки** (`/reports`, `server/routes_reports.js`) — curated catalog +
reusable engine (`{params → run(db) → cols/rows/sections}`), not a query
builder. `reports` perm gates catalog + every run; finance columns require
`finance` perm. Every report returns tabular rows + optional secondary
sections; CSV export is client-side.
- `dwell` — the pending-step analyzer: pick an entity (task, approval,
  delivery, material request, payment request, issue, project stage,
  contract signature, change request, sync failure, unsigned contract) →
  per-instance pending-since, age hours, responsible dept/user, **reminders
  sent count** (from `reminders_log` written by the sweeper — same source
  of truth), resolved-at, deep link into the module. `min_hours` filter.
- `variance` — plan vs fact per project line: offer/schedule assumed days
  vs actual work days (distinct `work_date`s from `progress_entries`),
  attendance hours where recorded, day-rate context, over/under flags.
  Crew section aggregates actual-vs-assumed across projects — answers
  "does this crew run +2 days vs the offer".
- `exceptions` — aged open issues, failed sync events, overdue tasks,
  pending approvals/change-requests, negative stock: one digest with age,
  severity, owner, link.
- `finance` — per-project contract value / invoiced / received / result
  (reuses `calc.finance`), money columns hidden without `finance` perm.
- `attendance` — hours per team/project/week from `attendance`.

**Frontend:** `web/src/pages/Warehouse.tsx` (4 tabs: stock grid with low
badges + movement modal, request list + detail modal with
suggest/approve/fulfil/cancel, reservations, movement history) and
`web/src/pages/Reports.tsx` (report picker, typed params incl. project
select fed from `/api/projects`, multi-section results, per-table CSV
download with BOM for Excel). `/warehouse` + `/reports` nav items already
existed — now route to real pages instead of `Soon`.

**Bug found by tests:** `ageH()` in the reports engine divided the
julianday diff by 24 instead of multiplying — every dwell/exception row
under 24 days reported 0 pending hours. Fixed at the helper; all 11 call
sites corrected at once. `reminders.js` uses JS date math — unaffected.

**Verified:** `npm test` 51/51 (3 new: stock lifecycle incl.
reserve→fulfil→release, warehouse-vs-commercial perm split, report
catalog gating + dwell-with-reminder + variance/finance/attendance/
exceptions), `npm run build` clean (`index-8XJ_SVtq.js`), local :4800
restarted; `/api/warehouse/stock`, `/api/material-requests`,
`/api/reports` all 401 without session. Not measured: clicking through
the UI in a browser.
