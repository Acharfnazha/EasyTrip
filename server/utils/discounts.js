export const APPLIES_TO = ["everything", "stays", "hotels", "chalets", "tickets"];

export function covers(discount, item) {
  if (item.kind === "ticket") return discount.appliesTo === "everything" || discount.appliesTo === "tickets";
  const forType = {
    everything: true,
    stays: true,
    hotels: item.type === "hotel",
    chalets: item.type === "chalet",
    tickets: false,
  };
  return forType[discount.appliesTo] === true && !discount.excluded.includes(item.id);
}

export function bestDiscount(discounts, item) {
  let best = null;
  for (const discount of discounts) {
    if (covers(discount, item) && (!best || discount.percent > best.percent)) best = discount;
  }
  return best ? { id: best.id, name: best.name, percent: best.percent } : null;
}

export function applyPercent(amount, percent) {
  const cents = Math.round(Number(amount) * 100);
  return (Math.round((cents * (100 - percent)) / 100) / 100).toFixed(2);
}
