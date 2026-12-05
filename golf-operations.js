export const travelModes = {
  walking: 'Walking',
  club_cart: 'Club cart',
  personal_cart: 'Personal cart'
};

export function clubDate() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Chicago' }).format(new Date());
}

export function cartTotals(rows) {
  const club = new Set();
  const personal = new Set();
  let unassigned = 0;
  for (const row of rows) {
    if (row.cart_type === 'walking') continue;
    if (!row.cart_id) {
      unassigned++;
      continue;
    }
    (row.cart_type === 'club_cart' ? club : personal).add(row.cart_id);
  }
  return { club: club.size, personal: personal.size, unassigned };
}

export function buildCheckins(players, makeId = () => crypto.randomUUID()) {
  const owners = new Map(players.filter(p => p.travel !== 'share').map(p => [p.id, p.travel]));
  const carts = new Map();
  return players.map(player => {
    const owner = player.travel === 'share' ? player.shareWith : player.id;
    const cartType = owners.get(owner);
    if (!cartType || (player.travel === 'share' && cartType === 'walking')) {
      throw new Error('Choose a player with a cart for every shared ride.');
    }
    if (cartType !== 'walking' && !carts.has(owner)) carts.set(owner, makeId());
    return { person_id: player.id, cart_type: cartType, cart_id: carts.get(owner) ?? null };
  });
}
