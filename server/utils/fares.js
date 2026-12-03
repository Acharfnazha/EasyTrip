export const FARES = {
  flight: { economy: 220, premium: 340, business: 690, first: 1150 },
  bus: { standard: 12, premium: 20 },
  train: { standard: 35, first: 60, sleeper: 85 },
};

export function ticketPrice(type, seatClass, travelers, roundTrip) {
  const fare = Object.hasOwn(FARES, type) && Object.hasOwn(FARES[type], seatClass) ? FARES[type][seatClass] : undefined;
  if (!fare) return null;
  return fare * travelers * (roundTrip ? 2 : 1);
}
