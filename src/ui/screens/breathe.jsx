import React, { useEffect, useRef, useState } from 'react';
import { useApp, Icon, Back } from '../kit.jsx';

// Breathing: slow breaths at a steady pace, no device data needed. Four seconds in, six out, two minutes.
const IN = 4, OUT = 6, LENGTH = 120;

export function Breathe() {
  const { go } = useApp();
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState('ready'); // ready, in, out, done
  const [left, setLeft] = useState(LENGTH);
  const [breaths, setBreaths] = useState(0);
  const timers = useRef([]);

  function clear() { timers.current.forEach(clearTimeout); timers.current = []; }
  function breathe(startAt) {
    // One cycle: in, then out, then the next cycle, until the time is up.
    setPhase('in');
    timers.current.push(setTimeout(() => {
      setPhase('out');
      timers.current.push(setTimeout(() => {
        setBreaths((b) => b + 1);
        if (startAt - (IN + OUT) <= 0) { setPhase('done'); setRunning(false); setLeft(0); return; }
        breathe(startAt - (IN + OUT));
      }, OUT * 1000));
    }, IN * 1000));
  }
  function start() {
    clear(); setBreaths(0); setLeft(LENGTH); setRunning(true);
    breathe(LENGTH);
  }
  function stop() { clear(); setRunning(false); setPhase('ready'); }
  useEffect(() => {
    if (!running) return undefined;
    const i = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => clearInterval(i);
  }, [running]);
  useEffect(() => clear, []);

  const big = phase === 'in' ? 1 : phase === 'out' ? 0.55 : 0.75;
  const label = phase === 'in' ? 'Breathe in' : phase === 'out' ? 'Breathe out' : phase === 'done' ? 'Well done' : 'Ready when you are';
  const mins = String(Math.floor(left / 60)); const secs = String(left % 60).padStart(2, '0');

  return (
    <div className="stack">
      <Back to="today" label="Today" />
      <div className="rise"><div className="eyebrow">Periscope</div><h1 className="page">Breathing</h1></div>
      <p className="small muted" style={{ marginTop: -6 }}>Breathe in for 4 seconds and out for 6. Two minutes is enough to slow your breathing and settle your stress.</p>

      <div className="card rise" style={{ textAlign: 'center', padding: 28 }}>
        <div aria-live="polite" style={{ margin: '8px auto 18px', width: 200, height: 200, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'radial-gradient(circle at 35% 30%, #9FE8F0, #14B3C4 55%, #0A6C99)', transform: `scale(${big})`, transition: `transform ${phase === 'in' ? IN : OUT}s ease-in-out`, boxShadow: '0 0 60px -12px #14B3C4' }}>
          <span style={{ color: '#fff', fontWeight: 800, fontSize: 18 }}>{label}</span>
        </div>
        <b className="num" style={{ fontSize: 26 }}>{mins}:{secs}</b>
        <div className="xs muted" style={{ marginTop: 4 }}>{breaths} breath{breaths === 1 ? '' : 's'} so far</div>
        <div className="row" style={{ justifyContent: 'center', gap: 10, marginTop: 16 }}>
          {running
            ? <button className="btn" onClick={stop}><Icon name="stop" size={16} /> Stop</button>
            : <button className="btn primary" onClick={start}>{phase === 'done' ? 'Again' : 'Start'}</button>}
        </div>
      </div>

      <button className="card flat row" style={{ textAlign: 'left' }} onClick={() => go('energy')}>
        <span style={{ flex: 1 }}><b className="small">Stress and energy</b><div className="xs muted">See how your day is going</div></span>
        <Icon name="chev" />
      </button>
    </div>
  );
}
