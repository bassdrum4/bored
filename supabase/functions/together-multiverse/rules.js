// The exact same compiled engine as the game, running on a trusted server.
export const START_PGN = '[Board "Standard - Turn Zero"]';
export const MAX_PGN = 180000;
export const MAX_TURN_MOVES = 64;
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const exact = (x, keys) => object(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
function coord(p) {
  if (!exact(p,['l','t','x','y']) || !Number.isInteger(p.l) || Math.abs(p.l)>512 || !Number.isInteger(p.t) || p.t<0 || p.t>2048 || !Number.isInteger(p.x) || p.x<0 || p.x>7 || !Number.isInteger(p.y) || p.y<0 || p.y>7) throw Error('Invalid square.');
  return {l:p.l,t:p.t,x:p.x,y:p.y};
}
export function normalizeMultiverseMove(move) {
  if (!exact(move,['moves']) || !Array.isArray(move.moves) || !move.moves.length || move.moves.length>MAX_TURN_MOVES) throw Error('Submit one complete turn.');
  return {moves:move.moves.map(m=>{
    if (!exact(m,['from','to','promote_to']) || !Number.isInteger(m.promote_to) || m.promote_to<0 || m.promote_to>63) throw Error('Invalid move.');
    return {from:coord(m.from),to:coord(m.to),promote_to:m.promote_to};
  })};
}
export function verifyMultiverseTurn(engine,state,raw,seat) {
  const move=normalizeMultiverseMove(raw);
  if (seat!==1 && seat!==2) throw Error('Invalid player.');
  if (!state || state.turn!==seat || state.winner!==null || state.draw===true || !Number.isSafeInteger(state.ply) || state.ply<0 || (state.pgn!==null && (typeof state.pgn!=='string'||state.pgn.length>MAX_PGN))) throw Error('Invalid saved position.');
  const loaded=engine.from_pgn(state.pgn??START_PGN,{allowIllegalHistory:false});
  if (!loaded.success) throw Error('The saved position could not be loaded.');
  const game=loaded.game;
  try {
    if (game.has_illegal_history() || game.get_historical_actions().length!==state.ply || Number(game.get_current_present().c)+1!==seat) throw Error('The saved position does not match this turn.');
    for (const m of move.moves) if (!game.apply_move(m)) throw Error('Illegal move on the multiverse board.');
    if (!game.can_submit(false) || !game.submit(false)) throw Error('Finish every required board and resolve all checks before submitting.');
    const status=game.get_match_status();
    const winner=status==='White Wins'?1:status==='Black Wins'?2:null;
    const draw=status==='Stalemate';
    const nextSeat=seat===1?2:1;
    if (!winner&&!draw && status!==(nextSeat===1?"White's Move":"Black's Move")) throw Error('The engine returned an unexpected result.');
    const pgn=game.show_pgn(engine.SHOW_CAPTURE|engine.SHOW_PROMOTION,false,true);
    if (typeof pgn!=='string'||!pgn.length||pgn.length>MAX_PGN) throw Error('The position is too large to save safely.');
    return {state:{pgn,ply:state.ply+1,turn:winner||draw?null:nextSeat,winner,draw},nextSeat,winner,draw,reason:draw?'Stalemate':winner?'Checkmate across the multiverse':'Your turn'};
  } finally { game.delete(); }
}
