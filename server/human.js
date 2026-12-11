// Хронология и одит, четими от човек: изречение + списък „поле: старо → ново" на български.
// Едно място за имената на събития, действия, записи и полета — страниците само показват готовия текст.
export const EVENT_LABEL = {
  'offer.confirmed': 'Потвърдена оферта', 'amendment.requested': 'Анекс за одобрение', 'amendment.first_approval': 'Анекс — първи подпис', 'amendment.decided': 'Решение по анекс', 'project_line.materials_changed': 'Променени материали по ред от КС', 'contract.submitted': 'Договорът е изпратен за одобрение', 'contract.lines_changed': 'Редовете на договора са променени след изпращането', 'contract.signed': 'Подписан договор',
  'contract.payment_recorded': 'Плащане по договора', 'payment.rejected': 'Отказано плащане', 'project.assigned': 'Смяна на отговорник',
  'stage.changed': 'Промяна на етап', 'progress.recorded': 'Отчетено изпълнение', 'progress.voided': 'Анулиран отчет', 'schedule.exceeds_window': 'Дейностите излизат след срока за монтаж', 'schedule.changed': 'Промяна в линейния график',
  'issue.reported': 'Докладван проблем', 'issue.resolved': 'Решен проблем', 'task.assigned': 'Нова задача',
  'project.reopen_requested': 'Заявка за връщане на обекта', 'project.reopened': 'Обектът е върнат в изпълнение', 'project.reopen_decided': 'Решение по връщането',
  'supplier_order.created': 'Нова поръчка към доставчик', 'material_request.submitted': 'Заявка за материали', 'material_request.approved': 'Одобрена заявка за материали',
  'material_request.fulfilled': 'Изпълнена заявка за материали', 'material_request.cancelled': 'Отменена заявка за материали',
  'warehouse.transfer': 'Пренос на материали', 'warehouse.movement': 'Складово движение', 'delivery.created': 'Планирана доставка',
  'delivery.delivered': 'Доставката е пристигнала', 'delivery.cancelled': 'Отменена доставка', 'asset.allocated': 'Разпределена техника',
  'proforma.issued': 'Издадена проформа', 'proforma.paid': 'Платена проформа', 'proforma.cancelled': 'Анулирана проформа',
  'payment_request.created': 'Заявка за плащане', 'payment_request.decided': 'Решение по заявка за плащане', 'transaction.recorded': 'Запис в книгата',
  'accommodation.recorded': 'Настаняване', 'document.uploaded': 'Качен документ', 'document.fact_confirmed': 'Потвърдено от документ в Секция А', 'document.fact_rejected': 'Отхвърлено предложение от документ', 'document.shared': 'Документ изпратен на бригадира', 'document.versioned': 'Нова версия на документ',
  'change_request.created': 'Заявка за промяна',
  // Д1: every write has a name (server/routing.js)
  'customer.created': 'Нов клиент', 'customer.updated': 'Променен клиент', 'product.created': 'Нов продукт', 'product.updated': 'Променен продукт',
  'smr.created': 'Нов вид СМР', 'smr.updated': 'Променен вид СМР', 'smr.recipe_changed': 'Променена рецепта на вид СМР',
  'offer_template.created': 'Нов шаблон на оферта', 'offer_template.updated': 'Променен шаблон на оферта', 'catalog.attached': 'Прикачен файл към артикул',
  'inquiry.created': 'Ново запитване', 'inquiry.updated': 'Променено запитване', 'offer.created': 'Нова оферта', 'offer.updated': 'Променена оферта',
  'offer.send': 'Офертата е изпратена на клиента', 'offer.revise': 'Нова ревизия на офертата', 'offer.reject': 'Офертата е отказана',
  'accountable_person.created': 'Ново отчетно лице', 'accountable_person.updated': 'Променено отчетно лице',
  'cost_center.created': 'Нов разходен център', 'cost_center.updated': 'Променен разходен център',
  'attendance.recorded': 'Отчетено присъствие', 'message.created': 'Ново съобщение',
  'user.created': 'Нов потребител', 'user.updated': 'Променен потребител', 'user.overrides_changed': 'Променени лични права на потребител',
  'permissions.changed': 'Променена матрица на правата', 'settings.changed': 'Променени настройки', 'holiday.changed': 'Решение на МС за почивен или работен ден',
  'contract.updated': 'Променени условия или срокове на договора', 'contract_payment.changed': 'Променен етап от графика за плащане',
  'contract_payment.removed': 'Махнат етап от графика за плащане', 'contract_payment.unmatched_cleared': 'Изчистена непотвърдена дата на плащане',
  'transaction.corrected': 'Поправка на запис в книгата', 'payment.merged': 'Две записани плащания са обединени в едно',
  'accommodation.updated': 'Променено настаняване',
  'project.note_added': 'Бележка по обекта', 'project.site_changed': 'Променени данни на обекта (адрес, достъп, разтоварване)', 'project.on_hold': 'Обектът е на пауза', 'project.resumed': 'Обектът продължава',
  'project.urgency_set': 'Управителят смени спешността на обекта', 'project.archived': 'Обектът е архивиран', 'project.unarchived': 'Обектът е изваден от архива',
  'task.done': 'Задачата е изпълнена', 'task.reopened': 'Задачата е отворена отново', 'task.updated': 'Променена задача',
  'proforma.updated': 'Променена проформа', 'payment_request.updated': 'Променена заявка за плащане', 'stage.updated': 'Променен срок или бележка на етап',
  'attendance.updated': 'Коригирано присъствие', 'document.updated': 'Преименуван документ', 'material_request.updated': 'Променена заявка за материали',
  'project_line.updated': 'Променен ред от КС', 'issue.updated': 'Променен проблем',
  'delivery.updated': 'Променена доставка', 'asset.created': 'Нова техника', 'asset.updated': 'Променена техника',
  'asset_allocation.updated': 'Променено разпределение на техника', 'supplier_order.updated': 'Променена поръчка към доставчик',
  'supplier.created': 'Нов доставчик', 'project_line.supplier_changed': 'Сменен доставчик по ред от КС',
  'supplier.updated': 'Променен доставчик в регистъра', 'supplier_order.supplier_changed': 'Сменен доставчик по поръчка',
  'supplier_order.advance_date_corrected': 'Коригирана дата на осчетоводен аванс по поръчка',
  'supplier_order.road_delayed': 'Забава на пътя — нова очаквана дата на доставката', 'delivery.road_delayed': 'Отчетена забава на пътя',
  'supplier_order.delivered': 'Стоката по поръчката е на обекта', 'schedule.shifted_by_delay': 'Монтажът е преместен в линейния график след забава',
  'supplier_order.ready_confirmed': 'Потвърдена готовност на поръчка към доставчик', 'supplier_order.ready_delayed': 'Забавена готовност на поръчка към доставчик',
  'payment.reported': 'Докладвано плащане от клиента', 'supplier_order.transformed': 'Поръчката към доставчик е превозена в доставка',
};
const ACTION = {
  create: 'създаде', add: 'добави', update: 'промени', write: 'промени', upsert: 'записа', replace: 'замени', save_lines: 'записа редовете на',
  upload: 'качи', new_version: 'качи нова версия на', attach: 'прикачи', confirm: 'потвърди', sign: 'подписа', approve: 'одобри', reject: 'отказа',
  cancel: 'отмени', void: 'анулира', paid: 'отбеляза като платена', send: 'изпрати', request: 'заяви', report: 'докладва', fulfil: 'изпълни',
  issue: 'изписа', transfer: 'прехвърли', status: 'смени статуса на', revise: 'направи ревизия на', applied: 'приложи', payment_plan: 'промени графика за плащане на',
  payment_confirm: 'потвърди плащане по', payment_reject: 'отказа плащане по', payment_merge: 'обедини плащане по', reopen_request: 'поиска връщане на',
  clear_unmatched_date: 'изчисти непотвърдената дата на', create_from_offer: 'създаде от оферта', repair_filename: 'поправи името на файла на',
  overrides: 'промени правата на', retry: 'повтори', sweep: 'провери', failed: 'неуспешно действие по', setup_admin: 'настрои администратор',
  share_brigade: 'изпрати на бригадира', materials: 'промени материалите на', unshare_brigade: 'спря за бригадира',
};
const ENTITY = {
  project: 'обекта', contract: 'договора', document: 'документа', delivery: 'доставка', issue: 'проблем', task: 'задача', offer: 'офертата',
  proforma: 'проформа', transaction: 'запис в книгата', payment_request: 'заявка за плащане', material_request: 'заявка за материали',
  supplier_order: 'поръчка към доставчик', progress_entry: 'отчет за изпълнение', schedule_item: 'дейност в графика', project_line: 'ред от КС',
  stage: 'етап', asset: 'техника', asset_allocation: 'разпределение на техника', accommodation: 'настаняване', stock_movement: 'складово движение',
  change_request: 'заявка за промяна', amendment: 'анекс', message: 'съобщение', recipe: 'рецепта', product: 'продукт', user: 'потребител', settings: 'настройките',
};
const FIELD = {
  contact_person: 'Лице за контакт', phone: 'Телефон', email: 'Имейл',
  origin_city: 'Доставя се от (град)', origin_country: 'Доставя се от (държава)', origin_address: 'Доставя се от (адрес)', crew_size: 'Брой работници в бригадата',
  status: 'Статус', title: 'Заглавие', name: 'Име', amount: 'Сума', qty: 'Количество', unit: 'Мярка', note: 'Бележка', reason: 'Причина',
  description: 'Описание', category: 'Категория', filename: 'Файл', version: 'Версия', code: 'Номер', technical_id: 'Техник', brigadier_id: 'Бригадир',
  site_address: 'Адрес', planned_date: 'Планирана дата', planned_start: 'Начало', planned_end: 'Край', start_date: 'Начало', end_date: 'Край',
  signed_on: 'Подписан на', install_start: 'Начало на монтажа', install_deadline: 'Краен срок за монтаж', paid_at: 'Платено на', tx_date: 'Дата',
  pct: '%', kind: 'Вид', payee: 'Получател', supplier: 'Доставчик', supplier_id: 'Доставчик (регистър)', carrier: 'Превозвач', pallets: 'Палети', work_date: 'Дата на работа',
  stage_code: 'Етап', advance_pct: 'Аванс %', total: 'Общо', total_value: 'Стойност', annex: 'По анекс', source: 'Източник', signed_date: 'Дата на сключване', bilateral_signed: 'Подписан от двете страни', vat_pct: 'ДДС %', exceptional: 'Над лимита', size: 'Размер',
  access_notes: 'Достъп', unloading_notes: 'Разтоварване', storage_notes: 'Съхранение', parking_notes: 'Паркиране', courier_office: 'Куриерски офис',
  payment_urgency: 'Спешност', materials: 'Материали', shared_with_brigade: 'За бригадира', crew: 'Хора', depends_on: 'Зависи от', items: 'Артикули',
  urgency: 'Спешност', body: 'Текст', install_days: 'Дни за монтаж', prod_delivery_days: 'Дни за производство и доставка', special: 'Специални условия',
  due_on: 'Падеж', due_note: 'Условие за падеж', label: 'Име', assigned_dept: 'Отдел', severity: 'Спешност', vehicle_asset_id: 'Превозно средство',
  date_from: 'От', date_to: 'До', cost_per_night: 'Цена на нощувка', prod_days: 'Дни за производство', transport_days: 'Дни за транспорт',
  contacts: 'Лица за контакт', alt_address: 'Втори адрес', alt_address_kind: 'Вид на втория адрес', alt_latitude: 'Втори адрес — ширина', alt_longitude: 'Втори адрес — дължина',
  location: 'Локация', attention_title: 'Длъжност', delivery_total: 'Доставка (обща сума)', place: 'Хотел',
  unloading: 'Разтоварване', address: 'Адрес', courier_pallets: 'Офисът приема палети',
  // the contract's terms (every date a person or an annex sets by hand) and the keys the annex and plan records carry
  advance_due: 'Падеж на аванса', base_date: 'Ден 0', prod_start: 'Начало на производството', prod_end: 'Край на производството',
  planned_delivery_end: 'Планиран край на доставката', interim_due: 'Падеж на междинното плащане', delivery_start: 'Начало на доставката',
  delivery_deadline: 'Срок за доставка', install_end: 'Край на монтажа', final_due: 'Падеж на окончателното плащане',
  internal_prod_days: 'Вътрешен срок за производство (дни)', internal_delivery_days: 'Вътрешен срок за доставка (дни)', final_payment_days: 'Дни до окончателното плащане',
  readiness_date: 'Писмо за готовност', ppp_date: 'Дата на ППП', subject_text: 'Предмет на договора', accountant_id: 'Отговорник от счетоводството', ready_date: 'Готовност', total_net: 'Стойност без ДДС', approver: 'Одобрява', stage: 'Етап',
};
const STATUS = { draft: 'чернова', sent: 'изпратена', confirmed: 'потвърдена', submitted: 'подадена', approved: 'одобрена', rejected: 'отхвърлена', signed: 'подписан',
  pending: 'чака', paid: 'платено', reported: 'докладвано', committed: 'дължимо', planned: 'планирано', in_transit: 'на път', delivered: 'доставено',
  cancelled: 'отменено', voided: 'анулирано', open: 'отворен', resolved: 'решен', done: 'готово', execution: 'в изпълнение', closed: 'закрит', fulfilled: 'изпълнена',
  review: 'за одобрение', on_hold: 'на пауза', maintenance: 'в ремонт', available: 'свободна', in_use: 'заета', retired: 'бракувана', active: 'активно', completed: 'приключено' };

