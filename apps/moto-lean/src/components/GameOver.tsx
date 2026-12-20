export default function GameOver({
  dist, best, flips, onRestart,
}: { dist: number; best: number; flips: number; onRestart: () => void }) {
  const isBest = dist >= best && dist > 0;
  return (
    <div className="layer" onPointerDown={onRestart} onClick={onRestart}>
      <div className="card" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
        <h2>נפילה!</h2>
        <p className="sub">הרוכב או המסגרת נגעו בקרקע אחרי הטייה מעבר לאנך.</p>
        <div className="score">
          <div>מרחק<div className="v">{dist} מ׳</div></div>
          <div>הטוב ביותר<div className="v">{best} מ׳</div></div>
          <div>סיבובים<div className="v">{flips}</div></div>
        </div>
        {isBest && <p className="sub" style={{ color: '#ffd54f', marginTop: 10 }}>שיא אישי חדש!</p>}
        <div className="actions">
          <button className="btn" onClick={(e) => { e.stopPropagation(); onRestart(); }}>התחל מחדש</button>
        </div>
      </div>
    </div>
  );
}
