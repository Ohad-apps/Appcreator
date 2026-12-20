export default function Controls({
  left, right, onSide,
}: { left: boolean; right: boolean; onSide: (side: 'left' | 'right', down: boolean) => void }) {
  const onPointer = (side: 'left' | 'right', down: boolean) => {
    onSide(side, down);
  };
  return (
    <>
      <div className="controls">
        <button
          type="button"
          className={`control left${left ? ' pressed' : ''}`}
          aria-label="הטיה לאחור - גלגל אחורי למטה (ווילי)"
          onPointerDown={() => onPointer('left', true)}
          onPointerUp={() => onPointer('left', false)}
          onPointerCancel={() => onPointer('left', false)}
          onPointerLeave={() => onPointer('left', false)}
        >
          הטיה לאחור
          <span className="tag">גלגל קדמי למעלה</span>
        </button>
        <button
          type="button"
          className={`control right${right ? ' pressed' : ''}`}
          aria-label="הטיה קדימה - גלגל קדמי למטה"
          onPointerDown={() => onPointer('right', true)}
          onPointerUp={() => onPointer('right', false)}
          onPointerCancel={() => onPointer('right', false)}
          onPointerLeave={() => onPointer('right', false)}
        >
          הטיה קדימה
          <span className="tag">גלגל קדמי למטה</span>
        </button>
      </div>
      <div className="keys-hint">מקלדת: ← → או A/D &nbsp;·&nbsp; שתי ידיים = מאוזן</div>
    </>
  );
}
