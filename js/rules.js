// The booth's math: what is on sale and what is left. No screen code, no storage, no clock.
// `data` is the answer of a pull.

const isPromoCode = (data, code) => data.promos.some(promo => promo.code === code);
const matches = (promo, thing) => promo.startsWith.some(start => thing.name.startsWith(start));

// By code alone, because a bundle's block is the only meaning built into codes.
const bundleParts = (data, bundle) => data.items.map(item => item.code).filter(code => code.startsWith(`${bundle.code}-`));

/** PHOTOCARDS + PHOTOCARD A1 would say it twice, so the group is left off. */
function fullName({ group, name }) {
  return group && !name.startsWith(group.replace(/S$/, '')) ? `${group} ${name}` : name;
}

/** Everything that can be put in a cart, in the sheet's order. */
export function makeCatalog(data) {
  const byCode = {};
  const thing = (kind, { code, name, price }, group, extra) => {
    byCode[code] = { kind, code, name, full: name, label: '', price, group, ...extra };
    return byCode[code];
  };

  const groups = new Map();
  for (const item of data.items) {
    if (!groups.has(item.group)) groups.set(item.group, []);
    const twice = data.items.filter(other => other.group === item.group && other.name === item.name).length > 1;
    groups.get(item.group).push(thing('item', item, item.group,
      { full: fullName(item), label: twice ? `${item.block} · ${item.set}` : '' }));
  }

  const bundles = new Map();
  for (const bundle of data.bundles) {
    const parts = bundleParts(data, bundle);
    if (!parts.length) continue; // checkBooth says why
    const { group } = byCode[parts[0]];
    if (!bundles.has(group)) bundles.set(group, []);
    bundles.get(group).push(thing('bundle', bundle, group, { parts }));
  }

  const list = [...groups].map(([name, things]) => ({ name, things: [...(bundles.get(name) ?? []), ...things] }));
  if (data.kuji) {
    const { pull } = data.kuji;
    list.push({ name: pull.group, things: [thing('pull', pull, pull.group)] });
  }
  // A promo's free service is only ever added by the promo, never picked.
  const services = (data.fanService?.services ?? []).filter(service => !isPromoCode(data, service.code));
  if (services.length) {
    list.push({
      name: 'FAN SERVICE',
      things: services.map(service => thing('service', service, 'FAN SERVICE', { filmsEach: service.filmsEach })),
    });
  }
  return { groups: list, byCode };
}

/** What in the sheet's setup would make the math wrong, in words. Empty if fine. */
export function checkBooth(data) {
  const problems = [];
  for (const bundle of data.bundles) {
    if (!bundleParts(data, bundle).length) {
      problems.push(`Bundle ${bundle.name}: no item has a code starting with ${bundle.code}-.`);
    }
  }

  const things = Object.values(makeCatalog(data).byCode).filter(thing => thing.kind !== 'bundle');
  for (const promo of data.promos) {
    const found = things.filter(thing => matches(promo, thing));
    if (!found.length) {
      problems.push(`Promo ${promo.name}: no item name starts with ${promo.startsWith.join(' or ')}.`);
      continue;
    }
    // A SET row takes one of each matching item off the stock, so the set has to be exactly those.
    const items = found.filter(thing => thing.kind === 'item').length;
    if (promo.writtenAs === 'SET' && items !== promo.count) {
      problems.push(`Promo ${promo.name}: HOW MANY is ${promo.count}, but ${items} items match.`);
    }
    if (promo.writtenAs === 'FREE') {
      const free = data.fanService?.services.find(service => service.code === promo.code);
      if (!free) {
        problems.push(`Promo ${promo.name}: ${promo.code} is not on the fan service tab.`);
        continue;
      }
      if (promo.count < 2) problems.push(`Promo ${promo.name}: HOW MANY has to be 2 or more.`); // or everything is free
      // Any of them can be the free one, and that is written and counted as this one service.
      const other = found.find(thing => thing.filmsEach !== free.filmsEach);
      if (other) {
        problems.push(`Promo ${promo.name}: ${other.name} doesn't use as many films as ${free.name}.`);
      }
    }
  }
  return problems;
}

/** Which items each SET code takes off the stock: bundles, and promos written as one SET row. */
function setParts(data) {
  const parts = {};
  for (const bundle of data.bundles) parts[bundle.code] = bundleParts(data, bundle);
  for (const promo of data.promos.filter(promo => promo.writtenAs === 'SET')) {
    parts[promo.code] = data.items.filter(item => matches(promo, item)).map(item => item.code);
  }
  return parts;
}

