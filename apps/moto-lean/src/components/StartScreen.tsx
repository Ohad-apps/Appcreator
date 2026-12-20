export default function StartScreen({ onStart }: { onStart: () => void }) {
  const begin = (e: React.MouseEvent | PointerEvent) => {
    e.stopPropagation();
    onStart();
  };
  return (
    <div className="layer" onPointerDown={onStart} onClick={onStart} role="button" tabIndex={0} aria-label="התחל משחק">
      <div className="card" onClick={begin} onPointerDown={begin}>
        <h1>Moto Lean</h1>
        <p className="sub">משחק אופנוע פיזיקלי תלת-מימדי — האצה אוטומטית עד 100 קמ״ש, שליטה בהטייה בלבד.</p>
        <p className="instr">הקש כדי להתחיל</p>
        <p className="instr">ימין = הטיה קדימה (גלגל קדמי למטה)&nbsp;&nbsp;שמאל = הטיה לאחור (ווילי)</p>
        <p className="keys">מקלדת: ← → או A/D &nbsp;·&nbsp; החזק את שני הכפתורים לאיזון</p>
        <button className="btn" onClick={begin}>התחל</button>
      </div>
    </div>
  );
}
