import { useState } from 'react';
import { isMuted, setMuted } from '../game/audio';

export default function MuteButton() {
  const [muted, setLocal] = useState(isMuted());
  const toggle = () => {
    const m = !isMuted();
    setMuted(m);
    setLocal(m);
  };
  return (
    <button
      type="button"
      className="mute"
      aria-label={muted ? 'הפעל צליל' : 'השתק צליל'}
      title={muted ? 'השתק — להשמעת צליל לחץ כאן' : 'צליל מופעל — להשתקה לחץ כאן'}
      onClick={toggle}
    >
      {muted ? '🔇' : '🔊'}
    </button>
  );
}