/** What is left of everything, counting what the sheet has, what waits on the phone and what is in the cart. */
export function countLeft(data, { sales = [], edits = [], cartRows = [] } = {}) {
  const tally = {}; // { code: { TYPE: quantity } }, as the pull gives it
  const add = (code, type, qty) => {
    tally[code] ??= {};
    tally[code][type] = (tally[code][type] ?? 0) + qty;
  };
  const addRows = (rows, sign = 1) => rows.forEach(row => add(row.code, row.type, sign * row.qty));
  for (const [code, types] of Object.entries(data.used)) {
    for (const [type, qty] of Object.entries(types)) add(code, type, qty);
  }
  for (const sale of sales) {
    if (!sale.sent && !sale.undone) addRows([...sale.rows, ...sale.prizes]);
    // The sheet still counts it, so give back what it holds until the undo arrives.
    if (sale.sent && sale.undone && !sale.undoSent) addRows([...sale.rows, ...sale.sentPrizes], -1);
    // Prizes picked or changed after the send: only the difference is missing from the sheet.
    if (sale.sent && !sale.undone) {
      addRows(sale.prizes);
      addRows(sale.sentPrizes, -1);
    }
  }
  addRows(cartRows);
  const count = (code, types = Object.keys(tally[code] ?? {})) =>
    types.reduce((total, type) => total + (tally[code]?.[type] ?? 0), 0);

  const left = {};
  const start = {};
  const used = {};
  const newest = new Map(edits.map(edit => [edit.code, edit.new])); // a later edit replaces an earlier one
  const stocked = (code, stock, taken) => {
    start[code] = newest.get(code) ?? stock;
    used[code] = taken;
    left[code] = start[code] - taken;
  };

  const parts = setParts(data);
  for (const { code, stock } of data.items) {
    const inSets = Object.keys(parts).filter(set => parts[set].includes(code))
      .reduce((total, set) => total + count(set, ['SET']), 0);
    stocked(code, stock, count(code, ['SALE', 'FREE', 'PRIZE']) + inSets);
  }
  for (const { code } of data.bundles) {
    if (!parts[code].length) continue;
    used[code] = count(code, ['SET']);
    left[code] = Math.min(...parts[code].map(part => left[part]));
  }

  if (data.kuji) {
    const { pull, prizes } = data.kuji;
    for (const { code, stock } of prizes) stocked(code, stock, count(code, ['PRIZE', 'SALE']));
    // There is one pull for every prize.
    stocked(pull.code, prizes.reduce((total, prize) => total + start[prize.code], 0), count(pull.code, ['SALE', 'FREE']));
  }

  let films = null;
  if (data.fanService) {
    const { services } = data.fanService;
    films = data.fanService.films.total - data.fanService.films.wasted
      - services.reduce((total, service) => total + count(service.code) * service.filmsEach, 0);
    for (const { code, filmsEach } of services) {
      used[code] = count(code);
      left[code] = Math.floor(films / filmsEach);
    }
  }
  return { left, films, start, used };
}

const groupsOf = (units, size) =>
  Array.from({ length: Math.floor(units.length / size) }, (_, i) => units.slice(i * size, (i + 1) * size));

/** Groups in which every unit is another thing. */
function differentGroups(units, size) {
  const piles = new Map();
  for (const unit of units) piles.set(unit.code, [...(piles.get(unit.code) ?? []), unit]);
  const groups = [];
  for (;;) {
    // Taking from the highest piles first makes the most groups.
    const open = [...piles.values()].filter(pile => pile.length).sort((a, b) => b.length - a.length);
    if (open.length < size) return groups;
    groups.push(open.slice(0, size).map(pile => pile.shift()));
  }
}

/** Which units of the cart each promo takes. A unit counts for one promo only, and a skipped promo takes none. */
function usePromos(data, byCode, cart) {
  const units = cart.lines.flatMap((line, at) => {
    const thing = byCode[line.code];
    // Only at the normal price, and a bundle is a discount already.
    if (!thing || thing.kind === 'bundle' || (line.price ?? thing.price) !== thing.price) return [];
    return Array.from({ length: line.qty }, () => ({ at, code: thing.code, name: thing.name, price: thing.price }));
  });

  const taken = new Set();
  return data.promos.map(promo => {
    const free = units.filter(unit => !taken.has(unit) && matches(promo, unit)).sort((a, b) => b.price - a.price);
    // A SET row stands for one of each, so its units have to differ too.
    const different = promo.mix === 'ONE OF EACH' || promo.writtenAs === 'SET';
    const groups = (different ? differentGroups(free, promo.count) : groupsOf(free, promo.count))
      .map(group => {
        const units = group.sort((a, b) => b.price - a.price);
        // FREE gives the cheapest away, so it has no use for PRICE FOR ALL.
        const discount = promo.writtenAs === 'FREE' ? units.at(-1).price
          : units.reduce((total, unit) => total + unit.price, 0) - promo.price;
        return { units, discount };
      })
      .filter(group => group.discount > 0);
    const off = Boolean(cart.off[promo.code]);
    if (!off) groups.forEach(group => group.units.forEach(unit => taken.add(unit)));
    return { promo, off, groups };
  }).filter(found => found.groups.length);
}

