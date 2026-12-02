import { useId, useState } from 'react';
import { History, Search, ArrowUpRight } from 'lucide-react';

export type HistoryEntry={id:string;name:string;timestamp:string;riskPercent:number;health:number;category:string;mode:string};
export function selectHistory(records:HistoryEntry[],query:string,order:string) {
  const needle=query.trim().toLocaleLowerCase();
  return records.filter(r=>`${r.name} ${r.mode} ${r.category}`.toLocaleLowerCase().includes(needle))
    .sort((a,b)=>order==='risk'?b.riskPercent-a.riskPercent:(Date.parse(b.timestamp)||0)-(Date.parse(a.timestamp)||0));
}
export function PrivateHistory({records,onReplay,authenticated=true,ledger=false}:{records:HistoryEntry[];onReplay:(id:string)=>void;authenticated?:boolean;ledger?:boolean}) {
  const id=useId();const [query,setQuery]=useState('');const [order,setOrder]=useState('latest');
  const visible=selectHistory(records,query,order);
  return <section id={ledger ? 'activity' : undefined} tabIndex={ledger ? -1 : undefined}
    className={ledger ? 'dashboard-activity private-history' : 'card private-history'} aria-label="Private prediction history">
    {ledger ? <header className="dash-section-head"><h2>Recent activity</h2><span>{records.length} saved</span></header>
      : <div className="card-header"><h2 className="card-title"><History size={20}/> Prediction history</h2><span className="count-badge">{records.length} saved</span></div>}
    <p>{authenticated?'Only your records in this data mode appear here.':'Guest previews are not saved. Sign in to keep private analyses.'}</p>
    {records.length>0&&<div className="history-controls"><div><label htmlFor={`${id}-search`}><Search size={14}/>Find an analysis</label>
      <input id={`${id}-search`} type="search" placeholder="Business name or risk category" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <div><label htmlFor={`${id}-order`}>Sort records</label><select id={`${id}-order`} value={order} onChange={e=>setOrder(e.target.value)}>
        <option value="latest">Most recent</option><option value="risk">Highest risk</option></select></div></div>}
    {ledger ? visible.length > 0 && <div className="table-scroll" role="region" tabIndex={0} aria-label="Saved assessments">
      <table className="dash-table dash-activity-table">
        <thead><tr><th scope="col">Assessment</th><th scope="col">Captured</th><th scope="col">Synthetic distress score</th><th scope="col">Health Score</th><th scope="col">Action</th></tr></thead>
        <tbody>{visible.map(r => <tr key={r.id}>
          <th scope="row">{r.name}<small>{r.mode}</small></th>
          <td><time dateTime={r.timestamp}>{new Date(r.timestamp).toLocaleDateString(undefined, {
            day: 'numeric', month: 'short', year: 'numeric',
          })}<small>{new Date(r.timestamp).toLocaleTimeString(undefined, {
            hour: 'numeric', minute: '2-digit', second: '2-digit',
          })}</small></time></td>
          <td>{r.riskPercent.toFixed(1)}%<small>{r.category}</small></td>
          <td>{r.health} / 100</td>
          <td><button className="dash-button" aria-label={`Replay ${r.name}`} onClick={()=>onReplay(r.id)}>Replay <ArrowUpRight size={14} aria-hidden /></button></td>
        </tr>)}</tbody>
      </table>
    </div> : <div className="history-list">{visible.map(r=><article key={r.id} className="history-entry">
      <div><span className="eyebrow">{r.mode}</span><h3>{r.name}</h3><time dateTime={r.timestamp}>{new Date(r.timestamp).toLocaleString()}</time></div>
      <div className="history-values"><strong>{r.riskPercent.toFixed(1)}%<small>{r.category}</small></strong><strong>{r.health}<small>Health / 100</small></strong></div>
      <button className="btn-secondary" aria-label={`Replay ${r.name}`} onClick={()=>onReplay(r.id)}>Replay analysis <ArrowUpRight size={16}/></button>
    </article>)}</div>}
    {visible.length===0&&<div className="history-empty" role="status">{!ledger && <History size={28}/>}<h3>{records.length?'No matching analyses':'Your analysis history starts here'}</h3>
      <p>{records.length?'Try another business name or risk category.':'Saved analyses include the model score, Health Score, date and data mode.'}</p></div>}
  </section>;
}
