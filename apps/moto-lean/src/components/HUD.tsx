import { useEffect, useState } from 'react';

export default function HUD({ speed, best, flips }: { speed: number; best: number; flips: number }) {
  const [show, setShow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setShow(true), 700); return () => clearTimeout(t); }, []);
  if (!show) return null;
  return (
    <div className="hud">
      <div className="pill" style={{ left: '16px' }}>
        הטוב ביותר<span className="v">{best} מ׳</span>
      </div>
      <div className="speed">
        {Math.max(0, Math.round(speed))}<span className="unit">קמ״ש</span>
      </div>
      <div className="pill" style={{ right: '16px' }}>
        סיבובים<span className="v">{flips}</span>
      </div>
    </div>
  );
}
