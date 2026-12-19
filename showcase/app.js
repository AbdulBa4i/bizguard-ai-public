const el = id => document.getElementById(id);
const set = (id, value) => { el(id).textContent = value; };
const controls = ['cash','capital','growth'].map(el);
const names = {altman_z_score:'Z-score proxy',sales_growth_yoy:'Sales growth',
  operating_cash_flow:'Operating cash flow',working_cap_to_assets:'Working capital / assets'};

function scenario() {
  const [cash, capital, growth] = controls.map(input => input.valueAsNumber);
  // Match the Cartesian product order in build_showcase.py.
  const index = ((cash+60)/10 * 15 + (capital+90)/15) * 13 + (growth+30)/5;
  return data.synthetic.rows[index];
}
const base = scenario()[0];
function update() {
  const [score, ...values] = scenario();
  const dollars = n => (n<0?'−':'')+'$'+Math.abs(n)+'k';
  set('cf',dollars(el('cash').valueAsNumber));
  set('wc',dollars(el('capital').valueAsNumber));
  set('gr',el('growth').value+'%');
  set('score',score.toFixed(2));
  const change = score-base;
  set('delta', change===0 ? 'Same as baseline' :
    (change>0?'+':'')+change.toFixed(2)+' points vs. baseline');
  const top = data.synthetic.features.map((name,i)=>[name,values[i]])
    .sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,5);
  el('factors').replaceChildren();
  for (const [name,v] of top) {
    const row = document.createElement('div');
    row.className='row';
    const title=names[name] || name.replaceAll('_',' ');
    row.textContent=title[0].toUpperCase()+title.slice(1);
    const axis=document.createElement('i');
    const bar=document.createElement('em');
    bar.style[v<0?'right':'left']='50%';
    bar.style.width=(48*Math.abs(v)/Math.abs(top[0][1]))+'%';
    bar.style.background=v<0?'#76eace':'#ffb589';
    axis.append(bar);
    const label=document.createElement('span');
    label.textContent=(v>0?'+':'')+v.toFixed(2);
    row.append(axis,label);
    el('factors').append(row);
  }
}
function research(index) {
  const [,tn,fp,fn,tp] = data.research[index];
  for (const [id,value] of Object.entries({tn,fp,fn,tp})) set(id,value);
  set('recall',(100*tp/(tp+fn)).toFixed(1)+'%');
  set('precision',(100*tp/(tp+fp)).toFixed(1)+'%');
  set('summary',tp+' of 44 bankruptcies detected. '+fn+' missed.');
  set('explain', (tp+fp)+' records flagged, including '+fp+' false alarms.');
}
for (const btn of document.querySelectorAll('nav button')) {
  btn.onclick=()=>{
    for (const sibling of btn.parentNode.children) sibling.setAttribute('aria-pressed',sibling===btn);
    if (btn.dataset.panel) {
      for (const panel of ['demo','study']) el(panel).hidden = panel!==btn.dataset.panel;
    } else research(btn.dataset.cut);
  };
}
controls.forEach(input=>input.oninput=update);
el('stress').onclick=()=>{controls.forEach(input=>input.value=input.min); update();};
el('reset').onclick=()=>{controls.forEach(input=>input.value=input.defaultValue); update();};
update();
research(0);

el('export').onclick = () => {
  const rows = [['cutoff','true_negatives','false_positives','false_negatives','true_positives','flagged','precision','recall']];
  for (const [cutoff,tn,fp,fn,tp] of data.research) {
    rows.push([cutoff,tn,fp,fn,tp,tp+fp,tp/(tp+fp),tp/(tp+fn)]);
  }
  const csv = rows.map(row => row.join(',')).join('\r\n') + '\r\n';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
  link.download = 'bizguard-uci-test-cutoffs.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
