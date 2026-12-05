export const LGCC_PARS = Object.freeze([4,3,4,3,5,5,4,4,4,4,3,4,3,5,5,4,4,4]);

export function canSubmit(players) {
  const played = players[0].strokes.map(score => score !== null);
  return played.some(Boolean) && players.every(player => player.strokes.every((score,i) => (score !== null) === played[i]));
}

export function prefillScoreHole(players, hole) {
  return players.map(player => {
    const strokes = [...player.strokes];
    strokes[hole-1] ??= LGCC_PARS[hole-1];
    return {...player,strokes};
  });
}

export function scoreTotal(strokes) {
  const played = strokes.filter(stroke => stroke != null);
  return played.length ? played.reduce((sum,stroke)=>sum+stroke,0) : '—';
}

export function relativeToPar(strokes) {
  if (!strokes.some(stroke=>stroke!=null)) return '';
  const difference = strokes.reduce((sum,stroke,i)=>sum+(stroke==null?0:stroke-LGCC_PARS[i]),0);
  return difference===0?'E':difference>0?'+'+difference:'−'+Math.abs(difference);
}
