import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'

export default function ChangePassword({ first }) {
  const { reload } = useAuth()
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setMsg('')
    if (pw.length < 8) return setErr('Use at least 8 characters.')
    if (pw !== pw2) return setErr('The two passwords do not match.')
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: pw })
    if (error) { setErr(error.message); setBusy(false); return }
    await supabase.rpc('password_changed')
    setBusy(false); setPw(''); setPw2('')
    if (first) await reload(); else setMsg('Password updated.')
  }
  const form = (
    <form className={first ? 'card narrow login-card' : 'card narrow'} onSubmit={submit}>
      {first && <img className="logo" src="/logo-full.png" alt="Trualliant" />}
      <h2>{first ? 'Set your password' : 'Change password'}</h2>
      {first && <p className="muted">Welcome to OPS Nexus. Replace your one-time PIN with a password only you know.</p>}
      <label>New password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required /></label>
      <label>Type it again<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" required /></label>
      {err && <p className="error">{err}</p>}{msg && <p className="ok">{msg}</p>}
      <button disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      {first && <button type="button" className="link" onClick={() => supabase.auth.signOut()}>Sign out</button>}
    </form>
  )
  return first ? <div className="center login-bg">{form}</div> : form
}
