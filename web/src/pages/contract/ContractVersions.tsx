import React, { useState } from 'react';
import { api, fmtDateTime, fmtMoney, fmtNum } from '../../api';
import { Card, Modal, Table } from '../../ui';

// 1.5 (дизайн „Договорът в екрана“): the contract's appendices and its version history (v1 при одобрение, v2… при анекс/уточнение),
// as on the live contract tab. A version is an immutable record: the button opens the snapshot the server keeps for it.
export function ContractVersions({ d }: { d: any }) {
  const [ver, setVer] = useState<any | null>(null);
  const versions: any[] = d.versions || [];
  return <>
    <Card title={`Приложения${d.active_version ? ` към версия ${d.active_version}` : ' (проект)'}`} actions={versions.length
      ? <span className="row small">История: {versions.map(v => <button key={v.id} className="ghost sm" title={`${v.reason || ''} · ${fmtDateTime(v.created_at)}`}
          onClick={async () => setVer(await api.get(`/contract-versions/${v.id}`))}>v{v.version}</button>)}</span>
      : <span className="muted small">версия 1 се създава при одобрение</span>}>
      {(d.appendices || []).map((a: any) => <details key={a.id} style={{ marginBottom: 8 }} open={a.number === 3}>
        <summary><b>{a.title}</b></summary><div className="pre mono" style={{ padding: '8px 0 0 14px' }}>{a.body}</div></details>)}
      {!(d.appendices || []).length && <div className="muted small">Приложенията се пишат от редовете на обекта.</div>}
    </Card>
    {ver && <Modal wide title={`Договор ${d.code} — версия ${ver.version}`} onClose={() => setVer(null)}>
      <p className="muted">{ver.reason} · {fmtDateTime(ver.created_at)} · неизменяем запис</p>
      <Table rows={ver.snapshot?.lines || []} cols={[{ key: 'description', title: 'Описание' }, { key: 'unit', title: 'Мярка' },
        { key: 'qty', title: 'Количество', num: true, render: (r: any) => fmtNum(r.qty, 3) },
        { key: 'unit_price', title: 'Ед. цена', num: true, render: (r: any) => fmtMoney(r.unit_price) },
        { key: 't', title: 'Стойност', num: true, render: (r: any) => fmtMoney(r.qty * r.unit_price) }]}
        foot={<>
          {/* т.9: the version's agreed value; when an annex agreed a value apart from the КС lines, both are shown */}
          {ver.total_value != null && Math.abs(ver.total_value - (ver.snapshot?.total ?? 0)) > 0.005 && <>
            <tr><td colSpan={4} className="muted">по КС</td><td className="num muted">{fmtMoney(ver.snapshot?.total)}</td></tr>
            <tr><td colSpan={4} className="muted">по анекс</td><td className="num muted">{(ver.total_value - ver.snapshot.total > 0 ? '+' : '') + fmtMoney(ver.total_value - ver.snapshot.total)}</td></tr>
          </>}
          <tr><td colSpan={4}>Договорена стойност без ДДС</td><td className="num">{fmtMoney(ver.total_value ?? ver.snapshot?.total)}</td></tr>
        </>} />
    </Modal>}
  </>;
}