const parse = v => { if (v == null || v === '') return null; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };
const DATE = /^\d{4}-\d{2}-\d{2}/;
function show(db, key, v) {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'да' : 'не';
  if (/_id$/.test(key) && ['technical_id', 'brigadier_id', 'user_id', 'assignee_id'].includes(key) && db) return db.prepare('SELECT full_name FROM users WHERE id = ?').get(v)?.full_name || `#${v}`;
  if (key === 'status' || key === 'stage_code') return STATUS[v] || String(v);
  if (typeof v === 'string' && DATE.test(v)) return v.slice(0, 10).split('-').reverse().join('.');
  if (Array.isArray(v)) return `${v.length} бр.`;
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${FIELD[k] || k}: ${show(db, k, x)}`).join('; ');
  if (typeof v === 'number') return new Intl.NumberFormat('bg-BG', { maximumFractionDigits: 3 }).format(v);
  return String(v);
}
/** "Поле: старо → ново" for every field that changed (or was set). */
export function changes(db, before, after) {
  const b = parse(before), a = parse(after);
  const bo = b && typeof b === 'object' && !Array.isArray(b) ? b : {}, ao = a && typeof a === 'object' && !Array.isArray(a) ? a : {};
  const keys = [...new Set([...Object.keys(bo), ...Object.keys(ao)])];
  const out = [];
  for (const k of keys) {
    const x = bo[k], y = ao[k];
    if (x == null && y == null) continue;                      // nothing to say (or hidden money)
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    out.push(`${FIELD[k] || k}: ${k in bo ? show(db, k, x) + ' → ' : ''}${show(db, k, y)}`);
  }
  if (!out.length && typeof a === 'string') out.push(a);
  return out;
}
export function humanEvent(db, e) {
  const byRequest = e.type?.endsWith('.changed_by_request') ? `Промяна по заявка: ${ENTITY[e.type.replace('.changed_by_request', '')] || e.type.replace('.changed_by_request', '')}` : null;
  const label = EVENT_LABEL[e.type] || byRequest || e.type;
  return { ...e, label, sentence: `${e.user_name || 'Системата'}: ${label.charAt(0).toLowerCase() + label.slice(1)}`, changes: changes(db, e.prev_value, e.new_value) };
}
export function humanAudit(db, r) {
  const what = ENTITY[r.entity_type] || r.entity_type;
  return { ...r, sentence: `${r.user_name || 'Системата'} ${ACTION[r.action] || r.action} ${what}${r.entity_id ? ' №' + r.entity_id : ''}`, changes: changes(db, r.before, r.after) };
}
