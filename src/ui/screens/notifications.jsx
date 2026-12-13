import React, { useState } from 'react';
import { useApp, useLoad, Icon, Sheet, Toggle } from '../kit.jsx';

// The bell on the top bar. Messages are worked out when the app loads, so there is nothing running in the background.
export function NotificationBell() {
  const { call, go, openSheet, bump } = useApp();
  const { data } = useLoad('notifications');
  const [open, setOpen] = useState(false);
  const unread = data?.unread || 0;
  const items = data?.items || [];
  const markRead = async (ids) => { if (ids.length) { await call('notificationAction', { op: 'read', ids }); bump(); } };
  const pick = async (x) => {
    await markRead([x.id]);
    setOpen(false);
    if (x.sheet) { if (x.to && x.to !== 'today') go(x.to); openSheet(x.sheet); } else go(x.to || 'today');
  };
  return (
    <>
      <button className="icon-btn bell" onClick={() => setOpen(true)} aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}>
        <Icon name="bell" size={20} />
        {unread > 0 && <span className="bell-dot" aria-hidden="true">{unread}</span>}
      </button>
      {open && (
        <Sheet onClose={() => setOpen(false)} title="Notifications">
          {items.length === 0 ? (
            <p className="small muted" style={{ margin: '4px 0 8px' }}>Nothing new right now. Messages appear here when something needs you today.</p>
          ) : (
            <div className="list">
              {items.map((x) => (
                <button key={x.id} className="item" onClick={() => pick(x)}>
                  <span className="ico" style={{ background: 'var(--tint-violet)', color: 'var(--violet)' }}><Icon name="bell" size={18} /></span>
                  <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}><b className="small">{x.title}</b><div className="xs muted">{x.body}</div></span>
                  {!x.read && <span className="bell-new" aria-label="New" />}
                </button>
              ))}
            </div>
          )}
          {unread > 0 && <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={() => markRead(items.map((x) => x.id))}>Mark all as read</button>}
          <div className="xs faint" style={{ marginTop: 10 }}>Choose which messages you get in Profile.</div>
        </Sheet>
      )}
    </>
  );
}

// Profile card: one switch per message type.
export function NotificationSettings() {
  const { call, bump } = useApp();
  const { data, reload } = useLoad('notifications');
  if (!data) return null;
  return (
    <div className="card">
      <h3>Notifications</h3>
      <div className="xs muted" style={{ marginBottom: 8 }}>Messages inside the app, shown on the bell. They are not phone alerts.</div>
      {data.rules.map((r) => (
        <div key={r.id} className="item">
          <span style={{ flex: 1, minWidth: 0 }}><b className="small">{r.name}</b><div className="xs muted">{r.desc}</div></span>
          <Toggle on={r.on} label={r.name} onChange={async (v) => { await call('notificationAction', { op: 'rule', rule: r.id, on: v }); reload(); bump(); }} />
        </div>
      ))}
    </div>
  );
}