/** The promos this cart earns, skipped ones too, so they can be switched back on. */
export function findPromos(data, cart) {
  return usePromos(data, makeCatalog(data).byCode, cart).map(({ promo, off, groups }) => ({
    code: promo.code, name: promo.name, times: groups.length, off,
    discount: groups.reduce((total, group) => total + group.discount, 0),
  }));
}

/** The rows a cart is saved as, without prizes. A line's price is null for the normal price. */
export function cartRows(data, cart) {
  const { byCode } = makeCatalog(data);
  const rows = cart.lines.map(({ code, name, qty, price }) => {
    if (!code) return { code: '', item: name, qty, type: 'OTHER', price }; // not on the list, or a tip
    const thing = byCode[code];
    const charged = price ?? thing.price;
    const type = thing.kind === 'bundle' ? 'SET' : charged > 0 ? 'SALE' : 'FREE';
    return { code, item: thing.full, qty, type, price: charged };
  });

  // Written the way the sheet's formulas count them.
  const extra = [];
  for (const { promo, off, groups } of usePromos(data, byCode, cart)) {
    if (off) continue;
    const add = (item, qty, type, price) => extra.push({ code: promo.code, item, qty, type, price });
    if (promo.writtenAs === 'PROMO') {
      // The items stay as sold. Groups that save differently need a row each.
      const times = new Map();
      for (const { discount } of groups) times.set(discount, (times.get(discount) ?? 0) + 1);
      for (const [discount, qty] of times) add(promo.name, qty, 'PROMO', -discount);
    } else if (promo.writtenAs === 'FREE') {
      for (const { units } of groups) rows[units.at(-1).at].qty--;
      const service = data.fanService.services.find(service => service.code === promo.code);
      add(service.name, groups.length, 'FREE', 0);
    } else {
      for (const { units } of groups) for (const unit of units) rows[unit.at].qty--;
      add(promo.name, groups.length, 'SET', promo.price);
    }
  }
  return [...rows.filter(row => row.qty > 0), ...extra];
}

export const rowsTotal = rows => rows.reduce((total, row) => total + row.qty * row.price, 0);

/** One day's money, leaving out undone sales. */
export function dayTotals(sales, date) {
  const paid = payment => sales
    .filter(sale => !sale.undone && sale.date === date && sale.payment === payment)
    .reduce((total, sale) => total + rowsTotal(sale.rows), 0);
  const cash = paid('CASH');
  const gcash = paid('GCASH');
  return { cash, gcash, all: cash + gcash };
}

// Compared by count, so the same prizes picked in another order are no change.
const prizeList = rows => rows.flatMap(row => Array(row.qty).fill(row.code)).sort().join();

function changeKind(sale) {
  if (!sale.sent && !sale.undone) return 'sale';
  // One that was tried may be in the sheet even though no answer came back.
  if (sale.undone && !sale.undoSent && (sale.sent || sale.tried)) return 'undo';
  // Tried without a clear answer: the sheet may have other prizes than the last ones it confirmed.
  if (!sale.undone && (sale.tried || prizeList(sale.prizes) !== prizeList(sale.sentPrizes))) return 'prizes';
  return null;
}

/** A new list of stock changes with this one in it. */
export function editStock(edits, change) {
  const last = edits.findLast(edit => edit.code === change.code);
  // Once a send was tried the sheet may have it, so it must stay as it is.
  const joins = last && !last.tried;
  const edit = joins ? { ...change, old: last.old } : change;
  const others = joins ? edits.filter(other => other !== last) : edits;
  return edit.old === edit.new ? others : [...others, edit];
}

/** What UPDATE SHEET has to send: sales oldest first, then stock. */
export function changesToSend(sales, edits = []) {
  return [
    ...sales.map(sale => ({ kind: changeKind(sale), sale })).filter(change => change.kind),
    ...edits.map(({ id, code, item, old, new: now, date, time }) =>
      ({ kind: 'stock', id, code, item, old, new: now, date, time })),
  ];
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What is waiting, for the UPDATE SHEET button. '' if nothing is. */
export function dueText(sales, edits = []) {
  const changes = changesToSend(sales, edits);
  const count = kind => changes.filter(change => change.kind === kind).length;
  const added = count('sale');
  const undone = count('undo');
  const stock = count('stock');
  const prizes = count('prizes');
  const parts = [];
  if (added && undone) parts.push(`+${added}, −${undone} sales`);
  else if (undone) parts.push(`−${plural(undone, 'sale')}`);
  else if (added) parts.push(plural(added, 'sale'));
  if (stock) parts.push(`${stock} stock`);
  if (prizes) parts.push(plural(prizes, 'prize edit'));
  return parts.join(', ');
}
