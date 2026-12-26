import { RAD } from "../../radius.js";
import { useState, useEffect } from 'react'
import { subscribeUserQueue, leaveQueue, getAdminSettings, waitConnected, NO_CONNECTION } from '../../firebase/db'
import { formatDateLabel, parseYMD } from '../../utils/date'
import { useToast } from '../../hooks/useToast'
import './NotifTab.css'

function formatSlotDate(dateStr) {
  try {
    const today = new Date(); today.setHours(0,0,0,0)
    const d = parseYMD(dateStr)
    d.setHours(0,0,0,0)
    const diff = Math.round((d - today) / 86400000)
    if (diff === 0) return 'Сьогодні'
    if (diff === 1) return 'Завтра'
    return formatDateLabel(d)
  } catch { return dateStr }
}

export default function QueueTab({ user, offers = {} }) {
  const { showToast, ToastEl } = useToast()
  const [slots, setSlots] = useState(null)
  const [leaving, setLeaving] = useState(null)
  const [autoQueue, setAutoQueue] = useState(true) // черга записує сама чи надсилає запрошення
  useEffect(() => { getAdminSettings().then(s => setAutoQueue(s?.queueAutoFifo !== false)).catch(() => {}) }, [])

  useEffect(() => {
    if (!user?.uid) return
    return subscribeUserQueue(user.uid, setSlots)
  }, [user?.uid])

  const handleLeave = async (slot) => {
    setLeaving(slot.slotKey)
    if (!(await waitConnected())) { setLeaving(null); showToast(NO_CONNECTION); return }
    try {
      await leaveQueue(user.uid, slot.date, slot.time)
    } catch (e) {
      showToast('Помилка: ' + e.message)
    } finally {
      setLeaving(null)
    }
  }

  if (slots === null) {
    return (
      <div style={{ display:'flex', alignItems:'center', justifyContent:'center', padding:'60px 0' }}>
        <div className="spinner" />
      </div>
    )
  }

  const active = slots.filter(s => s.status !== 'booked' && s.status !== 'declined')

  if (active.length === 0) {
    return (
      <div style={{ textAlign:'center', padding:'60px 20px' }}>
        <div style={{ fontSize:40, marginBottom:14 }}>⏳</div>
        <div style={{ fontSize:15, fontWeight:700, color:'var(--text)', marginBottom:6 }}>Черга порожня</div>
        <div style={{ fontSize:13, color:'var(--dim)', lineHeight:1.5 }}>
          Коли слот зайнятий — натисни на нього<br/>і стань у чергу. {autoQueue ? 'Щойно місце звільниться — запишемо вас автоматично.' : 'Щойно місце звільниться — надішлемо запрошення.'}
        </div>
      </div>
    )
  }

  return (
    <div style={{ paddingTop:12, display:'flex', flexDirection:'column', gap:10 }}>
      <div style={{ fontSize:13, fontWeight:800, color:'#fff', textAlign:'center', textTransform:'uppercase', letterSpacing:0.4, marginBottom:2 }}>
        Ви стоїте у черзі на {active.length} {active.length === 1 ? 'слот' : active.length < 5 ? 'слоти' : 'слотів'}
      </div>

      {active.map(slot => {
        const offer = offers[slot.slotKey]
        const isOffered = slot.status === 'offered' && !!offer // строк запрошення минув — знову просто в черзі
        const isLeaving = leaving === slot.slotKey
        return (
          <div key={slot.slotKey} className="notif-card" style={{
            borderRadius:RAD.md,
            padding:'14px 14px 12px',
            display:'flex', flexDirection:'column', alignItems:'stretch', gap:10,
          }}>
            {/* Date + time row */}
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
              <div>
                <div style={{ fontSize:15, fontWeight:800, color:'var(--text)' }}>
                  {formatSlotDate(slot.date)}
                </div>
                <div className="notif-time" style={{ fontSize:13, marginTop:2 }}>
                  {slot.time}
                </div>
              </div>
              {isOffered ? (
                <div style={{
                  background:'rgba(126,217,87,0.15)', color:'#7ed957',
                  borderRadius:RAD.sm, padding:'4px 10px',
                  fontSize:11, fontWeight:700,
                }}>Запрошено</div>
              ) : (
                <div style={{
                  background:'rgba(247,201,72,0.15)', color:'var(--gold)',
                  borderRadius:RAD.sm, padding:'4px 10px',
                  fontSize:11, fontWeight:700,
                }}>Очікую</div>
              )}
            </div>

            {/* Leave button */}
            <button
              onClick={() => handleLeave(slot)}
              disabled={isLeaving}
              style={{
                width:'100%', padding:'10px',
                borderRadius:RAD.sm, border:'none', cursor:'pointer',
                background:'rgba(239,68,68,0.1)', color:'#f87171',
                fontSize:13, fontWeight:700,
                opacity: isLeaving ? 0.5 : 1,
                transition:'opacity .15s',
              }}
            >
              {isLeaving ? 'Виходжу...' : 'Вийти з черги'}
            </button>
          </div>
        )
      })}
      {ToastEl}
    </div>
  )
}
