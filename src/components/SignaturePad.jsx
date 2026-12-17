import { useEffect, useRef, useState } from 'react'

// Draw-to-sign box (mouse, touch or pen). Calls onChange with a PNG data URL, or null when cleared.
export default function SignaturePad({ onChange }) {
  const ref = useRef(null); const drawing = useRef(false); const last = useRef(null); const inked = useRef(false)
  const [empty, setEmpty] = useState(true)
  useEffect(() => {
    const c = ref.current; const ratio = window.devicePixelRatio || 1
    c.width = c.offsetWidth * ratio; c.height = c.offsetHeight * ratio
    const ctx = c.getContext('2d'); ctx.scale(ratio, ratio); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0E1D41'
  }, [])
  const pos = (e) => { const b = ref.current.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top } }
  const down = (e) => { e.preventDefault(); ref.current.setPointerCapture(e.pointerId); drawing.current = true; last.current = pos(e) }
  const move = (e) => {
    if (!drawing.current) return
    const p = pos(e); const ctx = ref.current.getContext('2d')
    ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last.current = p
    if (!inked.current) { inked.current = true; setEmpty(false) }
  }
  const up = () => {
    if (!drawing.current) return
    drawing.current = false
    if (inked.current) onChange(ref.current.toDataURL('image/png'))
  }
  const clear = () => { const c = ref.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); inked.current = false; setEmpty(true); onChange(null) }
  return (
    <div className="sigpad">
      <canvas ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
      <div className="row between"><span className="muted small">{empty ? 'Sign inside the box' : 'Signed'}</span><button type="button" className="link small" onClick={clear}>Clear</button></div>
    </div>
  )
}
