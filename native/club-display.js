const statusLabels = {
  open: 'Open', closed: 'Closed', unknown: 'Not reported',
  '90_degree': '90° rule', rough_only: 'Rough only', cart_path_only: 'Cart path only'
};
const weatherLabels = { lightning:'Lightning delay', fog:'Fog delay', frost:'Frost delay' };

export const facilities = [
  ['course','Golf course'], ['conditions','Cart rules'], ['restaurant','Restaurant'], ['pool','Pool']
];

export function formatFacility(row) {
  if (row?.facility === 'course') {
    const delay = ['lightning','fog','frost'].find(type=>row.weather_delays?.includes(type));
    if (delay) return {text:weatherLabels[delay],tone:delay==='lightning'?'red':'gold'};
    if (row.status === 'holes_closed') {
      const count = row.closed_holes?.length;
      return {text:count ? 'Open · ' + count + (count===1?' hole closed':' holes closed') : 'Open · Holes closed',tone:'gold'};
    }
  }
  const tones = {open:'green',closed:'red','90_degree':'green',rough_only:'gold',cart_path_only:'red'};
  return {text:statusLabels[row?.status] ?? statusLabels.unknown,tone:tones[row?.status] ?? 'neutral'};
}

export const clubEventDate = new Intl.DateTimeFormat('en-US', {
  timeZone:'America/Chicago', dateStyle:'medium', timeStyle:'short'
});
