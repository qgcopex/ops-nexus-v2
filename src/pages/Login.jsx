import { useState } from 'react'
import { supabase, idToEmail } from '../lib/supabase'

export default function Login() {
  const [id, setId] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('')
    const { error } = await supabase.auth.signInWithPassword({ email: idToEmail(id), password: pw.trim() })
    if (error) setErr(error.message.toLowerCase().includes('banned') ? 'This login is turned off. Please contact your manager.' : 'Employee ID or password is incorrect.')
    setBusy(false)
  }
  return (
    <div className="center login-bg">
      <form className="card narrow login-card" onSubmit={submit}>
        <img className="logo" src="/logo-full.png" alt="Trualliant" />
        <p className="app-name">OPS <span>NEXUS</span></p>
        <p className="muted small">Operations tools</p>
        <label>Employee ID<input value={id} onChange={(e) => setId(e.target.value)} autoFocus required autoComplete="username" /></label>
        <label>Password or one-time PIN<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="current-password" /></label>
        {err && <p className="error">{err}</p>}
        <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="muted small">Forgot your password? Ask your Campaign Manager or an Admin for a new one-time PIN.</p>
      </form>
    </div>
  )
}
