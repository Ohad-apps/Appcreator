import { useState, useRef, useCallback, useEffect } from 'react';
import { GameCanvas, type GameCanvasAPI } from './game/GameCanvas';
import { loadMuted, unlock } from './game/audio';
import HUD from './components/HUD';
import Controls from './components/Controls';
import StartScreen from './components/StartScreen';
import GameOver from './components/GameOver';
import RotatePrompt from './components/RotatePrompt';
import MuteButton from './components/MuteButton';

type Phase = 'start' | 'playing' | 'crashed' | 'gameover';

export default function App() {
  const [phase, setPhase] = useState<Phase>('start');
  useState(loadMuted());
  const [best, setBest] = useState(() => {
    try {
      const v = parseInt(localStorage.getItem('moto-lean-best') || '0', 10);
      return Number.isFinite(v) ? v : 0;
    } catch { return 0; }
  });
  const [hud, setHud] = useState({ speed: 0, dist: 0, best: 0, flips: 0 });
  const [size, setSize] = useState({ width: 960, height: 540 });
  const gameRef = useRef<GameCanvasAPI | null>(null);
  const inputRef = useRef(0);
  const pausedRef = useRef(false);
  const audioStarted = useRef(false);
  const bestRef = useRef(best);
  bestRef.current = best;

  const active = useRef<Set<'left' | 'right'>>(new Set());
  const computeInput = useCallback(() => {
    let v = 0;
    if (active.current.has('right')) v += 1;
    if (active.current.has('left')) v -= 1;
    inputRef.current = v;
  }, []);

  const onKeyDown = useCallback((e: KeyboardEvent) => {
    const k = e.key;
    if (k === 'ArrowRight' || k === 'd' || k === 'D') {
      e.preventDefault();
      if (!active.current.has('right')) { active.current.add('right'); computeInput(); }
    } else if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
      e.preventDefault();
      if (!active.current.has('left')) { active.current.add('left'); computeInput(); }
    }
  }, [computeInput]);

  const onKeyUp = useCallback((e: KeyboardEvent) => {
    const k = e.key;
    if (k === 'ArrowRight' || k === 'd' || k === 'D') { active.current.delete('right'); computeInput(); }
    else if (k === 'ArrowLeft' || k === 'a' || k === 'A') { active.current.delete('left'); computeInput(); }
  }, [computeInput]);

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    const onVis = () => { pausedRef.current = document.hidden; };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [onKeyDown, onKeyUp]);

  const startGame = useCallback(() => {
    unlock();
    audioStarted.current = true;
    setPhase('playing');
    inputRef.current = 0;
    active.current.clear();
  }, []);

  const handleSide = useCallback((side: 'left' | 'right', down: boolean) => {
    if (!audioStarted.current) { unlock(); audioStarted.current = true; }
    if (phase !== 'playing') return;
    if (down) active.current.add(side); else active.current.delete(side);
    computeInput();
  }, [phase, computeInput]);

  const onCrash = useCallback(() => setPhase('crashed'), []);

  const onGameOver = useCallback(() => {
    const dist = hud.dist;
    if (dist > bestRef.current) {
      bestRef.current = dist;
      setBest(dist);
      try { localStorage.setItem('moto-lean-best', String(dist)); } catch {}
    }
    setPhase('gameover');
  }, [hud.dist]);

  const restart = useCallback(() => {
    setPhase('start');
    setHud({ speed: 0, dist: 0, best: bestRef.current, flips: 0 });
    inputRef.current = 0;
    active.current.clear();
    pausedRef.current = false;
    gameRef.current?.resetBike();
  }, []);

  const onHud = useCallback((h: { speed: number; dist: number; best: number; flips: number }) => {
    setHud(h);
  }, []);

  const portrait = size.width < size.height && size.width < 900;

  return (
    <div className="layer">
      <GameCanvas
        ref={gameRef}
        input={inputRef.current}
        paused={pausedRef.current}
        phase={phase}
        best={best}
        onCrash={onCrash}
        onGameOver={onGameOver}
        onHud={onHud}
        width={size.width}
        height={size.height}
      />
      <MuteButton />
      <HUD speed={hud.speed} best={hud.best} flips={hud.flips} />
      <Controls left={inputRef.current < 0} right={inputRef.current > 0}
        onSide={handleSide} />
      {portrait && <RotatePrompt />}
      {phase === 'start' && <StartScreen onStart={startGame} />}
      {phase === 'gameover' && (
        <GameOver dist={hud.dist} best={hud.best} flips={hud.flips} onRestart={restart} />
      )}
    </div>
  );
}
